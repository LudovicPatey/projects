// Asked on 22 December 2026: the site lists the features and the fixes of each version of the client.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { CLIENT_VERSIONS, filterVersions } from '../public/assets/js/client-changelog.js';

globalThis.location = { hash: '' };
globalThis.window = { addEventListener() {} }; globalThis.document = { addEventListener() {} };
globalThis.Vue = { reactive: (x) => x, computed: (f) => ({ value: f() }) };
const { parseRoute } = await import('../public/assets/js/store.js');

const number = (v) => v.split('.').map(Number).reduce((a, b) => a * 1000 + b, 0);

test('the version of the client has its entry, and it is the first one', () => {
  const version = fs.readFileSync('client/oq.py', 'utf8').match(/^VERSION = "([\d.]+)"/m)[1];
  assert.equal(CLIENT_VERSIONS[0].version, version, 'add the new version to public/assets/js/client-changelog.js');
});

test('versions go down, each with a date and something to say', () => {
  CLIENT_VERSIONS.forEach((v, i) => {
    assert.match(v.version, /^\d+\.\d+\.\d+$/); assert.ok(!Number.isNaN(Date.parse(v.date)), v.version);
    assert.ok(v.new.length + v.fixed.length > 0, v.version);
    for (const x of [...v.new, ...v.fixed]) { assert.match(x, /[.!?]$/, `${v.version}: ${x}`); assert.equal(x.split('**').length % 2, 1, `${v.version}: ${x}`); }
    const next = CLIENT_VERSIONS[i + 1];
    if (next) { assert.ok(number(v.version) > number(next.version), v.version); assert.ok(v.date >= next.date, v.version); }
  });
});

// Seen on 30 December 2026: the page draws bold only, so the commands of 1.27.5 showed their backticks.
test('no line uses a mark the page would show as it is', () => {
  for (const v of CLIENT_VERSIONS) for (const x of [v.title || '', ...v.new, ...v.fixed]) assert.ok(!x.includes('`'), `${v.version}: ${x}`);
});

test('the list has its own address, beside the Client page', () => {
  globalThis.location = { hash: '#/client/versions' };
  assert.deepEqual([parseRoute().name, parseRoute().view], ['client', 'versions']);
  globalThis.location.hash = '#/client';
  assert.equal(parseRoute().view, null);
});

test('the filters keep the lines that match, and whole versions named in the search', () => {
  const list = [{ version: '2.0.1', date: '2026-01-02', title: 'Blue', new: ['A red thing.'], fixed: ['Green failed.'] }, { version: '2.0.0', date: '2026-01-01', new: [], fixed: ['Red failed.'] }];
  assert.deepEqual(filterVersions(list, { query: 'RED' }).map((v) => [v.version, v.new, v.fixed]), [['2.0.1', ['A red thing.'], []], ['2.0.0', [], ['Red failed.']]]);
  assert.deepEqual(filterVersions(list, { kind: 'new' }).map((v) => v.version), ['2.0.1']);
  assert.equal(filterVersions(list, { query: '2.0.1' })[0].fixed.length, 1);
  assert.equal(filterVersions(list, { query: 'blue' })[0].new.length, 1);
  assert.deepEqual(filterVersions(list, { query: 'none' }), []);
});
