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
oq.guard = lambda provider: (True, "", None, {})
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
