// At the time limit the client stops the AI's whole process tree, not only the command it started. On 3 December a Windows client's
// source check ran 2 h 20 against a 30-minute limit, spending ChatGPT usage while it said it was on hold: `codex` there is a wrapper
// (codex.cmd, node, codex.exe), Python killed only the wrapper, then waited for the real process, which still held the output.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
let tmp;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-tree-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('an AI that outlives its time limit is stopped with every process it started', { skip: process.platform === 'win32' }, () => {
  const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
  const pidFile = path.join(tmp, 'child.pid');
  // A wrapper like codex.cmd: it starts the real AI, which keeps the output open, and waits for it.
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nsleep 60 &\necho $! > '${pidFile}'\nwait\n`, { mode: 0o755 });
  const env = { ...process.env, HOME: path.join(tmp, 'home'), OQ_CONFIG_DIR: path.join(tmp, 'config'), PATH: `${bin}:${process.env.PATH}` };
  delete env.ANTHROPIC_API_KEY;
  fs.mkdirSync(env.HOME);
  const out = execFileSync('python3', ['-c', `
import importlib.util, json, os, pathlib, sys, time
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.data_dir().mkdir(parents=True, exist_ok=True)
work = pathlib.Path(sys.argv[2]); work.mkdir()
began = time.time()
try:
    oq.run_ai("claude", "Prove it.", {"type": "object"}, work, None, False, 2)
    err = None
except RuntimeError as e:
    err = str(e)
took = time.time() - began
pid = int(open(sys.argv[3]).read())
alive = True
for _ in range(40):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        alive = False
        break
    time.sleep(0.05)
if alive:
    os.kill(pid, 9)
print(json.dumps({"err": err, "took": took, "alive": alive}))
`, CLIENT, path.join(tmp, 'work'), pidFile], { env, encoding: 'utf8', timeout: 90000 });
  const r = JSON.parse(out.trim().split('\n').pop());
  assert.match(r.err, /did not finish within 2 seconds/);
  assert.ok(r.took < 15, `returned after ${r.took} s, not at the time limit`);
  assert.equal(r.alive, false, 'the process the wrapper started was stopped too');
});
