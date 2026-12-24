// The AI work page shows which clients are online, what they do, and the time they spent on the project.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { aiTimeSummary, clientBanner, clientStatus, computeTime, holdUntil, splitClients, timeByKind } from '../public/assets/js/ai-model.js';

const ANN = '0000-0002-1825-0097'; const BOB = '0000-0001-5109-3700'; const EVE = '0000-0002-1694-233X';
const LATEST = fs.readFileSync('client/oq.py', 'utf8').match(/^VERSION = "([^"]+)"/m)[1];
let app; let ann; let bob; let eve; let annKey; let bobKey; let pid; let other;

const asClient = async (key, path, body, version = LATEST) => {
  const r = await fetch(app.base + path, { method: 'POST', headers: { Authorization: `Bearer ${key.token}`, 'Content-Type': 'application/json', 'User-Agent': `open-questions-client/${version}` }, body: JSON.stringify(body) });
  return r.json();
};
const claim = (key, name, project = pid, version) => asClient(key, '/api/ai/tasks/claim', { client_name: name, ai_model: 'claude-opus-5-5', kinds: ['ask', 'bib'], project_id: project }, version).then((r) => r.task);
const complete = (key, t, seconds) => asClient(key, `/api/ai/tasks/${t.id}/complete`, { lease: t.lease, ai_model: 'claude-opus-5-5', generation_seconds: seconds, reply_text: 'ok', summary: 'ok' });
const fail = (key, t, seconds) => asClient(key, `/api/ai/tasks/${t.id}/fail`, { lease: t.lease, error: 'x', final: true, ...(seconds ? { generation_seconds: seconds } : {}) });
const queue = (project = pid) => app.call(ann, 'POST', `/api/projects/${project}/ai/tasks`, { kind: 'bib', prompt_text: `p${Math.random()}` });
const computers = async (who = ann) => (await app.call(who, 'GET', `/api/projects/${pid}/ai`)).data.computers;

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN); bob = await app.signIn(BOB); eve = await app.signIn(EVE);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Clients', question_html: '<p>Q</p>' })).data.id;
  other = (await app.call(ann, 'POST', '/api/projects', { title: 'Other', question_html: '<p>Q</p>' })).data.id;
  for (const o of [BOB, EVE]) await app.call(ann, 'POST', `/api/projects/${pid}/members`, { orcid: o });
  await app.call(ann, 'POST', `/api/projects/${other}/members`, { orcid: BOB });
  annKey = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'a' })).data.token };
  bobKey = { token: (await app.call(bob, 'POST', '/api/me/keys', { name: 'b' })).data.token };
});
after(() => app?.stop());

test('the interface helpers describe time and state', () => {
  assert.equal(computeTime(0), '—'); assert.equal(computeTime(400), '1 s'); assert.equal(computeTime(125000), '2 min'); assert.equal(computeTime(3 * 3600000 + 5 * 60000), '3 h 05 min');
  const now = Date.parse('2026-01-01T10:05:00Z');
  const s = clientStatus({ online: true, working: { kind: 'extract', subject: 'Paper', started_at: '2026-01-01 10:00:00' } }, now);
  assert.equal(s.text, 'Working on Extraction: Paper'); assert.equal(s.since, '5 min');
  assert.equal(clientStatus({ online: true, working: { kind: 'ask', private: true } }).text, 'Working on a task in a private conversation');
  assert.equal(clientStatus({ online: true }).label, 'Online'); assert.equal(clientStatus({ online: false, last_seen_at: 'x' }).label, 'Offline');
  assert.deepEqual(timeByKind({ ask: { n: 1, ms: 1000 }, extract: { n: 2, ms: 3000 } }).map((k) => [k.kind, k.share]), [['extract', 75], ['ask', 25]]);
});

test('clients show their state, version and time spent in this project only', async () => {
  await queue(); await queue(); await queue(); await queue(other);
  const t1 = await claim(annKey, 'Ann laptop', pid, '1.8.0');
  await complete(annKey, t1, 90);
  const t2 = await claim(bobKey, 'Bob server');
  await complete(bobKey, t2, 30);
  const t3 = await claim(bobKey, 'Bob server');
  await fail(bobKey, t3);
  const elsewhere = await claim(bobKey, 'Bob server', other);
  await complete(bobKey, elsewhere, 999);
  const running = await claim(bobKey, 'Bob server');
  assert.equal(running, null); // nothing else waits
  await queue();
  const busy = await claim(bobKey, 'Bob server');
  const c = await computers();
  const ann1 = c.clients.find((x) => x.name === 'Ann laptop'); const bob1 = c.clients.find((x) => x.name === 'Bob server');
  assert.equal(ann1.version, '1.8.0'); assert.equal(ann1.outdated, true); assert.equal(ann1.online, true); assert.equal(ann1.working, null);
  assert.equal(ann1.stats.d7.ms, 90000); assert.equal(ann1.stats.all.done, 1);
  assert.equal(bob1.outdated, false); assert.deepEqual(bob1.stats.all, { done: 1, failed: 1, ms: 30000, proving_ms: 0 });
  assert.equal(bob1.working.id, busy.id); assert.equal(bob1.working.kind, 'bib'); assert.ok(bob1.working.started_at);
  assert.equal(c.totals.d30.ms, 120000); assert.equal(c.totals.all.by_kind.bib.n, 2);
  assert.equal(c.clients[0].name, 'Bob server'); // working first
  const team = (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data.people;
  assert.equal(team[bob.id].ai_online, true); assert.equal(team[eve.id].ai_online, false);
  await complete(bobKey, busy, 1);
});

test('a task in a private conversation stays unnamed for others', async () => {
  const cid = (await app.call(ann, 'POST', `/api/projects/${pid}/conversations`, { subject: 'Secret subject', body_text: '@AI hello', participant_ids: [bob.id] })).data.id;
  const t = await claim(bobKey, 'Bob server');
  assert.equal(t.conversation_id, cid);
  const seenByEve = (await computers(eve)).clients.find((x) => x.name === 'Bob server').working;
  assert.deepEqual([seenByEve.private, seenByEve.id, seenByEve.subject], [true, null, null]);
  assert.equal((await computers(bob)).clients.find((x) => x.name === 'Bob server').working.private, false);
  await complete(bobKey, t, 2);
});

test('the proof searches of a terminal each have one line, beside the tasks of the same computer', async () => {
  // The second search of a terminal was hidden behind the first, and any of them behind a task (24 December 2026).
  const q = []; for (const title of ['First?', 'Second?']) q.push((await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title })).data.id);
  const open = [];
  for (const question_id of q) {
    const c = (await asClient(bobKey, `/api/projects/${pid}/prover/campaigns`, { question_id }));
    const r = await asClient(bobKey, `/api/prover/campaigns/${c.id}/rounds`, { client_name: 'Bob server', engine: 'claude', ai_model: 'claude-opus-5-6', kinds: ['lead', 'worker'] });
    assert.ok(r.round, JSON.stringify(r)); open.push(r.round);
  }
  await queue(); const t = await claim(bobKey, 'Bob server');
  const c = (await computers()).clients.find((x) => x.name === 'Bob server');
  assert.deepEqual(c.tasks.map((x) => x.subject).filter((x) => /\?$/.test(x || '')).sort(), ['First?', 'Second?']);
  assert.equal(c.tasks.length, 3); assert.equal(c.working.id, t.id);
  await complete(bobKey, t, 2);
  for (const x of open) await asClient(bobKey, `/api/prover/rounds/${x.id}/finish`, { lease: x.lease, status: 'failed', summary: 'x' });
  assert.deepEqual((await computers()).clients.find((x) => x.name === 'Bob server').tasks ?? [], []);
});

test('time is split between standard tasks and proving new facts, per project', async () => {
  assert.equal(aiTimeSummary({ standard: { ms: 0 }, proving: { ms: 0, facts: 0 } }), 'No AI computing yet');
  assert.equal(aiTimeSummary({ standard: { ms: 120000 }, proving: { ms: 3600000, facts: 1 } }), '2 min standard · 1 h 00 min proving, 1 new fact');
  const before_ = (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data.ai_time;
  const derive = async () => (await app.call(annKey, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'derive', prompt_text: `d${Math.random()}` })).data;
  await derive();
  const run = (await asClient(bobKey, '/api/ai/tasks/claim', { client_name: 'Bob server', ai_model: 'claude-opus-5-5', kinds: ['derive'], project_id: pid, features: [] })).task;
  const fact = (await asClient(bobKey, `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: [{ ref: 'n', title: 'New', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: 'A new statement.', proof_text: 'A proof.' }] })).created[0].id;
  await asClient(bobKey, `/api/ai/tasks/${run.id}/complete`, { lease: run.lease, ai_model: 'claude-opus-5-5', generation_seconds: 600, fact_ids: [fact], summary: 'ok' });
  await derive();
  const stuck = (await asClient(bobKey, '/api/ai/tasks/claim', { client_name: 'Bob server', ai_model: 'claude-opus-5-5', kinds: ['derive'], project_id: pid, features: [] })).task;
  await fail(bobKey, stuck, 300);
  const after_ = (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data.ai_time;
  assert.equal(after_.proving.ms - before_.proving.ms, 900000);
  assert.equal(after_.proving.facts - before_.proving.facts, 1);
  assert.equal(after_.standard.ms, before_.standard.ms);
  const card = (await app.call(ann, 'GET', '/api/projects')).data.projects.find((p) => p.id === pid);
  assert.deepEqual(card.ai_time, after_);
  const g = (await computers()).totals.d7.groups;
  assert.equal(g.proving.ms, after_.proving.ms); assert.equal(g.proving.failed, 1);
  assert.equal((await computers()).clients.find((x) => x.name === 'Bob server').stats.all.proving_ms, 900000);
});

test('a failure that will be retried does not count its time yet', async () => {
  const before_ = (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data.ai_time.standard.ms;
  await queue();
  const t = await claim(bobKey, 'Bob server');
  await asClient(bobKey, `/api/ai/tasks/${t.id}/fail`, { lease: t.lease, error: 'x', final: false, generation_seconds: 50 });
  assert.equal((await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data.ai_time.standard.ms, before_);
});

test('the name of the computer a client runs on is never shown: only its tool, and a number between a member\'s computers', async () => {
  await queue(); await queue();
  for (const name of ['macbook-pro-of-ann-3.home (claude)', 'desk.lan (claude)']) { const t = await claim(annKey, name); if (t) await complete(annKey, t, 5); }
  const shown = (await computers()).clients.filter((x) => x.user_id && /^Computer/.test(x.name)).map((x) => x.name).sort();
  assert.deepEqual(shown, ['Computer (claude)', 'Computer 2 (claude)']);
  assert.ok(!JSON.stringify(await computers()).includes('macbook'), 'nowhere in the page data');
});

// A project gathers AI clients over time: the page listed every one, so those running now were lost among old ones.
test('the AI page shows the clients running now and folds the others, most recently seen first', () => {
  const c = (key, o) => ({ key, ...o });
  const { running, idle } = splitClients([c('old', { last_seen_at: '2026-11-01 10:00:00' }), c('busy', { online: true, working: { id: 3 } }),
    c('never', {}), c('waiting', { online: true }), c('recent', { last_seen_at: '2026-12-03 10:00:00' })]);
  assert.deepEqual(running.map((x) => x.key), ['busy', 'waiting']);
  assert.deepEqual(idle.map((x) => x.key), ['recent', 'old', 'never']);
  assert.deepEqual(splitClients(undefined), { running: [], idle: [] });
});

// A client waiting for a usage limit showed as online and idle, and a proof search waiting for its limit as working on it for
// hours (7 December 2026): the page now says it is on hold, why and until when.
test('a client on hold says why and until when, and so does a proof search waiting for its limit', async () => {
  const state = (body) => asClient(bobKey, '/api/ai/clients/state', { client_name: 'Bob server', ...body });
  const bobServer = async () => (await computers()).clients.find((x) => x.name === 'Bob server');
  await state({ state: 'hold', reason: 'Claude: the session limit is reached.', until: '2099-01-01 10:00:00' });
  assert.deepEqual((await bobServer()).hold, { reason: 'Claude: the session limit is reached.', until: '2099-01-01 10:00:00' });
  await state({ state: 'working', reason: '' });
  assert.equal((await bobServer()).hold, null, 'it works again');
  await state({ state: 'hold', reason: 'Old limit.', until: '2001-01-01 10:00:00' });
  assert.equal((await bobServer()).hold, null, 'a hold whose time has passed is over');
  await state({ state: 'working' });

  const run = (await app.call(annKey, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'derive', prompt_text: `h${Math.random()}` })).data;
  const t = (await asClient(bobKey, '/api/ai/tasks/claim', { client_name: 'Bob server', ai_model: 'claude-opus-5-5', kinds: ['derive'], project_id: pid, task_id: run.id, features: [] })).task;
  await asClient(bobKey, `/api/ai/tasks/${t.id}/heartbeat`, { lease: t.lease, progress: { state: 'waiting', reason: 'Claude: the weekly limit is reached.', retry_at: 4070944800, facts: 0, active_seconds: 60 } });
  const w = (await bobServer()).working;
  assert.deepEqual(w.waiting, { reason: 'Claude: the weekly limit is reached.', until: '2099-01-01 10:00:00' });
  await asClient(bobKey, `/api/ai/tasks/${t.id}/heartbeat`, { lease: t.lease, progress: { state: 'running', facts: 0, active_seconds: 90 } });
  assert.equal((await bobServer()).working.waiting, null, 'running again');
  await fail(bobKey, t);
});

// A client over its weekly limit for a day sent its hold every 8 minutes, each with its usage one percent higher, and each was
// a new event of the journal (93 in 4 days, 4 December 2026). The same hold, with only its numbers changed, is now recorded once.
test('a hold sent again with only its usage changed is one event, not one per report', async () => {
  const state = (body) => asClient(bobKey, '/api/ai/clients/state', { client_name: 'Bob server', ...body });
  const holds = () => Number(execFileSync('php', ['-r', `require 'src/bootstrap.php'; echo App\\Db::value("SELECT COUNT(*) FROM journal WHERE action = 'client.hold' AND data_json LIKE '%weekly usage%'");`], { cwd: app.dir, encoding: 'utf8' }));
  const until = '2099-01-01 10:00:00';
  await state({ state: 'hold', reason: 'Your weekly usage is at 56%, and your limit is 55%.', until });
  await state({ state: 'hold', reason: 'Your weekly usage is at 56%, and your limit is 55%.', until });
  await state({ state: 'hold', reason: 'Your weekly usage is at 57.5%, and your limit is 55%.', until });
  assert.equal(holds(), 1);
  await state({ state: 'hold', reason: 'Your weekly usage is at 58%, and your limit is 55%.', until: '2099-01-02 10:00:00' });
  assert.equal(holds(), 2, 'a new end of the hold is new');
  await state({ state: 'working' });
  await state({ state: 'hold', reason: 'Your weekly usage is at 58%, and your limit is 55%.', until: '2099-01-02 10:00:00' });
  assert.equal(holds(), 3, 'a hold after work resumed is new');
  await state({ state: 'working' });
});

test('the page says a client is on hold, and nothing more: when it resumes is on hover', () => {
  // The reason a client sends with its hold (its usage, the limits its owner set, what its other AI does meanwhile) was shown
  // in full on the AI page (8 December 2026): too much, where "On hold" says what a member needs.
  const now = new Date(2026, 11, 7, 12, 0).getTime();
  const at = (h, d = 7) => new Date(2026, 11, d, h, 30).toISOString().slice(0, 19).replace('T', ' ');
  const hm = (h, d = 7) => new Date(2026, 11, d, h, 30).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const reason = 'Claude: 92% of the session used, your limit is 90%. Meanwhile Codex keeps doing the independent reviews and checks.';
  const s = clientStatus({ online: true, working: { kind: 'derive', subject: 'Question 12', waiting: { reason, until: at(15) } } }, now);
  assert.equal(s.label, 'On hold'); assert.equal(s.tone, 'warn'); assert.equal(s.since, null);
  assert.equal(s.text, 'On hold');
  assert.equal(s.hint, `On hold until ${hm(15)}. It resumes on its own.`);
  const idle = clientStatus({ online: true, hold: { reason, until: at(9, 8) } }, now);
  assert.equal(idle.text, 'On hold'); assert.equal(idle.hint, `On hold until tomorrow ${hm(9, 8)}. It resumes on its own.`);
  assert.equal(clientStatus({ online: false, hold: { reason: 'Limit', until: null } }, now).hint, 'On hold. It resumes on its own.', 'even when it does not call meanwhile');
  assert.equal(holdUntil(null), '');
  assert.ok(holdUntil(at(9, 12), now).endsWith(` ${hm(9, 12)}`) && !holdUntil(at(9, 12), now).includes('tomorrow'));
  assert.deepEqual(splitClients([{ name: 'x', hold: { reason: 'r' } }]).running.map((c) => c.name), ['x'], 'listed with the running clients');
});

// "3 AI clients running" counted the clients on hold: the top of the page said they ran while they waited for their limit.
test('the top of the AI page counts the clients on hold apart from those running', () => {
  const now = new Date(2026, 11, 7, 12, 0).getTime();
  const until = new Date(2026, 11, 7, 15, 30).toISOString().slice(0, 19).replace('T', ' ');
  const b = clientBanner([
    { user_name: 'Ann', ai_model: 'claude-fable-5-2', online: true, working: { kind: 'derive', waiting: { reason: 'Weekly limit.', until } } },
    { user_name: 'Lu', ai_model: 'gpt-6.2-sol', online: false, hold: { reason: 'Session limit.', until: null } },
    { user_name: 'Eve', ai_model: 'claude-opus-5-5', online: true, working: { kind: 'bib' } },
    { user_name: 'Old', online: false },
  ], now);
  assert.equal(b.on, 1); assert.equal(b.held, 2); assert.equal(b.headline, '1 AI client running');
  assert.equal(b.text, 'Eve · claude-opus-5-5 · 2 on hold: Ann · claude-fable-5-2, Lu · gpt-6.2-sol');
  assert.equal(clientBanner([{ user_name: 'Lu', ai_model: 'm', hold: { reason: 'r' } }], now).headline, 'No AI client is running: 1 on hold');
});

// Regression (8 December 2026): with Claude at its limit, the client "Computer (claude)" went on doing the independent reviews with
// ChatGPT, and its row said "On hold" beside gpt-6.1-sol, as if ChatGPT were held. The row now says which AI waits and which works,
// and the top of the page counts it as running.
test('a client whose main AI is held, while its other AI keeps working, says which is which', () => {
  const now = new Date(2026, 11, 8, 20, 0).getTime();
  const reason = 'Claude reports that its limit is reached. Meanwhile ChatGPT keeps doing the independent reviews and checks.';
  const c = { user_name: 'Lu', name: 'Computer (claude)', ai_model: 'gpt-6.1-sol', online: true, hold: { reason, until: null } };
  const s = clientStatus(c, now);
  assert.equal(s.label, 'Partly on hold');
  assert.equal(s.text, 'Claude on hold, ChatGPT keeps doing the reviews and checks');
  assert.match(s.hint, /^Claude is on hold and resumes on its own\. Meanwhile ChatGPT does the independent reviews and checks: the model shown is the one of its last task\.$/);
  assert.equal(clientBanner([c], now).on, 1, 'counted as running');
  const waiting = clientStatus({ online: true, working: { kind: 'derive', waiting: { reason, until: null } } }, now);
  assert.equal(waiting.label, 'On hold', 'a proof search that waits is on hold itself');
});

// A client calls every five minutes during a task and was online only for three minutes after a call: at work, it looked offline two
// minutes out of five on the team's page and in conversations. A search started from a terminal was never shown (22 December 2026).
test('a client at work is online however long ago it called, and a search started from a terminal shows too', async () => {
  const sql = (q) => execFileSync('php', ['-r', `require 'src/bootstrap.php'; App\\Db::run(${JSON.stringify(q)});`], { cwd: app.dir, encoding: 'utf8' });
  const quiet = () => sql("UPDATE ai_clients SET last_seen_at = '2026-01-01 00:00:00'");
  const team = async () => (await app.call(ann, 'GET', `/api/projects/${pid}/dashboard`)).data.people[bob.id].ai_online;
  const find = async (name) => (await computers()).clients.find((x) => x.name === name);
  await queue();
  const t = await claim(bobKey, 'Bob server');
  quiet();
  assert.equal((await find('Bob server')).online, true, 'online during its task'); assert.equal(await team(), true);
  assert.equal((await app.call(ann, 'GET', `/api/projects/${pid}/ai`)).data.clients.length, 1, 'only the client at work');
  sql(`UPDATE ai_tasks SET lease_until = '2026-01-01 00:00:00' WHERE id = ${t.id}`);
  assert.equal((await find('Bob server')).online, false, 'its lease is over: it is gone'); assert.equal(await team(), false);
  sql(`UPDATE ai_tasks SET lease_until = '2099-01-01 00:00:00' WHERE id = ${t.id}`);
  await complete(bobKey, t, 1);
  quiet();
  assert.equal(await team(), false, 'nothing to do and silent: offline');

  const qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Is it true?' })).data.id;
  const c = await asClient(bobKey, `/api/projects/${pid}/prover/campaigns`, { question_id: qid });
  const round = (await asClient(bobKey, `/api/prover/campaigns/${c.id}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-5', client_name: 'Bob terminal (prover)' })).round;
  quiet();
  const p = await find('Bob terminal (prover)');
  assert.equal(p.online, true); assert.equal(p.working.kind, 'derive'); assert.equal(p.working.id, null); assert.ok(p.working.started_at); assert.equal(await team(), true);
  sql(`UPDATE prover_rounds SET started_at = '2026-01-01 00:00:00' WHERE id = ${round.id}`);
  assert.equal(await team(), false, 'a round left open by a client that died does not count for ever');
  await asClient(bobKey, `/api/prover/rounds/${round.id}/finish`, { seconds: 1, summary: 'ok' });
  quiet();
  assert.equal(await team(), false);
});
