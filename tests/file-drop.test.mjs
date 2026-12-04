// Files could only be chosen through the system dialog on the Files page and a reference's page: dragging a PDF there made the
// browser open it in place of the app. Every upload now takes a drop, and the page refuses drops nothing takes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { hasFiles, matchesAccept, pickFiles, splitUpload, titleFromName } from '../public/assets/js/file-drop-model.js';

const F = (name, type = '') => ({ name, type, size: name.length });

test('a zone takes the files it accepts, one when it takes one, and says which it left out', () => {
  assert.equal(matchesAccept(F('paper.PDF'), 'application/pdf,.pdf'), true, 'by extension, any case');
  assert.equal(matchesAccept(F('scan', 'application/pdf'), 'application/pdf,.pdf'), true, 'by type');
  assert.equal(matchesAccept(F('fig.png', 'image/png'), 'image/*'), true);
  assert.equal(matchesAccept(F('main.tex'), 'application/pdf,.pdf'), false);
  assert.equal(matchesAccept(F('main.tex'), ''), true, 'no accept: any file');
  const pdf = F('a.pdf'); const pdf2 = F('b.pdf'); const tex = F('main.tex');
  assert.deepEqual(pickFiles([tex, pdf, pdf2], { accept: '.pdf' }), { files: [pdf], refused: [tex, pdf2] });
  assert.deepEqual(pickFiles([tex, pdf], { multiple: true }), { files: [tex, pdf], refused: [] });
  assert.equal(hasFiles({ dataTransfer: { types: ['Files'] } }), true);
  assert.equal(hasFiles({ dataTransfer: { types: ['text/plain'] } }), false, 'a dragged link or text is not an upload');
});

test('files dropped on the Files page: the first PDF is the file, the rest its sources, and its name gives a title to start from', () => {
  const tex = F('main.tex'); const pdf = F('paper.pdf'); const fig = F('figure.pdf'); const zip = F('src.zip');
  assert.deepEqual(splitUpload([tex, pdf, fig, zip]), { pdf, sources: [tex, fig, zip] }, 'a second PDF is a figure');
  assert.deepEqual(splitUpload([pdf, tex], true), { pdf: null, sources: [pdf, tex] }, 'a PDF chosen already stays the file');
  assert.equal(titleFromName('Proof_sketch_of_lemma 3.pdf'), 'Proof sketch of lemma 3');
  assert.equal(titleFromName('hindman-v2.final.pdf'), 'hindman-v2.final');
});

test('every file input of the interface is in a zone that takes a drop', () => {
  const files = []; const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
  walk('public/assets/js');
  const bare = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/<input[^>]*type="file"/g)) {
      // The input belongs to a zone when an element opened before it, and not yet closed, handles @drop.
      const before = src.slice(0, m.index);
      const opened = [...before.matchAll(/<(\w[\w-]*)\b[^>]*@drop[^>]*>/g)].some((o) => {
        const tag = o[1]; const after = before.slice(o.index);
        return (after.match(new RegExp(`<${tag}\\b`, 'g')) || []).length > (after.match(new RegExp(`</${tag}>`, 'g')) || []).length;
      });
      if (!opened) bare.push(`${f}:${before.split('\n').length}`);
    }
  }
  assert.deepEqual(bare, []);
});
