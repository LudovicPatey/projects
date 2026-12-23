// Reliability of the AI client (review of 16 December 2026): what it does when the network fails, when the platform answers badly,
// and when the window, the work loop, a proof search and the command line write the same files at once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CLIENT = path.resolve('client/oq.py');
const LOAD = 'import importlib.util, json, sys, os, pathlib, time, threading\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'oq-rel-'));
const envFor = (dir) => ({ ...process.env, HOME: dir, OQ_CONFIG_DIR: path.join(dir, 'c'), OQ_URL: '', OQ_KEY: '' });
const python = (code, dir = scratch(), extra = {}) => {
  const r = spawnSync('python3', ['-c', LOAD + code, CLIENT], { encoding: 'utf8', env: { ...envFor(dir), ...extra }, timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
};

// A timeout while the answer was read came through as TimeoutError, which no loop caught: it killed the heartbeat of a task (whose
// lease then expired under a running AI), the work loop, or a prover worker. An HTML page answered with 200 raised ValueError.
test('a timeout while the platform answers, and an answer that is not JSON, are errors of the platform every loop handles', () => {
  const out = python(`
import socket, http.server
silent = socket.socket(); silent.bind(("127.0.0.1", 0)); silent.listen(5)
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header("Content-Type", "text/html"); self.end_headers(); self.wfile.write(b"<html>proxy</html>")
    def log_message(self, *a): pass
web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=web.serve_forever, daemon=True).start()
res = []
try:
    oq.Api(f"http://127.0.0.1:{silent.getsockname()[1]}", "k").send("GET", "/x", timeout=0.5); res.append("no error")
except oq.ApiError as e: res.append([e.status, "failed" in str(e)])
except Exception as e: res.append(type(e).__name__)
try:
    oq.Api(f"http://127.0.0.1:{web.server_address[1]}", "k").get("/x"); res.append("no error")
except oq.ApiError as e: res.append([e.status, "not JSON" in str(e)])
except Exception as e: res.append(type(e).__name__)
print(json.dumps(res))`);
  assert.deepEqual(out, [[0, true], [0, true]]);
});

// A result was sent once: on a 500, the client failed the task and an hour of AI work was thrown away. The platform now records a
// result in one step, only for the client holding the task, so the client sends it again; a refusal after a failure means the first
// sending was recorded.
test('a task\'s result is sent again after a failure of the platform, and a refusal after a failure means it was recorded', () => {
  const out = python(`
import http.server
hits = {"/a": 0, "/b": 0, "/c": 0}
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        hits[self.path] += 1
        status = {"/a": [500, 200], "/b": [502, 409], "/c": [422]}[self.path][min(hits[self.path], 2) - 1]
        self.send_response(status); self.send_header("Content-Type", "application/json"); self.end_headers()
        self.wfile.write(json.dumps({"summary_text": "ok"} if status == 200 else {"error": "e"}).encode())
    def log_message(self, *a): pass
web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=web.serve_forever, daemon=True).start()
api = oq.Api(f"http://127.0.0.1:{web.server_address[1]}", "k")
api.RESULT_WAITS = (0, 0, 0)
a = api.post_result("/a", {"lease": "l"})
b = api.post_result("/b", {"lease": "l"})
try:
    api.post_result("/c", {"lease": "l"}); c = "no error"
except oq.ApiError as e: c = e.status
print(json.dumps([a.get("summary_text"), bool(b.get("unconfirmed")), c, hits]))`);
  const [a, b, c, hits] = out;
  assert.equal(a, 'ok', 'sent again after a 500');
  assert.equal(b, true, 'a refusal after a failure: the first sending was recorded');
  assert.equal(c, 422, 'a refusal is not sent again');
  assert.deepEqual(hits, { '/a': 2, '/b': 2, '/c': 1 });
});

// Every Claude task records its model aliases in prefs.json while the window saves choices: a plain write left the file empty for a
// moment, and a writer that read it then wrote back only its own entry, losing every preference. usage.json was locked per process
// only, so the window and a command line lost each other's counts; paused_projects.json had one temporary name for every writer.
test('preferences, usage counts and paused projects stay whole when several processes change them at once', async () => {
  const dir = scratch();
  python('oq.save_prefs(keep="yes"); print(1)', dir);
  const worker = (k) => new Promise((resolve) => {
    const child = spawn('python3', ['-c', `${LOAD}
lost = 0
for i in range(150):
    oq.save_prefs(**{"p${k}": i})
    if oq.load_prefs().get("keep") != "yes": lost += 1
    oq.Ledger().add(tasks=1)
    oq.set_paused("https://x.test", [${k} * 1000 + i], True)
print(json.dumps(lost))`, CLIENT], { env: envFor(dir) });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
    child.on('exit', (code) => resolve({ code, out, err }));
  });
  const runs = await Promise.all([0, 1, 2].map(worker));
  for (const r of runs) assert.equal(r.code, 0, r.err);
  assert.deepEqual(runs.map((r) => JSON.parse(r.out)), [0, 0, 0], 'no reader ever found the preferences empty');
  const [prefs, tasks, paused] = python('print(json.dumps([oq.load_prefs(), oq.Ledger().read()["tasks"], len(oq.read_paused())]))', dir);
  assert.deepEqual(prefs, { keep: 'yes', p0: 149, p1: 149, p2: 149 });
  assert.equal(tasks, 450, 'every task counted');
  assert.equal(paused, 450, 'every paused project kept');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'c')).filter((f) => f.endsWith('.tmp')), [], 'no temporary file left behind');
});

// Two agents of one proof search submitting facts at once each wrote back the list of facts they had read: one fact was lost from
// the run, and was then neither linked to the question nor counted.
test('the facts of a proof search\'s agents, submitted at the same moment, are all kept', () => {
  const n = python(`
run = oq.DanusRun()
run.write(status="running", facts=[])
ts = [threading.Thread(target=lambda k=k: [run.add_fact(k * 100 + i) for i in range(25)]) for k in range(8)]
[t.start() for t in ts]; [t.join() for t in ts]
print(json.dumps(len(run.read()["facts"])))`);
  assert.equal(n, 200);
});

// A tool that raised an error the gateway did not list (a KeyError) closed the connection without an answer: the AI saw "the
// prover's tools are not reachable", and the real error was nowhere.
test('an unexpected error of a prover tool is told to the AI with its kind, and the gateway keeps answering', () => {
  const out = python(`
import urllib.request
class Box:
    def call(self, name, args):
        if name == "boom": raise KeyError("statement")
        return {"ok": name}
g = oq.ProverGateway(Box())
def post(name):
    req = urllib.request.Request(f"http://127.0.0.1:{g.port}/tool", data=json.dumps({"name": name, "arguments": {}}).encode(), headers={"X-OQ-Token": g.token, "Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=10) as res: return json.loads(res.read())
res = []
for name in ("boom", "fine"):
    try: res.append(post(name))
    except Exception as e: res.append(type(e).__name__)
g.close()
print(json.dumps(res))`);
  assert.match(out[0].error, /KeyError/);
  assert.deepEqual(out[1], { result: { ok: 'fine' } });
});

// One 500 on asking for a round ended a prover worker for the rest of the run ("Worker 1 stops").
test('a prover worker waits out a failure of the platform when it asks for a round, and stops on a refusal', () => {
  const out = python(`
import argparse
class Api:
    calls = 0
    def post(self, path, body=None):
        Api.calls += 1
        raise oq.ApiError(503 if Api.calls == 1 else 403, "busy" if Api.calls == 1 else "refused")
oq.guard = lambda provider, limits=None: (True, "", None, {})
said = []
oq.say = said.append
run = oq.ProverRun(Api(), argparse.Namespace(minutes=0, provider="claude", model_used="m", lead=False, lead_model_used="m", once=False))
run.worker(1, 7)
print(json.dumps([Api.calls, [s.split("  ", 1)[-1][:40] for s in said]]))`, scratch(), { OQ_PROVER_RETRY: '0' });
  const [calls, said] = out;
  assert.equal(calls, 2, 'asked again after the 503');
  assert.match(said[0], /did not answer/); assert.match(said[1], /stops/);
});

// An error the work loop did not list (an AttributeError on a malformed item of an AI's answer) skipped giving the task back: it
// stayed leased to this client for its whole lease, and the error then stopped the loop itself.
test('any error while a task is processed fails the task at once and the loop goes on', () => {
  const out = python(`
import argparse
posts = []
class Api:
    url, key = "https://x.test", "k"
    def post(self, path, body=None): posts.append(path); return {}
    post_result = post
task = {"id": 9, "kind": "bib", "lease": "L", "lease_seconds": 900, "project_id": 1, "context": {}, "ai_model": None}
oq.guard = lambda provider: (True, "", None, {"kinds": list(oq.KINDS), "task_minutes": 0, "procedures": {}})
oq.refresh_procedures = lambda api, *a: []
oq.claim_task = lambda api, opts, body: (task, None)
def broken(api, task, opts): return [].missing
oq.process = broken
opts = argparse.Namespace(provider="claude", kinds=list(oq.KINDS), project=None, timeout=60, model=None, models={}, once=True)
try:
    r = oq.work_once(Api(), opts, "c")
except Exception as e:
    r = type(e).__name__
print(json.dumps([r if isinstance(r, str) else "returned", posts]))`);
  assert.equal(out[0], 'returned', 'the loop goes on');
  assert.deepEqual(out[1], ['/api/ai/tasks/9/fail']);
});

// Debug traces: a batch the platform always refused was written back at the head of the queue and blocked every trace behind it;
// the files waiting to be sent had no cap when sending kept failing; and every process sent on its own, so the window and a proof
// search's tool processes sent the same file twice.
test('debug traces: a refused batch is dropped, what waits stays under its cap, and one process sends at a time', () => {
  const out = python(`
import http.server
got = []
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
        refuse = any(e.get("n") == 0 for e in body["entries"])
        got.append([e.get("n") for e in body["entries"]])
        self.send_response(422 if refuse else 200); self.send_header("Content-Type", "application/json"); self.end_headers()
        self.wfile.write(b'{"error": "bad"}' if refuse else b'{"ok": true}')
    def log_message(self, *a): pass
web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=web.serve_forever, daemon=True).start()
api = oq.Api(f"http://127.0.0.1:{web.server_address[1]}", "k")
folder = oq.trace_dir(); folder.mkdir(parents=True, exist_ok=True)
(folder / "sending-1.000000.jsonl").write_text(json.dumps({"n": 0}) + "\\n")
(folder / "sending-2.000000.jsonl").write_text(json.dumps({"n": 1}) + "\\n")
first = oq.send_traces(api)
left = sorted(p.name for p in folder.glob("sending-*"))
oq.TRACE_PENDING_MAX = 1000
for i in range(5): (folder / f"sending-{3 + i}.000000.jsonl").write_text(json.dumps({"n": 10 + i, "pad": "x" * 400}) + "\\n")
held = oq.FileLock("traces"); held.__enter__()
busy = oq.send_traces(api)
held.__exit__(None, None, None)
oq.send_traces(api)
print(json.dumps([first, left, got, busy]))`);
  const [first, left, got, busy] = out;
  assert.equal(first, true, 'the refused batch did not stop the queue');
  assert.deepEqual(left, []);
  assert.deepEqual(got.slice(0, 2), [[0], [1]], 'the refused batch, then the next one');
  assert.equal(busy, false, 'another sender at work: this one waits');
  assert.deepEqual(got.slice(2), [[13], [14]], 'over the cap (two files of about 430 bytes fit in 1,000), the oldest waiting traces were dropped');
});

// An AI's output was held in memory until it ended: a codex session of several hours (a stream of events) took hundreds of MB per
// worker. It is now written to a file, and only its end (24 MB) is read back, from a whole line.
test('the output of a long AI session is kept on disk, and only its end is read back', () => {
  const out = python(`
import sys as s
p = oq.run_tree([s.executable, "-c", "import sys\\nfor i in range(300000): sys.stdout.write(f'line {i:06d} ' + 'x' * 90 + chr(10))\\nsys.stderr.write('done')"], text=True, encoding="utf-8", errors="replace", timeout=60)
lines = p.stdout.splitlines()
print(json.dumps([len(p.stdout) <= oq.RUN_OUTPUT_KEEP, lines[0][:5], lines[-1][:11], p.stderr, p.returncode]))`);
  assert.deepEqual(out, [true, 'line ', 'line 299999', 'done', 0]);
});

// An automatic update that failed was swallowed by "except Exception: pass": the app stayed on its version with nothing to say why.
test('a failed automatic update is said on the Updates panel and in the log', () => {
  const out = python(`
oq.data_dir().mkdir(parents=True, exist_ok=True)
oq.update_path().write_text(json.dumps({"current": oq.VERSION, "available": True, "latest": "9.9.9", "mode": "engine", "checked_at": time.time()}))
said = []
oq.say = said.append
oq.note_update_failure(OSError("the engine could not be stored"))
u = oq.read_update()
print(json.dumps([u["install_error"], said[0], u["latest"], "u.install_error" in oq.UI_HTML]))`);
  assert.match(out[0], /automatic update failed: the engine could not be stored/);
  assert.equal(out[1], out[0]);
  assert.equal(out[2], '9.9.9', 'the rest of the check is kept');
  assert.equal(out[3], true, 'the Updates panel shows it');
});

// "oq prove stop" stopped every campaign running on the computer, and a run started later deleted that stop before the others saw it.
test('one campaign\'s run stops alone, and the stop of every run reaches only the runs started before it', () => {
  const out = python(`
import argparse
oq.data_dir().mkdir(parents=True, exist_ok=True)
opts = argparse.Namespace(minutes=0)
five, six = oq.ProverRun(None, opts, 5), oq.ProverRun(None, opts, 6)
oq.prover_stop_flag(6).write_text("stop")
one = [five.stopping(), six.stopping()]
time.sleep(1.2)
oq.prover_stop_flag(None).write_text("stop")
two = [five.stopping()]
time.sleep(1.2)
later = oq.ProverRun(None, opts, 7)
two.append(later.stopping())
print(json.dumps([one, two]))`);
  assert.deepEqual(out, [[false, true], [true, false]]);
});

// Every worker read the whole project (its facts with their proofs, 25 MB on 5,000 facts) every 2 minutes on its own.
test('the workers of one computer share one reading of the project, renewed every 5 minutes', () => {
  const out = python(`
gets = []
class Api:
    def get(self, p):
        gets.append(p.split("?")[0])
        if "/proving-context" in p: return {"facts": [{"id": 1, "label": "a", "title": "T", "kind": "lemma", "status": "ai_checked", "usable": True, "deps": [], "proof": "P", "statement": "S"}], "notation": []}
        if "/notes" in p: return {"notes": []}
        return {"status": "active", "guidance": None, "instructions": [], "recent_rounds": []}
    def post(self, p, body=None): return {"ok": True}
api = Api()
campaign = {"id": 4, "project_id": 1, "question_id": 15, "goal": None, "guidance": None, "instructions": []}
opts = type("O", (), {"wait_poll": 0.01, "provider": "claude", "workers": 2, "round_seconds": 60, "lead_seconds": 60, "model": "m", "lead_model": "m"})()
a = oq.ProverToolbox(api, campaign, {"id": 1, "kind": "worker", "lane": 0, "lane_task": None}, opts, pathlib.Path("."), "worker", time.time() + 600)
b = oq.ProverToolbox(api, campaign, {"id": 2, "kind": "worker", "lane": 1, "lane_task": None}, opts, pathlib.Path("."), "worker", time.time() + 600)
start = gets.count("/api/projects/1/proving-context")
for box in (a, b, a, b):
    box.loaded = 0  # two minutes later
    box.refresh()
after = gets.count("/api/projects/1/proving-context")
print(json.dumps([start, after - start, len(a.facts), gets.count("/api/prover/campaigns/4/notes")]))`);
  const [start, more, facts, notes] = out;
  assert.equal(start, 2, 'each round starts from a fresh reading');
  assert.equal(more, 0, 'within 5 minutes, the refreshes read the shared copy');
  assert.equal(facts, 1);
  assert.ok(notes >= 6, 'the notes are still read every time');
});

// A task's file had no size limit: two consolidations of 3.6 MB failed after the AI had worked on them, and again at each attempt.
test('a task file too large has its long texts cut, and one still too large fails before any AI time is spent', () => {
  const out = python(`
d = pathlib.Path(oq.data_dir()); d.mkdir(parents=True, exist_ok=True)
oq.write_task_file(d / "a.json", {"task": {"kind": "consolidate"}, "fact_texts": [{"id": i, "statement": "s" * 20000} for i in range(400)]})
a = json.loads((d / "a.json").read_text())
try:
    oq.write_task_file(d / "b.json", {"task": {"kind": "consolidate"}, "fact_texts": [{"id": i, "statement": "short " * 50} for i in range(30000)]})
    b = "written"
except RuntimeError as e:
    b = str(e)
print(json.dumps([len(a["fact_texts"]), a["fact_texts"][0]["statement"][-5:], "note_from_the_client" in a, (d / "a.json").stat().st_size < oq.TASK_FILE_MAX, b, (d / "b.json").exists()]))`);
  const [n, end, note, under, err, written] = out;
  assert.equal(n, 400, 'every item kept');
  assert.equal(end, '[cut]'); assert.equal(note, true); assert.equal(under, true);
  assert.match(err, /consolidate\) is \d+\.\d MB, more than the 6 MB/);
  assert.equal(written, false);
});

// A reading of the project is 105 MB with its proofs (5,219 facts): after the first, the prover reads the facts without their texts
// and asks only for those whose text_key changed. An older platform, which sends everything, still works.
test('after the first reading, the prover reads only the texts that changed', () => {
  const out = python(`
gets = []
texts = {1: "1.0", 2: "1.0", 3: "1.0"}
def fact(i, light):
    f = {"id": i, "label": f"f{i}", "title": f"T{i}", "kind": "lemma", "status": "ai_checked", "usable": True, "deps": [], "text_key": texts[i]}
    return f if light else {**f, "statement": f"S{i} {texts[i]}", "proof": f"P{i} {texts[i]}"}
class Api:
    old = False
    def get(self, p):
        gets.append(p)
        if "/proving-context" in p:
            if self.old: return {"facts": [{k: v for k, v in fact(i, False).items() if k != "text_key"} for i in texts], "notation": []}
            if "only=" in p: return {"facts": [fact(int(i), False) for i in p.split("only=")[1].split(",")], "notation": []}
            return {"facts": [fact(i, "texts=none" in p) for i in texts], "notation": [{"symbol": "x"}]}
        if "/notes" in p: return {"notes": []}
        return {"status": "active", "guidance": None, "instructions": [], "recent_rounds": []}
    def post(self, p, body=None): return {"ok": True}
api = Api()
campaign = {"id": 4, "project_id": 1, "question_id": 15, "goal": None, "guidance": None, "instructions": []}
opts = type("O", (), {"wait_poll": 0.01, "provider": "claude", "workers": 2, "round_seconds": 60, "lead_seconds": 60, "model": "m", "lead_model": "m"})()
box = oq.ProverToolbox(api, campaign, {"id": 1, "kind": "worker", "lane": 0, "lane_task": None}, opts, pathlib.Path("."), "worker", time.time() + 600)
texts[2] = "2.0"; texts[4] = "1.0"
box.refresh(force=True)
ctx = [g for g in gets if "/proving-context" in g]
got = [ctx, box.facts[2]["proof"], box.facts[1]["proof"], sorted(box.facts), box.notation]
api.old = True
box.refresh(force=True)
got.append([box.facts[2]["proof"], len(box.facts)])
print(json.dumps(got))`);
  const [ctx, p2, p1, ids, notation, old] = out;
  assert.deepEqual(ctx, ['/api/projects/1/proving-context?question=15', '/api/projects/1/proving-context?question=15&texts=none', '/api/projects/1/proving-context?question=15&only=2,4']);
  assert.equal(p2, 'P2 2.0', 'a changed fact gets its new texts');
  assert.equal(p1, 'P1 1.0', 'an unchanged fact keeps its texts');
  assert.deepEqual(ids, [1, 2, 3, 4]);
  assert.deepEqual(notation, [{ symbol: 'x' }]);
  assert.deepEqual(old, ['P2 2.0', 4], 'an older platform still works');
});

// Clients before 1.26.31 installed Danus and its Python (959 MB here): the client stopped using them but left them on disk.
test('the old copy of Danus is deleted, and the prover settings stay', () => {
  const out = python(`
d = oq.data_dir(); (d / "danus-native" / "danus" / "runtime").mkdir(parents=True, exist_ok=True)
(d / "danus-native" / "danus" / "runtime" / "big").write_bytes(b"x" * 3000)
(d / "danus.json").write_text("{}")
said = []; oq.say = said.append
size = oq.remove_old_danus()
print(json.dumps([size, (d / "danus-native").exists(), (d / "danus.json").exists(), said, oq.remove_old_danus()]))`);
  assert.equal(out[0], 3000); assert.equal(out[1], false); assert.equal(out[2], true);
  assert.match(out[3][0], /Removed the old copy of Danus/);
  assert.equal(out[4], null, 'nothing to do the next time');
});
