// Regression (live, Hindman project, fact 1183, 8 December 2026): after a gap no AI could repair, the AI asked for natural corrections
// proposed the fact's own statement, reworded ("For each fixed addition-like f (in the computable sense of Definition 1.1), ..."), with a
// complete new proof, and the checker accepted it, writing "it is the original fact". The platform recognised a restated fact only when
// written the same way up to spaces and dollars, so it asked a member to replace the fact by itself. The checker now says whether a
// proposal states the same result ("same_as_fact"), and a member can say so too: its proof joins the fact as another proof.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { correctionView } from '../public/assets/js/repair-model.js';

let app; let ann; let bob; let key;
before(async () => {
  app = await startApp(); ann = await app.signIn('0000-0002-1825-0097'); bob = await app.signIn('0000-0001-5109-3700');
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

const claim = (pid, kind, model) => app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: model, ai_model: model, project_id: pid, kinds: [kind], models: { [kind]: [model] }, features: ['procedures', 'review'], capabilities: ['document', 'web_search'] });
const answer = (t, model, ans) => app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: model, generation_seconds: 20, answer: ans });
const fact = async (fid) => (await app.call(ann, 'GET', `/api/facts/${fid}`)).data;
const reworded = { title: 'Weihrauch reductions', statement: 'For each fixed addition-like $f$ (in the sense of Definition 1.1), $P\\le_W Q_f$.', proof: 'A complete uniform proof.', from_source: true, why: 'Page 11.' };
const weaker = { title: 'Weihrauch reductions, weaker', statement: 'For each fixed addition-like $f$, $P\\le_c Q_f$.', proof: 'Another proof.', from_source: false, why: 'Weaker.' };

async function proposed(title, list, sameAsFact) {
  const pid = (await app.call(ann, 'POST', '/api/projects', { title, question_html: '<p>Q</p>' })).data.id;
  const fid = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: [
    { ref: 'a', title: 'Weihrauch reductions', kind: 'proposition', labels: ['conclusion'], method: 'deduced', statement_text: 'If $f$ is addition-like, then $P\\le_W Q_f$.', proof_text: 'The constructions are uniform.' }] })).data.created[0].id;
  assert.equal((await app.call(ann, 'POST', `/api/facts/${fid}/correction`, { request_text: 'The uniformity is not proved: give the statement that holds.' })).status, 201);
  let t = (await claim(pid, 'statement_fix', 'gpt-5.5')).data.task;
  const cid = t.context.corrections[0].correction_id;
  await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: cid, outcome: 'corrected', proposals: list, explanation: 'x' }] });
  t = (await claim(pid, 'fix_check', 'claude-sonnet-5-5')).data.task;
  assert.match(t.instructions || JSON.stringify(t), /same_as_fact/, 'the checker is asked');
  const r = await answer(t, 'claude-sonnet-5-5', { summary: '', checks: list.map((_, i) => ({ correction_id: cid, proposal: i, verdict: 'correct', same_as_fact: sameAsFact[i], explanation: i ? 'A weaker result.' : 'It is the original fact, reworded.' })) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return { pid, fid, cid };
}

test('a proposal the checker reads as the fact itself, reworded, joins the fact as another proof', async () => {
  const { fid } = await proposed('Checker', [reworded], [true]);
  const f = await fact(fid);
  assert.equal(f.corrections[0].state, 'kept', 'nothing for a member to decide');
  assert.ok(f.corrections[0].proposals[0].as_proof, 'added as a proof');
  assert.ok(f.proofs.some((p) => /complete uniform proof/.test(p.body_html) && p.reviews.some((v) => v.verdict === 'correct')), 'with the check as its review');
  assert.equal(f.retracted_at, null); assert.match(f.statement_text, /^If \$f\$ is addition-like/, 'the statement stays');
  assert.match(correctionView(f.corrections[0]).head, /statement stands, with a new proof/);
});

test('a member says an accepted proposal states the fact: its proof joins the fact, the other proposal still waits', async () => {
  const { fid, cid } = await proposed('Member', [reworded, weaker], [false, false]);
  let f = await fact(fid);
  assert.equal(f.corrections[0].state, 'decide');
  const view = correctionView(f.corrections[0]);
  assert.ok(view.sameAsFact, 'the action is offered'); assert.match(view.sameAsFact.hint, /statement and the facts that rely on it stay/);
  assert.equal((await app.call(key, 'POST', `/api/corrections/${cid}/as-proof`, { proposal: 0 })).status, 403, 'a person decides');
  assert.equal((await app.call(bob, 'POST', `/api/corrections/${cid}/as-proof`, { proposal: 0 })).status, 403, 'a member of the project');
  assert.equal((await app.call(ann, 'POST', `/api/corrections/${cid}/as-proof`, { proposal: 5 })).status, 422);
  assert.equal((await app.call(ann, 'POST', `/api/corrections/${cid}/as-proof`, {})).status, 422);
  const r = await app.call(ann, 'POST', `/api/corrections/${cid}/as-proof`, { proposal: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  f = await fact(fid);
  const c = f.corrections[0];
  assert.equal(c.state, 'decide', 'the weaker statement still waits'); assert.ok(c.proposals[0].as_proof); assert.ok(!c.proposals[1].as_proof);
  assert.ok(f.proofs.some((p) => /complete uniform proof/.test(p.body_html)));
  assert.equal(f.retracted_at, null);
  assert.equal(correctionView(c).steps.at(-1).what, 'Kept the statement and added a proposal\'s proof as another proof');
  assert.equal((await app.call(ann, 'POST', `/api/corrections/${cid}/as-proof`, { proposal: 0 })).status, 422, 'once');
  assert.equal((await app.call(ann, 'POST', `/api/corrections/${cid}/as-proof`, { proposal: 1 })).status, 200);
  assert.equal((await fact(fid)).corrections[0].state, 'kept', 'nothing left to choose');
});
