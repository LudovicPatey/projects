// Rewrites in the project notation at scale (15 December 2026): project 1 had 5,089 facts, 4,674 of them waiting for a rewrite, 338
// notation entries. Every rewrite batch of 12 facts was given the whole notation (258,390 characters, cut at 300 entries) and the
// project's 500 newest facts, its references and its questions, which a rewrite never reads. A batch now gets in full only the entries
// its facts use, every other entry in short, and nothing else of the project; so does the check of its rewrites. Rewrites run on a
// lighter model by default (Sonnet for Claude, the newest Luna for ChatGPT); proposing the notation keeps the strong one.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097';
const NOW = { quiet_minutes: 0, check_minutes: 0, rewrite_hours: 0, source_hours: 0, check_hours: 0, second_hours: 0, consolidate_hours: 0 };
let app; let ann; let key; let pid;
const claim = (kinds) => app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'claude-sonnet-5-5', project_id: pid, kinds, features: ['procedures', 'notation'], capabilities: ['web_search', 'document'] });
const answer = (t, ans) => app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: 'claude-sonnet-5-5', generation_seconds: 12, answer: ans });

before(async () => {
  app = await startApp({ config: { sweeps: NOW } });
  ann = await app.signIn(ANN);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Economy', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

test('a rewrite batch and its check get the entries their facts use in full, the others in short, and none of the project lists', async () => {
  await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-sonnet-5-5', facts: [
    { ref: 'a', title: 'A', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: '$\\mathrm{FS}(H)$ is an IP set.', proof_text: 'P.' },
    { ref: 'b', title: 'B', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: 'Every $\\mathrm{FS}(H)$ is infinite.', proof_text: 'P.' }] });
  // 310 entries: more than the 300 the whole notation was cut at.
  const ids = [];
  for (let i = 0; i < 310; i++) {
    const sym = i === 0 ? '\\mathrm{FS}(X)' : `\\mathrm{Zq${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}}`;
    const e = (await app.call(ann, 'POST', `/api/projects/${pid}/notation`, { symbol: sym, meaning_text: `Meaning number ${i}, ` + 'long '.repeat(60), params: [{ name: 'X', type: 'sets of numbers' }] })).data;
    await app.call(ann, 'POST', `/api/notation/${e.id}/status`, { status: 'agreed' });
    ids.push(e.id);
  }
  const t = (await claim(['notation'])).data.task;
  assert.ok(t, 'a rewrite sweep was queued');
  assert.equal(t.context.facts_to_rewrite.length, 2);
  assert.deepEqual(t.context.notation.map((n) => n.id), [ids[0]], 'in full: the entry the facts use');
  assert.equal(t.context.other_notation.length, 309, 'every other entry, none cut off');
  assert.ok(t.context.other_notation.every((n) => n.meaning.length <= 141 && !('comments' in n)), 'in short');
  for (const k of ['facts', 'bibliography', 'questions']) assert.ok(!(k in t.context), `no ${k}`);
  assert.match(t.recipe.instructions, /"other_notation" lists every other entry in short/);
  assert.ok(JSON.stringify(t.context).length < 90000, `the batch is small: ${JSON.stringify(t.context).length}`);

  const r = await answer(t, { summary: '', facts: t.context.facts_to_rewrite.map((f) => ({ fact_id: f.fact_id, unchanged: false, statement: f.statement.replace('FS}(H)', 'FS}(X)'), proof: 'P.', local_notation: [], uses: [] })) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const c = (await claim(['rewrite_check'])).data.task;
  assert.ok(c, 'a check sweep was queued');
  assert.deepEqual(c.context.notation.map((n) => n.id), [ids[0]]);
  assert.equal(c.context.other_notation.length, 309);
  for (const k of ['facts', 'bibliography', 'questions']) assert.ok(!(k in c.context), `no ${k} in the check`);
});

test('rewrites run on a lighter model unless the member chose one; proposing the notation keeps the strong model', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-rewrite-model-'));
  try {
    const out = execFileSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.codex_models = lambda wait=False: [{"id": "gpt-6.1-terra", "default": True}, {"id": "gpt-6-luna"}, {"id": "gpt-6.2-luna"}, {"id": "gpt-5.6-luna"}, {"id": "gpt-6.2-sol"}]
got = [oq.rewrite_model("claude"), oq.rewrite_model("codex"), oq.chosen_model("claude", "notation")]
oq.data_dir().mkdir(parents=True, exist_ok=True)
oq.save_prefs(models={"claude": {"notation": "opus"}})
got.append(oq.rewrite_model("claude"))
print(json.dumps(got))`, path.resolve('client/oq.py')], { env: { ...process.env, HOME: dir, OQ_CONFIG_DIR: path.join(dir, 'config') }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(out.trim().split('\n').pop()), ['sonnet', 'gpt-6.2-luna', 'opus', 'opus']);
    // The Work page names the rewrite model under Project notation: the menu, which shows one model, cut a longer label at 800 px.
    const src = fs.readFileSync('client/oq.py', 'utf8');
    assert.match(src, /"rewrite_auto": rewrite_auto/);
    assert.match(src, /' Automatic rewrites them with '\+/);
    assert.match(src, /k==='notation'\?rewriteNote\(p\)/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
