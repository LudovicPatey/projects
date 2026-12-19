<?php
declare(strict_types=1);

namespace App;

/**
 * The route board of a proof search, after Pharos: every route its leads considered, kept from one run to the next whatever AI runs it.
 *
 * Until 19 December 2026 a lead could declare a route dead because nothing moved on it, which says as much about the AI as about the
 * route: a weaker model closed it, no record said which, and a stronger one that took over read it as dead. The board was also what
 * the last lead sent, 16 routes at most, so that closed ones left it with their reasons. Now a route is dead only when a fact one may
 * build on refutes or settles it, or when another route took it over; any other is parked. Each route records the models that led and
 * worked on it, and the pairs (lead, worker) that decided to leave it closed, so that the next ones know what is theirs to review.
 */
final class RouteBoard
{
    public const STATUSES = ['primary', 'secondary', 'parked', 'dead', 'untried'];
    public const PROGRESS = ['substantial', 'modest', 'none', 'untested'];
    public const ORIGINS = ['expert', 'team', 'literature', 'lead'];
    public const CLOSED = ['parked', 'dead'];
    private const MAX = 80;        // routes kept, closed ones included
    private const MAX_MODELS = 12; // models, or pairs of them, recorded on a route

    /** A saved board with every field: each route has an id that stays the same, also one saved before routes had ids. */
    public static function saved(mixed $routes): array
    {
        $routes = array_values(array_filter(is_array($routes) ? $routes : [], 'is_array'));
        $next = max([0, ...array_map(fn($r) => (int)($r['id'] ?? 0), $routes)]);
        foreach ($routes as &$r) {
            $r['id'] = (int)($r['id'] ?? 0) ?: ++$next;
            $r += ['closed_by' => [], 'merged_into' => null, 'leads' => [], 'workers' => [], 'reviewed' => []];
        }
        return $routes;
    }

    /** The facts an answer says closed its routes, to look up whether one may build on them. @return list<int> */
    public static function closers(mixed $raw): array
    {
        $ids = [];
        foreach (is_array($raw) ? $raw : [] as $r) if (is_array($r)) array_push($ids, ...self::ids($r['closed_by'] ?? null));
        return array_values(array_unique($ids));
    }

    /**
     * The board after a lead's answer. A route left out stays as it is. A route said dead with no usable fact, and not merged into
     * another, is parked.
     *
     * @param list<array> $old the saved board @param mixed $raw the answer's routes, null for none
     * @param array<int, list<string>> $worked by lane of the saved plan, the models that worked in it since
     * @param array<int, bool> $usable of closers(): whether one may build on the fact
     * @return array{0: list<array>, 1: list<string>} the board, and the names of the routes parked instead of dead
     */
    public static function apply(mixed $old, mixed $raw, int $lanes, ?string $lead, ?string $worker, array $worked, array $usable): array
    {
        $old = self::saved($old);
        foreach ($old as &$r) foreach ($r['lanes'] ?? [] as $l) $r['workers'] = self::add($r['workers'], ...($worked[$l] ?? []));
        unset($r);
        $onLanes = fn($x) => array_values(array_unique(array_filter(self::ints($x), fn($i) => $i >= 0 && $i < $lanes)));
        if (!is_array($raw)) return [array_map(fn($r) => ['lanes' => $onLanes($r['lanes'] ?? null)] + $r, $old), []];

        $byId = array_column($old, null, 'id');
        $byName = [];
        foreach ($old as $r) $byName[self::key((string)$r['name'])] ??= $r['id'];
        $next = max([0, ...array_keys($byId)]);
        $raw = array_values(array_filter(array_slice($raw, 0, self::MAX), fn($x) => is_array($x) && self::text($x, 'name', 200) !== ''));
        // A client from before 1.26.43 sends the whole board without ids: an open route it left out was dropped or renamed on purpose.
        $knowsIds = !$raw || array_filter($raw, fn($x) => array_key_exists('id', $x)) !== [];
        $sent = $claimsDead = [];
        foreach ($raw as $x) {
            $id = is_numeric($x['id'] ?? null) ? (int)$x['id'] : 0;
            if (!isset($byId[$id]) || isset($sent[$id])) $id = $byName[self::key(self::text($x, 'name', 200))] ?? 0;
            if (!$id || isset($sent[$id])) $id = ++$next;
            $was = $byId[$id] ?? ['leads' => [], 'workers' => [], 'reviewed' => []];
            $pick = fn($k, $list, $default) => in_array($x[$k] ?? null, $list, true) ? $x[$k] : $default;
            $r = ['id' => $id, 'name' => self::text($x, 'name', 200), 'mechanism' => self::text($x, 'mechanism', 4000), 'origin' => $pick('origin', self::ORIGINS, 'lead'),
                'status' => $pick('status', self::STATUSES, 'untried'), 'progress' => $pick('progress', self::PROGRESS, 'untested'),
                'evidence' => self::text($x, 'evidence', 4000), 'frontier' => self::text($x, 'frontier', 4000), 'obstruction' => self::text($x, 'obstruction', 4000), 'revisit' => self::text($x, 'revisit', 2000),
                'lanes' => $onLanes($x['lanes'] ?? null),
                // The team's strategy the route develops, if any: the caller checks it against the question.
                'strategy' => is_numeric($x['strategy'] ?? null) && (int)$x['strategy'] > 0 ? (int)$x['strategy'] : null,
                'closed_by' => [], 'merged_into' => null, 'leads' => self::add($was['leads'], $lead), 'workers' => $was['workers'], 'reviewed' => $was['reviewed']];
            if (in_array($r['status'], self::CLOSED, true)) {
                $r['lanes'] = [];
                // A closed route is shown shortened to the lead: what it sends back empty is what it did not change.
                foreach (['mechanism', 'evidence', 'frontier', 'obstruction', 'revisit'] as $k) if ($r[$k] === '') $r[$k] = (string)($was[$k] ?? '');
                if ($worker !== null) $r['reviewed'] = self::add($r['reviewed'], self::pair($lead, $worker));
            }
            if ($r['status'] === 'dead') $claimsDead[$id] = [array_values(array_filter(self::ids($x['closed_by'] ?? null), fn($f) => $usable[$f] ?? false)),
                is_numeric($x['merged_into'] ?? null) ? (int)$x['merged_into'] : 0, array_key_exists('closed_by', $x)];
            $sent[$id] = $r;
        }
        $out = [];
        foreach ($old as $r) {
            if (isset($sent[$r['id']])) $out[$r['id']] = $sent[$r['id']];
            elseif ($knowsIds || in_array($r['status'] ?? '', self::CLOSED, true)) $out[$r['id']] = ['lanes' => []] + $r;
        }
        $out += $sent;
        $parked = [];
        foreach ($claimsDead as $id => [$facts, $into, $says]) {
            $alive = isset($out[$into]) && $into !== $id && $out[$into]['status'] !== 'dead';
            // An earlier client cannot say what closed a route: what is recorded stays, and otherwise the next lead reviews it.
            if (!$says && ($byId[$id]['status'] ?? '') === 'dead') [$facts, $into] = [$byId[$id]['closed_by'], (int)$byId[$id]['merged_into']];
            $out[$id]['closed_by'] = $facts;
            $out[$id]['merged_into'] = $alive && !$facts ? $into : null;
            if ($facts || $alive || !$says) continue;
            $out[$id]['status'] = 'parked';
            $parked[] = $out[$id]['name'];
        }
        return [self::fit(array_values($out)), $parked];
    }

    /** Whether a fact, or the route that took it over, explains why the route is closed. */
    public static function settled(array $r): bool
    {
        return ($r['status'] ?? '') === 'dead' && (($r['closed_by'] ?? []) || ($r['merged_into'] ?? null));
    }

    /** Why a route is closed, for a reader; '' for an open route. */
    public static function why(array $r): string
    {
        if (!in_array($r['status'] ?? '', self::CLOSED, true)) return '';
        if ($r['closed_by'] ?? []) return 'closed by ' . implode(', ', array_map(fn($f) => "fact $f", $r['closed_by']));
        if ($r['merged_into'] ?? null) return "taken over by route {$r['merged_into']}";
        return 'no checked fact rules it out';
    }

    public static function pair(?string $lead, ?string $worker): string
    {
        return ($lead ?: '?') . ' + ' . ($worker ?: '?');
    }

    /** At most MAX routes: the oldest ones a fact settles leave first, since the fact stays; then the oldest parked ones. */
    private static function fit(array $routes): array
    {
        $over = count($routes) - self::MAX;
        if ($over <= 0) return $routes;
        $rank = fn($r) => self::settled($r) ? 0 : (in_array($r['status'], self::CLOSED, true) ? 1 : 2);
        $order = $routes;
        usort($order, fn($a, $b) => [$rank($a), $a['id']] <=> [$rank($b), $b['id']]);
        $gone = array_flip(array_column(array_slice($order, 0, $over), 'id'));
        return array_values(array_filter($routes, fn($r) => !isset($gone[$r['id']])));
    }

    private static function add(array $list, ?string ...$new): array
    {
        return array_slice(array_values(array_unique(array_merge($list, array_filter($new)))), -self::MAX_MODELS);
    }

    private static function key(string $name): string
    {
        return mb_strtolower(trim((string)preg_replace('/\s+/u', ' ', $name)));
    }

    private static function ints(mixed $x): array
    {
        return array_map('intval', array_filter(is_array($x) ? $x : [], 'is_numeric'));
    }

    private static function ids(mixed $x): array
    {
        return array_slice(array_values(array_unique(array_filter(self::ints($x), fn($i) => $i > 0))), 0, 20);
    }

    private static function text(array $x, string $k, int $n): string
    {
        return mb_substr(trim(is_scalar($x[$k] ?? null) ? (string)$x[$k] : ''), 0, $n);
    }
}
