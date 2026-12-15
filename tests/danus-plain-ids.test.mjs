// Regression (live, Hindman project, 3 December 2026): facts sent by Danus on 1 and 2 December, before Danus ids were linked, still
// named other facts by their Danus id in plain text ("by fact e83b8ff950094ccf(2)", fact 1836), which reads as a fact outside the
// project, though that fact was in it (1834). Two ids named Danus copies of platform facts that were replaced since ("hypotheses (H1)
// and (H2) of fact 3a00d14eda525f64" in 1833, a copy of 1713): the project never knew them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp, legacyDanus } from './harness.mjs';

let app; let key; let pid;
const A = 'e83b8ff950094ccf', B = '4ffa63fe9717c8d5', C = '9a8732bd1450a48e', COPY = '3a00d14eda525f64', LOST = '265e932d856f5cfb';

before(async () => {
  app = await startApp(); const ann = await app.signIn('0000-0002-1825-0097');
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Plain ids', question_html: '<p>Q</p>' })).data.id;
});
after(() => app?.stop());

const php = (code) => {
  const r = spawnSync('php', ['-r', `require 'src/bootstrap.php'; use App\\Db; use App\\Controllers\\FactController; ${code}`], { cwd: app.dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return JSON.parse(r.stdout);
};

test('plain Danus ids of older facts become links: the fact named, or the one dependency the text names nowhere', async () => {
  const native = (title, statement) => ({ ref: title, title, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: statement, proof_text: 'P.' });
  const plat = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-6.2-sol', facts: [
    native('Conditional adaptation', 'Under (H1) and (H2), every full-match computes the jump.'),
    native('Towsner tree', 'Every level of a Towsner tree has a matching block sequence.'),
    native('Low basis', 'Every infinite computable binary tree has a low path.')] });
  assert.equal(plat.status, 201, JSON.stringify(plat.data));
  const [cond, tree, low] = plat.data.created.map((x) => x.id);
  const d = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { ai_model: 'claude-fable-5-2', facts: legacyDanus([
    { fact_id: A, statement: 'Towsner sequences exist with $D$-computable levels.', proof: 'Q.' },
    { fact_id: B, statement: 'A far-additive colouring is convergent.', proof: 'R.', predecessors: [String(cond)] },
    { fact_id: C, statement: 'Every Towsner sequence has a low path through its tree.', proof: 'S.', predecessors: [A, String(tree), String(low)] }]) });
  assert.equal(d.status, 201, JSON.stringify(d.data));
  const id = Object.fromEntries(d.data.created.map((x) => [x.external_id ?? x.ref, x.id]));
  // As stored before the links: plain ids.
  const out = php(`
    $b = Db::one("SELECT r.id FROM facts f JOIN fact_revisions r ON r.fact_id = f.id AND r.revision_no = f.current_revision WHERE f.external_id = ?", ['${B}']);
    Db::update('fact_revisions', ['proof_html' => '<p>Under hypotheses (H1) and (H2) of fact ${COPY}, it converges.</p>'], 'id = :id', ['id' => $b['id']]);
    $c = Db::one("SELECT r.id FROM facts f JOIN fact_revisions r ON r.fact_id = f.id AND r.revision_no = f.current_revision WHERE f.external_id = ?", ['${C}']);
    Db::update('fact_revisions', ['proof_html' => '<p>By fact ${A}(2), in the sense of fact ${LOST}, and $\\\\mathrm{FIN}$.</p>'], 'id = :id', ['id' => $c['id']]);
    $n = FactController::relinkPlainDanusIds();
    $get = fn($e) => Db::value("SELECT r.proof_html FROM facts f JOIN fact_revisions r ON r.fact_id = f.id AND r.revision_no = f.current_revision WHERE f.external_id = ?", [$e]);
    echo json_encode([$n, $get('${B}'), $get('${C}'), FactController::relinkPlainDanusIds()]);`);
  const [n, b, c, again] = out;
  assert.equal(n, 2);
  const A_ID = d.data.created.find((x) => x.external_id === A || x.ref === A)?.id;
  assert.match(b, new RegExp(`data-type="fact" data-id="${cond}"`), 'the copy of a replaced platform fact: its only dependency');
  assert.ok(!b.includes(COPY), b);
  assert.match(c, new RegExp(`data-type="fact" data-id="${A_ID}"`), 'an id the project knows');
  assert.ok(c.includes(LOST), 'two dependencies named nowhere: which one is meant is not guessed');
  assert.ok(c.includes('$\\mathrm{FIN}$'), c);
  assert.equal(again, 0, 'idempotent');
  void id;
});
