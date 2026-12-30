// Bugs found by reading the AI client and the web pages (22 December 2026), each with the test that fails without its fix.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const LOAD = `import importlib.util, json, sys, os, time, pathlib, threading, types
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
posts = []
class Api:
    def post(self, path, body=None): posts.append([path, body]); return {"id": 1}
    post_result = post
    def get(self, path): return {}
oq.connect = lambda: (Api(), {})
until = lambda f, s=15: any(f() or time.sleep(0.05) for _ in range(int(s * 20)))
`;
const dirs = [];
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const python = (code, extra = {}) => new Promise((resolve, reject) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-review-')); dirs.push(dir);
  const p = spawn(process.env.PYTHON || 'python3', ['-c', LOAD + code, path.resolve('client/oq.py')], { env: { ...process.env, HOME: dir, OQ_CONFIG_DIR: dir, ...extra }, timeout: 60000 });
  let out = ''; let err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('exit', (code_) => { try { assert.equal(code_, 0, err); resolve(JSON.parse(out.trim().split('\n').pop())); } catch (e) { reject(e); } });
});

// While the agents ended their rounds, up to an hour after the time was up, the run counted as over: Stop did nothing, a second search
// could start over it, and an automatic update could restart the app and lose the rounds.
test('a proof search finishing its rounds is still in progress: it can be stopped, and holds updates and a second start', async () => {
  const got = await python(`run = oq.DanusRun(); run.write(status="finishing", on_limit="stop")
try: run.start({}); second = "started"
except oq.Stop as e: second = str(e)
print(json.dumps([run.alive(), run.public()["status"], bool(oq.update_blocker({}, run.alive(), False, False)), second, run.request_stop(), run.wants_stop()]))`);
  assert.deepEqual(got, [true, 'finishing', true, 'This proof search is already in progress.', true, true]);
});

// Two clicks, or two windows: each found no search in progress while the other checked the sign-in and the limits, and both started.
test('two starts at the same moment make one proof search', async () => {
  const got = await python(`ran, said = [], []
def slow(self, raw, *a):
    time.sleep(0.6); self.write(status="starting"); ran.append(1); return Api()
oq.DanusRun.start_native = slow; oq.DanusRun.execute = lambda self, api: None
def go():
    try: oq.DanusRun().start({})
    except oq.Stop as e: said.append(str(e))
ts = [threading.Thread(target=go) for _ in range(3)]
for t in ts: t.start()
for t in ts: t.join()
print(json.dumps([len(ran), said]))`);
  assert.deepEqual(got, [1, ['Another proof search is starting. Try again in a few seconds.', 'Another proof search is starting. Try again in a few seconds.']]);
});

// Restarted within a minute and a half, the app still found its run alive, and looked only once: the run was never taken up again nor
// closed, and its request stayed taken on the platform.
test('an app restarted at once takes up or closes the run it was in, and leaves one another process runs', async () => {
  const state = (more) => `status="running", task_id=5, lease="L", model="m", started_at=1, beat_at=time.time(), facts=[7], ${more}`;
  const [closed, resumed, over, other] = await Promise.all([
    python(`run = oq.DanusRun(); run.write(${state('on_limit="stop"')}); run.resume_after_restart()
until(lambda: run.read()["status"] == "stopped", 3); s = run.read(); print(json.dumps([s["status"], s.get("stop_reason"), [p[0] for p in posts]]))`, { OQ_RESTART_WAIT: '0.3' }),
    python(`ran = []; oq.DanusRun.execute = lambda self, api: ran.append(1)
run = oq.DanusRun(); run.write(${state('on_limit="resume"')}); run.resume_after_restart(); until(lambda: ran, 3); print(json.dumps([len(ran), run.read()["status"]]))`, { OQ_RESTART_WAIT: '0.3' }),
    // Its time was up: it is closed, not given new rounds.
    python(`ran = []; oq.DanusRun.execute = lambda self, api: ran.append(1)
run = oq.DanusRun(); run.write(${state('on_limit="resume"')}); run.write(status="finishing"); run.resume_after_restart(); until(lambda: run.read()["status"] == "stopped", 3); print(json.dumps([len(ran), run.read()["status"]]))`, { OQ_RESTART_WAIT: '0.3' }),
    python(`run = oq.DanusRun(); run.write(${state('on_limit="stop"')}); run.resume_after_restart(); time.sleep(0.2); run.write(beat_at=time.time()); time.sleep(0.8); print(json.dumps([run.read()["status"], posts]))`, { OQ_RESTART_WAIT: '0.5' }),
  ]);
  assert.deepEqual(closed, ['stopped', 'the client was closed', ['/api/ai/tasks/5/complete']]);
  assert.deepEqual(resumed, [1, 'starting']); assert.deepEqual(over, [0, 'stopped']); assert.deepEqual(other, ['running', []]);
});

// A run that met the AI's limit before its first round waited without a sign of life: after 90 seconds it was shown as interrupted.
test('a run gives a sign of life from its first moment', async () => {
  const got = await python(`run = oq.DanusRun(); run.write(status="starting", prover="native", project_id=1)
run.task = lambda api, s: time.sleep(1.2) or (_ for _ in ()).throw(RuntimeError("end"))
t = threading.Thread(target=run.execute, args=(Api(),)); t.start(); ok = until(lambda: run.read().get("beat_at"), 1); t.join(); print(json.dumps([ok, run.read()["status"]]))`);
  assert.deepEqual(got, [true, 'failed']);
});

// "resets 3am", read at 3:00:10, held the AI until the next day, or for a week with a weekday; with a date it gave a time already past.
test('a reset time that has just passed holds the AI for minutes, not until the next one', async () => {
  const got = await python(`now = time.mktime((2026, 12, 10, 15, 0, 10, 0, 0, -1))
print(json.dumps([round(oq.next_clock(t, now) - now) for t in ("resets 3pm", "resets Thu 3:00pm", "resets Dec 10 at 3pm", "resets Dec 10 at 1pm", "resets 2pm", "resets 4pm")]))`);
  assert.deepEqual(got, [300, 300, 300, 3600, 82790, 3590]);
});

// From the command line, a round cut by a usage limit was recorded as failed, as the app's rounds once were; and one failure of the
// network at its end left it open, which holds the next lead back.
test('prove run records a round cut by a limit as stopped, tells it again after a network failure, and hears a stop while it waits', async () => {
  const code = (body) => `opts = types.SimpleNamespace(provider="claude", once=True, lead=False, minutes=0)
oq.hold_limit = lambda *a: None
oq.claim_round = lambda *a: {"round": {"id": 9, "kind": "worker", "lane": 0}, "campaign": {}}
def cut(*a): raise oq.LimitReached("Claude reports that its limit is reached.", time.time() + 60, "claude")
oq.prover_round = cut
oq.guard = lambda p, limits=None: (True, "", None, {})
${body}`;
  const [round, stop] = await Promise.all([
    python(code(`class Flaky(Api):
    n = 0
    def post(self, path, body=None):
        Flaky.n += 1
        if Flaky.n == 1: raise oq.ApiError(0, "no network")
        return super().post(path, body)
oq.ProverRun(Flaky(), opts, 3).worker(1, 3); print(json.dumps(posts))`)),
    python(code(`opts.once = False
oq.guard = lambda p: (False, "limit", time.time() + 9999, {})
oq.data_dir().mkdir(parents=True, exist_ok=True)
run = oq.ProverRun(Api(), opts, 3); t = threading.Thread(target=run.worker, args=(1, 3), daemon=True); t.start()
time.sleep(0.3); run.flag.write_text("stop"); t.join(5); print(json.dumps(t.is_alive()))`)),
  ]);
  assert.equal(round.length, 1); assert.equal(round[0][0], '/api/prover/rounds/9/finish');
  assert.equal(round[0][1].error, undefined); assert.match(round[0][1].summary, /^Stopped at a usage limit .*facts and notes are kept/);
  assert.equal(stop, false, 'stopped within seconds, not five minutes');
});

// On 30 December 2026 the platform answered 500 for 20 seconds, during an update: three tries in 4 seconds, and the round stayed "running".
test('the end of a round outlasts an update of the platform, while a round cut short is told quickly', async () => {
  const got = await python(`slept = []
oq.time = types.SimpleNamespace(**{**vars(time), "sleep": slept.append})
class Down:
    def __init__(self, status): self.status, self.n = status, 0
    def post(self, path, body=None):
        self.n += 1
        if sum(slept) < 40: raise oq.ApiError(self.status, "down")
        return {"ok": True}
ended = oq.finish_round(Down(500), 9, {}); long = list(slept); slept.clear()
cut = oq.close_round(Down(500), 9, {}); short = list(slept); slept.clear()
refused = Down(409)
try: oq.finish_round(refused, 9, {})
except oq.ApiError as e: refused = [e.status, refused.n]
print(json.dumps([ended, sum(long) >= 40, cut, sum(short) <= 5, refused]))`);
  assert.deepEqual(got, [{ ok: true }, true, null, true, [409, 1]]);
});

// A lead's plan, up to 45 minutes of work, was sent once: a moment without network lost it, and the round was recorded as failed.
test('a lead\'s plan is sent again when the network fails at that moment', async () => {
  const got = await python(`tries = []
class Net(oq.Api):
    RESULT_WAITS = (0, 0, 0)
    def raw(self, method, path, body=None, timeout=120):
        if path.endswith("/lead"):
            tries.append(path)
            if len(tries) < 3: raise oq.ApiError(0, "no network")
        if "/proving-context" in path: return b'{"facts": [], "notation": []}'
        return b'{"notes": [], "recent_rounds": []}'
oq.run_ai = lambda *a, **k: ({"summary": "S", "elaboration": "", "guidance": "G", "lanes": [{"title": "A", "task": "T"}], "routes": [], "instructions": []}, "opus", 5)
opts = types.SimpleNamespace(wait_poll=0.01, provider="claude", workers=1, round_seconds=60, lead_seconds=60, model="opus", lead_model="opus")
campaign = {"id": 4, "project_id": 1, "question_id": None, "goal": "G", "guidance": None, "instructions": []}
out = oq.prover_round(Net("http://x", "k"), campaign, {"id": 60, "kind": "lead", "lane": None}, opts)
print(json.dumps([len(tries), out]))`);
  assert.deepEqual(got, [3, [5, 'S']]);
});

// A project opened while another still loaded: the slower answer replaced it, and the page said "Loading project…" until a reload.
test('a slow answer for the project just left does not replace the one opened since', async () => {
  globalThis.Vue = { reactive: (x) => x };
  globalThis.window = globalThis; globalThis.addEventListener = () => {};
  globalThis.document = { addEventListener() {}, hidden: false, visibilityState: 'visible' };
  globalThis.location = { hash: '#/p/1/overview' };
  const { api } = await import('../public/assets/js/api.js');
  const { store, loadProject, parseRoute, refreshProject } = await import('../public/assets/js/store.js');
  const waits = {};
  api.get = (url) => new Promise((r) => { (waits[url.split('/')[2].split('?')[0]] ??= []).push(() => r({ id: +url.split('/')[2], url })); });
  const go = (n) => { location.hash = `#/p/${n}/overview`; store.route = parseRoute(); return loadProject(n); };
  const one = go(1); const two = go(2);
  waits[2].splice(0).forEach((f) => f()); await two;
  waits[1].splice(0).forEach((f) => f()); await one;
  assert.equal(store.project.id, 2);
  const again = refreshProject(); store.project = { id: 3 };
  waits[2].splice(0).forEach((f) => f()); await again;
  assert.equal(store.project.id, 3);
});
