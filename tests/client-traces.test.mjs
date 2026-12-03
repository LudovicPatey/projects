// Debug recording: a client whose user turned it on sends what it did, and the owners of a project read it through the audit API.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097'; const BOB = '0000-0001-5109-3700'; const EVE = '0000-0002-1694-233X';
let app; let ann; let eve; let annKey; let eveKey; let pid; let token;
const db = (q) => path.join(app.dir, 'storage/t.sqlite') && execFileSync('php', ['-r', `$p = new PDO('sqlite:' . $argv[1]); $s = $p->query($argv[2]); echo json_encode($s ? $s->fetchAll(PDO::FETCH_ASSOC) : []);`, path.join(app.dir, 'storage/t.sqlite'), q], { encoding: 'utf8' });
const sql = (q) => JSON.parse(db(q) || '[]');
const audit = async (route) => {
  const r = await fetch(app.base + route, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const send = (who, entries, name = 'LAPTOP (codex)') => app.call(who, 'POST', '/api/ai/clients/trace', { client_name: name, entries });

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN); await app.signIn(BOB); eve = await app.signIn(EVE);
  pid = (await app.call(ann, 'POST', `/api/projects`, { title: 'Traced', question_html: '<p>Q</p>' })).data.id;
  await app.call(ann, 'POST', `/api/projects/${pid}/members`, { orcid: BOB });
  annKey = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  eveKey = { token: (await app.call(eve, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  token = (await app.call(ann, 'POST', `/api/projects/${pid}/audit-keys`, { label: 'audit', days: 7 })).data.token;
});
after(() => app?.stop());

test('only AI clients send traces, as a list', async () => {
  assert.equal((await app.call(ann, 'POST', '/api/ai/clients/trace', { client_name: 'x', entries: [] })).status, 403, 'a signed-in person is not a client');
  assert.equal((await app.call(annKey, 'POST', '/api/ai/clients/trace', { client_name: 'x', entries: 'no' })).status, 422);
  assert.equal((await send(annKey, Array.from({ length: 1001 }, () => ({ kind: 'log' })))).status, 422);
});

test('the owners read the traces of their project, never those of private conversations or of other people', async () => {
  const first = await send(annKey, [{ at: '2026-12-03 14:12:00', kind: 'start', data: { version: '1.26.4', system: 'Windows-11' } }]);
  assert.equal(first.status, 200, JSON.stringify(first.data)); assert.equal(first.data.kept, 1); assert.equal(first.data.days, 30);
  const me = +sql('SELECT user_id FROM client_traces ORDER BY id DESC LIMIT 1')[0].user_id;
  const now = '2026-12-03 14:00:00';
  const add = (conv) => { execFileSync('php', ['-r', `$p = new PDO('sqlite:' . $argv[1]); $p->exec($argv[2]);`, path.join(app.dir, 'storage/t.sqlite'), `INSERT INTO ai_tasks (project_id, kind, status, attempts, conversation_id, created_at, updated_at, client_name, claimed_by) VALUES (${pid}, 'source_check', 'running', 1, ${conv}, '${now}', '${now}', 'LAPTOP (codex)', ${me})`]); return +sql('SELECT MAX(id) AS id FROM ai_tasks')[0].id; };
  const open = add('NULL'); const priv = add(1); const notMine = add('NULL');
  execFileSync('php', ['-r', `$p = new PDO('sqlite:' . $argv[1]); $p->exec($argv[2]);`, path.join(app.dir, 'storage/t.sqlite'), `UPDATE ai_tasks SET claimed_by = ${me + 1000} WHERE id = ${notMine}`]);
  const big = 'x'.repeat(2_100_000);
  const r = await send(annKey, [
    { at: '2026-12-03T14:12:05', kind: 'process', task_id: open, data: { cmd: ['codex.cmd', 'exec'], outcome: 'time limit: the whole process tree was stopped', stdout: 'partial' } },
    { kind: 'log', task_id: priv, data: { text: 'a private conversation' } },
    { kind: 'log', task_id: notMine, data: { text: 'not my task' } },
    { kind: 'process', task_id: open, data: { stdout: big } },
  ]);
  assert.equal(r.data.kept, 4);
  const page = await audit(`/api/audit/traces`);
  assert.equal(page.status, 200);
  const texts = JSON.stringify(page.data.entries);
  assert.ok(!texts.includes('a private conversation'), 'private conversations stay hidden');
  const proc = page.data.entries.find((x) => x.kind === 'process' && x.task_id === open);
  assert.equal(proc.client, 'LAPTOP (codex)'); assert.equal(proc.at, '2026-12-03 14:12:05');
  assert.match(proc.data.outcome, /whole process tree/);
  assert.ok(page.data.entries.some((x) => x.kind === 'start' && x.task_id === null), 'what the computer recorded between tasks');
  const stray = page.data.entries.find((x) => x.data?.text === 'not my task');
  assert.equal(stray.task_id, null, 'a task this user did not claim is not linked');
  assert.ok(page.data.entries.some((x) => x.data?.truncated === true), 'a huge entry is cut, not refused');
  const one = await audit(`/api/audit/traces?task=${open}`);
  assert.deepEqual([...new Set(one.data.entries.map((x) => x.task_id))], [open]);
  assert.equal((await audit(`/api/audit/traces?task=${priv}`)).data.entries.length, 0);
  // Eve is no member: what her computer records between tasks is not this project's.
  await send(eveKey, [{ kind: 'log', data: { text: 'eve computer' } }], 'eve');
  assert.ok(!JSON.stringify((await audit('/api/audit/traces')).data.entries).includes('eve computer'));
  assert.equal((await fetch(app.base + '/api/audit/traces')).status, 401);
});

test('traces older than 30 days are deleted', async () => {
  execFileSync('php', ['-r', `$p = new PDO('sqlite:' . $argv[1]); $p->exec($argv[2]);`, path.join(app.dir, 'storage/t.sqlite'), "UPDATE client_traces SET created_at = '2026-01-01 00:00:00' WHERE kind = 'start'"]);
  await send(annKey, [{ kind: 'log', data: { text: 'new' } }]);
  assert.equal(sql("SELECT COUNT(*) AS n FROM client_traces WHERE kind = 'start'")[0].n, 0);
  assert.equal(sql("SELECT COUNT(*) AS n FROM journal WHERE item_type = 'client_traces'")[0].n, 0, 'not copied into the journal');
});
