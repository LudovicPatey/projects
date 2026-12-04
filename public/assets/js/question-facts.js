// The facts linked to a question, as its page lists them: a project's proof searches link every fact they find, so a question can
// gather hundreds. The list says where each one comes from, sorts what matters first and filters the rest. No dependency: tests run it.

/** Statuses, grouped as the list summarises and filters them. */
export const FACT_GROUPS = {
  checked: { label: 'Checked', color: '#15803d', statuses: ['human_checked', 'ai_checked', 'double_checked', 'accepted', 'source_confirmed', 'definition'] },
  unchecked: { label: 'Unchecked', color: '#98a2b3', statuses: ['unchecked', 'conjecture'] },
  disputed: { label: 'Disputed', color: '#b45309', statuses: ['disputed', 'proof_disputed'] },
  retracted: { label: 'Retracted', color: '#b42318', statuses: ['retracted'] },
};

export const ORIGINS = {
  all: 'All',
  members: 'Members',
  found: 'Found by AI',
};

export function groupOf(status) {
  for (const [k, g] of Object.entries(FACT_GROUPS)) if (g.statuses.includes(status)) return k;
  return 'unchecked';
}

/** A fact an AI client linked while working on the question, rather than one a member chose to show. */
export const isFound = (l) => !!l.ai_model;

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * The fact links of a question, filtered and in the order the list shows them: worth reading first, then those members chose,
 * then by status (checked, unchecked, disputed, retracted), newest first. `origin`: all, members or found; `group`: a key of
 * FACT_GROUPS, 'worth', or '' for any; `query`: words of the title or the key.
 */
export function factLinkRows(links, { origin = 'all', group = '', query = '' } = {}) {
  const rank = Object.keys(FACT_GROUPS);
  const words = fold(query).split(/\s+/).filter(Boolean);
  return (links || [])
    .filter((l) => l.target_type === 'fact')
    .filter((l) => origin === 'all' || (origin === 'found') === isFound(l))
    .filter((l) => !group || (group === 'worth' ? l.worth_reading : groupOf(l.status) === group))
    .filter((l) => { const t = fold(`${l.code || ''} ${l.title || ''}`); return words.every((w) => t.includes(w)); })
    .sort((a, b) => (b.worth_reading ? 1 : 0) - (a.worth_reading ? 1 : 0)
      || (isFound(a) ? 1 : 0) - (isFound(b) ? 1 : 0)
      || rank.indexOf(groupOf(a.status)) - rank.indexOf(groupOf(b.status))
      || String(b.created_at || '').localeCompare(String(a.created_at || ''))
      || b.id - a.id);
}

/** Counts for the summary and the filters: by origin, by status group, and worth reading. */
export function factLinkCounts(links) {
  const facts = (links || []).filter((l) => l.target_type === 'fact');
  const out = { all: facts.length, members: 0, found: 0, worth: 0, groups: Object.fromEntries(Object.keys(FACT_GROUPS).map((k) => [k, 0])) };
  for (const l of facts) {
    out[isFound(l) ? 'found' : 'members']++;
    if (l.worth_reading) out.worth++;
    out.groups[groupOf(l.status)]++;
  }
  return out;
}
