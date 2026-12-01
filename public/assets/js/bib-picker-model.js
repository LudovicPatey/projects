// Choosing one bibliography entry among many: what the searchable entry picker shows and in what order. Without dependency on the
// browser, so that it can be tested.
import { foldText } from './util.js';

/** How many entries the list shows at once. */
export const SHOWN = 30;

const words = (text) => foldText(String(text ?? '').replace(/[\\${}^_]/g, ' ')).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The surname of an entry's first author: "Hindman, Neil" and "Neil Hindman" both give Hindman. */
export function firstAuthor(e) {
  const first = String(e?.authors || '').split(/;| and /)[0].trim();
  if (!first) return '';
  return first.includes(',') && !/,\s*(jr|sr)\.?$/i.test(first) ? first.split(',')[0].trim() : first.split(/\s+/).filter((w) => !/^(jr|sr)\.?$/i.test(w)).pop() || '';
}

/** One line for an entry: "Hindman 1974 · Finite sums from…". */
export function entryLine(e) {
  return e ? [firstAuthor(e), e.year].filter(Boolean).join(' ') + (e.title ? ` · ${e.title}` : '') : '';
}

/**
 * The entries to offer for a query. Every term must start a word of the authors, the title, the year, the key or the venue; an
 * author's name comes before a word of the title. Without a query, the suggested entries first, then the others by author.
 * @return {{items: Array, total: number, of: number}}
 */
export function searchEntries(list, query, { suggested = [], exclude = [] } = {}) {
  const pool = list.filter((e) => !exclude.includes(e.id));
  const ts = words(query);
  let ranked;
  if (!ts.length) {
    const first = suggested.map((id) => pool.find((e) => e.id === id)).filter(Boolean);
    ranked = [...first, ...pool.filter((e) => !suggested.includes(e.id)).sort((a, b) => firstAuthor(a).localeCompare(firstAuthor(b)) || String(a.year).localeCompare(String(b.year)))];
  } else {
    const scored = [];
    for (const e of pool) {
      const authors = words(e.authors); const rest = [...words(e.title), ...words(e.year), ...words(e.cite_key), ...words(e.venue)];
      let s = 0; let ok = true;
      for (const t of ts) {
        if (authors.some((w) => w.startsWith(t))) s += 0;
        else if (rest.some((w) => w.startsWith(t))) s += 1;
        else { ok = false; break; }
      }
      if (ok) scored.push([s - (suggested.includes(e.id) ? 0.5 : 0), e]);
    }
    ranked = scored.sort((a, b) => a[0] - b[0] || firstAuthor(a[1]).localeCompare(firstAuthor(b[1]))).map((x) => x[1]);
  }
  return { items: ranked.slice(0, SHOWN), total: ranked.length, of: pool.length };
}

/** What the list says under its results. */
export function entriesLine({ items, total, of }, query) {
  if (!of) return 'The bibliography is empty: add the entry first.';
  if (!total) return `No entry matches “${query.trim()}”. Try an author’s name or a word of the title, or add the entry first.`;
  if (total > items.length) return `${items.length} of ${total} entries shown: type more to narrow the list.`;
  return `${total} entr${total === 1 ? 'y' : 'ies'}`;
}
