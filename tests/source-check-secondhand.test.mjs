// The 8 December 2026 audit of the Hindman project found 25 of its 48 "source confirmed" results confirmed from web search results:
// "The folder had no document.txt or paper.pdf, so I relied on web search results about that paper", for a paper whose PDF the project
// holds. Such a check counted for good. Now a check that read only what others say of a work answers "secondhand", which does not make a
// result source-confirmed; a check made without the text of its source is made again once its source can be read, whatever it said;
// and of several checks of one revision, only the latest counts and the others are shown as replaced (fact 1088 showed three).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097';
const NOW = { sweeps: { quiet_minutes: 0, check_minutes: 0, rewrite_hours: 0, source_hours: 0, consolidate_hours: 0 } };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
let app; let ann; let key;
const project = async (title) => (await app.call(ann, 'POST', '/api/projects', { title, question_html: '<p>Q</p>' })).data.id;
const bib = async (pid, title, author, year) => (await app.call(ann, 'POST', `/api/projects/${pid}/bib`, { fields: { title, author, year }, cite_key: `${author.split(',')[0].toLowerCase()}${year}` })).data.created[0];
const fact = async (fid) => (await app.call(ann, 'GET', `/api/facts/${fid}`)).data;
const claim = async (pid) => { await app.call(ann, 'GET', `/api/projects/${pid}/ai`); return (await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'gpt-5.5', project_id: pid, kinds: ['source_check'], models: { source_check: ['gpt-5.5'] }, features: ['procedures'], capabilities: ['web_search', 'document'] })).data.task; };
const answer = (t, checks) => app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: 'gpt-5.5', answer: { summary: 'x', checks } });
const upload = (bid) => {
  const f = new FormData(); f.set('pdf', new Blob([PDF], { type: 'application/pdf' }), 'w.pdf');
  return fetch(`${app.base}/api/bib/${bid}/pdf`, { method: 'POST', headers: { Cookie: ann.cookie, 'X-CSRF-Token': ann.csrf, Accept: 'application/json' }, body: f });
};
const cited = async (pid, src) => (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: [
  { ref: 'h', title: 'Hindman implies ACA', kind: 'corollary', labels: ['conclusion'], method: 'extracted', statement_text: 'Over $\\mathsf{RCA}_0$, HT implies $\\mathsf{ACA}_0$.', proof_text: '',
    sources: [{ type: 'bib', id: src, page: 2, quote: 'In particular, Hindman’s Theorem implies ACA0', covers: 'statement' }] }] })).data.created[0].id;

before(async () => {
  app = await startApp({ config: NOW }); ann = await app.signIn(ANN);
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

test('a check that read only what others say of the work is "secondhand": the result stays unchecked and asks for the PDF', async () => {
  const pid = await project('Secondhand');
  const src = await bib(pid, 'A simple proof', 'Towsner, H.', '2012');
  const fid = await cited(pid, src);
  const t = await claim(pid);
  assert.match(t.recipe.instructions, /"secondhand" if it seems to state it but you read only what others say of the work/);
  assert.ok(t.recipe.schema.properties.checks.items.properties.verdict.enum.includes('secondhand'));
  const r = await answer(t, [{ fact_id: fid, verdict: 'secondhand', where: '', explanation: 'Search results say the paper states it.', doubt: '' }]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.summary_text, /1 only from what others say of the source/);
  const f = await fact(fid);
  assert.equal(f.status, 'unchecked', 'not source_confirmed');
  assert.equal(f.source_verdict, 'secondhand');
  const m = (await app.call(ann, 'GET', `/api/projects/${pid}/missing-sources`)).data;
  assert.deepEqual(m.unassigned.map((x) => [x.id, x.verdict]), [[fid, 'secondhand']], 'listed with the PDFs the checks need');
});

test('a confirmation made without the text of its source is checked again once its source can be read, and only the latest check counts', async () => {
  const pid = await project('Blind confirmation');
  const src = await bib(pid, 'A simple proof', 'Towsner, H.', '2012');
  const fid = await cited(pid, src);
  let t = await claim(pid);
  assert.equal(t.context.document, undefined, 'no PDF yet');
  await answer(t, [{ fact_id: fid, verdict: 'confirmed', where: '', explanation: 'Web search results say so.', doubt: '' }]);
  assert.equal((await fact(fid)).status, 'source_confirmed');
  assert.equal(await claim(pid), null, 'nothing more while the source cannot be read');

  assert.equal((await upload(src)).status, 200);
  t = await claim(pid);
  assert.ok(t, 'checked again, now that its source can be read');
  assert.equal(t.context.document?.reference_id, src);
  await answer(t, [{ fact_id: fid, verdict: 'differs', where: 'p. 2', explanation: 'It says over $\\mathsf{RCA}_0$ plus induction.', doubt: '' }]);
  const f = await fact(fid);
  assert.equal(f.status, 'unchecked');
  assert.deepEqual(f.source_checks.map((c) => [c.verdict, c.replaced]), [['differs', false], ['confirmed', true]], 'the earlier check is shown as replaced');
  assert.equal(await claim(pid), null, 'once only');
});

test('a check made with the source needs no other', async () => {
  const pid = await project('Read');
  const src = await bib(pid, 'A simple proof', 'Towsner, H.', '2012');
  assert.equal((await upload(src)).status, 200);
  const fid = await cited(pid, src);
  const t = await claim(pid);
  assert.equal(t.context.document?.reference_id, src);
  await answer(t, [{ fact_id: fid, verdict: 'confirmed', where: 'p. 2', explanation: 'Stated.', doubt: '' }]);
  assert.equal((await fact(fid)).status, 'source_confirmed');
  assert.equal(await claim(pid), null);
  const php = execFileSync('php', ['-r', `require 'src/bootstrap.php'; echo App\\Db::value("SELECT had_source FROM fact_source_checks WHERE fact_id = ${fid}");`], { cwd: app.dir, encoding: 'utf8' });
  assert.equal(php, '1');
});
