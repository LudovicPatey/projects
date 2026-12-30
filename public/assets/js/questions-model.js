// Open questions: tree logic. No dependency but run-progress.js (itself dependency-free), so that it can be unit tested.
import { runProgress } from './run-progress.js';
import { parseDate } from './util.js';

// Each status with its icon and what it means, for lists that show the icon alone and explain it on hover. "quiet": the common
// state, which lists leave out (almost every question is open).
export const QUESTION_STATUS = {
  open: { label: 'Open', cls: 'open', icon: 'help', hint: 'Open: nobody settled it yet.', quiet: true },
  active: { label: 'In progress', cls: 'active', icon: 'clock', hint: 'In progress: someone is working on it.' },
  partial: { label: 'Partial result', cls: 'partial', icon: 'check', hint: 'Partial result: part of it is settled.' },
  solved: { label: 'Solved', cls: 'good', icon: 'check-circle', hint: 'Solved: a ratified positive answer.' },
  refuted: { label: 'Refuted', cls: 'bad', icon: 'x', hint: 'Refuted: a ratified negative answer.' },
  abandoned: { label: 'Abandoned', cls: 'off', icon: 'archive', hint: 'Abandoned: no longer pursued.' },
};

export const STRATEGY_STATUS = {
  idea: { label: 'Idea', cls: 'open', icon: 'lightbulb', hint: 'An idea: not tried yet.' },
  active: { label: 'Being tried', cls: 'active', icon: 'route', hint: 'Being tried.' },
  blocked: { label: 'Blocked', cls: 'partial', icon: 'lock', hint: 'Blocked: stuck at a step.' },
  succeeded: { label: 'Succeeded', cls: 'good', icon: 'check-circle', hint: 'Succeeded.' },
  failed: { label: 'Failed', cls: 'bad', icon: 'x', hint: 'Failed: it cannot work as stated.' },
  abandoned: { label: 'Abandoned', cls: 'off', icon: 'archive', hint: 'Abandoned.' },
};

export const PRIORITY = { high: 'High', normal: 'Normal', low: 'Low' };

export const ANSWER_KIND = {
  positive: { label: 'Positive answer', short: 'Yes', status: 'solved' },
  negative: { label: 'Negative answer', short: 'No', status: 'refuted' },
};

export const ANSWER_STATE = {
  proposed: { label: 'Awaiting ratification', cls: 'partial' },
  ratified: { label: 'Ratified', cls: 'good' },
  rejected: { label: 'Rejected', cls: 'bad' },
  revoked: { label: 'Revoked', cls: 'bad' },
  withdrawn: { label: 'Withdrawn', cls: 'off' },
};

export const FACT_SUPPORT = {
  validated: { ok: true, text: 'A human endorsed the current revision of this fact.' },
  unvalidated: { ok: false, text: 'A human must endorse this fact before the answer can be ratified.' },
  disputed: { ok: false, text: 'This fact is denied or disputed. Settle its reviews first.' },
  chain_broken: { ok: false, text: 'This fact relies on a denied, disputed or retracted fact.' },
  proof_disputed: { ok: false, text: 'The result is accepted but no proof of it is. Fix the proof, or propose and check another one.' },
  chain_unproved: { ok: false, text: 'This fact relies on a result whose proof is disputed.' },
  conjecture: { ok: false, text: 'This fact is a conjecture: it answers nothing until it is proved.' },
  chain_conjectural: { ok: false, text: 'This fact relies on a conjecture: its proof proves nothing until the conjecture is proved.' },
  incomplete: { ok: false, text: 'A proof in this fact or below it uses a result of another work directly. Link that result to the fact that states it first.' },
  retracted: { ok: false, text: 'This fact is retracted.' },
  missing: { ok: false, text: 'This fact no longer exists.' },
};

/** The text typed after an @, or null. It can contain spaces, because question titles do. */
export function mentionQuery(before) {
  const m = before.match(/(?:^|\s)@([^\n@]{0,60})$/u);
  return m ? m[1] : null;
}

/** After a space, only titles can still match, and typing goes on normally if none does. */
export function mentionMatches(query, items) {
  if (!query.includes(' ')) return items;
  const titles = items.filter((x) => !['user', 'message', 'comment'].includes(x.type));
  return titles.length ? titles : null;
}

/** What a person can do with a proposed answer. The server enforces the same rules. */
export function answerActions(a, { me, answers = [] } = {}) {
  const proposed = a.state === 'proposed';
  const taken = answers.some((x) => x.state === 'ratified');
  const ok = !!FACT_SUPPORT[a.support]?.ok;
  return {
    ratify: proposed && ok && !taken,
    reject: proposed,
    withdraw: proposed && a.proposed_by === me,
    revoke: a.state === 'ratified',
    review: (proposed || a.state === 'ratified') && !!a.fact && a.fact.status !== 'retracted',
    atRisk: a.state === 'ratified' && !ok,
  };
}

const CLOSED = new Set(['solved', 'refuted', 'abandoned']);
const RANK = { high: 0, normal: 1, low: 2 };

export const isClosed = (status) => CLOSED.has(status);

/** Nested nodes, by priority then age. A question whose parent is missing becomes a root. */
export function buildTree(questions) {
  const nodes = new Map(questions.map((q) => [q.id, { ...q, children: [] }]));
  const roots = [];
  for (const n of nodes.values()) {
    const parent = n.parent_id ? nodes.get(n.parent_id) : null;
    if (parent) parent.children.push(n); else roots.push(n);
  }
  const order = (list) => {
    list.sort((a, b) => (RANK[a.priority] ?? 1) - (RANK[b.priority] ?? 1) || a.id - b.id);
    list.forEach((n) => order(n.children));
    return list;
  };
  return order(roots);
}

/** How many sub-questions, at any depth, are settled. */
export function progress(node) {
  let done = 0;
  let total = 0;
  const walk = (n) => n.children.forEach((c) => { total += 1; if (isClosed(c.status)) done += 1; walk(c); });
  walk(node);
  return { done, total };
}

function matches(n, terms, status) {
  if (status === 'unsettled' && isClosed(n.status)) return false;
  if (status !== 'all' && status !== 'unsettled' && n.status !== status) return false;
  if (!terms.length) return true;
  const text = [n.title, n.statement_text, n.ai_model, n.author, ...(n.strategies || []).map((s) => s.title)].join(' ').toLowerCase();
  return terms.every((t) => text.includes(t));
}

/** Rows to display. A filter keeps the ancestors of a match, so that its context stays visible. */
export function visibleRows(tree, { search = '', status = 'all', collapsed = [] } = {}) {
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  const filtering = terms.length > 0 || status !== 'all';
  const hidden = new Set(collapsed);
  const rows = [];
  const keep = (n) => matches(n, terms, status) || n.children.some(keep);
  const walk = (list, depth) => {
    for (const n of list) {
      if (filtering && !keep(n)) continue;
      const open = filtering || !hidden.has(n.id);
      rows.push({ node: n, depth, hasChildren: n.children.length > 0, open, dimmed: filtering && !matches(n, terms, status) });
      if (open) walk(n.children, depth + 1);
    }
  };
  walk(tree, 0);
  return rows;
}

/** Questions that can become the parent of `id`: never itself or one of its descendants. */
export function validParents(questions, id) {
  if (!id) return questions;
  const banned = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const q of questions) {
      if (q.parent_id && banned.has(q.parent_id) && !banned.has(q.id)) { banned.add(q.id); grew = true; }
    }
  }
  return questions.filter((q) => !banned.has(q.id));
}

/** Unread count of a question, including its strategies. */
export function unreadOf(q, unread = {}) {
  const own = unread.oquestion?.[q.id] || 0;
  return (q.strategies || []).reduce((sum, s) => sum + (unread.strategy?.[s.id] || 0), own);
}

/** A strategy still being worked on comes first, then the most recently changed. */
export function sortStrategies(list) {
  const rank = { active: 0, blocked: 1, idea: 2, succeeded: 3, failed: 4, abandoned: 5 };
  return [...list].sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || String(b.updated_at).localeCompare(String(a.updated_at)) || a.id - b.id);
}

/** Who wrote a strategy: an AI (its first version records a model: a proof search posts its own) or a member. */
export const STRATEGY_ORIGINS = { all: 'All', members: 'Members', ai: 'AI' };

export function isAiStrategy(s) {
  const first = (s.revisions || [])[(s.revisions || []).length - 1];
  return !!first?.ai_model;
}

/** The counts the strategy list shows: by origin, and by status within the origin chosen. */
export function strategyCounts(list, origin = 'all') {
  const out = { all: list.length, members: 0, ai: 0, status: {} };
  for (const s of list) {
    out[isAiStrategy(s) ? 'ai' : 'members']++;
    if (origin === 'all' || (origin === 'ai') === isAiStrategy(s)) out.status[s.status] = (out.status[s.status] || 0) + 1;
  }
  return out;
}

/**
 * The strategies a question's list shows, in their usual order: those of the members or of the AI, of a status, matching words of
 * their title or description. The strategy open on the page (`keep`) always stays, so that a filter never hides what is being read.
 */
export function strategyRows(list, { origin = 'all', status = '', query = '', keep = null } = {}) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  return sortStrategies(list).filter((s) => s.id === keep || ((origin === 'all' || (origin === 'ai') === isAiStrategy(s)) && (!status || s.status === status)
    && words.every((w) => `${s.title || ''} ${s.body_text || ''}`.toLowerCase().includes(w))));
}

const AI_WORK_NAME = { prover: 'Native prover', derive: 'Proof search', ask: 'Question to an AI', review: 'Proof review', lean: 'Lean formalization', latex: 'LaTeX export' };

/**
 * The AI work on a question (QuestionController::aiWork), as its page shows it above the strategies: what runs and on which client,
 * or what waits and for whom, and what the page will show once it has worked. A proof search shares its state as a strategy only
 * after its first lead round, so meanwhile the question would look untouched.
 */
export function aiWorkRows(work, strategies = [], projectWide = false) {
  // A proof search started from the client app runs the native prover: its request says where it stands, and its campaign is not listed
  // a second time while it runs.
  const fromApp = (work || []).some((w) => w.kind === 'derive' && w.status === 'running' && /\(prover\)/i.test(w.client || ''));
  // A search has one entry for each computer that works on it without a request of its own: only the first was shown, and none while
  // another member's client ran beside it (30 December 2026), so nobody could see or stop them.
  const each = (work || []).flatMap((w) => (w.kind === 'prover' && w.runs?.length
    ? w.runs.map((r) => ({ ...w, status: 'running', run: r, client: r.client, ai_model: r.ai_model, owner: r.member, rounds: r.rounds, started_at: r.started_at })) : [w]));
  return each.filter((w) => !(fromApp && w.kind === 'prover' && !w.run)).map((w) => {
    const name = AI_WORK_NAME[w.kind] || 'AI task';
    if (w.kind === 'prover') {
      // A search on several chosen questions writes its strategy on the first one only.
      const strategy = w.strategy_on ? `It works on ${w.question_ids?.length || 2} chosen questions; its strategy, Proof search with the native prover, is on question ${w.strategy_on}, the first of them.`
        : w.has_strategy ? 'It revises its strategy, Proof search with the native prover, below after each lead round.'
        : 'Its strategy, Proof search with the native prover, appears below after its first lead round.';
      if (w.status === 'running') {
        return { id: w.run ? `r${w.run.round_id}` : `c${w.campaign_id}`, href: null, running: true, head: w.run?.stop ? `${name} asked to stop` : `${name} running`, on: null,
          stop: w.run?.can_stop && !w.run.stop ? { url: `api/prover/campaigns/${w.campaign_id}/stop`, body: { round_id: w.run.round_id }, member: w.owner, client: w.client || 'An AI client',
            when: 'It stops within a minute with client 1.27.10 or later, and after its rounds in progress (up to an hour) with an earlier one.' } : null,
          who: [w.client || 'An AI client', w.ai_model, w.owner && `for ${w.owner}`, w.rounds > 1 && `${w.rounds} rounds at once`].filter(Boolean).join(' · '), at: w.started_at,
          text: w.run?.stop || `${strategy} The facts its verifier accepts are added as they come.` };
      }
      return { id: `c${w.campaign_id}`, href: null, running: false, head: w.status === 'paused' ? `${name} paused` : `${name} waiting`, on: null,
        who: w.requested_by ? `Started by ${w.requested_by}` : 'Started by a member', at: w.created_at,
        text: w.status === 'paused' ? 'No client works on it until a member resumes it.' : `No client works on it now: it goes on when a member's client that proves takes a round. ${strategy}` };
    }
    const on = w.strategy_id ? (strategies.find((s) => s.id === w.strategy_id)?.title ?? null) : null;
    // A run that ended stays listed a while with why it stopped and its last steps (QuestionController::RUN_SHOWN_HOURS).
    if (['done', 'failed', 'cancelled'].includes(w.status)) {
      // One that ended on an error after it proved something is a finished request: its last state says how it ended.
      const failed = w.status === 'failed' || (w.status === 'done' && w.progress?.state === 'failed');
      return { id: w.id, href: w.id, running: false, ended: true, head: `${name} ${failed ? 'stopped on an error' : w.status === 'cancelled' ? 'cancelled' : 'ended'}`, on,
        who: [w.client || 'An AI client', w.ai_model, w.owner && `for ${w.owner}`].filter(Boolean).join(' · '), at: w.finished_at, when: 'ended',
        // Its last state already gives the reason it stopped: said once.
        text: w.status === 'cancelled' ? (w.error || '') : w.progress?.reason ? '' : w.status === 'failed' ? (w.error || 'It stopped on an error.') : (w.summary || ''), progress: w.progress, status: failed ? 'failed' : w.status };
    }
    if (w.status === 'running') {
      const prover = w.kind === 'derive' && /\(prover\)/i.test(w.client || '');
      const text = w.kind !== 'derive' ? 'Its result appears on the AI page when it is done.'
        : projectWide ? (prover ? 'The lead’s plan appears under Project-wide strategies after its first successful lead round.' : '')
        : prover ? 'Its strategy, Proof search with the native prover, is revised below after each lead round. The facts its verifier accepts are added as they come, and linked to this question when it stops.'
          : 'The facts it proves are linked to this question when it stops.';
      const state = runProgress(w.progress);
      const head = !state || state.state === 'running' ? `${name} running` : state.label === 'Not heard from' ? `${name} not heard from` : state.state === 'waiting' ? `${name} on hold` : `${name} ${state.label.toLowerCase()}`;
      return { id: w.id, href: w.id, running: true, head, on, who: [w.client || 'An AI client', w.ai_model, w.owner && `for ${w.owner}`].filter(Boolean).join(' · '), at: w.started_at, when: 'started', text, progress: w.progress, status: w.status,
        stop: w.can_stop ? { url: `api/ai/tasks/${w.id}/cancel`, body: {}, member: w.owner, client: w.client || 'An AI client', when: 'It stops within a minute.' } : null };
    }
    return { id: w.id, href: w.id, running: false, head: `${name} waiting`, on, who: w.requested_by ? `Asked by ${w.requested_by}` : 'Asked by the platform', at: w.created_at, when: 'asked',
      text: w.kind === 'derive' ? 'It starts when a member starts a proof search from their AI client.' : 'It starts when an AI client takes it.' };
  });
}

// The runs of a question, as a list like its linked facts (asked on 8 December 2026: a question had ten runs, most of them ended, one
// card each above its two strategies). Under way first, then the ended ones newest first; the words searched are those the row shows,
// with why it stopped and its agents' latest steps.
export const RUN_PHASES = { all: 'All', now: 'Under way', ended: 'Ended' };
const runPhase = (w) => (w.ended ? 'ended' : 'now');
const runWords = (w) => [w.head, w.on, w.who, w.text, w.progress?.reason, ...(w.progress?.steps || []).map((x) => x.text)].filter(Boolean).join(' ').toLowerCase();
const runTime = (w) => parseDate(w.at)?.getTime() || 0;

/** How many rows of `aiWorkRows` are under way and how many ended. */
export function runCounts(rows) {
  const n = { all: rows.length, now: 0, ended: 0 };
  for (const w of rows) n[runPhase(w)]++;
  return n;
}

/** The rows of `aiWorkRows` in the chosen phase whose words contain every word of `query`: under way first, then ended, newest first. */
export function runRows(rows, { phase = 'all', query = '' } = {}) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  return rows.map((w, i) => [w, i]).filter(([w]) => (phase === 'all' || runPhase(w) === phase) && words.every((x) => runWords(w).includes(x)))
    .sort(([a, i], [b, j]) => (runPhase(a) === runPhase(b) ? (runPhase(a) === 'ended' ? runTime(b) - runTime(a) : i - j) : runPhase(a) === 'now' ? -1 : 1))
    .map(([w]) => w);
}

/** The routes of a proof search: those it works on or may try, and the closed ones, each with why (RouteBoard.php decides it). */
export function splitRoutes(routes) {
  const closed = (r) => r.status === 'parked' || r.status === 'dead';
  const name = (id) => (routes || []).find((r) => r.id === id)?.name;
  return {
    open: (routes || []).filter((r) => !closed(r)),
    closed: (routes || []).filter(closed).map((r) => ({ ...r, facts: r.closed_by || [], takenOver: r.merged_into ? name(r.merged_into) || `route ${r.merged_into}` : null,
      retry: !(r.status === 'dead' && (r.closed_by?.length || r.merged_into)) })),
  };
}

/** Who tried a route: "led by A, worked on by B, C", or '' when it was not recorded. */
export const routeModels = (r) => [r.leads?.length && `Led by ${r.leads.join(', ')}`, r.workers?.length && `worked on by ${r.workers.join(', ')}`].filter(Boolean).join('; ');

/** What a route is called, its tone, and what that means for the search. Colors are those of its share in the bar. */
export const ROUTE_STATE = {
  primary: { label: 'Main route', tone: 'good', color: '#0d9488', hint: 'The search puts most of its work here.' },
  secondary: { label: 'Second route', tone: 'info', color: '#4f46e5', hint: 'Worked on beside the main route.' },
  untried: { label: 'Not tried yet', tone: 'neutral', color: '#98a2b3', hint: 'An idea that waits for a first attempt.' },
  parked: { label: 'Set aside', tone: 'warn', color: '#d97706', hint: 'No checked fact rules it out: the search reviews it when another AI model takes over.' },
  dead: { label: 'Dead', tone: 'bad', color: '#b42318', hint: 'A checked fact rules it out, or another route took it over.' },
};
export const ROUTE_PROGRESS = { substantial: 'Good progress', modest: 'Some progress', none: 'No progress' };

/** A closed route is dead only when something rules it out. */
export const closedState = (r) => (r.retry ? 'parked' : 'dead');

/**
 * The plan of a proof search as one structure: open routes, the main one first, each with the lanes that work on it; the closed ones;
 * and the lanes of no open route. A lane that serves several routes has its task under the first only.
 */
export function planModel(plan) {
  const g = plan?.guidance || {};
  const lanes = (g.lanes || []).map((l, i) => ({ ...l, i, running: (plan.running || []).filter((r) => r.lane === i) }));
  const { open, closed } = splitRoutes(g.routes);
  const order = ['primary', 'secondary', 'untried'];
  const rank = (r) => (order.indexOf(r.status) + 4) % 4;
  const told = new Set();
  const routes = [...open].sort((a, b) => rank(a) - rank(b)).map((r) => ({ ...r, lanes: [...new Set(r.lanes || [])].filter((i) => lanes[i]).map((i) => {
    const first = !told.has(i); told.add(i);
    return { ...lanes[i], first };
  }) }));
  const counts = {};
  for (const s of [...routes.map((r) => r.status), ...closed.map(closedState)]) counts[s] = (counts[s] || 0) + 1;
  return { routes, closed, counts, otherLanes: lanes.filter((l) => !told.has(l.i)).map((l) => ({ ...l, first: true })), working: lanes.reduce((n, l) => n + l.running.length, 0) };
}

/**
 * A text of the plan in parts: { text }, { bold } or { fact, title }. The AI names facts by their number, which says nothing to a
 * reader: a number that is a fact of the project becomes its link. Never inside a formula, and a number that may be a year only
 * after the word "fact".
 */
export function planParts(text, facts = {}) {
  const out = [];
  const push = (k, v) => { if (k === 'text' && out.at(-1)?.text !== undefined) out.at(-1).text += v; else out.push({ [k]: v }); };
  const FORMULA = /(\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\\])+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|\*\*[^*\n]+\*\*)/;
  String(text || '').split(FORMULA).forEach((part, k) => {
    if (!part) return;
    if (k % 2) { if (part.startsWith('**')) push('bold', part.slice(2, -2)); else push('text', part); return; }
    let at = 0;
    for (const m of part.matchAll(/(?<![\w.#/-])\d+(?![\w%/-]|\.\d)/g)) {
      const n = +m[0];
      const named = /\bfacts?\s+(?:\d+(?:\(\w+\))?(?:,\s*|\s+and\s+|,\s+and\s+))*$/i.test(part.slice(0, m.index));
      if (!Object.hasOwn(facts, n) || (!named && (n < 100 || (n >= 1900 && n <= 2099)))) continue;
      if (m.index > at) push('text', part.slice(at, m.index));
      out.push({ fact: n, title: facts[n] });
      at = m.index + m[0].length;
    }
    if (at < part.length) push('text', part.slice(at));
  });
  return out;
}
