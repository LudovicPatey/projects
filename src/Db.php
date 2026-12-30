<?php
declare(strict_types=1);

namespace App;

use PDO;

final class Db
{
    private static ?PDO $pdo = null;
    // Invalidate request-local notation fingerprints when their inputs change, including in a batch.
    public static int $notationEpoch = 0;
    /** Statements run and the time they took in this request: sent in a Server-Timing header in development, and read by tests. */
    public static int $queries = 0;
    public static float $queryMs = 0.0;

    public static function pdo(): PDO
    {
        if (!self::$pdo) {
            self::$pdo = self::connect();
            if (self::isSqlite()) self::$pdo->exec('PRAGMA foreign_keys = ON');
        }
        return self::$pdo;
    }

    /** Refusals that pass: too many connections (of the server, of this site's user), and a server that does not answer or went away. */
    private const BUSY = [1040, 1203, 1226, 2002, 2003, 2006, 2013];
    private const WAITS_MS = [200, 600, 1500];

    /**
     * Connects, and tries again for about two seconds when the server is busy: with several searches at work, sixteen requests in a row
     * failed within seconds, as errors of the site that nothing recorded (30 December 2026). Then a 503, which says to try again.
     */
    private static function connect(): PDO
    {
        for ($i = 0; ; $i++) {
            try {
                return new PDO(Config::get('db.dsn'), Config::get('db.user'), Config::get('db.password'), [
                    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                    PDO::ATTR_EMULATE_PREPARES => false,
                ]);
            } catch (\PDOException $e) {
                $code = (int)($e->errorInfo[1] ?? $e->getCode());
                if (!in_array($code, self::BUSY, true)) throw $e;
                if (isset(self::WAITS_MS[$i])) { usleep(self::WAITS_MS[$i] * 1000); continue; }
                // Without the names the message quotes: the user and the host.
                Journal::unrecorded(['error' => "The database refused the connection ($code): " . preg_replace("/'[^']*'/", "'…'", $e->getMessage()),
                    'method' => $_SERVER['REQUEST_METHOD'] ?? '', 'path' => parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH)]);
                throw new HttpError(503, 'The database of the site is busy. Try again in a moment.');
            }
        }
    }

    public static function isSqlite(): bool
    {
        return str_starts_with((string)Config::get('db.dsn'), 'sqlite:');
    }

    public static function run(string $sql, array $params = []): \PDOStatement
    {
        // Nothing is lost: a delete keeps a copy of the rows, a raw update the values it replaces (Journal).
        $keep = null;
        if (preg_match('/^\s*DELETE\s+FROM\s+(\w+)\s+(WHERE\s.+)$/is', $sql, $m) && Journal::wants($m[1])) {
            try { $keep = ['delete', $m[1], self::pdo()->prepare("SELECT * FROM {$m[1]} {$m[2]}")]; $keep[2]->execute($params); $keep[3] = $keep[2]->fetchAll(); } catch (\Throwable) { $keep = null; }
        } elseif (preg_match('/^\s*UPDATE\s+(\w+)\s+SET\s+(.+?)\s+(WHERE\s.+)$/is', $sql, $m) && array_is_list($params) && Journal::wants($m[1], self::setColumns($m[2]))) {
            try {
                $st = self::pdo()->prepare("SELECT * FROM {$m[1]} {$m[3]}");
                $st->execute(array_slice($params, substr_count($m[2], '?')));
                $keep = ['update', $m[1], null, $st->fetchAll(), self::setColumns($m[2])];
            } catch (\Throwable) { $keep = null; }
        }
        $t = hrtime(true);
        $st = self::pdo()->prepare($sql);
        $st->execute($params);
        self::$queries++;
        self::$queryMs += (hrtime(true) - $t) / 1e6;
        if (preg_match('/^\s*(?:INSERT INTO|UPDATE|DELETE FROM)\s+(?:notations|facts|fact_revisions)\b/i', $sql)) self::$notationEpoch++;
        if ($keep && $keep[3]) {
            if ($keep[0] === 'delete') Journal::deleted($keep[1], $keep[3]);
            else Journal::updated($keep[1], $keep[3], $keep[4]);
        }
        return $st;
    }

    /** The columns a SET clause assigns. */
    private static function setColumns(string $set): array
    {
        preg_match_all('/(?:^|,)\s*(\w+)\s*=/', $set, $m);
        return $m[1];
    }

    public static function all(string $sql, array $params = []): array
    {
        return self::run($sql, $params)->fetchAll();
    }

    public static function one(string $sql, array $params = []): ?array
    {
        $r = self::run($sql, $params)->fetch();
        return $r === false ? null : $r;
    }

    public static function value(string $sql, array $params = []): mixed
    {
        $r = self::run($sql, $params)->fetchColumn();
        return $r === false ? null : $r;
    }

    public static function insert(string $table, array $data): int
    {
        $cols = array_keys($data);
        $sql = sprintf(
            'INSERT INTO %s (%s) VALUES (%s)',
            $table,
            implode(',', $cols),
            implode(',', array_map(fn($c) => ':' . $c, $cols))
        );
        self::run($sql, $data);
        return (int)self::pdo()->lastInsertId();
    }

    public static function update(string $table, array $data, string $where, array $params = []): void
    {
        $set = implode(',', array_map(fn($c) => "$c = :set_$c", array_keys($data)));
        $p = [];
        foreach ($data as $k => $v) $p["set_$k"] = $v;
        // The values it replaces go to the journal first, when they differ.
        $before = [];
        if (Journal::wants($table, array_keys($data))) {
            try { $before = self::all("SELECT * FROM $table WHERE $where", $params); } catch (\Throwable) { $before = []; }
            $changed = fn($row) => array_keys(array_filter($data, fn($v, $k) => array_key_exists($k, $row) && (string)$row[$k] !== (string)$v, ARRAY_FILTER_USE_BOTH));
            $before = array_values(array_filter($before, fn($row) => $changed($row) !== []));
        }
        self::run("UPDATE $table SET $set WHERE $where", array_merge($p, $params));
        if ($before) Journal::updated($table, $before, array_keys($data));
    }

    private static int $depth = 0;

    /** Runs $fn in a transaction. Inside another one it is a savepoint: a failure undoes only its own changes. */
    public static function tx(callable $fn): mixed
    {
        $pdo = self::pdo();
        if ($pdo->inTransaction()) {
            $sp = 'sp' . ++self::$depth;
            $pdo->exec("SAVEPOINT $sp");
            try {
                $r = $fn();
                $pdo->exec("RELEASE SAVEPOINT $sp");
                return $r;
            } catch (\Throwable $e) {
                self::$notationEpoch++;
                $pdo->exec("ROLLBACK TO SAVEPOINT $sp");
                ProjectCache::forget();
                $pdo->exec("RELEASE SAVEPOINT $sp");
                throw $e;
            } finally {
                self::$depth--;
            }
        }
        $pdo->beginTransaction();
        try {
            $r = $fn();
            $pdo->commit();
            return $r;
        } catch (\Throwable $e) {
            self::$notationEpoch++;
            $pdo->rollBack();
            ProjectCache::forget(); // values read in it may hold the rows taken back
            throw $e;
        }
    }

    /** IN (...) placeholder helper: returns [sql fragment, params]. */
    public static function in(array $values): array
    {
        if (!$values) return ['(NULL)', []];
        return ['(' . implode(',', array_fill(0, count($values), '?')) . ')', array_values($values)];
    }

    public static function now(): string { return gmdate('Y-m-d H:i:s'); }

    /**
     * In production, applies the schema once after a deployment that changed it,
     * so that FTP-only hosting needs no command on the server.
     */
    public static function ensureSchema(): void
    {
        if (Config::isDev()) return;
        $files = [__DIR__ . '/../sql/schema.mysql.sql', __FILE__];
        $version = '';
        foreach ($files as $f) $version .= filesize($f) . ':' . filemtime($f) . ';';
        $dir = rtrim((string)Config::get('storage_path'), '/');
        $stamp = "$dir/schema.version";
        if (is_file($stamp) && trim((string)file_get_contents($stamp)) === $version) return;
        if (!is_dir($dir)) mkdir($dir, 0750, true);
        $lock = fopen("$dir/.schema.lock", 'c');
        if (!$lock) throw new \RuntimeException('Cannot lock the schema upgrade.');
        flock($lock, LOCK_EX);
        try {
            if (!is_file($stamp) || trim((string)file_get_contents($stamp)) !== $version) {
                self::install();
                file_put_contents($stamp, $version, LOCK_EX);
            }
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    /** Runs the schema (MySQL file, converted on the fly for SQLite). */
    public static function install(): void
    {
        $sql = file_get_contents(__DIR__ . '/../sql/schema.mysql.sql');
        $indexes = [];
        if (self::isSqlite()) {
            // The keys of each table, which SQLite declares apart: without them a local copy of a large project read whole tables
            // where MySQL uses an index (rephrasings by fact), and measured pages slower than the live site.
            preg_match_all('/CREATE TABLE IF NOT EXISTS (\w+) \((.*?)\n\)\s*ENGINE/s', $sql, $tables, PREG_SET_ORDER);
            foreach ($tables as [, $table, $body]) {
                preg_match_all('/^\s*KEY (\w+) \(([^)]*)\)/m', $body, $keys, PREG_SET_ORDER);
                // Named as in MySQL, where the migrations below create some of them again: one index each, not two.
                foreach ($keys as [, $name, $columns]) $indexes[] = "CREATE INDEX IF NOT EXISTS $name ON $table ($columns)";
            }
            $sql = preg_replace('/^SET NAMES.*$/m', '', $sql);
            $sql = str_replace('INT UNSIGNED AUTO_INCREMENT PRIMARY KEY', 'INTEGER PRIMARY KEY AUTOINCREMENT', $sql);
            $sql = preg_replace('/\) ENGINE=.*;/', ');', $sql);
            $sql = preg_replace('/UNIQUE KEY \w+ \(/', 'UNIQUE (', $sql);
            $sql = preg_replace('/^\s*KEY \w+ \([^)]*\),\s*$/m', '', $sql);
            $sql = str_replace(' UNSIGNED', '', $sql);
            $sql = str_replace('JSON_LENGTH(', 'json_array_length(', $sql);
        }
        $sql = preg_replace('/--.*$/m', '', $sql);
        foreach (array_filter(array_map('trim', explode(';', $sql))) as $stmt) {
            self::pdo()->exec($stmt);
        }
        foreach ($indexes as $index) {
            try { self::pdo()->exec($index); } catch (\PDOException) { /* a column added by a migration below: made at the next install */ }
        }
        // Upgrades of existing installations (each one fails harmlessly if already applied).
        $migrations = [
            "ALTER TABLE users ADD COLUMN kind VARCHAR(10) NOT NULL DEFAULT 'human'",
            'ALTER TABLE users ADD COLUMN ai_model VARCHAR(120) NULL',
            'ALTER TABLE messages ADD COLUMN ai_model VARCHAR(120) NULL',
            'ALTER TABLE comments ADD COLUMN ai_model VARCHAR(120) NULL',
            'ALTER TABLE document_versions ADD COLUMN ai_model VARCHAR(120) NULL',
            'ALTER TABLE bib_entries ADD COLUMN ai_model VARCHAR(120) NULL',
            'ALTER TABLE users ADD COLUMN tours_seen VARCHAR(60) NULL',
            'ALTER TABLE users ADD COLUMN first_login_at DATETIME NULL',
            'ALTER TABLE users ADD COLUMN last_seen_at DATETIME NULL',
            'ALTER TABLE users ADD COLUMN show_online TINYINT(1) NOT NULL DEFAULT 1',
        ];
        foreach (['messages', 'comments', 'document_versions', 'bib_entries', 'fact_revisions', 'fact_reviews', 'fact_lean'] as $t) {
            $migrations[] = "ALTER TABLE $t ADD COLUMN ai_user_id INT UNSIGNED NULL";
            $migrations[] = "ALTER TABLE $t ADD COLUMN ai_generation_ms INT UNSIGNED NULL";
        }
        $migrations[] = 'ALTER TABLE fact_lean ADD COLUMN check_user_id INT UNSIGNED NULL';
        // Edits in the live chat, and "Seen" in Mail (the last time each participant opened a conversation; never set back).
        $migrations[] = 'ALTER TABLE chat_messages ADD COLUMN edited_at DATETIME NULL';
        $migrations[] = 'ALTER TABLE conversation_participants ADD COLUMN seen_at DATETIME NULL';
        // "Seen" by the last message fetched, not by the second it was opened in (audit of 3 December).
        $migrations[] = 'ALTER TABLE conversation_participants ADD COLUMN seen_message_id INT UNSIGNED NULL';
        // A prover's strategy names the team's strategies it follows, so that they show who pursues them.
        $migrations[] = 'ALTER TABLE strategy_revisions ADD COLUMN follows_json TEXT NULL';
        // Corrections of statements share the table of proof repairs.
        $migrations[] = "ALTER TABLE proof_repairs ADD COLUMN kind VARCHAR(10) NOT NULL DEFAULT 'proof'";
        $migrations[] = 'ALTER TABLE proof_repairs ADD COLUMN proposal_json MEDIUMTEXT NULL';
        $migrations[] = 'ALTER TABLE proof_repairs ADD COLUMN applied_revision INT UNSIGNED NULL';
        $migrations[] = "ALTER TABLE fact_supersessions ADD COLUMN relation VARCHAR(10) NOT NULL DEFAULT 'supersedes'";
        $migrations[] = 'ALTER TABLE fact_lean ADD COLUMN check_generation_ms INT UNSIGNED NULL';
        $migrations[] = 'ALTER TABLE ai_tasks ADD COLUMN source_blob_id INT UNSIGNED NULL';
        $migrations[] = 'ALTER TABLE ai_tasks ADD COLUMN comments_hash CHAR(40) NULL';
        $migrations[] = 'ALTER TABLE fact_sources ADD COLUMN comment_role VARCHAR(10) NULL';
        $migrations[] = 'ALTER TABLE ai_tasks ADD COLUMN snapshot_json TEXT NULL';
        $migrations[] = 'ALTER TABLE ai_tasks ADD COLUMN started_at DATETIME NULL';
        $migrations[] = 'ALTER TABLE ai_clients ADD COLUMN version VARCHAR(20) NULL';
        $migrations[] = 'ALTER TABLE fact_reviews ADD COLUMN statement_verdict VARCHAR(8) NULL';
        $migrations[] = 'ALTER TABLE fact_reviews ADD COLUMN with_source TINYINT(1) NULL';
        $migrations[] = 'ALTER TABLE fact_rephrasings ADD COLUMN title VARCHAR(255) NULL';
        $migrations[] = 'ALTER TABLE fact_rephrasings ADD COLUMN intuition_html MEDIUMTEXT NULL';
        $migrations[] = 'ALTER TABLE fact_rephrasings ADD COLUMN local_json TEXT NULL';
        $migrations[] = 'ALTER TABLE notations ADD COLUMN facts_json TEXT NULL';
        $migrations[] = 'ALTER TABLE facts ADD COLUMN merged_into INT UNSIGNED NULL';
        $migrations[] = 'ALTER TABLE facts ADD COLUMN topics_json TEXT NULL';
        foreach (['confidence VARCHAR(8) NULL', 'auto_applied TINYINT(1) NOT NULL DEFAULT 0', 'undo_json MEDIUMTEXT NULL', 'undone_by INT UNSIGNED NULL', 'undone_at DATETIME NULL'] as $c) {
            $migrations[] = "ALTER TABLE fact_suggestions ADD COLUMN $c";
        }
        $migrations[] = 'ALTER TABLE projects ADD COLUMN consolidation_auto TINYINT(1) NOT NULL DEFAULT 1';
        foreach (['highlight_reason TEXT NULL', 'highlight_at DATETIME NULL', 'highlight_model VARCHAR(120) NULL', 'highlight_activity INT UNSIGNED NULL'] as $c) $migrations[] = "ALTER TABLE facts ADD COLUMN $c";
        $migrations[] = 'ALTER TABLE notations ADD COLUMN auto_suggestion_id INT UNSIGNED NULL';
        $migrations[] = 'ALTER TABLE fact_lean ADD COLUMN assumes_json TEXT NULL';
        $migrations[] = 'ALTER TABLE documents ADD COLUMN exported_fact_id INT UNSIGNED NULL';
        $migrations[] = 'ALTER TABLE proof_repairs ADD COLUMN counterexample_fact_id INT UNSIGNED NULL';
        $migrations[] = 'ALTER TABLE ai_tasks ADD COLUMN priority SMALLINT NOT NULL DEFAULT 50';
        $migrations[] = 'ALTER TABLE projects ADD COLUMN sweeps_checked_at DATETIME NULL';
        // Upkeep queued one fact at a time, before sweeps: the sweeps take it over.
        $migrations[] = "DELETE FROM ai_tasks WHERE status = 'pending' AND kind IN ('notation', 'source_check') AND (dedupe_key LIKE 'nota:%' OR dedupe_key LIKE 'srcchk:%' OR dedupe_key LIKE 'srcb:%')";
        $migrations[] = 'ALTER TABLE ai_tasks ADD COLUMN after_json TEXT NULL';
        $migrations[] = 'CREATE INDEX idx_ai_task_schedule ON ai_tasks (status, priority, id)';
        // Use the same generated expression for existing installations as for fresh ones.
        if (!preg_match('/(result_fact_count\s+INT\s+GENERATED\b.*?\bVIRTUAL)\s*,/is', $sql, $column)) {
            throw new \RuntimeException('Missing generated AI result count in schema');
        }
        $migrations[] = 'ALTER TABLE ai_tasks ADD COLUMN ' . $column[1];
        $migrations[] = 'CREATE INDEX idx_ai_totals ON ai_tasks (project_id, status, kind, ai_generation_ms, result_fact_count, conversation_id)';
        // Tasks waiting from before the scheduler take their kind's priority. A kind whose priority is the default of 50 needs nothing.
        foreach (['ask' => 10, 'review' => 20, 'source_check' => 30, 'bib' => 30, 'consolidate' => 40, 'lean' => 40, 'extract' => 70] as $k => $v) {
            $migrations[] = "UPDATE ai_tasks SET priority = $v WHERE kind = '$k' AND priority = 50 AND status IN ('pending', 'running')";
        }
        $migrations[] = "UPDATE ai_tasks SET priority = CASE WHEN source_type = 'fact' THEN 60 ELSE 40 END WHERE kind = 'notation' AND priority = 50 AND status IN ('pending', 'running')";
        // Decisions an AI takes for people: checking rewrites, a second reading of proposals, references checked against their record.
        foreach (['check_ai_model VARCHAR(120) NULL', 'check_ai_user_id INT UNSIGNED NULL', 'check_ai_generation_ms INT UNSIGNED NULL'] as $c) $migrations[] = "ALTER TABLE fact_rephrasings ADD COLUMN $c";
        foreach (['second_verdict VARCHAR(8) NULL', 'second_reason TEXT NULL', 'second_ai_model VARCHAR(120) NULL', 'second_at DATETIME NULL'] as $c) $migrations[] = "ALTER TABLE fact_suggestions ADD COLUMN $c";
        foreach (['auto_added TINYINT(1) NOT NULL DEFAULT 0', 'verified_by VARCHAR(20) NULL'] as $c) $migrations[] = "ALTER TABLE bib_suggestions ADD COLUMN $c";
        $migrations[] = "ALTER TABLE prover_campaigns ADD COLUMN lead_mode VARCHAR(12) NOT NULL DEFAULT 'periodic'";
        $migrations[] = 'ALTER TABLE prover_campaigns ADD COLUMN question_ids_json TEXT NULL'; // a proof search on several chosen questions
        $migrations[] = 'ALTER TABLE prover_rounds ADD COLUMN escalation VARCHAR(8) NULL'; // why the stronger model of an adaptive worker took the round
        // MySQL cut kinds longer than 10 characters, such as "consolidate": room for procedure names, and the cut rows repaired.
        if (!self::isSqlite()) $migrations[] = 'ALTER TABLE ai_tasks MODIFY kind VARCHAR(40) NOT NULL';
        // A task's result holds an answer of up to 20,000 characters, which TEXT (64 KB) could not hold once escaped (16 December 2026).
        if (!self::isSqlite()) $migrations[] = 'ALTER TABLE ai_tasks MODIFY result_json MEDIUMTEXT NULL';
        // The objects a notation entry is written with, X and Y in "Y \\leq X", and their type: it applies to those only.
        $migrations[] = 'ALTER TABLE notations ADD COLUMN params_json TEXT NULL';
        // Whether a source check had the text of the source: one made blind is made again once the source is readable.
        $migrations[] = 'ALTER TABLE fact_source_checks ADD COLUMN had_source TINYINT(1) NULL';
        $migrations[] = 'ALTER TABLE fact_source_checks ADD COLUMN read_source VARCHAR(30) NULL';
        // The AI requests a person made, against their daily limit. Before, every task without a dedupe key counted, sweeps included:
        // the platform's own upkeep counted against whoever's client asked for work. The count starts afresh: the window is 24 hours.
        $migrations[] = 'ALTER TABLE ai_tasks ADD COLUMN counted TINYINT(1) NOT NULL DEFAULT 0';
        // Where a long run stands (a proof search: its state, agents and latest steps), sent by its client with each heartbeat.
        $migrations[] = 'ALTER TABLE ai_tasks ADD COLUMN progress_json TEXT NULL';
        $migrations[] = 'ALTER TABLE ai_tasks ADD COLUMN progress_at DATETIME NULL';
        $migrations[] = 'ALTER TABLE ai_clients ADD COLUMN hold_reason VARCHAR(1000) NULL';
        $migrations[] = 'ALTER TABLE ai_clients ADD COLUMN hold_until DATETIME NULL';
        // A question the AI asks the members about its rewrite or its check of a source: shown until a person answers it.
        $migrations[] = 'ALTER TABLE fact_rephrasings ADD COLUMN doubt_text TEXT NULL';
        $migrations[] = 'ALTER TABLE fact_source_checks ADD COLUMN doubt_text TEXT NULL';
        // One AI review per model, not per member: the new key first, so that the foreign key on fact_id always has an index.
        // SQLite cannot change a table's keys: an existing local database keeps one review per member (FactController::recordReview).
        if (!self::isSqlite()) {
            $migrations[] = 'ALTER TABLE fact_reviews ADD UNIQUE KEY uq_fact_review_model (fact_id, revision_no, reviewer_id, reviewer_kind, ai_model)';
            $migrations[] = 'ALTER TABLE fact_reviews DROP INDEX uq_fact_review';
        }
        // Projects are private until an owner opens them: a public one shows its card to signed-in researchers, who can ask to join.
        $migrations[] = "ALTER TABLE projects ADD COLUMN visibility VARCHAR(10) NOT NULL DEFAULT 'private'";
        // A conversation is open to chosen people ('chosen', as before) or to the whole project, present and future members ('project').
        $migrations[] = "ALTER TABLE conversations ADD COLUMN visibility VARCHAR(10) NOT NULL DEFAULT 'chosen'";
        foreach (['facts_recent' => 'facts(project_id, deleted_at, updated_at, id)', 'activity_type' => 'activity(project_id, item_type, id)',
                  'tasks_by_kind' => 'ai_tasks(project_id, kind, status, id)', 'fact_paper' => 'fact_sources(source_type, source_id, fact_id)',
                  'journal_by_type' => 'journal(project_id, item_type, id)',
                  // The overview's work lists: disputed facts without a repair under way, and the facts most worth checking.
                  'proof_repair_fact' => 'proof_repairs(fact_id, revision_no)', 'browse_status' => 'fact_browse(project_id, status)',
                  'browse_score' => 'fact_browse(project_id, score)'] as $name => $target) {
            $migrations[] = "CREATE INDEX idx_$name ON $target";
        }
        foreach ($migrations as $m) {
            try { self::pdo()->exec($m); } catch (\PDOException) { /* already applied */ }
        }
        // Which links of a question an AI client made, for the facts it found while working on it. Links made before the column
        // existed are read once from their facts: a link the client of the fact's own author made within a day of the fact.
        try {
            self::pdo()->exec('ALTER TABLE question_links ADD COLUMN ai_model VARCHAR(120) NULL');
            self::backfillLinkModels();
        } catch (\PDOException) { /* already applied */ }
        self::pdo()->exec("UPDATE ai_tasks SET kind = 'consolidate' WHERE kind = 'consolidat'");
        // Reference titles lost the braces of their formulas ($\emptyset^{(\omega)}$ became $\emptyset^(ω)$): read again from their BibTeX.
        self::retitleBibFormulas();
        // The facts earlier proof searches found, linked to their questions: only searches started from the app had linked theirs.
        FoundFacts::backfill();
        // "Seen" in Mail starts from the last reading already recorded.
        self::pdo()->exec('UPDATE conversation_participants SET seen_at = last_read_at WHERE seen_at IS NULL AND last_read_at IS NOT NULL');
        // Every member takes part in a whole-project conversation, whichever way they joined.
        Access::syncProjectConversations();
        // Existing AI content gets its author's model, or an explicit "unspecified".
        $agentModel = fn(string $col) => "COALESCE((SELECT u.ai_model FROM users u WHERE u.id = $col), 'unspecified')";
        $agents = "(SELECT id FROM users WHERE kind = 'agent')";
        foreach ([
            "UPDATE messages SET ai_model = {$agentModel('messages.author_id')} WHERE ai_model IS NULL AND author_id IN $agents",
            "UPDATE comments SET ai_model = {$agentModel('comments.author_id')} WHERE ai_model IS NULL AND author_id IN $agents",
            "UPDATE bib_entries SET ai_model = {$agentModel('bib_entries.created_by')} WHERE ai_model IS NULL AND created_by IN $agents",
            "UPDATE documents SET ai_model = {$agentModel('documents.created_by')} WHERE origin = 'ai' AND (ai_model IS NULL OR ai_model = '')",
            "UPDATE document_versions SET ai_model = (SELECT d.ai_model FROM documents d WHERE d.id = document_versions.document_id)
             WHERE ai_model IS NULL AND document_id IN (SELECT id FROM documents WHERE origin = 'ai')",
        ] as $backfill) {
            self::pdo()->exec($backfill);
        }
        // Extractions from before PDFs were tracked are attributed to the PDF now attached.
        self::pdo()->exec("UPDATE ai_tasks SET source_blob_id = (SELECT b.pdf_blob_id FROM bib_entries b WHERE b.id = ai_tasks.source_id)
                           WHERE kind = 'extract' AND source_type = 'bib' AND source_blob_id IS NULL");
        // Bibliography display fields are derived from the BibTeX fields: refresh them.
        foreach (self::pdo()->query('SELECT id, title, authors, venue, fields_json FROM bib_entries')->fetchAll() as $b) {
            $c = BibTex::columns(json_decode($b['fields_json'], true) ?: []);
            if ($c['title'] !== $b['title'] || $c['authors'] !== $b['authors'] || $c['venue'] !== $b['venue']) {
                self::update('bib_entries', ['title' => $c['title'], 'authors' => $c['authors'], 'venue' => $c['venue']], 'id = :id', ['id' => $b['id']]);
            }
        }
        // Pieces of symbols cut at a LaTeX thin space, X\\ out of X\\,\\tilde\\in\\,U, before the cut was fixed.
        \App\Controllers\NotationController::repairCut();
        \App\Sanitizer::repairMathMarkup();
        \App\Sanitizer::repairStoredControls();
        \App\Sanitizer::repairDisplayMath();
        // Labels (*) and (**) of proofs read as marks of emphasis (23 December 2026).
        \App\Sanitizer::repairLabels();
        // Danus ids as plain text, and as @{fact:<Danus id>} references (fact 1993, 8 December 2026).
        \App\Controllers\FactController::relinkPlainDanusIds();
        // Debug records that carried a member's e-mail and organization id (8 December 2026).
        \App\Controllers\AiTaskController::scrubTraces();
        // Also the repairs whose round with the paper ended without it: the instructions did not say where the paper was.
        \App\ProofRepair::reopenWithPapers();
        \App\StatementFix::sameStatementsAsProofs();
        \App\ProofRepair::dropRetractedAll();
        \App\Relink::counterexampleDeps();
        \App\Relink::needsOldRepairs();
        \App\StatementFix::afterGaps();
        \App\StatementFix::autoDecideAll(); // corrections that facts wait for no longer wait for a member
        \App\Controllers\ConsolidationController::dropUnsureProgress();
        // Existing AI content is attributed to the owner who issued the agent's token, or to its author.
        foreach (['messages' => 'author_id', 'comments' => 'author_id', 'bib_entries' => 'created_by', 'document_versions' => 'uploaded_by',
                  'fact_revisions' => 'author_id', 'fact_reviews' => 'reviewer_id', 'fact_lean' => 'created_by'] as $t => $col) {
            self::pdo()->exec("UPDATE $t SET ai_user_id = COALESCE((SELECT MAX(k.created_by) FROM api_tokens k WHERE k.agent_user_id = $t.$col), $t.$col)
                               WHERE ai_user_id IS NULL AND ai_model IS NOT NULL");
        }
    }

    /** The model of the links AI clients made before links recorded it: see install(). Public for the migration test. */
    /** Titles of references whose BibTeX title has a formula, as BibTex::plain reads them now. Idempotent. @return int changed */
    public static function retitleBibFormulas(): int
    {
        $n = 0;
        foreach (self::all("SELECT id, title, fields_json FROM bib_entries WHERE fields_json LIKE '%$%'") as $b) {
            $title = BibTex::plain((string)((json_decode((string)$b['fields_json'], true) ?: [])['title'] ?? ''));
            if ($title === '' || $title === $b['title']) continue;
            self::run('UPDATE bib_entries SET title = ? WHERE id = ?', [$title, $b['id']]);
            $n++;
        }
        return $n;
    }

        public static function backfillLinkModels(): int
    {
        $n = 0;
        foreach (self::all("SELECT l.id, l.created_at AS linked_at, f.created_at, f.ai_model FROM question_links l
                            JOIN facts f ON f.id = l.target_id AND l.target_type = 'fact'
                            WHERE l.ai_model IS NULL AND f.ai_model IS NOT NULL AND l.created_by = f.created_by") as $x) {
            $gap = strtotime((string)$x['linked_at']) - strtotime((string)$x['created_at']);
            if ($gap < 0 || $gap > 86400) continue;
            self::run('UPDATE question_links SET ai_model = ? WHERE id = ?', [$x['ai_model'], $x['id']]);
            $n++;
        }
        return $n;
    }
}
