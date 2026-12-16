// The state of a proof search on this computer (danus_run.json), as several processes write it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CLIENT = path.resolve('client/oq.py');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-run-state-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
const env = { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c') };
const LOAD = `import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oq", ${JSON.stringify(CLIENT)}); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
`;

// Regression (15 December 2026): a stop sent from the command line and a step of the run wrote at the same moment through one shared
// temporary file; one of them found it gone, and the run crashed with FileNotFoundError.
test('two processes can write the run state at the same moment', async () => {
  fs.mkdirSync(env.OQ_CONFIG_DIR, { recursive: true });
  const writer = (who) => new Promise((done) => {
    const p = spawn('python3', ['-c', `${LOAD}
r = oq.DanusRun()
for i in range(400): r.write(status="running", **{"${who}": i, "activity": [{"text": "x" * 2000}] * 20})
print("ok")`], { env });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('exit', (code) => done([code, out.trim(), err.slice(-400)]));
  });
  const results = await Promise.all([writer('a'), writer('b'), writer('c')]);
  for (const [code, out, err] of results) assert.deepEqual([code, out], [0, 'ok'], err);
  const s = JSON.parse(fs.readFileSync(path.join(env.OQ_CONFIG_DIR, 'danus_run.json'), 'utf8'));
  assert.equal(s.status, 'running');
  assert.deepEqual(fs.readdirSync(env.OQ_CONFIG_DIR).filter((f) => f.endsWith('.tmp')), [], 'no temporary file left behind');
});

// Regression (15 December 2026): the claimed task's context, the whole project (85 MB for question 15), was kept in the run state and
// written again at every step of the run; only the removed Danus engine read it.
test('the run state does not keep the project', () => {
  const r = spawnSync('python3', ['-c', `${LOAD}
r = oq.DanusRun()
r.write(status="running", context={"facts": [{"id": 1, "statement": "s" * 100000}]})
r.write(status="running", task_id=5)
print(len(r.path.read_text()), "context" in r.read())`], { encoding: 'utf8', env: { ...env, OQ_CONFIG_DIR: path.join(tmp, 'c2') } });
  assert.equal(r.status, 0, r.stderr);
  const [size, kept] = r.stdout.trim().split('\n').at(-1).split(' ');
  assert.ok(Number(size) < 2000, `the state file is ${size} bytes`);
  assert.equal(kept, 'False');
});
