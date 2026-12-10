// A model the account cannot use, or an AI service the computer cannot reach, is not the task's fault. On a Windows computer
// running codex (29 November - 7 December 2026), 61 tasks failed for good on "The 'gpt-6.2-sol' model is not supported when using
// Codex with a ChatGPT account" and 58 on codex failing to start or connect. The error kept for them was codex's stderr log
// ("ERROR codex_models_manager::manager: failed to refresh available models"), which hid the real cause written on stdout.
// The client now reads codex's own error event, gives the task back and waits, as for a usage limit.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
let tmp; let n = 0;

const MODEL_EVENT = JSON.stringify({ type: 'turn.failed', error: { message: JSON.stringify({ detail: "The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.", error: { type: 'invalid_request_error', code: 'model_not_found', message: "The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account." } }) } });
const LOG = '2026-12-07T08:28:43.554928Z ERROR codex_models_manager::manager: failed to refresh available models: timeout waiting for child process to exit';

// A codex that fails as that one did: FAKE_MODE "model" writes the model error on stdout under log lines on stderr; "start"
// writes only the log lines; "bug" a real error of the task.
const FAKE_CODEX = `#!/usr/bin/env python3
import os, sys
sys.stdin.read()
mode = os.environ["FAKE_MODE"]
if mode == "model":
    print(${JSON.stringify(MODEL_EVENT)})
if mode == "bug":
    sys.stderr.write("thread 'main' panicked: index out of bounds\\n")
sys.stderr.write(${JSON.stringify(LOG)} + "\\n" + ${JSON.stringify(LOG)} + "\\n")
sys.exit(1)
`;

const run = (mode) => {
  n += 1;
  const dir = path.join(tmp, `c${n}`); const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'codex'), FAKE_CODEX, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: dir, OQ_CONFIG_DIR: path.join(dir, 'config'), FAKE_MODE: mode };
  const out = execFileSync('python3', ['-c', `
import importlib.util, json, pathlib, sys, tempfile, time
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.data_dir().mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as t:
    try:
        oq.run_ai_once("codex", "Do it.", oq.strict({"summary": {"type": "string"}}), pathlib.Path(t), "gpt-6.2-sol", False, 60)
        print(json.dumps({"kind": "answer"}))
    except oq.LimitReached as e:
        print(json.dumps({"kind": "hold", "text": str(e), "tool": e.tool, "minutes": round((e.until - time.time()) / 60)}))
    except RuntimeError as e:
        print(json.dumps({"kind": "fail", "text": str(e)}))
`, CLIENT], { env, encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop());
};

before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-service-errors-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('a model the account cannot use gives the task back and holds the client, saying which model to change', () => {
  const r = run('model');
  assert.equal(r.kind, 'hold', JSON.stringify(r));
  assert.equal(r.tool, 'codex');
  assert.equal(r.text, "ChatGPT cannot use the model gpt-6.2-sol with this account: choose another model in the client's settings.");
  assert.equal(r.minutes, 60);
});

test('codex failing to start gives the task back for a few minutes instead of failing it', () => {
  const r = run('start');
  assert.equal(r.kind, 'hold', JSON.stringify(r));
  assert.equal(r.minutes, 10);
});

test('a real error is still a failure, and keeps its cause instead of codex log lines', () => {
  const r = run('bug');
  assert.equal(r.kind, 'fail');
  assert.match(r.text, /panicked: index out of bounds/);
  assert.doesNotMatch(r.text, /codex_models_manager/);
});

test('the cause of a failed run is read from codex events before its log lines', () => {
  const out = execFileSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
print(json.dumps([oq.codex_error(sys.argv[2], sys.argv[3]), oq.codex_error("", sys.argv[3])]))
`, CLIENT, MODEL_EVENT, `${LOG}\n${LOG}`], { encoding: 'utf8' });
  const [event, logs] = JSON.parse(out);
  assert.equal(event, "The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account. model_not_found");
  assert.match(logs, /failed to refresh available models/, 'with nothing else, the log lines are what there is');
});

// Regression (10 December 2026): Claude Code says "[claude-code:unrecognized_model]" for a model it does not know, such as a fixed
// version Anthropic retired. That text was not read as a refused model, so the task failed without saying to choose another model.
test('a Claude model that Claude Code does not recognize is a refused model, named in the message', () => {
  const out = execFileSync('python3', ['-c', `import importlib.util
spec = importlib.util.spec_from_file_location("oq", ${JSON.stringify(CLIENT)}); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
try:
    oq.check_service_text('[claude-code:unrecognized_model] {"model":"claude-fable-5","query_source":"sdk"}', "claude", "claude-fable-5")
    print("not refused")
except oq.LimitReached as e:
    print(e)`], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: tmp } });
  assert.equal(out.trim(), "Claude cannot use the model claude-fable-5 with this account: choose another model in the client's settings.");
});
