// On 15 December 2026 every answer a client sent to the live site ended in an HTTP 500 that left no trace in the journal: an error PHP
// cannot catch, such as exhausted memory, skips the handler that records the others. Its tasks stayed "running" and their work was lost.
// Such an error is now recorded too, with the memory the request used.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

let app;
before(async () => { app = await startApp(); });
after(() => app?.stop());

test('a request that runs out of memory leaves its error in the journal, even inside a transaction', () => {
  // A script loaded like public/index.php, as a request to the answer of a task, which dies of exhausted memory in a transaction.
  const script = path.join(app.dir, 'public', 'die.php');
  fs.writeFileSync(script, `<?php
declare(strict_types=1);
require __DIR__ . '/../src/bootstrap.php';
App\\FatalLog::register();
$_SERVER['REQUEST_METHOD'] = 'POST'; $_SERVER['REQUEST_URI'] = '/api/ai/tasks/7/answer';
App\\Db::pdo()->beginTransaction();
App\\Db::run("INSERT INTO journal (project_id, action, item_type, item_id, actor_kind, data_json, created_at) VALUES (NULL, 'lost', NULL, NULL, 'human', '{}', '2026-12-15 00:00:00')");
$keep = [];
while (true) $keep[] = str_repeat('x', 1 << 20);
`);
  try { execFileSync('php', ['-d', 'memory_limit=64M', script], { cwd: app.dir, stdio: 'pipe' }); assert.fail('the script should die'); } catch (e) { assert.notEqual(e.status, 0); }
  const rows = JSON.parse(execFileSync('php', ['-r', `$p = new PDO('sqlite:storage/t.sqlite'); echo json_encode($p->query("SELECT action, data_json FROM journal WHERE action IN ('error', 'lost')")->fetchAll(PDO::FETCH_ASSOC));`], { cwd: app.dir, encoding: 'utf8' }));
  assert.deepEqual(rows.map((r) => r.action), ['error'], 'the report is kept, and the request\'s own writes are not');
  const d = JSON.parse(rows[0].data_json);
  assert.match(d.error, /^Fatal: Allowed memory size of \d+ bytes exhausted/);
  assert.equal(d.path, '/api/ai/tasks/7/answer'); assert.equal(d.method, 'POST'); assert.equal(d.limit, '64M');
  assert.match(d.at, /^die\.php:\d+$/); assert.ok(d.peak_mb >= 60, `peak ${d.peak_mb}`);
});
