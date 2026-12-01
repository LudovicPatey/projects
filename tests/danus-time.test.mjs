// A proof search's agents know their time, and a round in progress is not lost: when the time is up they finish it (client/oq.py).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

const py = (body) => execFileSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oq", "client/oq.py"); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
${body}`], { encoding: 'utf8' });

test('the agents are told their time, and to save what they learn as they go', () => {
  const out = JSON.parse(py(`print(json.dumps([oq.danus_time_note({"minutes": 30}), oq.danus_time_note({"minutes": 30, "finish_round": False}), oq.danus_time_note({"minutes": 0})]))`));
  assert.match(out[0], /^## Time\nThis run has about 30 minutes of work in all\. When it is up, each agent finishes the round it is in \(at most 60 more minutes\)/);
  assert.match(out[0], /nothing of an unfinished session is kept/);
  assert.match(out[0], /gm_add/); assert.match(out[0], /fact_submit/);
  assert.match(out[1], /every agent stops at once, even in the middle of a round/);
  assert.match(out[2], /no time limit/);
});

test('a round is in progress while the status of some agent says "running"', () => {
  const out = JSON.parse(py(`print(json.dumps([oq.danus_rounds_running(x) for x in [
  '{"worker": "high", "state": "running", "round": 1}{"worker": "low", "state": "stopped"}',
  '{"worker": "high", "state": "stopped"}\\n{"worker": "low", "state": "idle"}', '', 'not json']]))`));
  assert.deepEqual(out, [true, false, false, false]);
});

test('a run lets its agents finish their round unless asked not to', () => {
  const out = JSON.parse(py(`
oq.load_limits = lambda: {"max_session_percent": 50, "max_weekly_percent": 50, "danus_workers": 1}
print(json.dumps([oq.clean_run({"project_id": 1})["finish_round"], oq.clean_run({"project_id": 1, "finish_round": False})["finish_round"]]))`));
  assert.deepEqual(out, [true, false]);
});
