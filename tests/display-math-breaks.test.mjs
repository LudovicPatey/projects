// Regression (live, Hindman project, 8 December 2026): fact 1993 and 15 other facts Danus sent showed their displayed formulas as raw
// LaTeX, "\[ c_K(n)=\min\{...". Their text wrote a display over several lines, and each line break became a <br> inside \[...\]:
// KaTeX reads a formula only within one piece of text, so none of them was drawn. The same facts named others as @{fact:<Danus id>},
// which stayed as written instead of becoming links. And the plain text given back to agents doubled each line break, so a text
// sent back would have cut its displays into paragraphs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp, legacyDanus } from './harness.mjs';

let app; let key; let ann; let pid;
const A = '449240a6fa714e5c', B = '0b6c7e2d9a1f3e55';
const DISPLAYS = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g;

before(async () => {
  app = await startApp(); ann = await app.signIn('0000-0002-1825-0097');
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Displays', question_html: '<p>Q</p>' })).data.id;
});
after(() => app?.stop());

const php = (code) => {
  const r = spawnSync('php', ['-r', `require 'src/bootstrap.php'; use App\\{Db, Sanitizer}; use App\\Controllers\\FactController; ${code}`], { cwd: app.dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return JSON.parse(r.stdout);
};
const unbroken = (html) => {
  const spans = [...html.matchAll(DISPLAYS)].map((m) => m[0]);
  assert.ok(spans.length, html);
  for (const s of spans) assert.doesNotMatch(s, /<br|<\/?p>/, `a display cut by markup: ${s}`);
};

test('a display written over several lines stays one formula, and @{fact:<Danus id>} becomes a link', async () => {
  const first = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { ai_model: 'gpt-6.2-sol', facts: legacyDanus([
    { fact_id: A, statement: 'Countable normalization holds.', proof: 'P.' }]) });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const a = first.data.created[0].id;
  const r = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { ai_model: 'gpt-6.2-sol', facts: legacyDanus([
    { fact_id: B, statement: 'Put\n\\[\nc_K(n)=\\min\\{s:x<n\\},\\quad\nn^*(s)=0.\n\\]\nThen\n\n\\[\n\nT(D)=|D|\n\n\\]\n\nand $$a\nb$$ hold.',
      proof: `By the construction of fact @{fact:${A}} and of @{fact:danus:${A}}.`, predecessors: [A] }]) });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = (await app.call(ann, 'GET', `/api/facts/${r.data.created[0].id}`)).data;
  unbroken(f.statement_html);
  assert.match(f.statement_html, /c_K\(n\)=\\min\\\{s:x&lt;n\\\},\\quad\nn\^\*\(s\)=0\./, 'the formula as written, escaped once');
  assert.match(f.statement_html, /<p>Put<br>\n\\\[/, 'the text around it keeps its line breaks');
  assert.doesNotMatch(f.proof_html, /@\{fact:/, f.proof_html);
  assert.equal([...f.proof_html.matchAll(new RegExp(`data-type="fact" data-id="${a}"`, 'g'))].length, 2, f.proof_html);
  assert.match(f.statement_text, /Put\n\\\[\nc_K/, 'one line break given back for one line break');
});

test('displays and Danus references already stored that way are repaired once', async () => {
  const a = (await app.call(ann, 'GET', `/api/projects/${pid}/facts`)).data.facts.find((x) => x.external_id === A).id;
  const out = php(`
    $r = Db::one("SELECT r.id FROM facts f JOIN fact_revisions r ON r.fact_id = f.id AND r.revision_no = f.current_revision WHERE f.external_id = ?", ['${B}']);
    Db::update('fact_revisions', ['statement_html' => "<p>Put<br>\\n\\\\[<br>\\nx&lt;y,\\\\quad<br>\\nz.<br>\\n\\\\]<br>\\nThen \\\\(a\\\\).</p>",
      'proof_html' => '<p>By fact @{fact:${A}} and @{fact:danus:${A}}, and @{fact:ffffffffffffffff}.</p>'], 'id = :id', ['id' => $r['id']]);
    $n = Sanitizer::repairDisplayMath(); $m = FactController::relinkPlainDanusIds();
    $h = Db::one('SELECT statement_html, proof_html FROM fact_revisions WHERE id = ?', [$r['id']]);
    echo json_encode([$n, $m, $h['statement_html'], $h['proof_html'], Sanitizer::repairDisplayMath(), FactController::relinkPlainDanusIds()]);`);
  const [n, m, statement, proof, again, again2] = out;
  assert.equal(n, 1); assert.equal(m, 1);
  assert.equal(statement, '<p>Put<br>\n\\[\nx&lt;y,\\quad\nz.\n\\]<br>\nThen \\(a\\).</p>');
  assert.equal([...proof.matchAll(new RegExp(`data-type="fact" data-id="${a}"`, 'g'))].length, 2, proof);
  assert.match(proof, /@\{fact:ffffffffffffffff\}/, 'an id the project does not know stays as written');
  assert.deepEqual([again, again2], [0, 0], 'idempotent');
});
