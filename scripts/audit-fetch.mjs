// Downloads one project's facts through the audit API, for an audit on this computer (docs/AGENT_API.md, "Audit API").
//
//   OQ_AUDIT_URL=https://projects.example.org OQ_AUDIT_KEY=oqa_… npm run audit:fetch
//
// The key comes from the environment, never from a file of the repository, and is never printed.
// Everything is written to audit/ (git-ignored): project.json, graph.json, notation.json, facts.json, tasks.json, questions.json,
// decisions.json, sources.json, prover.json, journal.json, traces.json (what clients in debug recording sent), and to read: facts/*.md and failures.md (the AI queue's failures grouped by
// error, the server errors, and what the clients reported).
import fs from 'node:fs';
import path from 'node:path';

process.chdir(path.resolve(import.meta.dirname, '..'));
const fail = (m) => { console.error(m); process.exit(1); };
const site = String(process.env.OQ_AUDIT_URL || '').replace(/\/+$/, '');
const key = String(process.env.OQ_AUDIT_KEY || '');
if (!site || !key) fail('Set OQ_AUDIT_URL and OQ_AUDIT_KEY: an owner creates the key in Admin, Audit access.');
if (!/^oqa_[0-9a-f]{48}$/.test(key)) fail('OQ_AUDIT_KEY does not look like an audit key (oqa_…).');
let url;
try { url = new URL(site); } catch { fail('OQ_AUDIT_URL is not an address.'); }
const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
if (url.protocol !== 'https:' && !local) fail('The key is only sent over https.');

const get = async (route) => {
  const r = await fetch(`${site}${route}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) fail(`${route}: ${body.error || `HTTP ${r.status}`}`);
  return body;
};

const project = await get('/api/audit/project');
const graph = await get('/api/audit/graph');
const notation = await get('/api/audit/notation');
const tasks = await get('/api/audit/tasks');
const questions = await get('/api/audit/questions');
const decisions = await get('/api/audit/decisions');
const sources = await get('/api/audit/sources');
const prover = await get('/api/audit/prover');
const journal = [];
for (let after = 0; after !== null;) {
  const page = await get(`/api/audit/journal?after=${after}`);
  journal.push(...page.entries);
  after = page.next;
}
// What clients with debug recording on sent: each process with its input and output, each call, their log; also by task in traces/.
const traces = [];
for (let after = 0; after !== null;) {
  const page = await get(`/api/audit/traces?after=${after}`).catch(() => ({ entries: [], next: null })); // a server older than this script has none
  traces.push(...page.entries);
  after = page.next;
}
const facts = [];
for (let offset = 0; offset !== null;) {
  const page = await get(`/api/audit/facts?offset=${offset}`);
  facts.push(...page.facts);
  process.stdout.write(`\r${facts.length} / ${page.total} facts`);
  offset = page.next;
}
process.stdout.write('\n');

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dir = path.join('audit', `${url.hostname}-project-${project.project.id}-${stamp}`);
fs.mkdirSync(path.join(dir, 'facts'), { recursive: true });
const write = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data, null, 1));
write('project.json', project); write('graph.json', graph); write('notation.json', notation); write('facts.json', facts);
write('tasks.json', tasks); write('questions.json', questions); write('decisions.json', decisions); write('sources.json', sources); write('prover.json', prover); write('journal.json', journal);
write('traces.json', traces);
if (traces.length) {
  fs.mkdirSync(path.join(dir, 'traces'), { recursive: true });
  const byTask = Map.groupBy(traces, (t) => t.task_id ?? 'between-tasks');
  for (const [task, list] of byTask) fs.writeFileSync(path.join(dir, 'traces', `${task === 'between-tasks' ? task : 'task-' + task}.json`), JSON.stringify(list, null, 2));
}
// The failures, grouped: one error that failed thirty tasks is one finding, with its likely cause to confirm.
const failures = ['# Failures of the AI queue', '', `${tasks.tasks.length} tasks read, ${tasks.hidden_private} from private conversations not shown. `
  + `${tasks.waiting_over_a_day} pending for more than a day. Latest client: ${tasks.latest_client_version || 'unknown'}.`, '',
  '| Cause | What to do |', '|---|---|', ...Object.entries(tasks.causes).map(([k, v]) => `| ${k} | ${v} |`), ''];
for (const g of tasks.failures) {
  failures.push(`## ${g.count} × ${g.cause}: ${g.signature}`, '', `Failed for good: ${g.failed_for_good}. Kinds: ${Object.entries(g.kinds).map(([k, n]) => `${k} (${n})`).join(', ')}. `
    + `Client versions: ${g.client_versions.join(', ') || 'unknown'}. From ${g.first} to ${g.last}. Tasks: ${g.task_ids.join(', ')}.`, '', '```', g.example, '```', '');
}
// What the journal adds: what the AI said the platform failed to give it, server errors, which no task shows, and what the clients
// said about themselves.
const problems = journal.filter((e) => e.action === 'ai.problem');
failures.push('## Likely bugs the AI reported', '', problems.length ? 'Each says what a task should have given and did not: confirm it in the code, then fix it with a regression test.' : 'None reported.', '',
  ...problems.map((e) => `- ${e.at}, task ${e.data.task} (${e.data.variant}, ${e.data.ai_model || '?'}): ${String(e.data.text).replace(/\s+/g, ' ')}`), '');
const errors = journal.filter((e) => e.action === 'error');
failures.push('## Server errors', '', errors.length ? '' : 'None recorded.');
const byError = new Map();
for (const e of errors) { const k = `${e.data.error} @ ${e.data.at}`; byError.set(k, [...(byError.get(k) || []), e]); }
for (const [k, list] of [...byError].sort((a, b) => b[1].length - a[1].length)) failures.push(`- ${list.length} × ${k} (${list[0].data.method} ${list[0].data.path}; last ${list.at(-1).at})`);
const states = journal.filter((e) => e.action.startsWith('client.'));
failures.push('', '## What the clients reported', '', states.length ? '' : 'Nothing yet: clients before 1.23.1 do not report their holds.',
  ...states.slice(-60).map((e) => `- ${e.at} ${e.data.client} (${e.data.version || '?'}): ${e.action.slice(7)}${e.data.reason ? `: ${e.data.reason}` : ''}${e.data.until ? `, until ${e.data.until} UTC` : ''}`), '');
failures.push('## Clients', '', ...tasks.clients.map((c) => `- ${c.name}: version ${c.version || '?'}${c.online ? ', online' : ''}, last seen ${c.last_seen_at || 'never'}`));
fs.writeFileSync(path.join(dir, 'failures.md'), failures.join('\n'));
const safe = (s) => String(s).replace(/[^\w.-]+/g, '_').slice(0, 80);
for (const f of facts) {
  const lines = [`# ${f.label}: ${f.title}`, '', `kind: ${f.display_kind || f.kind} · status: ${f.status} · chain: ${f.chain} · method: ${f.method} · model: ${f.ai_model || ''}`, '',
    '## Statement', '', f.statement_text || '', ''];
  if (f.proof_text) lines.push('## Proof', '', f.proof_text, '');
  const own = Object.entries(f.glossary || {});
  if (own.length) lines.push('## Notation in this fact', '', ...own.map(([k, v]) => `- ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`), '');
  if (f.deps?.length) lines.push('## Depends on', '', ...f.deps.map((d) => `- ${d.label}: ${d.title}`), '');
  if (f.sources?.length) lines.push('## Sources', '', ...f.sources.map((s) => `- ${s.label || s.type}${s.page ? `, p. ${s.page}` : ''} (${s.covers})${s.quote ? `: "${s.quote}"` : ''}`), '');
  const reviews = (f.reviews || []).filter((v) => v.revision_no === f.current_revision);
  if (reviews.length) lines.push('## Reviews', '', ...reviews.map((v) => `- ${v.verdict}${v.statement_verdict && v.verdict !== 'correct' ? ` (result: ${v.statement_verdict})` : ''} by ${v.reviewer_name}${v.ai_model ? ` (${v.ai_model})` : ''}${v.body_text ? `: ${v.body_text}` : ''}`), '');
  fs.writeFileSync(path.join(dir, 'facts', `${String(f.id).padStart(6, '0')}-${safe(f.label)}.md`), lines.join('\n'));
}
console.log(`Saved to ${dir}: ${facts.length} facts, ${graph.edges.length} dependencies, ${notation.entries.length} notation entries, `
  + `${tasks.tasks.length} AI tasks (${tasks.failures.length} kinds of failure), ${questions.questions.length} questions, ${decisions.consolidation.length} consolidation proposals, `
  + `${sources.documents.length} files, ${sources.bibliography.length} references, ${prover.campaigns.length} prover campaigns, ${journal.length} journal entries, ${traces.length} debug records.`);
