// The audit API: read-only access to one project's facts with a key that an owner creates, revokes, and that expires.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097'; const BOB = '0000-0001-5109-3700'; const EVE = '0000-0002-1694-233X';
let app; let ann; let bob; let eve; let key; let pid; let other; let token;

const audit = async (route, t = token, method = 'GET') => {
  const r = await fetch(app.base + route, { method, headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' } });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const sql = (q) => execFileSync('php', ['-r', `$p = new PDO('sqlite:' . $argv[1]); $p->exec($argv[2]);`, path.join(app.dir, 'storage/t.sqlite'), q]);

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN); bob = await app.signIn(BOB); eve = await app.signIn(EVE);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Audited', question_html: '<p>Is it true?</p>' })).data.id;
  other = (await app.call(ann, 'POST', '/api/projects', { title: 'Other', question_html: '<p>Q</p>' })).data.id;
  for (const o of [BOB, EVE]) await app.call(ann, 'POST', `/api/projects/${pid}/members`, { orcid: o });
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  const facts = [];
  for (let i = 1; i <= 205; i++) facts.push({ ref: `f${i}`, title: `Lemma ${i}`, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `Statement ${i}.`, proof_text: 'Proof.', depends_on: i > 1 ? [`f${i - 1}`] : [] });
  await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts });
  // A fact quoted from a conversation that Eve does not take part in.
  const conv = (await app.call(ann, 'POST', `/api/projects/${pid}/conversations`, { subject: 'Private', body_text: 'The secret lemma holds for all n.', participant_ids: [bob.id] })).data.id;
  const mid = (await app.call(ann, 'GET', `/api/conversations/${conv}`)).data.messages[0].id;
  await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', publish_private: true, facts: [{ ref: 'p', title: 'From a private talk', kind: 'lemma', labels: ['conclusion'], method: 'extracted', statement_text: 'It holds.', sources: [{ type: 'message', id: mid, quote: 'the secret lemma holds', covers: 'statement' }] }] });
});
after(() => app?.stop());

test('only owners create and revoke audit keys, for a limited time', async () => {
  assert.equal((await app.call(bob, 'POST', `/api/projects/${pid}/audit-keys`, { label: 'x' })).status, 403);
  assert.equal((await app.call(key, 'POST', `/api/projects/${pid}/audit-keys`, { label: 'x' })).status, 403);
  assert.equal((await app.call(ann, 'POST', `/api/projects/${pid}/audit-keys`, { label: 'x', days: 365 })).status, 422);
  const r = await app.call(ann, 'POST', `/api/projects/${pid}/audit-keys`, { label: 'Claude audit', days: 7 });
  assert.equal(r.status, 201); token = r.data.token;
  assert.match(token, /^oqa_[0-9a-f]{48}$/);
  const listed = r.data.keys[0];
  assert.equal(listed.label, 'Claude audit'); assert.equal(listed.active, true); assert.equal(listed.prefix, token.slice(0, 12));
  assert.equal(JSON.stringify(r.data.keys).includes(token), false, 'the key is never listed again');
});

test('the key reads the project, its graph, every fact and the notation', async () => {
  const p = await audit('/api/audit/project');
  assert.equal(p.status, 200); assert.equal(p.data.project.id, pid); assert.equal(p.data.summary.facts, 206);
  const g = await audit('/api/audit/graph');
  assert.equal(g.data.facts.length, 206); assert.equal(g.data.edges.length, 204);
  const first = await audit('/api/audit/facts?offset=0');
  assert.equal(first.data.facts.length, 200); assert.equal(first.data.next, 200);
  assert.equal(first.data.facts[1].proof_text, 'Proof.'); assert.ok(first.data.facts[1].deps.length === 1);
  const second = await audit('/api/audit/facts?offset=200');
  assert.equal(second.data.facts.length, 6); assert.equal(second.data.next, null);
  const nota = (await audit('/api/audit/notation')).data;
  assert.ok(nota.progress); assert.ok(nota.entries.every((e) => 'decided_by' in e && 'decided_at' in e), 'who settled each entry');
  const keys = (await app.call(ann, 'GET', `/api/projects/${pid}/audit-keys`)).data.keys;
  assert.ok(keys[0].uses >= 5); assert.ok(keys[0].last_used_at);
});

test('the key reads the AI queue with each failure grouped and given a likely cause, and the rest of the project', async () => {
  // Three tasks failed with the same error, one with another, one still pending, one from a private conversation.
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const add = (kind, status, error, conv = 'NULL', created = now) => sql(`INSERT INTO ai_tasks (project_id, kind, status, error_text, attempts, conversation_id, created_at, updated_at, client_name) VALUES (${pid}, '${kind}', '${status}', ${error === null ? 'NULL' : `'${error}'`}, 3, ${conv}, '${created}', '${created}', 'mac (claude)')`);
  for (const n of [11, 463, 514]) add('review', 'failed', `Claude stopped: API Error: 429 rate_limit_error, output_tokens:${n}`);
  add('extract', 'failed', 'Traceback (most recent call last): KeyError: page');
  add('bib', 'pending', null, 'NULL', '2020-01-01 00:00:00');
  const conv = (await app.call(ann, 'GET', `/api/projects/${pid}/conversations`)).data.conversations?.[0]?.id ?? 1;
  add('ask', 'failed', 'The secret lemma error', String(conv));
  const t = (await audit('/api/audit/tasks')).data;
  const rate = t.failures.find((g) => g.signature.includes('429'));
  assert.equal(rate.count, 3); assert.equal(rate.failed_for_good, 3); assert.equal(rate.cause, 'provider'); assert.deepEqual(rate.kinds, { review: 3 });
  assert.equal(t.failures.find((g) => g.signature.includes('keyerror')).cause, 'client');
  assert.ok(t.waiting_over_a_day >= 1); assert.equal(t.hidden_private, 1);
  assert.equal(JSON.stringify(t).includes('secret lemma'), false, 'a private conversation stays hidden');
  assert.ok(Array.isArray(t.clients)); assert.ok(t.causes.platform);
  assert.ok(t.tasks.every((x) => !('prompt' in x) && !('prompt_text' in x)), 'never the prompt');

  const q = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Does every lemma hold?' })).data;
  const f = (await audit('/api/audit/graph')).data.facts[0];
  await app.call(ann, 'POST', `/api/questions/${q.id}/answers`, { answer: 'positive', fact_id: f.id, body_text: 'By lemma 1.' });
  const qs = (await audit('/api/audit/questions')).data.questions.find((x) => x.id === q.id);
  assert.equal(qs.answers[0].state, 'proposed'); assert.match(qs.answers[0].rationale, /lemma 1/);
  const d = (await audit('/api/audit/decisions')).data; assert.ok(Array.isArray(d.consolidation) && Array.isArray(d.references));
  const src = (await audit('/api/audit/sources')).data; assert.ok(Array.isArray(src.documents) && Array.isArray(src.bibliography));
  assert.ok(Array.isArray((await audit('/api/audit/prover')).data.campaigns));
  assert.equal((await audit('/api/audit/project')).data.routes.length, 10);
});

test('nothing is lost: the journal keeps replaced values, deleted rows, client holds and server errors', async () => {
  const q = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'First wording?' })).data;
  assert.equal((await app.call(ann, 'PATCH', `/api/questions/${q.id}`, { title: 'Second wording?' })).status, 200);
  const f = (await audit('/api/audit/graph')).data.facts[0];
  const c = (await app.call(ann, 'POST', '/api/comments', { target_type: 'fact', target_id: f.id, body_text: 'A remark that will be deleted.' })).data;
  const cid = c.id ?? c.comment?.id;
  assert.equal((await app.call(ann, 'DELETE', `/api/comments/${cid}`)).status, 200);
  assert.equal((await app.call(key, 'POST', '/api/ai/clients/state', { client_name: 'mac (claude)', state: 'hold', reason: 'Claude: usage limit reached.', until: '2030-01-01 10:00:00' })).status, 200);
  assert.equal((await app.call(key, 'POST', '/api/ai/clients/state', { client_name: 'mac', state: 'asleep' })).status, 422);
  assert.equal((await app.call(ann, 'POST', '/api/ai/clients/state', { client_name: 'mac', state: 'hold' })).status, 403, 'only a client reports');
  // A message of the private conversation is edited: its old text must never reach the audit.
  const conv = (await app.call(ann, 'GET', `/api/projects/${pid}/conversations`)).data.conversations.find((x) => x.subject === 'Private');
  const mid = (await app.call(ann, 'GET', `/api/conversations/${conv.id}`)).data.messages[0].id;
  await app.call(ann, 'PATCH', `/api/messages/${mid}`, { body_text: 'Edited.' });
  const all = [];
  for (let after = 0; after !== null;) { const page = (await audit(`/api/audit/journal?after=${after}`)).data; all.push(...page.entries); after = page.next; }
  const reword = all.find((e) => e.action === 'update' && e.item_type === 'open_questions' && e.item_id === q.id);
  assert.equal(reword.data.before.title, 'First wording?'); assert.equal(reword.actor, 'human');
  const gone = all.find((e) => e.action === 'delete' && e.item_type === 'comments' && e.item_id === cid);
  assert.match(gone.data.row.body_html, /will be deleted/);
  const hold = all.find((e) => e.action === 'client.hold');
  assert.match(hold.data.reason, /usage limit/); assert.equal(hold.actor, 'client');
  const text = JSON.stringify(all);
  assert.equal(text.includes('secret lemma'), false, 'nothing of a private conversation'); assert.equal(text.includes('prompt_text'), false);
  for (const orcid of [ANN, BOB, EVE]) assert.equal(text.includes(orcid), false);
  // Audit keys, leases and read marks are bookkeeping, not information.
  assert.ok(!all.some((e) => ['audit_keys', 'read_marks', 'login_tokens'].includes(e.item_type)));
});

test('it shows nothing private, and nothing personal', async () => {
  const all = (await audit('/api/audit/facts?offset=200')).data.facts;
  const fromTalk = all.find((f) => f.title === 'From a private talk');
  assert.equal(fromTalk.sources[0].hidden, true); assert.equal(fromTalk.sources[0].quote, null); assert.equal(fromTalk.sources[0].link, null);
  const text = JSON.stringify(all);
  assert.equal(text.includes('secret lemma'), false);
  for (const orcid of [ANN, BOB, EVE]) assert.equal(text.includes(orcid), false, 'no ORCID iD');
  assert.equal(/"email"/.test(text), false);
});

test('the key opens nothing else, and stops when revoked or expired', async () => {
  for (const route of ['/api/projects', `/api/projects/${pid}/facts`, `/api/projects/${pid}`, `/api/projects/${pid}/admin`, '/api/me/keys']) assert.equal((await audit(route)).status, 401, route);
  const me = await audit('/api/me'); // answers everyone, and signs nobody in
  assert.equal(me.data.user ?? null, null);
  assert.equal((await audit(`/api/projects/${pid}/facts/batch`, token, 'POST')).status, 401);
  assert.equal((await audit('/api/audit/project', 'oqa_' + '0'.repeat(48))).status, 401);
  // Another project's key does not read this one.
  const otherToken = (await app.call(ann, 'POST', `/api/projects/${other}/audit-keys`, { label: 'o', days: 1 })).data.token;
  assert.equal((await audit('/api/audit/project', otherToken)).data.project.id, other);
  sql(`UPDATE audit_keys SET expires_at = '2000-01-01 00:00:00' WHERE token_prefix = '${otherToken.slice(0, 12)}'`);
  assert.equal((await audit('/api/audit/project', otherToken)).status, 401, 'expired');
  const k = (await app.call(ann, 'GET', `/api/projects/${pid}/audit-keys`)).data.keys.find((x) => x.prefix === token.slice(0, 12));
  assert.equal((await app.call(bob, 'DELETE', `/api/projects/${pid}/audit-keys/${k.id}`)).status, 403);
  assert.equal((await app.call(ann, 'DELETE', `/api/projects/${pid}/audit-keys/${k.id}`)).status, 200);
  assert.equal((await audit('/api/audit/project')).status, 401, 'revoked');
});

test('npm run audit:fetch saves the project for a local audit, and needs https for a remote site', async () => {
  const t = (await app.call(ann, 'POST', `/api/projects/${pid}/audit-keys`, { label: 'fetch', days: 1 })).data.token;
  const run = (env) => spawnSync('node', ['scripts/audit-fetch.mjs'], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 120000 });
  assert.match(run({ OQ_AUDIT_URL: 'http://example.org', OQ_AUDIT_KEY: t }).stderr, /only sent over https/);
  assert.match(run({ OQ_AUDIT_URL: app.base, OQ_AUDIT_KEY: 'nope' }).stderr, /does not look like an audit key/);
  const r = run({ OQ_AUDIT_URL: app.base, OQ_AUDIT_KEY: t });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.includes(t), false, 'the key is never printed');
  const dir = r.stdout.match(/Saved to (\S+):/)[1];
  try {
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'facts.json'), 'utf8')).length, 206);
    assert.equal(fs.readdirSync(path.join(dir, 'facts')).length, 206);
    assert.match(fs.readFileSync(path.join(dir, 'facts', fs.readdirSync(path.join(dir, 'facts'))[1]), 'utf8'), /## Statement/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
