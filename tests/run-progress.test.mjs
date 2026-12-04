// Where a long AI run stands, as the question and the AI page show it (run-progress.js). Asked on 4 December 2026: a proof search
// stopped at Claude's limit and nothing on the platform said so, nor what its agents had done.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runProgress, SILENT_MINUTES } from '../public/assets/js/run-progress.js';

const now = Date.UTC(2026, 11, 4, 15, 0, 0);
const sql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const P = (o = {}) => ({ state: 'running', active_seconds: 4500, facts: 0, billing: 'api', agents: [{ name: 'high', state: 'running', round: 2 }],
  steps: [{ kind: 'tool', text: 'fact_search: triple jump', role: 'worker', at: now / 1000 - 600 }, { kind: 'text', text: 'Trying the coding step.', role: 'worker', at: now / 1000 - 30 }],
  received_at: sql(now - 20000), ...o });

test('a running search says what it did, on which billing, and its steps newest first', () => {
  const r = runProgress(P(), { now });
  assert.deepEqual([r.label, r.tone, r.active], ['Running', 'info', true]);
  assert.equal(r.line, 'No new fact so far · 75 min of work · Claude on its API key');
  assert.deepEqual(r.agents, [{ name: 'high', text: 'round 2, working', bad: false }]);
  assert.deepEqual(r.steps.map((x) => [x.text, x.who]), [['Trying the coding step.', 'just now'], ['fact_search: triple jump', '10 min ago']]);
});

test('a wait says why and when it resumes; an error names the agent that stopped', () => {
  const w = runProgress(P({ state: 'waiting', reason: "Claude's 5-hour limit is reached", retry_at: now / 1000 + 3600 }), { now });
  assert.equal(w.label, 'Waiting');
  assert.match(w.reason, /^Claude's 5-hour limit is reached\. It resumes on its own at about /);
  const f = runProgress(P({ state: 'running', agents: [{ name: 'high', state: 'error', round: 5, error: '5 consecutive failed rounds' }] }), { status: 'failed', now });
  assert.deepEqual([f.label, f.tone, f.active], ['Stopped on an error', 'bad', false], 'the task ended even if its client never sent its last state');
  assert.deepEqual(f.agents, [{ name: 'high', text: 'round 5, stopped: 5 consecutive failed rounds', bad: true }]);
  assert.equal(runProgress(P(), { status: 'done', now }).label, 'Stopped');
});

test('a run whose client went silent says so rather than seeming to work', () => {
  const r = runProgress(P({ received_at: sql(now - (SILENT_MINUTES + 1) * 60000) }), { now });
  assert.deepEqual([r.label, r.tone, r.active], ['Not heard from', 'warn', false]);
  assert.match(r.reason, /asleep or the client closed/);
  assert.equal(runProgress(null), null);
});
