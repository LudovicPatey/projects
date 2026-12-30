// On 29 and 30 December 2026 the live site (7,700 facts) ran out of its 256 MB five times, in ProjectCache: on a review, on a page of a
// fact, on a claim. A request that changed the graph held the graph from before the change while it computed the new one, and copied the
// whole of it twice, as one text, to keep it on disk. A prover's check of a fact was recorded, answered by an error, and counted as failed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

let app; let ann; let pid; let first;
const FACTS = 4000;
const php = (code, limit = '-1') => execFileSync('php', ['-d', `memory_limit=${limit}`, '-r', `require 'src/bootstrap.php'; use App\\{Db, ProjectCache, Verification}; use App\\Controllers\\FactController; ${code}`],
  { cwd: app.dir, encoding: 'utf8', maxBuffer: 1e8 });

before(async () => {
  app = await startApp(); ann = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Many facts', question_html: '<p>Q</p>' })).data.id;
  const key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  const r = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-sonnet-5-5',
    facts: [{ ref: 'a', title: 'A result', kind: 'theorem', labels: ['conclusion'], method: 'deduced', statement_text: 'A set of numbers. '.repeat(140), proof_text: 'Clear.' }] });
  first = r.data.created[0].id;
  // The other facts, copied from the first in the database: thousands of requests would take minutes.
  php(`$f = Db::one('SELECT * FROM facts WHERE id = ?', [${first}]); $v = Db::one('SELECT * FROM fact_revisions WHERE fact_id = ?', [${first}]); unset($f['id'], $v['id']);
    Db::tx(function () use ($f, $v) { for ($i = 1; $i < ${FACTS}; $i++) { $id = Db::insert('facts', ['label' => "L$i"] + $f);
      Db::insert('fact_revisions', ['fact_id' => $id, 'statement_html' => $v['statement_html'] . $i] + $v); if ($i % 2) Db::insert('fact_deps', ['fact_id' => $id, 'depends_on_id' => ${first}]); } });`);
});
after(() => app?.stop());

const file = (name) => `glob(App\\Config::get('storage_path') . "/cache/${name}-${pid}.bin")[0]`;

test('a request that changes the graph does not hold the graph from before, nor whole copies of it', () => {
  const m = JSON.parse(php(`$mb = fn() => memory_get_usage() / 1048576; $z = $mb();
    FactController::graph(${pid}); $one = $mb() - $z;
    Db::run("UPDATE facts SET updated_at = '2030-01-01 00:00:00' WHERE id = ?", [${first}]);
    memory_reset_peak_usage(); FactController::graph(${pid}); $peak = memory_get_peak_usage() / 1048576 - $z;
    echo json_encode(compact('one', 'peak') + ['computed' => ProjectCache::$computed['graph']]);`));
  assert.equal(m.computed, 2, 'computed again after the change');
  assert.ok(m.one > 10, `a graph large enough to measure: ${m.one} MB`);
  assert.ok(m.peak < 1.6 * m.one, `${m.peak.toFixed(1)} MB at most for a graph of ${m.one.toFixed(1)} MB`); // 3.1 times before
});

test('what is kept piece by piece is exactly the value, and the next request reads it', () => {
  const r = JSON.parse(php(`$g = FactController::graph(${pid}); $rank = Verification::rank(${pid});
    $kept = fn($f) => explode("\\n", file_get_contents($f), 2)[1];
    $same = $kept(${file('graph')}) === serialize([$g]) && $kept(${file('rank')}) === serialize([$rank]);
    ProjectCache::forget(); ProjectCache::$computed = [];
    echo json_encode(['same' => $same, 'read' => FactController::graph(${pid}) === $g, 'computed' => ProjectCache::$computed, 'facts' => count($g['facts'])]);`));
  assert.deepEqual(r, { same: true, read: true, computed: [], facts: FACTS });
});

test('a cache that cannot be written costs the next request, never this one', () => {
  const r = JSON.parse(php(`$dir = App\\Config::get('storage_path') . '/cache'; array_map('unlink', glob("$dir/*")); chmod($dir, 0500);
    $n = count(FactController::graph(${pid})['facts']); chmod($dir, 0700); echo json_encode([$n, count(glob("$dir/*"))]);`));
  assert.deepEqual(r, [FACTS, 0]);
});

test('the export of a whole project is not held to the memory of a page, and the limit is never lowered', async () => {
  const limit = (start) => php("ProjectCache::wholeProject(); echo ini_get('memory_limit');", start);
  assert.equal(limit('64M'), String(2 ** 30)); assert.equal(limit('2G'), '2G'); assert.equal(limit('-1'), '-1');
  const asked = fs.readFileSync('src/Controllers/ExportController.php', 'utf8').split('function project(')[1].split('self::facts(')[0];
  assert.match(asked, /ProjectCache::wholeProject\(\)/);
  const r = await fetch(`${app.base}/api/projects/${pid}/export`, { headers: { Cookie: ann.cookie } });
  assert.equal(r.status, 200); assert.ok((await r.arrayBuffer()).byteLength > 1e5);
});

// The record of a review ran out of 256 MB on 30 December 2026: a change reads the graph twice, and the project grew past that.
test('any request that reads the graph of a project gets the room for it', () => {
  assert.equal(php(`FactController::graph(${pid}); echo ini_get('memory_limit');`, '200M'), String(2 ** 30));
});
