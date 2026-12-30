// Asked on 30 December 2026: a proof search of several days kept its client, and the faults of that version, until it ended. With
// automatic updates on, its agents now finish their rounds, the client updates itself, and the search goes on.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
let tmp;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-search-update-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const python = (body, dir = fs.mkdtempSync(path.join(tmp, 'c-'))) => JSON.parse(execFileSync('python3', ['-c', `
import importlib.util, json, os, pathlib, sys, threading, time, types
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.say = lambda *a: None
${body}`, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: dir } }).trim().split('\n').pop());

test('the client looks for a new version every half hour', () => assert.equal(python('print(oq.UPDATE_EVERY)'), 1800));

const RUN = `
def make(rid, **kw):
    run = oq.DanusRun(rid); run.write(status="running", on_limit="stop", started_at=time.time(), beat_at=time.time(), **kw)
    oq.DanusRun.HERE.add(str(run.path)); run.over = lambda: False
    return service.runs.get(rid)
service = oq.Service()
state = {"latest": "9.9.9", "available": True, "mode": "engine", "restarts": True}
did = []
def install(service, port, token):
    did.append([bool(service.runs.blocking()), oq.RUNS_PAUSE.is_set()]); return "9.9.9"
oq.install_update = install
`;
test('the app updates once every agent has ended its round, and not before', () => {
  const v = python(`${RUN}
a = make("aaaaaaaa"); a.over = lambda: False; a.busy.add(1)
t = threading.Thread(target=oq.auto_update_step, args=(service, 1, "t", state, {})); t.start(); time.sleep(1.2)
early = list(did); told = a.read().get("update_to"); steps = [x["text"] for x in a.read()["activity"]]
a.busy.clear(); t.join(5)
print(json.dumps([early, told, steps, did, oq.RUNS_PAUSE.is_set()]))`);
  assert.deepEqual(v[0], []); assert.equal(v[1], '9.9.9'); assert.match(v[2][0], /finishes its round, then the client updates itself and the search goes on/);
  assert.deepEqual(v[3], [[false, true]]);
  assert.equal(v[4], true, 'no round starts while the app restarts');
});

test('nothing is paused when updates are not automatic, or the app cannot start its engine again; a failed update lets the search go on', () => {
  const v = python(`${RUN}
a = make("aaaaaaaa"); a.over = lambda: False
oq.auto_update_step(service, 1, "t", {**state, "restarts": False}, {})
oq.save_prefs(auto_update=False) if hasattr(oq, "save_prefs") else oq.update_json(oq.data_dir() / "prefs.json", lambda d: {"auto_update": False})
oq.auto_update_step(service, 1, "t", state, {}); n = len(did)
oq.update_json(oq.data_dir() / "prefs.json", lambda d: {"auto_update": True})
def broken(*a): raise OSError("disk full")
oq.install_update = broken; failed = {}
try: oq.auto_update_step(service, 1, "t", state, failed)
except OSError: pass
print(json.dumps([n, list(failed), oq.RUNS_PAUSE.is_set(), a.read().get("update_to")]))`);
  assert.deepEqual(v, [0, ['9.9.9'], false, null]);
});

test('after the restart the search goes on at once, even one that stops at a limit', () => {
  const v = python(`
oq.connect = lambda: (None, None)
went = []
oq.DanusRun.go = lambda self, api: went.append(self.rid)
run = oq.DanusRun("aaaaaaaa"); run.write(status="running", on_limit="stop", resume_for=oq.VERSION, update_to="9.9.9", started_at=1, beat_at=time.time(), minutes=60, active_seconds=100)
other = oq.DanusRun("bbbbbbbb"); other.write(status="running", on_limit="stop", started_at=1, beat_at=time.time())
t = time.time(); oq.ProofRuns().resume_after_restart(); time.sleep(0.3)
s = run.read(); print(json.dumps([went, s["resume_for"], s["update_to"], s["activity"][-1]["text"], time.time() - t < 5]))`);
  assert.deepEqual(v.slice(0, 3), [['aaaaaaaa'], null, null]); assert.match(v[3], /was updated to version .* The search goes on/); assert.equal(v[4], true);
});

// A platform of two answers and a real update: the file is replaced and the same command runs again with the new version.
test('a search in a terminal replaces its client between two rounds and goes on, except in a git checkout or without automatic updates', async () => {
  const src = fs.readFileSync(CLIENT, 'utf8');
  const stub = src.replace(/^if __name__ == "__main__":/m, `
def _fake_round(api, campaign, r, opts):
    with open(os.environ["OQ_LOG"], "a") as f: f.write(json.dumps([VERSION, r["id"], bool(RUNS_PAUSE.is_set())]) + "\\n")
    time.sleep(0.6)
    return 1, "ok"
prover_round = _fake_round
resolve_prover_model = lambda provider, model: "claude-opus-5-6"
strong_model_now = lambda *a, **k: None
detect_provider = lambda p: "claude"
tool_signed_in = lambda p: False
verifier_model_for = lambda p: "claude-opus-5-6"
guard = lambda *a: (True, None, None, {})
if __name__ == "__main__":`);
  assert.notEqual(stub, src);
  const old = stub.replace(/^VERSION = "[^"]+"/m, 'VERSION = "1.0.1"'); const fresh = stub.replace(/^VERSION = "[^"]+"/m, 'VERSION = "9.9.9"');
  let rounds = 0, served = fresh, down = 0, atOnce = false; const started = []; // offered from the second round on, or from the start
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
      const latest = atOnce || rounds >= 2 || started.length > 1 ? '9.9.9' : '1.0.1'; res.setHeader('X-Client-Latest', latest);
      const send = (x) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(x)); };
      const camp = { id: 1, project_id: 1, question_id: 1, status: 'active', goal: '', lead_mode: 'periodic', guidance: { round: 1, lanes: [] } };
      if (req.url === '/api/client/oq.py') return res.end(served);
      if (req.url === '/api/client/info') return send({ version: latest, script_sha256: crypto.createHash('sha256').update(served).digest('hex'), api_level: 99, min_version: '1.0.0' });
      if (req.url.endsWith('/prover/campaigns')) { const b = JSON.parse(body); if (b.resumed && down-- > 0) { res.statusCode = 503; return send({ error: 'Being updated' }); } rounds = 0; started.push(b); return send(camp); }
      if (req.url.endsWith('/rounds') && rounds >= 8) { res.statusCode = 409; return send({ error: 'Enough.' }); }
      if (req.url.endsWith('/rounds')) return send({ round: { id: ++rounds, kind: 'worker', lane: 0 }, campaign: camp });
      if (req.url.includes('/stops')) return send({ stops: [] });
      send(req.url === '/api/me' ? { user: { id: 1, name: 'U' }, ai_api_level: 99 } : { ok: true, api_level: 99 });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { spawn } = await import('node:child_process');
  const go = (dir, prefs) => new Promise((done) => {
    fs.mkdirSync(dir, { recursive: true }); const cfg = path.join(dir, 'cfg'); fs.mkdirSync(cfg);
    fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, key: 'k' }));
    if (prefs) fs.writeFileSync(path.join(cfg, 'prefs.json'), JSON.stringify(prefs));
    fs.writeFileSync(path.join(dir, 'oq.py'), old);
    const env = { ...process.env, HOME: dir, OQ_CONFIG_DIR: cfg, OQ_URL: '', OQ_KEY: '', OQ_LOG: path.join(dir, 'log'), OQ_PROVER_WATCH: '0.3', OQ_PROVER_RETRY: '0.3', OQ_PROVER_STAGGER: '0.05', OQ_RELEASE_URL: '' };
    const p = spawn('python3', [path.join(dir, 'oq.py'), 'prove', 'run', '--project', '1', '--question', '1', '--provider', 'claude', '--workers', '2', '--minutes', '5'], { env });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => done({ code, out, log: fs.existsSync(env.OQ_LOG) ? fs.readFileSync(env.OQ_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [] }));
  });
  try {
    down = 2; // the platform is being updated too, just when the search comes back
    const r = await go(path.join(tmp, 'plain'));
    assert.match(r.out, /cannot go on yet: .*tries again in a minute/);
    assert.equal(r.code, 0, r.out);
    const versions = r.log.map((x) => x[0]);
    assert.ok(versions.includes('1.0.1') && versions.at(-1) === '9.9.9', r.out);
    // The answer that gives a worker its round can be the one that announces the version: that round is made, and it is the worker's last.
    const late = r.log.filter((x) => x[2]);
    assert.ok(late.length <= 2 && late.every((x) => x[0] === '1.0.1'), `no worker asks for another round while the update waits: ${JSON.stringify(r.log)}`);
    assert.match(r.out, /Version 9\.9\.9 is ready/); assert.match(r.out, /was updated from version 1\.0\.1 to 9\.9\.9\. The search goes on/);
    assert.deepEqual(started.map((x) => !!x.resumed), [false, true]);
    started.length = rounds = 0; atOnce = true;
    const first = await go(path.join(tmp, 'first'));
    assert.equal(first.code, 0, first.out); assert.match(first.out, /Version 9\.9\.9 is available\. It is installed first/);
    assert.ok(first.log.length && first.log.every((x) => x[0] === '9.9.9'), 'not one round is made with the old version');
    assert.equal(started.length, 1, 'and the search starts once'); atOnce = false; started.length = rounds = 0;
    fs.mkdirSync(path.join(tmp, 'git', '.git'), { recursive: true });
    const g = await go(path.join(tmp, 'git')); started.length = 0; const off = await go(path.join(tmp, 'off'), { auto_update: false }); started.length = 0;
    served = fresh.replace(/^import argparse$/m, 'raise SystemExit(3)'); assert.notEqual(served, fresh);
    const bad = await go(path.join(tmp, 'bad'));
    assert.match(bad.out, /does not start on this computer\. The search goes on with version 1\.0\.1/);
    assert.match(fs.readFileSync(path.join(tmp, 'bad', 'oq.py'), 'utf8'), /^VERSION = "1\.0\.1"/m, 'the client that works is back');
    for (const x of [g, off, bad]) { assert.equal(x.code, 0, x.out); assert.ok(x.log.length && x.log.every((l) => l[0] === '1.0.1'), x.out); }
  } finally { server.close(); }
});

test('the work in a terminal updates its client between two tasks, once every agent has ended its own, and goes on', async () => {
  const src = fs.readFileSync(CLIENT, 'utf8');
  const stub = src.replace(/^if __name__ == "__main__":/m, `
UPDATE_EVERY = 1
_first = time.time()
def _log(*x):
    with open(os.environ["OQ_LOG"], "a") as f: f.write(json.dumps([VERSION, agent_number(), *x]) + "\\n")
def work_once(api, opts, name, stop=None):
    if VERSION == "9.9.9" or time.time() - _first > 9: raise KeyboardInterrupt
    _log("start"); time.sleep(0.4 if agent_number() == 1 else 1.7); _log("end")
    return True  # there is always another task waiting
detect_provider = lambda p: "claude"
refresh_procedures = lambda api: []
report_state = lambda *a: None
backup_scheduler = lambda: None
if __name__ == "__main__":`);
  assert.notEqual(stub, src);
  const version = (v) => stub.replace(/^VERSION = "[^"]+"/m, `VERSION = "${v}"`);
  let served = version('9.9.9'), from = Date.now() + 3000; // published while the agents work
  const server = http.createServer((req, res) => {
    if (req.url === '/api/client/oq.py') return res.end(served);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ version: Date.now() > from ? '9.9.9' : '1.0.1', script_sha256: crypto.createHash('sha256').update(served).digest('hex'), api_level: 99, min_version: '1.0.0' }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { spawn } = await import('node:child_process');
  const go = (name, prefs) => new Promise((done) => {
    const dir = path.join(tmp, name); const cfg = path.join(dir, 'cfg'); fs.mkdirSync(cfg, { recursive: true });
    fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, key: 'k' }));
    if (prefs) fs.writeFileSync(path.join(cfg, 'prefs.json'), JSON.stringify(prefs));
    fs.writeFileSync(path.join(dir, 'oq.py'), version('1.0.1'));
    const env = { ...process.env, HOME: dir, OQ_CONFIG_DIR: cfg, OQ_URL: '', OQ_KEY: '', OQ_LOG: path.join(dir, 'log'), OQ_RELEASE_URL: '' };
    const p = spawn('python3', [path.join(dir, 'oq.py'), 'run', '--provider', 'claude', '--agents', '2'], { env });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => done({ code, out, file: fs.readFileSync(path.join(dir, 'oq.py'), 'utf8').match(/^VERSION = "(.+)"/m)[1], log: fs.readFileSync(env.OQ_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) }));
  });
  try {
    const [r, off] = await Promise.all([go('work'), go('work-off', { auto_update: false })]);
    assert.match(r.out, /Version 9\.9\.9 is ready\. Each agent finishes its task/);
    assert.equal(r.file, '9.9.9', r.out);
    assert.equal((r.out.match(/Connected to/g) || []).length, 2, 'the same command runs again, with the new client');
    for (const n of [1, 2]) assert.equal(r.log.filter((x) => x[1] === n && x[2] === 'start').length, r.log.filter((x) => x[1] === n && x[2] === 'end').length, 'no task is cut');
    assert.equal(off.file, '1.0.1'); assert.match(off.out, /Version 9\.9\.9 is available/);
    served = version('9.9.9').replace(/^import argparse$/m, 'raise SystemExit(3)');
    from = Date.now() + 2000; const bad = await go('work-bad');
    assert.match(bad.out, /does not start on this computer\. The work goes on with version 1\.0\.1/);
    assert.equal(bad.file, '1.0.1');
    const at = bad.log.length; assert.ok(at > 8, `the agents went back to work: ${at}`);
  } finally { server.close(); }
});

test('a new search in the app lets a published version be installed before its first round, and is never held by it', () => {
  const v = python(`
woke = []
state = {"available": True, "latest": "9.9.9", "mode": "engine", "restarts": True}
def updater():
    oq.HEARD_NEW.wait(5); woke.append(1); time.sleep(0.3); oq.RUNS_PAUSE.set()
def timed(state, stop=lambda: False, **k):
    oq.check_update = lambda force=False: state
    t = time.time(); oq.update_first(stop, **k); return time.time() - t
threading.Thread(target=updater, daemon=True).start()
a = timed(state); paused = oq.RUNS_PAUSE.is_set(); oq.RUNS_PAUSE.clear(); oq.HEARD_NEW.clear()
b = timed({**state, "available": False}); c = timed({**state, "restarts": False}); quiet = not oq.HEARD_NEW.is_set()
d = timed(state, seconds=1)                       # the updater cannot act now: the search starts
e = timed(state, stop=lambda: True)
oq.update_json(oq.data_dir() / "prefs.json", lambda d: {"auto_update": False}); f = timed(state)
def broken(force=False): raise OSError("offline")
oq.check_update = broken; oq.update_first(lambda: False)
print(json.dumps([len(woke), paused, a < 3, b < 0.2, c < 0.2, quiet, 0.9 < d < 2, e < 0.5, f < 0.2]))`);
  assert.deepEqual(v, [1, true, true, true, true, true, true, true, true]);
  const src = fs.readFileSync(CLIENT, 'utf8'); const run = src.slice(src.indexOf('def execute_native'));
  assert.ok(run.indexOf('update_first(ended)') < run.indexOf('target=worker'), 'before any agent starts');
});

test('a search taken up after an update waits for a platform that does not answer yet, but not for one that refuses', () => {
  const v = python(`
os.environ["OQ_PROVER_RETRY"] = "0.1"
n = []
def ask(code, times):
    def f():
        n.append(1)
        if len(n) <= times: raise oq.ApiError(code, "x")
        return "there"
    return f
a = oq.patiently(ask(503, 2), lambda: False); tries = len(n); n.clear()
try: b = oq.patiently(ask(409, 2), lambda: False)
except oq.ApiError as e: b = e.status
stopped = []
n.clear()
try: oq.patiently(ask(0, 99), lambda: len(n) > 2)
except oq.ApiError: stopped = len(n)
print(json.dumps([a, tries, b, stopped]))`);
  assert.deepEqual(v, ['there', 3, 409, 3]);
});

test('automatic updates are turned on and off from a terminal', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'c-')); const env = { ...process.env, HOME: tmp, OQ_CONFIG_DIR: dir };
  const cli = (v) => spawnSync('python3', [CLIENT, 'update', '--auto', v], { encoding: 'utf8', env });
  assert.match(cli('off').stdout, /wait for you/); assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'prefs.json'))).auto_update, false);
  assert.match(cli('on').stdout, /install themselves/); assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'prefs.json'))).auto_update, true);
});
