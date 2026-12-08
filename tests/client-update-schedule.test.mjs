// When the client looks for a new version. At startup it reused a check up to six hours old, and the command-line work loop
// looked only once, at its start: a client left running for days never heard of a new version (7 December 2026). It now checks
// afresh at startup, and every UPDATE_EVERY seconds (less than a day) for as long as it runs, in the app and on the command line.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
let tmp;
const python = (body) => execFileSync('python3', ['-c', `
import importlib.util, json, sys, types
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
${body}
`, CLIENT], { env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'config') }, encoding: 'utf8' });

before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-update-schedule-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('a work loop left running looks for updates at least once a day, and says a new version once', () => {
  const out = python(`
assert oq.UPDATE_EVERY <= 24 * 3600
clock = [1_000_000.0]
oq.time = types.SimpleNamespace(**{k: getattr(oq.time, k) for k in dir(oq.time) if not k.startswith("_")})
oq.time.time = lambda: clock[0]
def nap(s): clock[0] += s
oq.time.sleep = nap
calls, said = [], []
def check(force=False):
    calls.append(clock[0])
    return {"required": False, "available": True, "latest": "9.9.9", "min_version": None}
oq.check_update = check
oq.say = said.append
oq.report_state = lambda *a, **k: None
rounds = [0]
def work(api, opts, name, stop=None):
    rounds[0] += 1
    if rounds[0] > 200: raise KeyboardInterrupt
    return False
oq.work_once = work
opts = types.SimpleNamespace(limit=0, once=False, interval=600, hold=None)
try:
    oq.run_loop(None, opts, "pc")
except KeyboardInterrupt:
    pass
days = (clock[0] - 1_000_000) / 86400
print(json.dumps({"checks": len(calls), "days": days, "said": [s for s in said if "9.9.9" in s]}))
`);
  const r = JSON.parse(out.trim().split('\n').pop());
  assert.ok(r.days > 1.3, `the loop ran ${r.days} days`);
  assert.ok(r.checks >= Math.floor(r.days), `${r.checks} checks in ${r.days} days`);
  assert.equal(r.said.length, 1, 'the new version is announced once, not at every check');
});

test('the run command and the app check afresh at startup, never with a kept answer', () => {
  const src = fs.readFileSync(CLIENT, 'utf8');
  const run = src.slice(src.indexOf('def cmd_run(a):'), src.indexOf('def cmd_run(a):') + 1500);
  assert.match(run, /update_notice\(force=True\)/);
  const app = src.slice(src.indexOf('def keep_checking():'), src.indexOf('def keep_checking():') + 900);
  assert.match(app, /first = True[\s\S]*check_update\(force=first\)/);
  python(`
seen = []
oq.check_update = lambda force=False: seen.append(force) or {"required": False, "available": False, "latest": None, "min_version": None}
oq.update_notice(force=True)
assert seen == [True], seen
`);
});
