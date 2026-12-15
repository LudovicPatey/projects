// Danus, the earlier proof engine, was removed from the client on 15 December 2026 (asked that day: it is obsolete): its command
// line, its setup and isolated machine, and the local service's endpoints for them. The native prover keeps the names of the files
// of a run (danus_run.json, danus.json), so that a member's choice of AI and a run in progress continue across the update.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-no-danus-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
let n = 0;
const fresh = () => {
  n += 1; const dir = path.join(tmp, `c${n}`); fs.mkdirSync(path.join(dir, 'home'), { recursive: true });
  const { OQ_URL: _u, OQ_KEY: _k, ...env } = process.env;
  return { ...env, HOME: path.join(dir, 'home'), OQ_CONFIG_DIR: path.join(dir, 'config') };
};
const LOAD = 'import importlib.util, json, sys, time\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';

test('the command line has no danus command any more', () => {
  for (const args of [['danus', 'status'], ['danus', 'setup'], ['danus', 'push', '.', '--project', '1', '--model', 'm']]) {
    const r = spawnSync('python3', [CLIENT, ...args], { encoding: 'utf8', env: fresh(), timeout: 30000 });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /invalid choice: 'danus'/);
  }
  const help = spawnSync('python3', [CLIENT, '--help'], { encoding: 'utf8', env: fresh() }).stdout;
  assert.doesNotMatch(help, /danus/i);
  assert.doesNotMatch(fs.readFileSync(CLIENT, 'utf8').split('"""')[1], /danus/i, 'the usage at the top of the client');
  // The default number of agents of a proof search keeps its stored name, under a flag of its own.
  const env = fresh();
  assert.equal(spawnSync('python3', [CLIENT, 'limits', '--prover-workers', '3'], { encoding: 'utf8', env }).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(env.OQ_CONFIG_DIR, 'limits.json'), 'utf8')).danus_workers, 3);
  assert.equal(spawnSync('python3', [CLIENT, 'limits', '--danus-minutes', '30'], { encoding: 'utf8', env }).status, 2);
});

test('the local service no longer answers the Danus setup, and its page reads only what the native prover needs', async () => {
  const env = fresh();
  fs.mkdirSync(env.OQ_CONFIG_DIR, { recursive: true });
  // As an earlier client left it: its Danus readiness, and the AI chosen on the page.
  fs.writeFileSync(path.join(env.OQ_CONFIG_DIR, 'danus.json'), JSON.stringify({ ready: true, mode: 'native', native_accepted_at: 1, engine: 'claude' }));
  const child = spawn('python3', [CLIENT, 'app', '--no-open'], { env: { ...env, OQ_BACKUP_POLL: '3600' }, detached: true });
  try {
    const url = await new Promise((resolve, reject) => {
      let text = ''; child.stdout.on('data', (d) => { text += d; const m = text.match(/OQ_APP_URL=(\S+)/); if (m) resolve(m[1]); });
      child.on('exit', () => reject(new Error('stopped')));
    });
    const u = new URL(url); const h = { 'Content-Type': 'application/json', 'X-OQ-Token': u.searchParams.get('t') };
    const post = async (p, body = {}) => { const r = await fetch(`${u.origin}${p}`, { method: 'POST', headers: h, body: JSON.stringify(body) }); return { status: r.status, data: await r.json() }; };
    for (const p of ['/api/danus/setup', '/api/danus/mode', '/api/danus/engine', '/api/danus/remove', '/api/danus/claude-token', '/api/danus/claude-setup-token']) {
      const r = await post(p, { mode: 'native', accept: true, engine: 'claude', token: `sk-ant-oat01-${'a'.repeat(40)}` });
      assert.equal(r.status, 422, p); assert.equal(r.data.error, 'Unknown action.', p);
    }
    assert.ok(!fs.existsSync(path.join(env.OQ_CONFIG_DIR, 'claude_token')), 'no token kept for a machine');
    let s = await (await fetch(`${u.origin}/api/state`, { headers: h })).json();
    assert.deepEqual(Object.keys(s.danus).sort(), ['api_only', 'engine', 'here', 'prover_accepted']);
    assert.equal(s.danus.engine, 'claude', 'the choice made with an earlier client is kept');
    assert.equal((await post('/api/prover/choice', { engine: 'chatgpt' })).status, 200);
    s = await (await fetch(`${u.origin}/api/state`, { headers: h })).json();
    assert.equal(s.danus.engine, 'chatgpt');
    assert.equal((await post('/api/prover/choice', { engine: 'danus' })).status, 422);
    const page = await (await fetch(url)).text();
    for (const gone of ['isolated machine', 'setup-token', '/api/danus/setup', '/api/danus/mode', 'danus_enabled', 'Set up proving']) assert.ok(!page.includes(gone), gone);
  } finally {
    // Wait for the app to exit: it may still be writing in its home, and the folder's removal failed with ENOTEMPTY.
    // and with what it started (its checks of Claude and ChatGPT): its whole process group.
    if (child.exitCode === null) await new Promise((done) => { child.once('exit', done); process.kill(-child.pid, 'SIGTERM'); });
    await new Promise((done) => setTimeout(done, 300));
  }
});

test('a Danus run an earlier client left in progress ends with its task when the client restarts', () => {
  const r = spawnSync('python3', ['-c', `${LOAD}
sent = []
class Api:
    def post(self, url, body):
        sent.append(url)
        return {}
run = oq.DanusRun()
run.write(status="running", engine="chatgpt", model="gpt-6.2-sol", project_id=1, on_limit="resume", task_id=7, lease="L", facts=[], active_seconds=60)
run.execute(Api())
s = run.read()
print(json.dumps([s["status"], s["stop_reason"], sent]))`, CLIENT], { encoding: 'utf8', env: fresh(), timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  const [status, reason, sent] = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(status, 'failed'); assert.match(reason, /earlier proof engine/);
  assert.deepEqual(sent, ['/api/ai/tasks/7/fail'], 'its task is given up on the platform, nothing else runs');
});
