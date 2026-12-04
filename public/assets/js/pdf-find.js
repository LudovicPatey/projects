// Finds the passage a fact was drawn from in the text of a PDF page. The quote was copied from the PDF's own text when the fact was
// extracted, so the same glyphs come back, but not the same spacing: line breaks, hyphenation, ligatures and quote marks differ
// between the extractor and the PDF viewer. Both texts are compared without them. No dependency: tests run it in Node.

// Private-use characters are a font's own glyphs (an arrow over a letter, a special symbol): no other text has them.
const DROP = /[\p{Co}\s­​-‍⁠﻿\-‐‑‒–—−]/u;
const SAME = { '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'", '`': "'", '“': '"', '”': '"', '„': '"', '″': '"' };

/** The text compared, and for each of its characters the index of the character of `text` it comes from. */
export function normalize(text) {
  let out = '';
  const map = [];
  const s = String(text || '');
  let ch = '';
  for (let i = 0; i < s.length; i += ch.length) { // by code point: a glyph past U+FFFF is two UTF-16 units; the map keeps UTF-16 indexes
    ch = String.fromCodePoint(s.codePointAt(i));
    if (DROP.test(ch)) continue;
    const n = (SAME[ch] || ch).normalize('NFKC').toLowerCase();
    for (const c of n) { if (!DROP.test(c)) { out += c; map.push(i); } }
  }
  return { text: out, map };
}

const MIN = 12; // a shorter quote would be found by chance
const ANCHOR = 40;

/**
 * Where `quote` is in `text`: {start, end} as indexes of `text` (end exclusive), or null. The whole quote first; otherwise its first
 * and last characters, with no more in between than the quote itself has, give or take a third: an extractor may have dropped or
 * mangled a symbol in the middle.
 */
export function findQuote(text, quote) {
  const t = normalize(text); const q = normalize(quote).text;
  if (q.length < MIN || !t.text.length) return null;
  const span = (a, b) => ({ start: t.map[a], end: t.map[b - 1] + 1 });
  const at = t.text.indexOf(q);
  if (at >= 0) return span(at, at + q.length);
  if (q.length < ANCHOR * 2) return null;
  const head = q.slice(0, ANCHOR); const tail = q.slice(-ANCHOR);
  for (let from = 0, h; (h = t.text.indexOf(head, from)) >= 0; from = h + 1) {
    const e = t.text.indexOf(tail, h + ANCHOR);
    if (e >= 0 && e + ANCHOR - h <= q.length * 1.34 && e + ANCHOR - h >= q.length * 0.66) return span(h, e + ANCHOR);
  }
  return null;
}

/** A quote as the list shows it: a font's own glyph (private use) would be drawn as an empty box, so it is left out. */
export function shownQuote(quote) {
  return String(quote || '').replace(/\p{Co}/gu, '');
}

/** The pages to look at for a passage said to be on `page`, nearest first; the whole document when the page is unknown. */
export function pagesToTry(page, count) {
  const all = Array.from({ length: count }, (_, i) => i + 1);
  if (!page || page < 1 || page > count) return all;
  const near = [page];
  for (let d = 1; d <= 3; d++) { if (page + d <= count) near.push(page + d); if (page - d >= 1) near.push(page - d); }
  return [...near, ...all.filter((n) => !near.includes(n))];
}

/**
 * The facts of a source as the list shows them: a fact's passages read in another version of a file are set aside, and the label
 * of where it is reads "p. 5", "pp. 5, 7", or says that the page is unknown.
 */
export function sourceFactRows(facts, versionId = null) {
  return (facts || []).map((f) => {
    const passages = f.passages.filter((p) => !versionId || !p.version_id || p.version_id === versionId);
    const pages = [...new Set(passages.map((p) => p.page).filter(Boolean))].sort((a, b) => a - b);
    const other = versionId ? [...new Set(f.passages.filter((p) => p.version_id && p.version_id !== versionId).map((p) => p.version_no))] : [];
    return { ...f, passages, pages, where: pages.length ? (pages.length === 1 ? `p. ${pages[0]}` : `pp. ${pages.join(', ')}`) : 'page not given', otherVersions: other };
  });
}
