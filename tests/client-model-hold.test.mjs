// Regression (10 December 2026): Claude said "You've hit your Fable limit · resets Dec 15 at 3am (Europe/Paris)", a weekly limit of
// Fable alone, while Opus and Sonnet still worked. The client held all of Claude, and read no reset time in that text, so it asked
// again every hour for five days, holding Claude's other work each time. The limit now holds the Fable family only, until its reset:
// the work set to Fable waits, a proof search on Fable waits (or stops, as set), and everything else goes on with Claude's other models.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
let home;
before(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-model-hold-')); });
after(() => fs.rmSync(home, { recursive: true, force: true }));
const python = (code) => {
  fs.rmSync(path.join(home, 'usage.json'), { force: true });
  const r = spawnSync('python3', ['-c', `import importlib.util, json, sys, time, pathlib
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
${code}`, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: home, OQ_CONFIG_DIR: home } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};
const FABLE = "You've hit your Fable limit · resets Dec 15 at 3am (Europe/Paris). Switch to another model.";
// The same message with a reset three days ahead: the hold test runs on any day (on 15 December, "Dec 15 at 3am" had passed).
const AHEAD = new Date(Date.now() + 3 * 86400e3);
const SOON = `You've hit your Fable limit · resets ${AHEAD.toLocaleString('en-US', { month: 'short' })} ${AHEAD.getDate()} at 3am (Europe/Paris).`;

test('a limit of one Claude model holds that family only, until the date it gives', () => {
  const [msg, family, until, holds, models, claudeDay] = python(`try:
    oq.check_limit_text(${JSON.stringify(SOON)}, "claude")
except oq.LimitReached as e:
    oq.hold_limit(e, "claude")
    d = oq.Ledger().read()
    reset = time.localtime(e.until)
    print(json.dumps([str(e), e.family, [reset.tm_mon, reset.tm_mday, reset.tm_hour], d["holds"], sorted(d["model_holds"]), oq.day_for(d, "claude")["blocked_until"]]))`);
  assert.equal(msg, 'Claude reports that its Fable limit is reached: its other models keep working.');
  assert.equal(family, 'fable');
  assert.deepEqual(until, [AHEAD.getMonth() + 1, AHEAD.getDate(), 3], 'held until the date given, 3am');
  assert.deepEqual(holds, {}, 'Claude itself is not held');
  assert.deepEqual(models, ['claude:fable']);
  assert.equal(claudeDay, 0, 'Claude\'s other work is allowed');
});

test('a whole-subscription limit still holds all of Claude', () => {
  const [family, holds] = python(`try:
    oq.check_limit_text("You've hit your 5-hour limit · resets 11pm", "claude")
except oq.LimitReached as e:
    oq.hold_limit(e, "claude")
    print(json.dumps([e.family, sorted(oq.Ledger().read()["holds"])]))`);
  assert.equal(family, null);
  assert.deepEqual(holds, ['claude']);
});

test('a held model is not called again, by alias or exact name; the other models are', () => {
  const out = python(`calls = []
class P:
    returncode, stdout, stderr = 0, json.dumps({"is_error": False, "result": "", "structured_output": {"ok": "ok"}, "modelUsage": {"claude-opus-5-5": {}}}), ""
oq.run_tree = lambda cmd, **k: (calls.append(cmd[cmd.index("--model") + 1] if "--model" in cmd else None), P())[1]
oq.Ledger().block("Claude reports that its Fable limit is reached.", time.time() + 3600, "claude", "fable")
seen, home_dir = [], oq.data_dir()
home_dir.mkdir(parents=True, exist_ok=True)
for m in ("fable", "claude-fable-5-2", "opus", "claude-sonnet-5-5"):
    try:
        oq.run_ai_once("claude", "Say ok.", {"type": "object", "properties": {"ok": {"type": "string"}}}, pathlib.Path(home_dir), m, False, 60)
        seen.append([m, "ran"])
    except oq.LimitReached as e:
        seen.append([m, e.family])
print(json.dumps([seen, calls]))`);
  assert.deepEqual(out[0], [['fable', 'fable'], ['claude-fable-5-2', 'fable'], ['opus', 'ran'], ['claude-sonnet-5-5', 'ran']]);
  assert.deepEqual(out[1], ['opus', 'claude-sonnet-5-5'], 'no call is spent on the held model');
});

test('a proof search on the held model waits; one on another model runs', () => {
  const [fable, opus] = python(`oq.Ledger().block("Claude reports that its Fable limit is reached.", time.time() + 3600, "claude", "fable")
run = {"engine": "claude", "project_id": 999, "stop_session": 40, "stop_weekly": 50}
print(json.dumps([oq.danus_block({**run, "model": "claude-fable-5-2"}), oq.danus_block({**run, "model": "claude-opus-5-5"})]))`);
  assert.match(fable[0], /Fable limit is reached/); assert.ok(fable[1] > Date.now() / 1000);
  assert.equal(opus, null);
});

test('the client leaves aside the kinds set to a held model, and the held model among reviewers', () => {
  const body = python(`oq.Ledger().block("Claude reports that its Fable limit is reached.", time.time() + 3600, "claude", "fable")
limits = oq.load_limits()
oq.guard = lambda p: (True, "", None, {**limits, "kinds": list(oq.KINDS), "task_minutes": 0})
oq.refresh_procedures = lambda api: []
oq.claim_models = lambda opts, kinds: {k: ("fable" if k == "derive" else "opus") for k in kinds}
oq.review_models = lambda opts: ["claude-fable-5-2", "opus", "gpt-6.1-sol"]
got = {}
def claim(api, opts, body):
    got.update(body); return None, None
oq.claim_task = claim
opts = type("O", (), {"kinds": ["extract", "derive", "review"], "provider": "claude", "model": None, "timeout": 600, "hold": None})()
oq.work_once(None, opts, "mac")
print(json.dumps({"kinds": got.get("kinds"), "review": got.get("models", {}).get("review")}))`);
  assert.deepEqual(body.kinds, ['extract', 'review'], 'proof work set to Fable waits');
  assert.deepEqual(body.review, ['opus', 'gpt-6.1-sol'], 'Fable is not offered as a reviewer');
});

test('when every kind is set to the held model, the client says why it waits', () => {
  const hold = python(`oq.Ledger().block("Claude reports that its Fable limit is reached: its other models keep working.", time.time() + 3600, "claude", "fable")
limits = oq.load_limits()
oq.guard = lambda p: (True, "", None, {**limits, "kinds": list(oq.KINDS), "task_minutes": 0})
oq.refresh_procedures = lambda api: []
oq.claim_models = lambda opts, kinds: {k: "fable" for k in kinds}
opts = type("O", (), {"kinds": ["derive"], "provider": "claude", "model": None, "timeout": 600, "hold": None})()
print(json.dumps([oq.work_once(None, opts, "mac"), opts.hold[0]]))`);
  assert.deepEqual(hold, [false, 'Claude reports that its Fable limit is reached: its other models keep working.']);
});

test('reset times: a date, a weekday, an hour, and next year\'s date', () => {
  const out = python(`now = time.mktime((2026, 12, 10, 12, 0, 0, 0, 0, -1))
f = lambda t: time.strftime("%Y-%m-%d %H:%M", time.localtime(oq.next_clock(t, now)))
print(json.dumps([f(${JSON.stringify(FABLE)}), f("resets Mon 12:00am"), f("resets 3:45pm"), f("resets 11am"), f("resets Jan 2 at 9pm")]))`);
  assert.deepEqual(out, ['2026-12-15 03:00', '2026-12-14 00:00', '2026-12-10 15:45', '2026-12-11 11:00', '2027-01-02 21:00']);
});
