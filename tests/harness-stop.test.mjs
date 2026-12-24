// Regression (24 December 2026): the test of simultaneous answers starts a server with six workers, and stopping it ended only the parent:
// each run of the tests left six idle PHP processes, 312 of them after four days.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
process.env.PHP_CLI_SERVER_WORKERS = '3';
const { startApp } = await import('./harness.mjs');

test('stopping a test server stops its workers', async () => {
  const app = await startApp();
  const list = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const pid = app.pid ?? list.find(([, parent]) => parent === process.pid)[0];
  const workers = list.filter(([, parent]) => parent === pid).map(([p]) => p);
  app.stop();
  assert.equal(workers.length, 3, 'the server has its workers');
  const alive = () => workers.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } });
  for (let i = 0; i < 50 && alive().length; i++) await new Promise((r) => setTimeout(r, 100));
  const left = alive();
  left.forEach((p) => process.kill(p));
  assert.deepEqual(left, [], 'no worker outlives its server');
});
