import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { api } from '../public/assets/js/api.js';

// Opening a small page used to require every screen and all the help articles.
test('the initial module graph excludes unrelated pages and the full help text', () => {
  const modules = new Set();
  function visit(url) {
    if (modules.has(url.href)) return;
    modules.add(url.href);
    const source = fs.readFileSync(url, 'utf8');
    for (const [, path] of source.matchAll(/^(?:import|export) .*?from ['"](\.\.?\/[^'"]+)['"]/gm)) visit(new URL(path, url));
  }
  visit(new URL('../public/assets/js/main.js', import.meta.url));
  assert.ok(modules.size > 5);
  for (const file of modules) assert.doesNotMatch(file, /\/(?:views\/(?:facts|questions|admin|ai|bib|files|conversations)|help\/content)\.js$/);
});

// Simultaneous components can ask for the same resource. Sharing an answer across
// a write, or letting one component edit another's rows, would be incorrect.
test('only concurrent GETs share a request, with isolated results and invalidation on writes and failure', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', (url, opts) => new Promise(resolve => requests.push({url, opts, resolve})));
  const get = () => api.get('api/projects');
  const first = get(), second = get();
  assert.equal(requests.length, 1);
  const write = api.post('api/projects', {}), during = get();
  assert.equal(requests.length, 3);
  const finish = (i, status = 200) => requests[i].resolve(Response.json({items: [{i}]}, {status}));
  finish(1); await write;
  const after = get();
  assert.equal(requests.length, 4);
  finish(0); finish(2);
  const a = await first;
  a.items[0].i = 10;
  assert.equal((await second).items[0].i, 0);
  assert.equal((await during).items[0].i, 2);
  const again = get();
  assert.equal(requests.length, 4);
  finish(3, 403);
  await Promise.all([assert.rejects(after, {status: 403}), assert.rejects(again, {status: 403})]);
  const retry = get(); finish(4);
  assert.equal((await retry).items[0].i, 4);
  const fresh = get(); finish(5);
  assert.equal((await fresh).items[0].i, 5);
});
