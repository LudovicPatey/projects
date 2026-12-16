// Reliability of the client protocol on the server (review of 16 December 2026): bodies that are not JSON, task contexts that
// grow with the project, and prover rounds whose client died.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { startApp } from './harness.mjs';

let app; let owner; let client; let pid;
const sql = (q) => execFileSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec($argv[2]);', path.join(app.dir, 'storage/t.sqlite'), q]);

before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097');
  client = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'Research client' })).data.token };
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Reliability', question_html: '<p>Q</p>' })).data.id;
});
after(() => app?.stop());

// A body that was not JSON, or that PHP refused for its size, was read as an empty request: a client's result was then answered
// "This task is no longer assigned to this client", and the client gave the task up without knowing why.
test('a body that is not a JSON object is refused with what is wrong, not read as an empty request', async () => {
  const send = (body) => fetch(`${app.base}/api/ai/tasks/claim`, { method: 'POST', headers: { Authorization: `Bearer ${client.token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body });
  let r = await send('{"kinds": ["ask"');
  assert.equal(r.status, 400); assert.match((await r.json()).error, /not a JSON object/);
  r = await send('"ask"');
  assert.equal(r.status, 400); assert.match((await r.json()).error, /string/);
  r = await send('');
  assert.notEqual(r.status, 400, 'an empty body is still an empty request');
});

// Two consolidations of a project of 5,190 facts failed: their task file was 3.6 MB, too large for the AI to read. Every fact came
// twice (in "facts" and in "fact_texts"), and the 600 facts were the oldest, so the newest, which most need consolidating, were
// never read.
test('a consolidation reads the newest facts once, within its budget, and says how many it left out', async () => {
  const long = 'A statement about finite sums and idempotent ultrafilters on the integers. '.repeat(45);
  for (let b = 0; b < 6; b++) {
    const facts = Array.from({ length: 50 }, (_, i) => ({ ref: `f${b}-${i}`, title: `Fact ${b}-${i}`, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `${long} (${b}-${i})`, proof_text: 'P.' }));
    assert.equal((await app.call(client, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-sonnet-5-5', facts })).status, 201);
  }
  await app.call(owner, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'consolidate' });
  const t = (await app.call(client, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'claude-opus-5-5', project_id: pid, kinds: ['consolidate'], features: ['procedures', 'consolidate'] })).data.task;
  assert.ok(t, 'the consolidation was claimed');
  const ctx = t.context;
  assert.deepEqual(ctx.facts, [], 'the facts come once, in fact_texts');
  const ids = ctx.fact_texts.map((f) => f.id);
  const newest = Math.max(...ids);
  const size = Buffer.byteLength(JSON.stringify(ctx.fact_texts));
  assert.ok(size <= 720_000, `the facts take ${size} bytes`);
  assert.ok(ctx.omitted_facts > 0, 'some facts were left out, and the AI is told');
  assert.equal(ids.length + ctx.omitted_facts, 300);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b), 'in their order');
  const all = (await app.call(owner, 'GET', `/api/projects/${pid}/facts`)).data;
  const list = Array.isArray(all) ? all : all.facts;
  assert.equal(newest, Math.max(...list.map((f) => f.id)), 'the newest fact is read');
  await app.call(client, 'POST', `/api/ai/tasks/${t.id}/release`, { lease: t.lease });
});

// A lead whose client died blocked every lead of its campaign for 4 hours (the limit of any round), and the guidance went stale.
test('a lead round whose client stopped answering is abandoned after 90 minutes, and the next client leads', async () => {
  const c = (await app.call(client, 'POST', `/api/projects/${pid}/prover/campaigns`, {})).data;
  const claim = async () => (await app.call(client, 'POST', `/api/prover/campaigns/${c.id}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-5' })).data.round;
  const first = await claim();
  assert.equal(first.kind, 'lead');
  const old = new Date(Date.now() - 2 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  sql(`UPDATE prover_rounds SET started_at = '${old}' WHERE id = ${first.id}; UPDATE prover_campaigns SET lead_at = '${old}' WHERE id = ${c.id}`);
  const next = await claim();
  assert.equal(next.kind, 'lead', 'the dead lead no longer blocks the next one');
  const rounds = (await app.call(owner, 'GET', `/api/prover/campaigns/${c.id}`)).data.recent_rounds ?? [];
  const dead = rounds.find((r) => Number(r.id) === first.id);
  if (dead) assert.equal(dead.status, 'failed');
});

// The lead's answer wrote its strategy revision and its checkpoint before its instructions were checked: a refused instruction
// left them written, and the client's retry wrote a second checkpoint, though a checkpoint is written once.
test('a lead answer refused for one of its parts records nothing, and a lead round keeps one checkpoint', async () => {
  const qid = (await app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title: 'A question of its own' })).data.id;
  const c = (await app.call(client, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: qid })).data;
  const round = (await app.call(client, 'POST', `/api/prover/campaigns/${c.id}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-5' })).data.round;
  assert.equal(round.kind, 'lead');
  const count = () => Number(execFileSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); echo $p->query("SELECT COUNT(*) FROM prover_checkpoints WHERE round_id = " . (int)$argv[2])->fetchColumn();', path.join(app.dir, 'storage/t.sqlite'), String(round.id)], { encoding: 'utf8' }));
  const answer = (instructions) => app.call(client, 'POST', `/api/prover/rounds/${round.id}/lead`, { summary: 'S', guidance: 'G', lanes: [{ title: 'L', task: 'T' }],
    checkpoint: { write: true, verdict: 'Still open.' }, instructions });
  assert.equal((await answer([{ id: 1, response: '' }])).status, 422);
  assert.equal(count(), 0, 'nothing of the refused answer was kept');
  assert.equal((await answer([])).status, 200);
  assert.equal((await answer([])).status, 200, 'a retry is accepted');
  assert.equal(count(), 1, 'one checkpoint for the round');
});

// A prover re-read the whole project with every proof (105 MB for 5,219 facts) every few minutes: the platform now sends the facts
// without their texts, with a key that changes with them, and the texts of the facts asked for by id.
test('a proof search reads the facts without their texts, and the texts of the facts whose key changed', async () => {
  const add = async (title) => (await app.call(client, 'POST', `/api/projects/${pid}/facts`, { title, kind: 'lemma', labels: ['conclusion'], method: 'deduced', ai_model: 'm', statement_text: `${title} holds.`, proof_text: 'A proof of some length. '.repeat(400) })).data.id;
  const a = await add('Light A'); const b = await add('Light B');
  const ctx = (q) => app.call(client, 'GET', `/api/projects/${pid}/proving-context${q}`).then((r) => r.data);
  const full = (await ctx('')).facts.find((f) => f.id === a);
  const light = await ctx('?texts=none');
  const la = light.facts.find((f) => f.id === a);
  assert.equal(la.text_key, full.text_key);
  assert.equal(la.proof, undefined); assert.equal(la.statement, undefined);
  assert.equal(la.status, full.status); assert.deepEqual(la.deps, full.deps);
  const sizes = [JSON.stringify(light).length, JSON.stringify(await ctx('')).length];
  assert.ok(sizes[0] * 3 < sizes[1], `much smaller without the texts: ${sizes}`);
  assert.ok(Array.isArray(light.notation));
  const edit = await app.call(client, 'PATCH', `/api/facts/${b}`, { proof_text: 'A new proof.', ai_model: 'm' });
  assert.ok(edit.status < 300, JSON.stringify(edit.data));
  const after = (await ctx('?texts=none')).facts;
  assert.equal(after.find((f) => f.id === a).text_key, la.text_key, 'an unchanged fact keeps its key');
  assert.notEqual(after.find((f) => f.id === b).text_key, light.facts.find((f) => f.id === b).text_key, 'a new revision changes it');
  const only = (await ctx(`?only=${b}`)).facts;
  assert.deepEqual(only.map((f) => f.id), [b]);
  assert.equal(only[0].proof, 'A new proof.');
});
