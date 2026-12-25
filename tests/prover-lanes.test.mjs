// A plan of a proof search lasts 30 minutes and a round about ten: its lanes are worked more than once. On 22 December 2026 rounds 335,
// 347 and 352 were given a lane that an earlier round of the same plan had finished, and nothing told them so. A worker now says that its
// lane is finished, the platform hands it out no more, and a worker reads what earlier rounds did on its lane.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { planModel } from '../public/assets/js/questions-model.js';

let app, owner, key;
before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097');
  key = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'Research client' })).data.token };
});
after(() => app?.stop());

const post = (p, body) => app.call(key, 'POST', p, body);
const campaign = async (goal) => { // a project each: the same project would give the same search
  const pid = (await app.call(owner, 'POST', '/api/projects', { title: goal })).data.id;
  return (await post(`/api/projects/${pid}/prover/campaigns`, { goal })).data;
};
const claim = async (c) => (await post(`/api/prover/campaigns/${c.id}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-5' })).data;
const end = (r, body = {}) => post(`/api/prover/rounds/${r.id}/finish`, { seconds: 1, summary: 'Worked.', ...body });
const plan = async (r, titles) => assert.equal((await post(`/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', lanes: titles.map((t) => ({ title: t.replace('!', ''), task: `Do ${t}.`, hard: t.endsWith('!') })) })).status, 200);
const done = (r, p, report = 'Settled by fact 1.') => post(`/api/prover/rounds/${r.id}/lane-done`, { plan: p, report });

test('a finished lane is not handed out again, and the lead plans anew when all are finished', async () => {
  const c = await campaign('Lanes that finish');
  const lead = (await claim(c)).round;
  await plan(lead, ['A', 'B']);
  assert.equal((await done(lead, lead.id)).status, 409, 'a lead has no lane');
  await end(lead);

  const a = await claim(c);
  assert.equal(a.round.lane_task.title, 'A');
  assert.equal(a.campaign.guidance.round, lead.id, 'the worker knows which plan it works under');
  assert.equal((await done(a.round, lead.id, ' ')).status, 422, 'an outcome is needed');
  assert.equal((await done(a.round, lead.id - 1)).status, 409, 'not on another plan');
  const said = await done(a.round, lead.id);
  assert.deepEqual([said.status, said.data.open_lanes], [200, 1]);
  assert.equal((await done(a.round, lead.id, 'Something else.')).status, 200, 'said twice is no error');
  await end(a.round);

  const b = (await claim(c)).round;
  assert.equal(b.lane_task.title, 'B');
  await end(b);
  const b2 = (await claim(c)).round;
  assert.equal(b2.lane_task.title, 'B', 'the unfinished lane goes on; the finished one is not given again');
  assert.equal((await done(b2, lead.id)).data.open_lanes, 0);
  await end(b2);

  const shown = (await app.call(key, 'GET', `/api/prover/campaigns/${c.id}`)).data;
  assert.equal(shown.guidance.lanes[0].done.report, 'Settled by fact 1.', 'the first report stays');
  assert.equal(shown.guidance.lanes[0].done.round, a.round.id);
  assert.ok(planModel({ guidance: shown.guidance }).otherLanes[0].done, 'the page of the plan shows it');

  const next = (await claim(c)).round;
  assert.equal(next.kind, 'lead', 'every lane is finished: the lead does not wait for the 30 minutes');
  await plan(next, ['C']);
  assert.equal((await done(b2, lead.id)).status, 409, 'a round that is over says nothing');
  await end(next);
  assert.equal((await claim(c)).round.lane_task.done, undefined, 'a new plan starts with unfinished lanes');
});

test('a lead that fails when every lane is finished does not keep the workers from their rounds', async () => {
  const c = await campaign('A lead that fails');
  const lead = (await claim(c)).round; await plan(lead, ['A']); await end(lead);
  const w = (await claim(c)).round; await done(w, lead.id); await end(w);
  const failed = (await claim(c)).round;
  assert.equal(failed.kind, 'lead');
  await end(failed, { error: 'The AI gave no answer.' });
  const after = (await claim(c)).round;
  assert.equal(after.kind, 'worker', 'no lead after lead');
  assert.equal(after.lane_task.done.report, 'Settled by fact 1.', 'it is told the lane is finished');
});

test('a report that arrives after a new plan leaves its lanes alone', async () => {
  const c = await campaign('A plan that changes');
  const lead = (await claim(c)).round; await plan(lead, ['A']);
  await end(lead);
  const w = (await claim(c)).round;
  const old = spawnSync('python3', ['-c', 'import sqlite3, sys; d = sqlite3.connect(sys.argv[1], timeout=10); d.execute("UPDATE prover_campaigns SET lead_at = ? WHERE id = ?", ("2020-01-01 00:00:00", int(sys.argv[2]))); d.commit()', path.join(app.dir, 'storage/t.sqlite'), String(c.id)], { encoding: 'utf8' });
  assert.equal(old.status, 0, old.stderr);
  const second = (await claim(c)).round;
  assert.equal(second.kind, 'lead');
  await plan(second, ['New']);
  assert.equal((await done(w, lead.id)).status, 409);
  assert.equal((await app.call(key, 'GET', `/api/prover/campaigns/${c.id}`)).data.guidance.lanes[0].done, undefined);
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-lanes-'));
const python = (code) => {
  const r = spawnSync('python3', ['-c', 'import importlib.util, json, sys, pathlib, time\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n' + code, path.resolve('client/oq.py')],
    { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c') }, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
};

test('a worker reads what earlier rounds of the same plan did on its lane, and nothing of other lanes or plans', () => {
  const [again, first, over] = python(`
box = type("B", (), {"question": None, "notation": [], "role": "worker"})()
oq.closest_text = lambda b: ""
rounds = [{"id": i, "kind": k, "lane": l, "status": s, "facts": 2, "ai_model": "opus", "summary_text": t} for i, k, l, s, t in [
  (9, "worker", 0, "done", "OLD PLAN"), (10, "lead", None, "done", "THE LEAD"), (11, "worker", 0, "done", "FIRST ROUND"), (12, "worker", 1, "done", "OTHER LANE"),
  (13, "worker", 0, "failed", "FAILED ROUND"), (14, "worker", 0, "running", None)]]
lane = {"title": "A", "task": "Do A."}
c = {"id": 1, "project_id": 1, "guidance": {"round": 10, "summary": "S", "lanes": [lane]}, "recent_rounds": rounds}
text = lambda n, l, t: oq.prover_problem(c, box, {"id": n, "lane": l, "lane_task": t})
print(json.dumps([text(14, 0, lane), text(11, 0, lane), text(14, 0, {**lane, "done": {"report": "ALL SETTLED"}})]))`);
  assert.match(again, /Earlier rounds on your lane[\s\S]*Round 11 \(opus, 2 facts\): FIRST ROUND/);
  assert.doesNotMatch(again, /OLD PLAN|THE LEAD|OTHER LANE|FAILED ROUND|reported finished/);
  assert.doesNotMatch(first, /Earlier rounds/);
  assert.match(over, /reported finished: ALL SETTLED[\s\S]*Do not redo it/);
});

// On 23 December 2026 round 391 proved fact 12358 on one lane, and round 392, on the other lane of the same plan, spent its time proving
// it again (12359): PROBLEM.md and guidance_read told a worker of its own lane only.
test('a worker is told of the facts every lane proved since the plan, at its start and while it works', () => {
  const [start, alone, noPlan, many, live, quiet, down, seen] = python(`
class Api:
    notes, down = [], False
    def get(self, p):
        if "/proving-context" in p: return {"facts": [], "notation": []}
        if self.down and "/notes" in p: raise oq.ApiError(503, "Busy.")
        if "/notes" in p: return {"notes": []}
        return {"status": "active", "guidance": {"round": 10, "summary": "S", "lanes": [{"title": "A", "task": "T"}]}}
    def post(self, p, body): return {"ok": True}
oq.closest_text = lambda b: ""
note = lambda i, r, f, k="conclusion": {"id": i, "round_id": r, "kind": k, "claim": "C", "evidence": "", "fact_id": f}
fact = lambda i, usable=True: {"id": i, "label": f"l{i}", "title": f"TITLE {i}", "kind": "lemma", "status": "unchecked", "usable": usable, "statement": "word " * 400, "deps": []}
def box(notes, facts, plan=10):
    b = oq.ProverToolbox(Api(), {"id": 1, "project_id": 1, "guidance": {"round": plan, "summary": "S"} if plan else None}, {"id": 14, "kind": "worker", "lane": 1}, type("O", (), {})(), pathlib.Path("."), "worker", time.time() + 600)
    b.notes, b.facts, b.loaded = notes, {f["id"]: f for f in facts}, time.time()
    return b
notes = [note(1, 9, 100), note(2, 11, 101), note(3, 12, 102, "plan"), note(4, 12, 103), note(5, 14, 104), note(6, 12, 105), note(7, 12, None)]
facts = [fact(i) for i in (100, 101, 102, 104)] + [fact(103, False)]  # 105 was retracted since
text = lambda b: oq.prover_problem(b.campaign, b, {"id": 14, "lane": 1, "lane_task": {"title": "B", "task": "Do B."}})
b = box(notes, facts)
start = text(b)
live = b.tool_guidance_read()
seen = [sorted(b.consulted["given"]), sorted(b.consulted["shown"])]
lots = box([note(i, 11, 1000 + i) for i in range(1, 41)], [fact(1000 + i) for i in range(1, 41)])
b2 = box(notes, facts); b2.loaded = 0; b2.api.down = True
print(json.dumps([start, text(box(notes[:1], facts)), text(box(notes, facts, None)), text(lots), live, box([], facts).tool_guidance_read(), b2.tool_guidance_read(), seen]))`);
  assert.match(start, /Facts proved since the lead's plan[\s\S]*103 \(unchecked\): TITLE 103[\s\S]*101 \(unchecked, usable\): TITLE 101/, 'the newest first, with what may be cited');
  assert.doesNotMatch(start, /TITLE 10[0245]/, 'not what is older than the plan, not a fact, its own, or retracted');
  assert.doesNotMatch(alone + noPlan, /proved since the lead/);
  assert.equal((many.match(/TITLE/g) || []).length, 30);
  assert.match(many, /TITLE 1040 [\s\S]*TITLE 1011 /); assert.match(many, /The 30 newest of 40/);
  assert.ok(many.length < 30 * 800, 'long statements are cut');
  assert.deepEqual(live.proved_since_plan, [{ id: 103, title: 'TITLE 103', usable: false }, { id: 101, title: 'TITLE 101', usable: true }]);
  assert.equal(quiet.proved_since_plan, undefined);
  assert.equal(down.summary, 'S', 'the guidance arrives even when the notes cannot be read');
  assert.deepEqual(seen, [[101, 103], [101, 103]], 'the page of the search shows they were taken into account');
});

test('lane_done speaks of the plan the worker last read, and explains every refusal', () => {
  const r = python(`
class Api:
    def __init__(self): self.posts, self.fail, self.round = [], None, 10
    def get(self, p):
        if "/proving-context" in p: return {"facts": [], "notation": []}
        if "/notes" in p: return {"notes": []}
        return {"status": "active", "guidance": {"round": self.round, "lanes": [{"title": "A", "task": "T"}]}}
    def post(self, p, body):
        self.posts.append([p, body])
        if self.fail: raise oq.ApiError(self.fail, "The lead changed the plan meanwhile.")
        return {"ok": True, "open_lanes": 0}
api = Api()
box = oq.ProverToolbox(api, {"id": 1, "project_id": 1, "guidance": {"round": 10}}, {"id": 5, "kind": "worker", "lane": 0}, type("O", (), {})(), pathlib.Path("."), "worker", time.time() + 600)
out = [box.tool_lane_done(" "), box.tool_lane_done("x" * 3000)]
api.fail = 409; out.append(box.tool_lane_done("Done."))
api.fail, api.round = 404, 20; box.tool_guidance_read(); out.append(box.tool_lane_done("Done."))
print(json.dumps([out, [[p, b["plan"], len(b["report"])] for p, b in api.posts], "lane_done" in oq.PROVER_ROLES["worker"], "lane_done" in oq.PROVER_ROLES["lead"]]))`);
  const [[blank, ok, changed, old], posts, worker, lead] = r;
  assert.ok(blank.error);
  assert.equal(ok.saved, true); assert.match(ok.next, /Every lane of this plan is finished/);
  assert.match(changed.error, /guidance_read/);
  assert.match(old.error, /note_add/);
  assert.deepEqual(posts, [['/api/prover/rounds/5/lane-done', 10, 2000], ['/api/prover/rounds/5/lane-done', 10, 5], ['/api/prover/rounds/5/lane-done', 20, 5]]);
  assert.deepEqual([worker, lead], [true, false]);
});

test('a round asks for the earlier ones on its lane, and goes on when they cannot be read', () => {
  const r = python(`
import types
seen = []
class Box:
    def __init__(self, *a): self.deadline, self.role = a[-1], "worker"
    def flush(self, force=False): pass
def problem(c, box, round_): seen.append([r["id"] for r in c.get("recent_rounds") or []]); raise KeyboardInterrupt
oq.ProverToolbox, oq.questions_text, oq.prover_problem = Box, (lambda *a: ""), problem
class Api:
    down = False
    def get(self, p):
        if self.down: raise oq.ApiError(503, "Busy.")
        return {"recent_rounds": [{"id": 3}]}
opts = types.SimpleNamespace(provider="claude", model="opus", workers=1, round_seconds=60, lead_seconds=60)
for down in (False, True):
    Api.down = down
    try: oq.prover_round(Api(), {"id": 1}, {"id": 7, "kind": "worker", "lane": 0}, opts)
    except KeyboardInterrupt: pass
print(json.dumps(seen))`);
  assert.deepEqual(r, [[3], []]);
});

// 25 December 2026: both searches gave the main obstacle of a new plan last, because an earlier plan's lane of the same number had just been worked.
test('a new plan starts with its main obstacle, whatever the lanes of the plan before', async () => {
  const c = await campaign('Lanes of two plans');
  const first = (await claim(c)).round;
  await plan(first, ['A']);
  await end(first);
  const a = (await claim(c)).round;
  assert.equal((await done(a, first.id)).data.open_lanes, 0);
  await end(a);

  const lead = (await claim(c)).round;
  assert.equal(lead.kind, 'lead');
  const early = (await claim(c)).round; // it works on the old plan, although it began after the lead's round
  assert.equal(early.lane, 0);
  await new Promise((ok) => setTimeout(ok, 1100)); // times are in seconds
  await plan(lead, ['Main!', 'B', 'C']);
  await end(lead);
  const got = [];
  for (let i = 0; i < 4; i++) got.push((await claim(c)).round);
  assert.deepEqual(got.slice(0, 3).map((x) => x.lane_task.title), ['Main', 'B', 'C']);
  for (const x of [early, ...got]) await end(x);

  const again = (await claim(c)).round;
  assert.equal(again.lane_task.title, 'B', 'then the lane worked least recently: the main obstacle had the fourth round');
});

test('the main obstacle goes first wherever the lead lists it', async () => {
  const c = await campaign('The order of the lanes');
  const lead = (await claim(c)).round;
  await plan(lead, ['A', 'Main!', 'B']);
  await end(lead);
  assert.deepEqual([(await claim(c)).round.lane_task.title, (await claim(c)).round.lane_task.title, (await claim(c)).round.lane_task.title], ['Main', 'A', 'B']);
});

// MySQL refuses a date compared with '', and the tests run on SQLite, which does not: the source is read instead.
test('the rounds under a plan are never compared with an empty date', () => {
  const src = fs.readFileSync(new URL('../src/Controllers/ProverController.php', import.meta.url), 'utf8');
  const since = src.slice(src.indexOf('function since('), src.indexOf('function escalation('));
  const code = `$f = function (array $plan, string $mode): array ${since.slice(since.indexOf('{'), since.indexOf('\n    }') + 6)}; echo json_encode([$f([], 'periodic'), $f(['round' => 3, 'at' => '2026-12-25 16:00:00'], 'continuous'), $f(['round' => 3, 'at' => '2026-12-25 16:00:00'], 'periodic')]);`;
  const r = spawnSync('php', ['-r', code], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(r.stdout || '[]'), [[0, '1970-01-01 00:00:00'], [3, '1970-01-01 00:00:00'], [3, '2026-12-25 16:00:00']], r.stderr);
});
