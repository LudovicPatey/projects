// Several answers of a lead at the same time: the board was read before the transaction that wrote it, so that one answer erased the
// routes of another and both were told "ok". A server with several workers, since the usual test server answers one request at a time.
import assert from 'node:assert/strict';
import { test } from 'node:test';
process.env.PHP_CLI_SERVER_WORKERS = '6';
const { startApp } = await import('./harness.mjs');

test('answers sent together never erase each other\'s routes silently', async () => {
  const app = await startApp();
  try {
    const ann = await app.signIn('0000-0002-1825-0097');
    const pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Race', question_html: '<p>Q</p>' })).data.id;
    const key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
    const cid = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, {})).data.id;
    const round = (await app.call(key, 'POST', `/api/prover/campaigns/${cid}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-5', client_name: 'mac' })).data.round;
    const kept = [];
    for (let k = 0; k < 6; k++) {
      const names = [0, 1, 2, 3, 4, 5].map((i) => `Route ${k}-${i}`);
      const r = await Promise.all(names.map((name) => app.call(key, 'POST', `/api/prover/rounds/${round.id}/lead`, { summary: 'S.', guidance: 'G.', lanes: [{ title: 'A', task: 'T.' }], routes: [{ id: null, name, status: 'secondary', lanes: [] }] })));
      r.forEach((x, i) => { if (x.status === 200) kept.push(names[i]); });
    }
    assert.ok(kept.length >= 6, `${kept.length} answers accepted`);
    const board = (await app.call(key, 'GET', `/api/prover/campaigns/${cid}`)).data.guidance.routes.map((x) => x.name);
    assert.deepEqual(kept.filter((n) => !board.includes(n)), [], 'an answer that was accepted is on the board');
  } finally { app.stop(); }
});
