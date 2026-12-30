# Auditing a project

An audit looks at a real project, usually the live one, to find what the platform does wrong or could do better. Counting what is
stale is not enough: an audit that only measures the data misses a page that tells people something false. This guide says what an
audit covers and how to run it.

## Getting the project

An owner creates a read-only **audit key** in Admin, Audit access. It expires and can be revoked.

```bash
OQ_AUDIT_URL=https://projects.example.org OQ_AUDIT_KEY=oqa_… npm run audit:fetch
```

The key comes from the environment: never write it to a file of the repository, a commit, a log or a report, and never print it.
Everything lands in `audit/` (git-ignored):

| File | What it holds |
|---|---|
| `project.json` | The project and its summary counts |
| `graph.json`, `facts.json`, `facts/*.md` | Every fact in full, with its dependencies, sources, reviews, other proofs, Lean proofs and rewrites. A fact's page shows first the proof it rests on, as its page in the app does: an accepted repair before a disputed first proof |
| `notation.json` | The notation, who settled each entry, and the symbols facts define |
| `tasks.json`, `failures.md` | The AI queue: every task with its error and likely cause, the failures grouped by error, the clients and their versions |
| `questions.json` | Questions, answers with their rationales, strategies |
| `decisions.json` | What the AI proposed and what became of it: consolidation proposals (applied on its own, decided by people, undone) and reference suggestions |
| `sources.json` | Files and their versions, the bibliography and which references have a PDF |
| `prover.json` | Proof-search campaigns: route board, rounds, checkpoints |
| `traces.json` | What AI clients in debug recording sent (each process with its input and output, each call to the platform, their log), and the same split by task in `traces/` |
| `journal.json` | Everything that changed: the values each update replaced, each deleted row, server errors, and the holds and errors the clients reported. `failures.md` sums up the bugs the AI reported, the server errors and the clients' reports |

The routes are listed in `docs/AGENT_API.md`, "Audit API". Tasks from private conversations are counted, never shown. Clients from
1.23.1 report when they go on hold (a usage limit, working hours) and the errors they meet; older ones do not. The interface itself
is not in the export: open the project in a browser.

## What an audit covers

Go through the seven parts below. For each finding, give the evidence (fact labels, counts, a quotation, a screenshot), say why it
matters, and propose a fix. Separate what is wrong from what could be better.

### 1. Validity of the data

The data is consistent and up to date.

- Start with `GET /api/audit/health`. `errors_not_recorded` holds the last errors the journal could not take, the database being out of reach: read them with the journal's. Every item in `stuck` is a bug: something the platform says an AI will do and that no pass will
  ever take. Find the cause in the code, fix it with a regression test, and say so in the report. `waiting` lists what waits by design
  for people or for a client: check that the reasons it gives are true.
- Counts that should be small: facts not in the current notation, cited results never checked, rewrites never checked, proposals
  waiting for people, isolated facts (no dependency, used by nothing), facts without topics, unresolved outside references.
- Broken links: dependencies on deleted or merged facts, sources pointing at missing files, notation entries naming missing facts.
- The AI queue (`tasks.json`): tasks waiting for a long time, sweeps that never finish, clients that stopped reporting or still run an
  old version (`clients`, `latest_client_version`).
- **Every failure, by cause** (`failures.md`). A failed task is either a bug of the system, which must be fixed, or something the
  system should have handled. For each group of identical errors (one bug failing thirty tasks is one finding), read the error and the
  tasks it hit, confirm or correct the likely cause, and act:

  | Cause | Example | What follows |
  |---|---|---|
  | platform | an HTTP 500, an answer the server refused although it was valid | a bug of the server: find it in the code, fix it, test it |
  | client | a Python traceback, a crash, a wrong command | a bug of the client: fix it and release a client; check which versions are affected |
  | provider | usage limit, 429 or 529, a safety refusal | the client must wait and retry, not fail for good; a refusal may come from our own wording (an instruction that reads as unsafe) |
  | timeout | "did not finish within 1800 seconds" | a time limit too short, a task too large for one session, or a model that loops |
  | content | a file that cannot be read, a source that does not exist | not a bug: the page must tell people what to do |
  | unknown | anything else | read it: the cause is a hint, never a verdict |

  A task that failed for good and that a person still needs must be asked again once the cause is fixed: say which. Tasks that
  succeeded after several attempts (`attempts` above 1) count too: they hide an error that wastes time. A task keeps only its last
  error; the journal (`journal.json`, item type `ai_tasks`) has the earlier ones.
- **Debug records** (`traces.json`, and `traces/task-N.json` for one task): when a member turned on debug recording on a computer,
  read what it actually did, rather than guess from the error. For a failure or a timeout, the `process` entries give the command,
  the prompt, the whole output, the exit code and whether the time limit stopped the process tree; `http` entries, what the platform
  answered; `state`, its holds; `start`, the system and versions. A long gap between entries, or a process that ran past its time
  limit, is a finding. When a client misbehaves and recorded nothing, ask its member to turn recording on and run again.
- **Likely bugs the AI reported** (`failures.md`, from the journal's `ai.problem` entries): a task whose AI says the platform or its
  folder failed to give what it should have (a file task.json names but the folder lacks, an id that matches nothing). Confirm each in
  the code: a real one is fixed with a regression test, a mistaken one may show an instruction to make clearer.
- **Server errors** (`failures.md`, from the journal): each is a bug of the platform, with its route and the line that failed.
- **What was deleted or overwritten** (`journal.json`): a deletion or an overwrite nobody meant, a person undoing the AI's work by
  hand, or the AI overwriting a person's text, are findings.
- Provenance: every AI-generated item has its model, its responsible user and, when measured, its generation time.

### 2. Semantics

What the platform shows and stores is **mathematically true**. Read a sample in full, not only the counts. Judge it as a
mathematician would.

- **Statements and proofs:** read at least 10 facts across kinds and sources. Is the statement precise, and are its hypotheses
  complete? Does the proof prove it? Are the labels right (conclusion, example, counterexample, obstacle)?
- **Duplicates and merges:** do merged facts really state the same result? Are there equivalent statements left unmerged, or
  merges of results that differ in a hypothesis?
- **Dependencies:** does each proof use what it depends on, and depend on what it uses?
- **Notation:** do the meanings listed for a symbol really differ, or are they wordings of one notion? (Example: equivalent
  formulations of the infinite pigeonhole principle were once shown as different meanings.) Is each adopted definition right?
  Do rewrites in the project notation say exactly what the original says?
- **Cited results and source checks:** does the cited work state the result as written? Is the AI's verdict right?
- **Generated text:** "worth reading" reasons, consolidation reasons, second-reading reasons, summaries, answer rationales
  (`questions.json`), the prover's route boards and checkpoints (`prover.json`): is each claim true?
- **Questions and answers:** does each question say one thing (its title and statement must ask the same), and does each proposed or
  ratified answer answer it as asked, in its base system?
- **Wording of the interface about the data:** does each label, count and badge mean what it says? A count of "meanings" must count
  meanings, a "checked" badge must mean someone or something checked it.

### 3. The process: what people decide, and what the AI decides

People should decide only what needs their judgment. Every decision an AI could take reliably, and that can be undone, should be
taken by an AI, with its reason recorded and a way for people to overrule it.

- List every action that still waits for a person: accept or reject buttons, check buttons, settings, "only a person can do this"
  (`humanOnly`, `requireHuman` in `src/Controllers`). For each one, ask whether an AI could take it, whether it can be undone, and
  what an error would cost.
- Look at what is actually waiting: how many proposals, rewrites, references, citations and answers wait for people, and for how long
  (`decisions.json`, `questions.json`). A queue that nobody empties is a decision that should move to the AI.
- In the other direction, look at what the AI decided on its own (`automatic` in `decisions.json`): sample the automatic changes and
  check that they were right. The ones people undid (`undone`) are the evidence of what the AI gets wrong.
  A kind of decision the AI often gets wrong should go back to people, or need a second reading.
- Check that each AI decision says that an AI took it, with its model and reason, and that it can be undone or overruled.
- Keep for people what is theirs: endorsing results, accepting a cited result, what interests them (stars), the project's
  direction, settings and deletions.

### 4. The interface

Check every rule of `docs/INTERFACE.md`.

The interface lets people understand the state of the project and act on it.

- Run the visual check of `AGENTS.md` (`scripts/visual-audit.js` at 1440, 1024, 800 and 375) on the main views, then look at
  screenshots.
- On each main page, ask what a member wants to know or do there, and whether the page answers it at first glance: the important
  figure first, the action within reach, no wall of text.
- Figures that are links open what they count. Long lists are grouped, paged or summarized. Text in mathematics is typeset and
  never cut inside a formula.
- Wording: short, exact, no jargon from the code. The help center and the first-use tour describe what the page shows today.
- Actions: members do not know the interface. For each button, could a newcomer tell, before clicking, what it changes and what
- Data still waiting for an AI pass: does every fact, entry or proposal that a sweep will still change say so, with which pass and what to do meanwhile? A member who cannot tell may fix by hand what an AI is about to redo, or take a draft for final.
  it leaves as it is, and what a choice applies to? A button whose name could mean several things, or whose effect reaches
  further than it looks (a whole project, other facts, people), says so beside it or on hover, and in its confirmation.
- Phones: the overview, a fact and a discussion must be usable at 375 pixels.

### 5. Features that are missing

From what the data and the process show, which feature would help the team most?

- Recurring manual work that the platform could do, and errors that a check could have caught.
- Questions a member cannot answer from the interface (for example "what changed since my last visit?" or "what is blocking this
  question?").
- Steps where the AI work stalls: a kind of task that keeps failing, a sweep that cannot finish, a model choice that wastes time.
- Rank the proposals by benefit and cost. Do not propose what the platform already does: check the code and the help first.

### 6. Features that are obsolete

What should go, or be merged into something else?

- Features nobody uses on the project (zero rows, buttons never clicked, settings never changed), and pages that duplicate others.
- Steps that became automatic but whose manual path, text or button remains: help articles, tour steps, front-page claims,
  per-item tasks replaced by sweeps.
- Old data formats kept for compatibility that no client sends any more: check the client versions in use before removing them.
- Text that has become wrong anywhere: help, tour, front page (`public/assets/js/views/landing.js`), docs.

### 7. Reliability

What breaks under load, failure or growth? (Item 9 of the definition of done in `AGENTS.md`.)

- Concurrent writers: files the client, the app and the command line share; rows two clients can claim or update at once.
- Errors: what failed in the journal, the run's activity and the client's logs; tasks, leases or rounds left running; failures
  shown nowhere, or lost data.
- Sizes: what has grown with the project (task contexts, state files, prompts, request bodies, logs) and how close it is to a limit.
- Restarts: a run, task or round interrupted mid-way, and whether it resumed or was closed cleanly.

## Reporting

Write the report for the project's owners, not for the code: what was checked, what was found, ordered by importance, with
evidence and a proposed fix for each. Say what was not checked. Never include the audit key, member e-mail addresses or private
conversations. Fixes go through the usual definition of done of `AGENTS.md`.
