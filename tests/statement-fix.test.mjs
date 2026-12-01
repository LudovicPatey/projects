// A member says a statement is wrong. An AI proposes corrected statements with proofs, an AI of another company checks each one, and
// a member chooses which replace the fact: each becomes a new fact, the old one is retracted as superseded, and each fact that relied
// on it is read again by AIs. A member can undo it.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { correctionView, relinkView } from '../public/assets/js/repair-model.js';

const ANN = '0000-0002-1825-0097';
let app; let ann; let key;
const project = async (title) => (await app.call(ann, 'POST', '/api/projects', { title, question_html: '<p>Q</p>' })).data.id;
const F = (ref, deps = []) => ({ ref, title: ref, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `($\\mathsf{RCA}_0$) ${ref} holds.`, proof_text: `By $\\Sigma^0_1$ induction, for ${ref}.`, depends_on: deps });
const facts = async (pid, list) => Object.fromEntries((await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: list })).data.created.map((x) => [x.ref, x.id]));
const claim = (pid, kind, model) => app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: model, ai_model: model, project_id: pid, kinds: [kind], models: { [kind]: [model] }, features: ['procedures', 'review'], capabilities: ['document', 'web_search'] });
const answer = (t, model, ans) => app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: model, generation_seconds: 20, answer: ans });
const fact = async (fid) => (await app.call(ann, 'GET', `/api/facts/${fid}`)).data;
const ask = (fid, who = ann) => app.call(who, 'POST', `/api/facts/${fid}/correction`, { request_text: 'In the paper the lemma is over RCA, not RCA_0: full induction is allowed.' });
const proposals = [
  { title: 'lemma (RCA)', statement: '($\\mathsf{RCA}$) lemma holds.', proof: 'By induction on all formulas, as RCA allows.', from_source: true, why: 'The source states it over RCA, p. 3.' },
  { title: 'lemma (RCA_0 + ISigma^0_2)', statement: '($\\mathsf{RCA}_0 + \\mathsf{I}\\Sigma^0_2$) lemma holds.', proof: 'The induction used is Sigma^0_2.', from_source: false, why: 'Only Sigma^0_2 induction is used.' },
];

before(async () => {
  app = await startApp();
  ann = await app.signIn(ANN);
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

test('accepted proposals replace the fact as new facts; the old one is superseded; its dependents are read again; it can be undone', async () => {
  const pid = await project('Superseded');
  const id = await facts(pid, [F('lemma'), F('uses', ['lemma']), F('needs', ['lemma'])]);
  assert.equal((await ask(id.lemma, key)).status, 403, 'people only');
  assert.equal((await ask(id.lemma)).status, 201);
  assert.equal((await ask(id.lemma)).status, 409, 'one at a time');
  assert.equal((await claim(pid, 'statement_fix', 'claude-opus-5-5')).data.task, null, 'not the model that wrote the fact');
  let t = (await claim(pid, 'statement_fix', 'gpt-5.5')).data.task;
  const c = t.context.corrections[0];
  assert.deepEqual(c.used_by.map((x) => x.title).sort(), ['needs', 'uses'], 'the reviser sees what relies on the fact');
  assert.equal((await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: c.correction_id, outcome: 'corrected', proposals, explanation: 'RCA_0 is wrong.' }] })).status, 200);
  t = (await claim(pid, 'fix_check', 'claude-sonnet-5-5')).data.task;
  assert.equal(t.context.corrections[0].proposals.length, 2);
  await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [
    { correction_id: c.correction_id, proposal: 0, verdict: 'correct', explanation: 'As in the source.' },
    { correction_id: c.correction_id, proposal: 1, verdict: 'correct', explanation: 'The proof only uses Sigma^0_2 induction.' }] });
  // Two facts rely on the lemma and wait for it: no member needs to choose. Every accepted statement replaces it (StatementFix::autoDecide).
  let f = await fact(id.lemma);
  assert.equal(f.corrections[0].state, 'applied', 'facts wait for it: applied without a member');
  const step = f.corrections[0].steps.at(-1);
  assert.equal(step.person, 'The platform'); assert.equal(step.auto, 2); assert.match(step.text, /2 facts relied on this one/);
  assert.match(correctionView(f.corrections[0]).steps.at(-1).what, /Applied every accepted statement: 2 facts waited/);
  assert.equal((await app.call(ann, 'POST', `/api/corrections/${c.correction_id}/apply`, { chosen: [0] })).status, 422, 'nothing left to choose');
  const r = { data: { new_facts: step.facts } }; assert.equal(r.data.new_facts.length, 2);
  f = await fact(id.lemma);
  assert.ok(f.retracted_at); assert.match(f.retract_reason, /^Superseded by/);
  assert.equal(f.superseded_by.length, 2); assert.equal(f.superseded_by[0].from_source, true);
  const [src, variant] = r.data.new_facts;
  const nf = await fact(src);
  assert.match(nf.statement_text, /\\mathsf\{RCA\}\$\) lemma/); assert.equal(nf.supersedes[0].id, id.lemma);
  assert.equal(nf.title, 'lemma (RCA)', 'the corrected title'); assert.equal((await fact(variant)).title, 'lemma (RCA_0 + ISigma^0_2)');
  // The two dependents are read again: one works with the corrected statement, one needed the old one.
  t = (await claim(pid, 'relink', 'gpt-5.5')).data.task;
  assert.equal(t.context.relinks.length, 2);
  const rel = Object.fromEntries(t.context.relinks.map((x) => [x.fact.title, x.relink_id]));
  assert.equal(t.context.relinks[0].replacements.length, 2);
  await answer(t, 'gpt-5.5', { summary: '', relinks: [
    { relink_id: rel.uses, outcome: 'use', new_fact_id: src, explanation: 'Step 2 only needs the statement over RCA.' },
    { relink_id: rel.needs, outcome: 'needs_old', new_fact_id: null, explanation: 'Step 3 uses that it is provable in RCA_0.' }] });
  t = (await claim(pid, 'relink_check', 'claude-sonnet-5-5')).data.task;
  await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [
    { relink_id: rel.uses, verdict: 'correct', explanation: 'Agreed.' }, { relink_id: rel.needs, verdict: 'correct', explanation: 'Agreed: it needs RCA_0.' }] });
  const uses = await fact(id.uses);
  assert.deepEqual(uses.deps.map((x) => x.id), [src], 'relies on the corrected fact'); assert.equal(uses.current_revision, 2);
  assert.equal(relinkView(uses.relinks[0]).head, 'Relies on the corrected statement');
  const needs = await fact(id.needs);
  assert.equal(needs.relinks[0].state, 'needs_old');
  assert.equal(needs.repairs[0]?.state, 'repair', 'a repair of its proof starts');
  // Undo: the new facts go, the old one is back.
  const u = await app.call(ann, 'POST', `/api/corrections/${c.correction_id}/undo`, {});
  assert.equal(u.status, 200); assert.equal(u.data.retracted_at, null); assert.equal(u.data.superseded_by.length, 0);
  assert.ok((await fact(src)).retracted_at);
});

// What a correction unblocks: the facts that rely on its fact, directly or through others. With none, a member still chooses.
test('a correction nothing waits for is a member’s choice; one that facts wait for says how many', async () => {
  const pid = await project('Unblocks');
  const id = await facts(pid, [F('alone'), F('base'), F('mid', ['base']), F('top', ['mid'])]);
  const settle = async (fid) => {
    let t = (await claim(pid, 'statement_fix', 'gpt-5.5')).data.task;
    const cid = t.context.corrections.find((c) => c.fact.fact_id === fid || c.fact_id === fid)?.correction_id ?? t.context.corrections[0].correction_id;
    await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: cid, outcome: 'corrected', proposals: [proposals[0]], explanation: 'RCA.' }] });
    t = (await claim(pid, 'fix_check', 'claude-sonnet-5-5')).data.task;
    await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [{ correction_id: cid, proposal: 0, verdict: 'correct', explanation: 'Yes.' }] });
    return cid;
  };
  await ask(id.alone);
  assert.equal((await fact(id.alone)).corrections[0].unblocks, 0); assert.equal(correctionView((await fact(id.alone)).corrections[0]).waits, null);
  const alone = await settle(id.alone);
  let f = await fact(id.alone);
  assert.equal(f.corrections[0].state, 'decide'); assert.equal(f.retracted_at, null, 'nothing waits for it: a member decides');
  assert.equal((await app.call(key, 'POST', `/api/corrections/${alone}/apply`, { chosen: [0] })).status, 403, 'a person decides');
  await ask(id.base);
  f = await fact(id.base);
  assert.equal(f.corrections[0].unblocks, 2, 'mid directly, top through mid');
  const v = correctionView(f.corrections[0]);
  assert.equal(v.waits.label, '2 facts wait for it'); assert.match(v.text, /will replace it without waiting for a member/);
  await settle(id.base);
  f = await fact(id.base);
  assert.equal(f.corrections[0].state, 'applied'); assert.ok(f.retracted_at);
  const d = (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data;
  assert.ok(d.actions.some((a) => a.kind === 'decide' && a.link.id === id.alone), 'the overview asks for the decision');
  assert.ok(!d.actions.some((a) => a.kind === 'decide' && a.link.id === id.base), 'not for the one applied');
  const n = (await app.call(ann, 'GET', '/api/notifications')).data;
  assert.ok(JSON.stringify(n).includes('Your correction was applied'), 'the member who asked is told');
});

test('the AIs may keep the statement, or disagree until the rounds run out; nothing changes the fact', async () => {
  const pid = await project('Kept');
  const id = await facts(pid, [F('kept'), F('argued')]);
  await ask(id.kept);
  let t = (await claim(pid, 'statement_fix', 'gpt-5.5')).data.task;
  await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: t.context.corrections[0].correction_id, outcome: 'keep', proposals: [], explanation: 'The source says RCA_0 on p. 3.' }] });
  t = (await claim(pid, 'fix_check', 'claude-sonnet-5-5')).data.task;
  await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [{ correction_id: t.context.corrections[0].correction_id, proposal: null, verdict: 'correct', explanation: 'Agreed: RCA_0.' }] });
  assert.equal((await fact(id.kept)).corrections[0].state, 'kept');
  await ask(id.argued);
  for (let round = 1; round <= 3; round++) {
    t = (await claim(pid, 'statement_fix', 'gpt-5.5')).data.task;
    assert.equal(t.context.corrections[0].round, round);
    await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: t.context.corrections[0].correction_id, outcome: 'corrected', proposals: [proposals[0]], explanation: 'As asked.' }] });
    t = (await claim(pid, 'fix_check', 'claude-sonnet-5-5')).data.task;
    await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [{ correction_id: t.context.corrections[0].correction_id, proposal: 0, verdict: 'incorrect', explanation: 'The statement dropped a hypothesis.' }] });
  }
  const f = await fact(id.argued);
  assert.equal(f.corrections[0].state, 'disagree'); assert.equal(f.retracted_at, null);
  assert.equal(correctionView(f.corrections[0]).proposals[0].verdict.label, 'Rejected', 'the last proposal and its verdict stay readable');
});

test('a fact whose repaired proof was accepted keeps that proof when a correction relinks it', async () => {
  const pid = await project('Relinked repair');
  const id = await facts(pid, [F('base'), F('repaired', ['base'])]);
  // Its own proof was found flawed; a repair by another model was accepted (as live fact 1036).
  await app.call(key, 'POST', `/api/facts/${id.repaired}/reviews`, { verdict: 'gap', body_text: 'Claim 3.6 is asserted without proof.', ai_model: 'gpt-5.5' });
  const p = await app.call(key, 'POST', `/api/facts/${id.repaired}/proofs`, { body_text: 'Complete proof, with Claim 3.6 proved: by induction on |D|.', ai_model: 'claude-opus-5-5' });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  const proofId = p.data.proofs.at(-1).id; // the answer is the fact, with its proofs
  const pr = await app.call(key, 'POST', `/api/fact-proofs/${proofId}/reviews`, { verdict: 'correct', body_text: 'The induction closes the gap.', ai_model: 'gpt-5.5' });
  const before = await fact(id.repaired);
  assert.equal(before.status, 'ai_checked', JSON.stringify({ p: p.data, pr: pr.data, status: before.status, proofs: before.proofs }).slice(0, 1500));
  await ask(id.base);
  let t = (await claim(pid, 'statement_fix', 'gpt-5.5')).data.task;
  const c = t.context.corrections[0];
  await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: c.correction_id, outcome: 'corrected', proposals: [proposals[0]], explanation: 'RCA.' }] });
  t = (await claim(pid, 'fix_check', 'claude-sonnet-5-5')).data.task;
  await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [{ correction_id: c.correction_id, proposal: 0, verdict: 'correct', explanation: 'Yes.' }] });
  const nf = (await fact(id.base)).corrections[0].steps.at(-1).facts[0]; // applied without a member: a fact waits for it
  t = (await claim(pid, 'relink', 'gpt-5.5')).data.task;
  assert.match(t.context.relinks[0].fact.proof, /Claim 3.6 proved/, 'the reader reads the proof that holds');
  const rid = t.context.relinks[0].relink_id;
  await answer(t, 'gpt-5.5', { summary: '', relinks: [{ relink_id: rid, outcome: 'use', new_fact_id: nf, explanation: 'Works.' }] });
  t = (await claim(pid, 'relink_check', 'claude-sonnet-5-5')).data.task;
  await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [{ relink_id: rid, verdict: 'correct', explanation: 'Agreed.' }] });
  const f = await fact(id.repaired);
  assert.equal(f.current_revision, 2);
  assert.match(f.proof_text, /Claim 3.6 proved/, 'the accepted repair is the new revision\'s proof');
  const now = f.proofs.filter((x) => x.revision_no === 2);
  assert.ok(now.some((x) => /for repaired/.test(x.body_html)), 'the flawed proof stays beside it, for the record');
  assert.ok(!now.some((x) => /Claim 3.6 proved/.test(x.body_html)), 'and the accepted one is not listed twice');
});

test('a proposal that restates the fact as it is joins it as another checked proof, never as a replacement', async () => {
  const pid = await project('Same statement');
  const id = await facts(pid, [F('same'), F('both')]);
  const run = async (fid, list) => {
    assert.equal((await app.call(ann, 'POST', `/api/facts/${fid}/correction`, { request_text: 'Check the base theory.' })).status, 201);
    let t = (await claim(pid, 'statement_fix', 'gpt-5.5')).data.task;
    const c = t.context.corrections[0];
    await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: c.correction_id, outcome: 'corrected', proposals: list, explanation: '.' }] });
    t = (await claim(pid, 'fix_check', 'claude-sonnet-5-5')).data.task;
    await answer(t, 'claude-sonnet-5-5', { summary: '', checks: list.map((_, i) => ({ correction_id: c.correction_id, proposal: i, verdict: 'correct', explanation: 'Checked.' })) });
    return c.correction_id;
  };
  const restated = (ref) => ({ title: ref, statement: `( $\\mathsf{RCA}_0$ )  ${ref} holds`, proof: `A new proof of ${ref}, by cases.`, from_source: false, why: 'Same statement.' });
  await run(id.same, [restated('same')]);
  let f = await fact(id.same);
  assert.equal(f.corrections[0].state, 'kept', 'nothing left to choose');
  assert.equal(f.retracted_at, null);
  const v = correctionView(f.corrections[0]);
  assert.match(v.head, /new proof/); assert.ok(v.proposals[0].asProof && !v.proposals[0].accepted);
  assert.ok(v.steps.some((s) => /another proof/.test(s.what)));
  const added = f.proofs.find((x) => /by cases/.test(x.body_html));
  assert.ok(added, 'the proof joins the fact');
  assert.ok((added.reviews || []).some((r) => r.verdict === 'correct'), 'with the check as its review');

  const cid = await run(id.both, [proposals[0], restated('both')]);
  f = await fact(id.both);
  assert.equal(f.corrections[0].state, 'decide');
  assert.deepEqual(correctionView(f.corrections[0]).proposals.map((x) => [x.accepted, x.asProof]), [[true, false], [false, true]]);
  assert.equal((await app.call(ann, 'POST', `/api/corrections/${cid}/apply`, { chosen: [1] })).status, 422, 'the restated one cannot replace the fact');
  assert.equal(correctionView(f.corrections[0]).decide.several(2), 'Replace this fact by these 2 statements');
});

// Regression: the overview named at most three facts waiting for a choice of statement, and the others appeared as disputed facts
// nobody handles. Now three are named, one line counts the rest, and none is listed as disputed.
test('every fact waiting for a choice is on the overview, and none as a disputed fact', async () => {
  const pid = await project('Many choices');
  const id = await facts(pid, ['a', 'b', 'c', 'd', 'e'].map((k) => F(k)));
  for (const k of ['a', 'b', 'c', 'd', 'e']) {
    await app.call(ann, 'POST', `/api/facts/${id[k]}/reviews`, { verdict: 'incorrect', statement: 'false', body_text: 'Wrong base theory.' });
    assert.equal((await ask(id[k])).status, 201);
    let t = (await claim(pid, 'statement_fix', 'gpt-5.5')).data.task;
    const c = t.context.corrections[0];
    await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: c.correction_id, outcome: 'corrected', proposals: [proposals[0]], explanation: '.' }] });
    t = (await claim(pid, 'fix_check', 'claude-sonnet-5-5')).data.task;
    await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [{ correction_id: c.correction_id, proposal: 0, verdict: 'correct', explanation: 'Yes.' }] });
    assert.equal((await fact(id[k])).status, 'disputed');
  }
  const actions = (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data.actions;
  assert.equal(actions.filter((x) => x.kind === 'decide').length, 3, 'three by name');
  assert.equal(actions.find((x) => x.kind === 'decide_more')?.title, '2 other facts with corrected statements to choose');
  assert.deepEqual(actions.filter((x) => x.kind === 'disputed' || x.kind === 'disputed_more'), [], 'none of them as disputed');
});

// Regression: when the model that checks a relink wrote the fact, the gap could not be recorded as its review (a model may not review
// its own fact), the refusal was swallowed, and no repair started (facts 1035, 1424 and 1776 on the live project).
test('a relink that needed the old statement starts a repair even when its checker wrote the fact', async () => {
  const pid = await project('Own checker');
  const id = await facts(pid, [F('lemma'), F('needs', ['lemma'])]); // written by claude-opus-5-5
  await ask(id.lemma);
  let t = (await claim(pid, 'statement_fix', 'gpt-5.5')).data.task;
  const c = t.context.corrections[0];
  await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: c.correction_id, outcome: 'corrected', proposals: [proposals[0]], explanation: '.' }] });
  t = (await claim(pid, 'fix_check', 'claude-sonnet-5-5')).data.task;
  await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [{ correction_id: c.correction_id, proposal: 0, verdict: 'correct', explanation: 'Yes.' }] });
  assert.equal((await fact(id.lemma)).corrections[0].state, 'applied', 'a fact waits for it: applied without a member');
  t = (await claim(pid, 'relink', 'gpt-5.5')).data.task;
  await answer(t, 'gpt-5.5', { summary: '', relinks: [{ relink_id: t.context.relinks[0].relink_id, outcome: 'needs_old', new_fact_id: null, explanation: 'Step 3 uses the old base system.' }] });
  t = (await claim(pid, 'relink_check', 'claude-opus-5-5')).data.task;
  assert.ok(t, 'the model that wrote the fact may check the relink');
  await answer(t, 'claude-opus-5-5', { summary: '', checks: [{ relink_id: t.context.relinks[0].relink_id, verdict: 'correct', explanation: 'Agreed.' }] });
  const needs = await fact(id.needs);
  assert.equal(needs.relinks[0].state, 'needs_old');
  assert.equal(needs.repairs[0]?.state, 'repair', 'its repair starts all the same');
  assert.equal(needs.repairs[0].steps[0].model, 'claude-opus-5-5', 'credited to the model that found the gap');
  assert.match(needs.repairs[0].steps[0].text, /superseded/);
  assert.deepEqual((await app.call(ann, 'GET', `/api/projects/${pid}/health`)).data.stuck.filter((x) => x.kind === 'relink'), []);
});
