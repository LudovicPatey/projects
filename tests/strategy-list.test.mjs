// A question worked on by provers gathers many strategies (live, 8 December 2026): its list is searchable, with tabs for the
// strategies of the members and those an AI wrote, and a status filter, like its list of linked facts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAiStrategy, strategyCounts, strategyRows } from '../public/assets/js/questions-model.js';

const s = (id, status, title, ai, body = '') => ({ id, status, title, body_text: body, updated_at: `2026-12-0${id}`,
  revisions: [{ revision_no: 2, ai_model: null }, { revision_no: 1, ai_model: ai ? 'claude-fable-5-2' : null }] });
const list = [s(1, 'active', 'Ultrafilter route', false, 'Use idempotents.'), s(2, 'idea', 'Prover lane: 2-adic blocks', true, 'Freeze the labels.'),
  s(3, 'failed', 'Prover lane: request colourings', true), s(4, 'active', 'Forcing with reservoirs', false, 'Terminal configurations.')];

test('an AI strategy is one whose first version an AI wrote, whoever revised it since', () => {
  assert.equal(isAiStrategy(list[1]), true);
  assert.equal(isAiStrategy(list[0]), false);
  assert.equal(isAiStrategy({ revisions: [{ ai_model: 'gpt-6.2-astra' }, { ai_model: null }] }), false, 'a member\'s strategy revised by an AI stays the members\'');
});

test('counts by origin, and by status within the origin chosen', () => {
  const all = strategyCounts(list);
  assert.deepEqual([all.all, all.members, all.ai], [4, 2, 2]);
  assert.deepEqual(all.status, { active: 2, idea: 1, failed: 1 });
  assert.deepEqual(strategyCounts(list, 'ai').status, { idea: 1, failed: 1 });
});

test('filters by origin, status and words of the title or description, and keeps the open strategy', () => {
  assert.deepEqual(strategyRows(list, { origin: 'ai' }).map((x) => x.id), [2, 3]);
  assert.deepEqual(strategyRows(list, { origin: 'members' }).map((x) => x.id), [4, 1], 'in the usual order: active first, the latest first');
  assert.deepEqual(strategyRows(list, { status: 'active' }).map((x) => x.id), [4, 1]);
  assert.deepEqual(strategyRows(list, { query: 'freeze LABELS' }).map((x) => x.id), [2], 'words of the description, any case');
  assert.deepEqual(strategyRows(list, { query: 'prover lane' }).map((x) => x.id), [2, 3]);
  assert.deepEqual(strategyRows(list, { origin: 'ai', keep: 1 }).map((x) => x.id), [1, 2, 3], 'the strategy being read is not hidden by a filter');
});
