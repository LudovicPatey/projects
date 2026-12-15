// Regression: the list shipped every fact and edge, and every past rewrite re-read all notation on detail requests.
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import fs from 'node:fs';
import { startApp } from './harness.mjs';
let app, owner, other, key, pid, ids;
const get = (path, user = owner) => app.call(user, 'GET', path);
const page = (q = '') => get(`/api/projects/${pid}/facts?page=1&limit=10${q}`);
const post = (who, path, body) => app.call(who, 'POST', path, body);
const add = async (id, facts) => (await post(key, `/api/projects/${id}/facts/batch`, { format: 'native', ai_model: 'gpt-test', facts })).data.created.map(f => f.id);
const lemma = (n) => ({ ref: 'a' + n, title: 'Result ' + n, statement_text: 'A result. '.repeat(30) + 'Beyond ' + n, kind: 'lemma', labels: ['conclusion'], method: 'deduced', proof_text: 'Proof.' });
const queries = () => fs.readFileSync(app.dir + '/queries', 'utf8').trim().split('\n');
before(async () => {
  app = await startApp({ config: { sweeps: { quiet_minutes: 0, check_minutes: 0, rewrite_hours: 0, check_hours: 0 } } });
  // Count SQL at the Db boundary in this throwaway server only.
  const path = app.dir + '/src/Db.php';
  fs.writeFileSync(path, fs.readFileSync(path, 'utf8').replace('$st = self::pdo()->prepare($sql);', "file_put_contents(__DIR__ . '/../queries', preg_replace('/\\s+/', ' ', $sql) . PHP_EOL, FILE_APPEND); $st = self::pdo()->prepare($sql);"));
  owner = await app.signIn('0000-0002-1825-0097'); other = await app.signIn('0000-0001-5109-3700');
  key = { token: (await post(owner, '/api/me/keys', { name: 'Test' })).data.token };
  pid = (await post(owner, '/api/projects', { title: 'Browse' })).data.id;
  ids = await add(pid, Array.from({ length: 125 }, (_, i) => lemma(i)));
});
after(() => app?.stop());

test('database paging is bounded, stable on ties and searches beyond the page and excerpt', async () => {
  const url = `/api/projects/${pid}/facts?page=1&limit=10`;
  assert.equal((await get(url, other)).status, 403);
  const first = (await page()).data;
  assert.equal(first.facts.length, 10); assert.equal(first.total, 125); assert.equal(first.edges, undefined);
  assert.equal(first.summary.kinds.lemma, 125);
  fs.writeFileSync(app.dir + '/queries', '');
  const dashboard = (await get(`/api/projects/${pid}/dashboard?section=facts`)).data;
  assert.equal(dashboard.facts.total, 125);
  assert.equal(dashboard.questions, undefined);
  assert.ok(!queries().some(q => q.includes('AS revision_author')), 'the dashboard reuses the list index');
  fs.writeFileSync(app.dir + '/queries', '');
  const second = (await get(url.replace('page=1','page=2'))).data;
  assert.deepEqual([...first.facts, ...second.facts].map(f => f.id), ids.slice(-20).reverse());
  assert.ok(queries().length <= 10, queries().join('\n'));
  assert.ok(!queries().some(q => q.includes('proof_html')), 'a warm page never reads proof bodies');
  assert.equal((await get(url.replace('limit=10','limit=9999'))).data.facts.length, 100);
  assert.deepEqual((await page('&q=beyond+123')).data.facts.map(f => f.id), [ids[123]]);
  assert.equal((await page('&kind=theorem')).data.total, 0);
  assert.equal((await page('&label=conclusion&origin=ai&basis=proved')).data.total, 125);
  await post(owner, `/api/facts/${ids[0]}/star`, {});
  assert.deepEqual((await page('&star=mine')).data.facts.map(f => f.id), [ids[0]]);
  await post(owner, `/api/projects/${pid}/members`, { orcid: '0000-0001-5109-3700' });
  assert.equal((await get(url + '&star=mine', other)).data.total, 0);
  await post(other, `/api/projects/${pid}/unread`, { type:'fact', item_id:ids[1] });
  assert.deepEqual((await get(url + '&unread=1', other)).data.facts.map(f => f.id), [ids[1]]);
  await post(other, `/api/projects/${pid}/read-all`, { type:'fact' });
  assert.equal((await get(url + '&unread=1', other)).data.total, 0);
  assert.equal((await get(url + '&unread=1&kept=' + ids[0], other)).data.total, 1);
  await post(owner, `/api/facts/${ids[0]}/reviews`, { verdict: 'correct' });
  assert.equal((await page('&status=human_checked')).data.total, 1);
  assert.equal((await page('&picker=cited&exclude=' + ids[0])).data.total, 124);
  const r = await fetch(app.base + url, { headers: { Cookie: owner.cookie } });
  const headers = { Cookie: owner.cookie, 'If-None-Match': r.headers.get('etag') };
  assert.equal((await fetch(app.base + url, { headers })).status, 304);
  assert.equal((await fetch(app.base + url + '&q=other', { headers })).status, 200);
});

test('one fact detail does not issue one notation query per historical rewrite', async () => {
  const e = (await post(owner, `/api/projects/${pid}/notation`, { symbol: 'result', meaning_text: 'A result.' })).data;
  await post(owner, `/api/notation/${e.id}/status`, {status:'agreed'});
  const t = (await claim(pid, ['notation'])).data.task;
  assert.ok(t);
  const recorded = await answer(t, {summary:'No change',facts:t.context.facts_to_rewrite.map(f => ({ fact_id:f.fact_id, title:f.title, statement:f.statement, proof:f.proof, intuition:'', unchanged:true, uses:[], local_notation:[], doubt:'' }))});
  assert.equal(recorded.status, 200, JSON.stringify(recorded.data));
  fs.writeFileSync(app.dir + '/queries', '');
  assert.equal((await get('/api/facts/' + ids[0])).status, 200);
  assert.ok(queries().filter(q => q.includes('SELECT id, symbol_key, meaning_html, status FROM notations')).length <= 2);
  assert.ok(queries().filter(q => q.includes('AS revision_author')).length <= 1, 'the graph is built at most once, or read from the cache');
});
function claim(id, kinds) { return post(key, '/api/ai/tasks/claim', { client_name:'Test', ai_model:'claude-opus-5-5', project_id:id, kinds, features:['procedures','notation'], capabilities:[] }); }
function answer(t, answer) { return post(key, `/api/ai/tasks/${t.id}/answer`, {lease:t.lease, ai_model:'claude-opus-5-5', answer}); }

// Regression: Chinese originals with no relevant project symbol were never offered for rewriting.
test('a translation alone triggers the English rewrite and check, with originals and search in both languages', async () => {
  const id = (await post(owner, '/api/projects', {title:'Languages'})).data.id;
  const [fid] = await add(id, [{...lemma(1),title:'有限集', statement_text:'这是有限集。',proof_text:'显然。',intuition_text:'直观。',glossary:{X:'集合'}}]);
  const path = '/api/facts/' + fid;
  assert.equal((await post(key, path + '/rephrasings', {ai_model:'m',unchanged:true})).status, 422);
  const t = (await claim(id, ['notation'])).data.task;
  assert.ok(t); assert.match(t.recipe.instructions, /English/);
  assert.equal(t.context.facts_to_rewrite[0].intuition, '直观。');
  const x = {fact_id:fid, title:'Finite sets',statement:'This set is finite.',proof:'Immediate.',intuition:'Intuitive.',unchanged:false,local_notation:[{symbol:'X',meaning:'A set'}],uses:[],doubt:''};
  const r = await answer(t,{summary:'Translated.',facts:[x]}); assert.equal(r.status,200,JSON.stringify(r.data));
  const f = (await get(path)).data;
  assert.equal(f.title,'有限集'); assert.match(f.statement_html,/这是有限集/); assert.match(f.proof_html,/显然/); assert.match(f.intuition_html,/直观/);
  const tr = f.rephrasings[0]; assert.ok(tr.current); assert.equal(tr.title,x.title); assert.match(tr.intuition_html,/Intuitive/); assert.equal(tr.local.X,'A set');
  const list = async q => (await get(`/api/projects/${id}/facts?page=1&q=${encodeURIComponent(q)}`)).data.facts;
  for (const q of ['finite','有限集']) assert.equal((await list(q))[0].title,x.title);
  // The graph and references should present the same English version as the page.
  const graph = (await get(`/api/projects/${id}/facts?compact=1`)).data;
  assert.equal(graph.rows[0][graph.columns.indexOf('title')], x.title);
  assert.equal(graph.rows[0][graph.columns.indexOf('statement_text')], x.statement);
  const refs = (await get(`/api/projects/${id}/refs?type=fact&q=有限集`)).data.results;
  assert.equal(refs[0]?.title, x.title);
  const check = (await claim(id,['rewrite_check'])).data.task;
  assert.equal(check.context.rewrites[0].original.intuition,'直观。');
  assert.equal(check.context.rewrites[0].rewrite.title,x.title);
  await post(owner, `/api/fact-rephrasings/${tr.id}/check`, {verdict:'unfaithful',note:'Lost a hypothesis.'});
  assert.equal((await list(''))[0].title, f.title);

  // The same recipe works when a person requests a rewrite without agreeing on a project symbol.
  const manual = await post(owner, `/api/projects/${id}/ai/tasks`, {kind:'notation', source_type:'fact', source_id:fid});
  assert.equal(manual.status, 201, JSON.stringify(manual.data));
  const single = (await claim(id, ['notation'])).data.task;
  assert.equal(single.context.fact.intuition, '直观。');
  const {fact_id, ...translation} = x;
  const accepted = await answer(single, {summary:'Translated again.', ...translation, title:'A finite set'});
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.equal((await list(''))[0].title, 'A finite set');
  assert.equal((await get(path)).data.title, '有限集');
});
