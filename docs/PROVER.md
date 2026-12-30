# The native prover

A proof search that runs on the platform's own facts, in the spirit of [Danus](https://github.com/frenzymath/Danus)
(Apache-2.0). It is the proof search of the client app's **Prove new facts** page and of `oq.py prove`, on every system.
Its agent instructions adapt Danus's worker, verifier and main-agent contracts. The client no longer includes Danus itself: its
integration (an isolated machine, a Claude adapter, the sync of its fact graph, `oq.py danus`) was removed on 15 December 2026.
Facts it found earlier stay on the platform with `tool: "danus"`.

## Why

The Danus integration of earlier clients translated between two sources of truth: Danus's fact graph and the platform's facts. Each feature
added a translation: the merge, verdicts turned into reviews, strategies, cited results, a Claude adapter, a macOS patch.
The native prover has one source of truth, the platform, and reuses what it already has: independent reviews, cited
results, notation, consolidation, undo, provenance and revisions.

## Roles

| Danus | Native prover |
|---|---|
| Fact graph: what the verifier accepted | Platform facts. A worker may build on a **usable** fact: established (checked by a person or an independent AI, a definition), accepted by the prover's verifier, or a cited result that nobody disputes and whose source check did not find something else, and everything it relies on too |
| Global memory | **Prover notes** of a campaign: conclusion, example, counterexample, proof attempt, plan, dead end, direction, obstacle, verification |
| Worker: a long Codex session with tools | A long Claude or Codex session in a member's client, with tools served by the client (MCP), backed by the platform |
| Verifier: a fresh session per submission | A fresh session per submission, in the same client, with only the statement, the proof and the cited facts. Accepted: the fact is created on the platform with the verifier's review. Rejected: a verification note with repair hints |
| Main agent, continuously | A **lead**. *Periodic* (default): one structured answer every 30 minutes, by any participating client, which can read facts in full and search facts and notes (`fact_read`, `fact_search`, `note_search`, from client 1.27.7). *Continuous*: a lead session runs all the time on a client started with `--lead`, or from the app with **How the main agent plans** set to continuous (`lead_mode` in its start request, at least 2 agents; under **Advanced**, periodic by default, from client 1.27.7), with its own tools (`state`, `set_guidance`, `wait`, and reading facts and notes); it hands over every `--lead-minutes`. A model ends its session when it has nothing left to do, so the client keeps the lead on: it wakes a new session, with the same tools and what changed since, as soon as a worker reports or after 15 minutes, and only the time the lead works is counted. Its summary and guidance become a revision of the campaign's strategy on its question, when they change. Workers reread their lane with `guidance_read` |
| One project on one computer | A **campaign** on a question or a project, shared: every member's client can contribute workers, each within its own limits |

## Route board and checkpoints, after Pharos

[Pharos](https://github.com/frenzymath/Pharos) (Apache-2.0), the successor of Danus by the same team, keeps its worker, verifier
and fact graph and redesigns the main agent. Its first improvements are adapted here (`PROVER_STRATEGY` in `client/oq.py`,
`third_party/pharos/README.md`):

- **Route board.** The campaign keeps every route ever considered, dead ones included, each with an `id`, its mechanism, origin
  (expert, team, literature, lead), status (primary, secondary, parked, dead, untried), a progress grade (substantial, modest, none,
  untested) with its evidence, its frontier (the exact statement its next piece must deliver), obstruction, revisit condition and
  lanes. The lead's answer has in `routes` those it adds or changes: one it leaves out stays as it is (`src/RouteBoard.php`; at most
  80 routes, those a fact settles leaving first).
- **What closes a route, and what reopens it** (client 1.26.43). A route is `dead` only when `closed_by` names a fact one may build on
  that refutes or settles it, or `merged_into` the route that took it over; otherwise the platform parks it and tells the lead
  (`routes_parked`). The platform records on each route the models that led it (`leads`), those whose rounds worked in its lanes
  (`workers`) and the pairs of both that left it closed (`reviewed`). When a lead and workers of another pair take over, the client
  lists in `routes_to_review` the closed routes no usable fact rules out, with the models that tried them: the lead reopens the
  credible ones or sends back its own reason. A dead route whose facts are disputed or retracted since is listed again. The other
  closed routes come shortened, and at most 12 are listed for review at a time. Answers sent together are applied one after the
  other, under the campaign's lock. Before, a weaker model could close a route for good, with no trace of which model it was.
- **On the website** (`public/assets/js/plan-view.js`, data from `ProverController::plan`), the same plan is shown on the question's
  strategy and for a project-wide search: the state, the routes as cards with the lanes that work on them, the closed ones with their
  reason, the guidance and the latest audit. The strategy's text stays its recorded version, read by AI clients, by search and in the
  history; a version that a person revised is shown as text.
- **The team's strategies.** The lead reads the strategies the members wrote on the question (`team_strategies`, with their
  ids). A route that develops one has origin `team` and its id in `strategy`. The campaign's strategy then `follows` it, with the
  route's status, and the team's strategy shows that the prover follows it. The prover never edits a team strategy. Searches by
  Danus, with earlier clients, did the same in their strategy "Proof search with Danus".
- **Strategies of related questions.** The native lead also reads the strategies of the question's parent and further ancestors and of
  its sub-questions at any depth, prover strategies included (`related_strategies`, each with its question and relation, at most 12),
  so as not to repeat a route tried there. It follows only those of its own question: a route drawn from a related one names its
  question in its mechanism, with `strategy` null. Siblings and unrelated questions are left out.
- **Rules of the lead**, from Pharos's main-agent skills: materially different routes; a probe before a standing allocation;
  progress judged by new understanding, a genuinely simpler remaining problem or a key lemma reduced, not by the number of facts;
  a route abandoned only when a usable fact refutes or settles it, and parked when nothing moves on its central problem; lanes favour genuine
  progress while keeping diversity, never spread evenly; after failures, the common stuck points before new routes.
- **The search judged as a whole** (client 1.26.54). Each route could seem to move while all of them stopped at the same place, and a
  steady flow of accepted facts hid it. At every plan, the lead now writes at the start of `elaboration` the one obstacle between the
  facts and the goal, which of the latest rounds moved it and which only went around it, and since when it has not moved. When the
  latest plan did not move it, the first lane attacks the obstacle itself or tries an idea of a really different kind.
- **Titles are never cut** (client 1.26.54). `fact_submit` and `cite_result` refuse a title over 250 characters before the verifier or the
  source check is called, and ask for a shorter one. The platform keeps 255 characters: in one search, 83 of 167 titles had been cut there.
- **Lane tasks are kept whole** (24 December 2026). The platform keeps up to 12000 characters of each lane's task, and a longer one
  ends with a sentence saying that it was cut. Before, everything after 4000 characters was dropped without a word.
- **What the verifier sees** (client 1.26.54). A worker is told that the verifier reads only the statement, proof, glossary, project
  notation and the statements of the facts cited or named, so that it writes out definitions, labels and reused steps, and leaves out
  remarks its proof does not establish. In the search of 23 December 2026, 7 of 40 submissions were refused for these reasons.
- **Checkpoints.** When `audit_due` (no checkpoint yet, or the latest older than 4 hours) or the picture changed, the lead writes a
  checkpoint: trigger, verdict, key theorems established (with fact ids) and expected, what is dangerous, what changed, and the
  board as it stood. It is stored once in `prover_checkpoints` and never changed; the lead reads the latest first. Its verdict
  appears in the strategy on the question.
- **Empty proofs** (too short, or only "obvious", "left to the reader") are refused before the verifier is called, after Pharos's
  prechecks.

## Rules kept from Danus

- Text-only mathematics: no code execution, no computer algebra, no solver. The sessions have no shell.
- A proof builds only on usable facts, cited by id. A result of the literature enters as a **cited result** (statement,
  reference), checked at once against its source by a separate session; it is usable unless people dispute it or that check
  finds that its source states something else. People do not check every citation, only those an interesting result relies on:
  a result marked worth reading lists the cited results it relies on that nobody accepted yet. Every cited result of the project,
  extracted or written by the consolidation, gets a source check automatically, and stays a cited result that people accept.
- Failed paths are shared as dead ends. Verification outcomes are shared as notes.
- The lead never creates facts.

## Flow

1. A member starts a campaign (`oq.py prove start`), on a question or on the whole project.
2. A client that runs the prover asks for a round: the platform answers with a lead round when one is due
   (none yet, the last is older than 30 minutes, or every lane of the plan is finished), otherwise with a worker round on the
   unfinished lane worked least recently under this plan: first those not worked yet, the main obstacle (`hard`) before the others,
   then in the lead's order. A lane is finished when its worker says so (`lane_done`, `POST /api/prover/rounds/{id}/lane-done`):
   the mark stays in the plan (`lanes[].done`: round, report, time) until the next one. A lead that failed is not due again before the
   30 minutes; workers then get the finished lanes with their outcome, and work on the main problem.
   A lead stopped before its answer does not count, so the next round is a lead's again; one that failed does.
3. Worker round: the client refreshes its copy of the project's facts, writes the problem, the guidance, the lane with its earlier
   rounds under this plan, and the 30 newest facts that every lane proved since the plan (`since_plan`, from client 1.26.53: a round
   had proved again what the other lane had just proved; `guidance_read` gives those proved meanwhile as `proved_since_plan`),
   and starts a session (at most `round_minutes`) with the tools below. When it ends, the round is recorded with its
   time, facts and notes.
4. Lead round: one structured answer from the problem, guidance, notes, the 80 facts closest to the problem and the 200 newest
   usable ones, and `facts.jsonl`, every fact of the project with its statement, which it searches before writing that the project
   has no result of some kind. Until 15 December 2026 it saw only the 400 newest usable facts, and on a project of 5,111 facts a
   lead missed fact 2768, which answered half of its plan. These files hold no proofs: from client 1.27.7 the lead also has the tools
   `fact_read`, `fact_search` and `note_search` (role `planner`), and only those. If they do not load, it plans from the files. Its `lead.json` is kept under 500,000
   characters (`lead_file`, from client 1.27.8), so that it fits in a prompt where the AI cannot read its folder: the evidence of old
   notes is shortened first, members' instructions never, and `note_search` with a note's number reads that note whole.
5. Every round starts with the 30 facts closest to the problem (`closest_text`): first those the goal or a waiting instruction
   names by number, then those the current plan (summary, guidance, lanes) names, in its order and for at most a third of the
   places (from client 1.26.33), then in turn those closest to the question, goal and waiting instructions, and those closest to
   the current summary. Until client 1.26.31 all were ranked together, and the summary's two hundred words drowned the question's fifteen.
   Rounds also start with the members' instructions the lead has not answered yet.
6. Members' instructions: in the conversation with the main agent, **Instruct** sends an instruction instead of a question. It
   makes a lead due at once and wakes a waiting lead session. The lead changes its guidance and lanes and answers each instruction
   in `lead` (`instructions: [{id, response}]`), which posts its answer in the conversation; until then the workers see it in
   PROBLEM.md and `guidance_read`. A run started on a question whose search is already under way joins that search, which keeps
   its goal: from client 1.26.31 the run's **Instructions** are sent to its lead as such an instruction, once. Before, they were
   dropped. From client 1.27.6, `oq.py prove instruct --campaign ID --text "..."` (or `--file FILE`, `-` for the standard input) sends
   one to any search, also one started from the command line, which has no conversation (`POST /api/prover/campaigns/{id}/instructions`),
   and `oq.py prove instructions --campaign ID` lists what the lead was told and what it answered. At most 20 wait at a time, since
   every round starts with all of them.
   From client 1.27.9, `oq.py prove notes --campaign ID` lists the notes of a search (`--round ID`, `--note ID` for a note whole,
   `--json` for all of them whole). A proof left there, because the verifier could not run, becomes a fact with
   `oq.py fact add --project ID --file FACT.json --checked-by MODEL --report FILE [--question ID]`. The file holds `title`, `statement`,
   `proof`, `model` (the AI that wrote the proof), `id` (its origin, such as `note-6011`: the same one is never added twice) and
   optionally `kind`, `depends_on` and `glossary`. The report is recorded as that model's review, so it must come from a session that
   did not write the proof; the author's own model is refused, as is a proof that relies on a retracted or disputed fact.
7. What a search took into account: the client reports, at most once a minute and at the end of each round, the facts each round
   was given at its start, was shown by `fact_search`, read with `fact_read`, cited in `fact_submit` or named in the lead's
   guidance (`POST /api/prover/rounds/{id}/consulted`). The run's card on **Prove new facts** has a **Facts** section with two tabs.
   **Produced** lists what the search found, this run's facts first: where each stands now (accepted by the verifier, checked by a
   member, disputed, retracted, or relying on such a fact), the agent and model that found it, what it was built on and what uses
   it. **Taken into account** lists what it had before it, finds a fact by its number, and opens an instruction asking the lead to
   read a fact it missed.
8. Limits, working hours, paused projects and the run's own stops apply between rounds; a session has its own time limit. An expired
   login pauses the run, even with `on_limit: stop`, until its user signs in again: the round it cut is closed as `Stopped by an expired
   login`, and `renew_signin_holds` looks at the tool's own login status every 15 seconds or more, without calling a model. Unless Claude's billing
   allows the API, its processes get an empty `ANTHROPIC_CONFIG_DIR` (`no_paid_profile`), so that Claude Code cannot go on with a paid
   Console profile of the computer once the subscription login has expired.
9. A session that ends without one call to its tools read no fact, kept no note and submitted nothing. From client 1.26.42 it is
   started once more in the same round, told that its first action must be a tool call; before, the round failed at once (three
   of ChatGPT's rounds on 18 and 19 December 2026). If the second session calls none either, or the time ends without a call, the
   round fails and the next one starts. Its error says what the AI wrote and whether the tools had loaded: the tools process
   tells the gateway when the AI tool asks for their list (`/listed`), which does not count as a call. The tools process takes its port, token and role as `--name=value`,
   so a token starting with `-` cannot be read as an option (from client 1.26.32; before, one round in 64 lost its tools).
   Structured Claude tasks (the periodic lead, the conversation, the verifier) run with `--strict-mcp-config`: no MCP server of
   the member's account starts.
10. The run's state on the member's computer (`danus_run.json`, a historical name) holds its settings, lease, steps and facts,
    not the project: until client 1.26.35 it also kept the claimed task's context (85 MB for question 15) and wrote it again at
    every step. Every file the client rewrites goes through a temporary file of its own writer (`replace_file`): a stop sent from
    the command line and a step of the run once wrote through the same temporary file, and the run crashed.
11. A worker sees its clock: the prompt gives the round's length, and every answer of its tools carries `minutes_left`; it keeps
    its findings in notes as it goes and, about 5 minutes before the end, notes where it stands and submits what is finished
    (client 1.26.35). Rounds 161, 168 and 170 of question 15 were cut at 30 minutes without a clock, and round 170 kept nothing.
12. Reliability (client 1.26.36): every failure of the network becomes an error the loops handle (a timeout while an answer was
    read killed the heartbeat, the work loop or a worker); a worker, and an agent of the app's proof search, waits out a failure of
    the platform when it asks for a round instead of stopping the run; a tool error the gateway did not expect is told to the AI
    with its kind; `fact_read` sends a proof of more than 40,000 characters in parts (`part`, `proof_parts`) and `note_search`
    returns at most 20 notes with their evidence cut at 4,000 characters, under the limit of an AI tool's answer; the periodic lead
    can grep `facts.jsonl`, as its instructions say. Facts submitted at once by several agents are all kept in the run's state.
    The settings files the window, the work loop, a run and the command line share are changed under a lock the operating system
    holds and replaced whole (`FileLock`, `update_json`): a Claude task could read `prefs.json` empty while another wrote it, and
    write back only its own entry.
13. Client 1.26.37: each run has its own stop (`oq prove stop --campaign ID`; without it, every run started before the stop), and a
    run that starts no longer deletes another's stop. The workers and the lead of one computer share one reading of the project's
    facts, renewed every 5 minutes (each worker read the whole project every 2 minutes); a round's start and a submission still
    read it at once. An AI's output goes to a file while it runs and only its last 24 MB are read back. A task's file over 6 MB has
    its long texts cut, and fails at once with its size if it is still too large. Debug traces are sent by one process at a time,
    stay under their cap when sending fails, and a batch the platform refuses is dropped instead of blocking the others. A failed
    automatic update is shown on the Updates panel. On the platform, a lead's answer is recorded in one step after it is checked,
    with one checkpoint per lead round.
14. Client 1.26.38: after its first reading of the project, a computer reads the facts without their texts (`texts=none`) and asks
    only for the facts whose `text_key` changed (`only=`): a reading was 105 MB with 5,219 facts, and took 520 MB of memory. The
    app also deletes the old copy of Danus and its Python (`danus-native`, about 1 GB), left on disk since the client stopped
    using it; the prover settings stay.
15. Client 1.26.39: the window draws the project's questions as a tree, and a member checks those the search works on. Each checked
    question is a goal by itself: its sub-questions are goals only if checked too (they used to count as the work of a question,
    and the advice shared agents over them). A campaign keeps its questions in `question_ids`; the first is its `question_id`,
    where it writes its strategy, and its facts are linked to it when the run stops. The agents read every chosen question, the
    team's strategies of each, and the strategies around them; the campaign is shown on the page of each. `oq prove run
    --question 16 --question 12` does the same from the command line.

## Tools of a worker (served by the client)

| Tool | What it does |
|---|---|
| `fact_search(query, limit)` | Ranked facts of the project (BM25, 20 by default), with `usable`. The n-th jump of the empty set is one word however it is written (`0'''`, `\emptyset'''`, `\emptyset^{(3)}`, `∅'''`, "third jump"), and common words weigh less (`search_words`, `ranked`) From client 1.26.34: Chinese text is read as overlapping pairs of characters (3,290 of the 5,131 facts of the project of question 15 are in Chinese, and the search saw none of their words); Greek letters and scripts match their LaTeX (`Δ⁰₂` is `\Delta^0_2`), `\Delta` matches `Delta`, formatting commands are ignored, plurals and `colour` fold; a fact number in the query puts that fact first; and `what_they_build_on` lists, apart from the matches, up to 10 facts the 10 best matches depend on. Measured on that project: the search found one of the facts a fact depends on, from its title, 22% of the time (1% in Chinese); now 50% (54%), and a fact a query describes still comes first 80% of the time. Each fact's words are read once, not at every search (1.7 s a search before). |
| `fact_read(id)` | Statement, proof, dependencies, the facts built on it (`used_by`, the 20 newest), status, `usable` |
| `note_search(query, kinds)` | Ranked notes of the campaign |
| `note_add(kind, claim, evidence)` | Shares a finding |
| `fact_submit(title, kind, statement, proof, depends_on, glossary, repairs?)` | Refuses an empty proof; otherwise runs the verifier; accepted, the fact is created on the platform with its review. The verifier also reads the facts the text names ("fact 12", or a bare number of three digits or more that is a fact of the project) without citing them, at most 20, and says which ones the proof relies on (`relies_on`): the client adds these to `depends_on`, and refuses the proof when one is not usable (client 1.26.53). `repairs` (client 1.26.52) names at most 5 refused facts, or facts resting on one, whose place it takes: both are linked and nothing else changes. `fact_search` and `fact_read` then give `repaired_by` on the refused fact |
| `fact_verify(id)` | Runs the verifier on an existing fact that is not usable yet; its verdict becomes a review |
| `lane_done(report)` | Says that the round's lane is finished, with the outcome of each part: the platform marks it on the plan the worker read and hands it out no more |
| `cite_result(title, statement, reference, quote, new)` | Records a result of the literature as a cited result, and checks it against its source. When facts of the project already state something close (`close_statements`: 70% of its words), it returns them and records nothing, unless the worker calls again with `new: true` |

The client holds the platform key. The tools run in a separate process launched by the AI tool, which reaches the client
through a local address with a one-round token, limited to this round's campaign.

## Comparison with Danus

`GET /api/projects/{pid}/prover/stats` gives, for each engine (Danus runs and native campaigns): computing time, facts
found, facts per hour of computing, and what became of those facts (usable, disputed, retracted). The Danus figures are
those of its past runs (`prove stats` in the command line).

## Following Danus

`third_party/danus` keeps the Danus files the prover adapts, unchanged, at the commit we follow, with their license and a
manifest of where each one is used. `npm run danus:upstream` reports what changed upstream since. See `third_party/danus/README.md`.

## From the client app

The **Prove new facts** page runs the native prover, on the AI chosen there (`engine` in `danus.json`, `POST /api/prover/choice`
on the local page; a search in progress keeps the AI it started with).

**Several searches at the same time** (client 1.27.0, asked on 24 December 2026). `ProofRuns` holds the searches of the computer, 8 at
most in progress (`MAX_RUNS`), each a `DanusRun` with its own number, state file (`proof_run_<number>.json`), stop
(`proof_stop_<number>`), agents, limits, conversation and `derive` task. Rules:

- one search works on **one question** (or one waiting request of the team), with one lead. The local page and `oq.py prove run` refuse
  several questions, or none. The platform still accepts `question_ids` from earlier clients, whose searches go on;
- a question has one search at a time on a computer: a second one would join the same campaign and share its lead. Checked under the
  lock of the starts, with the question the platform gives;
- stopping, talking to the lead, and the facts of a run take its number (`run`) in `/api/danus/stop`, `/api/prover/chat` and
  `/api/prover/consulted`; `/api/danus/forget` takes an ended one off the list (its data stays on the platform). The last 30 ended are kept;
- after a restart each search resumes or closes by itself, and an update waits until all have ended;
- the search of a client from before 1.27.0 is in `danus_run.json` (stop: `danus_stop`): it keeps these files, as the run `first`, and
  goes on across the update. The names `DanusRun` and `/api/danus/run` come from the earlier Danus engine;
- all share the subscription: nothing is reserved for one of them, and a limit holds each until the reset.

For each search:

- a member starts it manually in the client or CLI. The desktop client creates a `derive` task (or takes an older waiting request explicitly selected by the member), claims it as `<computer> (prover)`, and sends with each heartbeat where it stands
  (`prover_progress`: its agents, their rounds, its facts, its latest steps); the platform links each fact to its question as soon as it is recorded (`src/FoundFacts.php`), whether the search was started from the app or from the command line, and never links again one a member removed;
- runs on the whole project (earlier clients) and the latest lead plan, routes and lanes are shown in the **Questions** overview from the saved campaign data;
- it joins the campaign of the question and runs its agents as workers; the first takes the lead round, and on a campaign with no plan yet the others wait for that first plan (at most the lead's time limit) so that none works without a lane;
- rounds last at most 30 minutes; at the time limit, the agents finish their round when the member chose so, otherwise they stop;
  **Stop now** stops the rounds in progress;
- the member accepts once, for each AI, that its agents run on the computer: Claude's read only their folder, Codex's run in the
  read-only sandbox, which can read the account's files.
- On Windows, a Codex worker gets its problem in the prompt, since Codex's sandbox there cannot read its folder unless its user allowed it (`oq.py file-access allow`, client 1.27.13).
- Set the two models and their reasoning efforts on **Prove new facts**, under **Advanced**, before starting. Each model is chosen in a
  list of the models of the run's AI; **Other model…** takes an exact name (client 1.26.45), for that search only: the next form starts
  from its family, so that no default is a fixed version (client 1.26.49). Both roles are adaptive by default (below), at High effort. A ChatGPT sign-in needs Codex CLI 0.177.1 or later for GPT-6.3 Astra.
  A choice that differs from the default is marked, and **Reset to defaults** puts the defaults back in the form; only differences are saved
  for the next search (client 1.26.51). When Claude Code moves a round to an earlier model after its safety check, the round's summary says so,
  and the next rounds ask for the newest model again. From client 1.26.52, the round, its facts and its notes are recorded under every model that worked in it,
  such as `claude-opus-5-6 or claude-opus-5-5`: Claude Code does not tell which one wrote what, so neither counts as an independent check of them
  (`ProverController::ran`, `Verification::models`). A session killed at its time limit prints nothing, and its round keeps the model planned.
  The verifier uses the model and effort of **Independent review**, or the usual model below on Automatic.
- **Map of strengths** (client 1.27.3). `MODEL_STRENGTH` gives each measured model its score on research mathematics and its cost per problem;
  its comment says where they come from. `prover_models` looks at the models available here (the account's list for ChatGPT, what Claude Code
  runs under each alias for Claude). The *strong* model has the best score; the *usual* one is the cheapest with at least 85% of that score. A
  version not measured counts as the closest measured one of its family; a family never measured is not chosen. On 27 December 2026 this
  gives Sol 6.2, then Astra 6.3 with ChatGPT, and with Claude Opus 5.6 for both, as it solves more of the same problems than Fable 5.2 for
  less. There is then no stronger model to call, and Fable is the *standby*: when Claude's safety check moves a round to an earlier Opus,
  weaker than Fable, Fable takes the hard rounds and the plan of a stalled search for 6 hours (`note_moved`). AGENTS.md, item 10, says how to update the map.
- **Adaptive sub-agents** (client 1.26.47, the default). They start with the usual model of the map; the stronger one takes a round only when the search shows that its lane is hard. The client sends both when it claims a round
  (`ai_model`, `strong_model`), and the platform decides (`ProverController::escalation`), from what happened and not from a guess:
  `hard`, the lead marked the lane as the main obstacle (`lanes[].hard`); `stuck`, a round under this plan ended without `lane_done`. A
  round stopped by a person or a usage limit, or one that failed, does not count as stuck. The stronger model takes at most 2 rounds of a
  lane under one plan and at most 5 of any 10 worker rounds of the search in a row; the next lane starts with the usual model again. The
  round records its `ai_model` and its reason (`escalation`), and its facts carry the model that wrote them. When the stronger model
  reaches its own limit or is refused, the usual one takes every round until the hold ends (`strong_model_now`). A model chosen for the
  sub-agents does every round. A saved choice of the strongest model from before 1.26.47, when it was the default, is read as the
  default once (`saved_prover_models`). An older platform ignores `strong_model`: every round then runs on the usual model.
- **Adaptive lead** (client 1.27.1, the default). It has the same two models. The lead grades each route it gives in `progress`. After two plans in a row in which it graded
  none `substantial`, the platform gives the next lead round to the stronger model, once (`escalation`: `stalled`), and that lead is told
  to read the problem afresh, question the previous plans and try an idea of a really different kind (`PROVER_STALLED`). The usual lead
  then goes on, and the count (`guidance.stalled`) starts again. The number of facts plays no part: a stalled search can still prove
  many small ones. The lead judges its own search, which is the weak point of the signal. A plan that follows no worker's round does not
  count, nor does a round that was stopped or failed, and a continuous lead counts once for its session. If the stronger model is at its
  limit, or its round failed, the usual lead writes the plan. A model chosen for the lead, Opus or Sol included, writes every plan: the client then sends no
  `strong_lead_model` (`ProverController::leadStalled`, `stalledPlans`).
- **Who plans a stalled search** (`claim`, `leadIsOthers`, `leadStalled`), when several computers work on the question. In this order:
  a computer of another AI than the last plan's; any other computer; the same one again. Whoever it is takes its own fresh look: its stronger lead
  model if it has one, and an adviser. With a continuous lead, the other computer plans as soon as it asks for a round, even if it does not
  offer a continuous lead, and once. The computer that led waits for it an hour if it runs another AI, half an hour if it runs the same one. A
  periodic plan is due after half an hour as usual, and the other computers have half an hour more to write it. A computer that is stopped, silent, out of
  usage or whose lead failed since the last plan is not waited for. A fresh look that failed on one computer is still tried on another.
- **Adviser of a stalled search** (client 1.27.4). A client that sends `adviser: true` with its claim also gets such a round when it has no
  stronger lead: the usual lead writes the plan, and the round's `escalation` is `advised`. In both cases (`stalled`, `advised`), the client first
  asks an adviser (`ask_adviser`): the AI that checks the proofs, at its strongest model, or a fresh session of the agents' own AI when it is the only one or the
  other is held. It reads the problem, the closest facts, the routes with what stopped them and the dead ends, never the lead's plans, so that it is not
  drawn to the same ideas. The lead gets its diagnosis and proposals as an opinion, and says in `elaboration` which it takes up. The advice is sent with the
  plan (`advice`), kept in `guidance` and written in the question's strategy under the adviser's model. The advisers have twenty minutes together, so that the lead keeps its own time within the 90 minutes of its round. Without advice the round goes on; a lead round stopped after it
  reuses it. An independent critic of every plan was not added: one published test, on tool use and not mathematics, found that reviewing a strong planner's plans can make them worse.
- **Context first** (client 1.27.1). Every prompt of the client begins by saying that the work is research in pure mathematics (`SAFETY`).
  Claude Code's safety check flags some mathematics and then moves the session to an earlier model; Anthropic advises stating the
  context at the start. This makes a wrong flag less likely and does not rule it out: a move is still reported and recorded as above.
- The lead reads who works for it (`workers`: `model`, `stronger_model`), so that it does not ask an AI to check its own proofs, whose
  verdict cannot count. A periodic lead has one and a half times a worker's round to answer (45 minutes) and is told so (client
  1.26.47): on 22 December 2026 round 368 was cut at 30 minutes while it wrote its plan, and the plan was lost.
- **Conversation with the main agent** answers using its configured model and effort, the latest saved plan, worker notes and
  recent rounds. Each reply is a separate AI call that can describe the work. The research agents keep running independently.
  The first question creates a private Mail conversation for the person running the search. Questions survive a failed AI call,
  and **Retry reply** uses the saved question. Open **Mail** to read the entire conversation after the run.
  The client shows the AI selector above the new search form. A new ChatGPT form uses the lower of each general cap
  and the initial run settings (40% for the session, 50% for the week). **Use general limits for this run** copies both
  caps into the current draft. It does not change settings or start a search. If every project is paused, activate one on **Home** first.

  From client 1.26.27 the conversation fills the view of a search once the main agent is ready; a draft, and a reply under way, stay with their search while another one is shown. **Run details** opens
  the run's card: its state, its new facts, the time and usage meters while it runs, and its Facts. **Talk to the main agent**
  returns to the chat, including after the search ends. From 1.26.30 the AI of the agents is the form's first question and the
  models of the main agent and the sub-agents are under **Advanced**. Suggested questions
  fill an editable draft. Enter sends it and Shift+Enter inserts a line break. The client shows the latest 24 messages.
  Formulas render locally using KaTeX and MathML. Copying a message preserves the original LaTeX and Markdown.
- A client holding a task or a running round counts as online on the platform, whatever its last call: `AiTaskController::onlineSql`.
  A search started with `oq.py prove run` has no task in the queue: its client shows as working from its running rounds, for up to 90 minutes each.
- The CLI accepts `--lead-model`, `--lead-effort`, `--model` (sub-agents, one model for every round) and `--worker-effort` with the same defaults.
- Codex asks before every call of an MCP tool, and `codex exec` can ask nobody, so the prover's server is declared with
  `default_tools_approval_mode="approve"`. Without it, on 8 December 2026, nine ChatGPT rounds ended in 30 seconds each, every call
  refused; a round whose every tool call fails is now recorded as failed, with the reason. A Codex round's summary is its last
  agent message.
- A limit of ChatGPT ends at the reset time its account gives (`limit_until`); an hour later when that cannot be read.
- Limits: the run's own running time, the session and weekly stops, working hours and the AI's own limit messages. The daily caps of
  background work (tasks, computing minutes, tokens) and the longest task do not apply to a proof search. A limit of one Claude model
  ("You've hit your Fable limit · resets Dec 15 at 3am") holds that family only (`Ledger.model_holds`, `check_model_hold`): a run on it
  waits until the date given (`danus_block`), or stops as set, and Claude's other models keep working; no call is spent on a held model.
- While the agents finish their rounds after the time limit, the run is still in progress: **Stop now** works, no second search can
  start, and updates wait (before client 1.26.50, none of these held). Restarted at once after a crash or a quit, the app waits 50
  seconds to see whether another process still runs the search, then continues it, or closes it when it was set to stop at a limit or
  its time was up. `prove run` records a round cut by a limit as stopped, like the app.
- **Stop now** records the rounds it interrupts as stopped, not failed. So does the AI's usage limit: a round it cuts is finished
  with "Stopped at a usage limit" and keeps the facts and notes it added.
- **Stop now** ends every AI of the run at once (client 1.26.44, `AiGroup`): the agents, the lead and the checks of proofs; none starts
  afterwards. Each round is then ended on the platform, also when its agent does not answer, and again after a moment without network.
  Before, the lead's AI was not reached: the client gave up after 30 seconds and the lead's round stayed open, so that the next search
  on the goal got no lead for up to 90 minutes. A client that is killed still leaves its round open for that long.
- **Repeated failures end a run** (client 1.27.10, `RunFailures`): three plans of its main agent failed in a row, or three rounds of its
  agents (two for each agent when there are more than one). Plans are counted apart, since the agents' rounds between two of them
  succeed. The other agents finish the round they are in; the run then ends as **Stopped on an error**, with the last error, and with the
  newer version of the client when there is one. A round cut by a usage limit, a sign-in or a stop is not a failure. On 30 December 2026
  five plans of two searches had failed for the same reason, and both searches went on with old plans.
- **An owner of the project stops a run on another computer** (`POST /api/prover/campaigns/{id}/stop`, `prover_stops`), and so does its own
  member: **Stop…** beside each run on its question, or `oq.py prove runs --campaign ID`, then `oq.py prove stop --campaign ID --round ID
  --reason "..."`. A run started from the app has a task, which is cancelled: its client hears it at its next heartbeat. A run from a
  terminal asks `GET .../stops` every half minute; a client before 1.27.10 hears it when it asks for its next round, which is refused. The
  message says who stopped it and why. Facts and notes are kept, the other computers go on, and the member can start the run again.
- **Several clients on one question are one search**: one plan, one lead at a time, lanes given out so that nobody works on the same one
  while another is free. A plan that failed on one computer is due at once on another, and each computer tries it once; before 30 December
  2026 all of them waited half an hour. Otherwise the computers lead in turn (`leadIsOthers`): a plan that is due waits, at most half an
  hour, for the one that led least recently to ask for its next round, unless it failed since the last plan. An instruction of a member, or
  a plan whose lanes are all finished, does not wait. A continuous lead takes turns too, one session each: until 30 December 2026 it took its
  next session the second the last one ended, and no other computer ever planned. Each lead says what it keeps and what it changes of the plan before. The claim of a round lists the `other_clients`, so that a lead plans enough lanes for all.
  A round under way when the plan changes keeps its lane when the new plan keeps the lane's title (`held`): nobody else is sent to it.
- **Independent checks between computers** (`POST .../checks`, `cross_checks`, client 1.27.10): a computer with one AI accepts its own proofs.
  After each round, a worker checks up to two facts of the search that only the AI of their author's company checked, when it has an AI of
  another company; the platform picks them, those most rests on first, and gives each to one client for 45 minutes (`prover_checks`). The
  check is a review of the fact. The search does not wait for it. A refusal would take the fact, and all that rests on it, from the search:
  it counts once a second reading, which has the first report, confirms it; both reports are kept. The second reading refuses a proof
  only for a defect of substance (`PROVER_OBJECTION`, client 1.27.14): a false claim, or a gap whose repair needs an idea. Points of writing are listed in the report, and the
  verdict is correct: on 30 December 2026, 29 of 49 such checks disputed a fact, nearly all for a missing citation, a notation or a remark. The caps of the Limits page apply.
- A verified proof, a cited result and a check are sent again when the platform answers with a server error or not at all, for almost a minute (`ProverToolbox.send`, client 1.27.15).
  The platform records a fact of a round only once: the same title and statement, sent again, give back the fact already recorded. The lead's plan is not sent again, since a second
  copy would count as another plan.
- **What another computer cannot do to a search**: one that sleeps, crashed or lost its network says nothing for ten minutes and then keeps
  neither the lead nor its lane (`gone`: known from the heartbeat of a run with a task, and from `GET .../stops`, asked every half minute,
  since 1.27.10; for older runs in a terminal the round's time limit applies). A round that failed elsewhere does not count as work on its lane.
  When a lead says that the search is over (`stop`) while other computers work, one of them writes the next plan at once, and the search
  pauses only if it agrees.
- **An update during a search** (client 1.27.10): the client looks for a new version every half hour, and since 1.27.11 as soon as a reply of the platform names one (`X-Client-Latest`, `heard_version`). A new search looks first, and a newer version is installed before its first round (`update_first`, `updated_at_start`). With automatic updates on, the agents
  finish their rounds and start no other (`RUNS_PAUSE`), the client updates itself, and the search goes on with its time, its question
  and its stop at a limit unchanged. In a terminal, the client replaces its file and runs the same command again; not when that file is in
  a git checkout, whose owner decides what it holds. `oq.py run`, the work loop of a terminal, updates itself in the same way between two tasks (`cmd_run`). If the new version does not start, the one in use comes back; if the platform does not answer when the search
  resumes, it waits up to an hour. If a round does not end within 100 minutes, the update waits six hours.
- The verifier is the other company's AI when both are signed in. When it is held (its own limit, or the session and weekly caps
  of the Limits page: `verifier_block`), the agents' own AI checks the proof in a fresh session with its verifier model, as Danus
  did, and the run says so once a round. Such a check is not independent: the platform reads that from the verifier's model and
  asks for a review by another company's AI whenever a client offers one (`Sweeps::reviewCandidates`). A member with one AI is always in this case. Before (8 December 2026), a verifier at its
  limit made every submission fail, and the agents' work stayed in notes.

- From client 1.26.17 the app offers only this prover, and on 15 December 2026 Danus was removed from the client: its isolated
  machine, its setup, its Claude adapter and `oq.py danus`. A Danus run an earlier client left in progress ends when the client
  restarts, with its task. A machine it installed stays until removed by hand: on a Mac, `LIMA_HOME=<data folder>/lima/home <data folder>/lima/bin/limactl
  delete --force oq-danus`, then the `lima` folder; on Windows, `wsl --unregister oq-danus`; with Docker or Podman, the `oq-danus`
  container; and the `danus-native` folder, where `<data folder>` is the client's configuration folder.
- A run on hold because of a limit set in the client (daily caps, working hours, the share of the subscription, the API key's
  monthly cap, the run's own stop) says where to change it, in the app and on the platform (`public/assets/js/client-limit.js`).

## Phases

1. Engine: campaigns, rounds, notes, tools, verifier, lead, command line, statistics. (This change.)
2. Interface: start and follow a campaign from the platform and from the client app; show notes beside a question;
   the comparison as a panel.
3. Decision: the native prover is the default (8 December 2026); Danus is removed from the client (15 December 2026).
