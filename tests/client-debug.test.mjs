// Debug recording in the client: what it records of a task, that no key or token ever leaves the computer, and that records survive
// a failed upload and reach the audit API once sent.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const CLIENT = path.resolve('client/oq.py');
const API_KEY = `sk-ant-api03-${'k'.repeat(40)}`;
const ENV_SECRET = 'env-secret-value-123456';
let app; let ann; let key; let token; let tmp;

before(async () => {
  app = await startApp(); ann = await app.signIn('0000-0002-1825-0097');
  const pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Debug', question_html: '<p>Q</p>' })).data.id;
  key = (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token;
  token = (await app.call(ann, 'POST', `/api/projects/${pid}/audit-keys`, { label: 'audit', days: 7 })).data.token;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-debug-'));
});
after(() => { app?.stop(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

const python = (env, body) => execFileSync('python3', ['-c', `
import importlib.util, json, os, pathlib, sys, time
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
${body}
`, CLIENT], { env, encoding: 'utf8', timeout: 60000 });

test('a recorded task: its process, prompt, output and log, with every key and token removed, sent once the platform answers', async () => {
  const dir = path.join(tmp, 'c'); const bin = path.join(dir, 'bin');
  fs.mkdirSync(path.join(dir, 'home'), { recursive: true }); fs.mkdirSync(bin); fs.mkdirSync(path.join(dir, 'config'));
  fs.writeFileSync(path.join(dir, 'config/config.json'), JSON.stringify({ url: 'http://127.0.0.1:9', key }));
  fs.writeFileSync(path.join(dir, 'config/claude_api_key'), API_KEY, { mode: 0o600 });
  // An AI that prints every secret it could reach: none may be recorded.
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\ncat > /dev/null\necho "answer text; platform ${key}; api ${API_KEY}; env $OQ_TEST_TOKEN; Authorization: Bearer abcdefghijklmnop; other sk-ant-oat01-${'z'.repeat(30)}"\necho "a warning" >&2\n`, { mode: 0o755 });
  const env = { ...process.env, HOME: path.join(dir, 'home'), OQ_CONFIG_DIR: path.join(dir, 'config'), PATH: `${bin}:${process.env.PATH}`, OQ_TEST_TOKEN: ENV_SECRET };
  delete env.ANTHROPIC_API_KEY; delete env.OQ_URL; delete env.OQ_KEY;
  const out = python(env, `
work = pathlib.Path(sys.argv[1]).parent  # unused
oq.trace("log", text="before")  # off: nothing recorded
print(json.dumps({"off_file": (oq.trace_dir() / "pending.jsonl").exists()}))
oq.set_debug(True)
oq.NOW.update({"id": 42})
w = oq.data_dir() / "w"; w.mkdir()
try:
    oq.run_ai("claude", "Prove the lemma.", {"type": "object"}, w, None, False, 30)
except Exception as e:
    pass
oq.say("done with task 42")
oq.subprocess.run(["python3", "-c", "print(7)"], capture_output=True, text=True)
oq.NOW.clear()
first = oq.send_traces(quick=True)   # the platform is unreachable: kept
oq.save_config({"url": sys.argv[2], "key": sys.argv[3]})
oq.connect()[0].get("/api/projects")
lines = [json.loads(x) for f in sorted(oq.trace_dir().glob("*.jsonl")) for x in f.read_text().splitlines()]
raw = "".join(f.read_text() for f in oq.trace_dir().glob("*.jsonl"))
second = oq.send_traces()
left = oq.trace_waiting()
oq.set_debug(False)
print(json.dumps({"first": first, "second": second, "left": left, "lines": lines, "raw": raw, "public": oq.debug_public()}))
`.replace('sys.argv[2]', JSON.stringify(app.base)).replace('sys.argv[3]', JSON.stringify(key)));
  const [off, r] = out.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  assert.equal(off.off_file, false, 'nothing is recorded while recording is off');
  assert.equal(r.first, false, 'an unreachable platform keeps the records');
  for (const secret of [key, API_KEY, ENV_SECRET, 'abcdefghijklmnop', 'sk-ant-oat01-']) assert.ok(!r.raw.includes(secret), `no secret recorded: ${secret.slice(0, 12)}`);
  assert.ok(r.raw.includes('[removed]'));
  const proc = r.lines.find((x) => x.kind === 'process' && JSON.stringify(x.data.cmd).includes('claude'));
  assert.equal(proc.task_id, 42);
  assert.equal(proc.data.input, 'Prove the lemma.');
  assert.match(proc.data.stdout, /answer text/); assert.match(proc.data.stderr, /a warning/);
  assert.equal(proc.data.returncode, 0); assert.equal(proc.data.outcome, 'finished');
  assert.ok(proc.data.environment.includes('PATH') && !JSON.stringify(proc.data.environment).includes(ENV_SECRET), 'names of the environment only');
  assert.ok(r.lines.some((x) => x.kind === 'log' && x.data.text === 'done with task 42' && x.task_id === 42));
  assert.ok(r.lines.some((x) => x.kind === 'process' && x.data.stdout === '7\n'), 'other commands too');
  assert.ok(r.lines.some((x) => x.kind === 'start' && x.data.version), 'what the computer is');
  assert.ok(r.lines.some((x) => x.kind === 'http'), 'calls to the platform');
  assert.equal(r.second, true); assert.equal(r.left, 0, 'everything sent');
  assert.equal(r.public.on, false);
  const page = await (await fetch(`${app.base}/api/audit/traces`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.ok(page.entries.some((x) => x.kind === 'log' && x.data.text === 'done with task 42'), 'the owners read it');
  assert.ok(!JSON.stringify(page.entries).includes(key));
});

test('the Accounts page offers it, says what it sends and who reads it, and Home says while it is on', () => {
  const src = fs.readFileSync(CLIENT, 'utf8');
  assert.match(src, /<h2>5\. Debug recording<\/h2>/);
  assert.match(src, /data-a=debugtoggle/);
  assert.match(src, /The owners of a project read those of its tasks through an audit key, for 30 days; private conversations stay hidden/);
  assert.match(src, /\$\{debugLine\(\)\}/);
});
