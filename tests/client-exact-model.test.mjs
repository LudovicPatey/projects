// Reported on 30 December 2026: "the verifier account lacks access to model sol". A search was started while the page had just begun to
// read the list of the account's models. The client did not wait for a list something else was reading, and sent ChatGPT the name of the
// family, "sol", which it refuses, for the whole run. The agents, on an exact version chosen by hand, worked.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const CLIENT = path.resolve(process.env.OQ_TEST_CLIENT || 'client/oq.py');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-exact-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const LOAD = `import importlib.util, json, pathlib, sys, threading, time
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.codex_default_model = lambda: None
reads = []
def account(*ids, delay=0):
    def read(timeout=10):
        reads.append(1); time.sleep(delay)
        return [{"id": x, "label": x, "default": i == 0} for i, x in enumerate(ids)]
    oq.read_codex_models = read
`;
const python = (code, prefs = {}, bin) => {
  const home = fs.mkdtempSync(path.join(tmp, 'c')); fs.writeFileSync(path.join(home, 'prefs.json'), JSON.stringify(prefs));
  const r = spawnSync('python3', ['-c', LOAD + code, CLIENT], { encoding: 'utf8', timeout: 60000,
    env: { ...process.env, OQ_CONFIG_DIR: home, HOME: home, CODEX_HOME: home, ...(bin ? { PATH: `${bin}:${process.env.PATH}` } : {}) } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};

test('a search started while the list is loading waits for it, and checks proofs with an exact version', () => {
  const [agents, verifier, n] = python(`account("gpt-6.3-astra", "gpt-6.2-sol", delay=1)
oq.codex_models()  # a page of the app
s = oq.prover_settings("codex", {"model": "gpt-6.3-astra", "lead_model": "gpt-6.3-astra"}, wait=True)
print(json.dumps([s["model"], oq.verifier_model_for("codex"), len(reads)]))`);
  assert.deepEqual([agents, verifier, n], ['gpt-6.3-astra', 'gpt-6.2-sol', 1], 'and the list is read once');
});

test('many at once share one load, and a page never waits', () => {
  const [names, n, page] = python(`account("gpt-6.3-astra", "gpt-6.2-sol", delay=1)
t = time.time(); oq.codex_models(); page = time.time() - t
out = []; ts = [threading.Thread(target=lambda: out.append(oq.verifier_model_for("codex"))) for _ in range(8)]
[x.start() for x in ts]; [x.join() for x in ts]
print(json.dumps([out, len(reads), page]))`);
  assert.deepEqual(names, Array(8).fill('gpt-6.2-sol')); assert.equal(n, 1); assert.ok(page < 0.5, `${page} s`);
});

test('a list that cannot be read is asked for again a minute later, not an hour later, and blocks nobody', () => {
  const [first, soon, later, n] = python(`account()
first = oq.verifier_model_for("codex"); account("gpt-6.3-astra", "gpt-6.2-sol"); soon = oq.verifier_model_for("codex")
real = time.time; time.time = lambda: real() + 61
print(json.dumps([first, soon, oq.verifier_model_for("codex"), len(reads)]))`);
  assert.deepEqual([first, soon, later, n], [null, null, 'gpt-6.2-sol', 2]);
  const crash = python(`def boom(timeout=10): raise RuntimeError("x")
oq.read_codex_models = boom
try: oq.codex_models(True)
except RuntimeError: pass
t = time.time(); oq.codex_models(True); print(json.dumps([oq.CODEX_MODELS["busy"], time.time() - t]))`);
  assert.equal(crash[0], false); assert.ok(crash[1] < 1);
});

// A pretend Codex that writes down how it was called.
const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'codex'), `#!/usr/bin/env python3
import json, os, sys
a = sys.argv[1:]
if "exec" not in a: sys.exit(1)
json.dump(a, open(os.path.join(os.environ["HOME"], "called.json"), "w"))
open(a[a.index("-o") + 1], "w").write('{"ok": "ok"}')
`, { mode: 0o755 });
const sent = (setup, model) => python(`${setup}
w = pathlib.Path(sys.argv[1]).parent; import tempfile, os
d = pathlib.Path(tempfile.mkdtemp())
_, used, _ = oq.run_ai_once("codex", "x", oq.strict({"ok": {"type": "string"}}), d, ${JSON.stringify(model)}, False, 60)
a = json.load(open(os.path.join(os.environ["HOME"], "called.json")))
print(json.dumps([a[a.index("--model") + 1] if "--model" in a else None, used]))`, {}, bin);

test('ChatGPT is never sent a name without its version, whatever path gave it', () => {
  assert.deepEqual(sent('account("gpt-6.3-astra", "gpt-6.2-sol")', 'sol'), ['gpt-6.2-sol', 'gpt-6.2-sol']);
  assert.equal(sent('account("gpt-6.3-astra")', 'sol')[0], 'gpt-6.3-astra', 'an account without Sol: its own default');
  assert.equal(sent('account()', 'sol')[0], null, 'an unknown list: Codex chooses');
  assert.equal(sent('account("gpt-6.3-astra")', 'gpt-5.5-codex')[0], 'gpt-5.5-codex', 'an exact name is left as it is');
});

test('Claude keeps its short names, which Claude Code understands', () => {
  assert.deepEqual(python('print(json.dumps([oq.exact_model("claude", "opus"), oq.exact_model("codex", None)]))'), ['opus', null]);
});
