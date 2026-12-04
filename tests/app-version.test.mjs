// A tab opened before a deployment kept running the code it had loaded: the facts drawn from a PDF were online, but the Files page
// of an open tab did not show them until the user reloaded, and even a reload could reuse scripts the browser guessed were fresh.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { versionWatch } from '../public/assets/js/app-version.js';

test('an open tab learns that the site changed since it loaded, and only then', async () => {
  const answers = ['v1', null, 'v1', new Error('offline'), 'v2', 'v1'];
  const check = versionWatch(async () => { const a = answers.shift(); if (a instanceof Error) throw a; return a; });
  assert.equal(await check(), false, 'the first version is the one the tab runs');
  assert.equal(await check(), false, 'an empty answer changes nothing');
  assert.equal(await check(), false, 'the same version');
  assert.equal(await check(), false, 'a failed request is not a new version');
  assert.equal(await check(), true, 'another version');
  assert.equal(await check(), false, 'back to the version the tab runs');
  const late = versionWatch(async () => { throw new Error('offline'); });
  assert.equal(await late(), false, 'a failed first request sets no version');
});

test('scripts and styles are checked with the server on every load, so that a reload runs the new code', () => {
  const ht = fs.readFileSync('public/.htaccess', 'utf8');
  assert.match(ht, /<FilesMatch "\\\.\(js\|mjs\|css\|html\)\$">\s*Header set Cache-Control "no-cache"/);
});

let app;
before(async () => { app = await startApp(); });
after(() => app?.stop());

test('the server names its version, which changes when a page or an asset is deployed', async () => {
  const v = async () => (await (await fetch(app.base + '/api/app-version')).json()).version;
  const a = await v();
  assert.match(a, /^[0-9a-f]{16}$/, 'answers without signing in');
  assert.equal(await v(), a, 'stable between deployments');
  const file = path.join(app.dir, 'public/assets/js/app-version.js');
  fs.appendFileSync(file, '\n// deployed again\n');
  const b = await v();
  assert.notEqual(b, a, 'an uploaded asset changes it');
  const t = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(app.dir, 'public/app.html'), t, t);
  assert.notEqual(await v(), b, 'so does the page');
});
