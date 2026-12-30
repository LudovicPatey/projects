// Regression (30 December 2026, rounds 1081, 1088, 1092, 1099 and 1109): on a Windows computer, where ChatGPT cannot read its folder, every
// plan of a proof search failed with "The AI did not confirm it read lead.json. The JSON was too large to include in the prompt." Its
// workers could submit nothing, so they kept whole proofs in their notes, and the lead's file held the last 300 notes uncut.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const CLIENT = path.resolve(process.env.OQ_TEST_CLIENT || 'client/oq.py');
const LOAD = 'import importlib.util, json, sys, types, pathlib\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
let app; let owner; let key; let pid;
before(async () => {
  app = await startApp(); owner = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Long notes' })).data.id;
  key = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());
const python = (code) => {
  const r = spawnSync('python3', ['-c', LOAD + code, CLIENT], { encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: app.dir, OQ_CONFIG_DIR: path.join(app.dir, 'c') } });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
};

test('a ChatGPT that cannot read its folder still plans a search whose notes hold long proofs', async () => {
  const q = (await app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title: 'Q?' })).data.id;
  const c = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: q, goal: '' })).data.id;
  const claim = async () => (await app.call(key, 'POST', `/api/prover/campaigns/${c}/rounds`, { engine: 'codex', ai_model: 'gpt-6.3-astra', client_name: 't' })).data.round;
  const first = await claim();
  await app.call(key, 'POST', `/api/prover/rounds/${first.id}/lead`, { summary: 'S', elaboration: '', guidance: 'G', lanes: [{ title: 'L', task: 'T' }], routes: [], checkpoint: null, stop: false });
  await app.call(key, 'POST', `/api/prover/rounds/${first.id}/finish`, { seconds: 1 });
  const worker = await claim();
  for (let i = 0; i < 30; i += 1) {
    const r = await app.call(key, 'POST', `/api/prover/rounds/${worker.id}/notes`, { kind: 'conclusion', claim: `Claim ${i}.`, evidence: `Proof ${i}. ${'By $x\\in A$. '.repeat(4000)}END${i}` });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  await app.call(key, 'POST', `/api/prover/rounds/${worker.id}/finish`, { seconds: 1, lane_done: { report: 'Done.' } });
  await app.call(key, 'POST', `/api/prover/campaigns/${c}/instructions`, { text: 'Compare the last two notes first.' });
  const bin = path.join(app.dir, 'fakebin'); fs.mkdirSync(bin); fs.mkdirSync(path.join(app.dir, 'c'));
  fs.writeFileSync(path.join(app.dir, 'c/config.json'), JSON.stringify({ url: app.base, key: key.token }));
  // It sees its prompt only, as Codex in the sandbox of Windows, and refuses one that is too long.
  fs.writeFileSync(path.join(bin, 'codex'), `#!/usr/bin/env python3
import json, os, re, sys
a = sys.argv[1:]
if "exec" not in a: sys.exit(1)
p = sys.stdin.read()
if len(p) > 1048576: print("Input exceeds the maximum length of 1048576 characters", file=sys.stderr); sys.exit(1)
if "You are the lead" in p: open(os.environ["HOME"] + "/lead-prompts", "a").write(p + "\\0")
m = re.search(r'"input_check": "(\\w+)"', p)
told = [int(i) for i in re.findall(r'"id": (\\d+),\\s*"text": "Compare', p)]
answer = {"summary": "Planned.", "elaboration": "", "guidance": "G", "lanes": [{"title": "A", "task": "T", "hard": False}], "routes": [], "checkpoint": None, "stop": False, "instructions": [{"id": i, "response": "Done."} for i in told], "ok": "ok", "input_check": m.group(1) if m else ""}
open(a[a.index("-o") + 1], "w").write(json.dumps(answer))
`, { mode: 0o755 });
  const r = spawnSync('python3', [CLIENT, 'prove', 'run', '--project', String(pid), '--question', String(q), '--workers', '1', '--once', '--provider', 'codex', '--model', 'gpt-6.3-astra', '--lead-model', 'gpt-6.3-astra', '--verifier', 'codex', '--verifier-model', 'gpt-6.3-astra'],
    { encoding: 'utf8', timeout: 90000, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: app.dir, CODEX_HOME: app.dir, OQ_CONFIG_DIR: path.join(app.dir, 'c'), OQ_PROVER_POLL: '0.2' } });
  const after_ = (await app.call(key, 'GET', `/api/prover/campaigns/${c}`)).data;
  assert.equal(after_.guidance.summary, 'Planned.', r.stdout + r.stderr);
  assert.equal(after_.instructions[0].status, 'applied');
  const sent = fs.readFileSync(path.join(app.dir, 'lead-prompts'), 'utf8').split('\0').filter(Boolean).pop();
  assert.ok(sent.length < 600000, `${sent.length}`); assert.match(sent, /Compare the last two notes first/);
  for (let i = 0; i < 30; i += 1) assert.ok(sent.includes(`Claim ${i}.`), `note ${i} is still named`);
  assert.match(sent, /note_search with a note's number reads that note whole/);
});

test('what is cut first is the evidence of old notes, and never what a member asked; a small file is left as it is', () => {
  const [same, sizes, kept] = python(`
note = lambda i, n: {"id": i, "kind": "conclusion", "claim": "c" * 100, "evidence": "e" * n}
small = {"problem": "P", "notes": [note(1, 50)], "member_instructions": []}
cut = oq.lead_file({"problem": "P", "notes": [note(i, 5000) for i in range(300)], "member_instructions": [{"id": 1, "text": "t" * 4000}]})
huge = oq.lead_file({"problem": "P" * 5000, "previous": {"guidance": "g" * 900000, "routes": [{"progress": "r" * 50000}] * 40}, "notes": [note(i, 60000) for i in range(300)], "rounds": [{"summary_text": "s" * 5000}] * 60,
  "newest_usable_facts": [{"statement": "x" * 600}] * 200, "closest_facts": [{"statement": "x" * 600}] * 80, "team_strategies": [{"text": "y" * 100000}] * 5, "member_instructions": [{"id": 1, "text": "t" * 4000}]})
size = lambda d: len(json.dumps(d, ensure_ascii=False, indent=1))
print(json.dumps([oq.lead_file(small) == small, [size(cut), size(huge)], [len(cut["notes"][0]["evidence"]), len(cut["notes"][-1]["evidence"]), len(cut["notes"]), len(huge["problem"]), len(huge["member_instructions"][0]["text"])]]))`);
  assert.equal(same, true); for (const n of sizes) assert.ok(n <= 500000, `${n}`);
  assert.ok(kept[0] < 1000 && kept[1] > 3900, JSON.stringify(kept)); assert.deepEqual(kept.slice(2), [300, 5000, 4000]);
});

test('a note is read whole by its number, in parts when it is long', () => {
  const got = python(`
class Api:
    def get(self, path): return {"notes": []}
box = oq.ProverToolbox(Api(), {"id": 1, "project_id": 1}, {"id": 2, "kind": "worker"}, types.SimpleNamespace(), pathlib.Path("."))
box.refresh = lambda force=False: None
box.notes = [{"id": 5979, "kind": "conclusion", "claim": "A bound.", "evidence": "a" * 45000 + "END", "fact_id": None, "ai_model": "m"}, {"id": 12, "kind": "plan", "claim": "Use 5979 again.", "evidence": "", "fact_id": None}]
first, second, words, none = [box.call("note_search", x)["results"] for x in ({"query": "5979"}, {"query": "note #5979", "part": 2}, {"query": "bound"}, {"query": "777"})]
print(json.dumps([len(first), first[0]["part"], first[0]["parts"], len(first[0]["evidence"]), second[0]["evidence"][-3:], len(words[0]["evidence"]) < 4100, len(none)]))`);
  assert.deepEqual(got, [1, 1, 2, 40000, 'END', true, 0]);
});

// Regression (30 December 2026): the platform gives notes 2,000 at a time, oldest first, and a round read them once at its start. A search
// with 3,268 notes began every round without the 1,268 newest, and its lead planned from notes that were days old.
test('a round of a search with thousands of notes begins with all of them, the newest included', () => {
  const got = python(`
class Api:
    calls = 0
    def get(self, path):
        if "/notes" not in path: return {"facts": [], "notation": []}
        Api.calls += 1; since = int(path.split("since=")[1])
        return {"notes": [{"id": i, "kind": "plan", "claim": f"c{i}", "evidence": ""} for i in range(since + 1, 3269)][:2000]}
box = oq.ProverToolbox(Api(), {"id": 1, "project_id": 1}, {"id": 2, "kind": "worker"}, types.SimpleNamespace(), pathlib.Path("."))
box.read_facts = lambda *a: ({}, [])
box.refresh()
print(json.dumps([len(box.notes), box.notes[-1]["id"], len({n["id"] for n in box.notes}), Api.calls <= 3]))`);
  assert.deepEqual(got, [3268, 3268, 3268, true]);
});
