// A proof search builds on the project's database: the native prover's tools read the facts, what it may build on, and the
// question's strategies from the proving context (ProverToolbox in client/oq.py). Kept from the tests of the Danus merge, removed
// with Danus on 15 December 2026.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097'; const EVE = '0000-0003-1415-9265';
let app; let key; let pid; let qid; let id;

before(async () => {
  app = await startApp(); const ann = await app.signIn(ANN); await app.signIn(EVE);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Merge', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Triples?' })).data.id;
  const F = (ref, extra) => ({ ref, title: ref, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `S ${ref}.`, proof_text: `P ${ref}.`, ...extra });
  id = Object.fromEntries((await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: [
    F('base'), F('above', { depends_on: ['base'] }), F('loose', { depends_on: ['above'] }), F('doubt'),
  ] })).data.created.map((x) => [x.ref, x.id]));
  for (const f of ['base', 'above', 'doubt']) await app.call(ann, 'POST', `/api/facts/${id[f]}/reviews`, { verdict: 'correct' });
  await app.call(ann, 'POST', `/api/facts/${id.doubt}/reviews`, { verdict: 'incorrect', statement: 'false', body_text: 'Counterexample.' });
  await app.call(ann, 'POST', `/api/questions/${qid}/strategies`, { title: 'Use ultrafilters', body_text: 'Idempotents.', status: 'active' });
});
after(() => { app?.stop(); });

test('the platform gives a proof search every fact, what it may build on, and the question\'s strategies', async () => {
  const r = await app.call(key, 'GET', `/api/projects/${pid}/proving-context?question=${qid}`);
  assert.equal(r.status, 200);
  const f = Object.fromEntries(r.data.facts.map((x) => [x.title, x]));
  assert.equal(f.base.trusted, true); assert.equal(f.above.trusted, true); assert.deepEqual(f.above.deps, [id.base]);
  assert.equal(f.loose.trusted, false, 'nobody checked it'); assert.equal(f.doubt.trusted, false, 'disputed'); assert.equal(f.doubt.status, 'disputed');
  assert.equal(f.above.statement, 'S above.'); assert.equal(f.above.proof, 'P above.'); assert.equal(f.above.revision, 1);
  assert.deepEqual(r.data.strategies.map((s) => [s.title, s.status, s.body]), [['Use ultrafilters', 'active', 'Idempotents.']]);
  const eve = await app.signIn(EVE);
  assert.equal((await app.call(eve, 'GET', `/api/projects/${pid}/proving-context`)).status, 403);
});
