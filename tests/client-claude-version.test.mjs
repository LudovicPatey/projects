// Opus 5.6 and Sonnet 5.6 came out on 22 December 2026 with Claude Code 2.1.354. An older Claude Code goes on running 5.5 for "opus":
// the client would have named 5.6 while 5.5 ran, and after an update of Claude Code the version remembered for "opus" would have held
// a proof search on 5.5 for its whole run. The client now asks Claude Code its version, says what runs, and offers the update.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const CLIENT = path.resolve(process.env.OQ_TEST_CLIENT || 'client/oq.py');
const PYTHON = process.env.PYTHON || 'python3';
const source = fs.readFileSync(CLIENT, 'utf8');
let tmp; let bin; let child;
const LOAD = 'import importlib.util, json, sys, os, time\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
const env = () => ({ ...process.env, PATH: `${bin}:${path.dirname(spawnSync('which', [PYTHON], { encoding: 'utf8' }).stdout.trim())}:/usr/bin:/bin`, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c') });
const python = (code) => {
  const r = spawnSync(PYTHON, ['-c', LOAD + code, CLIENT], { encoding: 'utf8', env: env(), timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};
const prefs = (x) => fs.writeFileSync(path.join(tmp, 'c', 'prefs.json'), JSON.stringify(x));
const claude = (version, update = 'exit 0') => { fs.writeFileSync(path.join(tmp, 'version'), version); fs.writeFileSync(path.join(bin, 'claude'),
  `#!/bin/sh\necho "$@" >> "$HOME/calls"\ncase "$1" in\n --version) echo "$(cat "$HOME/version") (Claude Code)";;\n update) ${update};;\nesac\n`, { mode: 0o755 }); };
const calls = (what) => (fs.existsSync(path.join(tmp, 'calls')) ? fs.readFileSync(path.join(tmp, 'calls'), 'utf8').split('\n').filter((x) => x === what).length : 0);
const labels = (list) => Object.fromEntries(list.map((x) => [x.id, x.label]));
const MODELS = 'oq.codex_models = lambda wait=False: []\n';

before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-claude-version-')); bin = path.join(tmp, 'bin'); fs.mkdirSync(bin); fs.mkdirSync(path.join(tmp, 'c')); });
after(() => { child?.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('the menus name the version the installed Claude Code runs, 5.6 from 2.1.354 on', () => {
  prefs({}); claude('2.1.330');
  let r = python(`${MODELS}print(json.dumps([oq.claude_choices(), oq.claude_outdated()]))`);
  assert.equal(labels(r[0]).opus, 'Opus, newest (now 5.5)', 'an older Claude Code still runs 5.5');
  assert.equal(labels(r[0]).fable, 'Fable, newest (now 5.2)');
  assert.deepEqual(r[1], { version: '2.1.330', needs: '2.1.354', new: ['Opus 5.6', 'Sonnet 5.6'], now: ['Opus 5.5', 'Sonnet 5.5'] });
  claude('2.1.354');
  r = python(`${MODELS}print(json.dumps([oq.claude_choices(), oq.claude_outdated()]))`);
  assert.equal(labels(r[0]).opus, 'Opus, newest (now 5.6)'); assert.equal(labels(r[0]).sonnet, 'Sonnet, newest (now 5.6)');
  assert.equal(r[1], null, 'nothing to update');
  claude('2.2.0'); assert.equal(python('print(json.dumps(oq.claude_outdated()))'), null, 'versions compare as numbers');
});

test('an absent or unreadable Claude Code is not called outdated', () => {
  claude('unknown build'); assert.equal(python('print(json.dumps(oq.claude_outdated()))'), null);
  fs.rmSync(path.join(bin, 'claude'));
  assert.deepEqual(python('oq.shutil.which = lambda *a, **k: None\nprint(json.dumps([oq.claude_outdated(), oq.claude_newest("opus")]))'), [null, 'claude-opus-5-6']);
});

test('what an alias ran is forgotten when Claude Code changes version, so that no search stays on the model before', () => {
  prefs({}); claude('2.1.330');
  assert.equal(python('oq.remember_alias("opus", "claude-opus-5-5"); print(json.dumps(oq.known_model("claude", "opus")))'), 'claude-opus-5-5');
  claude('2.1.355');
  const r = python('print(json.dumps([oq.known_model("claude", "opus"), oq.claude_newest("opus")]))');
  assert.deepEqual(r, ['opus', 'claude-opus-5-6'], 'the alias is asked again, and named 5.6');
  // A memory written by an earlier client names no Claude Code: not trusted for a run either.
  prefs({ model_aliases: { opus: { id: 'claude-opus-5-5', at: Date.now() / 1000 } } });
  assert.equal(python('print(json.dumps(oq.known_model("claude", "opus")))'), 'opus');
  // A plan where an administrator has not allowed 5.6 keeps the alias on 5.5: what the probe of a proof search ran is what the page names.
  assert.equal(python('oq.remember_alias("opus", "claude-opus-5-5", sure=True); print(json.dumps(oq.claude_newest("opus")))'), 'claude-opus-5-5');
});

test('Claude Code is asked its version once, not at each look at the page', () => {
  claude('2.1.330'); fs.rmSync(path.join(tmp, 'calls'), { force: true });
  python('[oq.claude_choices() for _ in range(5)]; print("1")');
  assert.equal(calls('--version'), 1);
});

test('the update runs Claude Code’s own updater, and says when it did not bring the new models', () => {
  prefs({}); claude('2.1.330', 'echo 2.1.355 > "$HOME/version"');
  assert.equal(python('oq.claude_outdated(); oq.update_claude_code(); print(json.dumps(oq.claude_outdated()))'), null);
  claude('2.1.330');
  const run = 'try:\n    oq.update_claude_code(); print(json.dumps("done"))\nexcept oq.Stop as e:\n    print(json.dumps(str(e)))';
  assert.match(python(run), /still at version 2\.1\.330; Opus 5\.6 and Sonnet 5\.6 need 2\.1\.354.*Work goes on with Opus 5\.5 and Sonnet 5\.5\./);
  claude('2.1.330', 'echo "no write permission" >&2; exit 1');
  assert.match(python(run), /Updating Claude Code failed: .*no write permission/);
});

test('Accounts and Work say what runs and what the update brings; the button updates, and failures show beside it', async () => {
  const grab = (name) => source.split('\n').find((l) => l.startsWith(`const ${name}=`));
  const card = (S) => new Function('S', 'e', `${grab('claudeUpdate')}\nreturn claudeUpdate();`)(S, (x) => String(x));
  const outdated = { version: '2.1.330', needs: '2.1.354', new: ['Opus 5.6', 'Sonnet 5.6'], now: ['Opus 5.5', 'Sonnet 5.5'] };
  assert.equal(card({ tools: { claude: { outdated: null } }, jobs: {} }), '');
  const html = card({ tools: { claude: { outdated } }, jobs: {} });
  assert.match(html, /Opus 5\.6 and Sonnet 5\.6 need an update/); assert.match(html, /data-tool=update data-n=claude/); assert.match(html, /are kept/);
  assert.match(card({ tools: { claude: { outdated } }, jobs: { 'update-claude': { error: 'no write permission' } } }), /role=alert>no write permission/);
  assert.match(card({ tools: { claude: { outdated } }, jobs: { 'update-claude': { running: true } } }), /disabled[^>]*>Updating…/);
  const app = card({ tools: { claude: { outdated, via_app: true } }, jobs: {} });
  assert.match(app, /update that app/); assert.doesNotMatch(app, /<button/, 'the copy in Claude for Mac updates with that app');

  // The page's own request, on a client that runs.
  prefs({}); claude('2.1.330', 'echo 2.1.355 > "$HOME/version"');
  child = spawn(PYTHON, [CLIENT, 'app', '--no-open', '--port', '0'], { env: { ...env(), PYTHONUNBUFFERED: '1' }, stdio: ['ignore', 'pipe', 'ignore'] });
  const url = await new Promise((ok, no) => { let s = ''; child.stdout.on('data', (d) => { s += d; const m = s.match(/OQ_APP_URL=(\S+)/); if (m) ok(new URL(m[1])); }); child.on('exit', () => no(new Error('the client stopped'))); });
  const token = url.searchParams.get('t');
  const ask = async (p, body) => { const r = await fetch(url.origin + p, { method: body ? 'POST' : 'GET', headers: { 'X-OQ-Token': token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return r.json(); };
  const until = async (ok) => { for (let i = 0; i < 100; i++) { const s = await ask('/api/state'); if (ok(s)) return s; await new Promise((r) => setTimeout(r, 200)); } throw new Error('timeout'); };
  const first = await until((s) => s.tools?.claude?.outdated);
  assert.deepEqual(first.tools.claude.outdated.new, ['Opus 5.6', 'Sonnet 5.6']);
  await ask('/api/tool/update', { tool: 'claude' });
  const done = await until((s) => s.jobs['update-claude'] && !s.jobs['update-claude'].running && !s.checking_tools && s.tools.claude.outdated === null);
  assert.equal(done.jobs['update-claude'].error, null);
  assert.match((await ask('/api/tool/update', { tool: 'codex' })).error, /Install Claude Code first/);
});
