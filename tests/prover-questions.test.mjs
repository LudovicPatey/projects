// A proof search on the questions a member checks in a tree, each alone (asked on 16 December 2026): a question no longer brings
// its sub-questions into the work, and several questions can be chosen for one search.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { aiWorkRows } from '../public/assets/js/questions-model.js';

let app; let owner; let key; let pid; let top; let sub; let other;
before(async () => {
  app = await startApp(); owner = await app.signIn('0000-0002-1825-0097');
  key = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'Research client' })).data.token };
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Questions', question_html: '<p>Q</p>' })).data.id;
  const q = (title, parent_id) => app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title, ...(parent_id ? { parent_id } : {}) }).then((r) => r.data.id);
  top = await q('Top'); sub = await q('A sub-question', top); other = await q('Another question');
  assert.ok((await app.call(owner, 'POST', `/api/questions/${sub}/strategies`, { title: 'Sub plan', body_html: '<p>Try sparse sets.</p>' })).status < 300);
  assert.ok((await app.call(owner, 'POST', `/api/questions/${other}/strategies`, { title: 'Other plan', body_html: '<p>Use a priority argument.</p>' })).status < 300);
});
after(() => app?.stop());

test('a campaign works on the questions chosen, in their order, and is joined only with the same choice', async () => {
  const start = (body) => app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, body);
  const both = (await start({ question_id: top, question_ids: [top, other] })).data;
  assert.deepEqual([both.question_id, both.question_ids], [top, [top, other]]);
  assert.equal((await start({ question_ids: [top, other] })).data.id, both.id, 'the same choice joins it');
  const alone = (await start({ question_id: top })).data;
  assert.notEqual(alone.id, both.id, 'the first question alone is another search');
  assert.deepEqual(alone.question_ids, [top]);
  assert.notEqual((await start({ question_ids: [other, top] })).data.id, both.id, 'another first question is another search');
  assert.equal((await start({ question_ids: [top, 999999] })).status, 422);
  assert.match((await start({ question_ids: Array.from({ length: 21 }, (_, i) => i + 1) })).data.error, /20 questions at most/);
  // The team's strategies are those of every chosen question; a sub-question not chosen is only related, for reading.
  const c = (await app.call(key, 'GET', `/api/prover/campaigns/${both.id}`)).data;
  assert.deepEqual(c.team_strategies.map((s) => [s.title, s.question_id]), [['Other plan', other]]);
  assert.deepEqual(c.related_strategies.map((s) => [s.title, s.relation]), [['Sub plan', 'sub-question']]);
});

test('a campaign on several questions is shown on each, with its strategy on the first', async () => {
  const both = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_ids: [top, other] })).data;
  const work = async (q) => (await app.call(owner, 'GET', `/api/questions/${q}`)).data.ai_work.find((w) => w.campaign_id === both.id);
  const onOther = await work(other);
  assert.deepEqual([onOther.strategy_on, onOther.question_ids], [top, [top, other]]);
  assert.equal(onOther.strategy_id, null);
  assert.equal((await work(top)).strategy_on, null);
  assert.equal(await work(sub), undefined, 'not on a sub-question that was not chosen');
  const row = aiWorkRows([onOther])[0];
  assert.match(row.text, /works on 2 chosen questions; its strategy, Proof search with the native prover, is on question \d+, the first of them/);
});

const py = (body) => execFileSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oq", "client/oq.py"); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
${body}`], { encoding: 'utf8' });

test('the client keeps the questions checked, tells the agents each is a goal alone, and refuses a platform that ignores them', () => {
  const out = JSON.parse(py(`
oq.load_limits = lambda: {"max_session_percent": 50, "max_weekly_percent": 50, "danus_workers": 1}
run = oq.clean_run({"project_id": 1, "question_ids": [16, "12", 16]})
old = oq.clean_run({"project_id": 1, "question_id": 15})
try:
    oq.clean_run({"project_id": 1, "question_ids": list(range(1, 22))}); many = None
except oq.Stop as e:
    many = str(e)
class Api:
    def get(self, p): return {"title": f"Title {p.rsplit('/', 1)[1]}", "statement_html": "<p>S</p>"}
text = oq.questions_text(Api(), {"question_id": 16, "question_ids": [16, 12]})
one = oq.questions_text(Api(), {"question_id": 16, "question_ids": [16]})
print(json.dumps([run["question_ids"], run["question_id"], old["question_ids"], many, text, one]))`));
  const [ids, first, old, many, text, one] = out;
  assert.deepEqual([ids, first, old], [[16, 12], 16, [15]]);
  assert.match(many, /at most 20 questions/);
  assert.match(text, /works on 2 questions chosen by a member, each for itself: their sub-questions are goals only when they are listed here/);
  assert.match(text, /### Question 16\n\nTitle 16/); assert.match(text, /### Question 12\n\nTitle 12/);
  assert.equal(one, 'Title 16\n\nS');
});

test('the window draws the questions as a tree to check, each alone, and sends the ones checked', () => {
  const ui = fs.readFileSync('client/oq.py', 'utf8');
  const md = ui.match(/function chatMarkdown[\s\S]*?\n}\n/)[0];
  const tree = new Function('R', `const e = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';'); const katex = { renderToString: (t) => t };
${md}
${ui.match(/^const questionTree=[\s\S]*?\n const rows=[\s\S]*?\n return`[\s\S]*?`};$/m)[0]}
return questionTree;`);
  const o = { questions: [{ id: 1, parent_id: null, title: 'Top', status: 'open', open: true }, { id: 2, parent_id: 1, title: 'Sub', status: 'open', open: true },
    { id: 3, parent_id: null, title: 'Done', status: 'solved', open: false }, { id: 4, parent_id: 3, title: 'Under a solved one', status: 'open', open: true }] };
  const html = tree({ qs: [1] })(o);
  assert.match(html, /<li style="--d:0"><label class="check qrow" title="Uncheck[^"]*Its 1 sub-question is not included unless checked\."><input type=checkbox data-q=1 checked/);
  assert.match(html, /<li style="--d:1">[^]*?data-q=2 (?!checked)/, 'a sub-question is drawn under its parent, not checked with it');
  assert.match(html, /data-q=3 {2}disabled/, 'a solved question cannot be checked');
  assert.match(html, /<li style="--d:1">[^]*?data-q=4 {2}>/, 'its open sub-question can');
  assert.match(html, /plan on the first one checked, question 1/);
  assert.match(tree({ qs: [] })(o), /Check at least one question/);
  assert.match(ui, /question_ids:g==='q'\?R\.qs:\[\]\};if\(g==='q'&&!R\.qs\.length\)\{render\(\);return\}/, 'the questions checked are sent, and nothing starts with none');
});

// The tree sat in the left half of the form, beside an empty column under the Instructions box (17 December 2026). The
// tree now spans the form, and the optional Instructions are a line that opens, right before Advanced.
test('the run form gives the tree its full width and folds the optional Instructions before Advanced', () => {
  const ui = fs.readFileSync('client/oq.py', 'utf8');
  const form = ui.match(/^ const pb=proverProblem\(S\.danus\);return`<section class="panel run-form">[\s\S]*?Start proving<\/button><\/section>`\};$/m)[0];
  const grid = form.match(/<div class="grid run-target">([\s\S]*?)<\/div>/)[1];
  assert.match(grid, /<label class=f>Project<select[\s\S]*<label class=f>Goal<select/, 'project and goal side by side');
  assert.doesNotMatch(grid, /questionTree|data-r=prompt/, 'neither the tree nor the instructions share a column');
  const at = (s) => form.indexOf(s);
  assert.ok(at('questionTree(o)') > at('<div class="grid run-target">') && at('questionTree(o)') < at('How long, and with how many agents'));
  assert.ok(at('data-keep=danus-instructions') > at('How long, and with how many agents'), 'the instructions come after the settings');
  assert.ok(at('data-r=prompt') > at('data-keep=danus-instructions') && at('data-r=prompt') < at('data-keep=danus-advanced'), 'inside their own line, before Advanced');
  assert.match(form, /<summary>Instructions for the agents \(optional\)<span id=rpw>\$\{\(R\.prompt\|\|''\)\.trim\(\)\?' · written':''\}<\/span><\/summary>/, 'closed, the line says when some are written');
  assert.match(ui, /if\(k==='prompt'\)\{const w=document\.getElementById\('rpw'\);if\(w\)w\.textContent=t\.value\.trim\(\)\?' · written':''\}/);
});

// The goals were read only when the form was drawn, so "Questions I check below" appeared only seconds after opening Prove new
// facts (17 December 2026). They are now read ahead for each active project, and a failed reading waits a minute.
test('the goals of active projects are read ahead, once, and a failure waits before trying again', async () => {
  const ui = fs.readFileSync('client/oq.py', 'utf8');
  const src = ui.match(/^const options=async[^\n]*\n^const preloadGoals=[^\n]*$/m)[0];
  const calls = []; let fail = false;
  const env = new Function('fetch', 'S', `let O={},OP={},OF={},R=null,view='home';const T='t';const applyChoice=()=>{};const render=()=>{};
${src}
return {preloadGoals, O, OF};`);
  const fetch = async (url, opt) => { calls.push(JSON.parse(opt.body).project_id); if (fail) throw new Error('down'); return { ok: true, json: async () => ({ questions: [{ id: 1 }], requests: [] }) }; };
  const S = { projects: [{ id: 7 }, { id: 8, paused: 1 }, { id: 9 }] };
  const a = env(fetch, S);
  a.preloadGoals(); a.preloadGoals(); await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, [7, 9], 'each active project once, paused ones skipped, no second reading while one runs');
  a.preloadGoals(); await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, [7, 9], 'goals already read are kept');
  assert.ok(a.O[7].questions.length);
  calls.length = 0; fail = true;
  const b = env(fetch, { projects: [{ id: 3 }] });
  b.preloadGoals(); await new Promise((r) => setTimeout(r, 10)); b.preloadGoals(); await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, [3], 'a failed reading is not repeated at every poll');
  assert.ok(b.OF[3] > Date.now() + 50000);
  assert.match(ui, /render\(poll\);preloadGoals\(\);/, 'read ahead whenever the app has its projects');
  assert.match(ui, /if\(!O\[R\.project_id\]&&!\(\(OF\[R\.project_id\]\|\|0\)>Date\.now\(\)\)\)options\(\);/, 'the form does not retry in a loop after a failure');
  assert.match(ui, /Loading the questions…/, 'the goal list says while they load');
});

// On Home, a figure without a daily cap read "0 no cap", the two run together (17 December 2026).
test('Home sets the cap of a figure apart from it', () => {
  const ui = fs.readFileSync('client/oq.py', 'utf8');
  assert.equal((ui.match(/'· no daily cap'/g) || []).length, 3);
  assert.match(ui, /\.tile>b span\{[^}]*margin-left:\.4em/);
});
