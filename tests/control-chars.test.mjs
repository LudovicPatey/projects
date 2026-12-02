// Regression (live, fact 1845, 2 December 2026): an AI's reason "rules out $\emptyset'$-computable full-matches" was stored with a
// control character (U+0005) in place of the backslash. The page showed a box and "emptyset'" in red where the formula should be.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

let app; let ann; let key; let pid;

before(async () => {
  app = await startApp(); ann = await app.signIn('0000-0002-1825-0097');
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Controls', question_html: '<p>Q</p>' })).data.id;
});
after(() => app?.stop());

test('a control character an AI sends stands for the backslash it replaced, or goes', async () => {
  const f = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-6.2-sol', facts: [
    { ref: 'a', title: 'No \u0005emptyset\'-computable full-match', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: 'For $X\u0005le_T\u0005emptyset\'$, none.\u0007', proof_text: 'P.' }] });
  assert.equal(f.status, 201, JSON.stringify(f.data));
  const id = f.data.created[0].id;
  const c = await app.call(key, 'POST', `/api/projects/${pid}/consolidation`, { ai_model: 'gpt-6.2-sol', suggestions: [{ kind: 'progress', fact: String(id), confidence: 'low',
    reason: 'A computable coarsening rules out $\u0005emptyset\'$-computable full-matches.' }] });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const fact = (await app.call(ann, 'GET', `/api/facts/${id}`)).data;
  assert.equal(fact.title, "No \\emptyset'-computable full-match");
  assert.equal(fact.statement_text, "For $X\\le_T\\emptyset'$, none.");
  const s = (await app.call(ann, 'GET', `/api/projects/${pid}/consolidation`)).data.suggestions[0];
  assert.equal(s.reason_text, "A computable coarsening rules out $\\emptyset'$-computable full-matches.");
});

test('reasons already stored with a control character are repaired once', () => {
  const code = `require 'src/bootstrap.php'; use App\\{Db, Sanitizer};
  $id = (int)Db::value('SELECT id FROM fact_suggestions ORDER BY id LIMIT 1');
  Db::run('UPDATE fact_suggestions SET reason_text = ? WHERE id = ?', ["rules out $" . chr(5) . "emptyset'$" . chr(7), $id]);
  $n = Sanitizer::repairStoredControls();
  echo json_encode([$n, Db::value('SELECT reason_text FROM fact_suggestions WHERE id = ?', [$id]), Sanitizer::repairStoredControls()]);`;
  const r = spawnSync('php', ['-r', code], { cwd: app.dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [1, "rules out $\\emptyset'$", 0]);
});
