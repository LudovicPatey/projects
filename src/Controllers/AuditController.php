<?php
declare(strict_types=1);

namespace App\Controllers;

use App\{Access, Auth, Db, HttpError, Request, Response};

/**
 * Read-only access to one project's facts for an auditor, with an audit key that an owner creates on the Admin page.
 * The key expires, can be revoked, signs nobody in, and works only on the routes below. Private conversations stay
 * hidden as for a member outside them, and no email or ORCID iD is included.
 */
final class AuditController
{
    private const DAYS = [1, 7, 30];
    // Facts per page of the export: each one reads about thirty rows apart (its revisions, reviews, rewrites...), and a page of 200
    // took longer than the live server allows on a project of 5,000 facts.
    private const PAGE = 50;

    // ----- for owners -----

    public static function keys(Request $r): never
    {
        $pid = self::owner($r);
        Response::json(['keys' => self::list($pid)]);
    }

    public static function create(Request $r): never
    {
        $pid = self::owner($r);
        $label = mb_substr(trim($r->str('label')), 0, 120) ?: 'Audit';
        $days = (int)$r->input('days', 7);
        if (!in_array($days, self::DAYS, true)) throw new HttpError(422, 'An audit key lasts 1, 7 or 30 days.');
        if ((int)Db::value('SELECT COUNT(*) FROM audit_keys WHERE project_id = ? AND revoked_at IS NULL AND expires_at > ?', [$pid, Db::now()]) >= 5) {
            throw new HttpError(422, 'This project already has 5 active audit keys. Revoke one first.');
        }
        $token = 'oqa_' . bin2hex(random_bytes(24));
        Db::insert('audit_keys', ['project_id' => $pid, 'label' => $label, 'token_hash' => hash('sha256', $token), 'token_prefix' => substr($token, 0, 12),
            'created_by' => Auth::id(), 'created_at' => Db::now(), 'expires_at' => gmdate('Y-m-d H:i:s', time() + $days * 86400)]);
        // The token is shown once: only its hash is kept.
        Response::json(['token' => $token, 'keys' => self::list($pid)], 201);
    }

    public static function revoke(Request $r): never
    {
        $pid = self::owner($r);
        Db::run('UPDATE audit_keys SET revoked_at = ? WHERE id = ? AND project_id = ? AND revoked_at IS NULL', [Db::now(), $r->int('kid'), $pid]);
        Response::json(['keys' => self::list($pid)]);
    }

    // ----- for auditors, with the key -----

    /** The project, what it holds, and the routes of the audit. */
    public static function project(Request $r): never
    {
        $pid = self::key();
        $p = Db::one('SELECT id, title, question_html, status, created_at, updated_at FROM projects WHERE id = ?', [$pid]);
        Response::json(['project' => ['id' => (int)$p['id'], 'title' => $p['title'], 'question' => \App\Sanitizer::toText((string)$p['question_html']), 'status' => $p['status']],
            'summary' => \App\ProjectAdmin::summary($pid), 'page_size' => self::PAGE,
            'routes' => ['GET /api/audit/project', 'GET /api/audit/graph', 'GET /api/audit/facts?offset=0', 'GET /api/audit/notation', 'GET /api/audit/tasks', 'GET /api/audit/questions',
                'GET /api/audit/decisions', 'GET /api/audit/sources', 'GET /api/audit/prover', 'GET /api/audit/journal?after=0']]);
    }

    /** Every fact, briefly, with the dependencies: the shape of the database. */
    public static function graph(Request $r): never
    {
        $pid = self::key();
        $g = FactController::graph($pid);
        $keep = ['id', 'label', 'title', 'kind', 'display_kind', 'status', 'chain', 'origin', 'proof_origin', 'method', 'tool', 'lean', 'labels', 'ai_model', 'stars', 'proof_count', 'retracted_at', 'updated_at'];
        Response::json(['facts' => array_map(fn($f) => array_intersect_key($f, array_flip($keep)), $g['facts']), 'edges' => $g['edges']]);
    }

    /** Full facts, a page at a time: statement, proof, sources, reviews, other proofs, Lean, rewrites. */
    public static function facts(Request $r): never
    {
        $pid = self::key();
        \App\ProjectCache::wholeProject();
        $offset = max(0, (int)($r->query['offset'] ?? 0));
        $ids = array_map('intval', array_column(Db::all('SELECT id FROM facts WHERE project_id = ? AND deleted_at IS NULL ORDER BY id LIMIT ' . self::PAGE . ' OFFSET ' . $offset, [$pid]), 'id'));
        $total = (int)Db::value('SELECT COUNT(*) FROM facts WHERE project_id = ? AND deleted_at IS NULL', [$pid]);
        $byId = $ids ? array_column(FactController::graph($pid)['facts'], null, 'id') : [];
        if ($ids) \App\Sweeps::readMany($pid); // read-only: what waits for each AI pass, computed once for the page
        $out = [];
        \App\Ahead::over($ids, function (int $id) use (&$out, $byId) {
            $f = FactController::present(\App\Ahead::rows('id', 'SELECT * FROM facts WHERE id {id}', $id)[0], $byId);
            unset($f['last_activity_id'], $f['starred']);
            $out[] = $f;
        });
        Response::json(['facts' => $out, 'offset' => $offset, 'total' => $total, 'next' => $offset + count($ids) < $total ? $offset + count($ids) : null]);
    }

    public static function notation(Request $r): never
    {
        $pid = self::key();
        $entries = Db::all("SELECT id, symbol, status, meaning_html, note_html, variants_json, params_json, definition_fact_id, auto_suggestion_id, decided_at FROM notations WHERE project_id = ? ORDER BY symbol_key", [$pid]);
        Response::json(['entries' => array_map(fn($n) => ['id' => (int)$n['id'], 'symbol' => $n['symbol'], 'status' => $n['status'], 'meaning' => \App\Sanitizer::toText((string)$n['meaning_html']),
            // Its parameters with their types, as the page draws them, and the letters typed "not a parameter".
            'params' => NotationController::paramsOf($n), 'fixed' => NotationController::fixedOf($n),
            'note' => $n['note_html'] ? \App\Sanitizer::toText((string)$n['note_html']) : null, 'variants' => json_decode((string)$n['variants_json'], true) ?: [],
            'definition_fact_id' => $n['definition_fact_id'] ? (int)$n['definition_fact_id'] : null,
            // Who settled it: nobody yet, the consolidation on its own, or a person.
            'decided_by' => NotationController::decidedBy($n), 'decided_at' => $n['decided_at']], $entries),
            'shared' => NotationController::shared($pid), 'progress' => NotationController::progress($pid)]);
    }

    /**
     * The AI queue as an auditor needs it: every task (without its prompt), failures grouped by their error with a likely cause, tasks
     * waiting long, and the clients with their versions. A task from a private conversation stays hidden, as for a member outside it.
     */
    public static function tasks(Request $r): never
    {
        $pid = self::key();
        $rows = Db::all("SELECT t.id, t.kind, t.status, t.source_type, t.source_id, t.attempts, t.priority, t.client_name, t.ai_model, t.ai_generation_ms,
                                t.summary_text, t.error_text, t.created_at, t.started_at, t.finished_at, t.not_before, t.claimed_by, c.version AS client_version
                         FROM ai_tasks t LEFT JOIN ai_clients c ON c.user_id = t.claimed_by AND c.name = t.client_name
                         WHERE t.project_id = ? AND t.conversation_id IS NULL ORDER BY t.id DESC LIMIT 5000", [$pid]);
        $hidden = (int)Db::value('SELECT COUNT(*) FROM ai_tasks WHERE project_id = ? AND conversation_id IS NOT NULL', [$pid]);
        $tasks = array_map(fn($t) => ['id' => (int)$t['id'], 'kind' => $t['kind'], 'status' => $t['status'], 'source_type' => $t['source_type'], 'source_id' => $t['source_id'] ? (int)$t['source_id'] : null,
            'attempts' => (int)$t['attempts'], 'priority' => (int)$t['priority'], 'client' => $t['client_name'], 'client_version' => $t['client_version'], 'ai_model' => $t['ai_model'],
            'seconds' => $t['ai_generation_ms'] !== null ? round((int)$t['ai_generation_ms'] / 1000) : null, 'created_at' => $t['created_at'], 'started_at' => $t['started_at'],
            'finished_at' => $t['finished_at'], 'not_before' => $t['not_before'], 'summary' => $t['summary_text'] !== null ? mb_substr((string)$t['summary_text'], 0, 1000) : null,
            'error' => $t['error_text'] !== null ? mb_substr((string)$t['error_text'], 0, 3000) : null,
            'cause' => $t['error_text'] ? self::cause((string)$t['error_text']) : null], $rows);
        // One error that failed thirty tasks is one finding: grouped by its text with the numbers and names taken out.
        $groups = [];
        foreach ($tasks as $t) {
            if (!$t['error'] || !in_array($t['status'], ['failed', 'pending', 'running'], true)) continue;
            $sig = self::signature($t['error']);
            $g = &$groups[$sig];
            $g ??= ['signature' => $sig, 'cause' => $t['cause'], 'example' => $t['error'], 'count' => 0, 'failed_for_good' => 0, 'kinds' => [], 'client_versions' => [], 'task_ids' => [], 'first' => $t['created_at'], 'last' => $t['created_at']];
            $g['count']++;
            if ($t['status'] === 'failed') $g['failed_for_good']++;
            $g['kinds'][$t['kind']] = ($g['kinds'][$t['kind']] ?? 0) + 1;
            if ($t['client_version']) $g['client_versions'][$t['client_version']] = true;
            if (count($g['task_ids']) < 20) $g['task_ids'][] = $t['id'];
            $g['first'] = min($g['first'], $t['created_at']); $g['last'] = max($g['last'], $t['created_at']);
            unset($g);
        }
        $groups = array_values(array_map(fn($g) => ['client_versions' => array_keys($g['client_versions'])] + $g, $groups));
        usort($groups, fn($a, $b) => $b['count'] <=> $a['count']);
        $waiting = array_values(array_filter($tasks, fn($t) => $t['status'] === 'pending' && strtotime((string)$t['created_at']) < time() - 86400));
        Response::json(['tasks' => $tasks, 'hidden_private' => $hidden, 'failures' => $groups, 'waiting_over_a_day' => count($waiting),
            'clients' => array_map(fn($c) => array_intersect_key($c, array_flip(['name', 'ai_model', 'version', 'last_seen_at', 'online', 'last_done_at', 'stats'])), ($computers = AiTaskController::computers($pid))['clients']),
            'latest_client_version' => $computers['latest_version'] ?? AiTaskController::latestVersion(),
            'causes' => ['platform' => 'an error of the server: fix it', 'client' => 'an error of the AI client: fix it and release a client', 'provider' => 'a usage limit, an overload or a refusal of the AI provider: the client should wait and retry, not fail for good',
                'timeout' => 'the AI did not finish in time: a time limit, or a task too large', 'content' => 'the input itself: a missing or unreadable file, a source that does not exist', 'unknown' => 'read the error']]);
    }

    /** Questions with their statements, answers (proposed, ratified, rejected, with reasons) and strategies. */
    public static function questions(Request $r): never
    {
        $pid = self::key();
        $text = fn($h) => \App\Sanitizer::toText((string)$h);
        $answers = [];
        foreach (Db::all('SELECT a.id, a.question_id, a.fact_id, a.answer, a.state, a.rationale_html, a.ai_model, a.closed_note, a.created_at, a.ratified_at, a.closed_at, f.label AS fact_label FROM question_answers a
                          LEFT JOIN facts f ON f.id = a.fact_id WHERE a.project_id = ? ORDER BY a.id', [$pid]) as $a) {
            $answers[(int)$a['question_id']][] = ['id' => (int)$a['id'], 'fact_id' => (int)$a['fact_id'], 'fact_label' => $a['fact_label'], 'answer' => $a['answer'], 'state' => $a['state'],
                'rationale' => $text($a['rationale_html']), 'ai_model' => $a['ai_model'], 'note' => $a['closed_note'], 'created_at' => $a['created_at'], 'decided_at' => $a['ratified_at'] ?? $a['closed_at']];
        }
        $strategies = [];
        foreach (Db::all('SELECT s.id, s.question_id, s.title, s.status, v.body_html, v.ai_model, s.updated_at FROM proof_strategies s JOIN strategy_revisions v ON v.strategy_id = s.id AND v.revision_no = s.current_revision
                          WHERE s.project_id = ? AND s.deleted_at IS NULL ORDER BY s.id', [$pid]) as $x) {
            $strategies[(int)$x['question_id']][] = ['id' => (int)$x['id'], 'title' => $x['title'], 'status' => $x['status'], 'body' => mb_substr($text($x['body_html']), 0, 20000), 'ai_model' => $x['ai_model'], 'updated_at' => $x['updated_at']];
        }
        Response::json(['questions' => array_map(fn($q) => ['id' => (int)$q['id'], 'parent_id' => $q['parent_id'] ? (int)$q['parent_id'] : null, 'title' => $q['title'], 'statement' => $text($q['statement_html']),
            'status' => $q['status'], 'priority' => $q['priority'], 'ai_model' => $q['ai_model'], 'created_at' => $q['created_at'], 'updated_at' => $q['updated_at'],
            'answers' => $answers[(int)$q['id']] ?? [], 'strategies' => $strategies[(int)$q['id']] ?? []],
            Db::all('SELECT * FROM open_questions WHERE project_id = ? AND deleted_at IS NULL ORDER BY id', [$pid]))]);
    }

    /** What the AI proposed and what became of it: consolidation proposals (applied on its own, decided by people, undone) and reference suggestions. */
    public static function decisions(Request $r): never
    {
        $pid = self::key();
        $consolidation = array_map(fn($s) => ['id' => (int)$s['id'], 'kind' => $s['kind'], 'fact_id' => (int)$s['fact_id'], 'other_fact_id' => $s['other_fact_id'] ? (int)$s['other_fact_id'] : null,
            'data' => json_decode((string)$s['data_json'], true), 'reason' => $s['reason_text'], 'status' => $s['status'], 'confidence' => $s['confidence'], 'automatic' => (bool)$s['auto_applied'],
            'decided_by' => $s['auto_applied'] ? 'ai' : ($s['decided_by'] ? 'person' : null), 'undone' => $s['undone_at'] !== null, 'second_reading' => $s['second_verdict'] ? ['verdict' => $s['second_verdict'], 'reason' => $s['second_reason'], 'ai_model' => $s['second_ai_model']] : null,
            'ai_model' => $s['ai_model'], 'created_at' => $s['created_at'], 'decided_at' => $s['decided_at'], 'undone_at' => $s['undone_at']],
            Db::all('SELECT * FROM fact_suggestions WHERE project_id = ? ORDER BY id DESC LIMIT 5000', [$pid]));
        $references = array_map(fn($s) => ['id' => (int)$s['id'], 'status' => $s['status'], 'title' => $s['title'], 'authors' => $s['authors'], 'year' => $s['year'], 'doi' => $s['doi'], 'arxiv' => $s['arxiv'],
            'reason' => $s['reason_text'], 'automatic' => (bool)$s['auto_added'], 'verified_by' => $s['verified_by'], 'note' => $s['decision_note'], 'ai_model' => $s['ai_model'], 'created_at' => $s['created_at'], 'decided_at' => $s['decided_at']],
            Db::all('SELECT * FROM bib_suggestions WHERE project_id = ? ORDER BY id DESC LIMIT 2000', [$pid]));
        Response::json(['consolidation' => $consolidation, 'references' => $references]);
    }

    /** Files with their versions and the files of each version, and the bibliography with whether a PDF is there to read. */
    public static function sources(Request $r): never
    {
        $pid = self::key();
        $files = [];
        foreach (Db::all('SELECT f.version_id, f.role, f.filename, b.size FROM version_files f JOIN blobs b ON b.id = f.blob_id JOIN document_versions v ON v.id = f.version_id JOIN documents d ON d.id = v.document_id WHERE d.project_id = ?', [$pid]) as $f) {
            $files[(int)$f['version_id']][] = ['role' => $f['role'], 'name' => $f['filename'], 'size' => (int)$f['size']];
        }
        $versions = [];
        foreach (Db::all('SELECT v.id, v.document_id, v.version_no, v.notes, v.ai_model, v.created_at FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE d.project_id = ? ORDER BY v.version_no', [$pid]) as $v) {
            $versions[(int)$v['document_id']][] = ['id' => (int)$v['id'], 'no' => (int)$v['version_no'], 'notes' => $v['notes'], 'ai_model' => $v['ai_model'], 'created_at' => $v['created_at'], 'files' => $files[(int)$v['id']] ?? []];
        }
        Response::json(['documents' => array_map(fn($d) => ['id' => (int)$d['id'], 'title' => $d['title'], 'description' => $d['description'], 'origin' => $d['origin'], 'ai_model' => $d['ai_model'],
            'exported_fact_id' => $d['exported_fact_id'] ? (int)$d['exported_fact_id'] : null, 'current_version_id' => $d['current_version_id'] ? (int)$d['current_version_id'] : null,
            'created_at' => $d['created_at'], 'versions' => $versions[(int)$d['id']] ?? []], Db::all('SELECT * FROM documents WHERE project_id = ? AND deleted_at IS NULL ORDER BY id', [$pid])),
            'bibliography' => array_map(fn($b) => ['id' => (int)$b['id'], 'cite_key' => $b['cite_key'], 'title' => $b['title'], 'authors' => $b['authors'], 'year' => $b['year'], 'doi' => $b['doi'],
                'url' => $b['url'], 'has_pdf' => $b['pdf_blob_id'] !== null, 'ai_model' => $b['ai_model'], 'created_at' => $b['created_at']],
                Db::all('SELECT * FROM bib_entries WHERE project_id = ? ORDER BY id', [$pid]))]);
    }

    /** Work that waits for a step that will never come, and what is left to people or to a client (src/Health.php). */
    public static function health(Request $r): never
    {
        Response::json(\App\Health::report(self::key()) + ['errors_not_recorded' => \App\Journal::unrecordedErrors()]);
    }

    /** Proof-search campaigns: guidance and route board, every round, and the checkpoints. */
    public static function prover(Request $r): never
    {
        $pid = self::key();
        $out = [];
        foreach (Db::all('SELECT * FROM prover_campaigns WHERE project_id = ? ORDER BY id', [$pid]) as $c) {
            $out[] = ['id' => (int)$c['id'], 'question_id' => $c['question_id'] ? (int)$c['question_id'] : null, 'question_ids' => ProverController::questionsOf($c), 'goal' => $c['goal_text'], 'status' => $c['status'], 'lead_mode' => $c['lead_mode'],
                'guidance' => json_decode((string)$c['guidance_json'], true), 'created_at' => $c['created_at'],
                'rounds' => Db::all('SELECT id, kind, lane, engine, ai_model, client_name, status, started_at, finished_at, seconds, facts, rejected, notes, summary_text FROM prover_rounds WHERE campaign_id = ? ORDER BY id', [$c['id']]),
                'checkpoints' => array_map(fn($x) => ['id' => (int)$x['id'], 'trigger' => $x['trigger_text'], 'at' => $x['created_at'], 'ai_model' => $x['ai_model']] + (json_decode((string)$x['body_json'], true) ?: []),
                    Db::all('SELECT * FROM prover_checkpoints WHERE campaign_id = ? ORDER BY id', [$c['id']])),
                'notes' => (int)Db::value('SELECT COUNT(*) FROM prover_notes WHERE campaign_id = ?', [$c['id']])];
        }
        Response::json(['campaigns' => $out]);
    }

    /**
     * The journal of the project (src/Journal.php), oldest first, 1000 entries at a time from `after`: every value replaced, every row
     * deleted, the server errors, and the holds and errors its members' clients reported. Private conversations, their tasks and every
     * prompt stay out.
     */
    public static function journal(Request $r): never
    {
        $pid = self::key();
        $after = (int)($r->query['after'] ?? 0);
        $members = array_map('intval', array_column(Db::all('SELECT user_id FROM project_members WHERE project_id = ?', [$pid]), 'user_id'));
        [$in, $p] = Db::in($members ?: [0]);
        $rows = Db::all("SELECT id, project_id, action, item_type, item_id, actor_kind, data_json, created_at FROM journal
                         WHERE id > ? AND (project_id = ? OR action = 'error' OR (action LIKE 'client.%' AND actor_id IN $in)) ORDER BY id LIMIT 1001", array_merge([$after, $pid], $p));
        $more = count($rows) > 1000;
        $rows = array_slice($rows, 0, 1000);
        $private = ['messages', 'conversations', 'conversation_participants'];
        $privateTasks = array_flip(array_map('intval', array_column(Db::all('SELECT id FROM ai_tasks WHERE project_id = ? AND conversation_id IS NOT NULL', [$pid]), 'id')));
        $out = [];
        foreach ($rows as $x) {
            $d = json_decode((string)$x['data_json'], true) ?: [];
            $row = $d['row'] ?? $d['before'] ?? [];
            if (in_array($x['item_type'], $private, true)) continue;
            if ($x['item_type'] === 'ai_tasks' && (isset($privateTasks[(int)$x['item_id']]) || !empty($row['conversation_id']))) continue;
            if ($x['item_type'] === 'comments' && in_array($row['target_type'] ?? null, ['message', 'conversation'], true)) continue;
            foreach (['row', 'before'] as $k) if (isset($d[$k]) && is_array($d[$k])) unset($d[$k]['prompt_text'], $d[$k]['snapshot_json'], $d[$k]['email'], $d[$k]['orcid']);
            $out[] = ['id' => (int)$x['id'], 'at' => $x['created_at'], 'action' => $x['action'], 'item_type' => $x['item_type'], 'item_id' => $x['item_id'] !== null ? (int)$x['item_id'] : null,
                'actor' => $x['actor_kind'], 'data' => $d];
        }
        Response::json(['entries' => $out, 'next' => $more ? (int)end($rows)['id'] : null]);
    }

    /**
     * The debug traces of AI clients (see AiTaskController::trace), 1000 at a time after the id `after`: those of this project's tasks,
     * except tasks of private conversations, and those recorded between tasks by the computers of its members. `task` narrows to one task.
     */
    public static function traces(Request $r): never
    {
        $pid = self::key();
        $after = (int)($r->query['after'] ?? 0);
        $task = (int)($r->query['task'] ?? 0);
        $members = array_map('intval', array_column(Db::all('SELECT user_id FROM project_members WHERE project_id = ?', [$pid]), 'user_id'));
        [$in, $p] = Db::in($members ?: [0]);
        $where = $task ? 'x.task_id = ? AND x.project_id = ?' : "(x.project_id = ? OR (x.task_id IS NULL AND x.user_id IN $in))";
        $args = $task ? [$after, $task, $pid] : array_merge([$after, $pid], $p);
        $rows = Db::all("SELECT x.id, x.client_name, x.client_version, x.task_id, x.kind, x.at, x.body_json, t.conversation_id FROM client_traces x
                         LEFT JOIN ai_tasks t ON t.id = x.task_id WHERE x.id > ? AND $where ORDER BY x.id LIMIT 1001", $args);
        $more = count($rows) > 1000;
        $rows = array_slice($rows, 0, 1000);
        $out = [];
        foreach ($rows as $x) {
            if ($x['conversation_id']) continue;
            $out[] = ['id' => (int)$x['id'], 'at' => $x['at'], 'client' => $x['client_name'], 'version' => $x['client_version'],
                'task_id' => $x['task_id'] !== null ? (int)$x['task_id'] : null, 'kind' => $x['kind'], 'data' => json_decode((string)$x['body_json'], true)];
        }
        Response::json(['entries' => $out, 'next' => $more ? (int)end($rows)['id'] : null, 'kept_days' => AiTaskController::TRACE_DAYS]);
    }

    /** A likely cause of a task's error, as a hint for the auditor: platform, client, provider, timeout, content or unknown. */
    public static function cause(string $error): string
    {
        $e = mb_strtolower($error);
        $rules = ['provider' => '/usage limit|rate.?limit|\b429\b|\b529\b|overloaded|safeguard|flagged|\baup\b|quota|usage policy|credit balance/',
            'timeout' => '/did not finish within|timed? ?out|time limit/',
            'platform' => '/http 5\d\d|\b50[0-4]\b|internal server error|sqlstate|pdoexception|fatal error|server error/',
            'content' => '/no pdf|could not (be )?read|unreadable|no longer exists|not found in the|too large|file is empty|no text/',
            'client' => '/traceback|keyerror|typeerror|valueerror|attributeerror|indexerror|not installed|could not start|unexpected|invalid json|exception/'];
        foreach ($rules as $cause => $re) if (preg_match($re, $e)) return $cause;
        return 'unknown';
    }

    /** An error with its numbers, paths and quoted names taken out, so that the same failure groups together. */
    public static function signature(string $error): string
    {
        $s = mb_strtolower(mb_substr(trim($error), 0, 400));
        $s = preg_replace(['#(/[\w.@~-]+)+#', '/"[^"]{0,80}"|\'[^\']{0,80}\'/', '/\b[0-9a-f]{8,}\b/', '/\b(?!(?:400|401|403|404|408|409|413|422|429|500|502|503|504|529)\b)\d+\b/', '/\s+/'], ['<path>', '<name>', '<id>', '#', ' '], $s) ?? $s; // a known HTTP status stays (429 and 500 are different findings); any other number, a count or a size, goes
        return mb_substr(trim($s), 0, 160);
    }

    // ----- helpers -----

    /** The project of a valid audit key, counted as used. */
    private static function key(): int
    {
        $k = Auth::audit();
        if (!$k) throw new HttpError(401, 'A valid audit key is required: Authorization: Bearer oqa_…');
        Db::run('UPDATE audit_keys SET last_used_at = ?, uses = uses + 1 WHERE id = ?', [Db::now(), $k['id']]);
        return (int)$k['project_id'];
    }

    private static function list(int $pid): array
    {
        $now = Db::now();
        return array_map(fn($k) => ['id' => (int)$k['id'], 'label' => $k['label'], 'prefix' => $k['token_prefix'], 'created_by' => $k['created_by_name'], 'created_at' => $k['created_at'],
            'expires_at' => $k['expires_at'], 'revoked_at' => $k['revoked_at'], 'last_used_at' => $k['last_used_at'], 'uses' => (int)$k['uses'],
            'active' => !$k['revoked_at'] && $k['expires_at'] > $now],
            Db::all('SELECT k.*, u.name AS created_by_name FROM audit_keys k JOIN users u ON u.id = k.created_by WHERE k.project_id = ? ORDER BY k.id DESC LIMIT 30', [$pid]));
    }

    private static function owner(Request $r): int
    {
        if (Auth::isAi()) throw new HttpError(403, 'Only a person can do this.');
        $pid = $r->int('id');
        Access::owner($pid);
        return $pid;
    }
}
