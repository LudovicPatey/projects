<?php
declare(strict_types=1);

namespace App;

use App\Controllers\FactController;

/**
 * Work that waits for a step that will never come. Each AI pipeline leaves an item in a state that says who acts next: an AI pass,
 * a client able to do it, or people. This compares that state with what the queue will actually do, and reports:
 *  - "stuck": an item the platform says an AI will handle, but no pass will ever take it, so a bug or a broken state;
 *  - "waiting": items left, by design, to people or to a client that is not running, with how many and why.
 * Read by the audit (`GET /api/audit/health`) and by the owners of a project (`GET /api/projects/{id}/health`).
 */
final class Health
{
    private const TASK_DAYS = 1;        // a pending task older than this waits for a client able to do it
    private const LEASE_HOURS = 1;      // a running task whose lease ended this long ago was never taken back
    private const SWEEP_HOURS = 6;      // work for a sweep, no sweep open, and none finished for this long: the sweep is not queued

    /** @return array{stuck: list<array>, waiting: list<array>, at: string} */
    public static function report(int $pid): array
    {
        $stuck = []; $waiting = [];
        $graph = FactController::graph($pid);
        $byId = array_column($graph['facts'], null, 'id');

        // Cited results nobody accepted: a source check comes, or its last counted check leaves it to people.
        $sourceDue = [];
        foreach (Sweeps::sourceCandidates($pid, $graph) as $group) foreach (array_column($group, 0) as $id) $sourceDue[(int)$id] = true;
        $people = [];
        foreach ($graph['facts'] as $f) {
            if ($f['basis'] !== 'cited' || $f['status'] !== 'unchecked' || $f['retracted_at'] !== null || isset($sourceDue[(int)$f['id']])) continue;
            $checks = Db::all('SELECT verdict, ai_model FROM fact_source_checks WHERE fact_id = ? AND revision_no = ? ORDER BY id DESC', [$f['id'], $f['current_revision']]);
            $verdict = FactBasis::sourceVerdict($checks, $f['ai_model']);
            if ($verdict !== null) $people[$verdict][] = (int)$f['id'];
            else $stuck[] = ['kind' => 'source_check', 'fact_id' => (int)$f['id'], 'label' => $f['label'],
                'why' => $checks ? 'Only the model that wrote it checked its source, and no other model is asked to.' : 'No check of its source was made, and none is due.'];
        }
        $why = ['unreadable' => 'the AI could not read the cited work', 'secondhand' => 'the AI read only what others say of the cited work', 'not_found' => 'the AI did not find it in the cited work', 'differs' => 'the cited work states something else'];
        foreach ($people as $v => $ids) $waiting[] = ['kind' => 'source_check', 'who' => 'people', 'count' => count($ids), 'fact_ids' => $ids,
            'why' => 'Cited results to accept or correct: ' . ($why[$v] ?? $v) . '.'];

        // Proofs that wait for an independent review: a review sweep takes them, or they are left to people or to another company's AI.
        $rank = Verification::rank($pid, $graph);
        $due = array_flip(Sweeps::reviewCandidates($pid, $graph, $rank)) + Sweeps::beingChecked($pid); // the second: an AI reads them now
        $readers = Sweeps::reviewReaders($pid);
        $around = Verification::companiesAround($pid);
        $left = []; $company = [];
        foreach ($rank as $id => $x) {
            if (!in_array($x['level'], ['none', 'same_ai'], true) || isset($due[$id])) continue;
            $f = $byId[$id] ?? null;
            if (!$f || $f['retracted_at'] !== null) continue;
            $read = array_filter(array_unique($readers[$id . ':' . (int)$f['current_revision']] ?? []), fn($m) => !Verification::sameModel($m, $f['ai_model'] ?? null));
            if (count($read) >= Sweeps::REVIEW_READERS) $left[] = (int)$id;
            elseif ($x['level'] === 'same_ai' && !array_diff($around, $x['checked_by'])) $company[] = (int)$id;
            elseif (Config::get('sweeps.review', true)) $stuck[] = ['kind' => 'proof_review', 'fact_id' => (int)$id, 'label' => $f['label'], 'why' => 'Its proof waits for an independent review, but no review sweep would take it.'];
        }
        if ($left) $waiting[] = ['kind' => 'proof_review', 'who' => 'people', 'count' => count($left), 'fact_ids' => $left, 'why' => 'Proofs two models read without reviewing them: left to people.'];
        if ($company) $waiting[] = ['kind' => 'proof_review', 'who' => 'client', 'count' => count($company), 'fact_ids' => $company, 'why' => 'Proofs an AI of their own company found correct: they wait for an AI of another company.'];

        // Repairs, corrections and relinks in a step an AI takes: some model seen in the project may take each, or it waits for one.
        $models = self::modelsAround($pid);
        foreach ([['repair', 'proof_repair', ProofRepair::class, 'repair'], ['recheck', 'repair_check', ProofRepair::class, 'check'], ['fix', 'statement_fix', StatementFix::class, 'revise'],
                  ['fixcheck', 'fix_check', StatementFix::class, 'verify'], ['relink', 'relink', Relink::class, 'relink'], ['relcheck', 'relink_check', Relink::class, 'relcheck']] as [$sweep, $kind, $class, $step]) {
            $rows = $class::due($pid, $step);
            if (!$rows) continue;
            // Each on its own, not the batch a model would take now: 37 repairs behind a first batch of three were said to wait for a
            // model nobody has, while Claude could take them all (30 December 2026).
            $taken = [];
            foreach ($models as $m) {
                $with = array_values(array_unique(array_filter([...Verification::companiesAround($pid), Verification::company($m)])));
                foreach ($rows as $r) if ($class::mayTake($r, $m, $with)) $taken[(int)$r['id']] = true;
            }
            $ids = array_map(fn($r) => (int)$r['id'], $rows);
            $nobody = array_values(array_filter($ids, fn($id) => !isset($taken[$id])));
            if ($nobody) $waiting[] = ['kind' => $kind, 'who' => 'client', 'count' => count($nobody), 'ids' => $nobody, 'why' => 'No model seen in this project in the last 30 days may take them: they wait for a client of another company.'];
        }

        // A fact whose proof needed a superseded statement must have a repair of its proof: without one, nothing will ever settle it.
        foreach (Db::all("SELECT r.fact_id, f.label FROM proof_repairs r JOIN facts f ON f.id = r.fact_id AND f.current_revision = r.revision_no AND f.deleted_at IS NULL AND f.retracted_at IS NULL
                          WHERE r.project_id = ? AND r.kind = 'relink' AND r.state = 'needs_old'
                            AND NOT EXISTS (SELECT 1 FROM proof_repairs x WHERE x.kind = 'proof' AND x.fact_id = r.fact_id AND x.revision_no = r.revision_no)", [$pid]) as $x) {
            $stuck[] = ['kind' => 'relink', 'fact_id' => (int)$x['fact_id'], 'label' => $x['label'], 'why' => 'Its proof needed a superseded statement, and no repair of it started.'];
        }

        // Sweeps with work and no task queued for long: the scheduler does not reach them.
        foreach (array_keys(Sweeps::KINDS) as $sweep) {
            if (Sweeps::open($pid, $sweep) !== null || !Sweeps::hasWork($pid, $sweep)) continue;
            $last = Db::value("SELECT MAX(finished_at) FROM ai_tasks WHERE project_id = ? AND kind = ? AND source_type = 'sweep'", [$pid, Sweeps::KINDS[$sweep]]);
            // Never run: the work counts from the first fact of the project, so that a project just started is not reported.
            $since = $last ?: Db::value('SELECT MIN(created_at) FROM facts WHERE project_id = ?', [$pid]);
            if (!$since || strtotime($since . ' UTC') > time() - 3600 * self::SWEEP_HOURS) continue;
            $stuck[] = ['kind' => 'sweep', 'sweep' => $sweep, 'last_finished' => $last, 'why' => 'Work waits, and no sweep of this kind was queued for ' . self::SWEEP_HOURS . ' hours.'];
        }

        // Tasks: pending for days (no client able to do them is running), or running with a lease that ended long ago.
        $old = gmdate('Y-m-d H:i:s', time() - 86400 * self::TASK_DAYS);
        foreach (Db::all("SELECT kind, COUNT(*) AS n, MIN(created_at) AS since, GROUP_CONCAT(id) AS ids FROM ai_tasks WHERE project_id = ? AND status = 'pending' AND created_at < ? GROUP BY kind", [$pid, $old]) as $t) {
            $waiting[] = ['kind' => $t['kind'], 'who' => 'client', 'count' => (int)$t['n'], 'ids' => array_map('intval', explode(',', (string)$t['ids'])), 'since' => $t['since'],
                'why' => 'Pending for more than a day: no running client takes this kind of work (turned off, or missing a tool such as Lean).'];
        }
        foreach (Db::all("SELECT id, kind, lease_until FROM ai_tasks WHERE project_id = ? AND status = 'running' AND lease_until < ?", [$pid, gmdate('Y-m-d H:i:s', time() - 3600 * self::LEASE_HOURS)]) as $t) {
            $stuck[] = ['kind' => 'task', 'task_id' => (int)$t['id'], 'task_kind' => $t['kind'], 'why' => "Running, but its lease ended at {$t['lease_until']}: no client took it back."];
        }
        return ['stuck' => $stuck, 'waiting' => $waiting, 'at' => Db::now()];
    }

    /** The models of the clients and AI work of the project in the last 30 days. @return list<string> */
    private static function modelsAround(int $pid): array
    {
        $since = gmdate('Y-m-d H:i:s', time() - 30 * 86400);
        return array_values(array_unique(array_filter(array_merge(
            array_column(Db::all('SELECT DISTINCT c.ai_model FROM ai_clients c JOIN project_members m ON m.user_id = c.user_id WHERE m.project_id = ? AND c.last_seen_at >= ?', [$pid, $since]), 'ai_model'),
            array_column(Db::all("SELECT DISTINCT ai_model FROM ai_tasks WHERE project_id = ? AND status = 'done' AND finished_at >= ? AND ai_model IS NOT NULL", [$pid, $since]), 'ai_model')),
            fn($m) => is_string($m) && $m !== '')));
    }
}
