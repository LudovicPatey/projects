<?php
declare(strict_types=1);

namespace App;

/**
 * The facts a proof search finds are linked to its question, as "Found by AI". The platform does it as it records each fact: the client
 * did it only when a search started from the app stopped, so a search under way showed none, and one started from the command line
 * never linked any (25 December 2026: hundreds of facts of questions 7, 14 and 16). A link a member removed is never made again.
 */
final class FoundFacts
{
    /** The questions a campaign works on. @return list<int> */
    public static function questions(array $campaign): array
    {
        $ids = json_decode((string)($campaign['question_ids_json'] ?? ''), true);
        $ids = is_array($ids) && $ids ? $ids : [$campaign['question_id'] ?? null];
        return array_values(array_unique(array_filter(array_map('intval', $ids))));
    }

    /** Links a fact just found to the questions of its campaign. */
    public static function link(array $campaign, int $factId): void
    {
        $f = Db::one('SELECT ai_model, created_by, created_at FROM facts WHERE id = ?', [$factId]);
        foreach (self::questions($campaign) as $qid) {
            if (!$f || !Db::value('SELECT 1 FROM open_questions WHERE id = ? AND project_id = ? AND deleted_at IS NULL', [$qid, $campaign['project_id']])) continue;
            self::insert((int)$campaign['project_id'], $qid, $factId, $f);
            Activity::touch((int)$campaign['project_id'], 'oquestion', $qid, 'link');
        }
    }

    /** The links members removed, read from the journal. @return array<string, true> "question:fact" */
    public static function removed(int $pid): array
    {
        $out = [];
        foreach (Db::all("SELECT data_json FROM journal WHERE project_id = ? AND item_type = 'question_links' AND action = 'delete'", [$pid]) as $j) {
            $row = json_decode((string)$j['data_json'], true)['row'] ?? [];
            if (($row['target_type'] ?? '') === 'fact' && !(int)($row['strategy_id'] ?? 0)) $out[(int)$row['question_id'] . ':' . (int)$row['target_id']] = true;
        }
        return $out;
    }

    /** The links missing from earlier searches, with the date and author of each fact. Idempotent. @return int added */
    public static function backfill(): int
    {
        $rounds = [];
        foreach (Db::all('SELECT r.id AS round_id, c.id, c.project_id, c.question_id, c.question_ids_json FROM prover_rounds r JOIN prover_campaigns c ON c.id = r.campaign_id') as $x) $rounds[(int)$x['round_id']] = $x;
        if (!$rounds) return 0;
        $have = $removed = [];
        foreach (Db::all("SELECT question_id, target_id FROM question_links WHERE target_type = 'fact' AND strategy_id = 0") as $l) $have[$l['question_id'] . ':' . $l['target_id']] = true;
        $live = array_flip(array_map('intval', array_column(Db::all('SELECT id FROM open_questions WHERE deleted_at IS NULL'), 'id')));
        $n = 0;
        foreach (Db::all("SELECT id, project_id, external_id, ai_model, created_by, created_at FROM facts WHERE tool = 'prover' AND external_id LIKE 'prover-r%' AND deleted_at IS NULL ORDER BY id") as $f) {
            $c = preg_match('/^prover-r(\d+)-\d+$/', (string)$f['external_id'], $m) ? ($rounds[(int)$m[1]] ?? null) : null;
            $pid = (int)$f['project_id'];
            if (!$c || (int)$c['project_id'] !== $pid) continue;
            $removed[$pid] ??= self::removed($pid);
            foreach (self::questions($c) as $qid) {
                $k = "$qid:{$f['id']}";
                if (!isset($live[$qid]) || isset($have[$k]) || isset($removed[$pid][$k])) continue;
                try {
                    self::insert($pid, $qid, (int)$f['id'], $f);
                } catch (\PDOException) {
                    continue; // linked meanwhile
                }
                $have[$k] = true;
                $n++;
            }
        }
        return $n;
    }

    private static function insert(int $pid, int $qid, int $factId, array $fact): void
    {
        Db::insert('question_links', ['project_id' => $pid, 'question_id' => $qid, 'strategy_id' => 0, 'target_type' => 'fact', 'target_id' => $factId,
            'created_by' => (int)$fact['created_by'], 'ai_model' => $fact['ai_model'] ?: 'unspecified', 'created_at' => $fact['created_at']]);
    }
}
