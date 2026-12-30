// Work that waits for a step that will never come (src/Health.php): the owners and the audit see it, apart from what waits, by design,
// for people or for a client that is not running.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097'; const BOB = '0000-0001-5109-3700';
const NOW = { sweeps: { quiet_minutes: 0, check_minutes: 0, rewrite_hours: 0, source_hours: 0, consolidate_hours: 0 } };
let app; let ann; let bob; let key;
const health = (pid, who = ann) => app.call(who, 'GET', `/api/projects/${pid}/health`);
// Moves time for the test: the database of the throwaway copy is changed directly.
const sql = (q) => {
  const db = path.join(app.dir, 'storage', 't.sqlite');
  const out = spawnSync('php', ['-r', `$p = new PDO('sqlite:' . $argv[1]); $p->exec($argv[2]);`, db, q], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
};
const project = async (title) => (await app.call(ann, 'POST', '/api/projects', { title, question_html: '<p>Q</p>' })).data.id;
const cited = async (pid, model = 'claude-sonnet-5-5') => {
  const bib = (await app.call(ann, 'POST', `/api/projects/${pid}/bib`, { fields: { title: 'Source', author: 'Doe, J.', year: '2020' }, cite_key: `doe${pid}` })).data.created[0];
  return (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: model,
    facts: [{ ref: 'c', title: 'c', kind: 'theorem', labels: ['conclusion'], method: 'extracted', statement_text: 'S c.', proof_text: '', sources: [{ type: 'bib', id: bib, quote: 'Theorem 1', covers: 'statement' }] }] })).data.created[0].id;
};

before(async () => {
  app = await startApp({ config: NOW }); ann = await app.signIn(ANN); bob = await app.signIn(BOB);
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

test('a sound project has nothing stuck; only its owners read the report', async () => {
  const pid = await project('Sound');
  await cited(pid);
  const r = await health(pid);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.stuck, [], JSON.stringify(r.data.stuck));
  await app.call(ann, 'POST', `/api/projects/${pid}/members`, { orcid: BOB });
  assert.equal((await health(pid, bob)).status, 403, 'members who are not owners do not');
});

test('a task whose lease ended long ago is stuck; one pending for days waits for a client', async () => {
  const pid = await project('Tasks');
  const fid = await cited(pid);
  const lean = (await app.call(ann, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'lean', source_type: 'fact', source_id: fid })).data.id;
  sql(`UPDATE ai_tasks SET created_at = '2020-01-01 00:00:00' WHERE id = ${lean}`);
  const review = (await app.call(ann, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'source_check', source_type: 'fact', source_id: fid })).data.id;
  sql(`UPDATE ai_tasks SET status = 'running', lease_until = '2020-01-01 00:00:00' WHERE id = ${review}`);
  const d = (await health(pid)).data;
  assert.deepEqual(d.stuck.filter((x) => x.kind === 'task').map((x) => x.task_id), [review]);
  const w = d.waiting.find((x) => x.kind === 'lean');
  assert.equal(w.who, 'client'); assert.deepEqual(w.ids, [lean]);
});

test('a cited result whose source could not be read waits for people, not for an AI', async () => {
  const pid = await project('Unreadable');
  const fid = await cited(pid);
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  const t = (await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'gpt-5.5', project_id: pid, kinds: ['source_check'], models: { source_check: ['gpt-5.5'] }, features: ['procedures'], capabilities: ['web_search', 'document'] })).data.task;
  await app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: 'gpt-5.5', answer: { summary: 'x', checks: [{ fact_id: fid, verdict: 'unreadable', where: '', explanation: 'No text.', doubt: '' }] } });
  const d = (await health(pid)).data;
  assert.deepEqual(d.stuck, []);
  const w = d.waiting.find((x) => x.kind === 'source_check');
  assert.equal(w.who, 'people'); assert.deepEqual(w.fact_ids, [fid]); assert.match(w.why, /could not read/);
});

// Regression: an extraction that no client takes held back every sweep of the project for good (the source checks among them).
test('an old extraction nobody takes no longer holds back the other passes', async () => {
  const pid = await project('Blocked');
  const fid = await cited(pid);
  // A pending extraction just queued still makes the sweeps wait, so that a large extraction makes one sweep, not ten.
  sql(`INSERT INTO ai_tasks (project_id, kind, status, source_type, source_id, priority, attempts, created_at, updated_at) VALUES (${pid}, 'extract', 'pending', 'document', 999, 50, 0, datetime('now'), datetime('now'))`);
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  const claim = () => app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'gpt-5.5', project_id: pid, kinds: ['source_check'], models: { source_check: ['gpt-5.5'] }, features: ['procedures'], capabilities: ['web_search', 'document'] });
  assert.equal((await claim()).data.task, null, 'a fresh extraction: the sweeps wait');
  sql(`UPDATE ai_tasks SET created_at = '2020-01-01 00:00:00' WHERE project_id = ${pid} AND kind = 'extract'`);
  sql(`UPDATE projects SET sweeps_checked_at = NULL WHERE id = ${pid}`);
  await app.call(ann, 'GET', `/api/projects/${pid}/ai`);
  const t = (await claim()).data.task;
  assert.ok(t, 'an old one nobody takes no longer blocks them');
  assert.deepEqual(t.context.cited_results.map((x) => x.id), [fid]);
});

// Regression: the AI page lists the last 200 finished tasks. A task queued before them that failed this week was counted in its group
// ("1 failed") but could not be opened to read why. Every failure of the last 7 days is listed.
test('a failure of this week is listed even behind 200 newer finished tasks', async () => {
  const pid = await project('Many tasks');
  const fid = await cited(pid);
  const lean = (await app.call(ann, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'lean', source_type: 'fact', source_id: fid })).data.id;
  sql(`UPDATE ai_tasks SET status = 'failed', error_text = 'Lean did not compile: unknown identifier', finished_at = datetime('now') WHERE id = ${lean}`);
  const rows = Array.from({ length: 210 }, () => `(${pid}, 'bib', 'done', 50, 1, datetime('now'), datetime('now'), datetime('now'))`).join(',');
  sql(`INSERT INTO ai_tasks (project_id, kind, status, priority, attempts, created_at, updated_at, finished_at) VALUES ${rows}`);
  const d = (await app.call(ann, 'GET', `/api/projects/${pid}/ai`)).data;
  const t = d.tasks.find((x) => x.id === lean);
  assert.ok(t, 'listed');
  assert.match(t.error_text, /did not compile/);
});

// 30 December 2026: 37 repairs on the live site were said to wait for "a client of another company", with Claude and ChatGPT both there:
// only the first batch a model would take, of three, was counted.
test('repairs behind the first batch do not wait for a model nobody has', async () => {
  const pid = await project('Many repairs');
  const facts = Array.from({ length: 7 }, (_, i) => ({ ref: `r${i}`, title: `r${i}`, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `S ${i}.`, proof_text: 'P.' }));
  const ids = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-6', facts })).data.created.map((x) => x.id);
  for (const id of ids) assert.ok((await app.call(key, 'POST', `/api/facts/${id}/reviews`, { verdict: 'gap', body_text: 'A gap.', ai_model: 'gpt-6.2-sol' })).status < 300);
  sql("DELETE FROM ai_clients; UPDATE ai_tasks SET status = 'cancelled'");
  const waits = async () => (await health(pid)).data.waiting.find((x) => x.kind === 'proof_repair')?.count ?? 0;
  assert.equal(await waits(), 7, 'only ChatGPT was seen, whose objections they answer');
  await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'claude-opus-5-6', project_id: pid, kinds: ['lean'] });
  assert.equal(await waits(), 0, 'Claude may take each of them');
});
