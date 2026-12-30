<?php
declare(strict_types=1);

namespace App;

/**
 * What a page derives from a whole project, kept between requests: the fact graph (FactController::graph), the notation each fact is written
 * in (NotationController::factHashes) the symbols several facts define (NotationController::shared) and the
 * order in which proofs wait for a check (Verification::rank) each cost a pass over every fact, review and proof, which with thousands of facts was
 * most of the time of each page that shows them. Each is kept in storage_path/cache under a fingerprint of everything it reads: the
 * last row added to each of its tables, the number of rows of those without ids, the project's journal entries for those tables (every
 * update and deletion made through Db, the soft deletion of a fact included), the last update time of its facts, and the server's
 * code. Any change gives another fingerprint, and the value is computed again: an old one is never used.
 */
final class ProjectCache
{
    /** What each value reads: tables rows are added to (by their last id), tables without ids (by their count), journal entries, people. */
    private const READS = [
        'graph' => ['added' => ['facts', 'fact_revisions', 'fact_reviews', 'fact_proofs', 'fact_proof_reviews', 'fact_source_checks', 'fact_ref_links',
            'fact_sources', 'fact_lean', 'comments', 'proof_repairs'], 'counted' => ['fact_deps', 'fact_stars'], 'journal' => "item_type LIKE 'fact%' OR item_type IN ('comments', 'proof_repairs')", 'people' => true],
        // The graph, and the questions its answers rest on.
        'rank' => ['added' => ['facts', 'fact_revisions', 'fact_reviews', 'fact_proofs', 'fact_proof_reviews', 'fact_source_checks', 'fact_ref_links',
            'fact_sources', 'fact_lean', 'comments', 'proof_repairs', 'question_answers', 'open_questions'], 'counted' => ['fact_deps', 'fact_stars'],
            'journal' => "item_type LIKE 'fact%' OR item_type IN ('comments', 'proof_repairs', 'question_answers', 'open_questions')", 'people' => true],
        'fact-hashes' => ['added' => ['facts', 'fact_revisions', 'notations'], 'counted' => [], 'journal' => "item_type IN ('facts', 'fact_revisions', 'notations')", 'people' => false],
        'notation-shared' => ['added' => ['facts', 'fact_revisions', 'fact_rephrasings', 'notations', 'notation_classes'], 'counted' => [],
            'journal' => "item_type IN ('facts', 'fact_revisions', 'fact_rephrasings', 'notations', 'notation_classes')", 'people' => false],
    ];

    /** How many times each value was computed in this request, rather than read: tests check that a page computes each at most once. */
    public static array $computed = [];

    /** @var array<string, array{0: string, 1: mixed}> by project and name: the fingerprint and value already read in this request */
    private static array $memo = [];

    /** @param callable(): mixed $compute @param string $variant tells apart values of the same reads, such as for other arguments */
    public static function get(int $pid, string $name, callable $compute, string $variant = ''): mixed
    {
        $key = "$name-$pid" . ($variant !== '' ? '-' . preg_replace('/[^a-z0-9]/i', '', $variant) : '');
        $fingerprint = self::fingerprint($pid, $name);
        if ((self::$memo[$key][0] ?? null) === $fingerprint) return self::$memo[$key][1];
        unset(self::$memo[$key]); // the value from before a change is not held while the new one is read or computed
        $file = self::file($key);
        $found = $file ? self::read($file, $fingerprint) : null;
        if ($found === null) {
            self::$computed[$name] = (self::$computed[$name] ?? 0) + 1;
            $found = [$compute()];
            // Inside a transaction the value may hold rows that a rollback takes back, and their ids may be given again: not kept.
            if ($file && !Db::pdo()->inTransaction()) self::write($file, $fingerprint, $found);
        }
        self::$memo[$key] = [$fingerprint, $found[0]];
        return $found[0];
    }

    /** One round trip (two with people), each subquery reading an index: a primary key's end, the journal's (project_id, id) from its end. */
    public static function fingerprint(int $pid, string $name): string
    {
        $r = self::READS[$name];
        $parts = array_merge(array_map(fn($t) => "(SELECT MAX(id) FROM $t) AS $t", $r['added']), array_map(fn($t) => "(SELECT COUNT(*) FROM $t) AS $t", $r['counted']));
        $row = Db::one('SELECT ' . implode(', ', $parts) . ",
            (SELECT id FROM journal WHERE project_id = ? AND ({$r['journal']}) ORDER BY id DESC LIMIT 1) AS changed,
            (SELECT MAX(updated_at) FROM facts WHERE project_id = ?) AS updated", [$pid, $pid]);
        // Names and kinds of authors and reviewers: a person renamed is renamed in the graph. Changes nothing reads, such as a sign-in or
        // the AI queue's bookkeeping, leave every value as it is.
        $people = $r['people'] ? Db::all('SELECT id, name, kind FROM users ORDER BY id') : null;
        return sha1(json_encode([$name, $pid, $row, $people, self::code()]));
    }

    /**
     * What a computation reads of each fact's current revision, kept between requests so that only the facts that changed since are read
     * again: a new fact or revision, or a change the journal recorded (an edited revision, a new title, a deletion). Reading the text
     * of every fact took most of the time with thousands of them. $version names what $read derives: another one reads every fact.
     * @param callable(list<int>): array<int, mixed> $read by fact id, for these facts
     * @return array<int, mixed> by fact id, for every fact of the project not deleted, in the order of the database
     */
    public static function perFact(int $pid, string $name, string $version, callable $read): array
    {
        // The journal's position first: what changes while the facts are read is read again next time.
        $mark = (int)Db::value("SELECT id FROM journal WHERE project_id = ? AND item_type IN ('facts', 'fact_revisions') ORDER BY id DESC LIMIT 1", [$pid]);
        $current = [];
        foreach (Db::all('SELECT f.id, r.id AS rev FROM facts f JOIN fact_revisions r ON r.fact_id = f.id AND r.revision_no = f.current_revision
                          WHERE f.project_id = ? AND f.deleted_at IS NULL', [$pid]) as $f) $current[(int)$f['id']] = (int)$f['rev'];
        $file = self::file("$name-$pid");
        $state = $file ? (self::read($file, 'state')[0] ?? null) : null;
        $known = is_array($state) && ($state['version'] ?? null) === $version . '|' . self::code() ? $state['facts'] : [];
        $stale = [];
        if ($known) {
            $byRev = array_flip($current);
            foreach (Db::all("SELECT item_type, item_id FROM journal WHERE project_id = ? AND id > ? AND item_type IN ('facts', 'fact_revisions')", [$pid, (int)$state['mark']]) as $j) {
                $fid = $j['item_type'] === 'facts' ? (int)$j['item_id'] : ($byRev[(int)$j['item_id']] ?? null);
                if ($fid !== null) $stale[$fid] = true;
            }
        }
        $todo = array_keys(array_filter($current, fn($rev, $fid) => isset($stale[$fid]) || ($known[$fid][0] ?? null) !== $rev, ARRAY_FILTER_USE_BOTH));
        foreach (array_chunk($todo, 200) as $ids) foreach ($read($ids) as $fid => $value) $known[(int)$fid] = [$current[(int)$fid], $value];
        $out = [];
        foreach ($current as $fid => $rev) if (isset($known[$fid])) $out[$fid] = $known[$fid][1];
        // Not inside a transaction: what it holds could be taken back.
        if ($file && !Db::pdo()->inTransaction() && ($todo || !is_array($state) || (int)$state['mark'] !== $mark || count($known) !== count($out))) {
            self::write($file, 'state', [['version' => $version . '|' . self::code(), 'mark' => $mark, 'facts' => array_intersect_key($known, $current)]]);
        }
        return $out;
    }

    /**
     * For the few requests that show a whole project at once (its export, the audit's facts): they hold the graph, the rank, the notation
     * and what waits for each AI pass together, more than the limit of a page. The export of 7,900 facts ran out of 256 MB (30 December
     * 2026). Never lowers the limit.
     */
    public static function wholeProject(): void
    {
        $v = trim((string)ini_get('memory_limit'));
        $limit = (int)$v * (['g' => 1 << 30, 'm' => 1 << 20, 'k' => 1 << 10][strtolower(substr($v, -1))] ?? 1);
        if ($limit > 0 && $limit < self::WHOLE) @ini_set('memory_limit', (string)self::WHOLE);
    }
    private const WHOLE = 1 << 30;

    /** Forget what this request read: after a rollback, and for tests that change the database behind the server's back. */
    public static function forget(): void { self::$memo = []; }

    /** The server's code: a deployment that changes how a value is computed gives another fingerprint. */
    private static function code(): string
    {
        static $code = null;
        if ($code !== null) return $code;
        $parts = [];
        foreach (array_merge(glob(__DIR__ . '/*.php') ?: [], glob(__DIR__ . '/Controllers/*.php') ?: []) as $f) $parts[] = basename($f) . ':' . filesize($f) . ':' . filemtime($f);
        return $code = sha1(implode(';', $parts));
    }

    private static function file(string $key): ?string
    {
        $root = rtrim((string)Config::get('storage_path'), '/');
        if ($root === '') return null;
        $dir = "$root/cache";
        if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) return null;
        return "$dir/$key.bin";
    }

    /** @return ?array{0: mixed} the value, or null when the file is missing, stale or unreadable */
    private static function read(string $file, string $fingerprint): ?array
    {
        $h = @fopen($file, 'rb');
        if (!$h) return null;
        try {
            if (rtrim((string)fgets($h), "\n") !== $fingerprint) return null;
            $found = @unserialize((string)stream_get_contents($h), ['allowed_classes' => false]);
            return is_array($found) && array_key_exists(0, $found) ? $found : null;
        } finally {
            fclose($h);
        }
    }

    /** Written aside then renamed: a reader sees the old file or the new one, never half of one. A failure only costs the next request. */
    private static function write(string $file, string $fingerprint, array $found): void
    {
        $tmp = $file . '.' . bin2hex(random_bytes(6));
        $h = @fopen($tmp, 'wb');
        $ok = $h && @fwrite($h, $fingerprint . "\n") !== false && self::put($h, $found);
        if ($h) $ok = fclose($h) && $ok;
        if (!$ok || !@rename($tmp, $file)) @unlink($tmp);
    }

    /**
     * serialize($value), written piece by piece: as one text it took as much memory again as a whole project's graph, twice. The
     * serialized form of an array is that of its keys and values one after the other. For plain data only: no objects, no references.
     * @param resource $h
     */
    private static function put($h, mixed $value, int $depth = 0): bool
    {
        if (!is_array($value) || $depth > 2 || !$value) {
            $s = serialize($value);
            return @fwrite($h, $s) === strlen($s);
        }
        if (@fwrite($h, 'a:' . count($value) . ':{') === false) return false;
        foreach ($value as $k => $v) if (@fwrite($h, serialize($k)) === false || !self::put($h, $v, $depth + 1)) return false;
        return @fwrite($h, '}') !== false;
    }
}
