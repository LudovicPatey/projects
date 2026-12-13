import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { execFileSync } from 'node:child_process';
import * as ai from '../public/assets/js/ai-model.js';
import { aiWorkRows } from '../public/assets/js/questions-model.js';

let app, owner, outsider, client, pid, qid;
const root = () => `/api/projects/${pid}/questions/proof-searches`;
const tasks = () => `/api/projects/${pid}/ai/tasks`;
const campaigns = () => `/api/projects/${pid}/prover/campaigns`;
const derive = (body = {}) => ({ kind: 'derive', ...body });

before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097');
  outsider = await app.signIn('0000-0001-5109-3700');
  client = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'Research client' })).data.token };
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Proof searches' })).data.id;
  qid = (await app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title: 'A separate question' })).data.id;
});
after(() => app?.stop());

// A project-wide run could complete and store its lead plan with no strategy on any web page.
test('Questions includes past and current project-wide runs and the saved lead plan, scoped to members', async () => {
  assert.equal((await app.call(outsider, 'GET', root())).status, 403);
  assert.deepEqual((await app.call(owner, 'GET', root())).data, { runs: [], campaigns: [] });
  const launch = async (target) => {
    const request = await app.call(client, 'POST', tasks(), derive(target));
    assert.equal(request.status, 201);
    const claim = await app.call(client, 'POST', '/api/ai/tasks/claim', { kinds: ['derive'], task_id: request.data.id, project_id: pid, client_name: 'Local computer (prover)', ai_model: 'gpt-6.3-astra' });
    assert.equal(claim.data.task.id, request.data.id);
    return claim.data.task;
  };
  const run = await launch({});
  await launch({ source_type: 'question', source_id: qid });
  const c = (await app.call(client, 'POST', campaigns(), {})).data;
  await app.call(client, 'POST', campaigns(), { question_id: qid });
  const round = (await app.call(client, 'POST', `/api/prover/campaigns/${c.id}/rounds`, { engine: 'codex', ai_model: 'gpt-6.3-astra' })).data.round;
  const live = (await app.call(owner, 'GET', root())).data;
  assert.deepEqual(live.runs.map((r) => [r.id, r.status]), [[run.id, 'running']]);
  assert.deepEqual(live.campaigns.map((x) => [x.id, x.guidance]), [[c.id, null]]);
  const plan = await app.call(client, 'POST', `/api/prover/rounds/${round.id}/lead`, {
    summary: 'A common approach', elaboration: 'Some supporting details.', guidance: 'Follow the first route.',
    lanes: [{ title: 'First lane', task: 'Look for a counterexample.' }],
    routes: [{ name: 'First route', mechanism: 'Use a coloring.', status: 'primary', progress: 'modest', origin: 'lead' }],
  });
  assert.equal(plan.status, 200);
  await app.call(client, 'POST', `/api/prover/rounds/${round.id}/finish`, { seconds: 60 });
  assert.equal((await app.call(client, 'POST', `/api/ai/tasks/${run.id}/complete`, { lease: run.lease, ai_model: 'gpt-6.3-astra', summary: 'Finished.' })).status, 200);
  // Older finished records have no heartbeat and can fall out of the AI page's general history.
  const seed = `UPDATE ai_tasks SET finished_at = '2026-01-01 09:00:00' WHERE id = ${run.id};
    INSERT INTO ai_tasks (project_id, kind, status, created_at, updated_at)
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 201)
    SELECT ${pid}, 'ask', 'done', datetime('now'), datetime('now') FROM n;`;
  execFileSync('php', ['-r', '$db = new PDO("sqlite:storage/t.sqlite"); $db->exec($argv[1]);', seed], { cwd: app.dir });
  const ended = (await app.call(owner, 'GET', root())).data;
  assert.deepEqual(ended.runs.map((r) => [r.id, r.status, r.ai_model]), [[run.id, 'done', 'gpt-6.3-astra']]);
  assert.equal(ended.campaigns[0].guidance.summary, 'A common approach');
  assert.equal(ended.campaigns[0].guidance.routes[0].name, 'First route');
  assert.equal(ended.campaigns[0].guidance.lanes[0].title, 'First lane');
  assert.ok(!(await app.call(owner, 'GET', `/api/projects/${pid}/ai`)).data.tasks.some((t) => t.id === run.id));
  assert.ok((await app.call(owner, 'GET', `/api/projects/${pid}/ai?task=${run.id}`)).data.tasks.some((t) => t.id === run.id));
  assert.equal(aiWorkRows(live.runs, [], true)[0].href, run.id);
  assert.match(aiWorkRows(live.runs, [], true)[0].text, /Project-wide strategies/);
});

// The browser and its API used to be able to queue proof searches or retry one.
test('the website can display a proof search but cannot request, start or retry one', async () => {
  assert.equal(ai.AI_KINDS.derive, undefined);
  assert.equal(ai.kindInfo('derive').short, 'Proof search');
  assert.equal(ai.taskActions({ kind: 'derive', status: 'failed' }, { owner: true }).retry, false);
  for (const body of [derive(), derive({ source_type: 'question', source_id: qid })]) {
    assert.equal((await app.call(owner, 'POST', tasks(), body)).status, 403);
  }
  assert.equal((await app.call(owner, 'POST', campaigns(), {})).status, 403);
  const c = (await app.call(client, 'POST', campaigns(), {})).data;
  assert.equal((await app.call(owner, 'POST', `/api/prover/campaigns/${c.id}/rounds`, { engine: 'codex', ai_model: 'gpt-6.3-astra' })).status, 403);
  const t = (await app.call(client, 'POST', tasks(), derive({ prompt_text: 'A manually started run' }))).data;
  assert.ok(t.id);
  assert.equal((await app.call(owner, 'POST', `/api/ai/tasks/${t.id}/cancel`, {})).status, 200);
  assert.equal((await app.call(owner, 'POST', `/api/ai/tasks/${t.id}/retry`, {})).status, 403);
  assert.equal((await app.call(owner, 'POST', tasks(), { kind: 'ask', prompt_text: 'What is the next question?' })).status, 201);
});
