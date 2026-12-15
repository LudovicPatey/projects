<?php
declare(strict_types=1);

namespace App;

/**
 * Per-user read state. Every change to an item appends to an ordered event log, and each
 * user has a mark per item. Ids are used instead of timestamps so that two events in the
 * same second cannot be confused. A mark with item_id = 0 covers a whole item type.
 */
final class Activity
{
    public const TYPES = ['conversation', 'fact', 'document', 'bib', 'question', 'oquestion', 'strategy', 'member'];

    /**
     * Work done by a user's AI client stays "new" for that user: they have not read it yet. Work done with nobody signed in, such as
     * the schema upgrade's catch-up steps (it runs before the session starts), has no actor either.
     */
    public static function touch(int $pid, string $type, int $id, string $kind, ?int $ref = null): void
    {
        Db::insert('activity', [
            'project_id' => $pid, 'item_type' => $type, 'item_id' => $id,
            'actor_id' => Auth::isClient() ? null : Auth::idOrNull(), 'kind' => $kind, 'ref_id' => $ref, 'created_at' => Db::now(),
        ]);
    }

    public static function latest(int $pid, string $type, int $id): int
    {
        return (int)Db::value('SELECT COALESCE(MAX(id), 0) FROM activity WHERE project_id = ? AND item_type = ? AND item_id = ?', [$pid, $type, $id]);
    }

    /** A new member starts with everything that already exists marked as read. */
    public static function joined(int $pid, int $uid): void
    {
        $max = (int)Db::value('SELECT COALESCE(MAX(id), 0) FROM activity WHERE project_id = ?', [$pid]);
        foreach (self::TYPES as $type) self::setMark($uid, $pid, $type, 0, $max);
        // Whole-project conversations include whoever joins, as they include the members already there.
        Access::syncProjectConversations($pid, $uid);
    }

    /** @return array{items: array<string, array<int,int>>, totals: array<string,int>} */
    public static function unread(int $pid, int $uid): array
    {
        return self::unreadFor([$pid], $uid)[$pid];
    }

    /** One batch of read marks and visibility checks per group of project cards. */
    public static function totalsForProjects(array $ids, int $uid): array
    {
        $totals = [];
        foreach (array_chunk($ids, 400) as $chunk) {
            foreach (self::unreadFor($chunk, $uid) as $pid => $counts) $totals[$pid] = array_sum($counts['totals']);
        }
        return $totals;
    }

    private static function unreadFor(array $ids, int $uid): array
    {
        [$in, $args] = Db::in($ids);
        $items = array_fill_keys($ids, array_fill_keys(self::TYPES, []));
        $rows = Db::all(
            "SELECT a.project_id, a.item_type, a.item_id, COUNT(*) AS n
             FROM activity a
             LEFT JOIN read_marks m ON m.user_id = ? AND m.project_id = a.project_id AND m.item_type = a.item_type AND m.item_id = a.item_id
             LEFT JOIN read_marks f ON f.user_id = ? AND f.project_id = a.project_id AND f.item_type = a.item_type AND f.item_id = 0
             WHERE a.project_id IN $in AND (a.actor_id IS NULL OR a.actor_id <> ?)
               AND a.id > COALESCE(m.activity_id, 0) AND a.id > COALESCE(f.activity_id, 0)
             GROUP BY a.project_id, a.item_type, a.item_id", [$uid, $uid, ...$args, $uid]);
        $forced = Db::all("SELECT project_id, item_type, item_id, 1 AS n FROM read_marks
                           WHERE user_id = ? AND project_id IN $in AND forced_unread = 1", [$uid, ...$args]);
        $rows = array_merge($rows, $forced);
        $visible = self::visibleFor($ids, $uid, $rows);
        foreach ($rows as $r) {
            $pid = (int)$r['project_id'];
            $type = $r['item_type'];
            $id = (int)$r['item_id'];
            if (isset($visible[$pid][$type][$id])) $items[$pid][$type][$id] = max((int)$r['n'], $items[$pid][$type][$id] ?? 0);
        }
        $out = [];
        foreach ($items as $pid => $byType) {
            $totals = [];
            // Mail counts new messages and comments. The other views count items.
            foreach ($byType as $type => $list) $totals[$type] = $type === 'conversation' ? array_sum($list) : count($list);
            $out[$pid] = ['items' => $byType, 'totals' => $totals];
        }
        return $out;
    }

    public static function total(int $pid, int $uid): int
    {
        return array_sum(self::unread($pid, $uid)['totals']);
    }

    /** Comments of an item that are new for this user. */
    public static function freshComments(int $pid, int $uid, string $type, int $id): array
    {
        $floor = (int)Db::value('SELECT COALESCE(MAX(activity_id), 0) FROM read_marks WHERE user_id = ? AND project_id = ? AND item_type = ? AND item_id IN (0, ?)', [$uid, $pid, $type, $id]);
        return array_map('intval', array_column(Db::all(
            "SELECT DISTINCT ref_id FROM activity WHERE project_id = ? AND item_type = ? AND item_id = ? AND id > ?
             AND kind IN ('comment', 'comment_edit') AND ref_id IS NOT NULL AND (actor_id IS NULL OR actor_id <> ?)",
            [$pid, $type, $id, $floor, $uid]), 'ref_id'));
    }

    /** @param list<array{type:string,id:int,up_to?:int}> $items */
    public static function markRead(int $pid, int $uid, array $items): void
    {
        $wanted = [];
        foreach ($items as $it) if (is_array($it)) $wanted[] = ['item_type' => $it['type'] ?? '', 'item_id' => $it['id'] ?? 0];
        $visible = self::visible($pid, $uid, $wanted);
        foreach ($items as $it) {
            if (!is_array($it)) continue;
            $type = (string)($it['type'] ?? '');
            $id = (int)($it['id'] ?? 0);
            if (!isset($visible[$type][$id])) continue;
            $latest = self::latest($pid, $type, $id);
            // Never mark as read something that arrived after the user's page was loaded.
            $upTo = isset($it['up_to']) ? min(max(0, (int)$it['up_to']), $latest) : $latest;
            self::setMark($uid, $pid, $type, $id, $upTo);
        }
    }

    public static function markAll(int $pid, int $uid, string $type): void
    {
        $max = (int)Db::value('SELECT COALESCE(MAX(id), 0) FROM activity WHERE project_id = ? AND item_type = ?', [$pid, $type]);
        self::setMark($uid, $pid, $type, 0, $max);
        Db::run('UPDATE read_marks SET forced_unread = 0 WHERE user_id = ? AND project_id = ? AND item_type = ?', [$uid, $pid, $type]);
    }

    public static function markUnread(int $pid, int $uid, string $type, int $id): void
    {
        if (!isset(self::visible($pid, $uid, [['item_type' => $type, 'item_id' => $id]])[$type][$id])) throw new HttpError(404, 'Item not found');
        $where = [$uid, $pid, $type, $id];
        if (Db::value('SELECT 1 FROM read_marks WHERE user_id = ? AND project_id = ? AND item_type = ? AND item_id = ?', $where)) {
            Db::run('UPDATE read_marks SET forced_unread = 1 WHERE user_id = ? AND project_id = ? AND item_type = ? AND item_id = ?', $where);
        } else {
            Db::insert('read_marks', ['user_id' => $uid, 'project_id' => $pid, 'item_type' => $type, 'item_id' => $id, 'activity_id' => 0, 'forced_unread' => 1]);
        }
    }

    private static function setMark(int $uid, int $pid, string $type, int $id, int $activityId): void
    {
        $where = [$uid, $pid, $type, $id];
        $old = Db::value('SELECT activity_id FROM read_marks WHERE user_id = ? AND project_id = ? AND item_type = ? AND item_id = ?', $where);
        if ($old === null) {
            Db::insert('read_marks', ['user_id' => $uid, 'project_id' => $pid, 'item_type' => $type, 'item_id' => $id, 'activity_id' => $activityId, 'forced_unread' => 0]);
        } else {
            Db::run('UPDATE read_marks SET activity_id = ?, forced_unread = 0 WHERE user_id = ? AND project_id = ? AND item_type = ? AND item_id = ?',
                array_merge([max((int)$old, $activityId)], $where));
        }
    }

    /** What this user may see: a private conversation never counts for a non-participant. */
    private static function visible(int $pid, int $uid, array $items): array
    {
        return self::visibleFor([$pid], $uid, $items)[$pid];
    }

    private static function visibleFor(array $pids, int $uid, array $items): array
    {
        // Only check candidates, e.g. opening a single fact should not enumerate every object in the project.
        $wanted = [];
        foreach ($items as $it) $wanted[(string)$it['item_type']][(int)$it['item_id']] = true;
        $out = [];
        foreach ($pids as $pid) $out[$pid] = ['question' => [$pid => true]];
        [$in, $args] = Db::in($pids);
        $queries = [
            'conversation' => ["SELECT c.project_id, c.id FROM conversations c JOIN conversation_participants p ON p.conversation_id = c.id AND p.user_id = ? WHERE c.project_id IN $in AND c.id", [$uid, ...$args]],
            'fact' => ["SELECT project_id, id FROM facts WHERE project_id IN $in AND deleted_at IS NULL AND id", $args],
            'document' => ["SELECT project_id, id FROM documents WHERE project_id IN $in AND deleted_at IS NULL AND id", $args],
            'bib' => ["SELECT project_id, id FROM bib_entries WHERE project_id IN $in AND id", $args],
            'oquestion' => ["SELECT project_id, id FROM open_questions WHERE project_id IN $in AND deleted_at IS NULL AND id", $args],
            'strategy' => ["SELECT s.project_id, s.id FROM proof_strategies s JOIN open_questions q ON q.id = s.question_id
                            WHERE s.project_id IN $in AND s.deleted_at IS NULL AND q.deleted_at IS NULL AND s.id", $args],
            'member' => ["SELECT project_id, user_id AS id FROM project_members WHERE project_id IN $in AND user_id", $args],
        ];
        foreach ($queries as $type => [$sql, $params]) {
            if (empty($wanted[$type])) continue;
            $ids = array_keys($wanted[$type]);
            // For a large backlog use the project index directly, without thousands of placeholders.
            if (count($ids) > 500) $sql .= ' IS NOT NULL';
            else {
                [$in, $args] = Db::in($ids);
                $sql .= " IN $in";
                array_push($params, ...$args);
            }
            foreach (Db::run($sql, $params) as $row) $out[(int)$row['project_id']][$type][(int)$row['id']] = true;
        }
        return $out;
    }
}
