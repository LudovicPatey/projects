// A stalled proof search asks an adviser before its next plan (asked on 27 December 2026). In client 1.27.3 a stalled search with Claude got
// no fresh plan at all: that needed a model stronger than the lead's, and Opus 5.6 was both.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const OPUS = 'claude-opus-5-6', STRONG = 'claude-fable-5-2', SOL = 'gpt-6.3-astra';
const CLIENT = process.env.OQ_CLIENT_UNDER_TEST || 'client/oq.py';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-adviser-'));
let app, owner, client;
before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097');
  client = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => { app?.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

const post = (url, body) => app.call(client, 'POST', url, body);
const fresh = async (title, question = false) => {
  const pid = (await app.call(owner, 'POST', '/api/projects', { title })).data.id;
  const question_id = question ? (await app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title: 'Q?', statement_html: '<p>Q</p>' })).data.id : undefined;
  return (await post(`/api/projects/${pid}/prover/campaigns`, { goal: title, question_id })).data;
};
const claim = async (c, body = { adviser: true }) => {
  const r = await post(`/api/prover/campaigns/${c.id}/rounds`, { engine: 'claude', ai_model: OPUS, client_name: 'test', ...body });
  assert.equal(r.status, 201);
  return r.data.round;
};
const end = (r, body = { summary: 'Done.', seconds: 5 }) => post(`/api/prover/rounds/${r.id}/finish`, body);
const plan = (r, extra = {}) => post(`/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', elaboration: 'E', lanes: [{ title: 'A', task: 'Prove A.' }], routes: [{ id: null, name: 'R', mechanism: 'M', status: 'primary', progress: 'none' }], ...extra });
const turn = async (c, body, extra) => {
  const lead = await claim(c, body);
  assert.equal(lead.kind, 'lead');
  assert.equal((await plan(lead, extra)).status, 200);
  await end(lead);
  const w = await claim(c, body);
  await post(`/api/prover/rounds/${w.id}/lane-done`, { plan: lead.id, report: 'Settled.' });
  await end(w);
  return [lead.ai_model, lead.escalation];
};

test('without a stronger lead, a stalled search gets one advised plan by its usual lead, and the count starts again', async () => {
  const c = await fresh('Stalls with Opus');
  const seen = [];
  for (let i = 0; i < 7; i++) seen.push((await turn(c, { adviser: true }))[1]);
  assert.deepEqual(seen, [null, null, null, 'advised', null, null, 'advised']);
});

test('a stronger lead still writes the plan; a client that asks for no adviser is served as before', async () => {
  const strong = await fresh('Stalls with a stronger lead'), old = await fresh('An older client');
  const a = [], b = [];
  for (let i = 0; i < 4; i++) { a.push(await turn(strong, { adviser: true, strong_lead_model: STRONG })); b.push(await turn(old, {})); }
  assert.deepEqual(a[3], [STRONG, 'stalled']);
  assert.deepEqual(b.map((x) => x[1]), [null, null, null, null]);
});

test('an advised round that failed is not asked again; one that was stopped is', async () => {
  const c = await fresh('Fails while advised');
  for (let i = 0; i < 3; i++) await turn(c);
  const stopped = await claim(c);
  assert.equal(stopped.escalation, 'advised');
  await end(stopped, { summary: 'Stopped at a usage limit (Reached); its facts and notes are kept.' });
  const again = await claim(c);
  assert.equal(again.escalation, 'advised');
  await end(again, { error: 'No answer.' });
  const r = spawnSync('python3', ['-c', 'import sqlite3, sys; d = sqlite3.connect(sys.argv[1], timeout=10); d.execute("UPDATE prover_campaigns SET lead_at = ? WHERE id = ?", ("2020-01-01 00:00:00", int(sys.argv[2]))); d.commit()', path.join(app.dir, 'storage/t.sqlite'), String(c.id)]);
  assert.equal(r.status, 0);
  const next = await claim(c);
  assert.deepEqual([next.kind, next.escalation], ['lead', null]);
});

test('the advice is kept with its plan and shown in the strategy under its own model, as text; a malformed one is left out', async () => {
  const c = await fresh('Shows the advice', true);
  const lead = await claim(c);
  assert.equal((await plan(lead, { advice: { model: SOL, text: 'Try <script>alert(1)</script> compactness.' } })).status, 200);
  let now = (await app.call(client, 'GET', `/api/prover/campaigns/${c.id}`)).data;
  assert.equal(now.guidance.advice.model, SOL);
  assert.equal(now.guidance.model, OPUS, 'the plan stays the lead’s');
  const html = JSON.stringify((await app.call(owner, 'GET', `/api/questions/${c.question_id}`)).data);
  assert.match(html, /Independent advice, from gpt-6\.3-astra/);
  assert.match(html, /not a checked result/);
  assert.match(html, /<p>Try &lt;script&gt;alert\(1\)&lt;\/script&gt; compactness\.<\/p>/, 'escaped in the page; only the plain-text fields have it as written');
  for (const advice of ['text', { text: 'x' }, { model: '<b>', text: 'x' }, { model: SOL, text: ' ' }, { model: SOL, text: ['x'] }, null]) {
    assert.equal((await plan(lead, { advice })).status, 200);
    now = (await app.call(client, 'GET', `/api/prover/campaigns/${c.id}`)).data;
    assert.equal(now.guidance.advice, undefined, JSON.stringify(advice));
  }
  for (const model of [`${OPUS} or claude-opus-5-5`, 'claude-opus-5-6[1m]']) { // names a round's own record accepts
    await plan(lead, { advice: { model, text: 'x' } });
    now = (await app.call(client, 'GET', `/api/prover/campaigns/${c.id}`)).data;
    assert.equal(now.guidance.advice.model, model);
  }
  await plan(lead, { advice: { model: SOL, text: 'é'.repeat(50000) } });
  now = (await app.call(client, 'GET', `/api/prover/campaigns/${c.id}`)).data;
  assert.equal([...now.guidance.advice.text].length, 12000);
});

// ----- the client -----
let n = 0;
const python = (code) => {
  const r = spawnSync('python3', ['-c', `import argparse, importlib.util, json, sys, time, subprocess, types
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
calls, said, posts, mode = [], [], [], {}
class Box:
    facts, notes = {}, [{"id": 1, "kind": "dead_end", "claim": "D", "evidence": "E"}, {"id": 2, "kind": "plan", "claim": "SECRETPLAN", "evidence": ""}]
    def __init__(self, *a): self.role = "worker"; self.notation = []; self.campaign = {}
    def closest(self, n): return []
    def brief(self, f): return f
    def saw(self, *a): pass
    def named(self, *a): return []
    def waiting_instructions(self): return []
    def flush(self, force=False): pass
oq.ProverToolbox, oq.questions_text = Box, (lambda *a: "The question")
oq.verifier_block = lambda v, p: mode.get("held")
oq.codex_models = lambda wait=False: [{"id": "gpt-6.3-astra", "default": True}, {"id": "gpt-6.2-sol", "default": False}]
ADVICE = {"diagnosis": "All use {braces}.", "proposals": [{"idea": "IDEA", "difference": "D", "first_step": "F", "refuted_by": "R"}], "doubts": ""}
def ai(provider, prompt, schema, folder, model, web, timeout, **kw):
    kind = "advice" if "diagnosis" in schema["properties"] else "lead"
    text = (folder / ("advise.json" if kind == "advice" else "lead.json")).read_text()
    calls.append([kind, provider, model, "SECRETPLAN" in text, "WALL" in text, "IDEA" in prompt, oq.PROVER_STALLED in prompt])
    error = mode.get(f"{kind}-{provider}")
    if error: raise error
    oq.LAST_RUN.models = "claude-opus-5-6" if provider == "claude" else None
    return (ADVICE if kind == "advice" else {"summary": "S", "elaboration": "E", "guidance": "G", "lanes": [], "instructions": []}), model, 5
oq.run_ai = ai
class Api:
    def get(self, p): return {"recent_rounds": []}
    def post(self, p, body): posts.append(body); return {}
    def post_result(self, p, body): posts.append(body); return {}
def options(verifier="codex"):
    return argparse.Namespace(provider="claude", verifier=verifier, model="opus", model_used="claude-opus-5-6", lead_model="opus", lead_model_used="claude-opus-5-6", strong_model=None, strong_lead_model=None,
                              workers=1, round_seconds=1800, lead_seconds=3600, on_step=said.append)
camp = {"id": 1, "project_id": 1, "guidance": {"round": 5, "summary": "SECRETPLAN", "guidance": "SECRETPLAN", "routes": [{"id": 1, "name": "R", "status": "primary", "mechanism": "M", "obstruction": "WALL"}]}}
def go(opts, escalation="advised", c=camp):
    oq.claim_round(Api(), 1, opts, False)
    try: oq.prover_round(Api(), c, {"id": 7, "kind": "lead", "lane": None, "escalation": escalation, "ai_model": "claude-opus-5-6"}, opts)
    except oq.LimitReached: posts.append("limit")
${code}`, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, `c${++n}`) }, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};

test('the AI that checks the proofs advises, without seeing the plans; the lead reads its advice and sends it with the plan', () => {
  const [calls, posts, said] = python('go(options()); go(options(), None)\nprint(json.dumps([calls, posts, said]))');
  assert.deepEqual(calls, [['advice', 'codex', 'gpt-6.3-astra', false, true, false, false], ['lead', 'claude', 'claude-opus-5-6', true, true, true, true], ['lead', 'claude', 'opus', true, true, false, false]]);
  assert.equal(posts[0].adviser, true);
  assert.equal(posts[1].advice.model, 'gpt-6.3-astra');
  assert.match(posts[1].advice.text, /All use \{braces\}\.[\s\S]*1\. IDEA[\s\S]*First step: F/);
  assert.equal(posts[3].advice, undefined);
  assert.match(said.join(' '), /gpt-6\.3-astra gave the lead an independent opinion, with 1 proposal\./);
});

test('both advisers together have twenty minutes, so that the lead keeps its own time within the 90 of its round', () => {
  const r = python(`limits, clock = [], [1000.0]
real, oq.time = oq.time, types.SimpleNamespace(**{**{k: getattr(time, k) for k in dir(time) if not k.startswith("_")}, "time": lambda: clock[0]})
def slow(spend):
    def run(provider, prompt, schema, folder, model, web, timeout, **kw):
        if "diagnosis" not in schema["properties"]: return ai(provider, prompt, schema, folder, model, web, timeout, **kw)
        limits.append([provider, round(timeout)]); clock[0] += min(spend, timeout); raise subprocess.TimeoutExpired(provider, timeout)
    return run
for spend in (600, 5000):
    oq.run_ai = slow(spend); go(options()); limits.append(calls[-1][0])
print(json.dumps(limits))`);
  assert.deepEqual(r, [['codex', 1200], ['claude', 600], 'lead', ['codex', 1200], 'lead']);
});

test('with one AI, or when the other cannot answer, a fresh session of the same AI advises', () => {
  const r = python(`out = []
def case(verifier="codex", **m):
    calls.clear(); posts.clear(); mode.clear(); mode.update({k.replace("_", "-"): v for k, v in m.items()}); go(options(verifier)); out.append([[c[:2] for c in calls], (posts[-1] or {}).get("advice", {}).get("model")])
case("claude")
case(held=("its limit is reached.", None, False))
case(advice_codex=oq.LimitReached("Limit.", time.time() + 60, "codex"))
case(advice_codex=RuntimeError("broken"))
case(advice_codex=subprocess.TimeoutExpired("codex", 5))
case(advice_codex=RuntimeError("broken"), advice_claude=RuntimeError("broken"))
print(json.dumps(out))`);
  const own = [['advice', 'claude'], ['lead', 'claude']], both = [['advice', 'codex'], ...own];
  assert.deepEqual(r, [[own, OPUS], [own, OPUS], [both, OPUS], [both, OPUS], [both, OPUS], [both, null]], 'without any advice the lead still writes its plan');
});

test('a limit of the agents’ own AI ends the round as usual, and advice already given is not asked for twice', () => {
  const r = python(`opts = options()
mode["lead-claude"] = oq.LimitReached("Limit.", time.time() + 60, "claude"); go(opts)
mode.clear(); go(opts)
first = [c[0] for c in calls]; calls.clear()
go(opts, c={**camp, "guidance": {**camp["guidance"], "round": 9}})
second = [c[0] for c in calls]; calls.clear(); posts.clear()
mode["advice-claude"] = oq.LimitReached("Limit.", time.time() + 60, "claude"); go(options("claude"))
print(json.dumps([first, second, [c[0] for c in calls], posts[-1]]))`);
  assert.deepEqual(r, [['advice', 'lead', 'lead'], ['advice', 'lead'], ['advice'], 'limit']);
});
