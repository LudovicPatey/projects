// A proof search on question 12 of the live Hindman project had run for eleven minutes while the question still said "No strategy
// yet. Describe an approach…": a Danus search shares its strategy only after its first round, and nothing showed it was under way.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { aiWorkRows } from '../public/assets/js/questions-model.js';

const ANN = '0000-0002-1825-0097';
let app; let ann; let key; let pid; let qid;
before(async () => {
  app = await startApp(); ann = await app.signIn(ANN);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Work', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Is there a computable instance of $\\mathsf{HT}$?' })).data.id;
});
after(() => app?.stop());

test('a question shows the AI work on it: what waits and who asked, what runs on which client and model', async () => {
  await app.call(key, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'derive', source_type: 'question', source_id: qid });
  let q = (await app.call(ann, 'GET', `/api/questions/${qid}`)).data;
  assert.equal(q.ai_work.length, 1);
  assert.deepEqual([q.ai_work[0].kind, q.ai_work[0].status, q.ai_work[0].client, q.ai_work[0].ai_model], ['derive', 'pending', null, null]);
  assert.ok(q.ai_work[0].requested_by, 'who asked');
  const t = (await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'macbook-pro-de-ann.home (danus)', ai_model: 'fable', kinds: ['derive'], project_id: pid })).data.task;
  const other = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Another' })).data.id;
  await app.call(key, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'derive', source_type: 'question', source_id: other });
  q = (await app.call(ann, 'GET', `/api/questions/${qid}`)).data;
  assert.equal(q.ai_work.length, 1, 'only the work on this question');
  const w = q.ai_work.find((x) => x.id === t.id);
  assert.equal(w.status, 'running');
  assert.equal(w.client, 'Computer (danus)', 'named as on the AI page, without the host name');
  assert.equal(w.ai_model, 'fable');
  assert.equal(w.owner, w.requested_by, 'the member whose client runs it');
  assert.ok(w.started_at);
  await app.call(key, 'POST', `/api/ai/tasks/${t.id}/complete`, { lease: t.lease, ai_model: 'fable', summary: 'ok', reply_text: 'ok' });
  q = (await app.call(ann, 'GET', `/api/questions/${qid}`)).data;
  assert.deepEqual(q.ai_work.filter((x) => x.id === t.id), [], 'finished work is on the AI page, no longer here');
});

test('a campaign of the native prover on the question shows its running round, then that it waits', async () => {
  const cid = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: qid, goal: 'Settle it.' })).data.id;
  let c = (await app.call(ann, 'GET', `/api/questions/${qid}`)).data.ai_work.find((x) => x.kind === 'prover');
  assert.deepEqual([c.campaign_id, c.status, c.has_strategy, c.client], [cid, 'pending', false, null]);
  const round = (await app.call(key, 'POST', `/api/prover/campaigns/${cid}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-5', client_name: 'ann-mbp.local (claude)' })).data;
  assert.ok(round.round?.id ?? round.id, 'a round');
  c = (await app.call(ann, 'GET', `/api/questions/${qid}`)).data.ai_work.find((x) => x.kind === 'prover');
  assert.deepEqual([c.status, c.client, c.ai_model, c.rounds], ['running', 'Computer (claude)', 'claude-opus-5-5', 1]);
  await app.call(ann, 'POST', `/api/prover/campaigns/${cid}/status`, { status: 'done' });
  assert.equal((await app.call(ann, 'GET', `/api/questions/${qid}`)).data.ai_work.find((x) => x.kind === 'prover'), undefined, 'a finished campaign is gone');
});

test('the page says what each piece of work will show', () => {
  const rows = aiWorkRows([
    { id: 1, kind: 'derive', status: 'running', client: 'Computer (danus)', ai_model: 'fable', owner: 'Ann', started_at: '2026-12-04 12:53:37' },
    { id: 2, kind: 'derive', status: 'running', client: 'Computer (claude)', ai_model: 'opus', owner: 'Bob', started_at: '2026-12-04 12:53:37' },
    { id: 3, kind: 'derive', status: 'pending', requested_by: 'Ann', created_at: '2026-12-04 12:00:00' },
    { id: 4, kind: 'review', status: 'running', strategy_id: 7, client: null, ai_model: 'gpt', owner: null, started_at: 'x' },
    { id: null, campaign_id: 2, kind: 'prover', status: 'pending', has_strategy: true, requested_by: 'Ann', created_at: 'x' },
  ], [{ id: 7, title: 'Via ultrafilters' }]);
  assert.equal(rows[4].head, 'Native prover waiting');
  assert.equal(rows[4].href, null, 'no task page to open');
  assert.match(rows[4].text, /revises its strategy/);
  assert.equal(rows[0].head, 'Proof search running');
  assert.equal(rows[0].who, 'Computer (danus) · fable · for Ann');
  // A search by Danus, the proof engine removed on 15 December 2026, is shown as any other client's: it no longer runs.
  assert.equal(rows[0].text, 'The facts it proves are linked to this question when it stops.');
  assert.doesNotMatch(rows[1].text, /strategy/);
  assert.match(rows[2].text, /starts when a member starts a proof search/);
  assert.equal(rows[2].who, 'Asked by Ann');
  assert.equal(rows[3].on, 'Via ultrafilters');
  assert.equal(rows[3].who, 'An AI client · gpt');
});

// Asked on 4 December 2026: a proof search on Claude stopped at the subscription's 5-hour limit, and the platform showed nothing of
// it: no state, no reason, no sign of what its agents had done for 75 minutes. Its client now sends where it stands with each
// heartbeat; the question and the AI page show it while it runs, and the question for a while after it ended.
test('a run sends where it stands: the question shows its state, agents and latest steps, and keeps them once it stopped', async () => {
  const q2 = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'A long search' })).data.id;
  const id = (await app.call(key, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'derive', source_type: 'question', source_id: q2 })).data.id;
  const t = (await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'mac (danus)', ai_model: 'claude-fable-5-2', kinds: ['derive'], project_id: pid, task_id: id })).data.task;
  const steps = Array.from({ length: 15 }, (_, i) => ({ kind: i === 14 ? 'error' : 'tool', text: `fact_search: step ${i}`, role: 'worker', at: 1796393000 + i }));
  const progress = { state: 'running', reason: null, active_seconds: 4500, facts: 2, engine: 'claude', billing: 'subscription', secret: 'dropped',
    agents: [{ name: 'high', state: 'running', round: 1, error: null }], steps: [...steps, 'junk', { kind: 'tool' }], at: 1796393100 };
  assert.equal((await app.call(key, 'POST', `/api/ai/tasks/${t.id}/heartbeat`, { lease: t.lease, progress })).status, 200);
  assert.equal((await app.call(key, 'POST', `/api/ai/tasks/${t.id}/heartbeat`, { lease: t.lease })).status, 200, 'an older client sends none: what was sent stays');
  let w = (await app.call(ann, 'GET', `/api/questions/${q2}`)).data.ai_work.find((x) => x.id === t.id);
  assert.equal(w.progress.state, 'running');
  assert.equal(w.progress.billing, 'subscription');
  assert.equal(w.progress.secret, undefined, 'only what the pages show is kept');
  assert.equal(w.progress.steps.length, 12, 'the latest twelve steps, without the malformed ones');
  assert.equal(w.progress.steps.at(-1).text, 'fact_search: step 14');
  assert.ok(w.progress.received_at);
  assert.equal((await app.call(ann, 'GET', `/api/projects/${pid}/ai`)).data.tasks.find((x) => x.id === t.id).progress.facts, 2, 'the AI page has it too');
  // Its last state, then the end: Claude's limit stopped every agent.
  await app.call(key, 'POST', `/api/ai/tasks/${t.id}/heartbeat`, { lease: t.lease, progress: { ...progress, state: 'failed', reason: 'Every agent stopped: 5 consecutive failed rounds.',
    agents: [{ name: 'high', state: 'error', round: 5, error: '5 consecutive failed rounds' }], steps: [{ kind: 'error', text: "You've hit your 5-hour limit · resets 6pm (Europe/Paris)", role: 'worker', at: 1796393333 }] } });
  await app.call(key, 'POST', `/api/ai/tasks/${t.id}/fail`, { lease: t.lease, error: 'Every agent stopped: 5 consecutive failed rounds.', final: true });
  w = (await app.call(ann, 'GET', `/api/questions/${q2}`)).data.ai_work.find((x) => x.id === t.id);
  assert.ok(w, 'a run that ended stays on its question a while');
  assert.equal(w.status, 'failed');
  assert.match(w.error, /5 consecutive failed rounds/);
  const [row] = aiWorkRows([w]);
  assert.equal(row.head, 'Proof search stopped on an error');
  assert.equal(row.progress.steps[0].text, "You've hit your 5-hour limit · resets 6pm (Europe/Paris)");
});
