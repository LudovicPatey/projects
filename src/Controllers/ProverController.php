<?php
declare(strict_types=1);

namespace App\Controllers;

use App\Access;
use App\Activity;
use App\Auth;
use App\Db;
use App\FoundFacts;
use App\HttpError;
use App\Notify;
use App\Provenance;
use App\Request;
use App\Response;
use App\RouteBoard;
use App\Sanitizer;
use App\Verification;

/**
 * The native prover (docs/PROVER.md): a campaign on a question or a project, which the clients of members work on in rounds.
 * A worker round is a long AI session with tools; a lead round sums up the state and gives the workers their lanes.
 * Facts are platform facts, created only after the prover's verifier accepts them. Notes are what workers share.
 */
final class ProverController
{
    public const NOTE_KINDS = ['conclusion', 'example', 'counterexample', 'proof_attempt', 'plan', 'dead_end', 'direction', 'obstacle', 'verification'];
    public const LEAD_EVERY = 1800;       // seconds between lead rounds, in the periodic mode
    public const LEAD_MODES = ['periodic', 'continuous'];
    /** The change notes of the strategy versions a lead writes: such a version is shown as its plan. */
    public const PLAN_NOTES = ['First state of the search', 'New state of the search'];
    private const ROUND_LIMIT = 4 * 3600; // a round still running after this is abandoned
    // A lead runs at most an hour (a session) and usually minutes: one whose client died blocked every lead for 4 hours, and the
    // guidance went stale meanwhile (16 December 2026).
    public const MAX_QUESTIONS = 20; // the questions one proof search works on
    private const LEAD_LIMIT = 90 * 60;
    // An adaptive worker (client 1.26.47) has a stronger model beside its usual one. It takes at most STRONG_LANE rounds of a lane under
    // one plan, and at most STRONG_SHARE of any STRONG_OF worker rounds in a row: it uses far more of a member's plan.
    private const STRONG_LANE = 2;
    private const STRONG_SHARE = 5;
    private const STRONG_OF = 10;
    // An adaptive lead (client 1.27.1) gives one plan to the stronger model after this many plans in a row without
    // substantial progress on any route.
    private const STALLED_PLANS = 2;
    private const MAX_LANES = 8;
    private const MAX_WAITING = 20; // instructions the lead has not answered: every round starts with all of them
    private const TASK_MAX = 12000;
    private const TASK_CUT = "\n\n[The rest of this task was cut: a lane's task has at most 12000 characters.]";
    private const MAX_REPAIRS = 5; // refused facts one new fact may repair
    public const AUDIT_EVERY = 4 * 3600;  // the lead's macro audit, recorded as a checkpoint (after Pharos)

    // ----- campaigns -----

    /** Starts a campaign, or joins the active one on the same question. A member starts it from their AI client. */
    public static function start(Request $r): never
    {
        $pid = $r->int('pid');
        Access::member($pid);
        if (!Auth::isClient()) throw new HttpError(403, 'Start proof searches manually from your AI client.');
        // The questions chosen, in their order: each one alone, never its sub-questions unless they are chosen too (asked on
        // 16 December 2026). The first is the campaign's question, where its strategy is written.
        $raw = $r->input('question_ids');
        $qids = array_values(array_unique(array_filter(array_map('intval', is_array($raw) ? $raw : [$r->input('question_id')]))));
        if (count($qids) > self::MAX_QUESTIONS) throw new HttpError(422, 'A proof search works on ' . self::MAX_QUESTIONS . ' questions at most.');
        foreach ($qids as $q) {
            if (!Db::value('SELECT 1 FROM open_questions WHERE id = ? AND project_id = ? AND deleted_at IS NULL', [$q, $pid])) throw new HttpError(422, "Question $q is not in the project.");
        }
        $qid = $qids[0] ?? null;
        $set = count($qids) > 1 ? json_encode($qids) : null;
        $c = Db::one('SELECT * FROM prover_campaigns WHERE project_id = ? AND ' . ($qid ? 'question_id = ?' : 'question_id IS NULL') . ' AND '
            . ($set ? 'question_ids_json = ?' : 'question_ids_json IS NULL') . " AND status = 'active' ORDER BY id DESC LIMIT 1", array_merge([$pid], $qid ? [$qid] : [], $set ? [$set] : []));
        $mode = $r->str('lead_mode');
        if ($mode !== '' && !in_array($mode, self::LEAD_MODES, true)) throw new HttpError(422, 'lead_mode must be periodic or continuous.');
        if (!$c) {
            $now = Db::now();
            $id = Db::insert('prover_campaigns', ['project_id' => $pid, 'question_id' => $qid, 'question_ids_json' => $set, 'goal_text' => mb_substr(trim($r->str('goal')), 0, 4000) ?: null,
                'status' => 'active', 'lead_mode' => $mode ?: 'periodic', 'created_by' => Auth::id(), 'created_at' => $now, 'updated_at' => $now]);
            $c = Db::one('SELECT * FROM prover_campaigns WHERE id = ?', [$id]);
        } elseif ($mode !== '' && $mode !== $c['lead_mode']) {
            // Joining with another mode changes it for everyone: the campaign has one lead.
            Db::update('prover_campaigns', ['lead_mode' => $mode, 'updated_at' => Db::now()], 'id = :id', ['id' => $c['id']]);
            $c['lead_mode'] = $mode;
        }
        // Started again by its member, a run stopped earlier may work. A client before 1.27.10 does not say which computer it is.
        $name = self::runName($r->str('client_name'));
        // Started again by its client's own update, a run keeps a stop asked in between.
        if ($r->input('resumed') !== true) Db::run('UPDATE prover_stops SET cleared_at = ? WHERE campaign_id = ? AND user_id = ? AND cleared_at IS NULL' . ($name !== '' ? ' AND client_name = ?' : ''),
            array_merge([Db::now(), $c['id'], Auth::id()], $name !== '' ? [$name] : []));
        Response::json(self::present($c), 201);
    }

    public static function list(Request $r): never
    {
        $pid = $r->int('pid');
        Access::member($pid);
        Response::json(['campaigns' => array_map([self::class, 'present'], Db::all('SELECT * FROM prover_campaigns WHERE project_id = ? ORDER BY id DESC LIMIT 100', [$pid]))]);
    }

    /** The Questions overview shows the saved guidance of campaigns with no question. The caller checked membership. */
    public static function projectCampaigns(int $pid): array
    {
        return array_map([self::class, 'plan'], Db::all('SELECT c.*, u.name AS owner FROM prover_campaigns c LEFT JOIN users u ON u.id = c.created_by
                    WHERE c.project_id = ? AND c.question_id IS NULL ORDER BY c.updated_at DESC, c.id DESC LIMIT 50', [$pid]));
    }

    /**
     * The plan of a campaign as a page shows it (plan-view.js): the guidance with its routes and lanes, the latest audit, the lanes an
     * AI works on now, and the facts its texts name by number.
     */
    private static function plan(array $c): array
    {
        $g = self::guidance($c) ?: null;
        $cp = self::checkpoint((int)$c['id']);
        unset($cp['routes']); // an older copy of the board beside it
        $stats = self::roundStats((int)$c['id']);
        $running = Db::all("SELECT lane, ai_model, escalation, client_name, started_at FROM prover_rounds WHERE campaign_id = ? AND kind = 'worker' AND status = 'running' AND started_at >= ? ORDER BY id",
            [$c['id'], gmdate('Y-m-d H:i:s', time() - 4 * 3600)]);
        return ['id' => (int)$c['id'], 'status' => $c['status'], 'goal' => $c['goal_text'], 'guidance' => $g, 'checkpoint' => $cp,
            'created_by' => $c['owner'], 'created_at' => $c['created_at'], 'rounds' => (int)$stats['rounds'], 'facts' => (int)$stats['facts'],
            'running' => array_map(fn($x) => ['client_name' => AiTaskController::clientLabel($x['client_name'])] + self::ints($x, ['lane']), $running),
            'named_facts' => (object)self::namedFacts((int)$c['project_id'], [$g, $cp])];
    }

    /** The plans of the campaigns that write these strategies. @param list<int> $sids @return array<int, array> by strategy */
    public static function strategyPlans(array $sids): array
    {
        if (!$sids) return [];
        [$in, $args] = Db::in($sids);
        $out = [];
        foreach (Db::all("SELECT c.*, u.name AS owner FROM prover_campaigns c LEFT JOIN users u ON u.id = c.created_by WHERE c.strategy_id IN $in ORDER BY c.id", $args) as $c) {
            if ($c['guidance_json']) $out[(int)$c['strategy_id']] = self::plan($c);
        }
        return $out;
    }

    /** The project's facts whose numbers appear in these texts, at most 500: id => title. */
    private static function namedFacts(int $pid, array $texts): array
    {
        preg_match_all('/(?<![\d.])\d{1,9}(?![\d])/', (string)json_encode($texts, JSON_UNESCAPED_UNICODE), $m);
        $ids = array_slice(array_values(array_unique(array_map('intval', $m[0]))), 0, 2000);
        [$in, $args] = Db::in($ids);
        $rows = Db::all("SELECT id, title FROM facts WHERE project_id = ? AND id IN $in ORDER BY id DESC LIMIT 500", [$pid, ...$args]);
        return array_column($rows, 'title', 'id');
    }

    public static function show(Request $r): never
    {
        $c = self::campaign($r->int('id'));
        Response::json(self::present($c) + ['runs' => self::runs($c, true), 'recent_rounds' => array_map(fn($x) => ['client_name' => AiTaskController::clientLabel($x['client_name'])] + self::ints($x, ['id', 'lane', 'seconds', 'facts', 'rejected', 'notes']),
            Db::all('SELECT id, kind, lane, engine, ai_model, escalation, client_name, status, started_at, finished_at, seconds, facts, rejected, notes, summary_text FROM prover_rounds WHERE campaign_id = ? ORDER BY id DESC LIMIT 200', [$c['id']]))]);
    }

    /** A member pauses, resumes or closes a campaign. A paused campaign gives no rounds. */
    public static function setStatus(Request $r): never
    {
        if (Auth::isAi()) throw new HttpError(403, 'Only a person can do this.');
        $c = self::campaign($r->int('id'));
        $status = $r->str('status', $c['status']);
        if (!in_array($status, ['active', 'paused', 'done'], true)) throw new HttpError(422, 'Choose active, paused or done.');
        $mode = $r->str('lead_mode', $c['lead_mode']);
        if (!in_array($mode, self::LEAD_MODES, true)) throw new HttpError(422, 'lead_mode must be periodic or continuous.');
        Db::update('prover_campaigns', ['status' => $status, 'lead_mode' => $mode, 'updated_at' => Db::now()], 'id = :id', ['id' => $c['id']]);
        Response::json(self::present(Db::one('SELECT * FROM prover_campaigns WHERE id = ?', [$c['id']])));
    }

    // ----- stopping the run of another computer -----

    private const STOP_REASON = 500;

    private static function runName(string $name): string { return mb_substr($name, 0, 120); } // as claim() writes it on a round

    /** What a stopped run says, on its computer and on the site. The client recognises it by its first words (STOPPED_BY in client/oq.py). */
    private static function stopMessage(string $by, ?string $reason): string
    {
        return "Stopped by $by" . ($reason ? ': ' . rtrim($reason, '. ') : '') . '. Its facts and notes are kept.';
    }

    /**
     * Who works on a campaign now: one entry for each computer, with a round that names it. Without $all, only the runs that have no task
     * in the queue (started from a terminal), since the others are listed with their task.
     * @return list<array>
     */
    public static function runs(array $c, bool $all = false, ?string $asker = null): array
    {
        $rows = Db::all("SELECT r.id, r.user_id, r.client_name, r.ai_model, r.started_at, u.name AS member FROM prover_rounds r LEFT JOIN users u ON u.id = r.user_id
                         WHERE r.campaign_id = ? AND r.status = 'running' AND r.started_at >= ? ORDER BY r.started_at, r.id", [$c['id'], gmdate('Y-m-d H:i:s', time() - self::ROUND_LIMIT)]);
        if (!$rows) return [];
        $owner = Access::role((int)$c['project_id']) === 'owner';
        $tasks = $all ? [] : self::runTasks($c);
        $stops = [];
        foreach (Db::all('SELECT s.user_id, s.client_name, s.reason_text, u.name FROM prover_stops s LEFT JOIN users u ON u.id = s.by_user_id WHERE s.campaign_id = ? AND s.cleared_at IS NULL', [$c['id']]) as $s) {
            $stops[$s['user_id'] . "\n" . $s['client_name']] = self::stopMessage((string)$s['name'], $s['reason_text']);
        }
        $out = [];
        foreach ($rows as $x) {
            $k = $x['user_id'] . "\n" . $x['client_name'];
            if (isset($tasks[$x['user_id'] . "\n" . AiTaskController::clientKey((string)$x['client_name'])])) continue;
            if (isset($out[$k])) { $out[$k]['rounds']++; continue; }
            $out[$k] = ['round_id' => (int)$x['id'], 'member' => $x['member'], 'client' => AiTaskController::clientLabel($x['client_name']) ?: 'An AI client', 'ai_model' => $x['ai_model'],
                'started_at' => $x['started_at'], 'rounds' => 1, 'stop' => $stops[$k] ?? null, 'can_stop' => $owner || (int)$x['user_id'] === (int)Auth::id(),
                'this_client' => $asker !== null && (int)$x['user_id'] === (int)Auth::id() && $x['client_name'] === $asker];
        }
        return array_values($out);
    }

    /** The tasks in progress whose runs work on a campaign, by member and computer. @return array<string, int> */
    private static function runTasks(array $c): array
    {
        $out = [];
        foreach (Db::all("SELECT id, claimed_by, client_name, progress_json FROM ai_tasks WHERE project_id = ? AND kind = 'derive' AND status = 'running' AND lease_until >= ?", [$c['project_id'], Db::now()]) as $t) {
            if ((int)((json_decode((string)$t['progress_json'], true) ?: [])['campaign_id'] ?? 0) === (int)$c['id']) $out[$t['claimed_by'] . "\n" . $t['client_name']] = (int)$t['id'];
        }
        return $out;
    }

    /**
     * Stops the run of a member on one computer, named by one of its rounds: an owner of the project, or the member themself. Asked on
     * 30 December 2026, when a search kept failing on a computer nobody was at. The other computers go on. The member can start it again.
     */
    public static function stopRun(Request $r): never
    {
        if (Auth::isAi() && !Auth::isClient()) throw new HttpError(403, 'Only a person can do this.');
        $c = self::campaign($r->int('id'));
        $x = Db::one('SELECT r.*, u.name AS member FROM prover_rounds r LEFT JOIN users u ON u.id = r.user_id WHERE r.id = ? AND r.campaign_id = ?', [(int)$r->input('round_id'), $c['id']]);
        if (!$x) throw new HttpError(404, 'Round not found in this proof search.');
        if ((int)$x['user_id'] !== (int)Auth::id()) Access::owner((int)$c['project_id']);
        $reason = trim($r->str('reason'));
        if (mb_strlen($reason) > self::STOP_REASON) throw new HttpError(422, 'Give a reason of at most ' . self::STOP_REASON . ' characters.');
        $task = self::runTasks($c)[$x['user_id'] . "\n" . AiTaskController::clientKey((string)$x['client_name'])] ?? null;
        $when = 'it stops within a minute.';
        if ($task) AiTaskController::cancelRun($task, $reason);
        else {
            // Between two rounds, or waiting for a limit, a run is still there: its last round may have ended a while ago.
            if ($x['status'] !== 'running' && strtotime((string)$x['finished_at']) < time() - 86400) throw new HttpError(409, 'This run has ended.');
            $new = Db::tx(function () use ($c, $x, $reason) {
                Db::one('SELECT id FROM prover_campaigns WHERE id = ?' . (Db::isSqlite() ? '' : ' FOR UPDATE'), [$c['id']]);
                if (Db::value('SELECT 1 FROM prover_stops WHERE campaign_id = ? AND user_id = ? AND client_name = ? AND cleared_at IS NULL', [$c['id'], $x['user_id'], (string)$x['client_name']])) return false;
                Db::insert('prover_stops', ['campaign_id' => $c['id'], 'user_id' => $x['user_id'], 'client_name' => (string)$x['client_name'], 'by_user_id' => Auth::id(), 'reason_text' => $reason ?: null, 'created_at' => Db::now()]);
                return true;
            });
            if ($new) self::tellStopped((int)$x['user_id'], (int)$c['project_id'], $c['question_id'] ? (int)$c['question_id'] : null, $reason);
            $when = 'at once with client 1.27.10 or later, and after its rounds in progress with an earlier one.';
        }
        Response::json(['ok' => true, 'member' => $x['member'], 'when' => $when]);
    }

    private const CHECK_TIME = 45 * 60; // a check still not recorded after this is given again
    private const CHECK_TRIES = 2; // by the AI of one company, on one revision

    /**
     * The next fact of this search for a client whose AI is of another company than the one that wrote its proof, and than those that
     * checked it already (asked on 30 December 2026): a computer with one AI accepts its own proofs, and another computer on the same
     * search can check them independently. The facts most rests on come first (Verification::rank). Kept for this client for CHECK_TIME.
     */
    public static function nextCheck(Request $r): never
    {
        if (!Auth::isClient()) throw new HttpError(403, 'Ask for a proof to check from your AI client.');
        $c = self::campaign($r->int('id'));
        $pid = (int)$c['project_id'];
        $models = array_values(array_filter(array_map(fn($m) => is_string($m) ? Provenance::model($m) : null, array_slice((array)$r->input('models', []), 0, 4))));
        if (!$models) throw new HttpError(422, 'Name the models that can check proofs here.');
        $rank = array_filter(Verification::rank($pid), fn($x) => in_array($x['level'], ['none', 'same_ai'], true));
        $facts = array_column(FactController::graph($pid)['facts'], null, 'id');
        $check = Db::tx(function () use ($c, $pid, $models, $rank, $facts, $r) {
            Db::one('SELECT id FROM prover_campaigns WHERE id = ?' . (Db::isSqlite() ? '' : ' FOR UPDATE'), [$c['id']]); // two clients never get the same one
            $ours = array_flip(array_column(Db::all("SELECT DISTINCT fact_id FROM prover_notes WHERE campaign_id = ? AND kind = 'conclusion' AND fact_id IS NOT NULL", [$c['id']]), 'fact_id'));
            $asked = array_flip(array_column(Db::all("SELECT source_id FROM ai_tasks WHERE project_id = ? AND kind = 'review' AND source_type = 'fact' AND status IN ('pending', 'running')", [$pid]), 'source_id'));
            $tried = []; $taken = [];
            foreach (Db::all('SELECT fact_id, revision_no, ai_model, created_at FROM prover_checks WHERE campaign_id = ?', [$c['id']]) as $t) {
                $k = $t['fact_id'] . ':' . $t['revision_no'];
                if (strtotime((string)$t['created_at']) > time() - self::CHECK_TIME) $taken[$k] = true;
                $of = $k . ':' . Verification::company($t['ai_model']);
                $tried[$of] = ($tried[$of] ?? 0) + 1;
            }
            foreach ($rank as $id => $x) {
                $f = $facts[$id] ?? null;
                if (!$f || !isset($ours[$id]) || isset($asked[$id])) continue;
                $k = $id . ':' . (int)$f['current_revision'];
                if (isset($taken[$k])) continue;
                foreach ($models as $m) {
                    $co = Verification::company($m);
                    if ($co === Verification::company($f['ai_model'] ?? null) || in_array($co, $x['checked_by'], true) || ($tried["$k:$co"] ?? 0) >= self::CHECK_TRIES) continue;
                    Db::insert('prover_checks', ['campaign_id' => $c['id'], 'fact_id' => $id, 'revision_no' => (int)$f['current_revision'], 'user_id' => Auth::id(),
                        'client_name' => self::runName($r->str('client_name')), 'ai_model' => $m, 'created_at' => Db::now()]);
                    return ['fact_id' => (int)$id, 'revision_no' => (int)$f['current_revision'], 'ai_model' => $m, 'written_by' => $f['ai_model'] ?? null];
                }
            }
            return null;
        });
        Response::json(['check' => $check]);
    }

    /** The member whose run somebody else stopped is notified. */
    public static function tellStopped(int $uid, int $pid, ?int $qid, string $reason): void
    {
        if ($uid === (int)Auth::id()) return;
        Notify::send($uid, $pid, 'search_stopped', ['link' => ['view' => 'questions'] + ($qid ? ['id' => $qid] : []), 'excerpt' => $reason]);
    }

    /** The stops that wait for the caller's own runs on this campaign: a run without a task asks for them every half minute. */
    public static function stops(Request $r): never
    {
        $c = self::campaign($r->int('id'));
        if (Auth::isClient() && $r->str('client_name') !== '') AiTaskController::seen(Auth::id(), $r->str('client_name'), $r->str('ai_model') !== '' ? Provenance::model($r->str('ai_model')) : null); // gone()
        Response::json(['stops' => array_map(fn($s) => ['client_name' => $s['client_name'], 'message' => self::stopMessage((string)$s['name'], $s['reason_text'])],
            Db::all('SELECT s.client_name, s.reason_text, u.name FROM prover_stops s LEFT JOIN users u ON u.id = s.by_user_id WHERE s.campaign_id = ? AND s.user_id = ? AND s.cleared_at IS NULL ORDER BY s.id', [$c['id'], Auth::id()]))]);
    }

    /** The message for the task of a run stopped from the site. */
    public static function stoppedBy(string $reason): string
    {
        return self::stopMessage((string)Db::value('SELECT name FROM users WHERE id = ?', [Auth::id()]), $reason ?: null);
    }

    // ----- conversation with the lead of an app run -----

    public static function chat(Request $r): never
    {
        $run = self::chatRun($r->int('id'));
        Response::json(self::chatState((int)$run['id']));
    }

    public static function writeChat(Request $r): never
    {
        $id = $r->int('id');
        $kind = $r->str('kind');
        $text = $r->str('text');
        if (!in_array($kind, ['question', 'instruction', 'reply'], true) || $text === '' || mb_strlen($text) > ($kind === 'reply' ? 20000 : 4000)) {
            throw new HttpError(422, 'Send a nonempty question, instruction or reply within its text limit.');
        }
        Db::tx(function () use ($r, $id, $kind, $text) {
            $run = self::chatRun($id, true);
            $pid = (int)$run['project_id'];
            $me = (int)Auth::id();
            $mail = Db::one('SELECT conversation_id, pending_id FROM prover_run_mail WHERE task_id = ?', [$id]);
            $now = Db::now();
            if (!$mail && $kind !== 'reply') {
                $cid = Db::insert('conversations', ['project_id' => $pid, 'subject' => "Proof search #$id · Conversation with the main agent",
                    'visibility' => 'chosen', 'created_by' => $me, 'created_at' => $now, 'last_message_at' => $now]);
                Db::insert('conversation_participants', ['conversation_id' => $cid, 'user_id' => $me, 'last_read_at' => $now]);
                Db::insert('prover_run_mail', ['task_id' => $id, 'conversation_id' => $cid]);
                $mail = ['conversation_id' => $cid, 'pending_id' => null];
            }
            if (!$mail) throw new HttpError(409, 'Send a question or an instruction first.');
            $cid = (int)$mail['conversation_id'];
            Access::conversation($cid);
            if ($kind === 'question' && $mail['pending_id'] !== null) throw new HttpError(409, 'Retry the outstanding reply before asking another question.');
            if ($kind === 'reply' && (!$mail['pending_id'] || (int)$mail['pending_id'] !== (int)$r->input('question_id'))) {
                throw new HttpError(409, 'This question is no longer waiting for a reply.');
            }
            $model = $kind === 'reply' ? Provenance::agentModel($r) : null;
            $html = Sanitizer::clean(Sanitizer::textToHtml($text, $pid))['html'];
            $mid = Db::insert('messages', Provenance::stamp($model, $r->input('generation_seconds')) + ['conversation_id' => $cid,
                'author_id' => $model ? AiTaskController::assistantId() : $me, 'ai_model' => $model, 'body_html' => $html, 'created_at' => $now]);
            Activity::touch($pid, 'conversation', $cid, 'message', $mid);
            Db::update('conversations', ['last_message_at' => $now], 'id = :id', ['id' => $cid]);
            Db::run('UPDATE conversation_participants SET archived = 0 WHERE conversation_id = ?', [$cid]);
            if ($kind !== 'reply') Db::update('conversation_participants', ['last_read_at' => $now], 'conversation_id = :cid AND user_id = :me', ['cid' => $cid, 'me' => $me]);
            if ($kind === 'instruction') {
                // No reply from the chat: the lead answers it in this conversation once it has changed its guidance (lead()). A lead
                // is due at once, so that a periodic search does not wait up to 30 minutes for its next one.
                Db::insert('prover_instructions', ['campaign_id' => $run['campaign_id'], 'task_id' => $id, 'message_id' => $mid, 'user_id' => $me, 'body_text' => $text, 'created_at' => $now]);
                Db::update('prover_campaigns', ['lead_at' => null, 'updated_at' => $now], 'id = :id', ['id' => $run['campaign_id']]);
            } else Db::update('prover_run_mail', ['pending_id' => $kind === 'question' ? $mid : null], 'task_id = :id', ['id' => $id]);
        });
        Response::json(self::chatState($id));
    }

    /**
     * An instruction to the lead of a campaign, from any member's client: also for a search started from the command line, which has no
     * conversation (before 30 December 2026 nobody could steer one). The lead answers it in the campaign's `instructions`.
     */
    public static function instruct(Request $r): never
    {
        if (!Auth::isClient()) throw new HttpError(403, 'Send instructions to a proof search from your AI client.');
        $id = (int)self::campaign($r->int('id'))['id'];
        $text = trim($r->str('text'));
        if ($text === '' || mb_strlen($text) > 4000) throw new HttpError(422, 'Write an instruction of at most 4000 characters.');
        [$iid, $repeated] = Db::tx(function () use ($id, $text) {
            $c = Db::one('SELECT id, project_id, status FROM prover_campaigns WHERE id = ?' . (Db::isSqlite() ? '' : ' FOR UPDATE'), [$id]);
            Access::member((int)$c['project_id']);
            if ($c['status'] === 'done') throw new HttpError(409, 'This campaign is closed: no lead will read an instruction.');
            $waiting = Db::all('SELECT id, user_id, body_text FROM prover_instructions WHERE campaign_id = ? AND applied_at IS NULL ORDER BY id', [$id]);
            // Sent again after a lost answer, it is the same instruction.
            foreach ($waiting as $i) if ((int)$i['user_id'] === (int)Auth::id() && $i['body_text'] === $text) return [(int)$i['id'], true];
            if (count($waiting) >= self::MAX_WAITING) throw new HttpError(409, self::MAX_WAITING . ' instructions already wait for the lead: send another once it has answered some.');
            $now = Db::now();
            $iid = Db::insert('prover_instructions', ['campaign_id' => $id, 'task_id' => null, 'message_id' => null, 'user_id' => (int)Auth::id(), 'body_text' => $text, 'created_at' => $now]);
            Db::update('prover_campaigns', ['lead_at' => null, 'updated_at' => $now], 'id = :id', ['id' => $id]); // a lead is due at once
            return [$iid, false];
        });
        Response::json(['instruction_id' => $iid, 'repeated' => $repeated] + self::present(self::campaign($id)), $repeated ? 200 : 201);
    }

    private static function chatRun(int $id, bool $lock = false): array
    {
        if (!Auth::isClient()) throw new HttpError(403, 'Use the AI client to talk to the main agent.');
        $run = Db::one("SELECT id, project_id, claimed_by, progress_json FROM ai_tasks WHERE id = ? AND kind = 'derive'"
            . ($lock && !Db::isSqlite() ? ' FOR UPDATE' : ''), [$id]);
        if (!$run) throw new HttpError(404, 'Proof search not found.');
        Access::member((int)$run['project_id']);
        if ((int)$run['claimed_by'] !== (int)Auth::id()) throw new HttpError(403, 'Only the member running this proof search can use its chat.');
        $campaign = (int)((json_decode((string)$run['progress_json'], true) ?: [])['campaign_id'] ?? 0);
        if (!$campaign || !Db::value('SELECT 1 FROM prover_campaigns WHERE id = ? AND project_id = ?', [$campaign, $run['project_id']])) {
            throw new HttpError(409, 'This run has no saved native prover campaign yet.');
        }
        return $run + ['campaign_id' => $campaign];
    }

    private static function chatState(int $task): array
    {
        $mail = Db::one('SELECT conversation_id, pending_id FROM prover_run_mail WHERE task_id = ?', [$task]);
        if (!$mail) return ['conversation_id' => null, 'pending_id' => null, 'pending_text' => null, 'messages' => []];
        $cid = (int)$mail['conversation_id'];
        Access::conversation($cid);
        $messages = array_reverse(Db::all('SELECT id, author_id, body_html, ai_model FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 24', [$cid]));
        $told = [];
        if ($messages) {
            [$in, $args] = Db::in(array_map(fn($m) => (int)$m['id'], $messages));
            foreach (Db::all("SELECT id, message_id, applied_at FROM prover_instructions WHERE task_id = ? AND message_id IN $in", array_merge([$task], $args)) as $x) {
                $told[(int)$x['message_id']] = ['id' => (int)$x['id'], 'status' => $x['applied_at'] ? 'applied' : 'waiting', 'applied_at' => $x['applied_at']];
            }
        }
        return ['conversation_id' => $cid, 'pending_id' => $mail['pending_id'] === null ? null : (int)$mail['pending_id'],
            'pending_text' => $mail['pending_id'] === null ? null : Sanitizer::toText((string)Db::value('SELECT body_html FROM messages WHERE id = ? AND conversation_id = ?', [$mail['pending_id'], $cid])),
            'messages' => array_map(fn($m) => ['id' => (int)$m['id'], 'text' => Sanitizer::toText($m['body_html']),
                'model' => $m['ai_model'], 'speaker' => $m['ai_model'] ? 'Main agent' : ((int)$m['author_id'] === (int)Auth::id() ? 'You' : 'Participant'),
                'instruction' => $told[(int)$m['id']] ?? null], $messages)];
    }

    // ----- rounds -----

    /**
     * The next round for a client: the lead when one is due, otherwise a worker on the lane worked least recently under the plan.
     * Continuous mode: a client that offers to lead takes a lead session whenever none runs, so that one always does.
     * Without such a client, a periodic lead still runs every 30 minutes. `session` tells the client which kind of lead to run.
     */
    public static function claim(Request $r): never
    {
        if (!Auth::isClient()) throw new HttpError(403, 'Start proof searches manually from your AI client.');
        $c = self::campaign($r->int('id'));
        if ($c['status'] !== 'active') throw new HttpError(409, 'This campaign is ' . $c['status'] . '.');
        $stop = Db::one('SELECT s.reason_text, u.name FROM prover_stops s LEFT JOIN users u ON u.id = s.by_user_id WHERE s.campaign_id = ? AND s.user_id = ? AND s.client_name = ? AND s.cleared_at IS NULL',
            [$c['id'], Auth::id(), self::runName($r->str('client_name'))]);
        if ($stop) throw new HttpError(409, self::stopMessage((string)$stop['name'], $stop['reason_text']));
        $engine = $r->str('engine');
        if (!in_array($engine, ['claude', 'codex'], true)) throw new HttpError(422, 'engine must be claude or codex.');
        $workerModel = Provenance::agentModel($r);
        $leadModel = $r->str('lead_model') !== '' ? Provenance::model($r->str('lead_model')) : $workerModel;
        $strongModel = $r->str('strong_model') !== '' ? Provenance::model($r->str('strong_model')) : null;
        // Its own field: a client that does not know this rule would run the lead on its usual model whatever the answer says.
        $strongLead = $r->str('strong_lead_model') !== '' ? Provenance::model($r->str('strong_lead_model')) : null;
        $adviser = $r->input('adviser') === true; // the client asks an adviser before the plan of a stalled search
        AiTaskController::seen(Auth::id(), $r->str('client_name'), $workerModel); // a search started from a terminal has no task that says its client is there
        $round = Db::tx(function () use ($c, $engine, $workerModel, $leadModel, $strongModel, $strongLead, $adviser, $r) {
            $cid = (int)$c['id'];
            $now = Db::now();
            // One claim at a time per campaign: two clients asking at once each found no lead running and both became the lead,
            // then overwrote each other's guidance (16 December 2026). The campaign's row is locked until this claim is recorded.
            $row = Db::one('SELECT lead_at, guidance_json FROM prover_campaigns WHERE id = ?' . (Db::isSqlite() ? '' : ' FOR UPDATE'), [$cid]);
            $leadAt = $row['lead_at'];
            $plan = self::guidance($row);
            Db::run("UPDATE prover_rounds SET status = 'failed', finished_at = ?, summary_text = 'Abandoned: the client stopped answering.' WHERE campaign_id = ? AND status = 'running' AND (started_at < ? OR kind = 'lead' AND started_at < ?)",
                [$now, $cid, date('Y-m-d H:i:s', time() - self::ROUND_LIMIT), date('Y-m-d H:i:s', time() - self::LEAD_LIMIT)]);
            // A computer that sleeps or lost its network while it writes the plan does not keep the others without one for 90 minutes.
            foreach (Db::all("SELECT id, user_id, client_name FROM prover_rounds WHERE campaign_id = ? AND kind = 'lead' AND status = 'running'", [$cid]) as $l) {
                if (self::gone((int)$l['user_id'], (string)$l['client_name'])) Db::update('prover_rounds', ['status' => 'failed', 'finished_at' => $now, 'summary_text' => 'Abandoned: the client stopped answering.'], 'id = :id', ['id' => $l['id']]);
            }
            $leadRunning = Db::value("SELECT 1 FROM prover_rounds WHERE campaign_id = ? AND kind = 'lead' AND status = 'running'", [$cid]);
            $due = !$leadAt || strtotime((string)$leadAt) < time() - self::LEAD_EVERY;
            // A lane its worker reported finished is not handed out again: with a plan every 30 minutes and rounds of ten, the third and
            // fourth rounds of a plan were given work the first two had done (22 December 2026, rounds 335, 347 and 352). When every lane is
            // finished a lead is due at once, unless one already tried since this plan: a lead that always fails must not keep the workers.
            $all = array_keys($plan['lanes'] ?? []) ?: [0];
            $open = array_values(array_filter($all, fn($i) => empty($plan['lanes'][$i]['done'])));
            if (!$open && !Db::value("SELECT 1 FROM prover_rounds WHERE campaign_id = ? AND kind = 'lead' AND id > ?", [$cid, (int)($plan['round'] ?? 0)])) $due = true;
            // A plan that failed on one computer is written at once by another, which may not fail: on 30 December 2026 the leads of one
            // client failed five times, and each time every other client waited 30 minutes. Each client tries once, so that a plan that
            // fails everywhere does not keep the workers from their rounds.
            $name = self::runName($r->str('client_name'));
            if (!$due && $name !== '') {
                $tried = Db::all("SELECT user_id, client_name, status FROM prover_rounds WHERE campaign_id = ? AND kind = 'lead' AND id > ? ORDER BY id DESC", [$cid, (int)($plan['round'] ?? 0)]);
                if ($tried && $tried[0]['status'] === 'failed' && !array_filter($tried, fn($t) => (int)$t['user_id'] === (int)Auth::id() && $t['client_name'] === $name)) $due = true;
            }
            // A continuous lead takes turns too, one session each: it asked for the next session the second the last one ended, so that the
            // agents of the other computers never wrote a plan (30 December 2026).
            $continuous = $c['lead_mode'] === 'continuous';
            // A stalled search wants a fresh look (docs/PROVER.md, "Who plans a stalled search"): first a computer of another AI than the last
            // plan's, then any other computer, then this one with its stronger model or its adviser (leadStalled). With a continuous lead the
            // other computer plans as soon as it asks, once, and an hour is left for another AI, half an hour for the same one.
            $dueSince = $continuous ? (string)Db::value("SELECT MAX(finished_at) FROM prover_rounds WHERE campaign_id = ? AND kind = 'lead'", [$cid]) : gmdate('Y-m-d H:i:s', strtotime((string)$leadAt) + self::LEAD_EVERY);
            $led = $leadAt && $open && $name !== '' && (int)($plan['stalled'] ?? 0) >= self::STALLED_PLANS
                ? Db::one("SELECT user_id, client_name, status, engine FROM prover_rounds WHERE campaign_id = ? AND kind = 'lead' AND status <> 'failed' ORDER BY id DESC LIMIT 1", [$cid]) : null;
            $otherAi = $led && $led['engine'] === $engine && self::leadIsOthers($cid, $plan, $name, $dueSince, $continuous ? 2 * self::LEAD_EVERY : self::LEAD_EVERY, $led['engine']);
            if ($led && $continuous && !$due && !$otherAi) {
                $due = $led['status'] !== 'running' && ((int)$led['user_id'] !== (int)Auth::id() || self::runName((string)$led['client_name']) !== $name)
                    && !Db::value("SELECT 1 FROM prover_rounds WHERE campaign_id = ? AND kind = 'lead' AND status = 'failed' AND id > ? AND user_id = ? AND client_name = ?", [$cid, (int)($plan['round'] ?? 0), Auth::id(), $name]);
            }
            $others = $otherAi || $leadAt && $open && $name !== '' && ($due || $continuous) && self::leadIsOthers($cid, $plan, $name, $dueSince, self::LEAD_EVERY);
            if ($others) $due = false;
            $session = $continuous && $r->input('offer_lead') === true && !$others;
            if (!$leadRunning && ($session || $due)) { $kind = 'lead'; $lane = null; }
            else {
                $kind = 'worker';
                // Only the rounds under this plan count: a lane is a number in its plan, so an earlier plan's lane of the same number says
                // nothing about it, and once put a new plan's main obstacle last (25 December 2026, rounds 652 to 655). Among lanes not
                // worked yet the main obstacle goes first, then the lead's order.
                $last = [];
                // A round that failed on another computer did no work on its lane; one that failed here did, so that a lane that always fails
                // does not come back at once.
                foreach (Db::all("SELECT id, lane, status, started_at, user_id, client_name FROM prover_rounds WHERE campaign_id = ? AND kind = 'worker' AND id > ? AND started_at >= ? ORDER BY id", [$cid, ...self::since($plan, $c['lead_mode'])]) as $x) {
                    if ($x['status'] === 'failed' && !((int)$x['user_id'] === (int)Auth::id() && self::runName((string)$x['client_name']) === $name)) continue;
                    $i = (int)$x['lane'];
                    $last[$i] = [($last[$i][0] ?? 0) + self::atWork($x), (int)$x['id']];
                }
                // A round under way when the plan changed is still on its lane, if the new plan kept it (held): on 30 December 2026 a second
                // computer was given the lane the first one was working on, while another was free.
                foreach (self::heldRounds($plan) as $h => $i) if (isset($plan['lanes'][$i])) {
                    $x = Db::one('SELECT id, status, started_at, user_id, client_name FROM prover_rounds WHERE id = ?', [$h]);
                    if ($x && $x['status'] !== 'failed') $last[$i] = [($last[$i][0] ?? 0) + self::atWork($x), max($last[$i][1] ?? 0, $h)];
                }
                $rank = fn($i) => [...($last[$i] ?? [0, 0]), empty($plan['lanes'][$i]['hard']) ? 1 : 0, $i];
                $order = $open ?: $all;
                usort($order, fn($a, $b) => $rank($a) <=> $rank($b));
                $lane = $order[0];
            }
            $escalation = $kind === 'worker' && $strongModel !== null && $strongModel !== $workerModel ? self::escalation($cid, $plan, $lane, $c['lead_mode']) : null;
            // "stalled": the stronger model writes the plan. "advised": there is none, and the usual lead writes it with an adviser's advice.
            $stronger = $strongLead !== null && $strongLead !== $leadModel;
            if ($kind === 'lead' && ($stronger || $adviser) && self::leadStalled($cid, $plan, $name)) $escalation = $stronger ? 'stalled' : 'advised';
            $model = $kind === 'lead' ? ($escalation === 'stalled' ? $strongLead : $leadModel) : ($escalation ? $strongModel : $workerModel);
            $id = Db::insert('prover_rounds', ['ai_user_id' => Provenance::stamp($model, null)['ai_user_id'], 'campaign_id' => $cid, 'kind' => $kind, 'lane' => $lane, 'engine' => $engine, 'ai_model' => $model, 'escalation' => $escalation,
                'user_id' => Auth::id(), 'client_name' => mb_substr($r->str('client_name'), 0, 120) ?: null, 'status' => 'running', 'started_at' => $now]);
            if ($kind === 'lead') Db::update('prover_campaigns', ['lead_at' => $now], 'id = :id', ['id' => $cid]);
            return ['id' => $id, 'kind' => $kind, 'lane' => $lane, 'session' => $kind === 'lead' && $session, 'ai_model' => $model, 'escalation' => $escalation];
        });
        $c = Db::one('SELECT * FROM prover_campaigns WHERE id = ?', [$c['id']]); // the plan the lane was chosen from, not the one read before the wait
        $g = self::guidance($c);
        $round['lane_task'] = $round['lane'] !== null ? ($g['lanes'][$round['lane']] ?? null) : null;
        // The other computers on this search: a lead gives lanes to their workers too.
        $others = array_map(fn($x) => ['client' => $x['client'], 'model' => $x['ai_model'], 'workers' => $x['rounds']],
            array_values(array_filter(self::runs($c, true, self::runName($r->str('client_name'))), fn($x) => !$x['this_client'])));
        Response::json(['round' => $round, 'campaign' => self::present($c) + ['other_clients' => $others]], 201);
    }

    private const SILENT = 600; // a client that says it is there every half minute, and did not for this long, is gone

    /**
     * Whether a client stopped answering: its computer sleeps, lost its network or was closed. Known for those that say they are there every
     * half minute: a run with a task (its heartbeat), and any run of client 1.27.10 or later (stops()). Of the others nothing is known: false.
     */
    private static function gone(int $uid, string $client): bool
    {
        $key = AiTaskController::clientKey($client);
        $x = $key === '' ? null : Db::one('SELECT version, last_seen_at FROM ai_clients WHERE user_id = ? AND name = ?', [$uid, $key]);
        if (!$x || strtotime((string)$x['last_seen_at']) > time() - self::SILENT) return false;
        return version_compare((string)$x['version'], '1.27.10', '>=')
            || (bool)Db::value("SELECT 1 FROM ai_tasks WHERE kind = 'derive' AND status = 'running' AND claimed_by = ? AND client_name = ?", [$uid, $client]);
    }

    /** 1 while a round keeps its lane from the others: in progress, on a client that still answers, and not for longer than a round takes. */
    private static function atWork(array $x): int
    {
        return $x['status'] === 'running' && strtotime((string)$x['started_at']) > time() - self::LEAD_LIMIT && !self::gone((int)$x['user_id'], (string)$x['client_name']) ? 1 : 0;
    }

    /** Whether another computer works on this search now. */
    private static function othersHere(int $cid, int $uid, string $client): bool
    {
        foreach (Db::all("SELECT DISTINCT user_id, client_name FROM prover_rounds WHERE campaign_id = ? AND (status = 'running' AND started_at > ? OR finished_at > ?)",
            [$cid, gmdate('Y-m-d H:i:s', time() - self::LEAD_LIMIT), gmdate('Y-m-d H:i:s', time() - 300)]) as $x) {
            if (((int)$x['user_id'] !== $uid || $x['client_name'] !== $client) && !self::gone((int)$x['user_id'], (string)$x['client_name'])) return true;
        }
        return false;
    }

    /**
     * The clients on one search lead in turn (asked on 30 December 2026): whether the plan due now belongs to another computer, which led
     * less recently, works on the search and has not failed at it since the last plan. It takes it when it asks for its next round. Past
     * $wait seconds whoever asks writes it, so that a computer that went to sleep does not hold the search. $notEngine: only a computer of another AI
     * than this one counts, even if it led more recently (a stalled search).
     */
    private static function leadIsOthers(int $cid, array $plan, string $name, string $dueSince, int $wait, ?string $notEngine = null): bool
    {
        if ($dueSince === '' || strtotime($dueSince) < time() - $wait) return false;
        $rows = Db::all("SELECT user_id, client_name, MAX(engine) AS engine, MAX(CASE WHEN kind = 'lead' THEN id ELSE 0 END) AS led, MAX(CASE WHEN kind = 'lead' AND status = 'failed' AND id > ? THEN 1 ELSE 0 END) AS failed,
                                MAX(CASE WHEN status = 'running' AND started_at >= ? OR finished_at >= ? THEN 1 ELSE 0 END) AS here
                         FROM prover_rounds WHERE campaign_id = ? AND client_name IS NOT NULL GROUP BY user_id, client_name",
            [(int)($plan['round'] ?? 0), gmdate('Y-m-d H:i:s', time() - self::LEAD_LIMIT), gmdate('Y-m-d H:i:s', time() - 300), $cid]);
        $stopped = [];
        foreach (Db::all('SELECT user_id, client_name FROM prover_stops WHERE campaign_id = ? AND cleared_at IS NULL', [$cid]) as $s) $stopped[$s['user_id'] . "\n" . $s['client_name']] = true;
        $me = Auth::id() . "\n" . $name;
        $mine = 0;
        foreach ($rows as $x) if ($x['user_id'] . "\n" . $x['client_name'] === $me) $mine = (int)$x['led'];
        foreach ($rows as $x) {
            $k = $x['user_id'] . "\n" . $x['client_name'];
            if ($k !== $me && (int)$x['here'] && !(int)$x['failed'] && !isset($stopped[$k]) && ($notEngine !== null ? $x['engine'] !== $notEngine : (int)$x['led'] < $mine) && !self::gone((int)$x['user_id'], (string)$x['client_name'])) return true;
        }
        return false;
    }

    /**
     * The rounds under a plan: after the lead's round that wrote it, and not begun while the lead was still writing, since those work on
     * the plan before. A continuous lead revises its plan during its session: there the rounds of the whole session count.
     */
    private static function since(array $plan, string $mode): array
    {
        // A real date where there is none to compare with: MySQL refuses '' beside a date, SQLite does not.
        $at = $mode === 'continuous' ? '' : (string)($plan['at'] ?? '');
        return [(int)($plan['round'] ?? 0), $at !== '' ? $at : '1970-01-01 00:00:00'];
    }

    /**
     * Why the stronger model of an adaptive worker takes this round, or null for its usual model: "hard" when the lead marked the lane as
     * the main obstacle, "stuck" when a round under this plan ended without finishing the lane. The signal is what happened in the
     * rounds, never a guess at the difficulty. A round stopped by a person or a limit says nothing about the lane. Read under the
     * campaign's lock, so that two claims together do not both take the last strong round.
     */
    private static function escalation(int $cid, array $plan, int $lane, string $mode): ?string
    {
        $l = $plan['lanes'][$lane] ?? null;
        if (!$l || !empty($l['done'])) return null;
        $last = Db::all("SELECT escalation FROM prover_rounds WHERE campaign_id = ? AND kind = 'worker' ORDER BY id DESC LIMIT " . (self::STRONG_OF - 1), [$cid]);
        if (count(array_filter(array_column($last, 'escalation'))) >= self::STRONG_SHARE) return null;
        $here = Db::all("SELECT status, escalation, summary_text FROM prover_rounds WHERE campaign_id = ? AND kind = 'worker' AND lane = ? AND id > ? AND started_at >= ?", [$cid, $lane, ...self::since($plan, $mode)]);
        if (count(array_filter(array_column($here, 'escalation'))) >= self::STRONG_LANE) return null;
        if (!empty($l['hard'])) return 'hard';
        foreach ($here as $x) if ($x['status'] === 'done' && !str_starts_with((string)$x['summary_text'], 'Stopped ')) return 'stuck';
        return null;
    }

    /**
     * Whether the next plan is a stalled search's: the last STALLED_PLANS plans saw no substantial progress. The stronger model writes it,
     * or the usual one with an adviser. That plan starts the count again. When its round failed on this computer, the usual lead
     * writes the plan there: a model that cannot answer must not keep the search without one. Another computer still tries its own fresh look.
     */
    private static function leadStalled(int $cid, array $plan, string $name): bool
    {
        return (int)($plan['stalled'] ?? 0) >= self::STALLED_PLANS
            && !Db::value("SELECT 1 FROM prover_rounds WHERE campaign_id = ? AND kind = 'lead' AND escalation IN ('stalled', 'advised') AND status = 'failed' AND id > ? AND user_id = ? AND COALESCE(client_name, '') = ?", [$cid, (int)($plan['round'] ?? 0), Auth::id(), $name]);
    }

    /**
     * How many plans in a row, up to the one this lead gives, saw no substantial progress. The signal is the lead's own grade of the
     * routes it gives in this answer, not the number of facts: a stalled search can still prove many small ones. A route it leaves out did
     * not change, so an old grade on the board does not count. A plan that follows no worker's round says nothing (a member's instruction
     * makes a lead due at once), and a continuous lead that revises its plan counts once for its session.
     */
    private static function stalledPlans(array $x, array $was, mixed $routes): int
    {
        foreach (is_array($routes) ? $routes : [] as $route) if (is_array($route) && ($route['progress'] ?? null) === 'substantial') return 0;
        if (in_array($x['escalation'] ?? null, ['stalled', 'advised'], true) || !$was) return 0;
        $n = (int)($was['stalled'] ?? 0);
        if ((int)($was['round'] ?? 0) === (int)$x['id']) return $n;
        $worked = Db::value("SELECT 1 FROM prover_rounds WHERE campaign_id = ? AND kind = 'worker' AND status = 'done' AND (id > ? OR finished_at >= ?) AND COALESCE(summary_text, '') NOT LIKE 'Stopped %'",
            [$x['campaign_id'], (int)($was['round'] ?? 0), (string)($was['at'] ?? '9999-12-31 00:00:00')]);
        return $worked ? $n + 1 : $n;
    }

    public static function finish(Request $r): never
    {
        $x = self::ran(self::round($r->int('id'), true), $r);
        AiTaskController::seen(Auth::id(), (string)$x['client_name'], $x['ai_model']);
        $failed = $r->input('error') !== null && trim((string)$r->input('error')) !== '';
        Db::update('prover_rounds', ['status' => $failed ? 'failed' : 'done', 'finished_at' => Db::now(), 'seconds' => max(0, min(86400, (int)$r->input('seconds'))),
            'summary_text' => mb_substr(trim($failed ? (string)$r->input('error') : $r->str('summary')), 0, 2000) ?: null], 'id = :id', ['id' => $x['id']]);
        // A lead stopped before its answer gave no plan: the next round is a lead's again. Its claim alone used to count for 30 minutes, so
        // a search started again with another model worked from the old plan first (19 December 2026). One that failed still counts:
        // a lead that always fails must not keep the workers from their rounds. A continuous lead is offered its session at every claim.
        if (!$failed && $x['kind'] === 'lead') {
            $c = Db::one('SELECT guidance_json, lead_mode FROM prover_campaigns WHERE id = ?', [$x['campaign_id']]);
            $plan = json_decode((string)$c['guidance_json'], true);
            if ($c['lead_mode'] !== 'continuous' && (int)($plan['round'] ?? 0) !== (int)$x['id']) Db::update('prover_campaigns', ['lead_at' => null], 'id = :id', ['id' => $x['campaign_id']]);
        }
        // A round that added facts: the whole database is read again, with the questions they may settle.
        if (Db::value("SELECT 1 FROM facts WHERE project_id = ? AND external_id LIKE ? AND deleted_at IS NULL", [$x['project_id'], "prover-r{$x['id']}-%"])) AiTaskController::queueConsolidation((int)$x['project_id']);
        Response::json(['ok' => true]);
    }

    /**
     * A worker says that its lane is finished: settled, or stopped by an obstruction that another round would only meet again. The mark is on
     * the lane of the plan the worker read (`plan`, the round of the lead that wrote it), so it never falls on a newer plan's lane.
     */
    public static function laneDone(Request $r): never
    {
        $x = self::round($r->int('id'), true);
        if ($x['kind'] !== 'worker' || $x['lane'] === null) throw new HttpError(409, 'Only a worker finishes its lane.');
        $report = mb_substr(trim($r->str('report')), 0, 2000);
        if ($report === '') throw new HttpError(422, 'Say what settles the lane, with the ids of the facts and notes.');
        $left = Db::tx(function () use ($r, $x, $report) {
            $g = self::guidance(Db::one('SELECT guidance_json FROM prover_campaigns WHERE id = ?' . (Db::isSqlite() ? '' : ' FOR UPDATE'), [$x['campaign_id']]));
            $i = self::heldRounds($g)[(int)$x['id']] ?? (int)$x['lane']; // the number of its lane in this plan
            if ((int)$r->input('plan') !== (int)($g['round'] ?? 0) || !isset($g['lanes'][$i])) throw new HttpError(409, 'The lead changed the plan meanwhile: read the guidance again.');
            if (empty($g['lanes'][$i]['done'])) {
                $g['lanes'][$i]['done'] = ['round' => (int)$x['id'], 'report' => $report, 'at' => Db::now()];
                Db::update('prover_campaigns', ['guidance_json' => json_encode($g, JSON_UNESCAPED_UNICODE), 'updated_at' => Db::now()], 'id = :id', ['id' => $x['campaign_id']]);
            }
            return count(array_filter($g['lanes'], fn($l) => empty($l['done'])));
        });
        Response::json(['ok' => true, 'open_lanes' => $left]);
    }

    /** @return array<int, int> the rounds a plan found under way on the lanes it kept => the number of the lane in this plan */
    private static function heldRounds(array $plan): array
    {
        return array_column((array)($plan['held'] ?? []), 'lane', 'round');
    }

    /** The workers' rounds under way when a plan is written, whose lane it keeps: the lane with the same title. @return list<array{round: int, lane: int}> */
    private static function held(array $x, array $c, array $was, array $lanes): array
    {
        $key = fn($t) => mb_strtolower(trim((string)preg_replace('/\\s+/u', ' ', (string)$t)));
        $new = array_flip(array_reverse(array_map(fn($l) => $key($l['title']), $lanes), true));
        [$from, $at] = self::since($was, $c['lead_mode'] ?? 'periodic');
        $before = self::heldRounds($was);
        $out = [];
        foreach (Db::all("SELECT id, lane, started_at FROM prover_rounds WHERE campaign_id = ? AND kind = 'worker' AND status = 'running' ORDER BY id", [$x['campaign_id']]) as $w) {
            $i = $before[(int)$w['id']] ?? ((int)$w['id'] > $from && $w['started_at'] >= $at ? (int)$w['lane'] : null);
            $t = $i === null ? '' : $key($was['lanes'][$i]['title'] ?? '');
            if ($t !== '' && isset($new[$t])) $out[] = ['round' => (int)$w['id'], 'lane' => (int)$new[$t]];
        }
        return $out;
    }

    /** The lead's answer: its summary and guidance become the campaign's, and a revision of its strategy on the question. */
    public static function lead(Request $r): never
    {
        $x = self::round($r->int('id'), true);
        if ($x['kind'] !== 'lead') throw new HttpError(409, 'This is not a lead round.');
        $x = self::ran($x, $r);
        $text = fn($k, $n) => mb_substr(trim(is_scalar($r->input($k)) ? (string)$r->input($k) : ''), 0, $n);
        $lanes = [];
        foreach (array_slice((array)$r->input('lanes', []), 0, self::MAX_LANES) as $l) {
            if (!is_array($l)) continue;
            $t = mb_substr(trim((string)($l['title'] ?? '')), 0, 200); $task = trim((string)($l['task'] ?? ''));
            // A longer task says that it was cut: one that stopped mid-sentence, without a word, went to its workers (24 December 2026).
            if (mb_strlen($task) > self::TASK_MAX) $task = mb_substr($task, 0, self::TASK_MAX - mb_strlen(self::TASK_CUT)) . self::TASK_CUT;
            if ($t !== '' && $task !== '') $lanes[] = ['title' => $t, 'task' => $task] + (($l['hard'] ?? false) === true ? ['hard' => true] : []);
        }
        if (!$lanes) throw new HttpError(422, 'Give at least one lane, with a title and a task.');
        $model = $x['ai_model'];
        $sid = null; $parked = [];
        $cp = $r->input('checkpoint');
        if (is_array($cp) && ($cp['write'] ?? false) === true && trim((string)($cp['verdict'] ?? '')) === '') throw new HttpError(422, 'A checkpoint needs its verdict.');
        // The whole answer is recorded in one step, after it was checked: a refused instruction once left the strategy and the
        // checkpoint written, and the client's retry wrote a second checkpoint (16 December 2026).
        [$checkpoint, $applied, $stop] = Db::tx(function () use ($r, $x, $text, $lanes, $model, $cp, &$sid, &$parked) {
        // Read under the row's lock: of two answers sent together, the second would otherwise write over the routes of the first.
        $c = Db::one('SELECT * FROM prover_campaigns WHERE id = ?' . (Db::isSqlite() ? '' : ' FOR UPDATE'), [$x['campaign_id']]);
        $sid = $c['strategy_id'] ? (int)$c['strategy_id'] : null;
        // A route is never forgotten because an answer left it out, and none is dead without a fact that says so.
        $was = self::guidance($c);
        [$routes, $parked] = self::routes($x, $was, $r->input('routes'), count($lanes), mb_substr(trim($r->str('worker_model')), 0, 120) ?: null);
        $g = ['stalled' => self::stalledPlans($x, $was, $r->input('routes')), 'summary' => $text('summary', 2000), 'elaboration' => $text('elaboration', 20000), 'guidance' => $text('guidance', 20000), 'lanes' => $lanes, 'routes' => $routes, 'model' => $x['ai_model'], 'at' => Db::now()];
        if ($held = self::held($x, $c, $was, $lanes)) $g['held'] = $held;
        if ($advice = self::advice($r->input('advice'))) $g['advice'] = $advice;
        if ($c['question_id']) {
            // A route that develops a team strategy names it: only a live strategy of the question, never the prover's own.
            $team = array_column(self::teamStrategies($c), 'title', 'id');
            foreach ($routes as &$route) if (($route['strategy'] ?? null) !== null && !isset($team[$route['strategy']])) $route['strategy'] = null;
            unset($route);
            $g['routes'] = $routes;
            $follows = QuestionController::follows(array_map(fn($x) => ['id' => $x['strategy'], 'route' => $x['status']], array_filter($routes, fn($x) => ($x['strategy'] ?? null) !== null)), (int)$c['question_id'], (int)$sid);
            $line = function (array $x) use ($team): string {
                $why = RouteBoard::why($x);
                $head = "- **{$x['name']}** ({$x['status']}" . ($why !== '' ? ", $why" : '') . ", progress: {$x['progress']}"
                    . (($x['strategy'] ?? null) !== null ? ", from the team's strategy “{$team[$x['strategy']]}”" : '') . ')';
                // A route a fact settled needs no more than its reason: the board keeps every one of them.
                if (RouteBoard::settled($x)) return $head . ($x['obstruction'] !== '' ? ": {$x['obstruction']}" : '');
                return "$head: {$x['mechanism']}" . ($x['frontier'] !== '' ? " Frontier: {$x['frontier']}" : '') . ($x['obstruction'] !== '' ? " Obstruction: {$x['obstruction']}" : '')
                    . ($why !== '' && $x['workers'] ? ' Worked on by ' . implode(', ', $x['workers']) . '.' : '');
            };
            $board = $routes ? "\n\n**Routes**\n\n" . implode("\n", array_map($line, $routes)) : '';
            $cpIn = $r->input('checkpoint');
            $audit = is_array($cpIn) && ($cpIn['write'] ?? false) === true && trim((string)($cpIn['verdict'] ?? '')) !== ''
                ? "\n\n**Audit of " . gmdate('Y-m-d H:i') . ' UTC**' . "\n\n" . mb_substr(trim((string)$cpIn['verdict']), 0, 4000) : '';
            $advised = $advice ? "\n\n**Independent advice, from {$advice['model']}**\n\nAsked because the last plans saw no substantial progress. It is not a checked result.\n\n{$advice['text']}" : '';
            $html = Sanitizer::clean(Sanitizer::textToHtml("**State of the search**\n\n{$g['summary']}{$audit}\n\n{$g['elaboration']}{$board}{$advised}\n\n**Guidance**\n\n{$g['guidance']}\n\n**Lanes**\n\n"
                . implode("\n", array_map(fn($l) => "- **{$l['title']}**: {$l['task']}", $lanes)), (int)$c['project_id']))['html'];
            $stamp = Provenance::stamp($model, $r->input('generation_seconds'));
            Db::tx(function () use (&$sid, $c, $html, $model, $stamp, $follows) {
                $now = Db::now();
                $s = $sid ? Db::one('SELECT * FROM proof_strategies WHERE id = ? AND deleted_at IS NULL', [$sid]) : null;
                if (!$s) {
                    $sid = Db::insert('proof_strategies', ['project_id' => $c['project_id'], 'question_id' => $c['question_id'], 'title' => 'Proof search with the native prover', 'status' => 'active',
                        'current_revision' => 1, 'created_by' => Auth::id(), 'created_at' => $now, 'updated_at' => $now]);
                    QuestionController::revision($sid, 1, 'Proof search with the native prover', 'active', $html, self::PLAN_NOTES[0], $model, $stamp, $follows);
                    Activity::touch((int)$c['project_id'], 'strategy', $sid, 'created');
                } elseif (($cur = Db::one('SELECT body_html, follows_json FROM strategy_revisions WHERE strategy_id = ? AND revision_no = ?', [$sid, $s['current_revision']]))
                          && ((string)$cur['body_html'] !== $html || $cur['follows_json'] !== ($follows ? json_encode($follows) : null))) {
                    $no = (int)$s['current_revision'] + 1;
                    QuestionController::revision($sid, $no, $s['title'], $s['status'], $html, self::PLAN_NOTES[1], $model, $stamp, $follows);
                    Db::update('proof_strategies', ['current_revision' => $no, 'updated_at' => $now], 'id = :id', ['id' => $sid]);
                    Activity::touch((int)$c['project_id'], 'strategy', $sid, 'updated');
                }
            });
        }
        // The audit and its record are one action: a checkpoint is written once and never changed, one per lead round.
        $checkpoint = null;
        if (is_array($cp) && ($cp['write'] ?? false) === true) {
            $body = [];
            foreach (['verdict' => 4000, 'established' => 20000, 'expected' => 20000, 'dangerous' => 8000, 'changes' => 8000] as $k => $n) $body[$k] = mb_substr(trim((string)($cp[$k] ?? '')), 0, $n);
            $body['routes'] = $routes;
            $checkpoint = Db::value('SELECT id FROM prover_checkpoints WHERE round_id = ?', [$x['id']]);
            $checkpoint = $checkpoint ? (int)$checkpoint : Db::insert('prover_checkpoints', ['campaign_id' => $c['id'], 'round_id' => $x['id'], 'trigger_text' => mb_substr(trim((string)($cp['trigger'] ?? '')), 0, 500) ?: 'Audit',
                'body_json' => json_encode($body, JSON_UNESCAPED_UNICODE), 'ai_model' => $x['ai_model'], 'created_at' => Db::now()]);
        }
        $applied = self::applyInstructions($x, (array)$r->input('instructions', []));
        // An instruction sent while this lead was at work, which it may never have read: another lead is still due at once. The time
        // written here used to make it wait up to 30 minutes.
        $unread = Db::value('SELECT 1 FROM prover_instructions WHERE campaign_id = ? AND applied_at IS NULL AND created_at >= ?', [$x['campaign_id'], $x['started_at']]);
        // With several computers at work, one lead does not end the search of all (30 December 2026): it takes the next plan, written by
        // another one that is asked at once, to say so too.
        $ends = $r->input('stop') === true;
        $stop = $ends && (!empty($was['ends']) && (int)($was['round'] ?? 0) !== (int)$x['id'] || !self::othersHere((int)$c['id'], (int)$x['user_id'], (string)$x['client_name']));
        if ($ends && !$stop) $g['ends'] = true;
        $g['round'] = (int)$x['id']; // the round that gave this plan: finish() tells a lead that answered from one that was stopped
        Db::update('prover_campaigns', ['guidance_json' => json_encode($g, JSON_UNESCAPED_UNICODE), 'strategy_id' => $sid, 'status' => $stop ? 'paused' : $c['status'], 'lead_at' => $unread ? null : ($ends && !$stop ? gmdate('Y-m-d H:i:s', time() - self::LEAD_EVERY - 1) : Db::now()), 'updated_at' => Db::now()], 'id = :id', ['id' => $c['id']]);
        return [$checkpoint, $applied, $stop];
        });
        Response::json(['ok' => true, 'strategy_id' => $sid, 'paused' => $stop, 'checkpoint_id' => $checkpoint, 'instructions_applied' => $applied, 'routes_parked' => $parked]);
    }

    /**
     * What an adviser proposed before the plan of a stalled search, kept with that plan under the adviser's own model: the lead's name is on
     * the rest. One that is malformed is left out, since the plan it came with is worth more. @return array{model: string, text: string}|null
     */
    private static function advice(mixed $raw): ?array
    {
        if (!is_array($raw) || !is_string($raw['text'] ?? null) || !is_string($raw['model'] ?? null)) return null;
        $text = mb_substr(trim($raw['text']), 0, 12000);
        $model = trim($raw['model']);
        return $text !== '' && strlen($model) <= 120 && preg_match('/^[\w.:\/\[\]-]+( or [\w.:\/\[\]-]+)*$/D', $model) === 1 ? ['model' => $model, 'text' => $text] : null;
    }

    /**
     * The lead's answers to members' instructions: each is marked applied, and the answer is posted in the run's conversation where
     * the member wrote it. @param array<mixed> $raw [{id, response}] @return list<int> the instructions answered now
     */
    private static function applyInstructions(array $x, array $raw): array
    {
        $done = [];
        foreach (array_slice($raw, 0, 50) as $a) {
            if (!is_array($a) || !is_numeric($a['id'] ?? null)) continue;
            $answer = mb_substr(trim(is_scalar($a['response'] ?? null) ? (string)$a['response'] : ''), 0, 4000);
            if ($answer === '') throw new HttpError(422, 'Answer each instruction you apply: say what you changed, or why you did not.');
            $i = Db::one('SELECT * FROM prover_instructions WHERE id = ? AND campaign_id = ? AND applied_at IS NULL', [(int)$a['id'], $x['campaign_id']]);
            if (!$i) continue;
            $now = Db::now();
            Db::update('prover_instructions', ['applied_round_id' => $x['id'], 'applied_text' => $answer, 'applied_at' => $now], 'id = :id', ['id' => $i['id']]);
            $cid = $i['task_id'] ? Db::value('SELECT conversation_id FROM prover_run_mail WHERE task_id = ?', [$i['task_id']]) : null;
            if ($cid) {
                $html = Sanitizer::clean(Sanitizer::textToHtml("**The lead applied your instruction.** $answer", (int)$x['project_id']))['html'];
                $mid = Db::insert('messages', Provenance::stamp($x['ai_model'], null) + ['conversation_id' => $cid, 'author_id' => AiTaskController::assistantId(),
                    'ai_model' => $x['ai_model'], 'body_html' => $html, 'created_at' => $now]);
                Activity::touch((int)$x['project_id'], 'conversation', (int)$cid, 'message', $mid);
                Db::update('conversations', ['last_message_at' => $now], 'id = :id', ['id' => $cid]);
            }
            $done[] = (int)$i['id'];
        }
        return $done;
    }

    /** What the members told the search, newest last: those the lead has not answered yet, and the last ten it answered. */
    private static function instructions(int $cid): array
    {
        $from = 'SELECT i.*, u.name AS sender FROM prover_instructions i LEFT JOIN users u ON u.id = i.user_id WHERE i.campaign_id = ?';
        $rows = array_merge(Db::all("$from AND i.applied_at IS NULL ORDER BY i.id", [$cid]),
            array_reverse(Db::all("$from AND i.applied_at IS NOT NULL ORDER BY i.id DESC LIMIT 10", [$cid])));
        usort($rows, fn($a, $b) => (int)$a['id'] <=> (int)$b['id']);
        return array_map(fn($i) => ['id' => (int)$i['id'], 'text' => $i['body_text'], 'by' => $i['sender'], 'at' => $i['created_at'], 'status' => $i['applied_at'] ? 'applied' : 'waiting',
            'response' => $i['applied_text'], 'applied_at' => $i['applied_at']], $rows);
    }

    // ----- the facts a search took into account -----

    public const CONSULTED = ['given', 'shown', 'read', 'cited'];

    /** The client reports, now and then, which facts a round had before it: {given, shown, read, cited}, lists of fact ids. */
    public static function consulted(Request $r): never
    {
        $x = self::round($r->int('id'), false);
        $now = Db::now();
        $n = 0;
        Db::tx(function () use ($r, $x, $now, &$n) {
            foreach (self::CONSULTED as $how) {
                $ids = array_values(array_unique(array_filter(array_map('intval', array_slice((array)$r->input($how, []), 0, 2000)), fn($i) => $i > 0)));
                foreach (array_chunk($ids, 500) as $chunk) {
                    [$in, $args] = Db::in($chunk);
                    $real = array_map('intval', array_column(Db::all("SELECT id FROM facts WHERE project_id = ? AND id IN $in", array_merge([$x['project_id']], $args)), 'id'));
                    if (!$real) continue;
                    [$in, $args] = Db::in($real);
                    $have = array_flip(array_map('intval', array_column(Db::all("SELECT fact_id FROM prover_consulted WHERE round_id = ? AND how = ? AND fact_id IN $in", array_merge([$x['id'], $how], $args)), 'fact_id')));
                    if ($have) {
                        [$in2, $args2] = Db::in(array_keys($have));
                        Db::run("UPDATE prover_consulted SET times = times + 1 WHERE round_id = ? AND how = ? AND fact_id IN $in2", array_merge([$x['id'], $how], $args2));
                    }
                    foreach ($real as $fid) if (!isset($have[$fid])) {
                        Db::insert('prover_consulted', ['round_id' => $x['id'], 'fact_id' => $fid, 'how' => $how, 'campaign_id' => $x['campaign_id'], 'times' => 1, 'first_at' => $now]);
                    }
                    $n += count($real);
                }
            }
        });
        Response::json(['ok' => true, 'recorded' => $n]);
    }

    /**
     * Every fact the campaign's rounds had before them, with how: given at the start, shown by a search, read in full, cited by a
     * submitted fact; and every fact they produced. Optionally one round only (?round=). Members see what a run took into account,
     * what it never saw, and what came of it.
     */
    public static function consultedList(Request $r): never
    {
        $c = self::campaign($r->int('id'));
        $round = (int)($r->query['round'] ?? 0);
        $rows = Db::all('SELECT k.fact_id, k.how, COUNT(DISTINCT k.round_id) AS rounds, SUM(k.times) AS times, MAX(k.first_at) AS last_at, MIN(k.first_at) AS first_at
                         FROM prover_consulted k WHERE k.campaign_id = ?' . ($round ? ' AND k.round_id = ?' : '') . ' GROUP BY k.fact_id, k.how', $round ? [$c['id'], $round] : [$c['id']]);
        $by = [];
        foreach ($rows as $x) {
            $f = (int)$x['fact_id'];
            $by[$f] ??= ['id' => $f] + array_fill_keys(self::CONSULTED, 0) + ['first_at' => $x['first_at'], 'last_at' => $x['last_at']];
            $by[$f][$x['how']] = (int)$x['rounds'];
            $by[$f]['first_at'] = min($by[$f]['first_at'], $x['first_at']);
            $by[$f]['last_at'] = max($by[$f]['last_at'], $x['last_at']);
        }
        $graph = array_column(FactController::graph((int)$c['project_id'])['facts'], null, 'id');
        $usable = FactController::usable($graph);
        $out = [];
        foreach ($by as $id => $k) {
            $g = $graph[$id] ?? null;
            if (!$g) continue;
            $out[] = $k + ['label' => $g['label'], 'title' => $g['title'], 'status' => $g['status'], 'usable' => $usable[$id] ?? false];
        }
        $rank = fn($k) => [$k['cited'], $k['read'], $k['shown'], $k['given']];
        usort($out, fn($a, $b) => $rank($b) <=> $rank($a) ?: $a['id'] <=> $b['id']);
        // What the search produced: each fact its verifier accepted, newest first, with the round that found it and where it stands now.
        $produced = [];
        foreach (Db::all("SELECT n.fact_id, n.round_id, n.created_at, x.kind AS round_kind, x.lane, x.ai_model FROM prover_notes n JOIN prover_rounds x ON x.id = n.round_id
                          WHERE n.campaign_id = ? AND n.kind = 'conclusion' AND n.fact_id IS NOT NULL" . ($round ? ' AND n.round_id = ?' : '') . ' ORDER BY n.id DESC',
                         $round ? [$c['id'], $round] : [$c['id']]) as $x) {
            $g = $graph[(int)$x['fact_id']] ?? null;
            if (!$g || isset($produced[$g['id']])) continue;
            $produced[$g['id']] = ['id' => $g['id'], 'label' => $g['label'], 'title' => $g['title'], 'kind' => $g['kind'], 'status' => $g['status'], 'chain' => $g['chain'],
                'usable' => $usable[$g['id']] ?? false, 'depends_on' => array_values(array_unique($g['deps'])), 'used_by' => count(array_unique($g['dependents'])),
                'round_id' => (int)$x['round_id'], 'round_kind' => $x['round_kind'], 'lane' => $x['lane'] === null ? null : (int)$x['lane'], 'ai_model' => $x['ai_model'], 'created_at' => $x['created_at']];
        }
        Response::json(['campaign_id' => (int)$c['id'], 'round' => $round ?: null, 'facts' => $out, 'produced' => array_values($produced), 'project_facts' => count($graph),
            'rounds' => (int)Db::value('SELECT COUNT(DISTINCT round_id) FROM prover_consulted WHERE campaign_id = ?', [$c['id']])]);
    }

    // ----- notes and facts of a round -----

    public static function notes(Request $r): never
    {
        $c = self::campaign($r->int('id'));
        $since = (int)($r->query['since'] ?? 0);
        Response::json(['notes' => array_map(fn($n) => self::ints($n, ['id', 'round_id', 'fact_id']),
            Db::all('SELECT id, round_id, kind, claim, evidence, fact_id, ai_model, created_at FROM prover_notes WHERE campaign_id = ? AND id > ? ORDER BY id LIMIT 2000', [$c['id'], $since])),
            // A waiting lead wakes up for a member's instruction as for a new note.
            'instructions_waiting' => (int)Db::value('SELECT COUNT(*) FROM prover_instructions WHERE campaign_id = ? AND applied_at IS NULL', [$c['id']])]);
    }

    public static function addNote(Request $r): never
    {
        $x = self::round($r->int('id'), true);
        $kind = $r->str('kind');
        if (!in_array($kind, self::NOTE_KINDS, true)) throw new HttpError(422, 'Unknown kind of note. Use: ' . implode(', ', self::NOTE_KINDS) . '.');
        $claim = mb_substr(trim($r->str('claim')), 0, 8000);
        if ($claim === '') throw new HttpError(422, 'A note needs a claim.');
        $id = self::note($x, $kind, $claim, mb_substr(trim($r->str('evidence')), 0, 60000), null);
        Response::json(['id' => $id], 201);
    }

    /**
     * A fact the prover's verifier accepted. It relies only on facts the prover may build on. It is created as an AI-deduced fact,
     * with the verifier's review: an independent check when the verifier is another model than the worker.
     */
    public static function addFact(Request $r): never
    {
        $x = self::round($r->int('id'), true);
        $c = Db::one('SELECT * FROM prover_campaigns WHERE id = ?', [$x['campaign_id']]);
        $pid = (int)$c['project_id'];
        $v = (array)$r->input('verifier', []);
        $vModel = Provenance::model(is_string($v['model'] ?? null) ? $v['model'] : '');
        if (!$vModel) throw new HttpError(422, 'Name the verifier\'s model.');
        $deps = array_values(array_unique(array_map('intval', (array)$r->input('depends_on', []))));
        self::assertUsable($pid, $deps);
        $kind = in_array($r->str('kind'), ['lemma', 'proposition', 'theorem', 'corollary', 'observation', 'counterexample'], true) ? $r->str('kind') : 'lemma';
        $glossary = array_filter((array)$r->input('glossary', []), fn($v, $k) => is_string($k) && is_string($v), ARRAY_FILTER_USE_BOTH);
        [$repairs, $refused] = self::repairs($pid, (array)$r->input('repairs', []));
        // The fact, its review, the round's count and the note in one step: a failure halfway left a verified fact with no review.
        [$fid, $f] = Db::tx(function () use ($r, $x, $c, $pid, $kind, $glossary, $deps, $vModel, $v, $repairs) {
        if (!Db::isSqlite()) Db::value('SELECT id FROM prover_rounds WHERE id = ? FOR UPDATE', [$x['id']]);
        if ($sent = self::alreadyRecorded($x, $r)) return [$sent, Db::one('SELECT * FROM facts WHERE id = ?', [$sent])];
        $n = (int)Db::value('SELECT COUNT(*) FROM facts WHERE project_id = ? AND external_id LIKE ?', [$pid, "prover-r{$x['id']}-%"]) + 1;
        $fid = FactController::addFact($pid, ['title' => $r->str('title'), 'kind' => $kind, 'labels' => [$kind === 'counterexample' ? 'counterexample' : 'conclusion'], 'method' => 'deduced',
            'statement_text' => $r->str('statement'), 'proof_text' => $r->str('proof'), 'depends_on' => array_map('strval', $deps), 'glossary' => $glossary ?: null,
            'ai_model' => $x['ai_model'], 'tool' => 'prover', 'external_id' => "prover-r{$x['id']}-$n", 'notes' => 'Found by the native prover, accepted by its verifier']);
        $f = Db::one('SELECT * FROM facts WHERE id = ?', [$fid]);
        $now = Db::now();
        Db::insert('fact_reviews', Provenance::stamp($vModel, $v['seconds'] ?? null) + ['fact_id' => $fid, 'revision_no' => (int)$f['current_revision'], 'reviewer_id' => Auth::id(),
            'reviewer_kind' => 'agent', 'ai_model' => $vModel, 'verdict' => 'correct', 'statement_verdict' => 'true',
            'body_html' => Sanitizer::clean(Sanitizer::textToHtml('The prover\'s verifier accepted this proof, assuming the facts it relies on. ' . mb_substr((string)($v['report'] ?? ''), 0, 20000), $pid))['html'],
            'created_at' => $now, 'updated_at' => $now]);
        Db::run('UPDATE prover_rounds SET facts = facts + 1 WHERE id = ?', [$x['id']]);
        foreach ($repairs as $old) Db::insert('fact_supersessions', ['project_id' => $pid, 'old_fact_id' => $old, 'new_fact_id' => $fid, 'correction_id' => null,
            'from_source' => 0, 'relation' => 'repairs', 'created_by' => Auth::id(), 'created_at' => $now]);
        FoundFacts::link($c, $fid);
        self::note($x, 'conclusion', $r->str('statement'), 'Verified and recorded as ' . $f['label'] . ($repairs ? '. It repairs fact ' . implode(', ', $repairs) : ''), $fid, false);
        return [$fid, $f];
        });
        foreach ([$fid, ...$repairs] as $touched) Activity::touch($pid, 'fact', $touched, 'updated');
        Response::json(['id' => $fid, 'label' => $f['label']] + ($repairs ? ['repairs' => $repairs] : []) + ($refused ? ['repairs_refused' => $refused] : []), 201);
    }

    /** A proof the verifier rejected: shared as a verification note, so that no worker repeats it. */
    public static function rejected(Request $r): never
    {
        $x = self::round($r->int('id'), true);
        Db::run('UPDATE prover_rounds SET rejected = rejected + 1 WHERE id = ?', [$x['id']]);
        $id = self::note($x, 'verification', mb_substr(trim($r->str('statement')), 0, 8000) ?: 'A proof', 'Rejected by the verifier. ' . mb_substr(trim($r->str('hints')), 0, 30000), null, false);
        Response::json(['id' => $id], 201);
    }

    /**
     * A result of the literature, as a cited result. The client checked it against its source first; the check is recorded.
     * People still accept it; the prover may build on it once the check confirmed it.
     */
    public static function addCited(Request $r): never
    {
        $x = self::round($r->int('id'), true);
        $c = Db::one('SELECT * FROM prover_campaigns WHERE id = ?', [$x['campaign_id']]);
        $pid = (int)$c['project_id'];
        $ref = (array)$r->input('reference', []);
        $ref = array_filter(array_intersect_key($ref, array_flip(['key', 'authors', 'title', 'arxiv', 'year', 'venue', 'doi', 'url', 'cited_for'])), fn($v) => is_scalar($v) || is_array($v));
        if (!($ref['title'] ?? null) && !($ref['doi'] ?? null) && !($ref['arxiv'] ?? null)) throw new HttpError(422, 'Give the reference: at least a title, a DOI or an arXiv id.');
        $check = (array)$r->input('check', []);
        $verdict = in_array($check['verdict'] ?? null, ['confirmed', 'secondhand', 'differs', 'not_found', 'unreadable'], true) ? $check['verdict'] : null;
        if (!$verdict) throw new HttpError(422, 'Give the source check: confirmed, secondhand, differs, not_found or unreadable.');
        [$fid, $f] = Db::tx(function () use ($r, $x, $pid, $ref, $check, $verdict) {
        if (!Db::isSqlite()) Db::value('SELECT id FROM prover_rounds WHERE id = ? FOR UPDATE', [$x['id']]);
        if ($sent = self::alreadyRecorded($x, $r)) return [$sent, Db::one('SELECT * FROM facts WHERE id = ?', [$sent])];
        $fid = FactController::addFact($pid, ['title' => $r->str('title'), 'kind' => 'theorem', 'labels' => ['conclusion'], 'method' => 'extracted', 'statement_text' => $r->str('statement'),
            'external_refs' => [$ref], 'ai_model' => $x['ai_model'], 'tool' => 'prover', 'notes' => 'Cited by the native prover'], true);
        $f = Db::one('SELECT * FROM facts WHERE id = ?', [$fid]);
        $cm = Provenance::model(is_string($check['model'] ?? null) ? $check['model'] : '') ?? $x['ai_model'];
        Db::insert('fact_source_checks', Provenance::stamp($cm, $check['seconds'] ?? null) + ['fact_id' => $fid, 'revision_no' => (int)$f['current_revision'], 'verdict' => $verdict,
            'body_html' => Sanitizer::clean(Sanitizer::textToHtml(mb_substr((string)($check['explanation'] ?? ''), 0, 20000) ?: '-', $pid))['html'], 'ai_model' => $cm,
            'checked_by' => Auth::id(), 'task_id' => null, 'created_at' => Db::now()]);
        self::note($x, 'conclusion', $r->str('statement'), "Cited from the literature as {$f['label']}; the source check says: $verdict", $fid, false);
        return [$fid, $f];
        });
        Response::json(['id' => $fid, 'label' => $f['label'], 'verdict' => $verdict], 201);
    }

    // ----- comparison -----

    /** Danus and the native prover side by side: computing time, facts found, and what became of them. */
    public static function stats(Request $r): never
    {
        $pid = $r->int('pid');
        Access::member($pid);
        $byId = array_column(FactController::graph($pid)['facts'], null, 'id');
        $out = [];
        foreach (['danus' => 'danus', 'native' => 'prover'] as $engine => $tool) {
            $facts = array_filter($byId, fn($f) => $f['tool'] === $tool);
            $seconds = $engine === 'danus'
                ? (int)round((int)Db::value("SELECT COALESCE(SUM(ai_generation_ms), 0) FROM ai_tasks WHERE project_id = ? AND kind = 'derive' AND status IN ('done', 'failed')", [$pid]) / 1000)
                : (int)Db::value('SELECT COALESCE(SUM(r.seconds), 0) FROM prover_rounds r JOIN prover_campaigns c ON c.id = r.campaign_id WHERE c.project_id = ?', [$pid]);
            $count = fn(callable $p) => count(array_filter($facts, $p));
            $n = count($facts);
            $out[$engine] = ['facts' => $n, 'seconds' => $seconds, 'facts_per_hour' => $seconds ? round($n / ($seconds / 3600), 2) : null,
                'established' => $count(fn($f) => in_array($f['status'], FactController::ESTABLISHED, true)),
                'checked_by_a_person' => $count(fn($f) => in_array($f['status'], ['human_checked', 'double_checked', 'accepted'], true)),
                'disputed' => $count(fn($f) => in_array($f['status'], ['disputed', 'proof_disputed'], true)),
                'retracted' => $count(fn($f) => $f['status'] === 'retracted'),
                'used_by_other_facts' => $count(fn($f) => count($f['dependents']) > 0)];
        }
        $out['native']['rejected_by_verifier'] = (int)Db::value('SELECT COALESCE(SUM(r.rejected), 0) FROM prover_rounds r JOIN prover_campaigns c ON c.id = r.campaign_id WHERE c.project_id = ?', [$pid]);
        Response::json($out);
    }

    // ----- helpers -----

    /**
     * The round, under the models that really worked in it. A round is claimed for one model, but Claude Code moves some sessions to an
     * earlier one after its safety check, and what they wrote stayed under the model that was planned (23 December 2026): a check by
     * the model that had written the proof then counted as independent. The client says at the end which models worked. Nothing tells
     * which one wrote what, so everything the round recorded is by "one or the other" (Verification::models). A name that cannot be
     * one is ignored: it must not keep the round from ending.
     */
    private static function ran(array $x, Request $r): array
    {
        $was = (string)$x['ai_model'];
        $said = is_string($r->input('ai_model')) ? trim((string)$r->input('ai_model')) : '';
        if ($said === '' || $said === $was || strlen($said) > 120 || preg_match('/^[\w.:\/\[\]-]+( or [\w.:\/\[\]-]+)*$/D', $said) !== 1) return $x;
        $facts = array_map('intval', array_column(Db::all('SELECT id FROM facts WHERE project_id = ? AND external_id LIKE ?', [$x['project_id'], "prover-r{$x['id']}-%"]), 'id')); // those it wrote, not those it only verified
        Db::tx(function () use ($x, $was, $said, $facts) {
            Db::update('prover_rounds', ['ai_model' => $said], 'id = :id', ['id' => $x['id']]);
            foreach (['prover_notes', 'prover_checkpoints'] as $t) Db::update($t, ['ai_model' => $said], 'round_id = :id AND ai_model = :was', ['id' => $x['id'], 'was' => $was]);
            // A text somebody else revised since has its own author.
            foreach ($facts as $f) {
                Db::update('facts', ['ai_model' => $said], 'id = :id AND ai_model = :was', ['id' => $f, 'was' => $was]);
                Db::update('fact_revisions', ['ai_model' => $said], 'fact_id = :id AND revision_no = 1 AND ai_model = :was', ['id' => $f, 'was' => $was]);
            }
        });
        foreach ($facts as $f) Activity::touch((int)$x['project_id'], 'fact', $f, 'updated');
        return ['ai_model' => $said] + $x;
    }

    /**
     * The refused facts a new fact repairs, and those it cannot, with why. A proved fact is never refused for a wrong link: its proof is
     * checked, and only the link is left out. A repaired fact is one whose proof or statement is disputed, or that rests on such a fact.
     * @return array{0: list<int>, 1: list<array{id: int, why: string}>}
     */
    private static function repairs(int $pid, array $ids): array
    {
        $ids = array_values(array_unique(array_map('intval', array_filter($ids, 'is_numeric'))));
        if (!$ids) return [[], []];
        $byId = array_column(FactController::graph($pid)['facts'], null, 'id');
        $good = []; $refused = [];
        foreach ($ids as $i => $id) {
            $f = $byId[$id] ?? null;
            $why = match (true) {
                $i >= self::MAX_REPAIRS => 'One fact repairs at most ' . self::MAX_REPAIRS . ' others.',
                !$f => 'It is not in this project.',
                $f['retracted_at'] !== null => 'It is retracted.',
                !in_array($f['status'], ['disputed', 'proof_disputed'], true) && !in_array($f['chain'], ['broken', 'unproved'], true) => 'Nothing disputes it or what it rests on.',
                default => null,
            };
            if ($why === null) $good[] = $id;
            elseif (count($refused) < 20) $refused[] = ['id' => $id, 'why' => $why];
        }
        return [$good, $refused];
    }

    /** Every fact a prover fact relies on must be one it may build on. */
    private static function assertUsable(int $pid, array $deps): void
    {
        if (!$deps) return;
        $byId = array_column(FactController::graph($pid)['facts'], null, 'id');
        $usable = FactController::usable($byId);
        foreach ($deps as $d) {
            $f = $byId[$d] ?? null;
            if (!$f) throw new HttpError(422, "Fact $d is not in this project.");
            if (!($usable[$d] ?? false)) throw new HttpError(422, "{$f['label']} is not usable yet: verify it, or what it relies on, before building on it.");
        }
    }

    /**
     * The fact this round recorded with the same title and statement: a client whose request failed cannot know whether it was recorded,
     * and sends it again (30 December 2026: the web server answered errors under load, and a proof that had been verified was lost).
     */
    private static function alreadyRecorded(array $x, Request $r): ?int
    {
        $id = Db::value("SELECT n.fact_id FROM prover_notes n JOIN facts f ON f.id = n.fact_id WHERE n.round_id = ? AND n.kind = 'conclusion' AND n.claim = ? AND f.title = ? AND f.deleted_at IS NULL ORDER BY n.id LIMIT 1",
            [$x['id'], mb_substr($r->str('statement'), 0, 8000), $r->str('title')]);
        return $id ? (int)$id : null;
    }

    private static function note(array $x, string $kind, string $claim, string $evidence, ?int $factId, bool $count = true): int
    {
        $id = Db::insert('prover_notes', ['campaign_id' => $x['campaign_id'], 'round_id' => $x['id'], 'kind' => $kind, 'claim' => mb_substr($claim, 0, 8000), 'evidence' => $evidence ?: null,
            'fact_id' => $factId, 'ai_model' => $x['ai_model'], 'created_at' => Db::now()]);
        if ($count) Db::run('UPDATE prover_rounds SET notes = notes + 1 WHERE id = ?', [$x['id']]);
        return $id;
    }

    private static function campaign(int $id): array
    {
        $c = Db::one('SELECT * FROM prover_campaigns WHERE id = ?', [$id]);
        if (!$c || !Access::role((int)$c['project_id'])) throw new HttpError(404, 'Campaign not found.');
        return $c;
    }

    /** A round, only for the client that holds it. */
    private static function round(int $id, bool $running): array
    {
        $x = Db::one('SELECT r.*, c.project_id FROM prover_rounds r JOIN prover_campaigns c ON c.id = r.campaign_id WHERE r.id = ?', [$id]);
        if (!$x || !Access::role((int)$x['project_id'])) throw new HttpError(404, 'Round not found.');
        if ((int)$x['user_id'] !== Auth::id()) throw new HttpError(403, 'This round belongs to another client.');
        if ($running && $x['status'] !== 'running') throw new HttpError(409, 'This round is over.');
        return $x;
    }

    /**
     * The board after a lead's answer: RouteBoard says what may be dead and what stays. The models that worked on a route are those of
     * the rounds its lanes had since the plan that gave them; a round that failed did nothing on it.
     * @return array{0: list<array>, 1: list<string>}
     */
    private static function routes(array $x, array $was, mixed $raw, int $lanes, ?string $worker): array
    {
        $worked = array_fill(0, self::MAX_LANES, []);
        if ($was['routes'] ?? []) {
            foreach (Db::all("SELECT DISTINCT lane, ai_model FROM prover_rounds WHERE campaign_id = ? AND kind = 'worker' AND status <> 'failed' AND started_at >= ? AND lane IS NOT NULL AND ai_model IS NOT NULL",
                [$x['campaign_id'], (string)($was['at'] ?? '')]) as $w) array_push($worked[(int)$w['lane']], ...Verification::models((string)$w['ai_model']));
        }
        $closers = RouteBoard::closers($raw);
        $usable = $closers ? array_intersect_key(FactController::usable(array_column(FactController::graph((int)$x['project_id'])['facts'], null, 'id')), array_flip($closers)) : [];
        return RouteBoard::apply($was['routes'] ?? [], $raw, $lanes, $x['ai_model'], $worker, $worked, $usable);
    }

    /** The latest checkpoint of a campaign: readers take only the latest. */
    private static function checkpoint(int $cid): ?array
    {
        $x = Db::one('SELECT id, round_id, trigger_text, body_json, ai_model, created_at FROM prover_checkpoints WHERE campaign_id = ? ORDER BY id DESC LIMIT 1', [$cid]);
        if (!$x) return null;
        return ['id' => (int)$x['id'], 'trigger' => $x['trigger_text'], 'model' => $x['ai_model'], 'at' => $x['created_at']] + (json_decode((string)$x['body_json'], true) ?: []);
    }

    /** Every question a campaign works on, in the order chosen: the first is its question_id. */
    public static function questionsOf(array $c): array
    {
        $ids = json_decode((string)($c['question_ids_json'] ?? ''), true);
        return is_array($ids) && $ids ? array_map('intval', $ids) : ($c['question_id'] ? [(int)$c['question_id']] : []);
    }

    /** The strategies of the campaign's questions that the team wrote: everything but the campaign's own, which the lead writes. */
    private static function teamStrategies(array $c): array
    {
        $qids = self::questionsOf($c);
        if (!$qids) return [];
        [$in, $args] = Db::in($qids);
        $rows = Db::all("SELECT s.id, s.title, s.status, s.question_id, v.body_html FROM proof_strategies s JOIN strategy_revisions v ON v.strategy_id = s.id AND v.revision_no = s.current_revision
                         WHERE s.question_id IN $in AND s.deleted_at IS NULL AND s.id <> ? ORDER BY s.id", array_merge($args, [(int)$c['strategy_id']]));
        return array_map(fn($x) => ['id' => (int)$x['id'], 'title' => $x['title'], 'status' => $x['status'], 'question_id' => (int)$x['question_id'], 'body' => mb_substr(Sanitizer::toText((string)$x['body_html']), 0, 4000)], $rows);
    }

    /**
     * The strategies written on the questions around the campaign's question: its parent and further ancestors, and its sub-questions at
     * every depth, prover strategies included. The lead reads them so as not to repeat what was tried there; it follows only those of
     * its own question. Asked on 9 December 2026: question 12's lead never saw the strategy on its parent question 3.
     */
    private static function relatedStrategies(array $c): array
    {
        $chosen = self::questionsOf($c);
        if (!$chosen) return [];
        // Around each chosen question; a chosen question is never only related, its strategies are the team's.
        $related = [];
        foreach ($chosen as $qid) {
            $cur = Db::one('SELECT parent_id FROM open_questions WHERE id = ?', [$qid]);
            for ($i = 0, $up = (int)($cur['parent_id'] ?? 0); $up && $i < 10 && !isset($related[$up]); $i++) {
                $q = Db::one('SELECT id, parent_id FROM open_questions WHERE id = ? AND deleted_at IS NULL', [$up]);
                if (!$q) break;
                $related[$up] = $i === 0 ? 'parent question' : 'ancestor question';
                $up = (int)$q['parent_id'];
            }
            for ($level = [$qid], $i = 0; $level && $i < 10; $i++) {
                $marks = implode(',', array_fill(0, count($level), '?'));
                $level = array_map(fn($x) => (int)$x['id'], Db::all("SELECT id FROM open_questions WHERE parent_id IN ($marks) AND deleted_at IS NULL", $level));
                $level = array_values(array_filter($level, fn($id) => !isset($related[$id]) && $id !== $qid));
                foreach ($level as $id) $related[$id] = 'sub-question';
            }
        }
        foreach ($chosen as $qid) unset($related[$qid]);
        if (!$related) return [];
        $marks = implode(',', array_fill(0, count($related), '?'));
        $rows = Db::all("SELECT s.id, s.title, s.status, s.question_id, q.title AS question_title, q.status AS question_status, v.body_html
                         FROM proof_strategies s JOIN open_questions q ON q.id = s.question_id
                         JOIN strategy_revisions v ON v.strategy_id = s.id AND v.revision_no = s.current_revision
                         WHERE s.question_id IN ($marks) AND s.deleted_at IS NULL ORDER BY s.id DESC LIMIT 12", array_keys($related));
        return array_map(fn($x) => ['id' => (int)$x['id'], 'title' => $x['title'], 'status' => $x['status'], 'question_id' => (int)$x['question_id'],
            'question' => $x['question_title'], 'question_status' => $x['question_status'], 'relation' => $related[(int)$x['question_id']],
            'body' => mb_substr(Sanitizer::toText((string)$x['body_html']), 0, 2500)], array_reverse($rows));
    }

    private static function guidance(array $c): array
    {
        $g = json_decode((string)$c['guidance_json'], true) ?: [];
        if (isset($g['routes'])) $g['routes'] = RouteBoard::saved($g['routes']);
        return $g;
    }

    private static function present(array $c): array
    {
        $g = self::guidance($c);
        $stats = self::roundStats((int)$c['id']);
        return ['id' => (int)$c['id'], 'project_id' => (int)$c['project_id'], 'question_id' => $c['question_id'] ? (int)$c['question_id'] : null, 'question_ids' => self::questionsOf($c), 'goal' => $c['goal_text'],
            'status' => $c['status'], 'lead_mode' => $c['lead_mode'] ?? 'periodic', 'strategy_id' => $c['strategy_id'] ? (int)$c['strategy_id'] : null, 'lead_at' => $c['lead_at'], 'created_at' => $c['created_at'],
            'guidance' => $g ?: null, 'checkpoint' => $cp = self::checkpoint((int)$c['id']), 'checkpoints' => (int)Db::value('SELECT COUNT(*) FROM prover_checkpoints WHERE campaign_id = ?', [$c['id']]),
            // The macro audit is due when no checkpoint is recorded since the lead started, or the latest is four hours old.
            'audit_due' => $g !== [] && (!$cp || strtotime((string)$cp['at']) < time() - self::AUDIT_EVERY), 'team_strategies' => self::teamStrategies($c), 'related_strategies' => self::relatedStrategies($c), 'instructions' => self::instructions((int)$c['id']), 'rounds' => (int)$stats['rounds'], 'running' => (int)$stats['running'], 'seconds' => (int)$stats['seconds'], 'facts' => (int)$stats['facts'], 'rejected' => (int)$stats['rejected']];
    }

    private static function roundStats(int $cid): array
    {
        return Db::one("SELECT COUNT(*) AS rounds, COALESCE(SUM(seconds), 0) AS seconds, COALESCE(SUM(facts), 0) AS facts, COALESCE(SUM(rejected), 0) AS rejected, SUM(status = 'running') AS running FROM prover_rounds WHERE campaign_id = ?", [$cid]);
    }

    private static function ints(array $row, array $keys): array
    {
        foreach ($keys as $k) if (array_key_exists($k, $row) && $row[$k] !== null) $row[$k] = (int)$row[$k];
        return $row;
    }
}
