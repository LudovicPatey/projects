// 22 December 2026. The client saved its settings whole, so a member who had changed one setting kept the old default of all the others
// for ever. And after Claude Code moved one run from Opus 5.6 to Opus 5.5 (its safety check, on mathematics), the client took "opus" to
// mean 5.5 for a day, for every task and for each new proof search.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const CLIENT = path.resolve(process.env.OQ_TEST_CLIENT || 'client/oq.py');
const PY = process.env.PYTHON || 'python3';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-defaults-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const LOAD = `import importlib.util, json, sys, time
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.claude_code_version = lambda: (2, 1, 354)
oq.codex_models = lambda wait=False: []; oq.codex_default_model = lambda: None
`;
const folder = (files = {}) => {
  const home = fs.mkdtempSync(path.join(tmp, 'c'));
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(home, f), typeof v === 'string' ? v : JSON.stringify(v));
  return home;
};
const env = (home) => ({ ...process.env, OQ_CONFIG_DIR: home, HOME: home, CODEX_HOME: home });
const python = (code, home = folder()) => {
  const r = spawnSync(PY, ['-c', LOAD + code, CLIENT], { encoding: 'utf8', env: env(home), timeout: 60000 });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
};
const cli = (home, ...args) => spawnSync(PY, [CLIENT, ...args], { encoding: 'utf8', env: env(home), timeout: 60000 });
const read = (home, f) => JSON.parse(fs.readFileSync(path.join(home, f), 'utf8'));
const OLD = {
  'prefs.json': { provider: 'claude', models: { claude: { extract: 'opus', ask: 'sonnet', review: 'fable' } }, prover_models: { claude: { lead_model: 'opus', model: '', lead_effort: 'high', worker_effort: 'max', adaptive: true } } },
  'limits.json': { max_session_percent: 50, tasks_per_day: 60, minutes_per_day: 120, hours: '', kinds: ['extract', 'ask', 'bib'], paused: true },
};

test('a run moved to Opus 5.5 says so, and does not change what Opus means for the next ones', () => {
  const r = python(`usage = {"claude-opus-5-6": {"outputTokens": 10}, "claude-opus-5-5": {"outputTokens": 900}, "claude-haiku-5-5": {"outputTokens": 5000}}
oq.remember_alias("opus", oq.model_that_ran("opus", usage))
print(json.dumps([oq.model_that_ran("opus", usage), oq.claude_newest("opus"), oq.redirected("opus", usage), oq.redirected("opus", {"claude-opus-5-6": {"outputTokens": 9}, "claude-haiku-5-5": {"outputTokens": 99}})]))`);
  assert.deepEqual(r.slice(0, 2), ['claude-opus-5-5', 'claude-opus-5-6']);
  assert.match(r[2], /moved this run from Opus 5\.6 to Opus 5\.5/);
  assert.equal(r[3], null, 'the small model Claude Code runs beside is no move');
});

test('what an earlier client had wrongly learned is ignored, and what the probe of a proof search saw is kept', () => {
  const seen = (sure) => folder({ 'prefs.json': { model_aliases: { opus: { id: 'claude-opus-5-5', at: Math.floor(Date.now() / 1000), tool: '2.1.354', ...(sure ? { sure } : {}) } } } });
  const code = 'print(json.dumps(oq.claude_newest("opus")))';
  assert.equal(python(code, seen(false)), 'claude-opus-5-6');
  assert.equal(python(code, seen(true)), 'claude-opus-5-5', 'a plan that really runs the older version');
});

test('the defaults: Opus for questions, high effort for proofs, statements and Lean, medium for the rest', () => {
  const r = python('print(json.dumps([oq.chosen_model("claude", "ask")] + [oq.work_effort("claude", k).get("effort") for k in ("lean", "proof_repair", "statement_fix", "ask", "extract", "review")] + [oq.work_effort("codex", "extract")]))');
  assert.deepEqual(r, ['opus', 'high', 'high', 'high', 'medium', 'medium', 'medium', {}]);
});

test('settings saved whole by an earlier client keep only what was changed, once', () => {
  const home = folder(OLD);
  assert.equal(cli(home, 'limits').status, 0);
  const prefs = read(home, 'prefs.json'); const limits = read(home, 'limits.json');
  assert.deepEqual(prefs.models.claude, { review: 'fable' }, 'questions were on Sonnet because it was the default');
  assert.deepEqual(prefs.prover_models.claude, { worker_effort: 'max', adaptive: true });
  assert.equal(limits.tasks_per_day, 60); assert.equal(limits.paused, true);
  assert.ok(!('max_session_percent' in limits) && !('minutes_per_day' in limits) && !('hours' in limits));
  assert.equal(cli(home, 'models', '--provider', 'claude', '--set', 'ask=sonnet').status, 0);
  cli(home, 'limits');
  assert.equal(read(home, 'prefs.json').models.claude.ask, 'sonnet', 'chosen now, Sonnet is a choice and stays');
});

test('a setting left at its default follows the default of a later client; a changed one stays', () => {
  const home = folder(OLD);
  const r = python(`oq.keep_defaults(); oq.save_models("claude", {**oq.saved_models("claude"), "bib": "opus"}); oq.save_limits({"task_minutes": 45})
oq.MODEL_AUTO["claude"].update(extract="fable", bib="fable"); oq.DEFAULT_LIMITS["max_session_percent"] = 70
print(json.dumps([oq.chosen_model("claude", k) for k in ("extract", "bib", "review")] + [oq.load_limits()[k] for k in ("max_session_percent", "tasks_per_day", "task_minutes")]))`, home);
  assert.deepEqual(r, ['fable', 'fable', 'fable', 70, 60, 45]);
});

test('an unreadable limits file is left alone, and two clients starting together lose nothing', async () => {
  const broken = folder({ 'prefs.json': OLD['prefs.json'], 'limits.json': '{"paused": tr' });
  python('oq.keep_defaults(); print(1)', broken);
  assert.equal(fs.readFileSync(path.join(broken, 'limits.json'), 'utf8'), '{"paused": tr');
  const home = folder(OLD);
  const codes = await Promise.all([1, 2, 3, 4].map(() => new Promise((ok) => spawn(PY, [CLIENT, 'limits'], { env: env(home), stdio: 'ignore' }).on('close', ok))));
  assert.deepEqual(codes, [0, 0, 0, 0]);
  assert.deepEqual(read(home, 'prefs.json').models.claude, { review: 'fable' });
  assert.equal(read(home, 'limits.json').tasks_per_day, 60);
});

test('the command line changes an effort, refuses a wrong one, and goes back to the defaults', () => {
  const home = folder(OLD);
  assert.match(cli(home, 'models', '--provider', 'claude', '--effort', 'extract=max').stdout, /\(extract\): .*max effort \(changed from the default\)/);
  assert.equal(cli(home, 'models', '--provider', 'claude', '--effort', 'extract=enormous').status, 2);
  assert.doesNotMatch(cli(home, 'models', '--provider', 'claude', '--defaults').stdout, /changed from the default/);
  assert.equal(cli(home, 'limits', '--defaults').status, 0);
  const limits = read(home, 'limits.json');
  assert.ok(!('tasks_per_day' in limits)); assert.equal(limits.paused, true, 'a pause is not a limit to reset');
});

test('the page counts what differs, names the default, and reset fills in the defaults without saving', () => {
  const page = fs.readFileSync(CLIENT, 'utf8');
  for (const a of ['defaults-work', 'defaults-limits', 'defaults-proof']) assert.ok(page.split(a).length > 2, `${a}: a button and its action`);
  assert.match(page, /Changed · default: /);
});
