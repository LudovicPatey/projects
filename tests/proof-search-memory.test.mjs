// A proof search reads every fact with its proof (GET /api/projects/{id}/proving-context, and the claim of a "derive" task). On the
// Hindman project, 5,111 facts, that list went past the live site's 256 MB once claims had been fixed (15 December 2026): it was built
// whole, from the texts of every fact held at once. It is now read 250 facts at a time and streamed, with the same JSON.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097';
const FACTS = 1000; const PROOF = 20000; // 20 MB of proofs
let app; let ann; let key; let pid;

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Large', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  for (let b = 0; b < FACTS / 100; b++) {
    const facts = Array.from({ length: 100 }, (_, i) => ({ ref: `f${b}-${i}`, title: `Fact ${b}-${i}`, kind: 'lemma', labels: ['conclusion'], method: 'deduced',
      statement_text: `Statement ${b}-${i}.`, proof_text: `Proof ${b}-${i}. ` + 'Step. '.repeat(PROOF / 6) }));
    const r = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-sonnet-5-5', facts });
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.data).slice(0, 300));
  }
}, { timeout: 600000 });
after(() => app?.stop());

// The same app served under a 64 MB memory limit: the facts' proofs alone are 20 MB, and held whole they took 80 MB and more.
const tight = async (fn) => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn('php', ['-d', 'memory_limit=64M', '-S', `127.0.0.1:${port}`, '-t', 'public', 'bin/dev-router.php'], { cwd: app.dir, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    return await fn(`http://127.0.0.1:${port}`);
  } finally { server.kill(); }
};

test('a proof search gets every fact with its proof within 64 MB, as the same JSON as before', async () => {
  const whole = await app.call(key, 'GET', `/api/projects/${pid}/proving-context`);
  assert.equal(whole.status, 200);
  await tight(async (base) => {
    const r = await fetch(`${base}/api/projects/${pid}/proving-context`, { headers: { Authorization: `Bearer ${key.token}` } });
    const text = await r.text();
    assert.equal(r.status, 200, text.slice(0, 300));
    const data = JSON.parse(text);
    assert.equal(data.facts.length, FACTS);
    assert.ok(data.facts.every((f) => f.proof.length >= PROOF), 'every proof, whole');
    assert.deepEqual(data, whole.data, 'the same answer');
  });
});

test('a proof search task is claimed within 64 MB, with every fact and its proof', async () => {
  const asked = await app.call(key, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'derive', prompt_text: 'Search.' });
  assert.ok([200, 201].includes(asked.status), JSON.stringify(asked.data));
  await tight(async (base) => {
    const r = await fetch(`${base}/api/ai/tasks/claim`, { method: 'POST', headers: { Authorization: `Bearer ${key.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'c', ai_model: 'claude-opus-5-5', project_id: pid, task_id: asked.data.id, kinds: ['derive'], features: ['procedures'] }) });
    const text = await r.text();
    assert.equal(r.status, 200, text.slice(0, 300));
    const t = JSON.parse(text).task;
    assert.ok(t, text.slice(0, 300));
    assert.equal(t.context.facts.length, FACTS);
    assert.ok(t.context.facts.every((f) => f.proof.length >= PROOF && 'usable' in f && !('original_statement' in f)));
  });
});

test('the proof search\'s request answers the same list over HTTP', async () => {
  const r = await app.call(key, 'GET', `/api/projects/${pid}/proving-context`);
  assert.equal(r.status, 200);
  assert.equal(r.data.facts.length, FACTS);
  assert.equal(r.data.facts[0].statement, 'Statement 0-0.');
});
