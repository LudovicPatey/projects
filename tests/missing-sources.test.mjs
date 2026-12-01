// Conjectures are shown as conjectures and nothing builds on them. A cited result an AI could not check waits for the PDF of the work
// it comes from: people name that work and upload it, and the check runs again with it.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097'; const EVE = '0000-0002-1694-233X';
const NOW = { sweeps: { quiet_minutes: 0, check_minutes: 0, rewrite_hours: 0, source_hours: 0, consolidate_hours: 0 } };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
let app; let ann; let eve; let key;
const project = async (title) => (await app.call(ann, 'POST', '/api/projects', { title, question_html: '<p>Q</p>' })).data.id;
const bib = async (pid, title, author, year) => (await app.call(ann, 'POST', `/api/projects/${pid}/bib`, { fields: { title, author, year }, cite_key: `${author.split(',')[0].toLowerCase()}${year}` })).data.created[0];
const fact = async (fid) => (await app.call(ann, 'GET', `/api/facts/${fid}`)).data;
const claim = (pid, model) => app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: model, project_id: pid, kinds: ['source_check'], models: { source_check: [model] }, features: ['procedures'], capabilities: ['web_search', 'document'] });
const upload = (bid) => {
  const f = new FormData(); f.set('pdf', new Blob([PDF], { type: 'application/pdf' }), 'w.pdf');
  return fetch(`${app.base}/api/bib/${bid}/pdf`, { method: 'POST', headers: { Cookie: ann.cookie, 'X-CSRF-Token': ann.csrf, Accept: 'application/json' }, body: f });
};

before(async () => {
  app = await startApp({ config: NOW }); ann = await app.signIn(ANN); eve = await app.signIn(EVE);
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

test('a conjecture is shown as one, and neither it nor what rests on it can be built on', async () => {
  const pid = await project('Conjectures');
  const r = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: [
    { ref: 'conj', title: 'Every even number is a sum of two primes', kind: 'conjecture', labels: ['direction'], method: 'deduced', statement_text: 'Every even $n > 2$ is a sum of two primes.', proof_text: '' },
    { ref: 'uses', title: 'A consequence', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: 'Every odd $n > 5$ is a sum of three primes.', proof_text: 'Write $n - 3$ as a sum of two primes by the conjecture.', depends_on: ['conj'] }] });
  const id = Object.fromEntries(r.data.created.map((x) => [x.ref, x.id]));
  assert.equal((await fact(id.conj)).status, 'conjecture', 'not "unchecked"');
  const ctx = Object.fromEntries((await app.call(key, 'GET', `/api/projects/${pid}/proving-context`)).data.facts.map((f) => [f.id, f]));
  assert.equal(ctx[id.conj].usable, false, 'a proof search does not build on a conjecture');
  assert.equal(ctx[id.uses].usable, false, 'nor on what rests on it');
  assert.equal(ctx[id.uses].chain, 'conjectural');
  // Even a review that finds the "proof" of the consequence correct does not make the conjecture usable.
  await app.call(key, 'POST', `/api/facts/${id.uses}/reviews`, { verdict: 'correct', body_text: 'The step is right, given the conjecture.', ai_model: 'gpt-5.5' });
  const again = Object.fromEntries((await app.call(key, 'GET', `/api/projects/${pid}/proving-context`)).data.facts.map((f) => [f.id, f]));
  assert.equal(again[id.uses].usable, false);
  const d = (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data;
  assert.equal(d.facts.by_status.conjecture, 1);
  assert.equal(d.facts.by_status.unchecked ?? 0, 0, 'no longer counted as unverified');
});

test('a cited result the AI could not check waits for its work: people name it, upload its PDF, and the check runs again with it', async () => {
  const pid = await project('Missing PDFs');
  const citing = await bib(pid, 'Logical analysis of finite sums', 'Blass, A.', '1987');
  const original = await bib(pid, 'Finite sums from sequences', 'Hindman, N.', '1974');
  await bib(pid, 'Unrelated', 'Doe, J.', '2001');
  const fid = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: [
    { ref: 'h', title: 'Avoiding a color (Hindman 2.9)', kind: 'lemma', labels: ['conclusion'], method: 'extracted', statement_text: 'For every coloring there is a sequence avoiding a color.', proof_text: '',
      sources: [{ type: 'bib', id: citing, quote: 'Lemma 4.5', covers: 'statement' }] }] })).data.created[0].id;
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  let t = (await claim(pid, 'gpt-5.5')).data.task;
  await app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: 'gpt-5.5', answer: { summary: 'x', checks: [{ fact_id: fid, verdict: 'unreadable', where: '', explanation: 'I could not read Hindman, 1974.', doubt: '' }] } });

  let m = (await app.call(ann, 'GET', `/api/projects/${pid}/missing-sources`)).data;
  assert.equal(m.count, 1);
  assert.deepEqual(m.unassigned.map((x) => [x.id, x.verdict, x.suggested]), [[fid, 'unreadable', [original]]], 'its authors’ names suggest the work');
  const actions = (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data.actions;
  assert.match(actions.find((a) => a.kind === 'missing_pdfs')?.title || '', /1 cited result whose work to name/);

  assert.equal((await app.call(key, 'POST', `/api/facts/${fid}/cited-work`, { bib_id: original })).status, 403, 'people name the work');
  assert.equal((await app.call(eve, 'POST', `/api/facts/${fid}/cited-work`, { bib_id: original })).status, 403, 'members only');
  m = (await app.call(ann, 'POST', `/api/facts/${fid}/cited-work`, { bib_id: original })).data;
  assert.deepEqual(m.works.map((w) => [w.bib.id, w.facts.map((f) => f.id)]), [[original, [fid]]]);
  assert.deepEqual(m.unassigned, []);

  assert.equal((await upload(original)).status, 200);
  assert.equal((await app.call(ann, 'GET', `/api/projects/${pid}/missing-sources`)).data.count, 0, 'nothing left for people: the check is due');
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  t = (await claim(pid, 'gpt-5.5')).data.task;
  assert.ok(t, 'checked again');
  assert.equal(t.context.document?.reference_id, original, 'with the work it comes from, not the paper that quotes it');
  await app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: 'gpt-5.5', answer: { summary: 'x', checks: [{ fact_id: fid, verdict: 'confirmed', where: 'Lemma 2.9', explanation: 'Stated there.', doubt: '' }] } });
  assert.equal((await fact(fid)).status, 'source_confirmed');
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  assert.equal((await claim(pid, 'gpt-5.5')).data.task, null, 'once only');
});

// Papers often cite a variant of what a work states, or what its proof gives. The check tries to bridge the gap before "not found".
test('a cited result proved from what its source states: that statement becomes a cited result, and the bridge a proof to review', async () => {
  const pid = await project('Bridges');
  const src = await bib(pid, 'Finite sums from sequences', 'Hindman, N.', '1974');
  const made = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: ['a', 'b', 'c'].map((r) => (
    { ref: r, title: `Two colors (${r})`, kind: 'lemma', labels: ['conclusion'], method: 'extracted', statement_text: `For every 2-coloring ${r} there is a homogeneous sequence.`, proof_text: '',
      sources: [{ type: 'bib', id: src, quote: 'Theorem 3.1', covers: 'statement' }] })) })).data.created;
  const id = Object.fromEntries(made.map((x) => [x.ref, x.id]));
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  const t = (await claim(pid, 'gpt-5.5')).data.task;
  assert.match(t.recipe.instructions, /answer "derived"/);
  assert.ok(t.recipe.schema.properties.checks.items.required.includes('bridge'));
  const r = await app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: 'gpt-5.5', generation_seconds: 30, answer: { summary: 'x', checks: [
    { fact_id: id.a, verdict: 'derived', where: 'Theorem 3.1, p. 4', explanation: 'The work states it for finitely many colors.', doubt: '',
      stated: 'For every finite coloring of $\\mathbb N$ there is a sequence whose finite sums have one color.', quote: 'Theorem 3.1. If N is finitely colored', bridge: 'A 2-coloring is a finite coloring: apply the stated result with two colors.' },
    { fact_id: id.b, verdict: 'derived', where: '', explanation: 'Close.', doubt: '', stated: 'Something close.', quote: '', bridge: '' },
    // An answer to the instructions of before bridges, from a task claimed then: no closest result.
    { fact_id: id.c, verdict: 'not_found', where: '', explanation: 'Not there.', doubt: '' }] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.summary_text, /1 proved from what the source states/);
  const a = await fact(id.a);
  assert.equal(a.basis, 'proved', 'the cited result now has a proof');
  const bridge = a.proofs.find((p) => /apply the stated result/.test(p.body_html));
  assert.ok(bridge); assert.equal(bridge.ai_model, 'gpt-5.5');
  const stated = await fact(a.deps[0]?.id ?? a.deps[0]);
  assert.equal(stated.basis, 'cited'); assert.match(stated.title, /What its source states, behind Two colors/, 'no title given: named after the result');
  assert.match(stated.statement_text, /finite coloring/);
  assert.equal(stated.sources[0].type, 'bib');
  assert.equal((await fact(id.b)).source_checks.at(-1)?.verdict ?? (await fact(id.b)).source_checks[0].verdict, 'differs', 'no bridge: nothing is made of it');
  assert.equal((await fact(id.c)).source_checks[0].verdict, 'not_found');
});

// Regression: in a file, a source needs a page. A bridge whose "where" named none failed the whole batch, the other checks with it.
test('a bridge from a file takes the page the result was found on, and one that cannot be recorded leaves the others standing', async () => {
  const pid = await project('Bridges in a file');
  const f = new FormData(); f.set('title', 'Paper'); f.set('origin', 'human'); f.set('pdf', new Blob([PDF], { type: 'application/pdf' }), 'p.pdf');
  const doc = (await (await fetch(`${app.base}/api/projects/${pid}/documents`, { method: 'POST', headers: { Cookie: ann.cookie, 'X-CSRF-Token': ann.csrf, Accept: 'application/json' }, body: f })).json()).id;
  for (const x of (await app.call(ann, 'GET', `/api/projects/${pid}/ai`)).data.tasks.filter((t) => t.kind === 'extract')) await app.call(ann, 'POST', `/api/ai/tasks/${x.id}/cancel`, {});
  const made = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: ['a', 'b'].map((r) => (
    { ref: r, title: `Case ${r}`, kind: 'lemma', labels: ['conclusion'], method: 'extracted', statement_text: `Case ${r} holds.`, proof_text: '', sources: [{ type: 'document', id: doc, quote: 'Theorem 1', covers: 'statement', page: 3 }] })) })).data.created;
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  const t = (await claim(pid, 'gpt-5.5')).data.task;
  const r = await app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: 'gpt-5.5', answer: { summary: 'x', checks: [
    { fact_id: made[0].id, verdict: 'derived', where: 'Theorem 1', explanation: 'A special case.', doubt: '', stated: 'Every case holds.', quote: 'Theorem 1. Every case holds.', bridge: 'Take the case a.' },
    { fact_id: made[1].id, verdict: 'confirmed', where: 'Theorem 1, p. 3', explanation: 'Stated.', doubt: '', stated: '', quote: '', bridge: '' }] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const a = await fact(made[0].id);
  assert.equal(a.basis, 'proved');
  const stated = await fact(a.deps[0]?.id ?? a.deps[0]);
  assert.equal(stated.sources[0].page, 3, 'the page the cited result was found on');
  assert.equal((await fact(made[1].id)).status, 'source_confirmed', 'the other check stands');
});
