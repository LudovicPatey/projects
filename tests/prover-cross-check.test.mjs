// Asked on 30 December 2026: a computer with one AI accepts its own proofs, and several computers work on one search. A client whose AI is
// of another company than a proof's author checks it independently, and no two clients check the same one.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const CLIENT = path.resolve('client/oq.py');
let app, owner, member, gpt, claude, pid, tmp, c, facts;
const keyOf = async (who) => ({ token: (await app.call(who, 'POST', '/api/me/keys', { name: 'k' })).data.token });
const sql = (q) => execFileSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec("PRAGMA busy_timeout = 5000"); $p->exec($argv[2]);', path.join(app.dir, 'storage/t.sqlite'), q]);
const next = async (who, models, client_name = 'x.local (prover)') => app.call(who, 'POST', `/api/prover/campaigns/${c}/checks`, { models, client_name });
const prove = async (who, engine, ai_model, title, verifier, depends_on = []) => {
  let r;
  do { r = (await app.call(who, 'POST', `/api/prover/campaigns/${c}/rounds`, { engine, ai_model, client_name: `${engine}.local (prover)` })).data.round; } while (r.kind !== 'worker');
  const f = await app.call(who, 'POST', `/api/prover/rounds/${r.id}/facts`, { title, statement: `Statement of ${title}`, proof: `A proof of ${title}.`, depends_on, verifier: { model: verifier, report: 'Fine.' } });
  assert.equal(f.status, 201, JSON.stringify(f.data));
  return f.data.id;
};
before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097'); member = await app.signIn('0000-0001-5109-3700');
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Checks' })).data.id;
  await app.call(owner, 'POST', `/api/projects/${pid}/members`, { orcid: '0000-0001-5109-3700' });
  claude = await keyOf(owner); gpt = await keyOf(member);
  const q = (await app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title: 'Q' })).data.id;
  c = (await app.call(claude, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: q, goal: '' })).data.id;
  const a = await prove(gpt, 'codex', 'gpt-6.3-astra', 'a', 'gpt-6.2-sol');
  const b = await prove(gpt, 'codex', 'gpt-6.3-astra', 'b', 'gpt-6.2-sol', [a]);
  const d = await prove(claude, 'claude', 'claude-opus-5-6', 'd', 'claude-opus-5-6');
  const e = await prove(claude, 'claude', 'claude-opus-5-6', 'e', 'gpt-6.2-sol'); // independent already
  facts = { a, b, d, e };
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-cross-'));
});
after(() => { app?.stop(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

test('each fact goes once, to an AI of another company, the one most rests on first', async () => {
  assert.equal((await next(gpt, [])).status, 422);
  assert.equal((await next(owner, ['claude-opus-5-6'])).status, 403, 'only a client asks');
  const outside = await keyOf(await app.signIn('0000-0002-9079-593X'));
  assert.ok([403, 404].includes((await next(outside, ['claude-opus-5-6'])).status));

  const [x, y] = await Promise.all([next(claude, ['claude-opus-5-6'], 'one'), next(claude, ['claude-opus-5-6'], 'two')]);
  assert.equal(x.status, 200, JSON.stringify(x.data));
  assert.deepEqual([x, y].map((r) => r.data.check.fact_id).sort(), [facts.a, facts.b], 'two clients at once get two facts');
  assert.equal(x.data.check.written_by, 'gpt-6.3-astra');
  assert.equal((await next(claude, ['claude-opus-5-6'])).data.check, null, 'never its own company\'s proofs');
  const both = (await next(gpt, ['claude-opus-5-6', 'gpt-6.2-sol'])).data.check;
  assert.deepEqual([both.fact_id, both.ai_model], [facts.d, 'gpt-6.2-sol'], 'a client with two AIs is told which one checks');
  assert.equal((await next(gpt, ['gpt-6.2-sol'])).data.check, null, 'a fact checked independently is left alone');

  sql("UPDATE prover_checks SET created_at = '2026-01-01 00:00:00'");
  assert.equal((await next(claude, ['claude-opus-5-6'])).data.check.fact_id, facts.a, 'a check that was never recorded is given again, the fact others rely on first');
  sql("UPDATE prover_checks SET created_at = '2026-01-01 00:00:00'");
  assert.equal((await next(claude, ['claude-opus-5-6'])).data.check.fact_id, facts.b, 'but not for ever');
  sql('DELETE FROM prover_checks');
  await app.call(owner, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'review', source_type: 'fact', source_id: facts.a });
  assert.equal((await next(claude, ['claude-opus-5-6'])).data.check.fact_id, facts.b, 'a review already asked for is not made twice');
  sql("DELETE FROM prover_checks"); sql("UPDATE ai_tasks SET status = 'cancelled'");
});

const python = (body, key) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'c-'));
  const out = execFileSync('python3', ['-c', `
import importlib.util, json, sys, types
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
api = oq.Api("${app.base}", "${key.token}")
campaign = api.get("/api/prover/campaigns/${c}")
asked, said = [], []
verdict = {"verdict": "correct", "report": "Read line by line.", "repair_hints": "", "relies_on": []}
def run_ai(provider, prompt, schema, folder, model, web, timeout, **kw):
    asked.append([provider, model, json.loads((folder / "claim.json").read_text())["statement"]]); return dict(verdict), model, 3
oq.run_ai = run_ai
oq.verifier_model_for = lambda p: {"claude": "claude-opus-5-6", "codex": "gpt-6.2-sol"}[p]
opts = types.SimpleNamespace(provider="claude", verifier="claude", verifier_model="claude-opus-5-6", verify_timeout=60, should_stop=lambda: False)
def after_round(**kw):
    box = oq.ProverToolbox(api, campaign, {"id": 0, "kind": "worker"}, types.SimpleNamespace(**{**vars(opts), **kw}), None)
    oq.cross_checks(api, {"id": 0, "kind": "worker", "box": box}, box.opts, said.append)
${body}`, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: dir } });
  return JSON.parse(out.trim().split('\n').pop());
};
const fact = async (id) => (await app.call(owner, 'GET', `/api/facts/${id}`)).data;

test('after a round, the client checks proofs of the other computer and records each check on its fact', async () => {
  const v = python(`
after_round(should_stop=lambda: True); after_round(may_check=lambda: False); quiet = len(asked)
after_round(); after_round()
print(json.dumps([quiet, asked, said]))`, claude);
  assert.equal(v[0], 0, 'not once the run is stopped, nor over its limits');
  assert.deepEqual(v[1], [['claude', 'claude-opus-5-6', 'Statement of a'], ['claude', 'claude-opus-5-6', 'Statement of b']], 'each once, by the other company');
  assert.match(v[2][0], /^Fact \d+, by gpt-6\.3-astra, was checked independently by Claude: the proof is correct\.$/);
  const f = await fact(facts.a);
  const r = f.reviews.find((x) => x.ai_model === 'claude-opus-5-6');
  assert.equal(r.verdict, 'correct'); assert.equal(r.revision_no, 1);
  assert.match(r.body_html, /another company than its author.*Read line by line/s);
});

test('one reader who is mistaken does not take a good fact, and all that rests on it, from the search', async () => {
  const v = python(`
opts.provider = opts.verifier = "codex"; opts.verifier_model = "gpt-6.2-sol"
def run_ai(provider, prompt, schema, folder, model, web, timeout, **kw):
    claim = json.loads((folder / "claim.json").read_text()); asked.append(claim.get("objection"))
    return ({**verdict, "report": "Step 2 is standard."} if claim.get("objection") else {**verdict, "verdict": "wrong", "report": "Step 2 fails."}), model, 3
oq.run_ai = run_ai; after_round(); print(json.dumps([asked, said]))`, gpt);
  assert.deepEqual(v[0], [null, 'Step 2 fails.']); assert.match(v[1][0], /the proof is correct/);
  const f = await fact(facts.d); const r = f.reviews.find((x) => x.ai_model === 'gpt-6.2-sol');
  assert.equal(r.verdict, 'correct'); assert.match(r.body_html, /Step 2 is standard.*Step 2 fails/s, 'both readings are kept on the fact');
  sql(`DELETE FROM fact_reviews WHERE fact_id = ${facts.d} AND ai_model = 'gpt-6.2-sol'`); sql('DELETE FROM prover_checks');
  await app.call(owner, 'PATCH', `/api/projects/${pid}`, { title: 'Checks' });
});

test('a gap found this way disputes the fact, and a check that fails does not fail the round', async () => {
  const v = python(`
opts.provider = opts.verifier = "codex"; opts.verifier_model = "gpt-6.2-sol"
def broken(*a, **k): raise RuntimeError("the tool broke")
ok = oq.run_ai; oq.run_ai = broken; after_round()
class Old:
    url = "x"
    def __getattr__(self, k): return getattr(api, k)
    def post(self, *a, **k): raise oq.ApiError(404, "Not found")
box = oq.ProverToolbox(api, campaign, {"id": 0, "kind": "worker"}, opts, None)
oq.cross_checks(Old(), {"id": 0, "kind": "worker", "box": box}, opts, said.append)
print(json.dumps(said))`, gpt);
  assert.equal(v.length, 1, 'an older platform is no news'); assert.match(v[0], /could not be made: the tool broke/);
  sql('DELETE FROM prover_checks');
  const w = python(`
opts.provider = opts.verifier = "codex"; opts.verifier_model = "gpt-6.2-sol"
verdict.update(verdict="wrong", report="Step 2 fails.")
after_round(); print(json.dumps([said, asked]))`, gpt);
  assert.match(w[0][0], /has a gap, and the fact is now disputed/);
  assert.equal(w[1].length, 2, 'only once a second reading confirmed it');
  assert.match((await fact(facts.d)).status, /disputed/);
});

// On 30 December 2026, 29 of 49 facts checked this way were disputed, nearly all for a matter of writing (a textbook result without a
// citation, colours numbered from 1, a flaw in a parenthesis), and with them the facts that rest on them.
test('the second reading refuses a proof only for a defect of substance; the first check of a new proof stays strict', () => {
  const source = fs.readFileSync(path.resolve('client/oq.py'), 'utf8');
  const said = (name) => source.split(`${name} = ""${'"'}`)[1].split('""' + '"')[0].replace(/\s+/g, ' ');
  const second = said('PROVER_OBJECTION'); const first = said('PROVER_VERIFIER');
  assert.match(second, /"wrong" only for a defect of substance/); assert.match(second, /false, doubtful, misused/); assert.match(second, /needs an idea/); assert.match(second, /false as it is written, even by a slip/);
  assert.match(second, /only uncited.*undefined whose meaning is clear.*numbered from 1.*on which nothing rests/); assert.match(second, /"correct": list each in "report"/);
  assert.match(first, /nor standard undergraduate mathematics is a gap/);
});

// 30 December 2026: under load the web server of the live site answered several requests in a row with an error, some after the work was
// recorded. The client sent a verified proof once only: minutes of two AIs were lost, or the agent proved and recorded it again.
test('a verified proof whose request fails is sent again, and recorded once', async () => {
  const n = async () => (await app.call(owner, 'GET', `/api/projects/${pid}/facts`)).data.facts.filter((f) => ['Kept', 'Cited kept'].includes(f.title)).length;
  const v = python(`
r = api.post("/api/prover/campaigns/${c}/rounds", {"engine": "claude", "ai_model": "claude-opus-5-6", "client_name": "z (prover)", "offer_lead": False})["round"]
box = oq.ProverToolbox(api, campaign, r, types.SimpleNamespace(**{**vars(opts), "model_used": "claude-opus-5-6", "on_fact": None}), None)
real, tries, waited = api.post, [], []
oq.time = types.SimpleNamespace(**{**vars(oq.time), "sleep": waited.append})
def failing(path, body=None):
    tries.append(path.split("/")[-1])
    k = tries.count(tries[-1])
    if tries[-1] in ("facts", "cited", "reviews"):
        if k == 1: raise oq.ApiError(500, "HTTP 500")                       # never arrived
        if k == 2: real(path, body); raise oq.ApiError(0, "cut")           # recorded, and the answer was lost
    return real(path, body)
api.post = failing
one = box.tool_fact_submit("Kept", "For every natural number n, n equals n.", "Clear: equality on the natural numbers is reflexive by its very definition, so n equals n for each n.")
oq.run_ai = lambda provider, prompt, schema, folder, model, *a, **kw: ({"verdict": "confirmed", "explanation": "Theorem 1."}, model, 3)
two = box.tool_cite_result("Cited kept", "Two is two.", {"title": "A book"}, "Two is two.", True)
box.record_check({"id": ${facts.d}, "current_revision": 1}, {"verdict": "correct", "report": "ok"}, "gpt-6.1-sol", 1)
sent = list(tries)
def refused(path, body=None): tries.append("no"); raise oq.ApiError(422, "no")
api.post = refused
try: box.send("/x", {})
except oq.ApiError as e: last = [e.status, tries.count("no")]
print(json.dumps([one.get("accepted"), one.get("fact_id"), two.get("fact_id"), sent, waited[:2], last]))`, claude);
  assert.equal(v[0], true); assert.ok(v[1] && v[2]);
  for (const what of ['facts', 'cited', 'reviews']) assert.equal(v[3].filter((x) => x === what).length, 3, what);
  assert.deepEqual(v[4], [1, 3]); assert.deepEqual(v[5], [422, 1], 'a refusal is not sent again');
  assert.equal(await n(), 2, 'each once');
  assert.equal((await fact(facts.d)).reviews.filter((r) => r.ai_model === 'gpt-6.1-sol').length, 1);
});

test('a proof a search is checking at this moment is not reported as stuck', async () => {
  sql('DELETE FROM prover_checks');
  const f = await prove(gpt, 'codex', 'gpt-6.3-astra', 'being read', 'gpt-6.2-sol');
  const stuck = async () => (await app.call(owner, 'GET', `/api/projects/${pid}/health`)).data.stuck.filter((x) => x.kind === 'proof_review' && x.fact_id === f).length;
  let check;
  do { check = (await next(claude, ['claude-opus-5-6'])).data.check; } while (check && check.fact_id !== f);
  assert.equal(check?.fact_id, f);
  assert.equal(await stuck(), 0);
});
