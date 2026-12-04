// Asked on 4 December 2026: the facts drawn from a PDF could only be found one by one, from each fact's page. A file and a
// reference now list their facts in the order of the paper, the PDF marks the passage each comes from, and a fact's source opens
// the PDF at its passage. The passage is found by its quote, copied from the PDF's text when the fact was extracted.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { findQuote, normalize, shownQuote, pagesToTry, sourceFactRows } from '../public/assets/js/pdf-find.js';
import { startApp } from './harness.mjs';

// As PDF.js gives a page of Blass–Hirst–Simpson, and as the extraction quoted it (live project, 3 December 2026).
const PAGE = 'Theorem 4.2. There is a computable c W Pfin .N/ ! f0; 1g such that if S is com-\nputably enumerable and generates an IP set then NU.S / is not monochromatic. Proof. We build c in stages.';
const QUOTE = 'There is a computable c W Pfin .N/ ! f0; 1g such that if S is com- putably enumerable and generates an IP set then NU.S / is not monochromatic.';

test('a quote is found in the page despite line breaks, hyphenation, ligatures and quote marks', () => {
  const m = findQuote(PAGE, QUOTE);
  assert.ok(m, 'found');
  assert.equal(PAGE.slice(m.start, m.end), PAGE.slice(PAGE.indexOf('There is'), PAGE.indexOf('monochromatic.') + 'monochromatic.'.length));
  assert.ok(findQuote('the ﬁnite unions of a “block” sequence', 'the finite unions of a "block" sequence'), 'ligature and curly quotes');
  assert.equal(normalize('A  b-\nc').text, 'abc');
  assert.deepEqual(normalize('A  b').map, [0, 3]);
});

// A font's own glyph (here the arrow over R in a 2026 paper) comes out of PDF.js as a private-use character. The extracting AI
// drops it or writes something else, so the quote of a short statement was not found at all.
test('a private-use glyph of the PDF does not stop a quote from being found', () => {
  const page = 'Lemma 2.1. Let S be an infinite set with no middle element. Then S \u2295 \u{F0093}R computes an infinite\n\u{F0093}R-cohesive subset of S.';
  assert.ok(findQuote(page, 'Then S \u2295 R computes an infinite R-cohesive subset of S.'), 'glyph dropped by the quote');
  assert.ok(findQuote(page, 'Then S \u2295 \u{F0093}R computes an infinite \u{F0093}R-cohesive subset of S.'), 'glyph kept');
  // The list showed the glyph as an empty box.
  assert.equal(shownQuote('Then S \u2295 \u{F0093}R computes'), 'Then S \u2295 R computes');
});

test('a quote with a mangled symbol in the middle is found by its two ends; a short or absent one is not', () => {
  const page = 'Lemma 3. For every finite coloring of the finite subsets of N, there is an infinite sequence whose finite unions all have the same color, provided that the sequence is a block sequence.';
  const quote = 'For every finite coloring of the finite subsets of ℕ, there is an infinite sequence whose finite unions all have the same color, provided that the sequence is a block sequence.';
  const m = findQuote(page, quote);
  assert.ok(m); assert.ok(page.slice(m.start, m.end).startsWith('For every') && page.slice(m.start, m.end).endsWith('block sequence.'));
  assert.equal(findQuote(page, 'Lemma 3.'), null, 'too short to be found by chance');
  assert.equal(findQuote(page, 'Every IP set contains an IP set half-matched by a finite set.'), null);
  assert.equal(findQuote(page, quote.slice(0, 60) + ' and much more text that the page never states'.repeat(4) + quote.slice(-60)), null,
    'its ends too far apart');
});

test('a passage is looked for on its page, then the nearest ones, then everywhere', () => {
  assert.deepEqual(pagesToTry(5, 10), [5, 6, 4, 7, 3, 8, 2, 1, 9, 10]);
  assert.deepEqual(pagesToTry(1, 3), [1, 2, 3]);
  assert.deepEqual(pagesToTry(null, 3), [1, 2, 3]);
  assert.deepEqual(pagesToTry(40, 3), [1, 2, 3], 'a page the PDF does not have');
});

test('the list says where each fact is, and sets aside what another version of a file says', () => {
  const facts = [
    { id: 1, passages: [{ page: 5, quote: 'q', version_id: 10, version_no: 2 }, { page: 7, quote: 'p', version_id: 10, version_no: 2 }] },
    { id: 2, passages: [{ page: 3, quote: 'q', version_id: 9, version_no: 1 }] },
    { id: 3, passages: [{ page: null, quote: 'q', version_id: null, version_no: null }] },
  ];
  const rows = sourceFactRows(facts, 10);
  assert.deepEqual(rows.map((r) => [r.where, r.passages.length, r.otherVersions]), [['pp. 5, 7', 2, []], ['page not given', 0, [1]], ['page not given', 1, []]]);
  assert.equal(sourceFactRows(facts)[1].where, 'p. 3', 'a reference has no versions');
});

const ANN = '0000-0002-1825-0097'; const EVE = '0000-0003-1415-9265';
let app; let ann; let eve; let key; let pid; let bib;
before(async () => {
  app = await startApp(); ann = await app.signIn(ANN); eve = await app.signIn(EVE);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Sources', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  bib = (await app.call(ann, 'POST', `/api/projects/${pid}/bib`, { bibtex: '@article{bhs, title={Logical analysis}, author={Blass, A.}, year={1987}}' })).data;
  bib = typeof bib.created[0] === 'object' ? bib.created[0].id : bib.created[0];
});
after(() => app?.stop());

test('a reference lists the facts drawn from it in the order of the paper, with their status and passages', async () => {
  const F = (ref, page, extra = {}) => ({ ref, title: `Result ${ref}`, kind: 'theorem', labels: ['conclusion'], method: 'extracted', statement_text: `S ${ref}.`, proof_text: `P ${ref}.`,
    sources: [{ type: 'bib', id: bib, quote: `The quote of ${ref}, long enough.`, page, covers: 'statement' }], ...extra });
  const batch = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-6.2-sol', facts: [
    F('late', 9), F('early', 2), F('nopage', null),
    F('two', 5, { sources: [{ type: 'bib', id: bib, quote: 'Its statement, long enough.', page: 6, covers: 'statement' }, { type: 'bib', id: bib, quote: 'Its proof, long enough.', page: 4, covers: 'proof' }] }),
    F('gone', 3), F('retracted', 7),
    { ref: 'other', title: 'Elsewhere', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: 'S.', proof_text: 'P.' },
  ] });
  assert.equal(batch.status, 201, JSON.stringify(batch.data));
  const made = Object.fromEntries(batch.data.created.map((x) => [x.ref, x.id]));
  await app.call(ann, 'POST', `/api/facts/${made.retracted}/retract`, { reason: 'Wrong.' });
  assert.equal((await app.call(ann, 'DELETE', `/api/facts/${made.gone}`)).status, 200);
  const e = (await app.call(ann, 'GET', `/api/bib/${bib}`)).data;
  const r = await app.call(ann, 'GET', `/api/bib/${bib}/facts`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const ids = r.data.facts.map((f) => f.id);
  assert.deepEqual(ids, [made.early, made.two, made.retracted, made.late, made.nopage], 'by first page, the page unknown last; a deleted fact is not listed');
  assert.equal(e.fact_count, ids.length, 'the tab counts them');
  const two = r.data.facts.find((f) => f.id === made.two);
  assert.equal(two.page, 4); assert.deepEqual(two.passages.map((p) => [p.page, p.covers]), [[6, 'statement'], [4, 'proof']]);
  assert.equal(two.title, 'Result two'); assert.equal(two.kind, 'theorem'); assert.ok(two.status);
  assert.equal(r.data.facts.find((f) => f.id === made.retracted).status, 'retracted');
  assert.ok(!ids.includes(made.other));
  assert.equal((await app.call(eve, 'GET', `/api/bib/${bib}/facts`)).status >= 403, true, 'only members see them');
  // From a fact's page, its source opens the PDF at its passage.
  const src = (await app.call(ann, 'GET', `/api/facts/${made.early}`)).data.sources[0];
  assert.deepEqual(src.link, { view: 'bib', id: bib, query: { fact: made.early } });
});

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n');
test('a file lists its facts with the version each passage was read in', async () => {
  const f = new FormData(); f.set('title', 'Paper'); f.set('origin', 'human'); f.set('pdf', new Blob([PDF], { type: 'application/pdf' }), 'p.pdf');
  const doc = (await (await fetch(`${app.base}/api/projects/${pid}/documents`, { method: 'POST', headers: { Cookie: ann.cookie, 'X-CSRF-Token': ann.csrf, Accept: 'application/json' }, body: f })).json());
  const made = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-6.2-sol', facts: [
    { ref: 'd', title: 'From the file', kind: 'lemma', labels: ['conclusion'], method: 'extracted', statement_text: 'S d.', proof_text: '', sources: [{ type: 'document', id: doc.id, quote: 'Lemma 1 of the file, long enough.', covers: 'statement', page: 2 }] }] })).data.created[0].id;
  const r = (await app.call(ann, 'GET', `/api/documents/${doc.id}/facts`)).data.facts;
  assert.deepEqual(r.map((x) => [x.id, x.passages[0].version_id, x.passages[0].version_no]), [[made, doc.current_version_id, 1]]);
  assert.equal((await app.call(ann, 'GET', `/api/documents/${doc.id}`)).data.fact_count, 1);
  const src = (await app.call(ann, 'GET', `/api/facts/${made}`)).data.sources[0];
  assert.deepEqual(src.link.query, { v: doc.current_version_id, fact: made });
});
