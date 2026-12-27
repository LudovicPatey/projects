// Several proof searches at the same time, each on one question with its own state, stop and conversation, and several agents of the
// work loop (asked on 24 December 2026). The engine is exercised in Python on a throwaway settings folder, without an AI or a platform.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { clientLines } from '../public/assets/js/ai-model.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-several-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const ui = fs.readFileSync('client/oq.py', 'utf8');
let dirs = 0;
const python = (code, dir = path.join(tmp, `c${dirs++}`)) => {
  fs.mkdirSync(dir, { recursive: true });
  const r = spawnSync('python3', ['-B', '-c', `import argparse, collections, importlib.util, json, sys, threading, time
spec = importlib.util.spec_from_file_location("oq", "client/oq.py"); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
def until(f, seconds=8):
    end = time.time() + seconds
    while not f() and time.time() < end: time.sleep(0.01)
    return f()
${code}`], { encoding: 'utf8', timeout: 60000, env: { ...process.env, OQ_CONFIG_DIR: dir, OQ_RESTART_WAIT: '0.2' } });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').at(-1));
};
// Everything a start checks outside the runs themselves: the platform, the sign-in, the models and the limits.
const FAKE = `
class Api:
    url, key = "http://x.test", "k"
    def get(self, p): return {"id": 1, "project_id": 1, "title": f"Title {p.rsplit('/', 1)[1]}"}
    def post(self, p, b=None, **k): return {}
oq.connect = lambda: (Api(), {})
oq.shutil.which = lambda n: "/bin/" + n
oq.tool_signed_in = lambda *a, **k: True
oq.prover_accepted = lambda p: True
oq.require_prover_api = lambda api: None
oq.prover_settings = lambda *a, **k: {"model": "m", "lead_model": "l", "lead_effort": "high", "worker_effort": "high", "strong_model": None}
oq.billing_problem = lambda *a: None
oq.danus_block = lambda run: None
def execute(self, api):
    while not self.wants_stop():
        self.write(status="running", beat_at=time.time()); time.sleep(0.02)
    self.write(status="stopped", finished_at=time.time(), stop_reason="your request")
oq.DanusRun.execute = execute
RUN = {"project_id": 1, "minutes": 60, "stop_session": 40, "stop_weekly": 40, "on_limit": "resume", "workers": 1}
def tries(f):
    try: f(); return None
    except oq.Stop as e: return str(e)
`;

test('searches on different questions run side by side: each has its state and its stop, and stopping one leaves the others', () => {
  const v = python(`${FAKE}
runs = oq.ProofRuns()
a = runs.start({**RUN, "question_id": 16}); b = runs.start({**RUN, "question_id": 14})
until(lambda: all(r["status"] == "running" for r in runs.public()))
first = [[r["title"], r["question_id"], r["active"]] for r in runs.public()]
runs.get(a).request_stop(); until(lambda: not runs.get(a).alive())
time.sleep(0.1)
print(json.dumps([sorted(first), a != b, runs.get(a).public()["status"], runs.get(b).public()["status"], [r["id"] == b for r in runs.public()], runs.get(a) is runs.get(a)]))
runs.get(b).request_stop()`);
  assert.deepEqual(v, [[['Title 14', 14, true], ['Title 16', 16, true]], true, 'stopped', 'running', [true, false], true]);
});

test('one lead for a question: a second search on it is refused, also from a request of the team, and no trace of it is kept', () => {
  const v = python(`${FAKE}
runs = oq.ProofRuns()
runs.start({**RUN, "question_id": 16})
same = tries(lambda: runs.start({**RUN, "question_id": 16}))
asked = tries(lambda: runs.start({**RUN, "task_id": 5, "request_question": 16}))
elsewhere = tries(lambda: runs.start({**RUN, "question_id": 16, "project_id": 2}))
none = tries(lambda: runs.start(dict(RUN)))
several = tries(lambda: runs.start({**RUN, "question_ids": [3, 4]}))
print(json.dumps([same, asked, elsewhere, none, several, len(runs.public())]))
[r.request_stop() for r in runs.all()]`);
  assert.match(v[0], /already running on this question/); assert.equal(v[1], v[0]);
  assert.match(v[2], /in another project/); assert.match(v[3], /Choose the question/); assert.match(v[4], /works on one question/);
  assert.equal(v[5], 1);
});

test('no more than eight searches at once, and the ended ones kept in the list are bounded', () => {
  const v = python(`${FAKE}
runs = oq.ProofRuns()
for q in range(1, oq.MAX_RUNS + 1): runs.start({**RUN, "question_id": q})
full = tries(lambda: runs.start({**RUN, "question_id": 99}))
one = runs.public()[0]["id"]; alive = tries(lambda: runs.forget(one))
[r.request_stop() for r in runs.all()]; until(lambda: not runs.alive())
for i in range(40):
    r = oq.DanusRun(f"{i:08x}"); r.write(status="stopped", project_id=1, started_at=i)
runs.prune()
kept = runs.public(); runs.forget(kept[0]["id"])
print(json.dumps([full, alive, len(kept), len(runs.public()), min(r["started_at"] for r in kept) >= 10]))`);
  assert.match(v[0], /8 proof searches are already running/); assert.match(v[1], /in progress: stop it first/);
  assert.deepEqual(v.slice(2), [30, 29, true]);
});

// The number of a run comes from the page and names a file: anything else than a number of ours is refused.
test('a run is only reached by its own number', () => {
  const v = python(`${FAKE}
runs = oq.ProofRuns()
print(json.dumps([bool(tries(lambda: runs.get(x))) for x in ["", None, "../config", "abc", "0123456789", "first", "a" * 25]]))`);
  assert.deepEqual(v, [true, true, true, true, true, true, true]);
});

// The clients before this one had a single search, in danus_run.json: it is the first of the list, and goes on after the update.
test('the search in progress under an earlier version goes on, beside new ones, after a restart', () => {
  const dir = path.join(tmp, 'old'); fs.mkdirSync(dir);
  const old = { status: 'running', prover: 'native', engine: 'claude', project_id: 1, question_id: 16, question_ids: [16], minutes: 60, active_seconds: 5, on_limit: 'resume', workers: 1, task_id: 7, started_at: 5, beat_at: 1, facts: [3], fact_count: 1 };
  fs.writeFileSync(path.join(dir, 'danus_run.json'), JSON.stringify(old));
  fs.writeFileSync(path.join(dir, 'proof_run_0123456789.json'), JSON.stringify({ ...old, question_id: 14, question_ids: [14], task_id: 8 }));
  fs.writeFileSync(path.join(dir, 'proof_run_00000000aa.json'), '{"status": "runn'); // cut short by a crash
  const v = python(`${FAKE}
runs = oq.ProofRuns(); runs.resume_after_restart()
until(lambda: [r["status"] for r in runs.public()] == ["running"] * 2)
again = tries(lambda: runs.start({**RUN, "question_id": 16}))
print(json.dumps([sorted([r["id"], r["question_id"], r["status"], r["task_id"]] for r in runs.public()), again]))
[r.request_stop() for r in runs.all()]`, dir);
  assert.deepEqual(v[0], [['0123456789', 14, 'running', 8], ['first', 16, 'running', 7]]);
  assert.match(v[1], /already running on this question/);
});

test('two starts at the same moment on one question make one search', () => {
  const v = python(`${FAKE}
runs, said = oq.ProofRuns(), []
ts = [threading.Thread(target=lambda: said.append(tries(lambda: runs.start({**RUN, "question_id": 16})))) for _ in range(6)]
[t.start() for t in ts]; [t.join() for t in ts]
print(json.dumps([len(runs.alive()), sum(x is None for x in said), len(runs.public())]))
[r.request_stop() for r in runs.all()]`);
  assert.deepEqual(v, [1, 1, 1]);
});

// ----- several agents of the work loop -----
const WORK = `
oq.guard = lambda p: (True, None, None, {**oq.DEFAULT_LIMITS, "kinds": list(oq.KINDS)})
oq.refresh_procedures = lambda api: []
oq.claim_models = lambda o, k: {}
oq.review_models = lambda o: []
class Beat:
    def __init__(self, *a): self.done = threading.Event()
    def start(self): pass
oq.Heartbeat = Beat
class Api:
    url, key = "http://x.test", "k"
    def post_result(self, u, b): done.append(u)
    def post(self, *a, **k): return {}
done, lock, left, inside, peak, claiming, together = [], threading.Lock(), list(range(1, 13)), [0], [0], [0], [0]
def claim(api, opts, body):
    claiming[0] += 1; together[0] = max(together[0], claiming[0]); time.sleep(0.005); claiming[0] -= 1
    with lock: return ({"id": left.pop(0), "kind": "extract", "project_id": 1, "lease": "x", "subject": "S"}, None) if left else (None, None)
oq.claim_task = claim
def process(api, task, opts):
    with lock: inside[0] += 1; peak[0] = max(peak[0], inside[0])
    time.sleep(0.05)
    mine.append(oq.task_now()["id"] == task["id"])
    with lock: inside[0] -= 1
    return {"summary": "ok"}
oq.process = process; mine = []
oq.connect = lambda: (Api(), {})
oq.detect_provider = lambda p: "claude"
opts = lambda: argparse.Namespace(provider="claude", model=None, kinds=list(oq.KINDS), project=None, timeout=60, interval=60, once=False, limit=None, hold=None)
`;

test('several agents take different tasks at the same time, one at a time at the queue, and each knows its own', () => {
  const v = python(`${WORK}
oq.save_limits({"agents": 3})
s = oq.Service(); s.start("claude")
until(lambda: len(done) == 12)
seen = len(oq.RECENT); s.stop()
print(json.dumps([peak[0], together[0], len(set(done)), all(mine), seen, dict(oq.NOW), s.join(5)]))`);
  assert.deepEqual(v, [3, 1, 12, true, 12, {}, true]);
});

test('one agent by default; raising the number adds agents at once, lowering it lets those too many finish their task', () => {
  const v = python(`${WORK}
process_ = oq.process; gate = threading.Event()
def slow(api, task, opts): gate.wait(8); return process_(api, task, opts)
oq.process = slow
s = oq.Service(); s.start("claude"); until(lambda: len(oq.NOW) == 1); time.sleep(0.1)
one = len(oq.NOW)
oq.save_limits({"agents": 4}); s.adjust(); until(lambda: len(oq.NOW) == 4); four = len(oq.NOW)
oq.save_limits({"agents": 2}); s.adjust(); time.sleep(0.05); still = len(oq.NOW)
gate.set(); until(lambda: len(done) >= 6)
alive = until(lambda: sum(t.is_alive() for t in s.threads.values()) == 2)
s.stop(); s.join(5)
bad = []
for n in (0, 9, "many"):
    try: oq.save_limits({"agents": n})
    except (oq.Stop, ValueError) as e: bad.append(n)
print(json.dumps([one, four, still, alive, bad]))`);
  assert.deepEqual(v.slice(0, 4), [1, 4, 4, true]); assert.deepEqual(v[4], [0, 9, 'many']);
});

test('one agent whose task fails neither stops the others nor stays shown as at work', () => {
  const v = python(`${WORK}
ok = oq.process
def some(api, task, opts):
    if task["id"] % 3 == 0: raise RuntimeError("broken")
    return ok(api, task, opts)
oq.process = some
oq.save_limits({"agents": 3})
s = oq.Service(); s.start("claude"); until(lambda: len(oq.RECENT) == 12)
print(json.dumps([len(done), collections.Counter(r["outcome"] for r in oq.RECENT), dict(oq.NOW), dict(oq.HELD)])); s.stop()`);
  assert.deepEqual(v, [8, { done: 8, failed: 4 }, {}, {}]);
});

test('Home offers the number of agents and shows what each does; the Limits page never puts an older number back', () => {
  assert.match(ui, /<select data-agents aria-label="Agents working at the same time"/);
  assert.match(ui, /const\{paused,agents,\.\.\.rest\}=draft;await call\('\/api\/limits',rest\)/);
  assert.match(ui, /if "agents" in b:\n\s+service\.adjust\(\)/);
});

// ----- the platform -----
test('a client with several tasks shows them all, a waiting search beside the work of the others', () => {
  const c = { online: true, working: { id: 1 }, tasks: [{ id: 1, kind: 'extract', subject: 'A' }, { id: 2, kind: 'derive', subject: 'B', waiting: { reason: 'limit', until: null } }, { id: null, kind: 'ask', private: true }] };
  assert.deepEqual(clientLines(c).map((l) => [l.id, l.status.label]), [[1, 'Working'], [2, 'On hold'], [null, 'Working']]);
  assert.match(clientLines(c)[2].status.text, /private conversation/);
  assert.equal(clientLines({ online: true, working: { id: 4, kind: 'extract' } })[0].id, 4, 'a platform from before');
  assert.equal(clientLines({ online: true })[0].status.label, 'Online');
});

// The command line follows the same rules as the page, and refuses before it contacts the platform.
const cli = (...args) => {
  const dir = path.join(tmp, `cli${dirs++}`); fs.mkdirSync(dir, { recursive: true });
  const r = spawnSync('python3', ['-B', 'client/oq.py', ...args], { encoding: 'utf8', timeout: 60000, env: { ...process.env, OQ_CONFIG_DIR: dir, OQ_URL: 'http://127.0.0.1:9', OQ_KEY: 'x' } });
  return { code: r.status, text: r.stdout + r.stderr, dir };
};

test('from the command line, a proof search needs exactly one question', () => {
  const none = cli('prove', 'run', '--project', '1'); assert.notEqual(none.code, 0); assert.match(none.text, /Give the question to work on: --question ID/);
  const two = cli('prove', 'run', '--project', '1', '--question', '4', '--question', '5');
  assert.notEqual(two.code, 0); assert.match(two.text, /works on one question\. Start one for each/); assert.doesNotMatch(two.text, /Traceback/);
});

test('from the command line, the number of agents is saved, shown and kept in range', () => {
  const ok = cli('limits', '--agents', '3'); assert.equal(ok.code, 0, ok.text);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ok.dir, 'limits.json'), 'utf8')).agents, 3);
  assert.match(ok.text, /Agents at the same time[^\n]*3/);
  for (const bad of ['0', '9']) { const r = cli('limits', '--agents', bad); assert.notEqual(r.code, 0, bad); assert.doesNotMatch(r.text, /Traceback/); }
});

// ----- found by the review of 24 December 2026, before the release of 1.27.0 -----

test('a task that lacks something on this computer goes back unharmed, its kind waits, and the agent goes on', () => {
  // A Stop, such as a missing tool to read a PDF, ended the agent for good while Home still said Working. Failing the task instead was
  // no better: with nothing between two attempts, one computer without the tool failed the team's PDFs for good.
  const v = python(`${WORK}
sent, asked = [], []
class Api2(Api):
    def post(self, u, b=None, **k): sent.append(u.rsplit("/", 2)[1:]) if "/tasks/" in u else None; return {}
oq.connect = lambda: (Api2(), {})
def claim(api, opts, body):
    asked.append("extract" in body["kinds"])
    with lock:
        i = next((i for i in left if i > 4 or "extract" in body["kinds"]), None)
        if i is None: return None, None
        left.remove(i); return {"id": i, "kind": "extract" if i <= 4 else "bib", "project_id": 1, "lease": "x"}, None
oq.claim_task = claim; ok = oq.process
def some(api, task, opts):
    if task["kind"] == "extract": raise oq.Stop("Install pdftotext.")
    return ok(api, task, opts)
oq.process = some
s = oq.Service(); s.start("claude"); until(lambda: len(oq.RECENT) == 9, 5)
now = [sum(t.is_alive() for t in s.threads.values()), len(done), sent, [r["outcome"] for r in oq.RECENT if r["summary"] == "Install pdftotext."], asked.count(True)]
s.stop(); s.join(5)
o = opts(); o.kinds = ["extract"]; none = oq.take_task(Api2(), o, "n")[0]
s.start("claude"); print(json.dumps(now + [none, o.hold[0], dict(oq.LACKING) == {} or len(sent) > 1])); s.stop()`);
  assert.deepEqual(v, [1, 8, [['1', 'release']], ['released'], 1, null, 'Install pdftotext.', true]);
});

test('a terminal client that ends gives back the tasks of every agent, even one being claimed', () => {
  // Only Ctrl+C in the first agent did, and it missed a task whose claim had not come back yet: it stayed taken for 15 minutes.
  const v = python(`${WORK}
released = []
class Api2(Api):
    def post(self, u, b=None, **k): released.append(u) if u.endswith("/release") else None; return {}
oq.connect = lambda: (Api2(), {}); oq.update_notice = lambda **k: None; oq.report_state = lambda *a: None
first = threading.Event()
def claim(api, opts, body):
    first.set(); time.sleep(0.5); return {"id": 7, "kind": "extract", "project_id": 1, "lease": "x"}, None
oq.claim_task = claim; oq.process = lambda *a: time.sleep(30)
loop = oq.run_loop
def ends(*a, **k):
    if oq.agent_number() != 1: return loop(*a, **k)
    first.wait(5); raise oq.Stop("This version is refused.")
oq.run_loop = ends; oq.backup_scheduler = lambda: None
try: oq.cmd_run(argparse.Namespace(provider="claude", only=None, name="n", once=False, limit=None, agents=2, model=None, project=None, timeout=60, interval=60))
except oq.Stop as e: released.append(str(e))
print(json.dumps(released), flush=True); oq.os._exit(0)  # the agents left behind would print while Python ends`);
  assert.deepEqual(v, ['/api/ai/tasks/7/release', 'This version is refused.']);
});

test('a task is known to be given back before another agent may claim, so that an exit in between cannot lose it', () => {
  const v = python(`${WORK}
seen = []
real = oq.CLAIMING
class Lock:
    def __enter__(self): real.acquire()
    def __exit__(self, *a): seen.append(dict(oq.HELD) != {}); real.release()
oq.CLAIMING = Lock(); oq.AGENT.n = 1
oq.work_once(Api(), opts(), "n")
print(json.dumps(seen))`);
  assert.deepEqual(v, [true]);
});

test('the daily caps of time and tokens hold for all agents together', () => {
  // Work is counted when a task ends: eight agents that checked the cap at the same moment used eight times what one could.
  const agents = (minutes, tokens, expected) => python(`${WORK}
def started(minutes, tokens, expected, agents=8):
    oq.guard = lambda p: (True, None, None, {**oq.DEFAULT_LIMITS, "minutes_per_day": minutes, "tokens_per_day": tokens, "kinds": list(oq.KINDS)})
    left[:] = range(1, 13); gate = threading.Event(); oq.process = lambda *a: (gate.wait(30), {"summary": "ok"})[1]
    oq.save_limits({"agents": agents}); s = oq.Service(); s.start("claude"); until(lambda: len(oq.NOW) >= expected, 15); time.sleep(0.7)  # a busy computer starts them slowly; then none more may start
    n = len(oq.NOW); s.stop(); gate.set(); s.join(5); return n
print(json.dumps(started(${minutes}, ${tokens}, ${expected})))`);
  assert.deepEqual([agents(30, 0, 1), agents(120, 0, 4), agents(0, 300000, 3), agents(0, 0, 8)], [1, 4, 3, 8]);
  const v = python(`
day = lambda **k: {"tasks": 0, "seconds": 0, "tokens": 0, **k}
oq.NOW[1] = {"started": time.time()}
lim = {"minutes_per_day": 60, "tokens_per_day": 0, "task_minutes": 30}
out = [oq.under_way(lim, day(tasks=11, seconds=600)), oq.under_way(lim, day(tasks=11, seconds=3570)), oq.under_way({**lim, "minutes_per_day": 0}, day()), oq.under_way({"tokens_per_day": 1000000}, day(tasks=2, tokens=850000))]
oq.NOW.clear(); out.append(oq.under_way(lim, day(tasks=10, seconds=3599)))
print(json.dumps(out))`);
  assert.deepEqual(v, [false, true, false, true, false]);
});

test('a search that a restart is about to take up keeps its question and its place in the list', () => {
  // For a minute it looked ended: its question could be given to a new search, and then both ran.
  const v = python(`${FAKE}
oq.DanusRun(oq.FIRST_RUN).write(status="running", project_id=1, question_id=16, on_limit="resume", minutes=60, active_seconds=1, beat_at=1, started_at=1, prover="native")
oq.os.environ["OQ_RESTART_WAIT"] = "1"
runs = oq.ProofRuns(); runs.resume_after_restart()
old = {**runs.get("first").read(), "updated_at": time.time() - 200}; oq.replace_file(runs.get("first").path, json.dumps(old))
meanwhile = [runs.get("first").public()["status"], tries(lambda: runs.start({**RUN, "question_id": 16})), tries(lambda: runs.forget("first"))]
until(lambda: time.time() - runs.get("first").read()["updated_at"] < 1, 4)
print(json.dumps(meanwhile + [len(runs.alive())])); runs.get("first").request_stop()`);
  assert.equal(v[0], 'running'); assert.match(v[1], /already running on this question/); assert.match(v[2], /in progress/); assert.equal(v[3], 1);
});

test('after the computer slept, a live search is neither removed, started again nor interrupted by an update', () => {
  const v = python(`${FAKE}
def execute(self, api):
    while not self.wants_stop(): time.sleep(0.02)
oq.DanusRun.execute = execute
runs = oq.ProofRuns(); a = runs.start({**RUN, "question_id": 16}); run = runs.get(a)
oq.replace_file(run.path, json.dumps({**run.read(), "status": "running", "updated_at": time.time() - 3600}))
out = [run.alive(), tries(lambda: runs.forget(a)), tries(lambda: runs.start({**RUN, "question_id": 16})), oq.update_blocker({}, runs.alive(), False, False)]
print(json.dumps(out)); run.request_stop()`);
  assert.equal(v[0], true); assert.match(v[1], /in progress/); assert.match(v[2], /already running/); assert.match(v[3], /proof search is running/);
});

test('a question kept by a search in a terminal is refused in the app, and a second one in a terminal too', () => {
  const v = python(`${FAKE}
runs = oq.ProofRuns()
with oq.QuestionHold("http://x.test/", 1, [16]):
    said = [tries(lambda: runs.start({**RUN, "question_id": 16})), tries(lambda: oq.QuestionHold("http://x.test", 1, [16]).__enter__())]
    said.append(tries(lambda: oq.cmd_prove(argparse.Namespace(action="run", project=1, question=[16]))))
    other = tries(lambda: runs.start({**RUN, "question_id": 17}))
after = tries(lambda: runs.start({**RUN, "question_id": 16}))
print(json.dumps([said, other, after])); [r.request_stop() for r in runs.all()]`);
  for (const x of v[0]) assert.match(x, /already running on this question/);
  assert.deepEqual(v.slice(1), [null, null]);
});

test('a search of an earlier version on several questions keeps each of them', () => {
  const v = python(`${FAKE}
oq.DanusRun(oq.FIRST_RUN).write(status="running", project_id=1, question_id=16, question_ids=[16, 17], started_at=1)
runs = oq.ProofRuns()
print(json.dumps([tries(lambda: runs.start({**RUN, "question_id": q})) for q in (16, 17, 18)])); [r.request_stop() for r in runs.all()]`);
  assert.match(v[0], /already running/); assert.match(v[1], /already running/); assert.equal(v[2], null);
});

test('a request of the team whose question already has a search goes back to the queue, unharmed', () => {
  // An older platform does not say which question a request is about: it is known only once the request is taken.
  const v = python(`
posts = []
class Api:
    url, key = "http://x.test", "k"
    def get(self, p): return {}
    def post(self, p, b=None, **k):
        posts.append(p.rsplit("/", 1)[1])
        return {"task": {"id": 41, "lease": "L", "source_type": "question", "source_id": 20}} if p.endswith("/claim") else {}
    post_result = post
run = oq.DanusRun("00000000aa"); run.write(status="starting", prover="native", project_id=1, question_id=None, question_ids=[], task_id=41, model="m", engine="claude", workers=1, minutes=60)
with oq.QuestionHold("http://x.test", 1, [20]): run.execute_native(Api())
s = run.read(); print(json.dumps([s["status"], s["stop_reason"], posts, s.get("lease")]))`);
  assert.equal(v[0], 'failed'); assert.match(v[1], /already running on this question/);
  assert.ok(v[2].includes('release') && !v[2].includes('fail') && !v[2].includes('complete'), v[2].join()); assert.equal(v[3], null);
});

test('one project downloading its facts does not stop the tools of the searches whose facts are at hand', () => {
  const v = python(`
class Api:
    url = "http://x.test"
    def get(self, p): return {"notes": []}
reads = []
def box(project, question):
    b = object.__new__(oq.ProverToolbox); b.api, b.campaign = Api(), {"id": 1, "project_id": project, "question_id": question}
    b.loaded, b.last_note, b.notes = 0, 0, []
    def read(base, q, old):
        reads.append(project); time.sleep(1.5 if project == 2 else 0); return {1: {"id": 1}}, []
    b.read_facts = read; return b
box(1, 5).refresh()
slow = threading.Thread(target=lambda: box(2, 9).refresh()); slow.start(); time.sleep(0.2)
t = time.time(); box(1, 6).refresh(); waited = time.time() - t; slow.join()
print(json.dumps([waited < 0.7, reads]))`);
  assert.deepEqual(v, [true, [1, 2]], 'two searches of one project share its facts');
});

test('the number of agents changed from a terminal reaches the app, and an agent that keeps ending is not started in a loop', () => {
  const v = python(`${WORK}
left[:] = range(1, 200)
s = oq.Service(); s.start("claude"); until(lambda: len(oq.NOW) == 1)
oq.update_json(oq.data_dir() / "limits.json", lambda d: {**(d or {}), "agents": 3})
up = bool(until(lambda: len(oq.NOW) == 3, 4)); s.stop(); s.join(5)
starts = []
def old(api, opts, name, stop=None): starts.append(oq.agent_number()); raise oq.UpdateRequired(426, "Update the client.")
oq.work_once = old; s.start("claude"); time.sleep(0.5)
print(json.dumps([up, len(starts) <= 3, s.running()]))`);
  assert.deepEqual(v, [true, true, false]);
});

test('an update waits for the tasks under way while no agent takes a new one', () => {
  // With several agents and a full queue there was hardly ever a moment without a task, so an update could wait for days.
  const v = python(`${WORK}
left[:] = range(1, 500)
oq.save_limits({"agents": 4}); s = oq.Service(); s.start("claude"); until(lambda: len(oq.NOW) == 4)
free = s.drain(lambda: None, 5); n = len(done); time.sleep(0.2); quiet = len(done) == n
oq.DRAINING.clear()
print(json.dumps([free, quiet, s.drain(lambda: "A proof search is running.", 5) if oq.NOW or True else None])); oq.DRAINING.clear(); s.stop()`);
  assert.deepEqual(v, [true, true, false]);
});

test('the menu of the number of agents stays open while the page refreshes', () => {
  assert.match(ui, /if\(poll&&a\?\.dataset&&'agents'in a\.dataset&&Date\.now\(\)-agentsAt<20000\)return;/);
  assert.match(ui, /if\('agents'in d\)\{const n=\+t\.value;t\.blur\(\)/, 'and the page moves again once a number is chosen');
});

test('an update that cannot be installed is not tried again every five minutes, which would keep the agents idle', () => {
  const v = python(`${WORK}
s = oq.Service(); tried, failed = [], {}
oq.auto_update_due = lambda *a: True
def install(*a): tried.append(1); raise OSError("disk full")
oq.install_update = install
state = {"latest": "9.9.9"}
said = []
for _ in range(3):
    try: oq.auto_update_step(s, 1, "t", state, failed)
    except OSError as e: said.append(str(e))
n = len(tried)
try: oq.auto_update_step(s, 1, "t", {"latest": "9.9.10"}, failed)
except OSError: pass
def waits(*a): raise oq.UpdateWaits("A task started meanwhile.")
oq.install_update = waits; fresh = {}
oq.auto_update_step(s, 1, "t", state, fresh)
print(json.dumps([said, n, len(tried), fresh, oq.DRAINING.is_set()]))`);
  assert.deepEqual(v, [['disk full'], 1, 2, {}, false]);
});

test('the tokens of a proof search do not keep the other agents from working', () => {
  // The day's tokens count proof searches too, but its tasks do not: one task then seemed to use a million.
  const v = python(`
oq.NOW[1] = {"started": time.time()}
print(json.dumps(oq.under_way({**oq.DEFAULT_LIMITS, "tokens_per_day": 2000000, "minutes_per_day": 0}, {"tasks": 2, "seconds": 60, "tokens": 1050000})))`);
  assert.equal(v, false);
});

test('a search whose state can no longer be written still frees its question', () => {
  const v = python(`
class Api:
    url, key = "http://x.test", "k"
    def get(self, p): return {}
    def post(self, p, b=None, **k): return {}
    post_result = post
run = oq.DanusRun("00000000ab"); run.write(status="starting", prover="native", project_id=1, question_id=20, question_ids=[20], model="m", engine="claude", workers=1, minutes=60)
real = oq.DanusRun.write
def full(self, **kw):
    if kw.get("status") == "stopping": raise OSError("No space left on device")
    return real(self, **kw)
oq.DanusRun.write = full
oq.DanusRun.task = lambda self, api, s: {**s, "lease": "L", "task_id": 4}
try: run.execute_native(Api()); err = None
except Exception as e: err = str(e)
with oq.QuestionHold("http://x.test", 1, [20]): free = True
print(json.dumps([err, free]))`);
  assert.deepEqual(v, ['No space left on device', true]);
});
