// What makes pages fast with thousands of facts: what is derived from a whole project (its graph, the order of checks, the notation
// each fact is written in, the symbols facts define) is computed once and kept between requests until something it reads changes,
// and a page's queries do not grow with the size of the project. Measured on the Hindman project (5,111 facts): a fact page took
// 0.87 s and 70 queries on a laptop, the notation page 1.24 s, the overview 0.77 s; the live server is about eight times slower.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097'; const BOB = '0000-0001-5109-3700';
let app; let ann; let key; let pid; let bib; let id;

/** A GET with what the server says it did (Server-Timing, in development): its queries and what it computed instead of reading it. */
async function timed(who, url) {
  const r = await fetch(app.base + url, { headers: { Accept: 'application/json', Cookie: who.cookie } });
  const timing = r.headers.get('server-timing') || '';
  const text = await r.text();
  return { status: r.status, text, data: r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null,
    queries: Number(timing.match(/db;desc="(\d+) queries"/)?.[1]), computed: (timing.match(/computed;desc="([^"]*)"/)?.[1] || '').split(' ').filter(Boolean) };
}
const F = (ref, extra) => ({ ref, title: ref, kind: 'theorem', labels: ['conclusion'], method: 'deduced', statement_text: `S ${ref}.`, proof_text: 'P.', ...extra });
const add = async (facts) => {
  const r = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts });
  assert.ok(r.data.created, JSON.stringify(r.data));
  return Object.fromEntries(r.data.created.map((x) => [x.ref, x.id]));
};

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN); await app.signIn(BOB);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Speed', question_html: '<p>Q</p>' })).data.id;
  await app.call(ann, 'POST', `/api/projects/${pid}/members`, { orcid: BOB, role: 'member' });
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  bib = (await app.call(ann, 'POST', `/api/projects/${pid}/bib`, { fields: { title: 'Finite sums', author: 'Hindman, N.', year: '1974' }, cite_key: 'hindman74' })).data.created[0];
  const long = 'Consider the coloring and its homogeneous sets. '.repeat(40); // over 1,900 characters
  id = await add([
    F('base'), F('top', { depends_on: ['base'], proof_text: 'By base.' }),
    F('late_bib', { proof_text: `${long} By @{bib:${bib}}, the coloring has a homogeneous set.` }),
    F('long_plain', { proof_text: long }),
  ]);
});
after(() => app?.stop());

test('a page computes the project graph and ranking once, later pages read them, and any change computes them again', async () => {
  const first = await timed(ann, `/api/facts/${id.top}`);
  assert.equal(first.status, 200);
  assert.ok(first.computed.includes('graph'), `the first page builds the graph: ${first.computed}`);
  const again = await timed(ann, `/api/facts/${id.top}`);
  assert.deepEqual(again.computed.filter((c) => c === 'graph' || c === 'rank'), [], 'read from the cache');
  assert.deepEqual(again.data.deps.map((d) => d.id), [id.base]);
  // A review changes the status: the next page shows it, not the graph kept before.
  assert.equal((await app.call(ann, 'POST', `/api/facts/${id.base}/reviews`, { verdict: 'incorrect', body_text: 'The induction fails.' })).status, 201);
  // (The review's own request may have computed and kept the new graph already.)
  const changed = await timed(ann, `/api/facts/${id.top}`);
  assert.equal(changed.data.deps[0].status, 'disputed');
  assert.equal(changed.data.chain, 'broken');
  // Its deletion takes it out of every list at once.
  assert.equal((await app.call(ann, 'DELETE', `/api/facts/${id.long_plain}`)).status, 200);
  const list = await timed(ann, `/api/projects/${pid}/facts?compact=1`);
  assert.ok(!list.data.rows.some((r) => r[list.data.columns.indexOf('id')] === id.long_plain));
  // Bookkeeping the graph does not read, such as a person signing in, keeps it.
  await timed(ann, `/api/projects/${pid}/dashboard`);
  await app.signIn(BOB);
  const kept = await timed(ann, `/api/projects/${pid}/dashboard`);
  assert.deepEqual(kept.computed, [], `nothing computed again after a sign-in: ${kept.computed}`);
});

test('the notation each fact is written in, and the symbols facts define, are computed again when an entry changes', async () => {
  await timed(ann, `/api/projects/${pid}/notation`);
  assert.deepEqual((await timed(ann, `/api/projects/${pid}/notation`)).computed, []);
  const e = (await app.call(ann, 'POST', `/api/projects/${pid}/notation`, { symbol: '\\mathrm{base}', meaning_text: 'The base case of the induction.' })).data;
  assert.equal((await app.call(ann, 'POST', `/api/notation/${e.id}/status`, { status: 'agreed' })).status, 200);
  const after = await timed(ann, `/api/projects/${pid}/notation`);
  assert.ok(after.computed.includes('fact-hashes') && after.computed.includes('notation-shared'), `${after.computed}`);
  assert.ok(after.data.progress.agreed >= 1);
  assert.ok(after.data.progress.none > 0, 'facts that write "base" now wait for their rewrite');
});

// The graph keeps what it reads from each fact's text between requests and reads again only the facts whose text changed.
test('the graph finds a bibliography entry cited at the end of a long proof, and forgets it when the proof is rewritten', async () => {
  const f = (await timed(ann, `/api/facts/${id.late_bib}`)).data;
  assert.equal(f.basis, 'proved');
  assert.deepEqual(f.outside_refs.map((r) => r.key), [`bib:${bib}`]);
  assert.equal(f.incomplete, true);
  assert.ok((await app.call(key, 'PATCH', `/api/facts/${id.late_bib}`, { proof_text: 'By the pigeonhole principle.', ai_model: 'm' })).status < 300);
  const g = (await timed(ann, `/api/facts/${id.late_bib}`)).data;
  assert.deepEqual(g.outside_refs, [], 'the text kept from the former proof is not used');
  assert.equal(g.basis, 'proved');
});

test('a fact page makes as many queries in a large project as in a small one', async () => {
  await timed(ann, `/api/facts/${id.top}`);
  const small = (await timed(ann, `/api/facts/${id.top}`)).queries;
  await add(Array.from({ length: 30 }, (_, i) => F(`more${i}`, { depends_on: i ? [`more${i - 1}`] : [] })));
  await timed(ann, `/api/facts/${id.top}`);
  const large = await timed(ann, `/api/facts/${id.top}`);
  assert.ok(Number.isFinite(small) && small > 0);
  assert.equal(large.queries, small, 'no query per fact of the project');
  assert.deepEqual(large.computed, []);
});

// A page of the audit export (audit:fetch) failed on the live Hindman project (5,111 facts) after 17 s: each fact walked the chains of
// the whole project again (LatexExport::problem, 15 ms each and memory never freed), and the facts its text names by number ("Lemma 2")
// read the quotes of each fact it relies on with one query apiece.
test('a page of the audit export walks the project once, and reads a fact in as many queries whatever it relies on', async () => {
  const project = async (title, hubDeps) => {
    const p = (await app.call(ann, 'POST', '/api/projects', { title, question_html: '<p>Q</p>' })).data.id;
    const k = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: title })).data.token };
    const lemmas = Array.from({ length: 24 }, (_, i) => F(`lem${i}`, { title: `Lemma ${i + 1}`, depends_on: i ? [`lem${i - 1}`] : [] }));
    const hub = F('hub', { depends_on: lemmas.slice(0, hubDeps).map((l) => l.ref), proof_text: 'By Lemma 1 and Lemma 2, with Theorem 3.' });
    const r = await app.call(k, 'POST', `/api/projects/${p}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: [...lemmas, hub] });
    assert.equal(r.data.created.length, 25, JSON.stringify(r.data));
    const audit = (await app.call(ann, 'POST', `/api/projects/${p}/audit-keys`, { label: 'speed', days: 1 })).data.token;
    const get = async () => {
      const res = await fetch(`${app.base}/api/audit/facts?offset=0`, { headers: { Authorization: `Bearer ${audit}`, Accept: 'application/json' } });
      const timing = res.headers.get('server-timing') || '';
      return { status: res.status, facts: (await res.json()).facts, queries: Number(timing.match(/db;desc="(\d+) queries"/)?.[1]),
        walks: Number(timing.match(/usable;desc="(\d+) walks"/)?.[1]) };
    };
    await get();
    return get();
  };
  const few = await project('Audit few', 1);
  const many = await project('Audit many', 24);
  assert.equal(many.status, 200);
  assert.equal(many.facts.length, 25);
  assert.equal(many.facts.find((f) => f.title === 'hub').deps.length, 24);
  assert.ok(many.walks <= 1, `the chains are walked once for the page, not once per fact: ${many.walks}`);
  assert.equal(many.queries, few.queries, 'no query per fact the hub relies on');
});

// Each fact of a project's export was read with 37 queries of its own: about 218,000 for the 5,902 facts of the Hindman project, at each
// weekly backup of a member and again every hour after a failure. The host then blocked the queries of the whole site (24 December 2026).
// The audit export read its pages the same way.
test('a backup and an audit page read facts a hundred at a time, and show each one as its own page does', async () => {
  const project = async (n) => {
    const p = (await app.call(ann, 'POST', '/api/projects', { title: `Backup ${n}`, question_html: '<p>Q</p>' })).data.id;
    const paper = (await app.call(ann, 'POST', `/api/projects/${p}/bib`, { fields: { title: 'A paper', author: 'A, B.', year: '2000' }, cite_key: 'a00' })).data.created[0];
    const facts = Array.from({ length: n }, (_, i) => F(`b${i}`, { title: `Lemma ${i + 1}`, depends_on: i ? [`b${i - 1}`] : [], proof_text: i ? `By Lemma ${i}.` : 'P.',
      sources: [{ type: 'bib', id: paper, quote: `Lemma ${i + 1}. A quote.`, covers: 'statement' }] }));
    const made = (await app.call(key, 'POST', `/api/projects/${p}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts })).data.created.map((x) => x.id);
    // The first facts have what a fact can carry: reviews, a second revision, a star, a comment, a source and a question left by an AI.
    assert.equal((await app.call(ann, 'POST', `/api/facts/${made[0]}/reviews`, { verdict: 'incorrect', body_text: 'The induction fails.' })).status, 201);
    assert.ok((await app.call(key, 'PATCH', `/api/facts/${made[1]}`, { proof_text: 'Another proof.', ai_model: 'm' })).status < 300);
    assert.ok((await app.call(ann, 'POST', `/api/facts/${made[2]}/star`, {})).status < 300);
    assert.ok((await app.call(ann, 'POST', '/api/comments', { target_type: 'fact', target_id: made[2], body_html: '<p>Why?</p>' })).status < 300);
    return { p, made };
  };
  // The statements an export sends, counted in its own process: the answer itself is a file.
  const exported = (p) => {
    const file = path.join(app.dir, 'storage', `counted-${p}.zip`);
    const code = `require 'src/bootstrap.php'; $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer ' . $argv[1];
      register_shutdown_function(function () { fwrite(STDERR, 'QUERIES=' . App\\Db::$queries); });
      App\\Controllers\\ExportController::project(App\\Request::internal([], ['id' => ${p}]));`;
    const run = spawnSync('php', ['-r', code, key.token], { cwd: app.dir, maxBuffer: 64 * 1024 * 1024 });
    fs.writeFileSync(file, run.stdout);
    const facts = JSON.parse(execFileSync('python3', ['-c', 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nsys.stdout.write(z.read([x for x in z.namelist() if x.endswith("facts/facts.json")][0]).decode())', file], { encoding: 'utf8' }));
    return { facts, queries: Number(String(run.stderr).match(/QUERIES=(\d+)/)?.[1]) };
  };
  const small = await project(10); const large = await project(90);
  const few = exported(small.p); const many = exported(large.p);
  assert.equal(few.facts.length, 10); assert.equal(many.facts.length, 90);
  assert.ok(many.queries <= few.queries + 5, `no query per fact: ${few.queries} for 10 facts, ${many.queries} for 90`);
  for (const id of large.made.slice(0, 4)) {
    const page = (await app.call(key, 'GET', `/api/facts/${id}`)).data;
    const copy = many.facts.find((f) => f.id === id);
    for (const k of ['revisions', 'reviews', 'deps', 'dependents', 'sources', 'starred_by', 'source_checks', 'proofs', 'rephrasings', 'text_refs', 'ai_pending', 'repairs', 'history', 'latex', 'last_activity_id', 'status', 'proof_text']) {
      const plain = k === 'revisions' ? copy[k].map(({ sources, ...r }) => r) : copy[k];
      assert.deepEqual(plain, page[k], `${k} of fact ${id}`);
    }
  }
  assert.equal(many.facts.find((f) => f.id === large.made[2]).comments.length, 1, 'comments stay with their own fact');
  assert.equal(many.facts.filter((f) => f.comments.length).length, 1);
  assert.equal(many.facts.find((f) => f.id === large.made[1]).revisions.length, 2);
  const page = async (p) => {
    const audit = (await app.call(ann, 'POST', `/api/projects/${p}/audit-keys`, { label: 'ahead', days: 1 })).data.token;
    const r = await fetch(`${app.base}/api/audit/facts?offset=0`, { headers: { Authorization: `Bearer ${audit}`, Accept: 'application/json' } });
    return Number((r.headers.get('server-timing') || '').match(/db;desc="(\d+) queries"/)?.[1]);
  };
  const [a, b] = [await page(small.p), await page(large.p)];
  assert.ok(b <= a + 5, `no query per fact on an audit page: ${a} for 10 facts, ${b} for a full page`);
});

// The tests run on SQLite, which accepts "SELECT id, * FROM facts"; the live site runs MySQL, which does not. Found on rereading, before release.
test('queries read ahead are written the way MySQL accepts them', () => {
  const many = (column, sql) => execFileSync('php', ['-r', "require 'src/Ahead.php'; echo App\\Ahead::many($argv[1], $argv[2]);", column, sql], { encoding: 'utf8' });
  assert.equal(many('id', 'SELECT * FROM facts WHERE id IN (?)'), 'SELECT *, id AS ahead_id FROM facts WHERE id IN (?)');
  assert.equal(many('s.fact_id', 'SELECT s.*, u.name FROM fact_sources s'), 'SELECT s.fact_id AS ahead_id, s.*, u.name FROM fact_sources s');
  assert.equal(many('f.id', 'SELECT DISTINCT d.fact_id FROM facts f'), 'SELECT DISTINCT f.id AS ahead_id, d.fact_id FROM facts f');
});

// The page names every module main.js imports, so that a browser asks for all of them at once rather than one level at a time.
test('the application page preloads the whole static module graph of main.js, and no page loaded later', async () => {
  const r = await fetch(app.base + '/');
  const html = await r.text();
  const named = [...html.matchAll(/<link rel="modulepreload" href="assets\/js\/([^"]+)">/g)].map((m) => m[1]);
  assert.equal(new Set(named).size, named.length, 'each module once');
  const graph = new Set();
  const visit = (url) => {
    const rel = url.pathname.split('/assets/js/')[1];
    if (graph.has(rel)) return;
    graph.add(rel);
    const source = fs.readFileSync(url, 'utf8');
    for (const [, p] of source.matchAll(/^(?:import|export)\s[^;]*?\sfrom\s*['"](\.\.?\/[^'"]+)['"]/gms)) visit(new URL(p, url));
  };
  visit(new URL('../public/assets/js/main.js', import.meta.url));
  assert.match(html, /<script type="module" async src="assets\/js\/start\.js">/, 'start.js has its own script tag');
  assert.deepEqual(new Set([...named, 'start.js']), graph);
  assert.ok(graph.size > 30);
  assert.ok(!named.some((n) => /^views\/(?:facts|questions|ai|admin)\.js$/.test(n)), 'pages are loaded when opened');
  for (const n of named) assert.ok(fs.existsSync(new URL(`../public/assets/js/${n}`, import.meta.url)), n);
});
