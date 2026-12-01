// The searchable bibliography picker: a bibliography can be long, so a member types an author's name or words of the title.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchEntries, entriesLine, entryLine, firstAuthor, SHOWN } from '../public/assets/js/bib-picker-model.js';

const E = [
  { id: 1, authors: 'Blass, Andreas and Hirst, Jeffry L.', year: '1987', title: 'Logical analysis of some theorems of combinatorics', cite_key: 'blass87' },
  { id: 2, authors: 'Hindman, Neil', year: '1974', title: 'Finite sums from sequences within cells of a partition of N', cite_key: 'hindman74' },
  { id: 3, authors: 'Carl G. Jockusch Jr.', year: '1972', title: 'Ramsey’s theorem and recursion theory', cite_key: 'jockusch72' },
  { id: 4, authors: 'Hirst, Jeffry L.', year: '2004', title: 'Hindman’s theorem, ultrafilters, and reverse mathematics', cite_key: 'hirst04' },
  { id: 5, authors: 'Montalbán, Antonio', year: '2018', title: 'Conservativity of ultrafilters', cite_key: 'montalban18' },
];

test('the first author’s surname, written either way', () => {
  assert.equal(firstAuthor(E[1]), 'Hindman');
  assert.equal(firstAuthor(E[2]), 'Jockusch', 'not "Jr."');
  assert.equal(entryLine(E[1]), 'Hindman 1974 · Finite sums from sequences within cells of a partition of N');
});

test('an author’s name comes before a word of the title; every term must match the start of a word', () => {
  assert.deepEqual(searchEntries(E, 'hindman').items.map((e) => e.id), [2, 4], 'Hindman wrote 2; 4 only has the name in its title');
  assert.deepEqual(searchEntries(E, 'hirst 2004').items.map((e) => e.id), [4]);
  assert.deepEqual(searchEntries(E, 'montalban').items.map((e) => e.id), [5], 'accents do not matter');
  assert.deepEqual(searchEntries(E, 'ultra').items.map((e) => e.id).sort(), [4, 5]);
  assert.deepEqual(searchEntries(E, 'indman').items, [], 'the start of a word, not its middle');
  assert.match(entriesLine(searchEntries(E, 'zorn'), 'zorn'), /No entry matches “zorn”/);
});

test('without a query, the suggested entries come first, then the others by author; a long bibliography is cut', () => {
  assert.deepEqual(searchEntries(E, '', { suggested: [4, 2] }).items.map((e) => e.id), [4, 2, 1, 3, 5]);
  assert.deepEqual(searchEntries(E, 'hirst', { suggested: [4] }).items.map((e) => e.id), [4, 1], 'a suggested entry first among equals');
  const many = Array.from({ length: 80 }, (_, i) => ({ id: i + 10, authors: `Author${i}, A.`, year: '2000', title: `Paper ${i}` }));
  const r = searchEntries(many, '');
  assert.equal(r.items.length, SHOWN); assert.equal(r.total, 80);
  assert.match(entriesLine(r, ''), /30 of 80 entries shown/);
  assert.match(entriesLine(searchEntries([], ''), ''), /empty/);
});

// Regression: a phone shows the bibliography list alone, so the PDFs to add, drawn in the main column only, could not be reached.
test('the PDFs to add are reachable on a phone, above the list, and drawn once', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync('public/assets/js/views/bib.js', 'utf8');
  assert.match(src, /<missing-pdfs v-if="phone" class="mp-in-list"/);
  assert.match(src, /<missing-pdfs v-if="!phone"/);
  assert.match(src, /phone: typeof matchMedia === 'function' && matchMedia\('\(max-width: 640px\)'\)\.matches/);
  assert.match(fs.readFileSync('public/assets/css/app.css', 'utf8'), /@media \(max-width: 640px\) \{\n {2}\/\* Phones show one pane at a time/, 'the same width as the one-pane layout');
});
