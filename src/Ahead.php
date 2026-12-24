<?php
declare(strict_types=1);

namespace App;

/**
 * Reads many items in a few queries. What a fact's page shows comes from some 37 queries, each asking for one fact. A request that shows
 * every fact of a project, such as its export, sent them once per fact: about 218,000 queries for the 5,902 facts of the Hindman project,
 * at each weekly backup and again every hour after a failure, and the host blocked the database's queries (24 December 2026).
 *
 * Inside Ahead::over($ids, ...), a query written with rows() is sent once for a whole chunk of ids and its rows are handed out id by id.
 * Outside it, or for an id that is not in the chunk, the same query is sent for that id alone, so that both ways read the same rows. For
 * requests that only read: what is read ahead is not read again when a row changes.
 */
final class Ahead
{
    /** Ids read together: enough to divide the queries by a hundred, few enough for the memory and for a statement's parameters. */
    public const CHUNK = 100;

    /** @var array<int, true> the ids of the chunk being shown */
    private static array $ids = [];
    /** @var array<string, array<int, list<array>>> by query and parameters, the rows of each id */
    private static array $rows = [];
    /** @var array<string, list<array>> the rows of queries that do not depend on the id */
    private static array $same = [];
    private static bool $on = false;

    /** Calls $each($id) for every id in order, reading ahead a chunk at a time. */
    public static function over(array $ids, callable $each): void
    {
        $before = [self::$ids, self::$rows, self::$same, self::$on];
        try {
            self::$same = [];
            self::$on = true;
            foreach (array_chunk(array_map('intval', array_values($ids)), self::CHUNK) as $chunk) {
                self::$ids = array_fill_keys($chunk, true);
                self::$rows = [];
                foreach ($chunk as $id) $each($id);
            }
        } finally {
            [self::$ids, self::$rows, self::$same, self::$on] = $before;
        }
    }

    /**
     * The rows of one id. $sql begins with "SELECT " and holds "{id}" once, where the column $column is compared: "WHERE r.fact_id {id}".
     * @param array $before parameters in front of {id} @param array $after those behind it @param int $limit rows kept for each id, 0 for all
     */
    public static function rows(string $column, string $sql, int $id, array $before = [], array $after = [], int $limit = 0): array
    {
        if (!isset(self::$ids[$id])) {
            return Db::all(str_replace('{id}', '= ?', $sql) . ($limit ? " LIMIT $limit" : ''), array_merge($before, [$id], $after));
        }
        $key = $column . '|' . $sql . '|' . $limit . '|' . json_encode([$before, $after]);
        if (!isset(self::$rows[$key])) {
            [$in, $p] = Db::in(array_keys(self::$ids));
            $found = [];
            foreach (Db::run(self::many($column, str_replace('{id}', "IN $in", $sql)), array_merge($before, $p, $after)) as $row) {
                $of = (int)$row['ahead_id'];
                unset($row['ahead_id']);
                if (!$limit || count($found[$of] ?? []) < $limit) $found[$of][] = $row;
            }
            self::$rows[$key] = $found;
        }
        return self::$rows[$key][$id] ?? [];
    }

    /** The query with the id each row belongs to. MySQL refuses a bare "*" after another column ("SELECT id, * FROM"), which SQLite accepts. */
    public static function many(string $column, string $sql): string
    {
        return preg_match('/^\s*SELECT \* /', $sql)
            ? preg_replace('/^\s*SELECT \* /', "SELECT *, $column AS ahead_id ", $sql, 1)
            : preg_replace('/^\s*SELECT (DISTINCT )?/', "SELECT \$1$column AS ahead_id, ", $sql, 1);
    }

    /** The ids of the chunk an id is in, or that id alone: for what depends on several facts, such as those a proof may name. @return list<int> */
    public static function together(int $id): array
    {
        return isset(self::$ids[$id]) ? array_keys(self::$ids) : [$id];
    }

    /** What is worked out once for the whole chunk of an id, from together($id). $key names it. */
    public static function shared(string $key, int $id, callable $work): mixed
    {
        if (!isset(self::$ids[$id])) return $work();
        return self::$rows["shared|$key"] ??= $work();
    }

    /** Rows that are the same for every id, such as the project's agreed notation: read once inside over(). */
    public static function same(string $sql, array $params = []): array
    {
        if (!self::$on) return Db::all($sql, $params);
        return self::$same[$sql . '|' . json_encode($params)] ??= Db::all($sql, $params);
    }
}
