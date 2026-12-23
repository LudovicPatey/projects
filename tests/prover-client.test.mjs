// The native prover in the client: the tools process, the gateway that holds the key, the verifier, and full rounds.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { FAKE_AI_READS, startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097';
const CLIENT = path.resolve('client/oq.py');
let app; let ann; let key; let pid; let qid; let checked; let tmp; let bin; let team;

const LOAD = 'import importlib.util, json, sys, pathlib\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
const env = () => ({ ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c') });
const python = (code) => spawnSync('python3', ['-c', code, CLIENT], { encoding: 'utf8', env: env(), timeout: 60000 });

// Claude, played by a script: as a worker it launches the tools process from --mcp-config and calls the tools like Claude would;
// with a schema it answers as the lead, the verifier or the source check.
const FAKE_CLAUDE = `#!/usr/bin/env python3
${FAKE_AI_READS}
import json, os, subprocess, sys
a = sys.argv[1:]
prompt = sys.stdin.read()
log = open(os.environ["HOME"] + "/claude.log", "a")
def out(structured=None, result=""):
    moved = {"claude-opus-5-1": {"outputTokens": 9}} if os.environ.get("FAKE_MOVED") and ("--mcp-config" in a or "lanes" in prompt) else {}
    print(json.dumps({"is_error": False, "result": result, "structured_output": structured, "modelUsage": {**moved, "claude-opus-5-5" if "--mcp-config" in a or "lanes" in prompt else "claude-sonnet-5-5": {"inputTokens": 5, "outputTokens": 5}}}))
no_tools = os.environ.get("FAKE_NO_TOOLS") if "--mcp-config" in a else None
if no_tools:
    open(os.environ["HOME"] + "/untouched.log", "a").write(json.dumps(prompt) + "\\n")
    if no_tools in ("listed", "once"):
        srv = json.loads(a[a.index("--mcp-config") + 1])["mcpServers"]["prover"]
        subprocess.run([srv["command"]] + srv["args"], input=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}) + "\\n", capture_output=True, text=True)
    if no_tools == "once" and "ended without calling any of the prover's tools" in prompt:
        no_tools = None
if no_tools:
    out(result="The prover server never connected; here is unverified text.")
elif "--mcp-config" in a:
    log.write("worker " + json.dumps(a) + "\\n")
    srv = json.loads(a[a.index("--mcp-config") + 1])["mcpServers"]["prover"]
    p = subprocess.Popen([srv["command"]] + srv["args"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    n = [0]
    def rpc(method, params=None):
        n[0] += 1
        p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": n[0], "method": method, "params": params or {}}) + "\\n"); p.stdin.flush()
        return json.loads(p.stdout.readline())
    rpc("initialize", {"protocolVersion": "2025-06-18"})
    names = [t["name"] for t in rpc("tools/list")["result"]["tools"]]
    call = lambda name, args: json.loads(rpc("tools/call", {"name": name, "arguments": args})["result"]["content"][0]["text"])
    if os.environ.get("FAKE_NO_TOOLS"):  # the second start of a round: one call is enough
        call("note_search", {"query": "induction"}); p.stdin.close(); p.wait()
        out(result="Found the notes."); sys.exit(0)
    found = call("fact_search", {"query": "checked lemma"})["results"]
    base = [f for f in found if f["usable"]][0]
    bad = call("fact_submit", {"title": "Bad", "statement": "Every S is bad.", "proof": "WRONG step: apply the checked lemma to every S at once.", "depends_on": [base["id"]]})
    good = call("fact_submit", {"title": "Good", "statement": "Every S is good.", "proof": "By the checked lemma, applied to each S in turn, every S is good.", "depends_on": [base["id"]]})
    empty = call("fact_submit", {"title": "Empty", "statement": "Every S is obvious.", "proof": "Obviously true.", "depends_on": [base["id"]]})
    loose = [f for f in call("fact_search", {"query": "loose"})["results"] if not f["usable"]][0]
    refused = call("fact_submit", {"title": "On loose", "statement": "Every x satisfies S.", "proof": "By the loose fact, applied to each x in turn.", "depends_on": [loose["id"]]})
    verified = call("fact_verify", {"id": loose["id"]})
    cited = call("cite_result", {"title": "Hindman", "statement": "IP sets.", "reference": {"title": "Finite sums", "year": 1974}})
    note = call("note_add", {"kind": "dead_end", "claim": "Induction on k", "evidence": "Fails at 3."})
    seen = call("note_search", {"query": "induction"})["results"]
    p.stdin.close(); p.wait()
    json.dump({"names": names, "bad": bad, "good": good, "empty": empty, "refused": refused, "verified": verified, "cited": cited, "note": note, "seen": seen, "argv": a}, open(os.environ["HOME"] + "/worker.json", "w"))
    out(result="Found one lemma.")
elif "lanes" in prompt:
    team = json.load(open("lead.json")).get("team_strategies") or []
    log.write("lead " + json.dumps([[x["id"], x["title"], x["body"]] for x in team]) + "\\n")
    routes = [{"name": "Ultrafilters", "mechanism": "Idempotents.", "origin": "team", "strategy": team[0]["id"], "status": "primary", "progress": "untested", "evidence": "", "frontier": "One exists.", "obstruction": "", "revisit": "", "lanes": [0]}] if team else []
    out({"summary": "Start.", "elaboration": "Nothing yet.", "guidance": "Try ultrafilters.", "lanes": [{"title": "Ultrafilters", "task": "Build one."}], "routes": routes, "stop": False})
elif "cite.json" in prompt:
    out({"verdict": "confirmed", "explanation": "Theorem 3.1."})
elif "claim.json" in prompt:
    claim = json.load(open("claim.json"))
    log.write("verify " + json.dumps(claim["cited_facts"]) + "\\n")
    ok = "WRONG" not in claim["proof"]
    out({"verdict": "correct" if ok else "wrong", "report": "Checked." if ok else "Step 1 is wrong.", "repair_hints": "" if ok else "Fix step 1."})
else:
    out({"ok": "ok"})
`;

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Prover client', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Triples?' })).data.id;
  team = (await app.call(ann, 'POST', `/api/questions/${qid}/strategies`, { title: 'Use ultrafilters', body_html: '<p>Idempotent ultrafilters.</p>', status: 'active' })).data.id;
  const F = (ref, st) => ({ ref, title: ref, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: st, proof_text: `Proof of ${ref}.` });
  const made = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-5.6-sol', facts: [F('checked', 'The checked lemma holds.'), F('loose', 'A loose claim.')] })).data.created;
  checked = made[0].id;
  await app.call(ann, 'POST', `/api/facts/${checked}/reviews`, { verdict: 'correct' });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-prover-')); bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
  fs.mkdirSync(path.join(tmp, 'c')); fs.writeFileSync(path.join(tmp, 'c/config.json'), JSON.stringify({ url: app.base, key: key.token }));
});
after(() => { app?.stop(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

test('the tools process speaks MCP, and forwards each call with the round\'s token', async () => {
  const seen = [], listed = [];
  const server = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { if (req.url === '/listed') { listed.push(req.headers['x-oq-token']); res.writeHead(204).end(); return; } seen.push([req.headers['x-oq-token'], JSON.parse(b)]); res.end(JSON.stringify({ result: { ok: 1 } })); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const p = spawn('python3', [CLIENT, 'prover-tools', '--port', String(server.address().port), '--token', 'T0K'], { env: env() });
  const lines = []; let buf = '';
  p.stdout.on('data', (d) => { buf += d; const parts = buf.split('\n'); buf = parts.pop(); lines.push(...parts.filter(Boolean).map((l) => JSON.parse(l))); });
  const send = (m) => p.stdin.write(`${JSON.stringify(m)}\n`);
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'fact_search', arguments: { query: 'x' } } });
  send({ jsonrpc: '2.0', id: 4, method: 'nope' });
  const end = Date.now() + 8000; while (lines.length < 4 && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  p.kill(); server.close();
  assert.equal(lines[0].result.serverInfo.name, 'prover'); assert.ok(lines[0].result.capabilities.tools);
  assert.deepEqual(lines[1].result.tools.map((t) => t.name), ['fact_search', 'fact_read', 'note_search', 'note_add', 'fact_submit', 'fact_verify', 'guidance_read', 'lane_done', 'cite_result']);
  assert.deepEqual(JSON.parse(lines[2].result.content[0].text), { ok: 1 }); assert.equal(lines[2].result.isError, false);
  assert.equal(lines[3].error.code, -32601);
  assert.deepEqual(seen, [['T0K', { name: 'fact_search', arguments: { query: 'x' } }]]);
  assert.deepEqual(listed, ['T0K'], 'and says that the tools were listed');
});

test('the AI gets the tools and web search, and no shell or file writing; the gateway refuses a wrong token', () => {
  const r = python(`${LOAD}
class Box:
    def call(self, name, args): return {"called": name, "args": args}
g = oq.ProverGateway(Box())
c = oq.worker_command("claude", g, pathlib.Path("/tmp/w"), "opus", True)
print(json.dumps(c))
print(json.dumps(oq.worker_command("codex", g, pathlib.Path("/tmp/w"), None, True)))
import urllib.request
def post(token):
    req = urllib.request.Request(f"http://127.0.0.1:{g.port}/tool", data=json.dumps({"name": "fact_read", "arguments": {"id": 3}}).encode(), headers={"X-OQ-Token": token, "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req) as res: return json.loads(res.read())
    except urllib.error.HTTPError as e: return e.code
print(json.dumps([post("wrong"), post(g.token)]))
g.close()
`);
  assert.equal(r.status, 0, r.stderr);
  const [claude, codex, calls] = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(claude[claude.indexOf('--tools') + 1], 'Read,WebSearch', 'a worker searches with its own tools'); assert.ok(claude.includes('--strict-mcp-config'));
  assert.ok(claude.includes('mcp__prover')); assert.ok(!claude.join(' ').includes('Bash'));
  const cfg = JSON.parse(claude[claude.indexOf('--mcp-config') + 1]).mcpServers.prover;
  assert.ok(cfg.args.includes('prover-tools')); assert.ok(!JSON.stringify(cfg).includes(key.token), 'the platform key is not given to the AI tool');
  assert.ok(codex.includes('read-only')); assert.match(codex.join(' '), /mcp_servers\.prover=\{command=.*tool_timeout_sec=7200,default_tools_approval_mode="approve"\}/);
  assert.deepEqual(calls, [403, { result: { called: 'fact_read', args: { id: 3 } } }]);
});

test('a full campaign: the lead gives lanes, a worker proves, its verifier judges, and the platform records it all', async () => {
  const run = (args) => spawnSync('python3', [CLIENT, 'prove', 'run', '--project', String(pid), '--question', String(qid), '--workers', '1', '--once', '--provider', 'claude', '--model', 'claude-opus-5-5', '--verifier', 'claude', '--verifier-model', 'claude-sonnet-5-5', ...args], { encoding: 'utf8', env: env(), timeout: 120000 });
  let r = run([]);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /round \d+, lead/);
  const c = (await app.call(ann, 'GET', `/api/projects/${pid}/prover/campaigns`)).data.campaigns[0];
  assert.equal(c.guidance.lanes[0].title, 'Ultrafilters'); assert.ok(c.strategy_id);
  // The lead read the team's strategies, and the route it took from one shows on both strategies (asked on 4 December 2026).
  assert.match(fs.readFileSync(path.join(tmp, 'claude.log'), 'utf8'), new RegExp(`lead \\[\\[${team}, "Use ultrafilters", "Idempotent ultrafilters\\."\\]\\]`));
  const strategies = (await app.call(ann, 'GET', `/api/questions/${qid}`)).data.strategies;
  assert.deepEqual(strategies.find((x) => x.id === c.strategy_id).follows.map((f) => [f.id, f.route]), [[team, 'primary']]);
  assert.deepEqual(strategies.find((x) => x.id === team).followed_by.map((f) => f.id), [c.strategy_id]);
  r = run([]);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /lane 1: Ultrafilters/); assert.match(r.stdout, /done in 0 min\. Found one lemma\./);
  const w = JSON.parse(fs.readFileSync(path.join(tmp, 'worker.json')));
  assert.equal(w.bad.accepted, false); assert.equal(w.bad.repair_hints, 'Fix step 1.');
  assert.equal(w.good.accepted, true); assert.match(w.good.label, /good/);
  assert.equal(w.empty.accepted, false); assert.match(w.empty.error, /too short to be checked.*verifier was not called/, 'an empty proof never reaches the verifier');
  assert.match(w.refused.error, /not usable yet/, 'no verifier is spent on a proof that cites an unchecked fact');
  assert.equal(w.verified.accepted, true); assert.equal(w.verified.usable, true, 'once verified, the loose fact is usable');
  assert.equal(w.cited.source_check, 'confirmed'); assert.equal(w.cited.usable, true);
  assert.equal(w.seen[0].claim, 'Induction on k');
  const log = fs.readFileSync(path.join(tmp, 'claude.log'), 'utf8');
  assert.match(log, /verify \[\{"id": \d+, "label": "[^"]+", "statement": "The checked lemma holds\."\}\]/, 'the verifier gets the cited facts, and nothing else of the project');
  const good = (await app.call(ann, 'GET', `/api/facts/${w.good.fact_id}`)).data;
  assert.equal(good.tool, 'prover'); assert.equal(good.ai_model, 'claude-opus-5-5'); assert.equal(good.reviews[0].ai_model, 'claude-sonnet-5-5'); assert.equal(good.status, 'ai_checked');
  const stats = (await app.call(ann, 'GET', `/api/projects/${pid}/prover/stats`)).data.native;
  assert.equal(stats.facts, 2); assert.equal(stats.rejected_by_verifier, 1);
  const rounds = (await app.call(ann, 'GET', `/api/prover/campaigns/${c.id}`)).data.recent_rounds;
  assert.deepEqual(rounds.map((x) => [x.kind, x.status, x.facts, x.rejected]), [['worker', 'done', 1, 1], ['lead', 'done', 0, 0]]);
  const st = spawnSync('python3', [CLIENT, 'prove', 'stats', '--project', String(pid)], { encoding: 'utf8', env: env() });
  assert.match(st.stdout, /native\s+2 facts/); assert.match(st.stdout, /danus\s+0 facts/);
});

// Regression (15 December 2026, round 155 of campaign 4): the round's token began with "-", argparse read it as an option, the tools
// process exited at once, and the worker spent eight minutes without reading, noting or submitting anything.
test('the tools process starts whatever its token begins with', () => {
  const r = python(`${LOAD}
import subprocess
class Box:
    def call(self, name, args): return {"ok": 1}
oq.secrets.token_urlsafe = lambda n: "-dash-" + "x" * 26
g = oq.ProverGateway(Box())
cmd = oq.tools_command(g)
msgs = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}}, {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "fact_read", "arguments": {"id": 1}}}]
p = subprocess.run(cmd, input="\\n".join(json.dumps(m) for m in msgs) + "\\n", capture_output=True, text=True, timeout=30)
g.close()
print(json.dumps([p.returncode, p.stdout.splitlines(), p.stderr[-300:]]))
`);
  assert.equal(r.status, 0, r.stderr);
  const [code, lines, err] = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.equal(code, 0, err);
  assert.equal(JSON.parse(lines[0]).result.serverInfo.name, 'prover');
  assert.deepEqual(JSON.parse(JSON.parse(lines[1]).result.content[0].text), { ok: 1 }, 'the call reaches the gateway with the token');
});

// Regression (23 December 2026): the client knew that Claude Code had moved a session, and told the platform only in the summary's words.
test('the client sends the models that really worked, for a round of the lead and of a worker, even cut short', () => {
  const r = python(`${LOAD}
u = lambda **k: {n.replace("_", "-"): {"outputTokens": v} for n, v in k.items()}
print(json.dumps([
  oq.models_that_worked("opus", u(claude_opus_5_5=900, claude_opus_5_6=10, claude_haiku_5_5=5000)),
  oq.models_that_worked("claude-opus-5-6", u(claude_opus_5_6=10, claude_haiku_5_5=5)),
  oq.models_that_worked("opus", u(claude_opus_5_6=10, claude_opus_5_5=0)),
  oq.models_that_worked("opus", {}), oq.models_that_worked("opus", None),
  len(oq.models_that_worked("opus", {f"claude-opus-{i}-{'x' * 30}": {"outputTokens": 1} for i in range(1, 9)})) <= 120,
  oq.session_usage(""), oq.session_usage("[1]"), oq.session_usage('{"modelUsage": 3}'), oq.session_usage('{"modelUsage": {"a": 1}}'),
  oq.round_model({"id": 1}), oq.round_model({"ran": "a or b"})]))
`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), ['claude-opus-5-6 or claude-opus-5-5', 'claude-opus-5-6', 'claude-opus-5-6', null, null, true, {}, {}, {}, { a: 1 }, {}, { ai_model: 'a or b' }]);
});

test('the prover names the refused fact it repairs, and a wrong one costs no verifier', () => {
  const r = python(`${LOAD}
from argparse import Namespace
b = oq.ProverToolbox.__new__(oq.ProverToolbox)
b.facts = {1: {"id": 1, "status": "disputed", "chain": "ok", "label": "a", "title": "A", "kind": "lemma", "statement": "S", "repaired_by": [9]}, 2: {"id": 2, "status": "ai_checked", "chain": "ok"}, 3: {"id": 3, "status": "unchecked", "chain": "broken"}}
b.refresh = lambda **k: None; b.saw = lambda *a: None; b.unusable = lambda ids: []; b.round = {"id": 5}; b.opts = Namespace(model_used="m")
calls = []
b.verify = lambda *a, **k: calls.append("v") or {"verdict": "correct", "report": "ok", "model": "s", "seconds": 1}
class Api:
    def post(self, path, body): calls.append(body); return {"id": 7, "label": "L", "repairs": body.get("repairs")}
b.api = Api()
proof = "By the definition, applied to each element of S in turn, we get the claim in full."
print(json.dumps([b.tool_fact_submit("T", "S.", proof, repairs=[2]), len(calls), b.tool_fact_submit("T", "S.", proof, repairs=[42])["error"], b.not_repairable([1, 3]), b.brief(b.facts[1])["repaired_by"],
  b.not_repairable([1] * 6), "repairs" in [t for t in oq.PROVER_TOOLS if t["name"] == "fact_submit"][0]["inputSchema"]["properties"]]))
`);
  assert.equal(r.status, 0, r.stderr);
  const [wrong, n, missing, ok, by, many, schema] = JSON.parse(r.stdout);
  assert.equal(wrong.accepted, false); assert.match(wrong.error, /nothing to repair.*verifier was not called/); assert.equal(n, 0);
  assert.match(missing, /not in this project/); assert.equal(ok, null); assert.deepEqual(by, [9]); assert.match(many, /at most 5/); assert.equal(schema, true);
});

const untouched = path_ => fs.existsSync(path_) ? fs.readFileSync(path_, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
const roundWithout = async (mode) => {
  const log = path.join(env().HOME, 'untouched.log'); fs.rmSync(log, { force: true });
  const r = spawnSync('python3', [CLIENT, 'prove', 'run', '--project', String(pid), '--question', String(qid), '--workers', '1', '--once', '--provider', 'claude', '--model', 'claude-opus-5-5', '--verifier', 'claude', '--verifier-model', 'claude-sonnet-5-5'],
    { encoding: 'utf8', env: { ...env(), FAKE_NO_TOOLS: mode }, timeout: 120000 });
  const c = (await app.call(ann, 'GET', `/api/projects/${pid}/prover/campaigns`)).data.campaigns[0];
  const last = (await app.call(ann, 'GET', `/api/prover/campaigns/${c.id}`)).data.recent_rounds[0];
  return { text: r.stdout + r.stderr, last, prompts: untouched(log) };
};

test('a round whose AI never reached its tools is started once more, then fails, and says so', async () => {
  const { text, last, prompts } = await roundWithout('1');
  assert.match(text, /never reached the prover's tools \(they never loaded, even when started a second time\)/);
  assert.equal(last.kind, 'worker');
  assert.equal(last.status, 'failed', 'not recorded as a round done');
  assert.equal(prompts.length, 2, 'started twice, never more');
});

// Regression (rounds 237, 246 and 249 of campaign 5, 18 and 19 December 2026): ChatGPT ended in under a minute without calling a tool,
// and the round failed at once, without saying whether the tools had loaded.
test('an AI that ends without calling a tool is started once more in its round, and told why', async () => {
  const { text, last, prompts } = await roundWithout('once');
  assert.equal(last.status, 'done', text);
  assert.equal(last.summary_text, 'Found the notes.');
  assert.equal(prompts.length, 2);
  assert.doesNotMatch(prompts[0], /ended without calling any/);
  assert.match(prompts[1], /ended without calling any of the prover's tools/);
  assert.match(text, /they had loaded, and it called none.*started once more/s);
});

test('a failed round says that the tools had loaded, when they had', async () => {
  const { text, last } = await roundWithout('listed');
  assert.equal(last.status, 'failed');
  assert.match(text, /\(they had loaded, and it called none, even when started a second time\)/);
});

test('no second start once the search is stopping, or when the round has no time left', () => {
  const r = python(`${LOAD}
import time, types
starts = []
class Box:
    def __init__(self, *a): self.deadline, self.role = a[-1], "worker"
    def flush(self, force=False): pass
def ends(cmd, **kw):
    starts.append(1)
    return types.SimpleNamespace(stdout=json.dumps({"result": "Nothing."}), stderr="", returncode=0)
oq.ProverToolbox, oq.questions_text, oq.prover_problem, oq.run_tree = Box, (lambda *a: ""), (lambda *a: "P"), ends
got = {}
for name, stop, seconds in (("going on", False, 600), ("stopping", True, 600), ("no time", False, 5)):
    starts.clear()
    opts = types.SimpleNamespace(provider="claude", model="claude-opus-5-5", workers=1, round_seconds=seconds, lead_seconds=600, should_stop=lambda: stop)
    try: oq.prover_round(None, {"id": 1}, {"id": 7, "kind": "worker"}, opts)
    except RuntimeError: got[name] = len(starts)
print(json.dumps(got))`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').at(-1)), { 'going on': 2, stopping: 1, 'no time': 1 });
});

test('a session cut by its time limit without one tool call is not a round done', () => {
  const r = python(`${LOAD}
import tempfile, types
class Box:
    def __init__(self, *a): self.deadline, self.role = a[-1], "worker"
    def flush(self, force=False): pass
def cut(cmd, **kw): raise oq.subprocess.TimeoutExpired(cmd, 1)
oq.ProverToolbox, oq.questions_text, oq.prover_problem, oq.run_tree = Box, (lambda *a: ""), (lambda *a: "P"), cut
opts = types.SimpleNamespace(provider="claude", model="claude-opus-5-5", workers=1, round_seconds=60, lead_seconds=60)
try:
    print(json.dumps(["done", oq.prover_round(None, {"id": 1}, {"id": 7, "kind": "worker"}, opts)[1]]))
except RuntimeError as e:
    print(json.dumps(["failed", str(e)]))`);
  assert.equal(r.status, 0, r.stderr);
  const [state, why] = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.equal(state, 'failed', why);
  assert.match(why, /never reached the prover's tools/);
});

// Audit of 15 December 2026: every lead and conversation session started the member's claude.ai connectors (their documents among
// them) while reading project text. Structured tasks now start no MCP server but their own.
test('a structured Claude task starts no MCP server of the member\'s account', () => {
  const r = python(`${LOAD}
print(json.dumps(oq.provider_command("claude", None, {"type": "object"}, None, pathlib.Path("/tmp/w"), "opus", False)))`);
  assert.equal(r.status, 0, r.stderr);
  const cmd = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.ok(cmd.includes('--strict-mcp-config'));
  assert.ok(!cmd.includes('--mcp-config'), 'and none of its own');
});

// Last: the tests above read the newest campaign.
test('rounds moved on the way are recorded under both models', async () => {
  const q2 = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Moved?' })).data.id;
  for (let i = 0; i < 2; i += 1) {
    const r = spawnSync('python3', [CLIENT, 'prove', 'run', '--project', String(pid), '--question', String(q2), '--workers', '1', '--once', '--provider', 'claude', '--model', 'claude-opus-5-5', '--verifier', 'claude', '--verifier-model', 'claude-sonnet-5-5'], { encoding: 'utf8', env: { ...env(), FAKE_MOVED: '1', FAKE_NO_TOOLS: i ? 'once' : '' }, timeout: 120000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
  const c = (await app.call(ann, 'GET', `/api/projects/${pid}/prover/campaigns`)).data.campaigns.find((x) => x.question_id === q2);
  const rounds = (await app.call(ann, 'GET', `/api/prover/campaigns/${c.id}`)).data.recent_rounds;
  assert.deepEqual(rounds.map((x) => [x.kind, x.ai_model]), [['worker', 'claude-opus-5-5 or claude-opus-5-1'], ['lead', 'claude-opus-5-5 or claude-opus-5-1']]);
});
