<?php
declare(strict_types=1);

namespace App;

/**
 * The append-only record of what changed, so that nothing is lost: before a row is updated, the values it had in the columns that
 * change; before it is deleted, all of it; and the events nothing else keeps, such as server errors. Db writes it by itself, for
 * every table but the technical ones. It is never updated or deleted, and a failure to write it never stops the request.
 */
final class Journal
{
    /** Technical state, secrets and derived indexes: their changes are not information. */
    private const SKIP_TABLES = ['fact_browse', 'fact_browse_state', 'journal', 'login_tokens', 'read_marks', 'notifications', 'api_tokens', 'audit_keys', 'user_api_keys', 'ai_clients',
        'mentions', 'activity', 'blobs', 'schema_version', 'rate_limits', 'chat_reads', 'client_traces'];
    /** An update that only touches these columns is bookkeeping. */
    private const QUIET = ['updated_at', 'last_seen_at', 'seen_message_id', 'last_used_at', 'uses', 'lease_until', 'lease_hash', 'lead_at', 'last_activity_id', 'progress_json', 'progress_at'];
    /** Never copied into the journal. */
    private const SECRET = ['token_hash', 'password', 'password_hash', 'secret', 'api_key', 'key_hash', 'lease_hash', 'selector', 'validator_hash'];
    /** Tables without a project_id: the column that leads to the row that has one. */
    private const PARENT = ['fact_' => ['fact_id', 'facts'], 'document_versions' => ['document_id', 'documents'], 'strategy_revisions' => ['strategy_id', 'proof_strategies'],
        'prover_' => ['campaign_id', 'prover_campaigns'], 'conversation_participants' => ['conversation_id', 'conversations'], 'messages' => ['conversation_id', 'conversations'],
        'version_files' => ['version_id', 'document_versions']];

    private static bool $writing = false;

    public static function wants(string $table, ?array $columns = null): bool
    {
        if (self::$writing || in_array($table, self::SKIP_TABLES, true)) return false;
        return $columns === null || array_diff($columns, self::QUIET) !== [];
    }

    /** Rows about to change: what each had in the columns that change. */
    public static function updated(string $table, array $before, array $changed, string $how = 'update'): void
    {
        foreach ($before as $row) {
            $old = array_intersect_key($row, array_flip($changed));
            $diff = [];
            foreach ($changed as $c) if (array_key_exists($c, $row) && !in_array($c, self::QUIET, true)) $diff[$c] = $row[$c];
            if ($diff) self::write($how, $table, $row, ['before' => self::clean($diff)]);
        }
    }

    /** Rows about to be deleted, whole. */
    public static function deleted(string $table, array $rows): void
    {
        foreach ($rows as $row) self::write('delete', $table, $row, ['row' => self::clean($row)]);
    }

    /** An event nothing else records. */
    public static function event(string $action, ?int $projectId, array $data, ?string $itemType = null, ?int $itemId = null): void
    {
        self::insert($projectId, $action, $itemType, $itemId, $data);
    }

    private static function write(string $action, string $table, array $row, array $data): void
    {
        $id = isset($row['id']) ? (int)$row['id'] : null;
        self::insert(self::project($table, $row), $action, $table, $id, $data);
    }

    private static function insert(?int $pid, string $action, ?string $type, ?int $id, array $data): void
    {
        if (self::$writing) return;
        self::$writing = true;
        try {
            Db::insert('journal', ['project_id' => $pid, 'action' => mb_substr($action, 0, 40), 'item_type' => $type ? mb_substr($type, 0, 40) : null, 'item_id' => $id,
                'actor_id' => Auth::idOrNull(), 'actor_kind' => Auth::kindOrNull(), 'data_json' => mb_substr((string)json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE), 0, 4000000),
                'created_at' => Db::now()]);
        } catch (\Throwable) {
            // The record of a change must never stop the change.
        } finally {
            self::$writing = false;
        }
    }

    private static function project(string $table, array $row): ?int
    {
        if (isset($row['project_id'])) return (int)$row['project_id'];
        foreach (self::PARENT as $prefix => [$col, $parent]) {
            if (($table === $prefix || str_starts_with($table, $prefix)) && isset($row[$col])) {
                self::$writing = true;
                try {
                    $p = Db::one("SELECT * FROM $parent WHERE id = ?", [$row[$col]]);
                } catch (\Throwable) {
                    $p = null;
                } finally {
                    self::$writing = false;
                }
                return $p ? self::project($parent, $p) : null;
            }
        }
        return null;
    }

    private static function clean(array $row): array
    {
        foreach (self::SECRET as $k) unset($row[$k]);
        return $row;
    }
}
