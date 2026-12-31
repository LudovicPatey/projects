<?php
declare(strict_types=1);

namespace App;

use App\Controllers\AiTaskController;
use App\Controllers\FactController;

/**
 * Correction of a fact whose statement is wrong, which a member asks for: "the base system should be RCA, which allows full induction".
 * A corrected statement is another claim, so it never edits the fact: it supersedes it.
 *
 * An AI proposes up to three corrected statements, each with a proof (the one its source states, and variants that also hold, such as
 * the old base system with an extra hypothesis), or answers that the statement is right as it is. An AI of another company checks
 * each proposal against the request, the source and its proof. Rounds go on, as for a repair of a proof (src/ProofRepair.php, whose
 * table it shares with kind "statement"), until at least one proposal is accepted, both sides agree the statement stands, or ROUNDS run
 * out. A member then chooses which accepted proposals replace the fact: each becomes a new fact, the old one is retracted as
 * "superseded by" them (FactController::supersede), and each fact that rested on it is checked again (src/Relink.php).
 *
 * States: "revise" and "verify" wait for an AI step (the sweeps statement_fix and fix_check); "decide" waits for a member; "applied",
 * "kept", "gap", "disagree", "undone", "closed" are settled. Nothing changes the fact before a member decides.
 */
final class StatementFix
{
    public const ROUNDS = 3;
    public const PROPOSALS = 3;
    public const OPEN = ['revise', 'verify'];

    // ----- starting -----

    /** A member asks for a correction, saying what is wrong. @return int the correction */
    public static function ask(int $fid, int $by, string $request): int
    {
        $request = trim($request);
        if (mb_strlen($request) < 10) throw new HttpError(422, 'Say what is wrong with the statement, and what it should say.');
        $f = Db::one('SELECT * FROM facts WHERE id = ? AND deleted_at IS NULL', [$fid]);
        if (!$f || $f['retracted_at'] !== null) throw new HttpError(422, 'This fact is retracted.');
        if (Db::value("SELECT 1 FROM proof_repairs WHERE kind = 'statement' AND fact_id = ? AND state IN ('revise', 'verify', 'decide')", [$fid])) {
            throw new HttpError(409, 'A correction of this statement is already under way: follow it on the fact.');
        }
        $who = (string)Db::value('SELECT name FROM users WHERE id = ?', [$by]);
        $now = Db::now();
        $id = Db::insert('proof_repairs', ['kind' => 'statement', 'project_id' => $f['project_id'], 'fact_id' => $fid, 'revision_no' => $f['current_revision'], 'review_id' => 0,
            'state' => 'revise', 'round' => 1, 'steps_json' => json_encode([['step' => 'request', 'person' => $who, 'text' => mb_substr($request, 0, 4000), 'at' => $now]]),
            'asked_by' => $by, 'created_at' => $now, 'updated_at' => $now]);
        Activity::touch((int)$f['project_id'], 'fact', $fid, 'correction', $id);
        self::queue((int)$f['project_id'], 'revise');
        return $id;
    }

    /**
     * A repair ended with both sides agreeing on a gap no AI could fix: the statement may be what is wrong. An AI proposes up to three
     * natural corrections it can prove, another company's AI checks them, and a member chooses, as for a member's request. Nobody
     * asked, so the request quotes the review and the repairer's last answer. Skipped when a correction of this revision exists.
     * @return ?int the correction
     */
    public static function afterGap(int $repairId): ?int
    {
        // A gap no AI could fix, or a statement both AIs showed false: either way the statement is what may need to change.
        $r = Db::one("SELECT * FROM proof_repairs WHERE id = ? AND kind = 'proof' AND state IN ('gap', 'refuted')", [$repairId]);
        if (!$r) return null;
        $f = Db::one('SELECT * FROM facts WHERE id = ? AND deleted_at IS NULL AND retracted_at IS NULL', [$r['fact_id']]);
        if (!$f || (int)$f['current_revision'] !== (int)$r['revision_no']) return null;
        if (Db::value("SELECT 1 FROM proof_repairs WHERE kind = 'statement' AND fact_id = ? AND revision_no = ?", [$f['id'], $f['current_revision']])) return null;
        $steps = json_decode((string)$r['steps_json'], true) ?: [];
        $review = ''; $last = '';
        foreach ($steps as $s) {
            if ($s['step'] === 'review' && $review === '') $review = (string)($s['text'] ?? '');
            if ($s['step'] === 'repair') $last = (string)($s['text'] ?? '');
        }
        $request = ($r['state'] === 'refuted'
                ? "Both AIs agree that this statement is false: see the counterexample @{fact:{$r['counterexample_fact_id']}}. The review: "
                : "No AI could repair the proof of this statement: both sides agree on a gap. The review: ") . mb_substr(trim($review), 0, 1500)
            . "\nThe repairer's last answer: " . mb_substr(trim($last), 0, 1500)
            . "\nPropose up to three natural corrected statements that a complete proof establishes.";
        $now = Db::now();
        $id = Db::insert('proof_repairs', ['kind' => 'statement', 'project_id' => $f['project_id'], 'fact_id' => $f['id'], 'revision_no' => $f['current_revision'], 'review_id' => (int)$r['review_id'],
            'state' => 'revise', 'round' => 1, 'steps_json' => json_encode([['step' => 'request', 'person' => null, 'model' => null, 'outcome' => 'after_gap', 'text' => $request, 'at' => $now]]),
            'asked_by' => null, 'created_at' => $now, 'updated_at' => $now, 'proposal_json' => json_encode(['mode' => 'gap', 'proposals' => [], 'repair_id' => (int)$r['id']])]);
        Activity::touch((int)$f['project_id'], 'fact', (int)$f['id'], 'correction', $id);
        self::queue((int)$f['project_id'], 'revise');
        return $id;
    }

    /** Repairs that ended in a gap before corrections followed them get theirs, once. Idempotent. */
    public static function afterGaps(): int
    {
        $n = 0;
        foreach (Db::all("SELECT id FROM proof_repairs WHERE kind = 'proof' AND state IN ('gap', 'refuted')") as $r) if (self::afterGap((int)$r['id'])) $n++;
        return $n;
    }

    /**
     * A variant of the fact a member asked for in an @AI instruction (src/Instructions.php): the instructed AI already proposed it, so
     * it goes straight to the other company's check, then to a member, and becomes a new fact beside this one, which stays.
     * @param list<array{title: string, statement: string, proof: string, why: string}> $proposals @return int the correction
     */
    public static function startVariant(int $fid, int $by, string $request, array $proposals, ?string $model, mixed $seconds): int
    {
        $f = Db::one('SELECT * FROM facts WHERE id = ? AND deleted_at IS NULL AND retracted_at IS NULL', [$fid]);
        if (!$f) throw new HttpError(422, 'This fact is retracted.');
        if (Db::value("SELECT 1 FROM proof_repairs WHERE kind = 'statement' AND fact_id = ? AND state IN ('revise', 'verify', 'decide')", [$fid])) {
            throw new HttpError(409, 'A correction or a variant of this statement is already under way.');
        }
        $list = [];
        foreach (array_slice($proposals, 0, self::PROPOSALS) as $x) {
            $st = trim((string)($x['statement'] ?? '')); $pr = trim((string)($x['proof'] ?? ''));
            if ($st !== '' && $pr !== '') $list[] = ['title' => mb_substr(trim((string)($x['title'] ?? '')), 0, 240), 'statement' => mb_substr($st, 0, 20000), 'proof' => mb_substr($pr, 0, 60000), 'from_source' => false, 'why' => mb_substr(trim((string)($x['why'] ?? '')), 0, 2000)];
        }
        if (!$list) throw new HttpError(422, 'A variant needs its statement and a proof.');
        $who = (string)Db::value('SELECT name FROM users WHERE id = ?', [$by]);
        $now = Db::now();
        $steps = [['step' => 'request', 'person' => $who, 'text' => mb_substr($request, 0, 4000), 'at' => $now],
            ['step' => 'revise', 'model' => $model, 'outcome' => 'corrected', 'text' => 'Proposed from the instruction.', 'count' => count($list), 'at' => $now]];
        $id = Db::insert('proof_repairs', ['kind' => 'statement', 'project_id' => $f['project_id'], 'fact_id' => $fid, 'revision_no' => $f['current_revision'], 'review_id' => 0,
            'state' => 'verify', 'round' => 1, 'steps_json' => json_encode($steps), 'asked_by' => $by, 'created_at' => $now, 'updated_at' => $now,
            'proposal_json' => json_encode(['mode' => 'variant', 'proposals' => $list, 'model' => $model, 'user' => Auth::id(), 'seconds' => $seconds])]);
        Activity::touch((int)$f['project_id'], 'fact', $fid, 'correction', $id);
        self::queue((int)$f['project_id'], 'verify');
        return $id;
    }

    private static function queue(int $pid, string $step): void
    {
        AiTaskController::queueSweep($pid, $step === 'revise' ? 'fix' : 'fixcheck', true);
    }

    // ----- what is due, and for whom -----

    /** Corrections waiting for this step, on facts not edited since. */
    public static function due(int $pid, string $step): array
    {
        Db::run("UPDATE proof_repairs SET state = 'closed', updated_at = ? WHERE project_id = ? AND kind = 'statement' AND state IN ('revise', 'verify', 'decide')
                 AND fact_id IN (SELECT id FROM facts WHERE project_id = ? AND (deleted_at IS NOT NULL OR retracted_at IS NOT NULL OR current_revision <> proof_repairs.revision_no))", [Db::now(), $pid, $pid]);
        return Db::all("SELECT * FROM proof_repairs WHERE project_id = ? AND kind = 'statement' AND state = ? ORDER BY id", [$pid, $step]);
    }

    /** The reviser: any model but the fact's author. The checker: another company than the reviser, or another model when none is around. */
    public static function mayTake(array $r, string $model, array $around): bool
    {
        if ($r['state'] === 'revise') return !Verification::sameModel((string)Db::value('SELECT ai_model FROM facts WHERE id = ?', [$r['fact_id']]), $model);
        $reviser = null;
        foreach (array_reverse(json_decode((string)$r['steps_json'], true) ?: []) as $s) if ($s['step'] === 'revise') { $reviser = $s['model'] ?? null; break; }
        if ($reviser === null) return true;
        if (Verification::company($model) !== Verification::company($reviser)) return true;
        if (array_diff($around, [Verification::company($reviser)])) return false;
        return !Verification::sameModel($model, $reviser);
    }

    /** The correction a model would take: one at a time, with its source, among those of `$facts` when any is given. @return array{0: list<int>, 1: bool} */
    public static function batch(int $pid, string $step, string $model, array $facts = []): array
    {
        $around = array_values(array_unique(array_filter(array_merge(Verification::companiesAround($pid), [Verification::company($model)]))));
        $due = self::due($pid, $step);
        foreach ($due as $r) if ((!$facts || in_array((int)$r['fact_id'], $facts, true)) && self::mayTake($r, $model, $around)) return [[(int)$r['id']], count($due) > 1];
        return [[], false];
    }

    // ----- what the AI reads -----

    public static function context(int $pid, array $ids): array
    {
        $out = []; $doc = null;
        foreach ($ids as $id) {
            $r = Db::one("SELECT * FROM proof_repairs WHERE id = ? AND project_id = ? AND kind = 'statement'", [$id, $pid]);
            if (!$r) continue;
            $f = Db::one('SELECT f.id, f.label, f.title, f.kind, r.statement_html, r.proof_html FROM facts f JOIN fact_revisions r ON r.fact_id = f.id AND r.revision_no = ? WHERE f.id = ?', [$r['revision_no'], $r['fact_id']]);
            $deps = Db::all('SELECT f.label, f.title, r.statement_html FROM fact_deps d JOIN facts f ON f.id = d.depends_on_id JOIN fact_revisions r ON r.fact_id = f.id AND r.revision_no = f.current_revision WHERE d.fact_id = ? LIMIT 50', [$r['fact_id']]);
            $users = Db::all('SELECT f.label, f.title, r.statement_html FROM fact_deps d JOIN facts f ON f.id = d.fact_id AND f.deleted_at IS NULL JOIN fact_revisions r ON r.fact_id = f.id AND r.revision_no = f.current_revision WHERE d.depends_on_id = ? LIMIT 30', [$r['fact_id']]);
            $sources = array_values(array_map(fn($s) => ['label' => $s['label'] ?? $s['type'], 'page' => $s['page'] ?? null, 'quote' => $s['quote']],
                array_filter(FactController::presentSources((int)$r['fact_id'], (int)$r['revision_no']), fn($s) => !$s['hidden'] && $s['covers'] !== 'context')));
            $p = json_decode((string)$r['proposal_json'], true) ?: [];
            $text = fn($h) => Sanitizer::toText((string)$h);
            $out[] = ['correction_id' => (int)$r['id'], 'mode' => $p['mode'] ?? 'correction', 'round' => (int)$r['round'], 'rounds_at_most' => self::ROUNDS, 'proposals_at_most' => self::PROPOSALS,
                'fact' => ['fact_id' => (int)$f['id'], 'label' => $f['label'], 'title' => $f['title'], 'kind' => $f['kind'], 'statement' => $text($f['statement_html']), 'proof' => $text($f['proof_html']),
                    'definitions' => FactController::definitions($pid, (int)$f['id'], (int)$r['revision_no']), 'sources' => $sources],
                'dependencies' => array_map(fn($d) => ['label' => $d['label'], 'title' => $d['title'], 'statement' => $text($d['statement_html'])], $deps),
                'used_by' => array_map(fn($d) => ['label' => $d['label'], 'title' => $d['title'], 'statement' => $text($d['statement_html'])], $users),
                'proposals' => array_map(fn($x, $i) => ['index' => $i, 'title' => $x['title'] ?? '', 'statement' => $x['statement'], 'proof' => $x['proof'], 'from_source' => !empty($x['from_source'])], $p['proposals'] ?? [], array_keys($p['proposals'] ?? [])),
                'steps' => array_map(fn($s) => array_intersect_key($s, array_flip(['step', 'model', 'person', 'outcome', 'text', 'verdicts'])), json_decode((string)$r['steps_json'], true) ?: [])];
            $doc ??= AiTaskController::factSourceDocument((int)$r['fact_id']);
        }
        return ['corrections' => $out] + ($doc ? ['document' => $doc] : []);
    }

    // ----- applying the answers -----

    /** The reviser's answers: up to PROPOSALS corrected statements with proofs, the statement is right as it is, or none can be written. */
    public static function applyRevisions(array $t, array $answers, ?string $model, mixed $seconds): array
    {
        $mine = array_flip(self::items($t)); $facts = []; $said = [];
        foreach ($answers as $a) {
            $id = (int)$a['correction_id'];
            if (!isset($mine[$id])) continue;
            unset($mine[$id]);
            $r = Db::one("SELECT * FROM proof_repairs WHERE id = ? AND kind = 'statement' AND state = 'revise'", [$id]);
            if (!$r) continue;
            $outcome = (string)$a['outcome']; $text = trim((string)$a['explanation']);
            if ($text === '') continue;
            $proposals = [];
            foreach ((array)($a['proposals'] ?? []) as $x) {
                $st = trim((string)($x['statement'] ?? '')); $pr = trim((string)($x['proof'] ?? ''));
                if ($st !== '' && $pr !== '') $proposals[] = ['title' => mb_substr(trim((string)($x['title'] ?? '')), 0, 240), 'statement' => mb_substr($st, 0, 20000), 'proof' => mb_substr($pr, 0, 60000), 'from_source' => !empty($x['from_source']), 'why' => mb_substr(trim((string)($x['why'] ?? '')), 0, 2000)];
            }
            $proposals = array_slice($proposals, 0, self::PROPOSALS);
            if ($outcome === 'corrected' && !$proposals) continue; // a correction comes with a statement and a proof
            $steps = json_decode((string)$r['steps_json'], true) ?: [];
            $steps[] = ['step' => 'revise', 'model' => $model, 'outcome' => $outcome, 'text' => $text, 'count' => count($proposals), 'at' => Db::now()];
            $state = $outcome === 'impossible' ? 'gap' : 'verify';
            Db::update('proof_repairs', ['state' => $state, 'steps_json' => json_encode($steps), 'updated_at' => Db::now(),
                'proposal_json' => json_encode(['mode' => (json_decode((string)$r['proposal_json'], true) ?: [])['mode'] ?? 'correction', 'proposals' => $outcome === 'corrected' ? $proposals : [], 'model' => $model, 'user' => Auth::id(), 'seconds' => $seconds])], 'id = :id', ['id' => $id]);
            Activity::touch((int)$r['project_id'], 'fact', (int)$r['fact_id'], 'correction', $id);
            if ($state === 'verify') self::queue((int)$r['project_id'], 'verify');
            $facts[] = (int)$r['fact_id'];
            $said[] = ['corrected' => count($proposals) . ' proposal' . (count($proposals) === 1 ? '' : 's'), 'keep' => 'right as it is', 'impossible' => 'no correct statement found'][$outcome] ?? $outcome;
        }
        return ['summary' => count($facts) . ' statement' . (count($facts) === 1 ? '' : 's') . ' answered' . ($said ? ' (' . implode(', ', $said) . ')' : '') . '.', 'fact_ids' => $facts];
    }

    /**
     * The checker's answers, one per proposal ("proposal": its index), or one with "proposal" null on "right as it is". A proposal found
     * correct is accepted; at least one accepted waits for a member's decision. "correct" on "right as it is" keeps the statement.
     * Otherwise another round, up to ROUNDS.
     */
    public static function applyChecks(array $t, array $answers, ?string $model, mixed $seconds): array
    {
        $mine = array_flip(self::items($t)); $by = []; $facts = []; $said = [];
        foreach ($answers as $a) if (isset($mine[(int)$a['correction_id']])) $by[(int)$a['correction_id']][] = $a;
        foreach ($by as $id => $list) {
            $r = Db::one("SELECT * FROM proof_repairs WHERE id = ? AND kind = 'statement' AND state = 'verify'", [$id]);
            if (!$r) continue;
            $p = json_decode((string)$r['proposal_json'], true) ?: ['proposals' => []];
            $verdicts = [];
            foreach ($list as $a) {
                $text = trim((string)$a['explanation']);
                if ($text === '') continue;
                $i = $a['proposal'] === null ? null : (int)$a['proposal'];
                if ($i !== null && !isset($p['proposals'][$i])) continue;
                $verdicts[] = ['proposal' => $i, 'verdict' => (string)$a['verdict'], 'text' => $text];
                if ($i !== null) {
                    $p['proposals'][$i]['verdict'] = (string)$a['verdict']; $p['proposals'][$i]['check'] = $text; $p['proposals'][$i]['checked_by'] = $model;
                    // The checker's reading: the same result as the fact, reworded or made precise (fact 1183, 8 December 2026).
                    $p['proposals'][$i]['same_as_fact'] = ($a['same_as_fact'] ?? false) === true;
                }
            }
            if (!$verdicts) continue;
            $steps = json_decode((string)$r['steps_json'], true) ?: [];
            $steps[] = ['step' => 'verify', 'model' => $model, 'verdicts' => $verdicts, 'text' => implode("\n\n", array_map(fn($v) => ($v['proposal'] === null ? '' : 'Proposal ' . ($v['proposal'] + 1) . ': ') . $v['verdict'] . '. ' . $v['text'], $verdicts)), 'at' => Db::now()];
            // A proposal that states the fact as it is is no correction: accepted, its proof joins the fact as another, checked proof.
            $proved = self::sameAsProofs($r, $p, $model, Auth::id());
            if ($proved) $steps[] = ['step' => 'note', 'model' => null, 'outcome' => 'same_statement', 'text' => 'A proposal stated the fact exactly as it is: its proof, accepted by the check, is added to the fact as another proof.', 'at' => Db::now()];
            $accepted = array_filter($p['proposals'], fn($x) => ($x['verdict'] ?? '') === 'correct' && empty($x['as_proof']));
            if ($accepted) $state = 'decide';
            elseif ($proved) $state = 'kept';
            elseif (!$p['proposals'] && ($verdicts[0]['verdict'] ?? '') === 'correct') $state = 'kept';
            elseif ((int)$r['round'] >= self::ROUNDS) $state = 'disagree';
            else $state = 'revise';
            Db::update('proof_repairs', ['state' => $state, 'round' => $state === 'revise' ? (int)$r['round'] + 1 : (int)$r['round'], 'proposal_json' => json_encode($p),
                'steps_json' => json_encode($steps), 'updated_at' => Db::now()], 'id = :id', ['id' => $id]);
            Activity::touch((int)$r['project_id'], 'fact', (int)$r['fact_id'], 'correction', $id);
            if ($state === 'revise') self::queue((int)$r['project_id'], 'revise');
            if ($state === 'decide' && self::autoDecide((int)$id)) $state = 'applied';
            elseif ($state === 'decide' && $r['asked_by'] && Access::isMember((int)$r['project_id'], (int)$r['asked_by'])) {
                Notify::send((int)$r['asked_by'], (int)$r['project_id'], 'fact_correction', ['link' => ['view' => 'facts', 'id' => (int)$r['fact_id']], 'excerpt' => count($accepted) . ' corrected statement' . (count($accepted) === 1 ? '' : 's') . ' accepted by both AIs: choose which replace the fact']);
            }
            $facts[] = (int)$r['fact_id']; $said[] = $state;
        }
        return ['summary' => count($facts) . ' correction' . (count($facts) === 1 ? '' : 's') . ' checked' . ($said ? ' (' . implode(', ', $said) . ')' : '') . '.', 'fact_ids' => $facts];
    }

    /** Two statements written the same way up to spaces, dollars and a final period. A reworded one is recognised by the checker instead. */
    public static function sameStatement(string $a, string $b): bool
    {
        $n = fn($t) => rtrim(mb_strtolower((string)preg_replace('/[\s$]+/u', '', Sanitizer::toText($t))), '.');
        return $n($a) !== '' && $n($a) === $n($b);
    }

    /**
     * Accepted proposals that state the fact as it is become other proofs of the fact, with the check as their review; they are marked
     * "as_proof" in $p. The same statement is one written the same way, or one the checker read as the same result ("same_as_fact"), or,
     * with $only, the proposal a member said states the fact. @return int how many
     */
    private static function sameAsProofs(array $r, array &$p, ?string $checker, int $by, ?int $only = null): int
    {
        $statement = (string)Db::value('SELECT statement_html FROM fact_revisions WHERE fact_id = ? AND revision_no = ?', [$r['fact_id'], $r['revision_no']]);
        $n = 0;
        foreach ($p['proposals'] as $i => $x) {
            if (!empty($x['as_proof']) || ($x['verdict'] ?? '') !== 'correct') continue;
            if ($only !== null ? $i !== $only : !(self::sameStatement((string)$x['statement'], $statement) || !empty($x['same_as_fact']))) continue;
            $now = Db::now();
            $html = Sanitizer::clean(Sanitizer::textToHtml((string)$x['proof'], (int)$r['project_id']))['html'];
            $proof = Db::insert('fact_proofs', ['fact_id' => $r['fact_id'], 'revision_no' => $r['revision_no'], 'author_id' => (int)($p['user'] ?? $by), 'author_kind' => 'agent',
                'ai_model' => $p['model'] ?? null, 'body_html' => $html, 'created_at' => $now, 'updated_at' => $now]);
            Db::insert('fact_proof_reviews', ['proof_id' => $proof, 'reviewer_id' => $by, 'reviewer_kind' => 'agent', 'ai_model' => $x['checked_by'] ?? $checker, 'verdict' => 'correct',
                'body_html' => Sanitizer::clean(Sanitizer::textToHtml((string)($x['check'] ?? 'Checked as a proof of the statement as it stands.'), (int)$r['project_id']))['html'], 'created_at' => $now, 'updated_at' => $now]);
            Activity::touch((int)$r['project_id'], 'fact', (int)$r['fact_id'], 'proof', $proof);
            $p['proposals'][$i]['as_proof'] = $proof;
            $n++;
        }
        return $n;
    }

    /**
     * A member says an accepted proposal states the fact as it stands, reworded: its proof is added to the fact as another proof, with the
     * check as its review, and the statement stays. The other accepted proposals still wait for a decision.
     */
    public static function asProof(int $id, int $index, int $by): void
    {
        $r = Db::one("SELECT * FROM proof_repairs WHERE id = ? AND kind = 'statement'", [$id]);
        if (!$r) throw new HttpError(404, 'No such correction.');
        Access::member((int)$r['project_id']);
        if ($r['state'] !== 'decide') throw new HttpError(422, 'This correction is not waiting for a decision.');
        $p = json_decode((string)$r['proposal_json'], true) ?: ['proposals' => []];
        if (($p['mode'] ?? null) === 'variant' || !empty($p['beside'])) throw new HttpError(422, 'A variant is added beside the fact, not as a proof of it.');
        $x = $p['proposals'][$index] ?? null;
        if (!$x || ($x['verdict'] ?? '') !== 'correct' || !empty($x['as_proof'])) throw new HttpError(422, 'Choose a proposal both AIs accepted.');
        self::sameAsProofs($r, $p, null, (int)($p['user'] ?? $by), $index);
        $who = (string)Db::value('SELECT name FROM users WHERE id = ?', [$by]);
        $left = array_filter($p['proposals'], fn($y) => ($y['verdict'] ?? '') === 'correct' && empty($y['as_proof']));
        $steps = json_decode((string)$r['steps_json'], true) ?: [];
        $steps[] = ['step' => 'note', 'person' => $who, 'outcome' => 'same_statement', 'text' => 'Proposal ' . ($index + 1) . ' states this fact as it is: its proof is added to the fact as another proof, with the check as its review. The statement stays.', 'at' => Db::now()];
        Db::update('proof_repairs', ['state' => $left ? 'decide' : 'kept', 'proposal_json' => json_encode($p), 'steps_json' => json_encode($steps), 'updated_at' => Db::now()], 'id = :id', ['id' => $id]);
        Activity::touch((int)$r['project_id'], 'fact', (int)$r['fact_id'], 'correction', $id);
    }

    /** Corrections waiting for a member whose accepted proposal only restates the fact: converted once, as a check now would. Idempotent. */
    public static function sameStatementsAsProofs(): int
    {
        $n = 0;
        foreach (Db::all("SELECT * FROM proof_repairs WHERE kind = 'statement' AND state = 'decide'") as $r) {
            $p = json_decode((string)$r['proposal_json'], true) ?: ['proposals' => []];
            $done = self::sameAsProofs($r, $p, null, (int)($p['user'] ?? $r['asked_by'] ?? 0));
            if (!$done) continue;
            $left = array_filter($p['proposals'], fn($x) => ($x['verdict'] ?? '') === 'correct' && empty($x['as_proof']));
            $steps = json_decode((string)$r['steps_json'], true) ?: [];
            $steps[] = ['step' => 'note', 'model' => null, 'outcome' => 'same_statement', 'text' => 'A proposal stated the fact exactly as it is: its proof, accepted by the check, is added to the fact as another proof.', 'at' => Db::now()];
            Db::update('proof_repairs', ['state' => $left ? 'decide' : 'kept', 'proposal_json' => json_encode($p), 'steps_json' => json_encode($steps), 'updated_at' => Db::now()], 'id = :id', ['id' => $r['id']]);
            $n += $done;
        }
        return $n;
    }

    private static function items(array $t): array
    {
        return array_map('intval', json_decode((string)($t['snapshot_json'] ?? ''), true)['items'] ?? []);
    }

    // ----- the member's decision, and undoing it -----

    /**
     * A member chooses which accepted proposals replace the fact (`$chosen`: their indexes). Each becomes a new fact; the old one is
     * retracted as superseded by them, and each fact that rested on it is checked again (Relink). @return list<int> the new facts
     */
    public static function decide(int $id, array $chosen, int $by): array
    {
        $r = Db::one("SELECT * FROM proof_repairs WHERE id = ? AND kind = 'statement'", [$id]);
        if (!$r) throw new HttpError(404, 'No such correction.');
        Access::member((int)$r['project_id']);
        if ($r['state'] !== 'decide') throw new HttpError(422, 'This correction is not waiting for a decision.');
        $p = json_decode((string)$r['proposal_json'], true) ?: ['proposals' => []];
        return self::apply($r, $p, $chosen, (string)Db::value('SELECT name FROM users WHERE id = ?', [$by]), $by);
    }

    /**
     * Applies the chosen proposals: added beside the fact (a variant, or a correction made unnecessary by a fixed proof), or replacing
     * it, with each fact that rested on it checked again (Relink). `$auto`: how many facts relied on it, when the platform chose.
     * @return list<int> the new facts
     */
    private static function apply(array $r, array $p, array $chosen, string $who, int $by, int $auto = 0): array
    {
        // In one step, taken by one decision: two members choosing at once each made the new facts, and a stop in the middle left them
        // made with the correction still waiting.
        return Db::tx(function () use ($r, $p, $chosen, $who, $by, $auto) {
            if (!Db::run("UPDATE proof_repairs SET state = 'applied' WHERE id = ? AND state = 'decide'", [$r['id']])->rowCount()) throw new HttpError(409, 'This correction was decided meanwhile.');
            return self::applyChosen($r, $p, $chosen, $who, $by, $auto);
        });
    }

    private static function applyChosen(array $r, array $p, array $chosen, string $who, int $by, int $auto): array
    {
        $id = (int)$r['id'];
        $variants = [];
        foreach (array_unique(array_map('intval', $chosen)) as $i) {
            $x = $p['proposals'][$i] ?? null;
            if (!$x || ($x['verdict'] ?? '') !== 'correct' || !empty($x['as_proof'])) throw new HttpError(422, 'Choose among the proposals both AIs accepted.');
            $variants[] = ['title' => $x['title'] ?? '', 'statement' => $x['statement'], 'proof' => $x['proof'], 'model' => $p['model'] ?? null, 'user' => $p['user'] ?? null, 'seconds' => $p['seconds'] ?? null, 'from_source' => !empty($x['from_source'])];
        }
        if (!$variants) throw new HttpError(422, 'Choose at least one statement.');
        usort($variants, fn($a, $b) => $b['from_source'] <=> $a['from_source']); // the source's statement first
        $request = json_decode((string)$r['steps_json'], true)[0]['text'] ?? '';
        $variant = self::beside($r, $p);
        if ($variant) { $p['beside'] = true; Db::update('proof_repairs', ['proposal_json' => json_encode($p)], 'id = :id', ['id' => $id]); }
        $ids = FactController::supersede((int)$r['fact_id'], $variants, $id, $request, !$variant, $by);
        $steps = json_decode((string)$r['steps_json'], true) ?: [];
        $n = count($ids) . ($variant ? ' variant' . (count($ids) === 1 ? '' : 's') . ' added beside this fact.' : ' new fact' . (count($ids) === 1 ? '' : 's') . ' replace this one.');
        if ($auto) $n .= " Chosen by the platform: every statement both AIs accepted, since $auto fact" . ($auto === 1 ? '' : 's') . ' relied on this one and waited for it. A member can undo it.';
        $steps[] = ['step' => 'decide', 'person' => $who, 'auto' => $auto ?: null, 'text' => $n, 'facts' => $ids, 'at' => Db::now()];
        Db::update('proof_repairs', ['state' => 'applied', 'steps_json' => json_encode($steps), 'updated_at' => Db::now()], 'id = :id', ['id' => $id]);
        if (!$variant) Relink::start((int)$r['fact_id'], $ids); // a variant leaves this fact, and what relies on it, as they are
        return $ids;
    }

    /**
     * The facts that rely on this one, directly or through others, and are current. While its statement is wrong, or its proof has a
     * gap nobody could fix, they wait for it: a correction that replaces it lets each of them be checked again.
     * @return list<int>
     */
    public static function dependents(int $fid): array
    {
        $seen = []; $front = [$fid];
        while ($front && count($seen) < 5000) {
            $in = implode(',', array_map('intval', $front));
            $next = array_map(fn($x) => (int)$x['fact_id'], Db::all("SELECT DISTINCT d.fact_id FROM fact_deps d JOIN facts f ON f.id = d.fact_id AND f.deleted_at IS NULL AND f.retracted_at IS NULL WHERE d.depends_on_id IN ($in)"));
            $front = array_values(array_filter(array_unique($next), fn($x) => $x !== $fid && !isset($seen[$x])));
            foreach ($front as $x) $seen[$x] = true;
        }
        return array_keys($seen);
    }

    /** How many facts a correction lets go on: those that rely on the fact it replaces. A variant replaces nothing. */
    public static function unblocks(array $r, array $p): int
    {
        return self::beside($r, $p) ? 0 : count(self::dependents((int)$r['fact_id']));
    }

    /**
     * A correction both AIs agree on, that facts wait for, needs no member: the platform applies every accepted statement, and the
     * facts that relied on the old one are checked again against them. A member can undo it. Corrections that nothing waits for, and
     * variants, are still a member's choice. @return bool whether it was applied
     */
    public static function autoDecide(int $id): bool
    {
        $r = Db::one("SELECT * FROM proof_repairs WHERE id = ? AND kind = 'statement' AND state = 'decide'", [$id]);
        if (!$r) return false;
        $f = Db::one('SELECT current_revision FROM facts WHERE id = ? AND deleted_at IS NULL AND retracted_at IS NULL', [$r['fact_id']]);
        if (!$f || (int)$f['current_revision'] !== (int)$r['revision_no']) return false;
        $p = json_decode((string)$r['proposal_json'], true) ?: ['proposals' => []];
        $waiting = self::unblocks($r, $p);
        if (!$waiting) return false;
        $chosen = array_keys(array_filter($p['proposals'] ?? [], fn($x) => ($x['verdict'] ?? '') === 'correct' && empty($x['as_proof'])));
        if (!$chosen) return false;
        $by = (int)($p['user'] ?? 0) ?: (int)($r['asked_by'] ?? 0) ?: (int)Db::value('SELECT created_by FROM projects WHERE id = ?', [$r['project_id']]);
        self::apply($r, $p, $chosen, 'The platform', $by, $waiting);
        if ($r['asked_by'] && Access::isMember((int)$r['project_id'], (int)$r['asked_by'])) {
            Notify::send((int)$r['asked_by'], (int)$r['project_id'], 'fact_correction', ['link' => ['view' => 'facts', 'id' => (int)$r['fact_id']], 'excerpt' => "Your correction was applied: both AIs accepted it and $waiting fact" . ($waiting === 1 ? '' : 's') . ' relied on this one. You can undo it.']);
        }
        return true;
    }

    /** Corrections waiting for a member that facts wait for are applied, once. Idempotent. */
    public static function autoDecideAll(): int
    {
        $n = 0;
        foreach (Db::all("SELECT id FROM proof_repairs WHERE kind = 'statement' AND state = 'decide'") as $r) if (self::autoDecide((int)$r['id'])) $n++;
        return $n;
    }

    /** A member undoes an applied correction: the new facts are retracted and the old one comes back. Nothing is deleted. */
    public static function undo(int $id, int $by): void
    {
        $r = Db::one("SELECT * FROM proof_repairs WHERE id = ? AND kind = 'statement'", [$id]);
        if (!$r) throw new HttpError(404, 'No such correction.');
        Access::member((int)$r['project_id']);
        if ($r['state'] !== 'applied') throw new HttpError(422, 'Only an applied correction can be undone.');
        Db::tx(fn() => self::undoApplied($r, $id, $by));
    }

    private static function undoApplied(array $r, int $id, int $by): void
    {
        if (!Db::run("UPDATE proof_repairs SET state = 'undone' WHERE id = ? AND state = 'applied'", [$id])->rowCount()) throw new HttpError(409, 'This correction was undone meanwhile.');
        $who = (string)Db::value('SELECT name FROM users WHERE id = ?', [$by]);
        $new = array_map('intval', array_column(Db::all('SELECT new_fact_id FROM fact_supersessions WHERE correction_id = ? AND undone_at IS NULL', [$id]), 'new_fact_id'));
        FactController::undoSupersede($id, $who);
        Relink::closeFor((int)$r['fact_id']);
        Relink::restore((int)$r['fact_id'], $new);
        $p = json_decode((string)$r['proposal_json'], true) ?: [];
        $variant = ($p['mode'] ?? '') === 'variant' || !empty($p['beside']);
        $steps = json_decode((string)$r['steps_json'], true) ?: [];
        $steps[] = ['step' => 'undo', 'person' => $who, 'text' => $variant ? 'The variants were retracted.' : 'The new facts were retracted and this one is back.', 'at' => Db::now()];
        Db::update('proof_repairs', ['state' => 'undone', 'steps_json' => json_encode($steps), 'updated_at' => Db::now()], 'id = :id', ['id' => $id]);
    }

    /**
     * Whether the chosen statements join the fact rather than replace it: a variant a member asked for, and the natural corrections
     * that followed a gap once the proof was fixed after all (an agreed repair, or a fact checked again). A correct fact with a
     * correct proof is not replaced: what the AIs proposed meanwhile is added beside it, as variants.
     */
    public static function beside(array $r, array $p): bool
    {
        if (($p['mode'] ?? '') === 'variant' || !empty($p['beside'])) return true;
        if (($p['mode'] ?? '') !== 'gap' || in_array($r['state'], ['applied', 'undone'], true)) return false; // decided as it stood then
        return self::proved((int)$r['fact_id'], (int)$r['revision_no']);
    }

    /**
     * The fact's statement at this revision has a proof that holds: one a repair agreed on, or another proof that a reviewer other
     * than its author's model checked correct and nobody found flawed (its "accepted" state on the fact page, FactController::show).
     */
    public static function proved(int $fid, int $rev): bool
    {
        if (Db::value("SELECT 1 FROM proof_repairs WHERE kind = 'proof' AND fact_id = ? AND revision_no = ? AND state = 'proof'", [$fid, $rev])) return true;
        return (bool)Db::value("SELECT 1 FROM fact_proofs p WHERE p.fact_id = ? AND p.revision_no = ?
            AND EXISTS (SELECT 1 FROM fact_proof_reviews v WHERE v.proof_id = p.id AND v.verdict = 'correct' AND (v.reviewer_kind = 'human' OR LOWER(COALESCE(v.ai_model, '')) <> LOWER(COALESCE(p.ai_model, ''))))
            AND NOT EXISTS (SELECT 1 FROM fact_proof_reviews v WHERE v.proof_id = p.id AND v.verdict <> 'correct')", [$fid, $rev]);
    }

    /** The corrections of a fact, newest first, with their proposals and verdicts. */
    public static function forFact(int $fid): array
    {
        return array_map(function ($r) {
            $p = json_decode((string)$r['proposal_json'], true) ?: [];
            return ['id' => (int)$r['id'], 'state' => $r['state'], 'round' => (int)$r['round'], 'rounds' => self::ROUNDS, 'revision_no' => (int)$r['revision_no'],
                'asked_by' => $r['asked_by'] ? (string)Db::value('SELECT name FROM users WHERE id = ?', [$r['asked_by']]) : null,
                'proposals' => array_map(fn($x) => array_intersect_key($x, array_flip(['title', 'statement', 'proof', 'from_source', 'why', 'verdict', 'check', 'checked_by', 'as_proof'])), $p['proposals'] ?? []),
                'mode' => $p['mode'] ?? 'correction', 'beside' => self::beside($r, $p), 'unblocks' => in_array($r['state'], ['applied', 'undone', 'closed'], true) ? 0 : self::unblocks($r, $p), 'by' => $p['model'] ?? null, 'steps' => json_decode((string)$r['steps_json'], true) ?: [], 'updated_at' => $r['updated_at']];
        }, Ahead::rows('fact_id', "SELECT * FROM proof_repairs WHERE kind = 'statement' AND fact_id {id} ORDER BY id DESC", $fid, [], [], 5));
    }

    /** The step a fact waits for: "revise", "verify" (an AI) or "decide" (a member). */
    public static function pendingStep(int $fid): ?string
    {
        $s = Ahead::rows('r.fact_id', "SELECT r.state FROM proof_repairs r JOIN facts f ON f.id = r.fact_id AND f.current_revision = r.revision_no WHERE r.fact_id {id} AND r.kind = 'statement' AND r.state IN ('revise', 'verify', 'decide')", $fid, [], [], 1)[0]['state'] ?? null;
        return $s ? (string)$s : null;
    }
}
