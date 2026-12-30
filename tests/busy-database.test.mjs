// On 30 December 2026, with two computers at work, some sixteen requests in a row to the live site failed within seconds: the database
// refused the connections. Each was an "Internal server error" at once, and the journal, which is in that database, had no trace of it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

let app; let ann; let pid;
const php = (code) => execFileSync('php', ['-r', `require 'src/bootstrap.php'; use App\\{Config, Db, HttpError, Journal, ProjectCache}; ${code}`], { cwd: app.dir, encoding: 'utf8' });
// A server of MySQL that says "Too many connections" (error 1040) to the first $busy connections, then hangs up on the next one.
const mysql = `$s = stream_socket_server('tcp://127.0.0.1:0'); $port = (int)substr(strrchr(stream_socket_get_name($s, false), ':'), 1);
  if (($child = pcntl_fork()) === 0) { while ($c = @stream_socket_accept($s, 20)) { $m = "\\xff" . pack('v', $error) . "User 'crp' has too many connections"; fwrite($c, substr(pack('V', strlen($m)), 0, 3) . "\\0" . $m); fclose($c); echo '.'; } exit; }
  fclose($s); $set = new ReflectionProperty(Config::class, 'c'); $all = $set->getValue(); $all['db'] = ['dsn' => "mysql:host=127.0.0.1;port=$port;dbname=x", 'user' => 'crp', 'password' => 'secret'] + $all['db']; $set->setValue(null, $all);
  $t = microtime(true); try { Db::pdo(); $r = null; } catch (Throwable $e) { $r = $e; } $t = microtime(true) - $t; usleep(100000); posix_kill($child, 9); pcntl_wait($st);`;

before(async () => { app = await startApp(); ann = await app.signIn('0000-0002-1825-0097'); pid = (await app.call(ann, 'POST', '/api/projects', { title: 'P', question_html: '<p>Q</p>' })).data.id; });
after(() => app?.stop());

test('a busy database is asked again for about two seconds, then the answer says to try again, and the error is kept without names', () => {
  const out = php(`$error = 1040; ${mysql} echo json_encode([get_class($r), $r->status ?? null, $t > 2, Journal::unrecordedErrors()]);`);
  assert.equal(out.split('[')[0], '....', 'four tries');
  const [cls, status, waited, errors] = JSON.parse(out.slice(out.indexOf('[')));
  assert.deepEqual([cls, status, waited], ['App\\HttpError', 503, true]);
  assert.equal(errors.length, 1); assert.match(errors[0].error, /refused the connection \(1040\)/); assert.match(errors[0].at, /^\d{4}-/);
  assert.doesNotMatch(JSON.stringify(errors), /crp|secret/);
});

test('a wrong password is no busy database: it is not tried again', () => {
  const out = php(`$error = 1045; ${mysql} echo json_encode([get_class($r)]);`);
  assert.equal(out, '.["PDOException"]', 'one try');
});

test('an error the journal cannot take is kept for the audit, the last hundred only', async () => {
  const dir = php("echo Config::get('storage_path');"); fs.rmSync(path.join(dir, 'errors-not-recorded.jsonl'), { force: true });
  php(`Db::run('ALTER TABLE journal RENAME TO away'); Journal::event('update', null, ['error' => 'no']); Journal::event('error', null, ['error' => 'boom', 'trace' => 'long']); Db::run('ALTER TABLE away RENAME TO journal');`);
  const key = (await app.call(ann, 'POST', `/api/projects/${pid}/audit-keys`, { name: 'k', days: 1 })).data.token;
  const health = async () => (await fetch(`${app.base}/api/audit/health`, { headers: { Authorization: `Bearer ${key}` } })).json();
  const one = (await health()).errors_not_recorded;
  assert.equal(one.length, 1); assert.equal(one[0].error, 'boom'); assert.equal(one[0].trace, undefined);
  php("for ($i = 0; $i < 120; $i++) Journal::unrecorded(['error' => \"e$i\"]);");
  const many = (await health()).errors_not_recorded;
  assert.equal(many.length, 100); assert.equal(many.at(-1).error, 'e119');
});
