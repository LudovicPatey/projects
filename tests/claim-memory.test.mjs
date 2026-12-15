// On 15 December 2026 every claim of a task on the Hindman project (5,111 facts) ran out of the live site's 256 MB after marking the task
// running: the client never got the task, which stayed "running" until its lease ended. Each task's data lists the project's 500 newest
// facts, and the server turned the statement and proof of every fact into text to keep those 500. It now reads only those 500.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097';
let app; let ann; let key; let pid; let ids = [];

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Many facts', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  const bib = (await app.call(ann, 'POST', `/api/projects/${pid}/bib`, { fields: { title: 'Finite sums', author: 'Hindman, N.', year: '1974' }, cite_key: 'h74' })).data.created[0];
  for (let b = 0; b < 4; b++) {
    const facts = Array.from({ length: 130 }, (_, i) => ({ ref: `f${b}-${i}`, title: `Fact ${b}-${i}`, kind: 'theorem', labels: ['conclusion'], method: 'extracted',
      statement_text: `Statement ${b}-${i}.`, sources: [{ type: 'bib', id: bib, quote: `Theorem ${b}.${i}`, covers: 'statement' }] }));
    const r = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-sonnet-5-5', facts });
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.data).slice(0, 300));
    ids.push(...r.data.created.map((x) => x.id));
  }
});
after(() => app?.stop());

test('a claim reads the texts of the 500 facts its task lists, not of every fact of the project', async () => {
  const newest = Math.max(...ids);
  const asked = await app.call(ann, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'source_check', source_type: 'fact', source_id: newest });
  assert.ok([200, 201].includes(asked.status), JSON.stringify(asked.data));
  const r = await fetch(`${app.base}/api/ai/tasks/claim`, { method: 'POST', headers: { Authorization: `Bearer ${key.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'c', ai_model: 'claude-opus-5-5', project_id: pid, kinds: ['source_check'], features: ['procedures'], capabilities: ['web_search', 'document'] }) });
  const t = (await r.json()).task;
  assert.ok(t, 'claimed');
  assert.equal(t.context.facts.length, 500);
  assert.deepEqual(t.context.facts.map((f) => f.id), [...ids].sort((a, b) => b - a).slice(0, 500), 'the 500 newest, newest first');
  assert.equal(t.context.facts[0].statement, `Statement 3-129.`);
  const texts = Number(/texts;desc="(\d+) facts"/.exec(r.headers.get('server-timing'))?.[1]);
  assert.equal(texts, 500, `texts read: ${r.headers.get('server-timing')}`);
});
