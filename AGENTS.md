# Instructions for coding agents

Open Questions is a collaborative research platform in plain PHP 8.1+ and Vue 3, with no Composer and no build step.

## Definition of done for every feature

A new or changed feature is not finished until all of the following are part of the same change:

1. **Unit tests.** Add or update tests in `tests/*.test.mjs` for the new behavior, including its permission and failure cases. Keep logic testable by putting it in dependency-free modules where possible.
2. **Documentation.** Update `README.md` (features, configuration, layout) and any affected guide in `docs/`: `AGENT_API.md` for API changes, `BACKUP.md` for stored data, `DEPLOY.md` for deployment.
3. **Help center.** Add or update the articles in `public/assets/js/help/content.js`. Register new controllers in `CONTROLLER_HELP` and new menu views in `VIEW_HELP`. Add project-aware pointers in `src/Controllers/HelpController.php` when useful.
4. **References.** Every new kind of object must be citable in rich text: add it to `src/References.php` and `public/assets/js/references.js`, with a link that opens exactly that object and the correct visibility.
5. **Interface.** Follow `docs/INTERFACE.md`, the interface rules: every action says what it changes, what it leaves, how far it reaches and whether it can be undone; every piece of data says whether it waits for an AI pass or a person. A new page or panel must use the structured components (`panel`, `kpi`, `pill`, `StackBar`, work lists, `SectionHome`) rather than plain text, and work at phone width. Members do not know the interface: name each action without ambiguity, and say what it changes and what it leaves as it is, on hover and in its confirmation, and beside it when its reach is not obvious (the project notation page, "What each choice changes", is an example). Adding information to a page re-thinks the layout of what it joins (`docs/INTERFACE.md`, section 6): one structure with labelled parts, never one more block or color. Data that an AI pass is still due on says so where it is shown, with the `ai-pending` component (`Sweeps::pendingForFact`, `pendingItems`): which pass, what it will do, and what a person should do meanwhile, so that nobody takes it for final or fixes by hand what an AI is about to do. A new sweep adds its pass to `PENDING_PASSES` in `ai-model.js`.
6. **First-use tutorial.** A new menu area needs a step in `public/assets/js/help/tour-steps.js`. Update any step whose description has become wrong.
7. **Front page.** Decide whether the feature changes what the public should know, and update `public/assets/js/views/landing.js` when it does: its text, sections, screenshots and architecture. Remove any claim that has become wrong, and do not advertise what is not available yet. A new menu area must be declared in `FRONT_PAGE_COVERAGE`.
8. **Client protocol.** Run `npm run protocol` whenever the server changes. If what the AI client relies on changed, decide whether clients already released still work with it. Record `npm run protocol -- --compatible "why"`, or, when they would break, release a new client version first and record `npm run protocol -- --breaking "what breaks"`: the platform then refuses older clients and they ask their user to update. Tests and `npm run deploy` refuse an unrecorded change.

9. **Reliability.** Check the feature for:
   - concurrent writers: every file or row that two processes, threads or clients can write, with atomic writes through a temporary file of the writer's own (`replace_file` in the client), and conditional updates or transactions on the server;
   - errors: network failures, timeouts, malformed or partial input (JSON, AI output, a truncated file), and exceptions in threads. A failure says what went wrong where it is shown, leaves no task, lease, round or lock stuck, and never loses data silently;
   - sizes: anything that grows with the project (facts, notes, contexts, logs, request and response bodies, columns, prompts, argv, memory), with a cap and a clear message when it is reached;
   - restarts: what happens when the client, the app or the server stops in the middle.
   Each risk found is fixed with a test that exercises it (several processes, a failing server, an oversized input).
10. **Latest AI models.** At every update of the client or the platform, whatever the feature, check that both have the latest models of Claude and of ChatGPT:
   - Claude: compare Anthropic's current model list with `CLAUDE_VERSIONS` in `client/oq.py`; add a new version first in its family, and the first Claude Code that knows it to `CLAUDE_CODE_SINCE`.
   - ChatGPT: the client reads the list from the installed Codex, and an older Codex hides newer models. Read the list with the newest Codex, and check that `codex_newest` picks the newest version of each family and that a new family is offered.
   - Both: run one short request on each new model through the client. Check that no default is a fixed version, and that the platform, the help center, the front page and the docs accept the new names and name no outdated version as the latest.
   - **Each new model: compare, then update the map** (asked on 27 December 2026). Search for its strength in research mathematics and its cost
     beside the models already in `MODEL_STRENGTH` (`client/oq.py`): MathArena first (ArXivMath, BrokenArXiv, latest months), then other sources.
     Compare models on the same problems, and leave out those a model refused: a refusal is not a wrong answer. Record the score, the cost per
     problem, the date and the source in the map's comment. The adaptive main agent and sub-agents then choose from it (`prover_models`): check what
     it now gives for Claude and for ChatGPT, update `tests/client-model-strength.test.mjs`, the help center and docs/PROVER.md, and say what changed.
   - Say in the summary of the update which latest models were found, and what was added.

Tests catch a missing article, tour step or front-page decision, but not a stale explanation, so reread the affected text, including the front page.

**Every bug fix comes with a regression test.** A bug found anywhere (in a test run, on the live site, in a screenshot, in an audit)
is fixed together with a test that fails without the fix and passes with it: run the test against the old code to see it fail. Its
comment says what went wrong. A bug only a person can see, such as a layout defect, goes into `scripts/visual-audit.js` when a rule can
catch it, or its logic moves into a dependency-free module that a test can reach. When a test cannot fail without the fix (another path
hides the bug), say so in the report rather than calling it a regression test.

## Checks

Run before reporting a feature as done:

```bash
npm test
```

**Visual check.** After any change to the interface, open each affected view in a browser at widths 1440, 1024, 800 and 375, including the dialogs it opens, and run `scripts/visual-audit.js` in the page (paste it in the console, or evaluate it from a test browser). It must return an empty list. It reports a page wider than the window, text squeezed letter by letter, controls off screen or spilling out of their column, dropdowns without the custom arrow or cutting their text, rows whose dropdown and buttons differ in height, menus opening outside the window, the window scrolling past the app's frame or a page scrolling on its own (its scrollbar inside the window instead of at its right edge), card footers whose controls wrap onto two lines or that do not line up across a row of cards, formulas KaTeX cannot read, dollars or `\[`, `\(` left in the text, and words set as one formula in italics. A change to how symbols or formulas are drawn is also checked against every symbol of a real project, with its types (`npm run audit:fetch`, then render each one as the page does and run the audit): a few examples are not enough. Then look at a screenshot at each width, with realistic data (long names and labels, every state a card or row can be in): the audit does not judge taste, and a test page with short texts hides what longer ones break. Use `select.sm` beside `btn sm`, and never set `background:` or a small right padding on a `select`.

**Procedures on real data.** A change to an AI procedure (its instructions, answer format or how the platform applies it) is also run with a real model on a copy of real data: `npm run audit:fetch`, then `npm run bench:procedures -- --export audit/<folder>`, and read its report. Tests with answers written by hand do not show what a model does with real facts.

**Audits.** When asked to audit a project, follow `docs/AUDIT.md`: besides the validity of the data, check its semantics (read the mathematics), the split of decisions between people and AI, the interface, missing features and obsolete ones.

## Conventions

- Database changes go in `sql/schema.mysql.sql` for new installations, and in the idempotent migrations of `Db::install()` for existing ones.
- Every AI-generated item records its model, responsible user and, when measured, its generation time.
- Nothing is lost: every update and delete through `Db` keeps the replaced values and the deleted rows in the append-only `journal`
  (`src/Journal.php`), and events nothing else stores (server errors, client holds) are added with `Journal::event`. Write through
  `Db::update` and `Db::run`, never around them; a new table of pure bookkeeping or secrets goes in `Journal::SKIP_TABLES`, and a column
  that only tracks time or leases in `Journal::QUIET`. Never update or delete the journal.
- Results returned to a user must respect visibility: conversations and their comments are limited to participants.
- Never commit `config/config.php`, `cache/`, databases, uploads, backups or tokens.
- The platform never runs an AI model. AI work goes through the queue (`AiTaskController`) and the local client `client/oq.py`, which has no dependency and never gives its key to the AI process.
- When `client/oq.py` or `client/desktop` changes for users, raise `VERSION` in `client/oq.py` and the version in `client/desktop/package.json` together: clients detect updates from GitHub Releases and the platform. Each version has its entry in `public/assets/js/client-changelog.js` (features, then bugs fixed, in sentences a member understands), shown at `#/client/versions`: a test refuses a version without one. If a client needs new server features, also raise `API_LEVEL` in `client/oq.py` and `AiTaskController`. In the other direction, a server that older clients can no longer use raises the minimum client version with `npm run protocol -- --breaking`.
- The project is licensed under AGPL-3.0-only. Keep the source-code links visible, and check that any new dependency has a compatible license.
- Danus, whose instructions the native prover adapts, is followed at one commit (`third_party/danus/manifest.json`). Run `npm run danus:upstream` to audit upstream changes before carrying them into the native prover (`PROVER_*`), then `-- --accept`. The client no longer includes Danus itself (removed 15 December 2026).
- Commit, push or deploy only when explicitly asked.
