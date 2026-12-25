// The facts a proof search finds are linked to its question by the platform. The client linked them only when a search started from the
// app stopped: a search under way showed none, and one started from the command line never linked any (live Hindman, 25 December 2026).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097';
let app; let ann; let key; let pid; let qid; let other; let cid; let round; const ids = [];

const php = (code) => execFileSync('php', ['-r', `require 'src/bootstrap.php'; ${code}`], { cwd: app.dir, encoding: 'utf8' });
const links = async (q = qid) => (await app.call(ann, 'GET', `/api/questions/${q}`)).data.links.filter((l) => l.target_type === 'fact');
const found = async (n) => (await app.call(key, 'POST', `/api/prover/rounds/${round.id}/facts`, { title: `Step ${n}`, kind: 'lemma', statement: `S ${n}.`, proof: 'By hand.',
  verifier: { model: 'gpt-5.6-sol', report: 'Fine.' } })).data.id;

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Found', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Does it hold?' })).data.id;
  other = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Another one?' })).data.id;
  cid = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: qid })).data.id;
  const claim = async () => (await app.call(key, 'POST', `/api/prover/campaigns/${cid}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-6', client_name: 'mac' })).data.round;
  const lead = await claim();
  await app.call(key, 'POST', `/api/prover/rounds/${lead.id}/lead`, { summary: 's', elaboration: 'e', guidance: 'g', lanes: [{ title: 'L', task: 'T' }] });
  await app.call(key, 'POST', `/api/prover/rounds/${lead.id}/finish`, { seconds: 1 });
  round = await claim();
  assert.equal(round.kind, 'worker');
});
after(() => app?.stop());

test('a fact is linked to its question as it is recorded, while the search runs, as found by AI', async () => {
  ids.push(await found(1), await found(2), await found(3));
  const l = await links();
  assert.deepEqual(l.map((x) => x.target_id), ids);
  assert.ok(l.every((x) => x.ai_model === 'claude-opus-5-6'));
  assert.deepEqual(await links(other), [], 'only the question the search works on');
  // The client links them again when its search stops: nothing is doubled.
  assert.equal((await app.call(key, 'POST', `/api/questions/${qid}/links`, { target_type: 'fact', target_id: ids[0], ai_model: 'claude-opus-5-6' })).status, 200);
  assert.equal((await links()).length, 3);
});

test('a link a member removed is not made again by a client, only by a member', async () => {
  const l = (await links()).find((x) => x.target_id === ids[1]);
  assert.equal((await app.call(ann, 'DELETE', `/api/question-links/${l.id}`)).status, 200);
  assert.equal((await app.call(key, 'POST', `/api/questions/${qid}/links`, { target_type: 'fact', target_id: ids[1], ai_model: 'claude-opus-5-6' })).status, 200);
  assert.deepEqual((await links()).map((x) => x.target_id), [ids[0], ids[2]]);
  assert.equal(php('echo App\\FoundFacts::backfill();'), '0', 'nor by the update');
  assert.equal((await app.call(ann, 'POST', `/api/questions/${qid}/links`, { target_type: 'fact', target_id: ids[1] })).status, 201);
  const again = (await links()).find((x) => x.target_id === ids[1]);
  assert.equal(again.ai_model, null, 'the member chose it');
  await app.call(ann, 'DELETE', `/api/question-links/${again.id}`);
});

test('the update links the facts of earlier searches, once, and leaves out deleted facts and questions', async () => {
  const gone = await found(4);
  // Links that were never made: taken away without a trace in the journal, as if the search had come from the command line.
  php(`App\\Db::pdo()->exec("DELETE FROM question_links"); App\\Db::pdo()->exec("UPDATE facts SET deleted_at = created_at WHERE id = ${gone}");`);
  // A search on several questions links its facts to each; a deleted question takes none.
  php(`App\\Db::pdo()->exec("UPDATE prover_campaigns SET question_ids_json = '[${qid},${other}]' WHERE id = ${cid}");`);
  assert.equal(php('echo App\\FoundFacts::backfill();'), '5');
  assert.deepEqual((await links()).map((x) => x.target_id), [ids[0], ids[2]], 'not the one a member removed');
  assert.deepEqual((await links(other)).map((x) => x.target_id), ids);
  const f = (await app.call(ann, 'GET', `/api/facts/${ids[0]}`)).data;
  const l = (await links())[0];
  assert.equal(l.created_at, f.created_at, 'dated as the fact'); assert.equal(l.ai_model, 'claude-opus-5-6');
  assert.equal(php('echo App\\FoundFacts::backfill();'), '0', 'running it again adds nothing');
  php(`App\\Db::pdo()->exec("DELETE FROM question_links"); App\\Db::pdo()->exec("UPDATE open_questions SET deleted_at = created_at WHERE id = ${other}");`);
  assert.equal(php('echo App\\FoundFacts::backfill();'), '2');
});

test('a full database update makes the missing links, and thousands of facts stay quick', async () => {
  php(`App\\Db::pdo()->exec("DELETE FROM question_links"); App\\Db::install();`);
  assert.deepEqual((await links()).map((x) => x.target_id), [ids[0], ids[2]]);
  php(`$f = App\\Db::one('SELECT * FROM facts WHERE id = ${ids[0]}'); unset($f['id']); App\\Db::tx(function () use ($f) { for ($i = 0; $i < 3000; $i++) App\\Db::insert('facts', ['label' => "x$i", 'external_id' => 'prover-r${round.id}-' . (100 + $i)] + $f); });`);
  const t = Date.now();
  assert.equal(php('echo App\\FoundFacts::backfill();'), '3000');
  assert.ok(Date.now() - t < 20000);
});
