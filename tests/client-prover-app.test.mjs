// The Prove new facts page of the client app runs the platform's own prover by default (8 December 2026, asked by the owner: "use my
// new prover as default on all platforms"). Until then it ran Danus, which needs an installation and, on Windows, WSL; the native prover
// ran only from the command line. A run started from the page needs no Danus, records the request on the platform like a Danus run
// (so the team sees it and can cancel it), shares where it stands, keeps to its time, and stops at once when asked.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { FAKE_AI_READS, startApp } from './harness.mjs';
import { aiWorkRows } from '../public/assets/js/questions-model.js';

const CLIENT = path.resolve('client/oq.py');
let app; let ann; let key; let pid; let qid; let tmp; let bin;

const LOAD = 'import importlib.util, json, sys, os, time, pathlib\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
const env = (extra = {}) => ({ ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c'), OQ_DANUS_MINUTE: '1', OQ_DANUS_POLL: '0.3', OQ_PROVER_STAGGER: '0.2', ...extra });
const python = (code, extra) => spawnSync(process.env.PYTHON || 'python3', ['-c', `${LOAD}${code}`, CLIENT], { encoding: 'utf8', env: env(extra), timeout: 120000 });

// Claude, played by a script: as a worker it submits one fact through the tools (or waits, to be stopped); with a schema it answers as
// the lead or the verifier; `auth status` says it is signed in.
const FAKE_CLAUDE = `#!/usr/bin/env python3
${FAKE_AI_READS}
import json, os, subprocess, sys, time
a = sys.argv[1:]
prompt = sys.stdin.read() if "-p" in a else ""
def out(structured=None, result=""):
    print(json.dumps({"is_error": False, "result": result, "structured_output": structured, "modelUsage": {"claude-opus-5-5": {"inputTokens": 5, "outputTokens": 5}}}))
def hang(name):
    if os.path.exists(os.environ["HOME"] + "/" + name):
        open(os.environ["HOME"] + "/" + name + ".tmp", "w").write(str(os.getpid()))
        os.replace(os.environ["HOME"] + "/" + name + ".tmp", os.environ["HOME"] + "/" + name + ".pid")
        time.sleep(120)
if "--mcp-config" in a and "--json-schema" not in a and os.path.exists(os.environ["HOME"] + "/broken"):
    print("the tool broke", file=sys.stderr); sys.exit(1)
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
    if os.path.exists(os.environ["HOME"] + "/limit"):
        print(json.dumps({"is_error": True, "result": "You've hit your 5-hour limit · resets 11pm"})); sys.exit(1)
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

const RUN = { project_id: 0, question_id: 0, minutes: 8, workers: 1, on_limit: 'stop', model: 'claude-opus-5-5', finish_round: true };

test('the page runs the platform\'s prover without Danus, once the member accepted it, and the platform follows the run', async () => {
  const raw = { ...RUN, project_id: pid, question_id: qid, model: 'opus' }; // an alias: the facts record the exact model
  let r = python(`print(oq.danus_engine())
try:
    oq.DanusRun().start(json.loads(${JSON.stringify(JSON.stringify(raw))}), background=False)
except oq.Stop as e:
    print("refused:", e)`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^claude\n/, 'the AI chosen on the page, read from danus.json');
  assert.match(r.stdout, /refused: Proving with Claude directly on .* must be accepted/);
  r = python(`oq.DanusRun().start(json.loads(${JSON.stringify(JSON.stringify({ ...raw, accept: true }))}), background=False)
s = oq.DanusRun().public()
print(json.dumps({k: s.get(k) for k in ("status", "stop_reason", "facts", "prover", "campaign_id", "task_id", "agents", "activity")}))
print(oq.prover_accepted("claude"))`);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [line, accepted] = r.stdout.trim().split('\n').slice(-2);
  const s = JSON.parse(line);
  assert.equal(accepted, 'True', 'asked once');
  assert.equal(s.status, 'stopped'); assert.match(s.stop_reason, /time limit of 8 minutes/);
  assert.equal(s.prover, 'native'); assert.ok(s.campaign_id);
  assert.ok(s.facts.length >= 1, JSON.stringify(s));
  assert.ok(s.activity.some((x) => /lane 1: Ultrafilters/.test(x.text)), 'the lead planned the lanes first');
  assert.ok(s.activity.some((x) => x.kind === 'done' && /Found a lemma/.test(x.text)));
  const task = (await app.call(ann, 'GET', `/api/projects/${pid}/ai`)).data.tasks.find((t) => t.id === s.task_id);
  assert.equal(task.status, 'done'); assert.match(task.client_name, /\(prover\)$/);
  assert.equal(task.source_type, 'question'); assert.equal(task.source_id, qid);
  const fact = (await app.call(ann, 'GET', `/api/facts/${s.facts[0]}`)).data;
  assert.equal(fact.tool, 'prover'); assert.equal(fact.reviews[0].verdict, 'correct'); assert.equal(fact.ai_model, 'claude-opus-5-5');
  assert.equal(task.ai_model, 'claude-opus-5-5');
  const q = (await app.call(ann, 'GET', `/api/questions/${qid}`)).data;
  assert.ok(q.links.some((l) => l.target_type === 'fact' && l.target_id === s.facts[0]), 'its facts are linked to the question');
});

test('Stop now stops the round in progress too', async () => {
  fs.writeFileSync(path.join(tmp, 'slow'), '');
  const p = spawn(process.env.PYTHON || 'python3', ['-c', `${LOAD}oq.DanusRun().start(json.loads(${JSON.stringify(JSON.stringify({ ...RUN, project_id: pid, minutes: 60 }))}), background=False)\nprint(json.dumps(oq.DanusRun().public()))`, CLIENT], { env: env() });
  let out = ''; p.stdout.on('data', (d) => { out += d; });
  const pidFile = path.join(tmp, 'worker.pid');
  const until = Date.now() + 60000; while (!fs.existsSync(pidFile) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  assert.ok(fs.existsSync(pidFile), 'a worker round started');
  const worker = Number(fs.readFileSync(pidFile, 'utf8'));
  const began = Date.now();
  assert.equal(python('print(oq.DanusRun().request_stop())').stdout.trim(), 'True');
  await new Promise((r) => p.on('exit', r));
  assert.ok(Date.now() - began < 20000, 'it does not wait for the round to end');
  const s = JSON.parse(out.trim().split('\n').pop());
  assert.equal(s.status, 'stopped'); assert.equal(s.stop_reason, 'your request');
  assert.throws(() => process.kill(worker, 0), 'the AI of the round was stopped');
  fs.rmSync(path.join(tmp, 'slow'));
  // Regression (Windows, 8 December 2026): Stop now killed the AI, and the round was then shown as failed with an error.
  assert.ok(!s.activity.some((x) => x.kind === 'error'), `no error after Stop now: ${JSON.stringify(s.activity.filter((x) => x.kind === 'error'))}`);
  assert.ok(s.activity.some((x) => /stopped, as asked/.test(x.text)), 'the round says it was stopped');
  assert.ok(Object.values(s.agents || {}).every((a) => a.state !== 'error'), 'no agent in error');
  const c = (await app.call(key, 'GET', `/api/prover/campaigns/${s.campaign_id}`)).data;
  assert.ok(!(c.recent_rounds || []).some((x) => x.status === 'failed'), `no round recorded as failed: ${JSON.stringify(c.recent_rounds)}`);
});

// Regression (live, 19 December 2026): only the agents' sessions were known to Stop now. Stopped during the lead's round, the lead's AI
// kept working, the run ended after 30 seconds without it, and round 253 stayed "running" on the platform for 90 minutes, during which
// a new search got no lead. The AI that checks a proof was left working in the same way.
for (const [what, flag] of [['the lead', 'hanglead'], ['the check of a proof', 'hangcheck']]) {
  test(`Stop now also stops ${what}, and leaves no round open on the platform`, async () => {
    const p2 = (await app.call(ann, 'POST', '/api/projects', { title: `Stop ${what}`, question_html: '<p>Q</p>' })).data.id;
    await app.call(key, 'POST', `/api/projects/${p2}/facts/batch`, { format: 'native', ai_model: 'gpt-5.6-sol', facts: [
      { ref: 'checked', title: 'checked', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: 'The checked lemma holds.', proof_text: 'Proof.' }] });
    const made = (await app.call(ann, 'GET', `/api/projects/${p2}/facts`)).data;
    await app.call(ann, 'POST', `/api/facts/${(made.facts || made.items || made)[0].id}/reviews`, { verdict: 'correct' });
    fs.writeFileSync(path.join(tmp, flag), '');
    const p = spawn(process.env.PYTHON || 'python3', ['-c', `${LOAD}oq.DanusRun().start(json.loads(${JSON.stringify(JSON.stringify({ ...RUN, project_id: p2, minutes: 60, accept: true }))}), background=False)
# Looked at while the client is still open, as the app is after Stop now: at its exit, it ends every AI it knows.
def alive():
    try: os.kill(int(open(os.path.join(os.environ["HOME"], "${flag}.pid")).read()), 0); return True
    except OSError: return False
end = time.time() + 3
while alive() and time.time() < end: time.sleep(0.05)
print(json.dumps({**oq.DanusRun().public(), "ai_alive": alive()}))`, CLIENT], { env: env() });
    let out = ''; p.stdout.on('data', (d) => { out += d; });
    const ended = new Promise((r) => p.on('exit', r));
    try {
      const pidFile = path.join(tmp, `${flag}.pid`);
      const until = Date.now() + 60000; while (!fs.existsSync(pidFile) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
      assert.ok(fs.existsSync(pidFile), `${what} started`);
      const began = Date.now();
      assert.equal(python('print(oq.DanusRun().request_stop())').stdout.trim(), 'True');
      await ended;
      assert.ok(Date.now() - began < 20000, 'it does not wait for the AI');
      const s = JSON.parse(out.trim().split('\n').pop());
      assert.equal(s.ai_alive, false, 'its AI was stopped');
      assert.equal(s.status, 'stopped');
      assert.ok(!s.activity.some((x) => x.kind === 'error'), JSON.stringify(s.activity));
      const rounds = (await app.call(key, 'GET', `/api/prover/campaigns/${s.campaign_id}`)).data.recent_rounds;
      assert.ok(rounds.length >= 1);
      assert.ok(rounds.every((x) => x.status === 'done'), `every round is over, and none failed: ${JSON.stringify(rounds)}`);
    } finally { p.kill(); fs.rmSync(path.join(tmp, flag), { force: true }); }
  });
}

// An AI started at the moment of the stop, after the others were ended, does not survive it. And the end of a round is told again when
// the network fails for a moment, but not when the platform refuses it.
test('an AI started during a stop does not run, and the end of a round survives a moment without network', () => {
  const r = python(`import subprocess, threading
oq.time.sleep = lambda n: None
g = oq.AiGroup(); g.stop()
p = subprocess.Popen(["sleep", "60"], start_new_session=True)
g.add(p)
late = p.wait(timeout=10)
refused = ""
try:
    oq.run_tree(["sleep", "60"], procs=g)
except RuntimeError as e:
    refused = str(e)
tries = []
class Api:
    def __init__(self, *status): self.status = list(status)
    def post(self, path, body):
        tries.append(path)
        if self.status:
            raise oq.ApiError(self.status.pop(0), "no")
        return {"ok": True}
run = oq.DanusRun()
got = [run.close_round(Api(0, 500), 7, {}), len(tries), run.close_round(Api(409), 7, {}), len(tries), run.close_round(Api(500, 500, 500), 7, {}), len(tries)]
print(json.dumps([late, refused, got]))`);
  assert.equal(r.status, 0, r.stderr);
  const [late, refused, got] = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.ok(late < 0, 'killed'); assert.match(refused, /was stopped/);
  assert.deepEqual(got, [{ ok: true }, 3, null, 4, null, 7]);
});

// Regression (8 December 2026): a round cut by Claude's usage limit, after it had added facts, was recorded as failed (rounds 29 and 30
// of the live campaign), as if its work were lost. It is a stop at the limit: the round is done, says why, and keeps its facts.
test('a round cut by the AI\'s usage limit is not recorded as failed, and keeps its facts', async () => {
  fs.writeFileSync(path.join(tmp, 'limit'), '');
  const r = python(`oq.DanusRun().start(json.loads(${JSON.stringify(JSON.stringify({ ...RUN, project_id: pid, minutes: 30, accept: true }))}), background=False)
print(json.dumps(oq.DanusRun().public()))
oq.Ledger().path.unlink()`); // the hold it records would make the next tests wait for 11 pm
  fs.rmSync(path.join(tmp, 'limit'));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const s = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.ok(s.facts.length >= 1, 'the fact found before the limit is kept');
  assert.ok(s.activity.some((x) => /stopped at a usage limit/.test(x.text)), JSON.stringify(s.activity));
  const c = (await app.call(key, 'GET', `/api/prover/campaigns/${s.campaign_id}`)).data;
  const rounds = c.recent_rounds || [];
  assert.ok(rounds.length >= 1);
  assert.ok(!rounds.some((x) => x.status === 'failed'), `no round recorded as failed: ${JSON.stringify(rounds)}`);
});

test('a run from the app shows once on its question, as the native prover', () => {
  const rows = aiWorkRows([
    { kind: 'derive', id: 9, status: 'running', client: 'mac (prover)', ai_model: 'claude-fable-5-2', progress: { state: 'running', facts: 1 } },
    { kind: 'prover', campaign_id: 3, status: 'running', client: 'mac (prover)' },
  ]);
  assert.equal(rows.length, 1); assert.match(rows[0].text, /native prover/);
});

// Regression (live, 8 December 2026, first run from the app): the second agent started two seconds after the lead, before the lead's
// first plan, so it had no lane, and proved the same results as the first lane. And a worker that ended its round with a JSON object
// had it shown as the round's summary, a raw ```json block.
test('the other agents wait for the lead\'s first plan, and a round summary written as JSON is read', async () => {
  const pid2 = (await app.call(ann, 'POST', '/api/projects', { title: 'First plan', question_html: '<p>Q</p>' })).data.id;
  await app.call(key, 'POST', `/api/projects/${pid2}/facts/batch`, { format: 'native', ai_model: 'gpt-5.6-sol', facts: [
    { ref: 'checked', title: 'checked', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: 'The checked lemma holds.', proof_text: 'Proof.' }] });
  fs.writeFileSync(path.join(tmp, 'slowlead'), ''); fs.rmSync(path.join(tmp, 'worker_lanes'), { force: true });
  const r = python(`oq.DanusRun().start(json.loads(${JSON.stringify(JSON.stringify({ ...RUN, project_id: pid2, workers: 2, minutes: 6, accept: true }))}), background=False)
print(json.dumps(oq.DanusRun().public()["activity"]))
print(json.dumps([oq.round_summary('\`\`\`json\\n{"summary": "Lane 1 settled.", "facts": [3]}\\n\`\`\`'), oq.round_summary('{"summary": "Plain."}'), oq.round_summary("Found a lemma.")]))`, { OQ_PROVER_POLL: '0.3' });
  fs.rmSync(path.join(tmp, 'slowlead'));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [steps, summaries] = r.stdout.trim().split('\n').slice(-2).map((l) => JSON.parse(l));
  const rounds = steps.filter((x) => x.kind === 'text' && /^Round \d+: lane/.test(x.text));
  assert.ok(rounds.length >= 2, JSON.stringify(steps));
  assert.ok(rounds.every((x) => /lane 1: Ultrafilters/.test(x.text)), `every agent's round has the lead's lane: ${JSON.stringify(rounds)}`);
  const lanes = fs.readFileSync(path.join(tmp, 'worker_lanes'), 'utf8').trim().split('\n');
  assert.ok(lanes.length >= 2 && lanes.every((x) => x === 'lane'), `no agent works without the lead's lane: ${lanes}`);
  assert.deepEqual(summaries, ['Lane 1 settled.', 'Plain.', 'Found a lemma.']);
});

// 30 December 2026: a search whose rounds kept failing for the same reason went on for hours, and only the list of its steps said so.
test('a run whose rounds keep failing stops on its own, and says why here and on the platform', async () => {
  fs.writeFileSync(path.join(tmp, 'broken'), '');
  try {
    const q = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Always fails' })).data.id;
    const raw = { ...RUN, project_id: pid, question_id: q, minutes: 60, accept: true };
    const r = python(`oq.DanusRun().start(json.loads(${JSON.stringify(JSON.stringify(raw))}), background=False)
print(json.dumps({k: oq.DanusRun().public().get(k) for k in ("status", "stop_reason", "campaign_id", "lease")}))`);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const s = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.equal(s.status, 'failed'); assert.match(s.stop_reason, /^Repeated failures: 3 rounds .*the tool broke/);
    const rounds = (await app.call(key, 'GET', `/api/prover/campaigns/${s.campaign_id}`)).data.recent_rounds;
    assert.equal(rounds.filter((x) => x.kind === 'worker' && x.status === 'failed').length, 3);
    assert.equal(rounds.filter((x) => x.status === 'running').length, 0);
    const w = (await app.call(ann, 'GET', `/api/questions/${q}`)).data.ai_work.find((x) => x.kind === 'derive');
    assert.equal(w.status, 'failed'); assert.match(w.progress.reason, /^Repeated failures: /);
  } finally { fs.rmSync(path.join(tmp, 'broken')); }
});

test('the list of proof searches and a search say why it ended in the same words', () => {
  const page = fs.readFileSync(new URL('../client/oq.py', import.meta.url), 'utf8');
  const stopText = new Function(`${page.match(/^const stopText=.*$/m)[0]}; return stopText;`)();
  const say = (stop_reason, status = 'cancelled') => stopText({ stop_reason, status });
  assert.equal(say('Stopped by Ludovic: Update first. Its facts and notes are kept.'), 'Stopped by Ludovic: Update first. Its facts and notes are kept.', 'not "stopped at Stopped by"');
  assert.equal(say('the time limit of 60 minutes', 'stopped'), 'Stopped at the time limit of 60 minutes.');
  assert.equal(say('the client was closed', 'stopped'), 'Stopped: the client was closed.');
  assert.match(say('Repeated failures: x.', 'failed'), /^Repeated failures/);
  assert.equal(say(null), '');
  assert.equal((page.match(/e\(stopText\(r\)\)/g) || []).length, 2);
});
