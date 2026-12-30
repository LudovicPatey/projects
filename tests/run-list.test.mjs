// Asked on 8 December 2026: a question with ten proof runs (one under way, nine ended in the last hours) showed them as ten cards above
// its two strategies, in the order they were asked. They are now a list of their own, like the linked facts: under way first, then the
// ended ones newest first, with tabs Under way / Ended and a search over what each row shows, its reason and its agents' steps.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { RUN_PHASES, aiWorkRows, runCounts, runRows } from '../public/assets/js/questions-model.js';

const ended = (id, at, model, reason, steps = []) => ({ id, kind: 'derive', status: 'done', client: 'Computer (prover)', ai_model: model, owner: 'Ada', finished_at: at,
  progress: { state: 'stopped', reason, facts: 0, steps: steps.map((text) => ({ text, kind: 'text' })) } });
const work = [
  ended(1, '2026-12-08 08:00:00', 'claude-fable-5-2', 'your request'),
  ended(2, '2026-12-08 10:00:00', 'gpt-6.2-sol', 'weekly usage at 75% (stop set at 50%)'),
  { id: 3, kind: 'derive', status: 'running', client: 'Computer (claude)', ai_model: 'claude-fable-5-2', owner: 'Ada', started_at: '2026-12-08 09:00:00', progress: { state: 'running' } },
  ended(4, '2026-12-08 09:30:00', 'gpt-6.2-astra', 'Daily token limit reached.', ['Fact 2023 submitted on block sizes']),
  { id: 5, kind: 'derive', status: 'pending', requested_by: 'Bo', created_at: '2026-12-08 11:00:00' },
];
const rows = aiWorkRows(work, []);

test('runs under way come first, then the ended ones newest first', () => {
  assert.deepEqual(runRows(rows).map((w) => w.id), [3, 5, 2, 4, 1]);
  assert.deepEqual(runCounts(rows), { all: 5, now: 2, ended: 3 });
  assert.deepEqual(runRows(rows, { phase: 'ended' }).map((w) => w.id), [2, 4, 1]);
  assert.deepEqual(runRows(rows, { phase: 'now' }).map((w) => w.id), [3, 5]);
  assert.deepEqual(Object.keys(RUN_PHASES), ['all', 'now', 'ended']);
});

test('the search finds a run by its model, its reason or one of its steps', () => {
  assert.deepEqual(runRows(rows, { query: 'astra' }).map((w) => w.id), [4]);
  assert.deepEqual(runRows(rows, { query: 'stop set' }).map((w) => w.id), [2]);
  assert.deepEqual(runRows(rows, { query: 'block sizes' }).map((w) => w.id), [4]);
  assert.deepEqual(runRows(rows, { query: 'fable', phase: 'now' }).map((w) => w.id), [3]);
  assert.deepEqual(runRows(rows, { query: 'nothing like it' }), []);
});

test('the question page lists the runs apart from the strategies, with tabs, a search and paging', () => {
  const view = fs.readFileSync('public/assets/js/views/questions.js', 'utf8');
  const runs = view.indexOf('<proof-runs :rows="aiWork" :title="rTitle" @changed="reload"/>'); const strategies = view.indexOf('<h2>Proof strategies');
  assert.ok(runs > 0 && runs < strategies, 'a section of its own, before the strategies');
  assert.ok(!view.slice(strategies).includes('class="q-ai-work"'), 'no run left among the strategies');
  for (const t of ['v-for="w in rPage"', 'aria-label="Search the proof runs"', 'v-for="o in rPhases"', 'No run matches.', '@click="rShown += 10"']) assert.ok(view.includes(t), t);
});
