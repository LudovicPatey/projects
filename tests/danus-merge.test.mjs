// A proof search builds on the project's database: every run first merges the platform's facts and strategies into Danus.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097'; const EVE = '0000-0003-1415-9265';
const CLIENT = path.resolve('client/oq.py');
let app; let ann; let key; let pid; let qid; let id; let tmp;

const LOAD = 'import importlib.util, json, sys, pathlib\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
const python = (code, env = {}) => spawnSync('python3', ['-c', code, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c'), ...env }, timeout: 60000 });

// A small stand-in for Danus's storage, with the same functions and the same rules: content-addressed facts, a refused
// revoked predecessor, revocation of everything built on a fact, and typed shared memory.
const STUB = {
  'danus/__init__.py': '',
  'danus/execution/__init__.py': '',
  'danus/execution/layout.py': 'import os, pathlib\ndef project_dir(name):\n    return pathlib.Path(os.environ["DANUS_AGENTS_ROOT"]) / name\n',
  'danus/core/__init__.py': `import hashlib, json, pathlib, shutil
class FactGraph:
    def __init__(self, root):
        self.facts = pathlib.Path(root) / "fact_graph" / "facts"; self.revoked = pathlib.Path(root) / "fact_graph" / "_revoked"
    def exists(self, fid): return (self.facts / f"{fid}.md").exists()
    def get_raw(self, fid):
        if not self.exists(fid): return None
        d = json.loads((self.facts / f"{fid}.md").read_text())
        return f"---\\nfact_id: {fid}\\n---\\n\\n## statement\\n\\n{d['statement']}\\n\\n## proof\\n\\n{d['proof']}\\n"
    def add(self, *, problem_id, author, statement, proof, predecessors=None, glossary_introduces=None, external_refs=None, intuition=""):
        for p in predecessors or []:
            if (self.revoked / f"{p}.md").exists(): raise ValueError("predecessor_revoked: " + p)
        fid = hashlib.sha256(json.dumps([problem_id, sorted(predecessors or []), sorted((glossary_introduces or {}).items()), statement, proof]).encode()).hexdigest()[:16]
        self.facts.mkdir(parents=True, exist_ok=True)
        (self.facts / f"{fid}.md").write_text(json.dumps({"author": author, "predecessors": predecessors or [], "statement": statement, "proof": proof, "refs": external_refs or []}))
        return fid
    def descendants(self, fid):
        out = []
        for p in self.facts.glob("*.md"):
            if fid in json.loads(p.read_text())["predecessors"]: out += [p.stem] + self.descendants(p.stem)
        return out
    def revoke(self, fid, reason):
        ids = [fid] + self.descendants(fid); self.revoked.mkdir(parents=True, exist_ok=True)
        for x in ids:
            if (self.facts / f"{x}.md").exists(): shutil.move(str(self.facts / f"{x}.md"), str(self.revoked / f"{x}.md"))
        return ids
class GlobalMemory:
    def __init__(self, root): self.dir = pathlib.Path(root) / "global_memory"
    def append(self, kind, claim, evidence, author, *, verifiable=None, links=None, glossary=None, **extra):
        if verifiable and not evidence.strip(): raise ValueError("evidence")
        self.dir.mkdir(parents=True, exist_ok=True)
        n = sum(1 for _ in self.dir.glob("*.jsonl")) * 1000 + len((self.dir / f"{kind}.jsonl").read_text().splitlines() if (self.dir / f"{kind}.jsonl").exists() else [])
        gid = f"{kind[:2]}{n:06d}"
        with open(self.dir / f"{kind}.jsonl", "a") as f: f.write(json.dumps({"id": gid, "kind": kind, "claim": claim, "evidence": evidence, "author": author, "verifiable": verifiable, "links": links or {}, **extra}) + "\\n")
        return gid
`,
};

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN); await app.signIn(EVE);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Merge', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Triples?' })).data.id;
  const F = (ref, extra) => ({ ref, title: ref, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `S ${ref}.`, proof_text: `P ${ref}.`, ...extra });
  id = Object.fromEntries((await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: [
    F('base'), F('above', { depends_on: ['base'] }), F('loose', { depends_on: ['above'] }), F('doubt'),
  ] })).data.created.map((x) => [x.ref, x.id]));
  for (const f of ['base', 'above', 'doubt']) await app.call(ann, 'POST', `/api/facts/${id[f]}/reviews`, { verdict: 'correct' });
  await app.call(ann, 'POST', `/api/facts/${id.doubt}/reviews`, { verdict: 'incorrect', statement: 'false', body_text: 'Counterexample.' });
  await app.call(ann, 'POST', `/api/questions/${qid}/strategies`, { title: 'Use ultrafilters', body_text: 'Idempotents.', status: 'active' });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-merge-'));
  for (const [f, text] of Object.entries(STUB)) { fs.mkdirSync(path.dirname(path.join(tmp, 'stub', f)), { recursive: true }); fs.writeFileSync(path.join(tmp, 'stub', f), text); }
});
after(() => { app?.stop(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

test('the platform gives a proof search every fact, what it may build on, and the question\'s strategies', async () => {
  const r = await app.call(key, 'GET', `/api/projects/${pid}/proving-context?question=${qid}`);
  assert.equal(r.status, 200);
  const f = Object.fromEntries(r.data.facts.map((x) => [x.title, x]));
  assert.equal(f.base.trusted, true); assert.equal(f.above.trusted, true); assert.deepEqual(f.above.deps, [id.base]);
  assert.equal(f.loose.trusted, false, 'nobody checked it'); assert.equal(f.doubt.trusted, false, 'disputed'); assert.equal(f.doubt.status, 'disputed');
  assert.equal(f.above.statement, 'S above.'); assert.equal(f.above.proof, 'P above.'); assert.equal(f.above.revision, 1);
  assert.deepEqual(r.data.strategies.map((s) => [s.title, s.status, s.body]), [['Use ultrafilters', 'active', 'Idempotents.']]);
  const eve = await app.signIn(EVE);
  assert.equal((await app.call(eve, 'GET', `/api/projects/${pid}/proving-context`)).status, 403);
});

test('the merge puts established facts in the graph, the others in memory as claims, and only adds what changed', async () => {
  const ctx = (await app.call(key, 'GET', `/api/projects/${pid}/proving-context?question=${qid}`)).data;
  const root = path.join(tmp, 'projects'); fs.mkdirSync(path.join(root, 'oq1q1'), { recursive: true });
  const run = (data) => {
    const r = python(`${LOAD}\nimport subprocess, os\np = subprocess.run([sys.executable, "-c", oq.DANUS_MERGE, "oq1q1"], input=sys.stdin.read() if False else ${JSON.stringify(JSON.stringify(data))}, capture_output=True, text=True, env={**os.environ, "PYTHONPATH": ${JSON.stringify(path.join(tmp, 'stub'))}, "DANUS_AGENTS_ROOT": ${JSON.stringify(root)}})\nprint(p.stdout.strip() or p.stderr)`);
    assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const first = run({ facts: ctx.facts, strategies: ctx.strategies, own_strategies: [] });
  assert.deepEqual([first.facts, first.claims, first.strategies, first.building_on], [2, 1, 1, 2]);
  const map = JSON.parse(fs.readFileSync(path.join(root, 'oq1q1/platform_map.json'))).facts;
  const facts = path.join(root, 'oq1q1/fact_graph/facts');
  const above = JSON.parse(fs.readFileSync(path.join(facts, `${map[id.above].danus}.md`)));
  assert.equal(above.author, 'platform'); assert.deepEqual(above.predecessors, [map[id.base].danus], 'its dependencies are Danus ids');
  const claim = JSON.parse(fs.readFileSync(path.join(root, 'oq1q1/global_memory/conclusion.jsonl'), 'utf8').trim());
  assert.equal(claim.claim, 'S loose.'); assert.equal(claim.evidence, 'P loose.'); assert.equal(claim.verifiable, true); assert.equal(claim.platform_id, id.loose);
  assert.equal(map[id.loose].gm, claim.id); assert.equal(map[id.doubt].danus, null);
  assert.match(fs.readFileSync(path.join(root, 'oq1q1/global_memory/direction.jsonl'), 'utf8'), /Use ultrafilters \(team strategy \d+, active\)/, 'named as the agents cite it');
  assert.deepEqual(run({ facts: ctx.facts, strategies: ctx.strategies }), { facts: 0, claims: 0, known: 0, revoked: 0, strategies: 0, building_on: 2 }, 'nothing new');
  // The base is disputed on the platform: it leaves Danus, with what was built on it.
  const changed = ctx.facts.map((f) => (f.id === id.base ? { ...f, status: 'disputed', trusted: false } : f.id === id.above ? { ...f, trusted: false } : f));
  const third = run({ facts: changed, strategies: ctx.strategies, own_strategies: [ctx.strategies[0].id] });
  assert.equal(third.revoked, 2); assert.equal(third.building_on, 0); assert.equal(third.claims, 1, 'the fact above becomes a claim to check');
});

// Regression (live, 1 and 2 December 2026): every new proof, added dependency or relink of a platform fact took its Danus fact back,
// with all Danus had proved from it (35, then 43, then 67 facts). The agents proved them again under new ids, which reached the
// platform as duplicates of facts it had (1833 and 1846, 1844 and 1845).
test('a new proof or new links keep the Danus fact and what was built on it; a new statement takes them back', async () => {
  const ctx = (await app.call(key, 'GET', `/api/projects/${pid}/proving-context?question=${qid}`)).data;
  const root = path.join(tmp, 'keep'); fs.mkdirSync(path.join(root, 'oq1q1'), { recursive: true });
  const run = (data) => {
    const r = python(`${LOAD}\nimport subprocess, os\np = subprocess.run([sys.executable, "-c", oq.DANUS_MERGE, "oq1q1"], input=${JSON.stringify(JSON.stringify(data))}, capture_output=True, text=True, env={**os.environ, "PYTHONPATH": ${JSON.stringify(path.join(tmp, 'stub'))}, "DANUS_AGENTS_ROOT": ${JSON.stringify(root)}})\nprint(p.stdout.strip() or p.stderr)`);
    assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const mapOf = () => JSON.parse(fs.readFileSync(path.join(root, 'oq1q1/platform_map.json'))).facts;
  run({ facts: ctx.facts, strategies: [] });
  const before = mapOf();
  // An older map has no statement digest: the statement in the graph decides.
  const old = { facts: Object.fromEntries(Object.entries(before).map(([k, e]) => { const { s: _, ...rest } = e; return [k, rest]; })), strategies: {} };
  fs.writeFileSync(path.join(root, 'oq1q1/platform_map.json'), JSON.stringify(old));
  const reproved = ctx.facts.map((f) => (f.id === id.base ? { ...f, proof: 'A repaired proof.', deps: [id.doubt], revision: 2 } : f));
  const kept = run({ facts: reproved, strategies: [] });
  assert.equal(kept.revoked, 0, 'nothing taken back'); assert.equal(kept.kept, 1); assert.equal(kept.building_on, 2);
  assert.equal(mapOf()[id.base].danus, before[id.base].danus); assert.equal(mapOf()[id.above].danus, before[id.above].danus);
  assert.equal(run({ facts: reproved, strategies: [] }).kept, undefined, 'then nothing new');
  const restated = reproved.map((f) => (f.id === id.base ? { ...f, statement: 'S base, for triples.', original_statement: 'S base, for triples.' } : f));
  const changed = run({ facts: restated, strategies: [] });
  assert.equal(changed.revoked, 2, 'the fact and the one built on it'); assert.notEqual(mapOf()[id.base].danus, before[id.base].danus);
});

// Regression (live, 2 December 2026, client 1.25.3): six platform facts nobody had edited were taken back at the start of a run, with
// what Danus had built on them. The proof search reads each statement in the project notation, and that rewrite came or went as the
// notation changed ("colorings" and "colourings"): the wording changed, not the result.
test('a rewrite in the project notation that comes or goes keeps the Danus fact; a new written statement does not', async () => {
  const ctx = (await app.call(key, 'GET', `/api/projects/${pid}/proving-context?question=${qid}`)).data;
  const base = ctx.facts.find((f) => f.id === id.base);
  assert.equal(base.original_statement, 'S base.', 'the platform sends the fact as written'); assert.ok('original_glossary' in base);
  const root = path.join(tmp, 'rewrite'); fs.mkdirSync(path.join(root, 'oq1q1'), { recursive: true });
  const run = (data) => {
    const r = python(`${LOAD}\nimport subprocess, os\np = subprocess.run([sys.executable, "-c", oq.DANUS_MERGE, "oq1q1"], input=${JSON.stringify(JSON.stringify(data))}, capture_output=True, text=True, env={**os.environ, "PYTHONPATH": ${JSON.stringify(path.join(tmp, 'stub'))}, "DANUS_AGENTS_ROOT": ${JSON.stringify(root)}})\nprint(p.stdout.strip() or p.stderr)`);
    assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const mapOf = () => JSON.parse(fs.readFileSync(path.join(root, 'oq1q1/platform_map.json'))).facts;
  const rewritten = ctx.facts.map((f) => (f.id === id.base ? { ...f, statement: 'S base, in the project notation.', glossary: { S: 'the project symbol' } } : f));
  run({ facts: rewritten, strategies: [] });
  const before = mapOf()[id.base].danus;
  assert.equal(run({ facts: ctx.facts, strategies: [] }).revoked, 0, 'the rewrite went: same result'); assert.equal(mapOf()[id.base].danus, before);
  assert.equal(run({ facts: rewritten, strategies: [] }).revoked, 0, 'and came back'); assert.ok(mapOf()[id.above].danus);
  // A map written before the written statement was known: Danus's text matches the rewrite or the written statement.
  const old = JSON.parse(fs.readFileSync(path.join(root, 'oq1q1/platform_map.json')));
  for (const e of Object.values(old.facts)) delete e.o;
  fs.writeFileSync(path.join(root, 'oq1q1/platform_map.json'), JSON.stringify(old));
  const reproved = rewritten.map((f) => (f.id === id.base ? { ...f, proof: 'Another proof.' } : f));
  assert.equal(run({ facts: reproved, strategies: [] }).revoked, 0, 'Danus has the text of the rewrite it was given');
  const edited = ctx.facts.map((f) => (f.id === id.base ? { ...f, statement: 'S base, for triples.', original_statement: 'S base, for triples.' } : f));
  assert.equal(run({ facts: edited, strategies: [] }).revoked, 2, 'a new written statement takes it back, with what rests on it');
});

test('a merge on the real Danus, when this computer has it', { skip: !fs.existsSync(path.join(os.homedir(), '.config/open-questions/danus-native/danus/runtime/venv/bin/python')) }, async () => {
  const ctx = (await app.call(key, 'GET', `/api/projects/${pid}/proving-context?question=${qid}`)).data;
  const home = path.join(os.homedir(), '.config/open-questions/danus-native/danus');
  const root = path.join(tmp, 'real'); fs.mkdirSync(path.join(root, 'oq9'), { recursive: true });
  const code = spawnSync('python3', ['-c', `${LOAD}print(oq.DANUS_MERGE)`, CLIENT], { encoding: 'utf8' }).stdout;
  const r = spawnSync(path.join(home, 'runtime/venv/bin/python'), ['-c', code, 'oq9'], { cwd: home, input: JSON.stringify({ facts: ctx.facts, strategies: ctx.strategies }), encoding: 'utf8', env: { ...process.env, DANUS_AGENTS_ROOT: root } });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(out.building_on, 2); assert.equal(out.claims, 1);
  const files = fs.readdirSync(path.join(root, 'oq9/fact_graph/facts'));
  assert.equal(files.length, 2); assert.match(fs.readFileSync(path.join(root, 'oq9/fact_graph/facts', files[0]), 'utf8'), /author: platform/);
});

test('back on the platform: merged facts are not sent again, and Danus facts built on them rely on the platform facts', () => {
  const g = path.join(tmp, 'push/fact_graph/facts'); fs.mkdirSync(g, { recursive: true });
  const fact = (fid, author, preds, st) => fs.writeFileSync(path.join(g, `${fid}.md`), `---\nfact_id: ${fid}\nauthor: ${author}\npredecessors: [${preds.join(', ')}]\n---\n\n## statement\n\n${st}\n\n## proof\n\nP.\n`);
  fact('aaaaaaaaaaaaaaaa', 'platform', [], 'Merged.'); fact('bbbbbbbbbbbbbbbb', 'w1', ['aaaaaaaaaaaaaaaa'], 'New.'); fact('cccccccccccccccc', 'w1', [], 'Sent before.');
  const r = python(`${LOAD}
class Api:
    posts = []
    def post(self, path, body=None): self.posts.append(body); return {"created": [{"id": 50}], "skipped": []}
api = Api()
print(json.dumps(oq.danus_push(api, pathlib.Path(${JSON.stringify(path.join(tmp, 'push/fact_graph'))}), 1, "m", False, skip={"cccccccccccccccc"}, translate={"aaaaaaaaaaaaaaaa": 7})))
print(json.dumps([[f["fact_id"], f["predecessors"], "author" in f] for f in api.posts[0]["facts"]]))
`);
  assert.equal(r.status, 0, r.stderr);
  const [res, sent] = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(res, [[50], 0]); assert.deepEqual(sent, [['bbbbbbbbbbbbbbbb', ['7'], false]]);
});

// A run's strategy waited for its first fact: the copy of Danus's graph reported success only when it held facts, and the state the
// agents had written stayed off the platform (live Hindman, question 12: nothing after an hour of search).
test('the state of the search is shared before the search has any fact', () => {
  const g = path.join(tmp, 'nofacts');
  const r = python(`${LOAD}
oq.load_config = lambda: {"url": "https://example.test"}
class Api:
    calls = []
    def post(self, p, body=None): self.calls.append(["POST", p, body]); return {"id": 44}
    def patch(self, p, body=None): self.calls.append(["PATCH", p, body]); return {}
# Danus's side: shared memory with the state of the search, and no fact yet. The copy goes through the real fetch_graph.
src = pathlib.Path(${JSON.stringify(g)} + "-danus"); (src / "global_memory").mkdir(parents=True, exist_ok=True)
(src / "global_memory" / "direction.jsonl").write_text(json.dumps({"claim": "Code the triple jump in a limit of limits.", "evidence": "", "timestamp_utc": "2026-12-04T13:00:00"}) + "\\n")
class Vm:
    env = None
    def command(self, c): return ["sh", "-c", f"cd '{src}' && tar -cf - global_memory"]
api = Api(); run = oq.DanusRun()
s = run.write(model="gpt-x", engine="codex", question_id=5, project_id=1)
g = pathlib.Path(${JSON.stringify(g)})
dm = oq.DanusManager()
run.sync(api, dm, Vm(), "oq1q5nofacts", g, s)
print(json.dumps([[c[0], c[1]] for c in api.calls]))
`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').at(-1)), [['POST', '/api/questions/5/strategies']]);
});

test('the verifier\'s verdicts on the team\'s claims become reviews, and Danus\'s summary a strategy of the question', () => {
  const g = path.join(tmp, 'sync'); fs.mkdirSync(path.join(g, 'global_memory'), { recursive: true });
  const line = (x) => `${JSON.stringify(x)}\n`;
  fs.writeFileSync(path.join(g, 'global_memory/verification.jsonl'), line({ verdict: 'wrong', evidence: 'Step 2 fails.', links: { source_id: 'g1' } }) + line({ verdict: 'correct', fact_id: 'ffffffffffffffff', links: { source_id: 'g1' } }) + line({ verdict: 'wrong', evidence: 'No.', links: { source_id: 'g2' } }) + line({ verdict: 'correct', fact_id: 'eeee', links: { source_id: 'other' } }));
  fs.writeFileSync(path.join(g, 'global_memory/elaboration.jsonl'), line({ claim: 'Pairs are done.', evidence: 'Triples remain.' }));
  const r = python(`${LOAD}
oq.load_config = lambda: {"url": "https://example.test"}
class Api:
    calls = []
    def post(self, p, body=None): self.calls.append(["POST", p, body]); return {"id": 33}
    def patch(self, p, body=None): self.calls.append(["PATCH", p, body]); return {}
api = Api(); run = oq.DanusRun()
s = run.write(model="gpt-x", question_id=5, project_id=1)
g = pathlib.Path(${JSON.stringify(g)})
print(json.dumps(run.checks(api, g, {"11": {"gm": "g1"}, "12": {"gm": "g2"}}, s)))
run.checks(api, g, {"11": {"gm": "g1"}, "12": {"gm": "g2"}}, s)
run.share_strategy(api, g, s, "oq1q5"); run.share_strategy(api, g, s, "oq1q5")
(g / "global_memory" / "master_guidance.jsonl").write_text(json.dumps({"claim": "Try colorings of triples.", "evidence": ""}) + "\\n")
run.share_strategy(api, g, s, "oq1q5")
print(json.dumps(api.calls))
print(json.dumps(oq.danus_memo("oq1q5")))
`);
  assert.equal(r.status, 0, r.stderr);
  const [promoted, calls, memo] = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(promoted, { ffffffffffffffff: 11 }, 'the verified fact is the platform fact, not a new one');
  const reviews = calls.filter((c) => c[1].endsWith('/reviews'));
  assert.deepEqual(reviews.map((c) => [c[1], c[2].verdict, c[2].ai_model]), [['/api/facts/11/reviews', 'correct', 'gpt-x'], ['/api/facts/12/reviews', 'gap', 'gpt-x']], 'once each');
  assert.match(reviews[1][2].body_text, /did not accept this proof as written\. No\./);
  const strat = calls.filter((c) => !c[1].endsWith('/reviews'));
  assert.deepEqual(strat.map((c) => [c[0], c[1]]), [['POST', '/api/questions/5/strategies'], ['PATCH', '/api/strategies/33']], 'created once, then revised when it changes');
  assert.match(strat[0][2].body_text, /State of the search[\s\S]*Pairs are done\.[\s\S]*Triples remain\./); assert.match(strat[1][2].body_text, /Next steps[\s\S]*colorings of triples/);
  assert.equal(memo.strategy, 33);
});

test('runs on one question share one Danus project, which a later run continues', () => {
  const r = python(`${LOAD}
print(oq.danus_question({"question_id": 4}), oq.danus_question({"source_type": "question", "source_id": 6}), oq.danus_question({"source_type": "fact", "source_id": 6}))
print("source_id" in oq.DANUS_DATABASE_NOTE and "do not prove them again" in oq.DANUS_DATABASE_NOTE)
`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), ['4 6 None', 'True']);
  const src = fs.readFileSync(CLIENT, 'utf8');
  assert.match(src, /name = f"oq\{s\['project_id'\]\}q\{qid\}" if qid else f"oq\{s\['project_id'\]\}"/);
  assert.match(src, /self\.merge\(api, dm, vm, s, name\)\n(?:.*\n){0,3}\s+p = dm\.sh\(vm, f"cd \{DANUS_HOME\} && bin\/danus start/, 'every start merges first, resumes included');
});

// Regression (live, 2 December 2026): statements named platform facts merged into Danus by their Danus ids, which mean nothing on
// the platform, and the client forgot which copies the platform had recognised, so facts built on them could not name them.
test('sending names platform facts in the text, and remembers the copies the platform already had', () => {
  const g = path.join(tmp, 'alias/fact_graph/facts'); fs.mkdirSync(g, { recursive: true });
  const fact = (fid, author, preds, st) => fs.writeFileSync(path.join(g, `${fid}.md`), `---\nfact_id: ${fid}\nauthor: ${author}\npredecessors: [${preds.join(', ')}]\n---\n\n## statement\n\n${st}\n\n## proof\n\nBy fact aaaaaaaaaaaaaaaa.\n\n`);
  fact('aaaaaaaaaaaaaaaa', 'platform', [], 'Merged.'); fact('dddddddddddddddd', 'w1', ['aaaaaaaaaaaaaaaa'], 'As fact aaaaaaaaaaaaaaaa says.');
  const r = python(`${LOAD}
class Api:
    posts = []
    def post(self, path, body=None): self.posts.append(body); return {"created": [], "skipped": [{"ref": "dddddddddddddddd", "id": 9, "reason": "same_statement"}]}
api = Api(); aliases = {}
oq.danus_push(api, pathlib.Path(${JSON.stringify(path.join(tmp, 'alias/fact_graph'))}), 1, "m", False, translate={"aaaaaaaaaaaaaaaa": 7}, aliases=aliases)
f = api.posts[0]["facts"][0]
print(json.dumps([f["statement"], f["proof"], aliases]))
`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim()), ['As fact @{fact:7} says.', 'By fact @{fact:7}.', { dddddddddddddddd: 9 }]);
});

// Regression (live, 2 December 2026): the strategy "Proof search with Danus" still showed an elaboration of the evening before, a
// correction of attribution, while the agents had written three newer states of the search, as directions that supersede the last.
test('the shared state of the search is the latest summary, elaboration or direction, never the team\'s own strategies', () => {
  const g = path.join(tmp, 'state'); fs.mkdirSync(path.join(g, 'global_memory'), { recursive: true });
  const line = (x) => `${JSON.stringify(x)}\n`;
  fs.writeFileSync(path.join(g, 'global_memory/elaboration.jsonl'), line({ timestamp_utc: '2026-12-01T22:50:45', author: 'high', claim: 'Correction of attribution.', evidence: '' }));
  fs.writeFileSync(path.join(g, 'global_memory/direction.jsonl'), line({ timestamp_utc: '2026-12-02T09:19:13', author: 'high', claim: 'Q10 state at the end of round 19.', evidence: 'Open problems.' }) + line({ timestamp_utc: '2026-12-02T10:00:00', author: 'platform', claim: 'Use ultrafilters (team strategy 3, active)', evidence: '' }));
  const r = python(`${LOAD}
oq.load_config = lambda: {"url": "https://example.test"}
class Api:
    calls = []
    def post(self, p, body=None): self.calls.append(["POST", p, body]); return {"id": 40}
    def patch(self, p, body=None): self.calls.append(["PATCH", p, body]); return {}
api = Api(); run = oq.DanusRun()
s = run.write(model="claude-fable-5-2", question_id=10, project_id=1)
run.share_strategy(api, pathlib.Path(${JSON.stringify(g)}), s, "oq1q10state")
print(json.dumps(api.calls[0][2]["body_text"]))
`);
  assert.equal(r.status, 0, r.stderr);
  const body = JSON.parse(r.stdout.trim());
  assert.match(body, /State of the search\*\*\n\nQ10 state at the end of round 19\.\n\nOpen problems\./);
  assert.doesNotMatch(body, /Correction of attribution|Use ultrafilters/);
});

// Regression (live, 2 December 2026, client 1.25.5): 42 platform facts were dropped at the start of a run after another member's
// client rewrote them in the project notation. The written statement was recorded only for facts that changed in a merge, so the
// 61 others, merged under older clients, were still compared by the text of an older rewrite.
test('a merge records the written statement of the facts that did not change, so that a later rewrite keeps them', async () => {
  const ctx = (await app.call(key, 'GET', `/api/projects/${pid}/proving-context?question=${qid}`)).data;
  const root = path.join(tmp, 'backfill'); fs.mkdirSync(path.join(root, 'oq1q1'), { recursive: true });
  const run = (data) => {
    const r = python(`${LOAD}\nimport subprocess, os\np = subprocess.run([sys.executable, "-c", oq.DANUS_MERGE, "oq1q1"], input=${JSON.stringify(JSON.stringify(data))}, capture_output=True, text=True, env={**os.environ, "PYTHONPATH": ${JSON.stringify(path.join(tmp, 'stub'))}, "DANUS_AGENTS_ROOT": ${JSON.stringify(root)}})\nprint(p.stdout.strip() or p.stderr)`);
    assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const file = path.join(root, 'oq1q1/platform_map.json');
  const first = ctx.facts.map((f) => (f.id === id.base ? { ...f, statement: 'S base, in an older rewrite.' } : f));
  run({ facts: first, strategies: [] });
  // As an older client left it: no written statement recorded.
  const old = JSON.parse(fs.readFileSync(file)); for (const e of Object.values(old.facts)) { delete e.o; delete e.s; } fs.writeFileSync(file, JSON.stringify(old));
  const before = old.facts[id.base].danus;
  assert.equal(run({ facts: first, strategies: [] }).revoked, 0, 'nothing changed');
  assert.ok(JSON.parse(fs.readFileSync(file)).facts[id.base].o, 'the written statement is recorded all the same');
  const rewritten = ctx.facts.map((f) => (f.id === id.base ? { ...f, statement: 'S base, in a new rewrite.' } : f));
  assert.equal(run({ facts: rewritten, strategies: [] }).revoked, 0, 'another rewrite keeps the fact');
  assert.equal(JSON.parse(fs.readFileSync(file)).facts[id.base].danus, before);
});

// Regression (live, 2 December 2026, client 1.25.5): the strategy showed "NEW ROUTE TO A POSITIVE ANSWER OF Q10 WITH n = 3" as the
// state of the search, although five minutes later the agent had recorded, as a counterexample, that the lemma it rested on is false.
test('the shared state carries what the agents found since against it, and not what came before', () => {
  const g = path.join(tmp, 'since'); fs.mkdirSync(path.join(g, 'global_memory'), { recursive: true });
  const line = (x) => `${JSON.stringify(x)}\n`;
  fs.writeFileSync(path.join(g, 'global_memory/direction.jsonl'), line({ timestamp_utc: '2026-12-02T10:33:53', author: 'high', claim: 'NEW ROUTE with n = 3.', evidence: '' }));
  fs.writeFileSync(path.join(g, 'global_memory/counterexample.jsonl'), line({ timestamp_utc: '2026-12-02T09:00:00', author: 'high', claim: 'An older refutation.' }) + line({ timestamp_utc: '2026-12-02T10:38:36', author: 'high', claim: 'CORRECTION: the flat extension lemma is FALSE.' }));
  fs.writeFileSync(path.join(g, 'global_memory/dead_end.jsonl'), line({ timestamp_utc: '2026-12-02T10:40:00', author: 'platform', claim: 'A strategy of the team.' }));
  const r = python(`${LOAD}
oq.load_config = lambda: {"url": "https://example.test"}
class Api:
    calls = []
    def post(self, p, body=None): self.calls.append(["POST", p, body]); return {"id": 41}
    def patch(self, p, body=None): self.calls.append(["PATCH", p, body]); return {}
api = Api(); run = oq.DanusRun()
s = run.write(model="claude-fable-5-2", question_id=10, project_id=1)
run.share_strategy(api, pathlib.Path(${JSON.stringify(g)}), s, "oq1q10since")
print(json.dumps(api.calls[0][2]["body_text"]))
`);
  assert.equal(r.status, 0, r.stderr);
  const body = JSON.parse(r.stdout.trim());
  assert.match(body, /NEW ROUTE with n = 3\.[\s\S]*\*\*Found since\*\*\n\nCORRECTION: the flat extension lemma is FALSE\./);
  assert.doesNotMatch(body, /An older refutation|A strategy of the team/);
});

// Regression (live, 2 December 2026): a run on ChatGPT failed five rounds in a row within 40 seconds ("The 'fable' model is not
// supported when using Codex with a ChatGPT account") and then showed "running" for an hour with nothing at work. The Danus project
// had been made by a run on Claude, and each agent's .role file, which overrides every setting, still named Claude's model.
test('each run gives every agent its own model, and a run whose agents all failed stops and says why', () => {
  const root = path.join(tmp, 'roles/oq1q10'); fs.mkdirSync(path.join(root, 'workers/high'), { recursive: true }); fs.mkdirSync(path.join(root, 'workers/xhigh'), { recursive: true });
  fs.writeFileSync(path.join(root, 'workers/high/.role'), 'MODEL=fable\nREASONING_EFFORT=high\nROLE=high\n');
  fs.writeFileSync(path.join(root, 'workers/xhigh/.role'), 'ROLE=xhigh\n');
  const r = python(`${LOAD}
import subprocess
p = subprocess.run([sys.executable, "-c", oq.DANUS_SET_MODEL, ${JSON.stringify(root)}, "gpt-6-astra"], capture_output=True, text=True)
print(json.dumps([p.returncode, p.stdout.split()]))
print(json.dumps([oq.danus_agents_failed('{"state": "error", "error": "5 consecutive failed rounds"}\\n{"state": "error", "error": "x"}'),
                  oq.danus_agents_failed('{"state": "error"}{"state": "running"}'), oq.danus_agents_failed('')]))
`);
  assert.equal(r.status, 0, r.stderr);
  const [[code, changed], failed] = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(code, 0); assert.deepEqual(changed, ['high', 'xhigh']);
  assert.equal(fs.readFileSync(path.join(root, 'workers/high/.role'), 'utf8'), 'MODEL=gpt-6-astra\nREASONING_EFFORT=high\nROLE=high\n');
  assert.equal(fs.readFileSync(path.join(root, 'workers/xhigh/.role'), 'utf8'), 'MODEL=gpt-6-astra\nROLE=xhigh\n');
  assert.deepEqual(failed, ['5 consecutive failed rounds', null, null]);
  const src = fs.readFileSync(CLIENT, 'utf8');
  assert.match(src, /DANUS_SET_MODEL\)\} runtime\/projects\/\{name\} \{q\(s\['model'\]\)\}[\s\S]{0,300}bin\/danus start \{name\}/, 'set before every start');
  assert.match(src, /failed = danus_agents_failed\(/, 'checked while the run goes on');
});

// Asked on 4 December 2026: a member's strategy showed nothing when Danus pursued it. The team's strategies enter Danus named
// "team strategy N"; the search's state says which it develops, by a link or by that name, and the shared strategy follows them.
test('the shared state names the team strategies the search follows, and only those merged into it', () => {
  const g = path.join(tmp, 'follows'); fs.mkdirSync(path.join(g, 'global_memory'), { recursive: true });
  const line = (x) => `${JSON.stringify(x)}\n`;
  fs.writeFileSync(path.join(g, 'platform_map.json'), JSON.stringify({ facts: {}, strategies: { 7: { h: 'x', gm: 'gm-team-7' }, 8: { h: 'y', gm: 'gm-team-8' }, 9: { h: 'z', gm: 'gm-team-9' } } }));
  fs.writeFileSync(path.join(g, 'global_memory/elaboration.jsonl'), line({ timestamp_utc: '2026-12-04T10:00:00', author: 'high', claim: 'Pursuing the Milliken-Taylor route, team strategy 9, and team strategy 55.', evidence: '', links: { team_strategies: [7] } }));
  fs.writeFileSync(path.join(g, 'global_memory/master_guidance.jsonl'), line({ timestamp_utc: '2026-12-04T10:05:00', author: 'main', claim: 'Next: the coding step.', evidence: '', links: { predecessors: ['gm-team-8'] } }));
  const r = python(`${LOAD}
oq.load_config = lambda: {"url": "https://example.test"}
class Api:
    calls = []
    def post(self, p, body=None): self.calls.append(["POST", p, body]); return {"id": 42}
    def patch(self, p, body=None): self.calls.append(["PATCH", p, body]); return {}
api = Api(); run = oq.DanusRun()
s = run.write(model="claude-fable-5-2", question_id=10, project_id=1)
g = pathlib.Path(${JSON.stringify(g)})
run.share_strategy(api, g, s, "oq1q10follows")
run.share_strategy(api, g, s, "oq1q10follows")
(g / "global_memory/master_guidance.jsonl").write_text(json.dumps({"timestamp_utc": "2026-12-04T11:00:00", "author": "main", "claim": "Next: same.", "evidence": ""}) + "\\n")
(g / "global_memory/elaboration.jsonl").write_text(json.dumps({"timestamp_utc": "2026-12-04T11:00:00", "author": "high", "claim": "Pursuing the Milliken-Taylor route, team strategy 9, and team strategy 55.", "evidence": "", "links": {"team_strategies": [7]}}) + "\\n")
run.share_strategy(api, g, s, "oq1q10follows")
print(json.dumps([[c[0], c[2]["follows"]] for c in api.calls]))
`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim()), [['POST', [{ id: 7 }, { id: 8 }, { id: 9 }]], ['PATCH', [{ id: 7 }, { id: 9 }]]],
    'a link, the note of a strategy among its links, or its name; 55 was never merged; no new version when nothing changed; a dropped one goes');
});

test('the team strategies enter Danus under the name the agents cite', () => {
  assert.match(fs.readFileSync(CLIENT, 'utf8'), /claim=s\["title"\] \+ " \(team strategy " \+ sid \+ ", "/);
  const r = python(`${LOAD}print(oq.DANUS_DATABASE_NOTE)`);
  assert.match(r.stdout, /links=\{"team_strategies": \[N\]\}/);
});
