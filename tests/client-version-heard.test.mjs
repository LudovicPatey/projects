// "Include the versions in the protocol, so that the client immediately knows when there is a new version. This should not be given to
// an AI, so that it does not consume tokens" (30 December 2026): the platform names its client version in a header of each reply.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { startApp } from './harness.mjs';

const CLIENT = path.resolve('client/oq.py');
const VERSION = fs.readFileSync(CLIENT, 'utf8').match(/^VERSION = "(.+)"/m)[1];
let app, tmp, owner, key;
const python = async (body) => {
  const cfg = fs.mkdtempSync(path.join(tmp, 'c-'));
  const { stdout } = await promisify(execFile)('python3', ['-c', `
import importlib.util, json, sys, threading, time
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
api = oq.Api(sys.argv[2], sys.argv[3])
${body}
`, CLIENT, app.base, key], { env: { ...process.env, HOME: cfg, OQ_CONFIG_DIR: cfg, OQ_RELEASE_URL: '', OQ_URL: app.base, OQ_KEY: key } });
  return JSON.parse(stdout.trim().split('\n').at(-1));
};
before(async () => { app = await startApp(); tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-heard-')); owner = await app.signIn('0000-0002-1825-0097'); key = (await app.call(owner, 'POST', '/api/me/keys', { name: 'k' })).data.token; });
after(() => { app.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('every reply to a client names the version published, refusals too, in its header only', async () => {
  for (const [p, status] of [['/api/me', 200], ['/api/projects/999', 403]]) {
    const r = await fetch(app.base + p, { headers: { Authorization: `Bearer ${key}`, 'X-Api-Key': key, 'User-Agent': 'open-questions-client/1.0.1' } });
    assert.equal(r.status, status); assert.equal(r.headers.get('x-client-latest'), VERSION);
    assert.ok(!(await r.text()).includes('client-latest'), 'the body is what an AI can be given');
  }
  assert.equal((await fetch(`${app.base}/api/client/info`)).headers.get('x-client-latest'), null, 'nobody else is told');
});

test('a client that hears of a newer version looks for it at once, and only once', async () => {
  const v = await python(`
oq.VERSION = "1.0.1"; looks = []
real = oq.read_release
def release(): looks.append(1); return real()
oq.read_release = release
oq.check_update(force=True); a = len(looks)
oq.HEARD.update(version=None, checked=None); oq.HEARD_NEW.clear()
oq.check_update(); b = len(looks)          # the last check is kept half an hour
body = api.get("/api/me")
woken = oq.HEARD_NEW.is_set(); s = oq.check_update(); c = len(looks)
try: api.get("/api/projects/999")
except oq.ApiError: pass
oq.check_update(); d = len(looks)
print(json.dumps([a, b, woken, c, d, s["available"], s["latest"], oq.HEARD["version"] in json.dumps(body)]))`);
  assert.deepEqual(v, [1, 1, true, 2, 2, true, VERSION, false]);
});

test('the same version, an older one and a header that is not a version change nothing', async () => {
  const v = await python(`
out = []
for x in (oq.VERSION, "0.9.0", "", None, "9.9.9; rm", "x" * 9000, "99999.1.1"):
    oq.heard_version(x); out.append([oq.news(), oq.HEARD_NEW.is_set()])
print(json.dumps(out))`);
  assert.ok(v.every((x) => !x[0] && !x[1]), JSON.stringify(v));
});

test('a check that fails is not repeated at every reply', async () => {
  const v = await python(`
oq.VERSION = "1.0.1"; n = []
def fail(*a, **k): n.append(1); raise OSError("offline")
api.get("/api/me"); oq.fetch_url = fail
for i in range(5): oq.check_update(); api.get("/api/me")
print(len(n))`);
  assert.equal(v, 1);
});

test('the work loop of a terminal hears it between two tasks, long before its half-hourly check', async () => {
  const v = await python(`
import argparse
oq.VERSION = "1.0.1"; oq.self_replaceable = lambda: True; oq.backup_scheduler = lambda: None; oq.report_state = lambda *a: None
oq.check_update(force=True); oq.HEARD.update(version=None, checked=None)
tasks = []
def work_once(api, opts, name, stop=None): tasks.append(1); api.get("/api/me"); return True
oq.work_once = work_once
stop = threading.Event(); threading.Timer(20, stop.set).start()
update = {"version": None, "refused": {}}
oq.run_loop(api, argparse.Namespace(provider="claude", limit=0, once=False, interval=1), "x", stop, update=update)
print(json.dumps([len(tasks), update["version"], stop.is_set()])); sys.stdout.flush()
import os; os._exit(0)`);
  assert.deepEqual(v, [1, VERSION, false]);
});
