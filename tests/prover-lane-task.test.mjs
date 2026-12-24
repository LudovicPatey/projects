// A lane's task reaches its workers whole (24 December 2026: the platform kept the first 4000 characters and dropped the rest without
// a word: 14 of 38 tasks written by the leads of six real searches stopped mid-sentence for the workers who had to do them).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

let app, key, campaign;

before(async () => {
  app = await startApp();
  const owner = await app.signIn('0000-0002-1825-0097');
  const pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Long tasks' })).data.id;
  key = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'Research client' })).data.token };
  campaign = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { goal: 'Find a separation.' })).data;
});
after(() => app?.stop());

test('a long task is kept whole, and one beyond the limit says that it was cut', async () => {
  const claim = async () => (await app.call(key, 'POST', `/api/prover/campaigns/${campaign.id}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-6' })).data;
  const first = (await claim()).round;
  assert.equal(first.kind, 'lead');
  const long = `${'é step. '.repeat(850)}LAST STEP`, huge = 'x'.repeat(30000);
  assert.ok(long.length > 6688, 'as long as the longest task of a real plan');
  assert.equal((await app.call(key, 'POST', `/api/prover/rounds/${first.id}/lead`, { summary: 'S', guidance: 'G', lanes: [{ title: 'Long', task: long }, { title: 'Huge', task: huge }] })).status, 200);
  const lanes = (await claim()).campaign.guidance.lanes;
  assert.equal(lanes[0].task, long);
  assert.equal(lanes[1].task.length, 12000);
  assert.match(lanes[1].task, /The rest of this task was cut: a lane's task has at most 12000 characters\.\]$/);
});
