// Adaptive sub-agents (asked on 22 December 2026): a proof search starts each lane with its usual model, and the stronger one takes the
// lanes that prove hard: those the lead marks as the main obstacle, and those a round left unfinished. It costs far more of a member's
// plan, so it is capped, and the usual model goes on alone while the stronger one is at its own limit.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const LIGHT = 'claude-opus-5-5', STRONG = 'claude-fable-5-2';
let app, owner, key;
before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097');
  key = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'Research client' })).data.token };
});
after(() => app?.stop());

const post = (p, body) => app.call(key, 'POST', p, body);
const campaign = async (goal, lanes) => {
  const pid = (await app.call(owner, 'POST', '/api/projects', { title: goal })).data.id;
  const c = (await post(`/api/projects/${pid}/prover/campaigns`, { goal })).data;
  const lead = await claim(c);
  assert.deepEqual([lead.kind, lead.ai_model, lead.escalation], ['lead', LIGHT, null], 'a lead keeps its own model');
  await plan(lead, lanes);
  return { ...c, plan: lead.id };
};
const claim = async (c, body = { strong_model: STRONG }) => {
  const r = await post(`/api/prover/campaigns/${c.id}/rounds`, { engine: 'claude', ai_model: LIGHT, ...body });
  assert.equal(r.status, 201);
  return r.data.round;
};
const plan = async (r, lanes) => {
  assert.equal((await post(`/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', lanes })).status, 200);
  await end(r);
};
const end = (r, body = {}) => post(`/api/prover/rounds/${r.id}/finish`, { seconds: 1, summary: 'Worked.', ...body });
const lane = (title, hard) => ({ title, task: `Do ${title}.`, ...(hard === undefined ? {} : { hard }) });
const run = async (c, n, body) => { const out = []; for (let i = 0; i < n; i++) { const r = await claim(c, body); out.push(r); await end(r); } return out; };

test('a lane starts with the usual model; the stronger one comes when a round left it unfinished, twice at most', async () => {
  const c = await campaign('A lane left unfinished', [lane('A')]);
  const rounds = await run(c, 4);
  assert.deepEqual(rounds.map((r) => [r.ai_model, r.escalation]), [[LIGHT, null], [STRONG, 'stuck'], [STRONG, 'stuck'], [LIGHT, null]]);
  const shown = (await app.call(key, 'GET', `/api/prover/campaigns/${c.id}`)).data.recent_rounds;
  assert.deepEqual(shown.slice(0, 4).reverse().map((r) => [r.ai_model, r.escalation]), rounds.map((r) => [r.ai_model, r.escalation]), 'the round records its model and why');
});

test('a lane the lead marked as the main obstacle goes to the stronger model at once; only a true mark counts', async () => {
  const c = await campaign('A hard lane', [lane('A', true), lane('B', 'yes'), lane('C', false)]);
  const rounds = await run(c, 3);
  assert.deepEqual(rounds.map((r) => [r.lane_task.title, r.lane_task.hard ?? null, r.escalation]), [['A', true, 'hard'], ['B', null, null], ['C', null, null]]);
});

test('a round that was stopped, or that failed, does not make its lane hard', async () => {
  const c = await campaign('Rounds that say nothing', [lane('A')]);
  await end(await claim(c), { summary: 'Stopped before its end, as asked; its facts and notes are kept.' });
  await end(await claim(c), { summary: 'Stopped at a usage limit (Reached); its facts and notes are kept.' });
  await end(await claim(c), { error: 'The login expired.' });
  const next = await claim(c);
  assert.deepEqual([next.ai_model, next.escalation], [LIGHT, null]);
});

test('a finished lane, and a new plan, go back to the usual model', async () => {
  const c = await campaign('Lanes that end', [lane('A', true), lane('B')]);
  const a = await claim(c);
  assert.equal(a.escalation, 'hard');
  assert.equal((await post(`/api/prover/rounds/${a.id}/lane-done`, { plan: c.plan, report: 'Settled.' })).status, 200);
  await end(a);
  const b = await claim(c);
  assert.deepEqual([b.lane_task.title, b.escalation], ['B', null], 'the next lane starts with the usual model');
  assert.equal((await post(`/api/prover/rounds/${b.id}/lane-done`, { plan: c.plan, report: 'Settled.' })).status, 200);
  await end(b);
  const lead = await claim(c);
  assert.equal(lead.kind, 'lead');
  await plan(lead, [lane('A again')]);
  assert.equal((await claim(c)).escalation, null, 'the rounds of the plan before do not count');
});

test('the stronger model takes at most half of any ten rounds, also when several agents ask at once', async () => {
  const c = await campaign('Everything is hard', Array.from({ length: 8 }, (_, i) => lane(`L${i}`, true)));
  const first = await Promise.all(Array.from({ length: 8 }, () => claim(c)));
  assert.equal(new Set(first.map((r) => r.lane)).size, 8, 'a lane each');
  assert.equal(first.filter((r) => r.escalation).length, 5);
  await Promise.all(first.map((r) => end(r)));
  const all = [...first.sort((x, y) => x.id - y.id), ...await run(c, 12)];
  for (let i = 0; i + 10 <= all.length; i++) assert.ok(all.slice(i, i + 10).filter((r) => r.escalation).length <= 5, `rounds ${i} to ${i + 9}`);
  assert.ok(all.slice(8).some((r) => r.escalation), 'and it comes back once the share allows it');
});

test('a client without a stronger model, or with the same one, runs every round on its own model', async () => {
  const c = await campaign('One model', [lane('A', true)]);
  for (const body of [{}, { strong_model: '' }, { strong_model: LIGHT }]) {
    const [r] = await run(c, 1, body);
    assert.deepEqual([r.ai_model, r.escalation], [LIGHT, null]);
  }
});

// ----- a stalled search (asked on 26 December 2026): the stronger model writes one plan -----
const LEADS = { strong_model: STRONG, strong_lead_model: STRONG };
const route = (progress, name = 'R') => ({ id: null, name, mechanism: 'M', status: 'primary', progress });
const fresh = async (goal) => {
  const pid = (await app.call(owner, 'POST', '/api/projects', { title: goal })).data.id;
  return (await post(`/api/projects/${pid}/prover/campaigns`, { goal })).data;
};
// One turn: a lead's plan with these grades, then one worker's round that finishes the lane, so that a lead is due again.
const turn = async (c, grades, { body = LEADS, work = {}, worker = true } = {}) => {
  const lead = await claim(c, body);
  assert.equal(lead.kind, 'lead');
  const r = await post(`/api/prover/rounds/${lead.id}/lead`, { summary: 'S', guidance: 'G', lanes: [lane('A')], routes: grades.map((g, i) => route(g, `R${i}`)) });
  assert.equal(r.status, 200);
  await end(lead);
  if (worker) {
    const w = await claim(c, body);
    assert.equal(w.kind, 'worker');
    assert.equal((await post(`/api/prover/rounds/${w.id}/lane-done`, { plan: lead.id, report: 'Settled.' })).status, 200);
    await end(w, work);
  }
  return [lead.ai_model, lead.escalation];
};
const USUAL = [LIGHT, null], CALLED = [STRONG, 'stalled'];

test('after two plans without substantial progress the stronger model leads once, and the count starts again', async () => {
  const c = await fresh('A search that stalls');
  const seen = [];
  for (const g of [['untested'], ['modest'], ['none', 'modest'], ['modest'], ['modest'], ['none'], ['none']]) seen.push(await turn(c, g));
  assert.deepEqual(seen, [USUAL, USUAL, USUAL, CALLED, USUAL, USUAL, CALLED]);
});

test('substantial progress on one route, or an old grade the lead did not repeat, count as they should', async () => {
  const c = await fresh('A search that moves');
  const seen = [];
  for (const g of [['untested'], ['modest'], ['none', 'substantial'], ['modest'], [], ['modest']]) seen.push(await turn(c, g));
  assert.deepEqual(seen, [USUAL, USUAL, USUAL, USUAL, USUAL, CALLED], 'the board still shows the old substantial grade, which no longer counts');
});

test('a plan that follows no finished worker round says nothing about progress', async () => {
  const c = await fresh('Rounds stopped');
  const seen = [];
  for (let i = 0; i < 5; i++) seen.push(await turn(c, ['none'], { work: { summary: 'Stopped before its end, as asked; its facts and notes are kept.' } }));
  assert.deepEqual(seen, Array(5).fill(USUAL));
});

test('a lead whose model was chosen, an older client and a client with one model keep their lead', async () => {
  for (const body of [{ strong_model: STRONG }, {}, { strong_lead_model: LIGHT }]) {
    const c = await fresh(`Kept ${JSON.stringify(body)}`);
    const seen = [];
    for (let i = 0; i < 4; i++) seen.push(await turn(c, ['none'], { body }));
    assert.deepEqual(seen, Array(4).fill(USUAL));
  }
});

test('when the stronger lead fails the usual one writes the plan; when it is stopped it is asked again', async () => {
  const c = await fresh('A stronger lead that fails');
  for (let i = 0; i < 3; i++) await turn(c, ['none']);
  const stopped = await claim(c, LEADS);
  assert.deepEqual([stopped.kind, stopped.escalation], ['lead', 'stalled']);
  await end(stopped, { summary: 'Stopped at a usage limit (Reached); its facts and notes are kept.' });
  const failed = await claim(c, LEADS);
  assert.deepEqual([failed.kind, failed.escalation], ['lead', 'stalled']);
  await end(failed, { error: 'No answer.' });
  const old = spawnSync('python3', ['-c', 'import sqlite3, sys; d = sqlite3.connect(sys.argv[1], timeout=10); d.execute("UPDATE prover_campaigns SET lead_at = ? WHERE id = ?", ("2020-01-01 00:00:00", int(sys.argv[2]))); d.commit()', path.join(app.dir, 'storage/t.sqlite'), String(c.id)], { encoding: 'utf8' });
  assert.equal(old.status, 0, old.stderr); // the next lead is due
  const next = await claim(c, LEADS);
  assert.equal(next.kind, 'lead');
  assert.deepEqual([next.ai_model, next.escalation], USUAL);
});

// ----- the client -----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-adaptive-'));
const LOAD = 'import argparse, importlib.util, json, sys, os, time, pathlib, types\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
let n = 0;
const python = (code) => {
  const r = spawnSync(process.env.PYTHON || 'python3', ['-c', LOAD + code, 'client/oq.py'], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, `c${++n}`) }, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};
// A Claude whose Opus is 5.5: Fable is then the stronger model (tests/client-model-strength.test.mjs has the other cases).
const OPUS55 = 'oq.claude_newest = lambda a: {"opus": "claude-opus-5-5"}.get(a, oq.CLAUDE_VERSIONS[a][0])\n';
const ASTRA = 'oq.codex_models = lambda wait=False: [{"id": "gpt-6.2-astra", "default": True}, {"id": "gpt-6.1-sol", "default": False}]\n';

test('adaptive is the default of the sub-agents, a chosen model does every round, and a restart keeps either', () => {
  const [claude, codex, one, fixed, restarted, fixedAgain, word] = python(`${ASTRA}${OPUS55}pick = lambda s: [s["lead_model"], s["model"], s["strong_model"]]
a, b = pick(oq.prover_settings("claude")), pick(oq.prover_settings("codex"))
oq.codex_models = lambda wait=False: [{"id": "gpt-6.1-sol", "default": True}]
one = pick(oq.prover_settings("codex"))
fixed = oq.prover_settings("claude", {"model": "fable"})
print(json.dumps([a, b, one, pick(fixed), pick(oq.prover_settings("claude", {"model": "${LIGHT}", "strong_model": "${STRONG}"})), pick(oq.prover_settings("claude", fixed)), pick(oq.prover_settings("claude", {"model": "adaptive"}))]))`);
  assert.deepEqual(claude, ['opus', 'opus', 'fable']);
  assert.deepEqual(codex, ['gpt-6.1-sol', 'gpt-6.1-sol', 'gpt-6.2-astra']);
  assert.deepEqual(one, ['gpt-6.1-sol', 'gpt-6.1-sol', null], 'an account with one model has no stronger one');
  assert.deepEqual(fixed, ['opus', 'fable', null]);
  assert.deepEqual(restarted, ['opus', LIGHT, STRONG]);
  assert.deepEqual(fixedAgain, ['opus', 'fable', null], 'a run saved before this version, or with one model, stays as it was');
  assert.deepEqual(word, claude);
});

test('the strongest model saved when it was the default becomes the adaptive default, once; other choices stay', () => {
  const r = python(`out = []
for provider, saved in (("claude", {"model": "${STRONG}", "worker_effort": "max"}), ("claude", {"model": "fable"}), ("codex", {"model": "gpt-6.2-astra"}), ("claude", {"model": "sonnet"}), ("claude", {"model": "${STRONG}", "adaptive": True}), ("claude", {})):
    oq.save_prefs(prover_models={provider: saved})
    out.append(oq.saved_prover_models(provider))
print(json.dumps(out))`);
  assert.deepEqual(r, [{ worker_effort: 'max' }, {}, {}, { model: 'sonnet' }, { model: 'fable' }, {}], 'a fixed version saved for one search follows its family in the next ones');
});

test('the stronger model is asked for only while it can be used, and comes back after its limit', () => {
  const r = python(`posts, asked = [], []
class Api:
    def post(self, p, body): posts.append(body.get("strong_model")); return {}
def resolve(provider, model):
    asked.append(model)
    if len(asked) == 1: raise RuntimeError("no network")
    return "${STRONG}"
oq.resolve_prover_model = resolve
opts = types.SimpleNamespace(provider="claude", model="opus", model_used="${LIGHT}", lead_model_used="${LIGHT}", strong_model="fable")
go = lambda: oq.claim_round(Api(), 1, opts, False)
go(); go()                                       # the failure is not asked again at every round
opts.strong_retry = 0; go()                      # an hour later
oq.hold_limit(oq.LimitReached("You've hit your Fable limit", time.time() + 3, "claude", "fable"), "claude"); go()
time.sleep(3.2); go()
opts.strong_model = opts.strong_used = None; go()
print(json.dumps([posts, asked]))`);
  assert.deepEqual(r, [[null, null, STRONG, null, STRONG, null], ['fable', 'fable']]);
});

test('a round given to the stronger model runs on it and signs its facts with it; the others and the lead do not', () => {
  const r = python(`seen = []
class Box:
    def __init__(self, api, c, r, opts, *a): self.opts, self.deadline, self.role = opts, a[-1], "worker"; seen.append([opts.model, opts.model_used, oq.workers_name(opts)])
    def flush(self, force=False): pass
def stop(*a): raise KeyboardInterrupt
oq.ProverToolbox, oq.questions_text = Box, stop
opts = argparse.Namespace(provider="claude", model="opus", model_used="${LIGHT}", strong_model="fable", strong_used="${STRONG}", workers=1, round_seconds=60, lead_seconds=60)
for x in ({"kind": "worker", "escalation": "stuck", "ai_model": "${STRONG}"}, {"kind": "worker", "escalation": None, "ai_model": "${LIGHT}"}, {"kind": "worker"}, {"kind": "lead"}):
    try: oq.prover_round(None, {"id": 1}, {"id": 7, "lane": 0, **x}, opts)
    except KeyboardInterrupt: pass
print(json.dumps([seen, opts.model, oq.workers_brief(opts), oq.round_said({"escalation": "stuck", "ai_model": "${STRONG}"}), oq.round_said({})]))`);
  const both = `${LIGHT}, then ${STRONG}`;
  assert.deepEqual(r[0], [[STRONG, STRONG, STRONG], ['opus', LIGHT, both], ['opus', LIGHT, both], ['opus', LIGHT, both]]);
  assert.equal(r[1], 'opus', 'the run keeps its own options');
  assert.deepEqual(r[2], { model: LIGHT, stronger_model: STRONG });
  assert.match(r[3], /stronger model: an earlier round left this lane unfinished/);
  assert.equal(r[4], '');
});

// 22 December 2026, round 368: a lead was cut at 30 minutes while it wrote its plan, all of it was lost, and it had not been told how long
// it had. The lead of round 364 also gave its workers their own proofs to check, whose verdict cannot count.
test('a periodic lead has more time than a worker, is told how long, and reads who works for it', () => {
  const r = python(`got = []
class Box:
    facts, notes = {}, []
    def __init__(self, *a): self.role = "worker"
    def closest(self, n): return []
    def saw(self, *a): pass
    def waiting_instructions(self): return []
    def flush(self, force=False): pass
oq.ProverToolbox, oq.questions_text, oq.prover_problem = Box, (lambda *a: ""), (lambda *a: "")
def ai(provider, prompt, schema, folder, model, web, timeout, **kw):
    got.extend([timeout, prompt, schema["properties"]["lanes"]["items"], json.loads((folder / "lead.json").read_text())["workers"]]); raise KeyboardInterrupt
oq.run_ai = ai
class Api:
    def get(self, p): return {"recent_rounds": []}
opts = argparse.Namespace(provider="claude", model="opus", model_used="${LIGHT}", lead_model="fable", strong_model="fable", strong_used="${STRONG}", workers=1, round_seconds=1800, lead_seconds=3600)
try: oq.prover_round(Api(), {"id": 1}, {"id": 7, "kind": "lead", "lane": None}, opts)
except KeyboardInterrupt: pass
print(json.dumps(got))`);
  assert.equal(r[0], 2700);
  assert.match(r[1], /within 45 minutes/);
  assert.match(r[1], /never give a lane that asks the workers to check facts their own\s+model wrote/);
  assert.ok(r[2].required.includes('hard'));
  assert.deepEqual(r[3], { model: LIGHT, stronger_model: STRONG });
});

test('adaptive is the default of the lead too; a chosen model, its usual one included, writes every plan, also after a restart', () => {
  const r = python(`${ASTRA}${OPUS55}pick = lambda s: [s["lead_model"], s["strong_lead_model"]]
d, chosen = oq.prover_settings("claude"), oq.prover_settings("claude", {"lead_model": "sonnet"})
saved = {**d, "lead_model": "claude-opus-5-6"}
out = [pick(d), pick(oq.prover_settings("codex")), pick(chosen), pick(oq.prover_settings("claude", chosen)), pick(oq.prover_settings("claude", saved)), pick(oq.prover_settings("claude", {"lead_model": "opus", "model": "fable"})), pick(oq.prover_settings("claude", {"lead_model": "adaptive"}))]
posts = []
class Api:
    def post(self, p, body): posts.append([body.get("strong_model"), body.get("strong_lead_model")]); return {}
asked = []
oq.resolve_prover_model = lambda provider, model: asked.append(model) or "${STRONG}"
for strong, lead in (("fable", "fable"), (None, "fable"), ("fable", None)):
    opts = types.SimpleNamespace(provider="claude", model="opus", lead_model="opus", model_used="${LIGHT}", lead_model_used="${LIGHT}", strong_model=strong, strong_lead_model=lead)
    oq.claim_round(Api(), 1, opts, False)
    posts[-1].append(oq.workers_name(opts))
print(json.dumps([out, posts, asked]))`);
  assert.deepEqual(r[0], [['opus', 'fable'], ['gpt-6.1-sol', 'gpt-6.2-astra'], ['sonnet', null], ['sonnet', null], ['claude-opus-5-6', 'fable'], ['opus', null], ['opus', 'fable']], 'Opus chosen for the lead writes every plan');
  assert.equal(r[2].length, 3, 'the same model is asked for once, not once for each role');
  assert.deepEqual(r[1], [[STRONG, STRONG, `${LIGHT}, then ${STRONG}`], [null, STRONG, LIGHT], [STRONG, null, `${LIGHT}, then ${STRONG}`]], 'the lead’s stronger model is not named as a worker');
});

test('the lead round of a stalled search runs on the stronger model and is told so; every prompt starts with its context', () => {
  const r = python(`got = []
class Box:
    facts, notes = {}, []
    def __init__(self, *a): pass
    def closest(self, n): return []
    def saw(self, *a): pass
    def waiting_instructions(self): return []
    def flush(self, force=False): pass
oq.ProverToolbox, oq.questions_text, oq.prover_problem = Box, (lambda *a: ""), (lambda *a: "")
oq.ask_adviser = lambda *a: None  # tests/prover-adviser.test.mjs
def ai(provider, prompt, schema, folder, model, web, timeout, **kw):
    got.append([model, oq.PROVER_STALLED in prompt, prompt.startswith("Context: this is research in pure mathematics"), prompt.rstrip().endswith("to begin.")]); raise KeyboardInterrupt
oq.run_ai = ai
class Api:
    def get(self, p): return {"recent_rounds": []}
opts = argparse.Namespace(provider="claude", model="opus", model_used="${LIGHT}", lead_model="opus", lead_model_used="${LIGHT}", strong_model=None, workers=1, round_seconds=1800, lead_seconds=3600)
for x in ({"escalation": "stalled", "ai_model": "${STRONG}"}, {"escalation": None, "ai_model": "${LIGHT}"}):
    try: oq.prover_round(Api(), {"id": 1}, {"id": 7, "kind": "lead", "lane": None, **x}, opts)
    except KeyboardInterrupt: pass
print(json.dumps([got, opts.lead_model, oq.round_said({"escalation": "stalled", "ai_model": "${STRONG}"}), oq.build_prompt({"kind": "consolidate"})[:50]]))`);
  assert.deepEqual(r[0], [[STRONG, true, true, true], ['opus', false, true, true]]);
  assert.equal(r[1], 'opus', 'the run keeps its own lead');
  assert.match(r[2], /the last two plans saw no substantial progress/);
  assert.match(r[3], /^Context: this is research in pure mathematics/);
});

test('a lead saved as Opus before it was adaptive follows the default; chosen since, it stays', () => {
  const r = python(`out = []
for saved in ({"lead_model": "opus", "adaptive": True}, {"lead_model": "opus", "adaptive": True, "adaptive_lead": True}, {"lead_model": "sonnet", "adaptive": True}, {"adaptive": True, "adaptive_lead": True}):
    oq.save_prefs(prover_models={"claude": saved})
    out.append(oq.saved_prover_models("claude"))
print(json.dumps(out))`);
  assert.deepEqual(r, [{}, { lead_model: 'opus' }, { lead_model: 'sonnet' }, {}]);
});
