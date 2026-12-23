// Regression (live, 23 December 2026): the proofs of facts 12384 and 12391 name a claim (**), then use it twice on one line, "the a of
// (**) is >= s(n). Both sets in (**) equal K". The text between the two labels was read as bold, and the labels were lost: readers,
// and the AIs given the plain text, saw "the a of () is". The page of the AI client had the same rule.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

let app; let ann; let pid;
before(async () => {
  app = await startApp(); ann = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Labels', question_html: '<p>Q</p>' })).data.id;
});
after(() => app?.stop());
const php = (code) => {
  const r = spawnSync('php', ['-r', `require 'src/bootstrap.php'; use App\\{Db, Sanitizer}; ${code}`], { cwd: app.dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return JSON.parse(r.stdout);
};
const html = (texts) => php(`echo json_encode(array_map(fn($t) => Sanitizer::textToHtml($t, ${pid}), json_decode(${JSON.stringify(JSON.stringify(texts)).replaceAll('$', '\\$')}, true)));`);
const KEPT = ['the $a$ of (**) is $x^*$. Both sets in (**) equal $K$.', 'By (*) and then by (*), done.', 'By (***), then (***).', 'a * b * c, and 2 ** 3 ** 4'];

test('the labels (*) and (**) of a proof are not marks of emphasis', () => {
  const [a, b, c, d, bold, mixed] = html([...KEPT, '**Step 1.** By *Claim (a)*, **(b)** holds.', 'By (**) a **strong** word, and (**) again.']);
  assert.deepEqual([a, b, c, d], KEPT.map((t) => `<p>${t}</p>`));
  assert.equal(bold, '<p><strong>Step 1.</strong> By <em>Claim (a)</em>, <strong>(b)</strong> holds.</p>');
  assert.equal(mixed, '<p>By (**) a <strong>strong</strong> word, and (**) again.</p>');
});

test('labels already lost in stored text come back, once, and nothing else changes', async () => {
  const q = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'F', statement_html: '<p>S</p>' })).data;
  assert.ok(q.id, JSON.stringify(q));
  const stored = '<p>the $a$ of (<strong>) is $x^*$. Both sets in (</strong>) equal $K$, by (<em>) and (</em>).</p><p>(<strong>) a </strong>strong<strong> word (</strong>), a * here.</p><p><strong>Step (a)</strong> and <em>so</em> * on.</p>';
  const [n, out, again, plain] = php(`
    $r = ['id' => ${q.id}];
    Db::update('open_questions', ['statement_html' => json_decode(${JSON.stringify(JSON.stringify(stored)).replaceAll('$', '\\$')})], 'id = :id', ['id' => $r['id']]);
    $n = Sanitizer::repairLabels();
    echo json_encode([$n, Db::value('SELECT statement_html FROM open_questions WHERE id = ?', [$r['id']]), Sanitizer::repairLabels(), Sanitizer::unmarkLabels('<p><strong>Case (a).</strong> <em>x</em></p>')]);`);
  assert.equal(n, 1);
  assert.equal(out, '<p>the $a$ of (**) is $x^*$. Both sets in (**) equal $K$, by (*) and (*).</p><p>(**) a <strong>strong</strong> word (**), a * here.</p><p><strong>Step (a)</strong> and <em>so</em> * on.</p>');
  assert.equal(again, 0, 'idempotent');
  assert.equal(plain, '<p><strong>Case (a).</strong> <em>x</em></p>');
});

test('the page of the AI client keeps the labels too', () => {
  const line = fs.readFileSync(new URL('../client/oq.py', import.meta.url), 'utf8').split('\n').find((l) => l.includes('const inline=s=>'));
  const inline = new Function('e', `${line}; return inline`)((s) => s);
  for (const t of ['of (**) is x. Both in (**) equal', 'by (*) and by (*).']) assert.equal(inline(t), t);
  assert.equal(inline('**Step 1.** by *Claim (a)*, **b**'), '<strong>Step 1.</strong> by <em>Claim (a)</em>, <strong>b</strong>');
});
