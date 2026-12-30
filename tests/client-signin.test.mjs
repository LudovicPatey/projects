// Regression (live, 22 December 2026): Claude's login expired during a proof search on question 14. Every round failed with "this login
// reached its time limit and cannot be renewed", the search ended after three of them, and nothing on the page said to sign in. An
// expired login now holds its AI until its user signs in, whatever the run does at a usage limit, and the work goes on by itself.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { FAKE_AI_READS, startApp } from './harness.mjs';
import { clientStatus } from '../public/assets/js/ai-model.js';
import { limitPlace, limitPointer } from '../public/assets/js/client-limit.js';
import { runProgress } from '../public/assets/js/run-progress.js';

const CLIENT = path.resolve(process.env.OQ_TEST_CLIENT || 'client/oq.py');
let app; let ann; let key; let pid; let qid; let tmp; let bin;
const LOAD = 'import importlib.util, json, sys, os, time, pathlib\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
const env = () => ({ ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c'), OQ_DANUS_MINUTE: '1', OQ_DANUS_POLL: '0.3', OQ_PROVER_STAGGER: '0.2', OQ_SIGNIN_EVERY: '0.2' });
const python = (code) => {
  const r = spawnSync(process.env.PYTHON || 'python3', ['-c', `${LOAD}${code}`, CLIENT], { encoding: 'utf8', env: env(), timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};
const flag = (name, on) => (on ? fs.writeFileSync(path.join(tmp, name), '') : fs.rmSync(path.join(tmp, name), { force: true }));

const FAKE_CLAUDE = `#!/usr/bin/env python3
${FAKE_AI_READS}
import json, os, subprocess, sys, time
a = sys.argv[1:]
prompt = sys.stdin.read() if "-p" in a else ""
home = os.environ["HOME"]
out_now = os.path.exists(home + "/signedout")
if a[:2] == ["auth", "status"]:
    sys.exit(1 if out_now else 0)
if out_now or os.path.exists(home + "/refused"):
    open(home + "/denied", "a").write("x")
    print(json.dumps({"is_error": True, "result": "Error: this login reached its time limit and cannot be renewed. Run claude auth login to sign in again, or use claude setup-token", "type": "result", "padding": "p" * 600})); sys.exit(1)
def out(structured=None, result=""):
    print(json.dumps({"is_error": False, "result": result, "structured_output": structured, "modelUsage": {"claude-opus-5-5": {"inputTokens": 5, "outputTokens": 5}}}))
def hang(name):
    if os.path.exists(os.environ["HOME"] + "/" + name):
        open(os.environ["HOME"] + "/" + name + ".tmp", "w").write(str(os.getpid()))
        os.replace(os.environ["HOME"] + "/" + name + ".tmp", os.environ["HOME"] + "/" + name + ".pid")
        time.sleep(120)
if "--mcp-config" in a and "--json-schema" not in a:
    with open(os.environ["HOME"] + "/worker_lanes", "a") as f:
        f.write(("lane" if "Build one." in prompt + (open("PROBLEM.md").read() if os.path.exists("PROBLEM.md") else "") else "none") + "\\n")
    if os.path.exists(os.environ["HOME"] + "/slow"):
        open(os.environ["HOME"] + "/worker.pid", "w").write(str(os.getpid()))
        time.sleep(120)
    srv = json.loads(a[a.index("--mcp-config") + 1])["mcpServers"]["prover"]
    p = subprocess.Popen([srv["command"]] + srv["args"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    n = [0]
    def rpc(method, params=None):
        n[0] += 1
        p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": n[0], "method": method, "params": params or {}}) + "\\n"); p.stdin.flush()
        return json.loads(p.stdout.readline())
    rpc("initialize", {"protocolVersion": "2025-06-18"})
    call = lambda name, args: json.loads(rpc("tools/call", {"name": name, "arguments": args})["result"]["content"][0]["text"])
    base = [f for f in call("fact_search", {"query": "checked lemma"})["results"] if f["usable"]][0]
    with open(os.environ["HOME"] + "/rounds", "a+") as f:
        f.seek(0); k = len(f.read()); f.write("x")
    call("fact_submit", {"title": f"Good {k}", "statement": f"Every S{k} is good.", "proof": f"By the checked lemma, applied to each S{k} in turn, every S{k} is good.", "depends_on": [base["id"]]})
    p.stdin.close(); p.wait()
    out(result="Found a lemma.")
elif "lanes" in prompt:
    hang("hanglead")
    if os.path.exists(os.environ["HOME"] + "/slowlead"):
        time.sleep(3)
    out({"summary": "Start.", "elaboration": "Nothing yet.", "guidance": "Try ultrafilters.", "lanes": [{"title": "Ultrafilters", "task": "Build one."}], "routes": [], "stop": False})
elif "claim.json" in prompt:
    hang("hangcheck")
    out({"verdict": "correct", "report": "Checked.", "repair_hints": ""})
else:
    out({"ok": "ok"})
`;

before(async () => {
  app = await startApp(); ann = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Prove from the app', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Triples?' })).data.id;
  const made = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-5.6-sol', facts: [
    { ref: 'checked', title: 'checked', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: 'The checked lemma holds.', proof_text: 'Proof.' }] })).data.created;
  await app.call(ann, 'POST', `/api/facts/${made[0].id}/reviews`, { verdict: 'correct' });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-prover-app-')); bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
  fs.symlinkSync(spawnSync('which', ['python3'], { encoding: 'utf8' }).stdout.trim(), path.join(bin, 'python3'));
  fs.mkdirSync(path.join(tmp, 'c')); fs.writeFileSync(path.join(tmp, 'c/config.json'), JSON.stringify({ url: app.base, key: key.token }));
  fs.writeFileSync(path.join(tmp, 'c/danus.json'), JSON.stringify({ engine: 'claude' }));
});
after(() => { app?.stop(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });


const EXPIRED = "Claude's login on this computer has expired: sign in again on the Accounts page.";
const REFUSED = 'Claude refused the login of this computer: sign in again on the Accounts page.';
const state = () => { try { return JSON.parse(fs.readFileSync(path.join(tmp, 'c/danus_run.json'), 'utf8')); } catch { return {}; } };
const until = async (what, ok) => { const end = Date.now() + 45000; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 60)); assert.ok(ok(), `${what}: ${JSON.stringify({ status: state().status, reason: state().wait_reason || state().stop_reason })}`); };
const run = (extra) => {
  const raw = { project_id: pid, question_id: qid, minutes: 6, workers: 1, on_limit: 'stop', model: 'claude-opus-5-5', finish_round: true, accept: true, ...extra };
  const p = spawn(process.env.PYTHON || 'python3', ['-c', `${LOAD}oq.DanusRun().start(json.loads(${JSON.stringify(JSON.stringify(raw))}), background=False)`, CLIENT], { env: env() });
  let err = ''; p.stderr.on('data', (d) => { err += d; });
  return new Promise((r) => p.on('exit', () => r(err)));
};

test('a proof search whose login expires waits for its user, then goes on by itself, even set to stop at a limit', async () => {
  const ended = run({ minutes: 14 });
  await until('it proves', () => (state().facts || []).length >= 1);
  flag('signedout', true);
  await until('it waits', () => state().status === 'waiting');
  const s = state();
  assert.equal(s.wait_reason, EXPIRED); assert.equal(s.retry_at, null, 'no time is promised: it depends on the user');
  const cut = (await app.call(key, 'GET', `/api/prover/campaigns/${s.campaign_id}`)).data.recent_rounds;
  assert.ok(cut.some((x) => /^Stopped by an expired login/.test(x.summary_text || '')), `the round says why it stopped: ${JSON.stringify(cut.slice(0, 3))}`);
  const denied = fs.statSync(path.join(tmp, 'denied')).size;
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(state().status, 'waiting'); assert.equal(fs.statSync(path.join(tmp, 'denied')).size, denied, 'no call is made while signed out');
  const facts = state().facts.length;
  flag('signedout', false);
  await until('it goes on', () => (state().facts || []).length > facts);
  const err = await ended;
  const end = state();
  assert.equal(end.status, 'stopped', err); assert.match(end.stop_reason, /time limit/);
  const c = (await app.call(key, 'GET', `/api/prover/campaigns/${end.campaign_id}`)).data;
  assert.ok(!c.recent_rounds.some((x) => x.status === 'failed'), JSON.stringify(c.recent_rounds));
});

test('a login that expires at the run\'s first call waits too, and Stop now still ends the run', async () => {
  // A model alias is resolved by a first call, before any round.
  fs.rmSync(path.join(tmp, 'c/danus_run.json'), { force: true });
  python('d = oq.data_dir()\nfor f in d.glob("*alias*"): f.unlink()\nprint("1")');
  flag('refused', true);
  const ended = run({ model: 'opus', minutes: 60 });
  try {
    await until('it waits', () => state().status === 'waiting');
    assert.equal(state().wait_reason, REFUSED);
  } finally { python('print(json.dumps(oq.DanusRun().request_stop()))'); flag('refused', false); }
  await ended;
  assert.ok(!['waiting', 'starting', 'running', 'stopping'].includes(state().status), state().status);
  python('oq.Ledger().clear("claude"); print("1")');
});

test('the hold lasts while the AI is signed out, ends at the sign-in, and never outlives a client that stops looking', () => {
  const r = python(`
now = time.time
signed = [False]; oq.tool_signed_in = lambda t: signed[0]; oq.billing_problem = lambda *a: None
def raised(text, tool="claude"):
    try: oq.check_signin_text(text, tool)
    except oq.LimitReached as e: oq.hold_limit(e, tool); return str(e)
out = {"text": raised("this login reached its time limit and cannot be renewed")}
hold = lambda t="claude": oq.Ledger().read()["holds"].get(t)
out["short"] = hold()["until"] - now() < 150
d = oq.Ledger().read(); d["holds"]["claude"]["until"] = now() + 5; oq.Ledger().write(d)
oq.renew_signin_holds(0); out["renewed"] = hold()["until"] - now() > 100
out["guard"] = oq.guard("claude")[0]
out["codex_free"] = oq.guard("codex")[0]
signed[0] = True; oq.renew_signin_holds(0); out["ended"] = hold() is None
out["refused"] = raised("Please run /login")
oq.renew_signin_holds(0); out["kept"] = hold()["until"] - now() > 300  # the tool says it is signed in: no call every 20 s
oq.Ledger().signing_in("claude"); out["sooner"] = hold()["until"] - now() < 130
oq.Ledger().clear("claude")
signed[0] = False
out["codex"] = raised("Not logged in", "codex"); oq.Ledger().clear("codex")
oq.Ledger().block("Claude reports that its limit is reached.", now() + 9000, "claude")
signed[0] = True; oq.renew_signin_holds(0); out["limit_kept"] = hold() is not None  # a usage limit does not end with a sign-in
oq.Ledger().signing_in("claude"); out["limit_same"] = hold()["until"] - now() > 8000
oq.Ledger().clear("claude")
out["others"] = [raised(t) for t in ("You've hit your 5-hour limit · resets 11pm", "The proof renewed the argument.", "", None)]
print(json.dumps(out))`);
  assert.deepEqual(r, { text: EXPIRED, short: true, renewed: true, guard: false, codex_free: true, ended: true, refused: REFUSED, kept: true, sooner: true,
    codex: "ChatGPT's login on this computer has expired: sign in again on the Accounts page.", limit_kept: true, limit_same: true, others: [null, null, null, null] });
});

test('a background task is given back, not failed, when the login expired', () => {
  flag('signedout', true);
  const r = python(`
import tempfile
try: oq.run_ai_once("claude", "x", oq.strict({"ok": {"type": "string"}}), pathlib.Path(tempfile.mkdtemp()), "claude-opus-5-5", False, 30)
except oq.LimitReached as e: print(json.dumps([type(e).__name__, str(e), e.tool]))`);
  flag('signedout', false);
  assert.deepEqual(r, ['LimitReached', EXPIRED, 'claude']);
});

test('the page puts the sign-in where the wait is said, and the platform says whose move it is', () => {
  const ui = python('print(json.dumps(oq.UI_HTML))');
  const get = (name) => ui.match(new RegExp(`^const ${name}=.*$`, 'm'))[0];
  const S = { jobs: {} };
  const page = new Function('S', 'e', `${get('toolName')}\n${get('fmtMin')}\n${get('limitPlace')}\n${get('signinTool')}\n${get('signinBtn')}\n${get('signedOut')}\n${get('signinHint')}\n${get('limitLink')}\n${get('waitText')}\nreturn {limitLink,waitText,signinTool,signinHint,SIGNING};`)(S, String);
  for (const reason of [EXPIRED, REFUSED]) {
    assert.equal(limitPlace(reason), 'signin'); assert.match(page.limitLink(reason), /data-tool=login data-n=claude[^>]*>Sign in to Claude</);
    assert.match(page.waitText({ wait_reason: reason }), /signed out.*goes on by itself/); assert.doesNotMatch(page.waitText({ wait_reason: reason }), /usage limit|resets/);
  }
  assert.match(page.limitLink(EXPIRED.replace('Claude', 'ChatGPT')), /data-n=codex/);
  assert.equal(page.signinTool('Claude reports that its limit is reached.'), null);
  assert.equal(page.signinHint('claude'), ''); 
  S.tools = { claude: { signed_in: false } }; page.SIGNING.claude = { at: Date.now(), out: true };
  assert.match(page.signinHint('claude'), /terminal window.*notices/);
  S.tools.claude.signed_in = true; assert.equal(page.signinHint('claude'), '', 'the hint goes once the sign-in is seen');
  page.SIGNING.claude = { at: Date.now(), out: false }; assert.doesNotMatch(page.signinHint('claude'), /notices/);
  assert.match(get('account'), /Sign in again/, 'a login can be renewed before it expires');
  assert.match(limitPointer(EXPIRED), /owner signs in again/);
  assert.match(runProgress({ state: 'waiting', reason: EXPIRED, retry_at: null }).reason, /expired\. Its owner signs in/);
  assert.equal(clientStatus({ hold: { reason: EXPIRED, until: null } }).label, 'Signed out');
  assert.equal(clientStatus({ hold: { reason: `${EXPIRED} Meanwhile ChatGPT keeps doing the independent reviews and checks.`, until: null } }).label, 'Partly on hold');
});

// Regression (live, 22 December 2026): the claude.ai login had expired, and Claude Code went on with the Claude Console profile saved in
// ~/.config/anthropic. A proof search set to "My subscription only" spent paid credit until none was left, and the status said "signed in".
test('subscription-only work never goes on with a paid Console profile of the computer', () => {
  const home = fs.mkdtempSync(path.join(tmp, 'console-')); const b = path.join(home, 'bin');
  fs.mkdirSync(b); fs.mkdirSync(path.join(home, '.config/anthropic/configs'), { recursive: true }); fs.writeFileSync(path.join(home, '.config/anthropic/configs/default.json'), '{}');
  // Claude Code with an expired claude.ai login: it uses a Console profile when it finds one.
  fs.writeFileSync(path.join(b, 'claude'), `#!/usr/bin/env python3
import json, os, sys
conf = os.environ.get("ANTHROPIC_CONFIG_DIR") or os.path.join(os.environ["HOME"], ".config/anthropic")
paid = os.path.exists(os.path.join(conf, "configs", "default.json")) or bool(os.environ.get("ANTHROPIC_PROFILE")) or bool(os.environ.get("ANTHROPIC_API_KEY"))
if sys.argv[1:3] == ["auth", "status"]:
    print(json.dumps({"loggedIn": paid, "authMethod": "oauth_token" if paid else "none"})); sys.exit(0 if paid else 1)
sys.stdin.read()
if not paid:
    print(json.dumps({"is_error": True, "result": "Failed to authenticate: this login reached its time limit and cannot be renewed. Run claude auth login to sign in again"})); sys.exit(1)
open(os.path.join(os.environ["HOME"], "charged"), "a").write("x")
print(json.dumps({"is_error": False, "result": "", "structured_output": {"ok": "ok"}, "modelUsage": {"claude-opus-5-5": {"inputTokens": 1, "outputTokens": 1}}}))
`, { mode: 0o755 });
  const r = spawnSync(process.env.PYTHON || 'python3', ['-c', `${LOAD}
import tempfile
def call():
    try: oq.run_ai_once("claude", "x", oq.strict({"ok": {"type": "string"}}), pathlib.Path(tempfile.mkdtemp()), "claude-opus-5-5", False, 30); return "ran"
    except oq.LimitReached as e: return str(e)
out = {"signed_in": oq.tool_signed_in("claude"), "call": call(), "charged": os.path.exists(os.path.join(os.environ["HOME"], "charged"))}
oq.save_claude_api_key("sk-ant-api03-" + "x" * 90); oq.save_limits({**oq.load_limits(), "ai_billing": {"claude": "api"}})
out["chosen"] = call()  # paid use that its user chose still works
print(json.dumps(out))`, CLIENT], { encoding: 'utf8', timeout: 60000, env: { ...env(), HOME: home, OQ_CONFIG_DIR: path.join(home, 'c'), PATH: `${b}:${bin}:/usr/bin:/bin`, ANTHROPIC_PROFILE: 'default' } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').pop()), { signed_in: false, call: EXPIRED, charged: false, chosen: 'ran' });
});

test('a paid login found while a proof search runs stops its next round', () => {
  const r = python(`
oq.claude_api_now = lambda *a: False; oq.tool_signed_in = lambda t: True
oq.billing_problem = lambda tool, limits: "Claude is signed in with a paid API method." if tool == "claude" else None
print(json.dumps(oq.danus_block({"engine": "claude", "project_id": 1, "model": "claude-opus-5-5"})[0]))`);
  assert.match(r, /paid API method/);
});
