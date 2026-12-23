// A proof an AI review found flawed is repaired by an AI of another company and checked again by one of the reviewer's side, in
// rounds, until both agree on a proof, both agree on a gap, or the rounds run out and people decide.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { correctionView, repairNote, repairStep, repairView } from '../public/assets/js/repair-model.js';
import { proofDisputed } from '../public/assets/js/fact-proofs.js';

const ANN = '0000-0002-1825-0097';
const NOW = { sweeps: { quiet_minutes: 0, check_minutes: 0, rewrite_hours: 0, source_hours: 0, check_hours: 0, second_hours: 0, symbols_hours: 0, review_hours: 0, consolidate_hours: 0, repair_hours: 0, recheck_hours: 0 } };
let app; let ann; let key;

const project = async (title) => (await app.call(ann, 'POST', '/api/projects', { title, question_html: '<p>Q</p>' })).data.id;
const F = (ref, extra = {}) => ({ ref, title: ref, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `S ${ref}.`, proof_text: `Proof of ${ref}.`, ...extra });
const facts = async (pid, list) => Object.fromEntries((await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: list })).data.created.map((x) => [x.ref, x.id]));
const review = (fid, model, verdict, body = 'Step 2 uses a bound that is not proved.') => app.call(key, 'POST', `/api/facts/${fid}/reviews`, { verdict, body_text: body, ai_model: model });
const claim = (pid, kind, model) => app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: model, project_id: pid, kinds: [kind], models: { [kind]: [model] }, features: ['procedures', 'review'], capabilities: ['document'] });
const answer = (t, model, ans) => app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: model, generation_seconds: 9, answer: ans });
const fact = async (fid) => (await app.call(ann, 'GET', `/api/facts/${fid}`)).data;

before(async () => {
  app = await startApp({ config: NOW }); ann = await app.signIn(ANN);
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

test('a gap an AI found is repaired by another company, checked by the reviewer’s side, and settles the fact', async () => {
  const pid = await project('Repaired');
  const id = await facts(pid, [F('lemma', { glossary: { 'half-match': 'D half-matches B if c(B)=c(D∪B) for some D in D' } })]);
  assert.ok((await review(id.lemma, 'gpt-5.5', 'gap')).status < 300);
  let f = await fact(id.lemma);
  assert.equal(f.repairs[0].state, 'repair'); assert.equal(f.repairs[0].round, 1);
  assert.ok(f.ai_pending.some((p) => p.sweep === 'repair'), 'the fact says a repair is due');
  // Not to the reviewer's company: another one is around.
  assert.equal((await claim(pid, 'proof_repair', 'gpt-5.5')).data.task, null);
  let t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  assert.ok(t); assert.equal(t.recipe.independent, true);
  const item = t.context.repairs[0];
  assert.equal(item.steps[0].step, 'review'); assert.match(item.steps[0].text, /bound that is not proved/);
  assert.equal(item.fact.definitions[0].symbol, 'half-match', 'the repairer reads the fact’s definitions');
  assert.equal((await answer(t, 'claude-opus-5-5', { summary: '', repairs: [{ repair_id: item.repair_id, outcome: 'repaired', proof: 'First prove the bound: $n\\le k$. Then step 2 follows.', explanation: 'Added the bound step 2 needed.', counterexample: null }] })).status, 200);
  f = await fact(id.lemma);
  assert.equal(f.repairs[0].state, 'check'); assert.equal(f.proofs.length, 1, 'the repaired proof is another proof');
  assert.match(f.proof_text || f.proof_html, /Proof of lemma/, 'the reviewed text never changes');
  // The check goes to the reviewer's side, not to the repairer's company.
  assert.equal((await claim(pid, 'repair_check', 'claude-sonnet-5-5')).data.task, null);
  t = (await claim(pid, 'repair_check', 'gpt-5.5')).data.task;
  assert.ok(t); assert.match(t.context.repairs[0].proof_under_discussion, /First prove the bound/);
  assert.equal((await answer(t, 'gpt-5.5', { summary: '', checks: [{ repair_id: item.repair_id, verdict: 'correct', explanation: 'The bound closes the gap.' }] })).status, 200);
  f = await fact(id.lemma);
  assert.equal(f.repairs[0].state, 'proof');
  assert.equal(f.status, 'ai_checked', 'the review it answered no longer weighs; the repaired proof is AI-checked');
  assert.equal(f.reviews.length, 1, 'the review still shows');
});

test('a gap the other side cannot fix is agreed on; a disagreement ends after three rounds', async () => {
  const pid = await project('Gaps');
  const id = await facts(pid, [F('hard'), F('disputed')]);
  await review(id.hard, 'gpt-5.5', 'gap');
  await review(id.disputed, 'gpt-5.5', 'gap');
  let t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  const by = Object.fromEntries(t.context.repairs.map((x) => [x.fact.fact_id, x.repair_id]));
  await answer(t, 'claude-opus-5-5', { summary: '', repairs: [
    { repair_id: by[id.hard], outcome: 'real_gap', proof: null, explanation: 'It needs a result on stable colorings that is not among the dependencies.', counterexample: null },
    { repair_id: by[id.disputed], outcome: 'review_wrong', proof: null, explanation: 'The bound is the induction hypothesis of step 1.', counterexample: null }] });
  assert.equal((await fact(id.hard)).repairs[0].state, 'gap');
  // Nobody can fix the proof: an AI is asked for natural corrections of the statement, and the fact page says why.
  const fix = (await fact(id.hard)).corrections[0];
  assert.equal(fix.mode, 'gap'); assert.equal(fix.state, 'revise'); assert.equal(fix.asked_by, null);
  assert.match(fix.steps[0].text, /stable colorings/, 'the request quotes the repairer');
  assert.match(correctionView(fix).title, /Natural corrections/); assert.equal(correctionView(fix).steps[0].who, 'The platform');
  const ft = (await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'gpt-5.5', project_id: pid, kinds: ['statement_fix'], models: { statement_fix: ['gpt-5.5'] }, features: ['procedures', 'review'], capabilities: ['document'] })).data.task;
  assert.equal(ft.context.corrections[0].mode, 'gap'); assert.match(ft.recipe.instructions, /"mode" is "gap", nobody asked/);
  await app.call(key, 'POST', `/api/ai/tasks/${ft.id}/release`, { lease: ft.lease });
  for (let round = 1; round <= 3; round++) {
    t = (await claim(pid, 'repair_check', 'gpt-5.5')).data.task;
    assert.ok(t, `check of round ${round}`);
    await answer(t, 'gpt-5.5', { summary: '', checks: [{ repair_id: by[id.disputed], verdict: 'gap', explanation: 'Step 1 proves a weaker bound.' }] });
    if (round < 3) {
      t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
      assert.equal(t.context.repairs[0].round, round + 1);
      await answer(t, 'claude-opus-5-5', { summary: '', repairs: [{ repair_id: by[id.disputed], outcome: 'review_wrong', proof: null, explanation: 'It is the same bound.', counterexample: null }] });
    }
  }
  const f = await fact(id.disputed);
  assert.equal(f.repairs[0].state, 'disagree'); assert.equal(f.repairs[0].steps.length, 7, 'the review, then three answers and three checks');
  assert.equal(repairView(f.repairs[0]).head, 'No agreement: left to people');
});

test('a referee gets the fact’s definitions, and is told what no dependencies means', async () => {
  const pid = await project('Definitions');
  const id = await facts(pid, [F('defs', { glossary: { 'IP set': 'closed under finite unions, with infinitely many disjoint members' } })]);
  await app.call(ann, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'review', source_type: 'fact', source_id: id.defs });
  const t = (await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'gpt-5.5', project_id: pid, kinds: ['review'], models: { review: ['gpt-5.5'] }, features: ['procedures', 'review'], capabilities: [] })).data.task;
  assert.ok(t);
  assert.deepEqual(t.context.fact.definitions, [{ symbol: 'IP set', meaning: 'closed under finite unions, with infinitely many disjoint members', from: 'this fact' }]);
  assert.match(t.context.dependencies_note, /relies on no other fact/);
});

// Regression (live fact 1035): natural corrections started when no AI could fix the proof; the proof was then fixed after all, yet
// the page still offered to replace the fact, a correct statement with a correct proof, by the proposals. They now join it as variants.
test('natural corrections proposed during a gap are added beside the fact once its proof is fixed, never replacing it', async () => {
  const pid = await project('Fixed after a gap');
  const id = await facts(pid, [F('fixed')]);
  await review(id.fixed, 'gpt-5.5', 'gap');
  let t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  await answer(t, 'claude-opus-5-5', { summary: '', repairs: [{ repair_id: t.context.repairs[0].repair_id, outcome: 'real_gap', proof: null, explanation: 'Needs a lemma.', counterexample: null }] });
  t = (await claim(pid, 'statement_fix', 'gpt-5.5')).data.task;
  const cid = t.context.corrections[0].correction_id;
  await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: cid, outcome: 'corrected', explanation: 'Weaker.', proposals: [{ title: 'fixed, weak', statement: 'S fixed, for finite sets.', proof: 'Induction on the size.', from_source: false, why: 'Avoids the gap.' }] }] });
  t = (await claim(pid, 'fix_check', 'claude-sonnet-5-5')).data.task;
  await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [{ correction_id: cid, proposal: 0, verdict: 'correct', explanation: 'Yes.' }] });
  let c = (await fact(id.fixed)).corrections[0];
  assert.equal(c.state, 'decide'); assert.equal(c.beside, false, 'while the proof is disputed, the proposals replace the fact');
  assert.match(correctionView(c).decide.label, /Replace this fact/);
  // The proof is fixed: another proof, checked correct by another company.
  const p = await app.call(key, 'POST', `/api/facts/${id.fixed}/proofs`, { body_text: 'Complete proof, with the lemma proved.', ai_model: 'claude-opus-5-5' });
  await app.call(key, 'POST', `/api/fact-proofs/${p.data.proofs.at(-1).id}/reviews`, { verdict: 'correct', body_text: 'The lemma closes the gap.', ai_model: 'gpt-5.5' });
  const f = await fact(id.fixed);
  assert.equal(f.status, 'ai_checked');
  c = f.corrections[0];
  assert.equal(c.beside, true);
  const v = correctionView(c);
  assert.equal(v.variant, true); assert.match(v.title, /while the proof was disputed/); assert.match(v.decide.label, /Add as variants/); assert.match(v.reason, /does not replace it/);
  const r = await app.call(ann, 'POST', `/api/corrections/${cid}/apply`, { chosen: [0] });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const after = await fact(id.fixed);
  assert.equal(after.retracted_at, null, 'the fact stays');
  assert.equal(after.variants.length, 1, 'the new fact is its variant');
  assert.match(after.corrections[0].steps.at(-1).text, /added beside this fact/);
  assert.equal(correctionView(after.corrections[0]).variant, true, 'it still reads as variants once applied');
  await app.call(ann, 'POST', `/api/corrections/${cid}/undo`, {});
  const undone = await fact(id.fixed);
  assert.equal(undone.retracted_at, null); assert.match(undone.corrections[0].steps.at(-1).text, /variants were retracted/);
});

test('a member asks for a repair after a person found a gap; AIs never ask', async () => {
  const pid = await project('Asked');
  const id = await facts(pid, [F('person')]);
  await app.call(ann, 'POST', `/api/facts/${id.person}/reviews`, { verdict: 'gap', statement: 'true', body_text: 'The last step needs compactness.' });
  assert.equal((await fact(id.person)).repairs.length, 0, 'a person’s review starts nothing by itself');
  assert.equal((await app.call(key, 'POST', `/api/facts/${id.person}/repair`, {})).status, 403);
  const r = await app.call(ann, 'POST', `/api/facts/${id.person}/repair`, {});
  assert.equal(r.status, 201); assert.equal(r.data.repairs[0].state, 'repair'); assert.ok(r.data.repairs[0].asked_by);
  assert.equal(r.data.repairs[0].steps[0].text, 'The last step needs compactness.');
  // Any model may answer a person's objection.
  assert.ok((await claim(pid, 'proof_repair', 'gpt-5.5')).data.task);
});

test('a reviewer convinced that its review was wrong checks the fact: its review, replaced by "correct", counts', async () => {
  const pid = await project('Convinced');
  const id = await facts(pid, [F('convinced')]);
  await review(id.convinced, 'gpt-5.5', 'gap');
  let t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  const rid = t.context.repairs[0].repair_id;
  await answer(t, 'claude-opus-5-5', { summary: '', repairs: [{ repair_id: rid, outcome: 'review_wrong', proof: null, explanation: 'The bound is the induction hypothesis of step 1.', counterexample: null }] });
  t = (await claim(pid, 'repair_check', 'gpt-5.5')).data.task;
  await answer(t, 'gpt-5.5', { summary: '', checks: [{ repair_id: rid, verdict: 'correct', explanation: 'Agreed: step 1 gives it.' }] });
  const f = await fact(id.convinced);
  assert.equal(f.repairs[0].state, 'proof');
  assert.equal(f.reviews.length, 1); assert.equal(f.reviews[0].verdict, 'correct', 'the reviewer\'s verdict replaced its gap');
  assert.equal(f.status, 'ai_checked', 'checked by another company, as it says');
});

test('the overview lists the disputed facts that wait for people, not those an AI is repairing, and counts the rest', async () => {
  const pid = await project('Overview');
  const id = await facts(pid, [F('a'), F('b'), F('c'), F('d'), F('e')]);
  // Disputed by people, whose reviews start no repair: they wait for people.
  for (const k of ['a', 'b', 'c', 'd']) await app.call(ann, 'POST', `/api/facts/${id[k]}/reviews`, { verdict: 'incorrect', statement: 'false', body_text: 'The result is false: take n = 0.' });
  // Disputed by an AI's review that found an error: an AI repair starts at once.
  await review(id.e, 'gpt-5.5', 'incorrect');
  const e = await fact(id.e);
  assert.equal(e.status, 'disputed'); assert.equal(e.repairs[0]?.state, 'repair');
  const actions = (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data.actions;
  const named = actions.filter((x) => x.kind === 'disputed').map((x) => x.link.id);
  assert.equal(named.length, 2, 'two by name');
  assert.ok(!named.includes(id.e), 'not the one an AI is repairing');
  const more = actions.find((x) => x.kind === 'disputed_more');
  assert.equal(more.title, '2 other disputed facts no AI is repairing');
  assert.deepEqual(more.link, { view: 'facts', query: { status: 'disputed' } });
});

// A fact taken from a paper is repaired with that paper in hand: what the extraction left out (a claim, a definition) is there.
test('a repair of a fact taken from a paper receives the paper, one paper per task', async () => {
  const pid = await project('From papers');
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  const upload = async (title) => {
    const f = new FormData(); f.set('title', title); f.set('origin', 'human'); f.set('pdf', new Blob([PDF], { type: 'application/pdf' }), 'p.pdf');
    return (await (await fetch(`${app.base}/api/projects/${pid}/documents`, { method: 'POST', headers: { Cookie: ann.cookie, 'X-CSRF-Token': ann.csrf, Accept: 'application/json' }, body: f })).json()).id;
  };
  const [d1, d2] = [await upload('First paper'), await upload('Second paper')];
  // Uploading queued their extraction; the sweeps wait for extractions, so they are cancelled here.
  for (const x of (await app.call(ann, 'GET', `/api/projects/${pid}/ai`)).data.tasks.filter((x) => x.kind === 'extract')) await app.call(ann, 'POST', `/api/ai/tasks/${x.id}/cancel`, {});
  const X = (ref, doc) => F(ref, { method: 'extracted', sources: [{ type: 'document', id: doc, quote: `Theorem ${ref} holds`, covers: 'both', page: 3 }] });
  const id = await facts(pid, [X('a', d1), X('b', d2), X('c', d1)]);
  for (const k of ['a', 'b', 'c']) assert.ok((await review(id[k], 'gpt-5.5', 'gap', 'Claim 3.5 is used without proof.')).status < 300);
  const t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  const facts1 = t.context.repairs.map((r) => r.fact.fact_id).sort();
  assert.deepEqual(facts1, [id.a, id.c].sort(), 'the repairs of one paper together');
  assert.equal(t.context.document?.title, 'First paper');
  assert.match(t.recipe?.instructions || t.instructions || JSON.stringify(t), /what the\s+extraction left out/);
  // The client saves the paper as paper.pdf and its text as document.txt, whatever task.json names it. Nothing said so, and a model
  // that opens files by name looked for "andreasrblass1987logical.pdf" and answered that the paper was missing (live Hindman, fact 1098).
  assert.match(t.recipe.instructions, /document\.txt, the text of the document/);
  assert.match(t.recipe.instructions, /paper\.pdf, the PDF itself/);

  // Repairs that ended in a gap before repairers read the paper get one more round with it, once; a deduced fact does not.
  await answer(t, 'claude-opus-5-5', { summary: '', repairs: t.context.repairs.map((r) => ({ repair_id: r.repair_id, outcome: 'real_gap', proof: null, explanation: 'Claim 3.5 is not here.', counterexample: null })) });
  const own = await facts(pid, [F('own')]); await review(own.own, 'gpt-5.5', 'gap');
  for (let i = 0; i < 6; i++) {
    await app.call(ann, 'GET', `/api/projects/${pid}/ai`); // the sweeps queue what is due
    const tn = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
    if (!tn) break;
    await answer(tn, 'claude-opus-5-5', { summary: '', repairs: tn.context.repairs.map((r) => ({ repair_id: r.repair_id, outcome: 'real_gap', proof: null, explanation: 'No.', counterexample: null })) });
  }
  for (const k of ['a', 'own']) assert.equal((await fact(k === 'own' ? own.own : id[k])).repairs[0].state, 'gap');
  const reopen = () => spawnSync('php', ['-r', 'require "src/bootstrap.php"; echo App\\ProofRepair::reopenWithPapers();'], { cwd: app.dir, encoding: 'utf8' }).stdout;
  assert.equal(reopen(), '3', 'a, b and c come from papers');
  assert.equal(reopen(), '0', 'once');
  const a = (await fact(id.a)).repairs[0];
  assert.equal(a.state, 'repair'); assert.equal(a.round, 2);
  assert.equal(repairStep(a.steps.at(-1)).what, 'Reopened the repair, with the paper');
  assert.equal((await fact(own.own)).repairs[0].state, 'gap', 'a deduced fact has no paper to read');

  // The round given for the paper ended with the repairer saying it was not in its folder: that repair gets one more round, once.
  for (let i = 0; i < 6; i++) {
    await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
    const tn = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
    if (!tn) break;
    const missed = tn.context.repairs.some((r) => r.fact.fact_id === id.a);
    assert.ok(tn.recipe.schema.required.includes('platform_problems'));
    assert.match(tn.recipe.instructions, /"platform_problems"/);
    const res = await answer(tn, 'claude-opus-5-5', { summary: '', platform_problems: missed ? ['task.json names p.pdf in "document", but the folder has no such file.'] : [],
      repairs: tn.context.repairs.map((r) => ({ repair_id: r.repair_id, outcome: 'real_gap', proof: null, counterexample: null,
        explanation: r.fact.fact_id === id.a ? 'The PDF named in task.json (p.pdf) is not in the task folder, so I could not read Claim 3.5.' : 'The paper does not prove Claim 3.5.' })) });
    assert.ok(res.status < 300, JSON.stringify(res.data));
  }
  // The AI's report of what the platform failed to give it is journaled, where the audit lists it (failures.md): before, it was only
  // in the prose of one answer, and nobody saw the bug.
  const reported = JSON.parse(spawnSync('php', ['-r', `require "src/bootstrap.php"; echo json_encode(App\\Db::all("SELECT action, item_type, data_json FROM journal WHERE action = 'ai.problem' AND project_id = ${pid}"));`], { cwd: app.dir, encoding: 'utf8' }).stdout);
  assert.equal(reported.length, 1);
  assert.equal(reported[0].item_type, 'ai_tasks');
  assert.match(JSON.parse(reported[0].data_json).text, /no such file/);
  assert.equal((await fact(id.a)).repairs[0].state, 'gap');
  assert.equal(reopen(), '1', 'only the repair that never saw its paper');
  assert.equal(reopen(), '0', 'once');
  const again = (await fact(id.a)).repairs[0];
  assert.equal(again.state, 'repair'); assert.equal(again.round, 3);
  assert.equal(repairStep(again.steps.at(-1)).what, 'Reopened the repair: the paper was missing');
  assert.equal((await fact(id.c)).repairs[0].state, 'gap', 'a repair that read its paper keeps its answer');
});

// The repairs of the other papers are not forgotten once one paper's fill a task. A sweep that stopped at another paper used to say
// it was not full, so the next one waited for the hourly rest; this test cannot show that, since an answered repair also queues the
// next one at once (ProofRepair::queue). It guards what a user sees: the second paper gets its task.
test('the repairs of a second paper get their own task after the first paper’s', async () => {
  const pid = await project('Two papers');
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  const upload = async (title) => {
    const f = new FormData(); f.set('title', title); f.set('origin', 'human'); f.set('pdf', new Blob([PDF], { type: 'application/pdf' }), 'p.pdf');
    return (await (await fetch(`${app.base}/api/projects/${pid}/documents`, { method: 'POST', headers: { Cookie: ann.cookie, 'X-CSRF-Token': ann.csrf, Accept: 'application/json' }, body: f })).json()).id;
  };
  const [d1, d2] = [await upload('First paper'), await upload('Second paper')];
  for (const x of (await app.call(ann, 'GET', `/api/projects/${pid}/ai`)).data.tasks.filter((x) => x.kind === 'extract')) await app.call(ann, 'POST', `/api/ai/tasks/${x.id}/cancel`, {});
  const X = (ref, doc) => F(ref, { method: 'extracted', sources: [{ type: 'document', id: doc, quote: `Theorem ${ref} holds`, covers: 'both', page: 3 }] });
  const id = await facts(pid, [X('a', d1), X('b', d2)]);
  for (const k of ['a', 'b']) await review(id[k], 'gpt-5.5', 'gap', 'Claim 3.5 is used without proof.');
  const first = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  assert.equal(first.context.repairs.length, 1, 'one paper per task');
  // One repair task at a time: once it is answered, the next paper's comes at once, without waiting for the next sweep check.
  await answer(first, 'claude-opus-5-5', { summary: '', repairs: first.context.repairs.map((r) => ({ repair_id: r.repair_id, outcome: 'real_gap', proof: null, explanation: 'Not here.', counterexample: null })) });
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`); // the page of AI work looks for due sweeps
  const second = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  assert.ok(second, 'a second task waits');
  assert.deepEqual([first, second].map((t) => t.context.document?.title).sort(), ['First paper', 'Second paper']);
  assert.deepEqual([first, second].flatMap((t) => t.context.repairs.map((r) => r.fact.fact_id)).sort(), [id.a, id.b].sort());
});

// Regression: a repaired proof both sides agree on, which no longer uses a retracted dependency, left that dependency in place, so
// the fact and all that rests on it showed "rests on a disputed fact" for good (fact 1035 on the live project, and 1039 above it).
test('an agreed repair drops the retracted dependency its proof no longer cites', async () => {
  const pid = await project('Dropped dependency');
  const id = await facts(pid, [F('old'), F('good'), F('top', { depends_on: ['old', 'good'] }), F('above', { depends_on: ['top'] })]);
  assert.equal((await app.call(ann, 'POST', `/api/facts/${id.old}/retract`, { reason: 'Superseded by a corrected statement.' })).status < 300, true);
  assert.equal((await fact(id.above)).chain, 'broken', 'before: it rests on a retracted fact');
  await review(id.top, 'gpt-5.5', 'gap');
  let t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  const rid = t.context.repairs.find((r) => r.fact.fact_id === id.top).repair_id;
  await answer(t, 'claude-opus-5-5', { summary: '', repairs: [{ repair_id: rid, outcome: 'repaired', proof: `By @{fact:${id.good}} alone, without the retracted lemma.`, explanation: 'Uses the good one.', counterexample: null }] });
  t = (await claim(pid, 'repair_check', 'gpt-5.5')).data.task;
  await answer(t, 'gpt-5.5', { summary: '', checks: [{ repair_id: rid, verdict: 'correct', explanation: 'Right.' }] });
  const top = await fact(id.top);
  assert.deepEqual(top.deps.map((d) => d.id ?? d), [id.good], 'the retracted dependency is gone');
  assert.notEqual((await fact(id.above)).chain, 'broken', 'and what rests on it is no longer flagged');
});

// Both sides agree that the statement is false: the counterexample is worth keeping, as a fact of its own.
test('a counterexample both sides agree on becomes a fact, and the refuted fact says so', async () => {
  const pid = await project('Refuted');
  const id = await facts(pid, [F('claim', { statement_text: 'Every group of order $p^2$ is cyclic.', proof_text: 'By Lagrange, done.' })]);
  assert.ok((await review(id.claim, 'gpt-5.5', 'incorrect', 'False: $\\mathbb Z_p\\times\\mathbb Z_p$ is not cyclic.')).status < 300);
  let t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  const rid = t.context.repairs[0].repair_id;
  // An answer that says the statement is false without the counterexample is not one: the step stays due.
  await answer(t, 'claude-opus-5-5', { summary: '', repairs: [{ repair_id: rid, outcome: 'false_statement', proof: null, explanation: 'False.', counterexample: null }] });
  assert.equal((await fact(id.claim)).repairs[0].state, 'repair');
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  await answer(t, 'claude-opus-5-5', { summary: '', repairs: [{ repair_id: rid, outcome: 'false_statement', proof: null, explanation: 'The review is right.',
    counterexample: { title: 'A non-cyclic group of order $p^2$', statement: 'For every prime $p$, $\\mathbb Z_p\\times\\mathbb Z_p$ has order $p^2$ and is not cyclic.', proof: 'Every element has order 1 or $p$, so none generates a group of order $p^2$.' } }] });
  let f = await fact(id.claim);
  assert.equal(f.repairs[0].state, 'check');
  assert.equal(repairView(f.repairs[0]).steps.at(-1).what, 'Found a counterexample: A non-cyclic group of order $p^2$');
  t = (await claim(pid, 'repair_check', 'gpt-5.5')).data.task;
  await answer(t, 'gpt-5.5', { summary: '', checks: [{ repair_id: rid, verdict: 'correct', explanation: 'Every non-identity element has order $p$: right.' }] });
  f = await fact(id.claim);
  const r = f.repairs[0];
  assert.equal(r.state, 'refuted'); assert.ok(r.counterexample?.id);
  assert.equal(repairView(r).head, 'Both AIs agree the statement is false');
  const c = await fact(r.counterexample.id);
  assert.equal(c.kind, 'counterexample'); assert.ok(c.labels.includes('counterexample'));
  // Regression: the counterexample cites the fact it refutes, which made that fact its dependency (fact 1776 on 1421).
  assert.deepEqual(c.deps, [], 'a counterexample does not rest on the fact it refutes');
  assert.equal(c.ai_model, 'claude-opus-5-5', 'written by the repairer');
  assert.equal(c.status, 'ai_checked', 'the check of the other side is its independent review');
  assert.match(c.proof_html, /statement of/);
  const mine = f.reviews.find((v) => v.ai_model === 'gpt-5.5');
  assert.equal(mine.verdict, 'incorrect'); assert.equal(mine.statement_verdict, 'false');
  // Regression: a refuted fact used to stay "disputed" with nobody at work on it. Natural corrections of its statement now start.
  const fix = f.corrections[0];
  assert.equal(fix?.state, 'revise', 'an AI is asked for natural corrections');
  assert.equal(fix.mode, 'gap');
  assert.match(fix.steps[0].text, new RegExp(`statement is false: see the counterexample @\\{fact:${r.counterexample.id}\\}`));
  const actions = (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data.actions;
  assert.ok(!actions.some((x) => x.kind === 'disputed' && x.link.id === id.claim), 'nor listed as a disputed fact nobody handles');
});

// Regression (live, fact 1853, 2 December 2026): the review that records an agreed refutation, written by a checker of another model
// than the first reviewer, was taken for a new objection. A second repair started on it and wrote the same counterexample again
// (facts 1861 and 1862).
test('the review that records an agreed counterexample does not start a repair of its own', async () => {
  const pid = await project('Refuted once');
  const id = await facts(pid, [F('claim', { statement_text: 'Every group of order $p^2$ is cyclic.', proof_text: 'By Lagrange, done.' })]);
  await review(id.claim, 'gpt-5.5', 'incorrect', 'False: $\\mathbb Z_p\\times\\mathbb Z_p$ is not cyclic.');
  let t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  const rid = t.context.repairs[0].repair_id;
  await answer(t, 'claude-opus-5-5', { summary: '', repairs: [{ repair_id: rid, outcome: 'false_statement', proof: null, explanation: 'The review is right.',
    counterexample: { title: 'A non-cyclic group of order $p^2$', statement: 'For every prime $p$, $\\mathbb Z_p\\times\\mathbb Z_p$ is not cyclic.', proof: 'No element has order $p^2$.' } }] });
  t = (await claim(pid, 'repair_check', 'gpt-5.6-sol')).data.task;
  assert.ok(t, 'a checker of the reviewer\'s side, another model');
  await answer(t, 'gpt-5.6-sol', { summary: '', checks: [{ repair_id: rid, verdict: 'correct', explanation: 'Right.' }] });
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  const f = await fact(id.claim);
  assert.equal(f.reviews.length, 2, 'the checker\'s conclusion is a review of its own');
  assert.deepEqual(f.repairs.map((r) => r.state), ['refuted'], 'and no second repair');
  assert.equal((await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task, null);
  const all = (await app.call(ann, 'GET', `/api/projects/${pid}/facts`)).data;
  assert.equal((all.facts ?? all).filter((x) => x.kind === 'counterexample').length, 1);
});

// A fact whose chain is flagged names the fact that causes it, even several levels down (fact 1039 on the live project).
test('a flagged chain names its cause, however deep', async () => {
  const pid = await project('Deep cause');
  const id = await facts(pid, [F('bad'), F('mid', { depends_on: ['bad'] }), F('top', { depends_on: ['mid'] })]);
  await app.call(ann, 'POST', `/api/facts/${id.bad}/retract`, { reason: 'Wrong.' });
  const top = await fact(id.top);
  assert.equal(top.chain, 'broken');
  assert.equal(top.chain_cause.id, id.bad); assert.equal(top.chain_cause.retracted, true);
  assert.equal((await fact(id.mid)).chain_cause.id, id.bad);
});

// Regression: the check of another proof was compared with the fact's author, not with that proof's. Claude's check of the repair GPT
// wrote for a fact Claude wrote counted as its own company's (fact 1035): the fact was reviewed again, on the proof the repair replaced.
test('a repair written by another company and checked by the fact’s company counts as an independent check', async () => {
  const pid = await project('Repair by another company');
  const id = await facts(pid, [F('own')]); // written by claude-opus-5-5
  await app.call(ann, 'POST', `/api/facts/${id.own}/reviews`, { verdict: 'gap', statement: 'true', body_text: 'The last step needs compactness.' });
  await app.call(ann, 'POST', `/api/facts/${id.own}/repair`, {});
  let t = (await claim(pid, 'proof_repair', 'gpt-5.5')).data.task;
  const rid = t.context.repairs[0].repair_id;
  await answer(t, 'gpt-5.5', { summary: '', repairs: [{ repair_id: rid, outcome: 'repaired', proof: 'Add the compactness argument: every open cover has a finite subcover.', explanation: 'Compactness added.', counterexample: null }] });
  t = (await claim(pid, 'repair_check', 'claude-sonnet-5-5')).data.task;
  assert.ok(t, 'Claude checks GPT’s repair');
  await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [{ repair_id: rid, verdict: 'correct', explanation: 'Right.' }] });
  const f = await fact(id.own);
  assert.equal(f.check_level, 'other_ai', 'checked by another company than the author of the proof it checked');
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  assert.equal((await claim(pid, 'proof_review', 'gpt-5.5')).data.task, null, 'no review of the replaced proof is queued');
});

// Regression: after a gap nobody could fix, a correction that found the statement right and proved it anew added that proof to the
// fact, yet the review still disputed it (fact 1374 on the live project). Such a correction settles the review, as an agreed repair does.
test('a gap settled by a new proof of the same statement no longer disputes the fact', async () => {
  const pid = await project('Settled by a new proof');
  const id = await facts(pid, [F('kept')]);
  await review(id.kept, 'gpt-5.5', 'incorrect', 'Step 2 does not follow.');
  let t = (await claim(pid, 'proof_repair', 'claude-opus-5-5')).data.task;
  await answer(t, 'claude-opus-5-5', { summary: '', repairs: [{ repair_id: t.context.repairs[0].repair_id, outcome: 'real_gap', proof: null, explanation: 'Step 2 needs more.', counterexample: null }] });
  assert.equal((await fact(id.kept)).status, 'disputed');
  const statement = (await fact(id.kept)).statement_text;
  const cl = (kind, model) => app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: model, project_id: pid, kinds: [kind], models: { [kind]: [model] }, features: ['procedures', 'review'], capabilities: ['document'] });
  t = (await cl('statement_fix', 'gpt-5.5')).data.task;
  const cid = t.context.corrections[0].correction_id;
  await answer(t, 'gpt-5.5', { summary: '', corrections: [{ correction_id: cid, outcome: 'corrected', explanation: 'The statement is right.',
    proposals: [{ title: 'kept', statement: statement, proof: 'Another argument: by induction on n, with the bound proved first.', from_source: false, why: 'Same statement.' }] }] });
  t = (await cl('fix_check', 'claude-sonnet-5-5')).data.task;
  await answer(t, 'claude-sonnet-5-5', { summary: '', checks: [{ correction_id: cid, proposal: 0, verdict: 'correct', explanation: 'The new proof is complete.' }] });
  const f = await fact(id.kept);
  assert.equal(f.corrections[0].state, 'kept');
  assert.notEqual(f.status, 'disputed', 'the review is settled by the new proof');
});

// Regression (live Hindman, fact 1411, 10 December 2026): a lemma taken from the user's paper, with the paper's proof, was refereed
// without the paper. The referee called "gap" what the paper's Definition 2.4 and its standing conventions settle; three rounds of AI
// repairs rewrote the proof and argued over a degenerate case, and the fact was left disputed though the paper is on the platform.
// Proofs taken from a paper are now refereed with it, and one found flawed without it is reviewed again with it: that review counts,
// the earlier one stays shown as replaced, and the repair it started closes.
test('a fact taken from a paper is refereed with the paper; a flaw found without it is reviewed again with it, which replaces it', async () => {
  const pid = await project('Referee with the paper');
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  const f0 = new FormData(); f0.set('title', 'The paper'); f0.set('origin', 'human'); f0.set('pdf', new Blob([PDF], { type: 'application/pdf' }), 'p.pdf');
  const doc = (await (await fetch(`${app.base}/api/projects/${pid}/documents`, { method: 'POST', headers: { Cookie: ann.cookie, 'X-CSRF-Token': ann.csrf, Accept: 'application/json' }, body: f0 })).json()).id;
  for (const x of (await app.call(ann, 'GET', `/api/projects/${pid}/ai`)).data.tasks.filter((x) => x.kind === 'extract')) await app.call(ann, 'POST', `/api/ai/tasks/${x.id}/cancel`, {});
  const X = (ref) => F(ref, { method: 'extracted', sources: [{ type: 'document', id: doc, quote: `Lemma ${ref}`, covers: 'both', page: 9 }] });
  const id = await facts(pid, [X('ext'), X('fresh'), F('own')]);
  // Reviewed without its paper, as before: a gap, and its repair ran out of rounds.
  await review(id.ext, 'gpt-6-astra', 'gap', 'The tree T(I,X) is not shown to be computable.');
  spawnSync('php', ['-r', `require "src/bootstrap.php"; App\\Db::run("UPDATE proof_repairs SET state = 'disagree', round = 3 WHERE fact_id = ${id.ext}");`], { cwd: app.dir });
  let f = await fact(id.ext);
  assert.equal(f.status, 'disputed');
  assert.ok(f.ai_pending.some((p) => p.sweep === 'paper_review'), 'the fact says it waits for a review with its paper');

  // The review sweep gives the paper with the facts taken from it, and says how to referee them.
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  const t = (await claim(pid, 'proof_review', 'gpt-6-astra')).data.task;
  assert.ok(t, 'the model that reviewed it without the paper may review it again with it');
  assert.equal(t.context.document?.title, 'The paper');
  assert.ok(t.recipe.capabilities.includes('document'));
  assert.match(t.recipe.instructions, /"from_document": true was taken from the paper/);
  const byId = Object.fromEntries(t.context.facts.map((x) => [x.fact_id, x]));
  assert.equal(byId[id.ext]?.from_document, true); assert.equal(byId[id.fresh]?.from_document, true);
  if (byId[id.own]) assert.equal(byId[id.own].from_document, false, 'a deduced fact has no paper');
  const res = await answer(t, 'gpt-6-astra', { summary: '', reviews: t.context.facts.map((x) => ({ fact_id: x.fact_id, verdict: 'correct', explanation: x.fact_id === id.ext ? 'Definition 2.4, p. 5, defines the tree; the step holds.' : 'Checked.' })) });
  assert.ok(res.status < 300, JSON.stringify(res.data));

  f = await fact(id.ext);
  assert.equal(f.status, 'ai_checked', 'the review with the paper counts');
  assert.equal(f.reviews.length, 1, 'the same model wrote its review again');
  assert.equal(f.reviews[0].with_source, true);
  assert.equal(f.repairs[0].state, 'closed');
  assert.equal(repairView(f.repairs[0]).head, 'Closed: reviewed again with the paper');
  assert.ok(!f.ai_pending.some((p) => p.sweep === 'paper_review'), 'once');

  // Another model's flaw, found without the paper, is replaced by a review with it, and shown as such.
  const g = await facts(pid, [X('other')]);
  await review(g.other, 'gpt-5.5', 'gap', 'Uses a definition it does not give.');
  assert.ok(!(await fact(g.other)).ai_pending.some((p) => p.sweep === 'paper_review'), 'not while its repair runs');
  spawnSync('php', ['-r', `require "src/bootstrap.php"; App\\Db::run("UPDATE proof_repairs SET state = 'gap' WHERE fact_id = ${g.other}");`], { cwd: app.dir });
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  const t2 = (await claim(pid, 'proof_review', 'gpt-6-astra')).data.task;
  assert.ok(t2.context.facts.some((x) => x.fact_id === g.other && x.from_document));
  await answer(t2, 'gpt-6-astra', { summary: '', reviews: t2.context.facts.map((x) => ({ fact_id: x.fact_id, verdict: 'correct', explanation: 'Definition 2.1 gives it.' })) });
  f = await fact(g.other);
  assert.equal(f.status, 'ai_checked');
  const old = f.reviews.find((v) => v.ai_model === 'gpt-5.5');
  assert.equal(old.replaced_by_paper, true); assert.equal(old.with_source, false);
  // The page no longer marks the proof "Disputed" over the replaced review (it did, above an AI-checked fact).
  assert.equal(proofDisputed(f.reviews), false);
  assert.equal(proofDisputed([old]), false); assert.equal(proofDisputed([{ ...old, replaced_by_paper: false }]), true);
  assert.equal(f.repairs[0].state, 'closed', 'the repair of the replaced review closes');
});

test('a fact a proof search repaired says whether the repair was checked', () => {
  assert.match(repairNote([{ status: 'unchecked', chain: 'ok' }]), /^No independent check accepted a repair yet\. This fact stays/);
  assert.match(repairNote([{ status: 'unchecked', chain: 'ok' }, { status: 'ai_checked', chain: 'ok' }]), /^An independent check accepted a repair/);
  assert.match(repairNote([{ status: 'ai_checked', chain: 'broken' }]), /^No independent/, 'one that rests on a refused fact is no way out');
});
