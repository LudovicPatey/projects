// The proof search's reading of the fact base, and members' instructions, in the client. On 15 December 2026 the lead of a search on
// question 15 of a 5,111-fact project missed fact 2768, which answered half of its plan: the periodic lead saw only the 400 newest
// usable facts, and searches read ∅'' and ∅''' as the same word and 0''' as unrelated to \emptyset'''.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-steer-'));
const LOAD = 'import importlib.util, json, sys, os, pathlib, time\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
const python = (code) => {
  const r = spawnSync('python3', ['-c', LOAD + code, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c') }, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
};

// A fake platform: the facts of a project, the campaign, and what the client sends.
const FAKE = `
FACTS = [{"id": 10 + i, "label": f"l{i}", "title": f"Two jumps {i}", "kind": "lemma", "status": "ai_checked", "usable": True, "deps": [], "proof": "P.", "statement": f"Every solution computes a DNC function relative to \\\\emptyset'' number {i}."} for i in range(40)]
FACTS.append({"id": 2768, "label": "thm:uniform", "title": "Uniform DNC from three colours", "kind": "theorem", "status": "ai_checked", "usable": True, "deps": [], "proof": "P.",
              "statement": "There is a computable three-coloring for which a single functional computes a DNC(0''') function from any solution of " + "the coloring " * 30})
FACTS += [{"id": 100 + i, "label": f"n{i}", "title": f"Newer {i}", "kind": "lemma", "status": "ai_checked", "usable": True, "deps": [], "proof": "P.", "statement": f"About ultrafilters {i}: an idempotent ultrafilter on the integers yields a finite-sums set inside one colour class of any finite colouring, by the usual Galvin–Glazer argument."} for i in range(450)]
class Api:
    def __init__(self):
        self.posts, self.waiting = [], 0
        self.instructions = [{"id": 7, "text": "Read fact 2768 before planning.", "at": "2026-12-15 14:00:00", "status": "waiting", "response": None, "applied_at": None}]
    def get(self, p):
        if "/proving-context" in p: return {"facts": FACTS, "notation": []}
        if "/notes" in p: return {"notes": [], "instructions_waiting": self.waiting}
        return {"status": "active", "guidance": None, "instructions": self.instructions, "recent_rounds": []}
    def post(self, p, body):
        self.posts.append([p, body])
        if p.endswith("/lead"): return {"ok": True, "instructions_applied": [i["id"] for i in body.get("instructions") or []]}
        return {"ok": True}
    post_result = post  # a plan is sent as a task's result is: again when the network fails
api = Api()
campaign = {"id": 4, "project_id": 1, "question_id": 15, "goal": None, "guidance": None, "instructions": api.instructions}
opts = type("O", (), {"wait_poll": 0.01, "provider": "claude", "workers": 1, "round_seconds": 60, "lead_seconds": 60, "model": "opus", "lead_model": "opus"})()
`;

test('a search reads every way of writing the n-th jump as one word, and weighs common words less', () => {
  const r = python(`words = [oq.search_words(s) for s in ["DNC(0''')", "\\\\emptyset'''", "\\\\emptyset^{(3)}", "\\u2205'''", "\\\\emptyset^{\\\\prime\\\\prime\\\\prime}", "the third jump", "\\\\emptyset''", "f(0)=1"]]
${FAKE}
order = [f["id"] for f in oq.ranked(FACTS, "computable instance solutions compute DNC \\\\emptyset'''", lambda f: f"{f['title']} {f['statement']}", 20)]
print(json.dumps([words, order]))`);
  const [words, order] = r;
  for (const w of words.slice(0, 6)) assert.ok(w.includes('jump3'), JSON.stringify(w));
  assert.ok(words[6].includes('jump2') && !words[6].includes('jump3'), 'two jumps stay two');
  assert.deepEqual(words[7], ['f', '0', '1'], 'a plain 0 stays a number');
  assert.equal(order[0], 2768, `the fact writing 0''' comes first for \\emptyset''': ${order.slice(0, 5)}`);
});

test('a round starts with the facts closest to the question and the members\' instructions, and reports what it consulted', () => {
  const [problem, posts, searched, wake] = python(`${FAKE}
box = oq.ProverToolbox(api, campaign, {"id": 51, "kind": "worker", "lane": 0, "lane_task": None}, opts, pathlib.Path("."), "lead", time.time() + 600)
box.question = "Is there a computable instance of HT whose solutions compute a DNC function relative to the third jump?"
problem = oq.prover_problem(campaign, box, {"id": 51})
found = box.tool_fact_search("DNC third jump")["results"]
box.tool_fact_read(2768)
state = box.tool_state()
api.waiting = 1
woke = box.tool_wait(0.05)
api.waiting = 2
woke2 = box.tool_wait(0.05)
saved = box.tool_set_guidance("S", "Build on 2768.", [{"title": "A", "task": "From fact 2768 and 12."}], instructions=[{"id": 7, "response": "Lane A starts from fact 2768."}])
box.flush(force=True)
consulted = {}
for p, b in api.posts:
    if p.endswith("/consulted"):
        for k, v in b.items(): consulted.setdefault(k, set()).update(v)
lead = [b for p, b in api.posts if p.endswith("/lead")][0]
print(json.dumps([problem, {k: sorted(v) for k, v in consulted.items()}, [len(found), found[0]["id"]], [state["member_instructions"][0]["id"], woke, woke2, lead["instructions"], saved]]))`);
  assert.match(problem, /## Instructions from members[\s\S]*\[7\][^\n]*Read fact 2768/);
  assert.match(problem, /## Facts closest to the problem[\s\S]*- 2768 \(ai_checked, usable\): Uniform DNC from three colours/);
  assert.deepEqual(searched, [20, 2768], 'searches return 20 facts, the third-jump one first');
  assert.ok(posts.given.includes(2768), 'given at the start');
  assert.ok(posts.shown.includes(2768)); assert.deepEqual(posts.read, [2768]);
  assert.deepEqual(posts.cited, [12, 2768], 'the facts its guidance names');
  const [first, woke, woke2, answered, saved] = wake;
  assert.equal(first, 7);
  assert.ok(!woke.member_instructions, 'an instruction the lead has seen does not wake it again');
  assert.match(woke2.member_instructions, /call state/, 'a new one does');
  assert.deepEqual(answered, [{ id: 7, response: 'Lane A starts from fact 2768.' }]);
  assert.equal(saved.saved, true);
});

test('the periodic lead gets the closest facts, every fact in facts.jsonl, and the instructions, and answers them', () => {
  const [lead, lines, closest, newest, sent, consulted] = python(`${FAKE}
seen = {}
def ai(provider, prompt, schema, folder, model, web, timeout, effort=None, gate=None):
    seen["lead"] = json.load(open(folder / "lead.json"))
    seen["lines"] = [json.loads(x)["id"] for x in open(folder / "facts.jsonl")]
    seen["prompt"] = prompt
    return {"summary": "Fact 2768 reaches the third jump.", "elaboration": "", "guidance": "Use 2768.", "lanes": [{"title": "A", "task": "T"}], "routes": [],
            "checkpoint": {}, "stop": False, "instructions": [{"id": 7, "response": "Read it: lane A uses it."}, {"id": 8, "response": " "}]}, "opus", 5
oq.run_ai = ai
oq.html_text = lambda h: h
api.get_question = None
orig = api.get
api.get = lambda p: {"title": "DNC relative to the third jump", "statement_html": "computable instance solutions DNC third jump"} if p.startswith("/api/questions/") else orig(p)
oq.prover_round(api, campaign, {"id": 60, "kind": "lead", "lane": None}, opts)
lead = [b for p, b in api.posts if p.endswith("/lead")][0]
consulted = {}
for p, b in api.posts:
    if p.endswith("/consulted"):
        for k, v in b.items(): consulted.setdefault(k, set()).update(v)
print(json.dumps([seen["lead"]["member_instructions"], len(seen["lines"]), [f["id"] for f in seen["lead"]["closest_facts"]], len(seen["lead"]["newest_usable_facts"]), lead["instructions"], {k: sorted(v) for k, v in consulted.items()}, ]))`);
  assert.equal(lead[0].id, 7);
  assert.equal(lines, 491, 'every fact, for the lead to search');
  assert.ok(closest.includes(2768), 'the third-jump fact is among the closest, though 450 newer facts came after it');
  assert.ok(newest <= 200);
  assert.deepEqual(sent, [{ id: 7, response: 'Read it: lane A uses it.' }], 'an empty answer is not sent');
  assert.ok(consulted.given.includes(2768)); assert.deepEqual(consulted.cited, [2768]);
});

// Regression (15 December 2026, second report): a run started with "Read fact 2768 before planning" joined the search already under
// way on question 15. The platform kept that search's empty goal and the instructions reached no agent; and the closest facts were
// ranked against the question and the previous lead's summary together, whose two hundred words drowned the question's fifteen.
test('a long summary does not drown the question, and a fact an instruction names comes first', () => {
  const [plain, told] = python(`${FAKE}
box = oq.ProverToolbox.__new__(oq.ProverToolbox)
box.facts = {f["id"]: f for f in FACTS}
box.question = "Is there a computable instance whose solutions compute a DNC function relative to the third jump?"
# Like the live summary: it shares words with many facts, so ranked with the question it outweighs the question's own fact.
summary = "Every solution computes a function relative to two jumps, a lemma for each number: " + " ".join(f"l{i} two jumps {i}" for i in range(40)) + " " + " ".join(f"ultrafilters newer {i}" for i in range(60))
box.campaign = {"guidance": {"summary": summary}, "goal": None, "instructions": []}
plain = [f["id"] for f in box.closest(30)]
box.campaign["instructions"] = [{"status": "waiting", "text": "Read fact 2768 before planning."}]
print(json.dumps([plain, [f["id"] for f in box.closest(30)]]))`);
  // The summary names fact ids here (its numbers): those take at most a third of the places first, then the question's own come.
  assert.ok(plain.slice(0, 10 + 4).includes(2768), `the question's own closest fact stays near the top: ${plain.slice(0, 16)}`);
  assert.ok(plain.some((id) => id >= 100), 'the summary still contributes');
  assert.equal(told[0], 2768, 'a fact an instruction names comes first');
});

test('a run that joins a search under way sends its instructions to the lead, once', () => {
  const sent = python(`
run = oq.DanusRun()
run.write(task_id=2757, prompt="Read fact 2768 before planning", status="running")
class Api:
    def __init__(self): self.posts = []
    def post(self, p, body): self.posts.append([p, body]); return {}
api, said = Api(), []
run.send_prompt(api, {"id": 4, "goal": None}, said.append)
run.send_prompt(api, {"id": 4, "goal": None}, said.append)
fresh = Api()
run.write(prompt_sent=None)
run.send_prompt(fresh, {"id": 5, "goal": "Read fact 2768 before planning"}, said.append)
print(json.dumps([api.posts, fresh.posts, said]))`);
  const [posts, fresh, said] = sent;
  assert.deepEqual(posts, [['/api/prover/runs/2757/chat', { kind: 'instruction', text: 'Read fact 2768 before planning' }]], 'one instruction, not two');
  assert.deepEqual(fresh, [], 'a new search has them as its goal already');
  assert.match(said[0], /went to the lead/);
});

// Audit of 15 December 2026: the plan's lane rested on fact 11663, which was not among the lead's 80 starting facts. The facts the
// current plan names now follow those the instructions name, in the plan's order.
test('the facts the current plan builds on are among the starting facts, in the plan\'s order', () => {
  const ids = python(`${FAKE}
box = oq.ProverToolbox.__new__(oq.ProverToolbox)
box.facts = {f["id"]: f for f in FACTS}
box.question = "Is there a computable instance whose solutions compute a DNC function relative to the third jump?"
box.campaign = {"goal": None, "instructions": [], "guidance": {"summary": "Fact 549 goes most of the last jump; 120 helps.", "guidance": "", "lanes": [{"title": "YES", "task": "Use 549 and 2019."}]}}
print(json.dumps([f["id"] for f in box.closest(30)]))`);
  assert.deepEqual(ids.slice(0, 2), [549, 120], 'the plan\'s facts first, in its order; 2019 is not a fact and is skipped');
  assert.ok(ids.includes(2768), 'the question still brings its own closest facts');
});

// Audit of 15 December 2026, on the 5,176 facts of the project of question 15: 3,290 are written in Chinese, and the search read only
// [a-z0-9] words, so it saw none of their text; Δ⁰₂ and \Delta^0_2, colourings and coloring did not match either. Searching a fact's
// title found one of the facts it depends on in the first 20 a quarter of the time (1% for the Chinese ones).
test('a search reads Chinese, Greek letters, scripts and plurals, and lists what its matches build on', () => {
  const [zh, greek, plural, under, named, usedBy] = python(`${FAKE}
FACTS.append({"id": 900, "label": "prop:zh", "title": "有限坐标行的端块删除判据", "kind": "proposition", "status": "unchecked", "usable": False, "deps": [], "proof": "P.", "statement": "设 G 为有限离散字母表上的作用。"})
FACTS.append({"id": 901, "label": "lem:greek", "title": "A low basis for the cone", "kind": "lemma", "status": "ai_checked", "usable": True, "deps": [], "proof": "P.", "statement": "Every \\\\Delta^0_2 tree has a low path."})
FACTS.append({"id": 902, "label": "thm:top", "title": "Stable colourings of pairs", "kind": "theorem", "status": "ai_checked", "usable": True, "deps": [901, 2768], "proof": "P.", "statement": "Stable colourings admit low homogeneous sets."})
box = oq.ProverToolbox(api, campaign, {"id": 51, "kind": "worker", "lane": 0, "lane_task": None}, opts, pathlib.Path("."), "worker", time.time() + 600)
ids = lambda r: [f["id"] for f in r]
s = box.tool_fact_search("stable coloring", 1)
print(json.dumps([ids(box.tool_fact_search("端块删除")["results"])[:1], ids(box.tool_fact_search("Δ⁰₂ tree")["results"])[:1],
                  ids(s["results"])[:1], ids(s.get("what_they_build_on") or []),
                  ids(box.tool_fact_search("compare with 2768 and the ultrafilters")["results"])[:1],
                  [g["id"] for g in box.tool_fact_read(901).get("used_by") or []]]))`);
  assert.deepEqual(zh, [900], 'a Chinese query finds the Chinese fact');
  assert.deepEqual(greek, [901], 'Δ⁰₂ is \\Delta^0_2');
  assert.deepEqual(plural, [902], '"stable coloring" finds "Stable colourings"');
  assert.deepEqual(under.sort((a, b) => a - b), [901, 2768], 'what the best match builds on comes apart from the matches');
  assert.deepEqual(named, [2768], 'a fact named by its number comes first');
  assert.deepEqual(usedBy, [902], 'reading a fact says which facts build on it');
});

// Audit of 15 December 2026: worker rounds 168 and 170 were cut off at their 30 minutes without ever seeing a clock, and round 170 kept
// nothing of its half hour. A worker is now told the round's length, and every tool answer says how many minutes are left.
test('a worker is told how long its round lasts, and every tool answer gives the minutes left', () => {
  const [left, readLeft, leadHas, prompt] = python(`${FAKE}
box = oq.ProverToolbox(api, campaign, {"id": 51, "kind": "worker", "lane": 0, "lane_task": None}, opts, pathlib.Path("."), "worker", time.time() + 7 * 60)
lead = oq.ProverToolbox(api, campaign, {"id": 52, "kind": "lead", "lane": None, "lane_task": None}, opts, pathlib.Path("."), "lead", time.time() + 600)
print(json.dumps([box.call("fact_search", {"query": "ultrafilters"}).get("minutes_left"), box.call("fact_read", {"id": 2768}).get("minutes_left"),
                  "minutes_left" in lead.call("fact_read", {"id": 2768}), oq.PROVER_WORKER.format(rules="", minutes=30)]))`);
  assert.equal(left, 7, 'a search says 7 minutes are left');
  assert.equal(readLeft, 7, 'so does reading a fact');
  assert.equal(leadHas, false, 'the lead has its own clock in state');
  assert.match(prompt, /The round lasts 30 minutes[\s\S]*minutes_left[\s\S]*about 5 minutes are left, note_add where you stand/);
});

// Review of 16 December 2026: fact_read returned a proof whole and note_search every note's evidence whole (up to 60,000 characters
// each, 50 notes), while an answer of a Claude Code tool is cut or refused past about 25,000 tokens.
test('a long proof is read in parts, and a search of the notes stays short', () => {
  const [first, second, notes] = python(`${FAKE}
FACTS.append({"id": 950, "label": "thm:long", "title": "A long proof", "kind": "theorem", "status": "ai_checked", "usable": True, "deps": [], "proof": "x" * 95000, "statement": "S."})
box = oq.ProverToolbox(api, campaign, {"id": 51, "kind": "worker", "lane": 0, "lane_task": None}, opts, pathlib.Path("."), "worker", time.time() + 600)
box.refresh()
box.notes = [{"id": i, "kind": "conclusion", "claim": "A finding about colourings", "evidence": "e" * 50000, "fact_id": None} for i in range(40)]
a, b = box.tool_fact_read(950), box.tool_fact_read(950, part=3)
s = box.tool_note_search("colourings", limit=50)
print(json.dumps([[len(a["proof"]), a.get("proof_part"), a.get("proof_parts")], [len(b["proof"]), b.get("proof_part")], [len(s["results"]), max(len(json.dumps(r)) for r in s["results"])]]))`);
  assert.deepEqual(first, [40000, 1, 3]);
  assert.deepEqual(second, [15000, 3]);
  assert.equal(notes[0], 20, 'at most 20 notes');
  assert.ok(notes[1] < 5000, `a note takes ${notes[1]} characters`);
});

// Regression (23 December 2026): 7 of 40 submissions of a search were refused for a label or definition that only the task or another
// proof gave, or for a side remark that nothing proved: the worker was not told what the verifier reads.
test('a worker is told what the verifier reads', () => {
  const [worker] = python(`${FAKE}
print(json.dumps([" ".join(oq.PROVER_WORKER.format(rules=oq.PROVER_RULES, minutes=30).split())]))`);
  assert.match(worker, /The verifier reads only your statement, proof and glossary, the project's notation, and the statements of the facts you cite or name/);
  assert.match(worker, /does not see your task, the notes, the proof of another fact/);
  assert.match(worker, /leave out any remark that the proof does not establish/);
});

// Regression (23 December 2026): plan after plan excluded one more class of the same problem, because the lead judged each route on its
// own and was asked what the failures had in common only once no route was left. Both kinds of lead now judge the whole search.
test('both kinds of lead judge the search as a whole at every plan', () => {
  const leads = python(`${FAKE}
print(json.dumps([" ".join(t.format(rules="", strategy=oq.PROVER_STRATEGY, minutes=30, lanes=3).split()) for t in (oq.PROVER_LEAD, oq.PROVER_LEAD_SESSION)]))`);
  assert.equal(leads.length, 2);
  for (const text of leads) {
    assert.match(text, /Before you allocate, judge the search as a whole, across the routes/);
    assert.match(text, /which of the latest rounds moved that obstacle, and which only went around it/);
    assert.match(text, /the first lane attacks the obstacle itself, for the general case, or tries an idea of a really different kind/);
  }
});

// Regression (24 December 2026): the platform keeps 255 characters of a title, and 83 of the 167 facts of one search had been cut there,
// in the middle of a sentence and without a word. A longer title is now refused before the verifier or the source check is spent on it.
test('a title the platform would cut is refused before anything is checked or recorded', () => {
  const [long, cited, ok, checks, posts, said] = python(`checks, posts = [], []
class Api:
    def post(self, path, body): posts.append([path, body.get("title")]); return {"id": 99, "label": "F99"}
box = object.__new__(oq.ProverToolbox)
box.opts = type("O", (), {"model_used": "m", "verifier": "claude", "provider": "claude", "verifier_model": "opus", "verify_timeout": 60})()
box.api, box.round, box.notation, box.facts, box.notes, box.role = Api(), {"id": 7}, [], {}, [], "worker"
box.refresh = lambda force=False: None
box.saw = lambda *a: None
box.verify = lambda *a, **k: (checks.append("proof"), ({"verdict": "correct", "report": ""}, "opus", 1))[1]
box.checked_by_verifier = lambda *a, **k: (checks.append("source"), ({"verdict": "source_confirmed", "explanation": "ok"}, "opus", 1))[1]
st, pr = "Every infinite set of integers has an infinite subset with property P.", "Let X be infinite. Take the least element of X, then the next one with property P, and so on; the set obtained is infinite. This proves the claim."
long = box.tool_fact_submit("x" * 251, st, pr)
cited = box.tool_cite_result("x" * 251, st, {"title": "T", "year": 2020})
before = [list(checks), list(posts)]
ok = box.tool_fact_submit("é" * 250, st, pr)
says = [t["inputSchema"]["properties"]["title"].get("description") for t in oq.PROVER_TOOLS if t["name"] in ("fact_submit", "cite_result")]
print(json.dumps([long, cited, ok, before[0], before[1], [says, len(posts)]]))`);
  assert.equal(long.accepted, false);
  assert.match(long.error, /251 characters.*250.*shorter/);
  assert.equal(cited.recorded, false);
  assert.match(cited.error, /shorter/);
  assert.deepEqual([checks, posts], [[], []], 'no check is spent and nothing is recorded');
  assert.notEqual(ok.accepted, false, '250 characters, accents included, are accepted');
  assert.equal(said[1], 1);
  assert.equal(said[0].length, 2);
  for (const d of said[0]) assert.match(d, /at most 250 characters/, 'the AI is told the limit beforehand');
});
