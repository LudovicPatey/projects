<?php
declare(strict_types=1);

namespace App;

use App\Controllers\{FactController, NotationController};

/**
 * The list needs graph-derived filters and verification priorities across the whole project. Store only those
 * derived values, never a user's stars or unread state. Page over the index before fetching any statement bodies.
 */
final class FactBrowse
{
    public static function summary(int $pid, string $version): array
    {
        $read = fn() => Db::value('SELECT summary_json FROM fact_browse_state WHERE project_id = ? AND fingerprint = ?', [$pid, $version]);
        if ($cached = $read()) return json_decode($cached, true);
        return Db::tx(function () use ($pid, $version, $read) {
            // Serialize publication of the index and its totals. Readers of a valid snapshot need no lock.
            if (!Db::isSqlite()) Db::value('SELECT id FROM projects WHERE id = ? FOR UPDATE', [$pid]);
            if ($cached = $read()) return json_decode($cached, true);
            $graph = FactController::graph($pid);
            $rank = Verification::rank($pid, $graph);
            $ai = array_flip(Sweeps::reviewCandidates($pid, $graph, $rank));
            $rewrites = NotationController::currentIds($pid);
            $summary = ['proofs' => [], 'lean' => 0, 'endorsed' => 0, 'counts' => ['all' => 0], 'kinds' => [], 'labels' => [], 'topics' => [], 'stars' => 0,
                'definitions' => 0, 'basis' => ['proved' => 0, 'cited' => 0, 'incomplete' => 0], 'verify' => ['todo' => 0, 'ai' => 0, 'person' => 0]];
            $old = [];
            foreach (Db::run('SELECT * FROM fact_browse WHERE project_id = ?', [$pid]) as $row) $old[$row['fact_id']] = $row;
            $changed = [];
            foreach ($graph['facts'] as $f) {
                $id = $f['id'];
                $verify = isset($rank[$id]) ? Verification::brief($rank[$id]) + ['waits' => isset($ai[$id]) ? 'ai' : 'person'] : null;
                $row = ['project_id' => $pid, 'fact_id' => $id, 'status' => $f['status'], 'display_kind' => $f['display_kind'],
                    'basis' => $f['basis'], 'incomplete' => (int)$f['incomplete'], 'lean' => $f['lean'], 'used_by' => count($f['dependents']),
                    'stars' => $f['stars'], 'waits' => $verify['waits'] ?? null, 'score' => $verify['score'] ?? -1, 'rewrite_id' => $rewrites[$id] ?? null,
                    'extra_json' => json_encode(['chain' => $f['chain'], 'comment_count' => $f['comment_count'], 'check_level' => $f['check_level'],
                        'endorsed_by' => $f['endorsed_by'], 'verify' => $verify], JSON_THROW_ON_ERROR)];
                if (($old[$id] ?? null) == $row) unset($old[$id]);
                else $changed[] = $row;
                if ($f['status'] === 'definition') { $summary['definitions']++; continue; }
                $summary['counts']['all']++;
                if ($f['lean'] !== 'none') $summary['lean']++;
                if ($f['endorsed_by']) $summary['endorsed']++;
                foreach (['counts' => $f['status'], 'kinds' => $f['display_kind'], 'proofs' => $f['proof_origin']] as $group => $key) {
                    $summary[$group][$key] = ($summary[$group][$key] ?? 0) + 1;
                }
                if (isset($summary['basis'][$f['basis']])) $summary['basis'][$f['basis']]++;
                if ($f['incomplete']) $summary['basis']['incomplete']++;
                if ($verify) { $summary['verify']['todo']++; $summary['verify'][$verify['waits']]++; }
                if ($f['stars']) $summary['stars']++;
                foreach ($f['labels'] as $l) $summary['labels'][$l] = ($summary['labels'][$l] ?? 0) + 1;
                foreach ($f['topics'] as $t) {
                    $key = mb_strtolower($t);
                    $summary['topics'][$key] ??= ['topic' => $t, 'n' => 0];
                    $summary['topics'][$key]['n']++;
                }
            }
            $summary['topics'] = array_values($summary['topics']);
            // Update only rows that changed, in bounded batches (including SQLite's parameter limit).
            foreach (array_chunk(array_keys($old), 500) as $ids) {
                [$in, $args] = Db::in($ids);
                Db::run("DELETE FROM fact_browse WHERE project_id = ? AND fact_id IN $in", [$pid, ...$args]);
            }
            foreach (array_chunk($changed, 64) as $rows) {
                $columns = implode(',', array_keys($rows[0]));
                $values = implode(',', array_fill(0, count($rows), Db::in($rows[0])[0]));
                Db::run("INSERT INTO fact_browse ($columns) VALUES $values", array_merge(...array_map('array_values', $rows)));
            }
            Db::run('DELETE FROM fact_browse_state WHERE project_id = ?', [$pid]);
            Db::insert('fact_browse_state', ['project_id' => $pid, 'fingerprint' => $version, 'summary_json' => json_encode($summary, JSON_THROW_ON_ERROR)]);
            return $summary;
        });
    }

    /** Just the figures and the two short work lists shown next to the fact list. */
    public static function overview(int $pid, int $me): array
    {
        $summary = self::summary($pid, FactController::listVersion($pid));
        $from = " FROM fact_browse b JOIN facts f ON f.id = b.fact_id AND f.project_id = b.project_id
            LEFT JOIN fact_rephrasings x ON x.id = b.rewrite_id AND x.fact_id = f.id AND x.revision_no = f.current_revision AND COALESCE(x.check_verdict,'') <> 'unfaithful'
            WHERE b.project_id = ? AND f.deleted_at IS NULL";
        $fields = 'SELECT f.id, f.label, COALESCE(x.title,f.title) AS title, b.extra_json';
        $actions = [];
        foreach (Db::all("$fields $from AND b.status = 'disputed' AND NOT EXISTS (SELECT 1 FROM proof_repairs r WHERE r.fact_id = f.id
            AND r.revision_no = f.current_revision AND ((r.kind = 'proof' AND r.state IN ('repair','check')) OR (r.kind = 'statement' AND r.state IN ('revise','verify','decide'))))
            ORDER BY f.id LIMIT 2", [$pid]) as $f) {
            $actions[] = ['kind' => 'disputed', 'ref' => 'fact:' . $f['id'], 'title' => $f['title'], 'code' => $f['label'], 'link' => ['view' => 'facts', 'id' => (int)$f['id']]];
        }
        foreach (Db::all("$fields $from AND b.score >= 0 AND NOT EXISTS (SELECT 1 FROM fact_reviews v WHERE v.fact_id = f.id AND v.revision_no = f.current_revision
            AND v.reviewer_id = ? AND v.reviewer_kind = 'human') ORDER BY b.score DESC, f.id LIMIT 3", [$pid, $me]) as $f) {
            $actions[] = Controllers\DashboardController::reviewAction($f, json_decode($f['extra_json'], true)['verify']);
        }
        $counts = $summary['counts'];
        unset($counts['all']);
        return ['facts' => ['total' => $summary['counts']['all'], 'by_status' => (object)$counts, 'by_proof' => (object)$summary['proofs'],
            'lean' => $summary['lean'], 'endorsed' => $summary['endorsed']], 'actions' => $actions];
    }

    private static function pattern(string $text): string
    {
        return '%' . strtr(mb_strtolower($text), ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
    }

    public static function page(int $pid, string $version, array $query): array
    {
        $q = array_filter($query, fn($v) => is_string($v) && $v !== '' && $v !== 'all');
        if (is_string($query['q'] ?? null)) $q['q'] = $query['q'];
        $picker = isset($q['picker']);
        $limit = min(100, max(1, (int)($q['limit'] ?? 40)));
        $summary = self::summary($pid, $version);
        $where = ['f.project_id = ?', 'f.deleted_at IS NULL'];
        $params = [$pid];
        $from = ' FROM facts f JOIN fact_browse b ON b.project_id = f.project_id AND b.fact_id = f.id';
        $text = " JOIN fact_revisions r ON r.fact_id = f.id AND r.revision_no = f.current_revision
            LEFT JOIN fact_rephrasings x ON x.id = b.rewrite_id AND x.fact_id = f.id AND x.revision_no = f.current_revision AND COALESCE(x.check_verdict,'') <> 'unfaithful'
            JOIN users u ON u.id = f.created_by";
        if (!$picker || $q['picker'] === 'cited') $where[] = "b.status <> 'definition'";
        if ($picker && $q['picker'] !== 'reference') $where[] = 'f.retracted_at IS NULL';
        $baseConditions = count($where);
        foreach (['kind' => 'b.display_kind', 'status' => 'b.status', 'origin' => 'f.proof_origin', 'id' => 'f.id'] as $key => $field) {
            if (isset($q[$key])) { $where[] = "$field = ?"; $params[] = $q[$key]; }
        }
        foreach (['basis' => ['incomplete', 'b.incomplete = 1', 'b.basis'], 'lean' => ['with', "b.lean <> 'none'", 'b.lean'],
                  'verify' => ['todo', 'b.waits IS NOT NULL', 'b.waits']] as $key => [$special, $condition, $field]) {
            if (!isset($q[$key])) continue;
            if ($q[$key] === $special) $where[] = $condition;
            else { $where[] = "$field = ?"; $params[] = $q[$key]; }
        }
        foreach (['topic' => 'topics_json', 'label' => 'labels_json'] as $key => $field) {
            if (!isset($q[$key])) continue;
            $where[] = "LOWER(f.$field) LIKE ? ESCAPE '!'";
            $params[] = self::pattern(json_encode($q[$key], JSON_UNESCAPED_UNICODE));
        }
        $uid = (int)Auth::id();
        $mine = "EXISTS (SELECT 1 FROM fact_stars s WHERE s.fact_id = f.id AND s.user_id = $uid)";
        if (isset($q['star'])) $where[] = $q['star'] === 'mine' ? $mine : 'b.stars > 0';
        if (isset($q['exclude'])) {
            [$in, $args] = Db::in(array_map('intval', explode(',', $q['exclude'])));
            $where[] = "f.id NOT IN $in"; array_push($params, ...$args);
        }
        if (isset($q['unread'])) {
            // Keep facts read during this visit visible until the filter is closed.
            [$in, $args] = Db::in(array_map('intval', explode(',', $q['kept'] ?? '')));
            $where[] = "(f.id IN $in OR EXISTS (SELECT 1 FROM read_marks m WHERE m.user_id = $uid AND m.project_id = f.project_id AND m.item_type = 'fact' AND m.item_id = f.id AND m.forced_unread = 1)
                OR EXISTS (SELECT 1 FROM activity a WHERE a.project_id = f.project_id AND a.item_type = 'fact' AND a.item_id = f.id AND (a.actor_id IS NULL OR a.actor_id <> $uid)
                AND a.id > COALESCE((SELECT MAX(m.activity_id) FROM read_marks m WHERE m.user_id = $uid AND m.project_id = f.project_id AND m.item_type = 'fact' AND m.item_id IN (0,f.id)),0)))";
            array_push($params, ...$args);
        }
        $search = trim($q['q'] ?? '');
        if ($search !== '') {
            $from .= $text;
            foreach (array_slice(preg_split('/\s+/u', mb_strtolower($search)), 0, 8) as $word) {
                $conditions = [];
                foreach (['f.label','f.title','x.title','f.ai_model','u.name','b.display_kind','f.method','f.tool','f.labels_json','f.topics_json','r.statement_html','x.statement_html'] as $field) {
                    $conditions[] = "LOWER($field) LIKE ? ESCAPE '!'";
                    $params[] = self::pattern(str_ends_with($field, '_html') ? htmlspecialchars($word, ENT_QUOTES | ENT_HTML5, 'UTF-8') : $word);
                }
                $where[] = '(' . implode(' OR ', $conditions) . ')';
            }
        }
        $from .= ' WHERE ' . implode(' AND ', $where);
        $total = count($where) === $baseConditions && !$picker ? $summary['counts']['all'] : (int)Db::value('SELECT COUNT(*)' . $from, $params);
        $page = max(1, min((int)ceil($total / $limit), (int)($q['page'] ?? 1)));
        $offset = ($page - 1) * $limit;
        $order = match ($q['sort'] ?? '') {
            'label' => 'f.label', 'used' => 'b.used_by DESC', 'stars' => 'b.stars DESC, b.used_by DESC',
            'verify' => 'b.score DESC, b.used_by DESC', default => 'f.updated_at DESC',
        };
        if ($picker) {
            $order = match ($q['picker']) {
                'definition' => "(b.display_kind = 'definition') DESC, f.label",
                'cited' => "(b.basis = 'cited') DESC, f.label", default => 'f.label',
            };
            if ($search !== '') {
                $order = "(LOWER(f.label) = ?) DESC, (LOWER(f.title) LIKE ? ESCAPE '!') DESC, " . $order;
                array_push($params, mb_strtolower($search), self::pattern($search));
            }
        }
        $ids = array_column(Db::all("SELECT f.id $from ORDER BY $order, f.id DESC LIMIT $limit OFFSET $offset", $params), 'id');
        $rows = [];
        if ($ids) {
            [$in, $args] = Db::in($ids);
            foreach (Db::all("SELECT f.id, f.label, f.kind, f.origin, f.method, f.proof_origin, f.ai_model, f.tool, f.created_by, f.current_revision,
                f.retracted_at, f.updated_at, f.labels_json, f.topics_json, f.highlight_at, u.name AS author, au.name AS ai_user_name, r.ai_generation_ms,
                COALESCE(x.title,f.title) AS title, COALESCE(x.statement_html,r.statement_html) AS statement_html,
                b.display_kind, b.status, b.basis, b.lean, b.incomplete, b.used_by, b.stars, b.extra_json, $mine AS starred
                FROM facts f JOIN fact_browse b ON b.project_id = f.project_id AND b.fact_id = f.id $text LEFT JOIN users au ON au.id = r.ai_user_id
                WHERE f.project_id = ? AND f.deleted_at IS NULL AND f.id IN $in", [$pid, ...$args]) as $r) {
                $body = Sanitizer::toText($r['statement_html']);
                $r['statement_truncated'] = mb_strlen($body) > 160;
                $r['statement_text'] = $r['statement_truncated'] ? FactController::excerpt($body) : $body;
                $r['worth_reading'] = $r['highlight_at'] !== null;
                foreach (['labels','topics'] as $key) $r[$key] = json_decode((string)$r[$key . '_json'], true) ?: [];
                foreach (['incomplete','starred'] as $key) $r[$key] = (bool)$r[$key];
                $r += json_decode($r['extra_json'], true);
                unset($r['extra_json'], $r['statement_html'], $r['highlight_at'], $r['labels_json'], $r['topics_json']);
                $rows[$r['id']] = $r;
            }
        }
        return ['facts' => array_values(array_filter(array_map(fn($id) => $rows[$id] ?? null, $ids))),
            'page' => $page, 'limit' => $limit, 'total' => $total, 'summary' => $picker ? null : $summary];
    }
}
