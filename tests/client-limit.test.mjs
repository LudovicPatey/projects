// Asked on 8 December 2026: a computation on hold because of a limit set in the AI client (its daily caps, working hours, the share of
// the subscription it may use, the API key's monthly cap, a run's own stop) says where to change it; a hold on the AI subscription's
// own limit does not, since it only resets. Before, every hold read the same, on the client's page and on the platform.
// The reasons below are those the client writes (evaluate_limits, danus_block, claude_api_block), so that a change of their wording
// that the patterns no longer recognize fails here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { limitPlace, limitPointer } from '../public/assets/js/client-limit.js';
import { clientStatus } from '../public/assets/js/ai-model.js';
import { runProgress } from '../public/assets/js/run-progress.js';

const CLIENT = 'client/oq.py';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-client-limit-'));
const r = spawnSync('python3', ['-c', `import importlib.util, json, sys, time
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
L = {**oq.load_limits(), "paused": False, "hours": "", "tasks_per_day": 0, "minutes_per_day": 0, "tokens_per_day": 0, "max_session_percent": 50, "max_weekly_percent": 50}
day = {"tasks": 5, "seconds": 7200, "tokens": 10 ** 7}
h = time.localtime().tm_hour
why = lambda limits, d=day, w=None: oq.evaluate_limits(limits, d, w, h)[1]
out = {
  "limits": [why({**L, "tasks_per_day": 1}), why({**L, "minutes_per_day": 1}), why({**L, "tokens_per_day": 1}),
             why({**L, "hours": f"{(h + 2) % 24}-{(h + 3) % 24}"}), why(L, {"tasks": 0, "seconds": 0, "tokens": 0}, [{"name": "weekly", "used": 80}])],
  "paused": [why({**L, "paused": True})],
  "ai": [why(L, {**day, "blocked_until": time.time() + 600, "blocked_reason": "Claude reports that its limit is reached."}), "ChatGPT reports that its limit is reached."],
}
oq.save_limits({**oq.load_limits(), "ai_billing": {"claude": "api"}, "claude_api_cap_usd": 1})
oq.ApiSpend().add(5)
oq.save_claude_api_key("sk-ant-api03-" + "x" * 90)
out["accounts"] = [oq.claude_api_block()[0]]
oq.UsageReader.read = staticmethod(lambda tool, max_age=20: [{"name": "session", "used": 45}])
oq.save_limits({**oq.load_limits(), "max_session_percent": 90, "max_weekly_percent": 90, "minutes_per_day": 0, "tokens_per_day": 0, "hours": ""})
out["run"] = [oq.danus_block({"engine": "codex", "project_id": 1, "stop_session": 40, "stop_weekly": 50})[0]]
out["ui"] = oq.UI_HTML
print(json.dumps(out))`, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c') } });
assert.equal(r.status, 0, r.stderr);
const reasons = JSON.parse(r.stdout.trim().split('\n').pop());
const clientPlace = new Function(`${reasons.ui.match(/^const limitPlace=.*$/m)[0]}\nreturn limitPlace;`)();

test('each hold the client writes is placed where its limit is set, on the platform and on the client\'s page alike', () => {
  for (const place of ['limits', 'accounts', 'run', 'paused']) {
    assert.ok(reasons[place].length);
    for (const reason of reasons[place]) {
      assert.equal(limitPlace(reason), place, `platform: ${reason}`);
      assert.equal(clientPlace(reason), place, `client: ${reason}`);
    }
  }
  for (const reason of reasons.ai) {
    assert.equal(limitPlace(reason), null, `the AI's own limit: ${reason}`);
    assert.equal(clientPlace(reason), null);
  }
});

test('the platform says where to change a limit set in the client, and nothing more for the AI\'s own limit', () => {
  const held = (reason) => clientStatus({ hold: { reason, until: null } }).hint;
  assert.match(held(reasons.limits[1]), /client's Limits page/);
  assert.match(held(reasons.accounts[0]), /Accounts page/);
  assert.doesNotMatch(held(reasons.ai[0]), /Limits page|Accounts page/);
  const run = runProgress({ state: 'waiting', reason: reasons.limits[4], retry_at: Date.now() / 1000 + 600 });
  assert.match(run.reason, /Limits page/);
  assert.equal(limitPointer(reasons.ai[1]), '');
});

test('the client\'s page puts a button to the setting beside such a hold', () => {
  const ui = reasons.ui;
  assert.match(ui, /const limitLink=r=>\{const p=limitPlace\(r\);return p==='limits'\?'<button class="btn sm" data-go=limits/);
  assert.match(ui, /data-go=account title="Opens the Accounts page/);
  assert.match(ui, /<\/span><\/div>\$\{limitLink\(S\.reason\)\}<button class=btn data-a=stop>Stop<\/button>/, 'on Home');
  assert.match(ui, /\$\{r\.status==='waiting'\?limitLink\(r\.wait_reason\):''\}/, 'on Prove new facts');
});
