// Asked on 30 December 2026: the periodic lead reads facts in full. Its files hold statements without proofs, and it had no tool, so
// told to compare the proofs of two facts before planning it answered: "My files contain the statements of these facts but not their
// proofs, and I have no fact_read."
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { FAKE_AI_READS, startApp } from './harness.mjs';

const CLIENT = path.resolve(process.env.OQ_TEST_CLIENT || 'client/oq.py');
let app; let owner; let key; let pid; let fact; let bin;

// Claude and ChatGPT, played by one script: with the schema of a plan, it calls the tools it was given, as the real ones do, and answers.
const FAKE = `#!/usr/bin/env python3
${FAKE_AI_READS}
import json, os, re, subprocess, sys
a = sys.argv[1:]; codex = os.path.basename(sys.argv[0]) == "codex"
if codex and "exec" not in a: sys.exit(1)
prompt = sys.stdin.read()
srv = None
if "--mcp-config" in a: srv = json.loads(a[a.index("--mcp-config") + 1])["mcpServers"]["prover"]
for x in a:
    m = re.match(r'mcp_servers\\.prover=\\{command=(".*?"),args=(\\[.*?\\]),', x)
    if m: srv = {"command": json.loads(m.group(1)), "args": json.loads(m.group(2))}
seen = {"args": a, "prompt": prompt, "names": None}
if os.path.exists("lead.json"):
    told = json.load(open("lead.json"))["member_instructions"]
    if srv and not os.environ.get("FAKE_TOOLS_DOWN"):
        p = subprocess.Popen([srv["command"]] + srv["args"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        def rpc(method, params=None):
            p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}) + "\\n"); p.stdin.flush()
            return json.loads(p.stdout.readline())
        call = lambda name, args: json.loads(rpc("tools/call", {"name": name, "arguments": args})["result"]["content"][0]["text"])
        rpc("initialize"); seen["names"] = sorted(t["name"] for t in rpc("tools/list")["result"]["tools"])
        i = int(re.search(r"fact (\\d+)", told[0]["text"]).group(1))
        seen["read"] = call("fact_read", {"id": i}); seen["found"] = [f["id"] for f in call("fact_search", {"query": "compactness"})["results"]]
        seen["notes"] = call("note_search", {"query": "compactness"})
        seen["refused"] = [call(n, x) for n, x in (("fact_submit", {"title": "x", "statement": "s", "proof": "p"}), ("set_guidance", {"summary": "s", "guidance": "g", "lanes": []}), ("note_add", {"kind": "plan", "claim": "c"}))]
        p.stdin.close(); p.wait()
    json.dump(seen, open(os.environ["HOME"] + "/seen.json", "w"))
    answer = {"summary": "S", "elaboration": "", "guidance": "G", "lanes": [{"title": "A", "task": "T", "hard": False}], "routes": [], "checkpoint": None, "stop": False,
              "instructions": [{"id": i["id"], "response": (seen.get("read") or {}).get("proof") or "I cannot open it."} for i in told]}
else:
    answer = {"ok": "ok"}
if codex: open(a[a.index("-o") + 1], "w").write(json.dumps(echo_check(answer)))
else: print(json.dumps({"is_error": False, "result": "", "structured_output": answer, "modelUsage": {"claude-opus-5-6": {"outputTokens": 5}}}))
`;

before(async () => {
  app = await startApp(); owner = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Plans' })).data.id;
  key = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  const made = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-5.6-sol', facts: [{ ref: 'a', title: 'Compactness', kind: 'theorem', labels: ['conclusion'], method: 'deduced', statement_text: 'Every S is good.', proof_text: 'By compactness, in three steps.' }] });
  fact = made.data.created[0].id;
  bin = path.join(app.dir, 'fakebin'); fs.mkdirSync(bin); fs.mkdirSync(path.join(app.dir, 'c'));
  for (const n of ['claude', 'codex']) fs.writeFileSync(path.join(bin, n), FAKE, { mode: 0o755 });
  fs.writeFileSync(path.join(app.dir, 'c/config.json'), JSON.stringify({ url: app.base, key: key.token }));
});
after(() => app?.stop());

let n = 0;
const plan = async (provider, env = {}) => {
  const q = (await app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title: `Q${++n}` })).data.id;
  const c = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: q, goal: '' })).data.id;
  await app.call(key, 'POST', `/api/prover/campaigns/${c}/instructions`, { text: `Read the proof of fact ${fact} before planning.` });
  fs.rmSync(path.join(app.dir, 'seen.json'), { force: true });
  const model = provider === 'claude' ? 'claude-opus-5-6' : 'gpt-6.2-sol';
  const r = spawnSync('python3', [CLIENT, 'prove', 'run', '--project', String(pid), '--question', String(q), '--workers', '1', '--once', '--provider', provider, '--model', model, '--lead-model', model, '--verifier', provider, '--verifier-model', model],
    { encoding: 'utf8', timeout: 120000, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: app.dir, CODEX_HOME: app.dir, OQ_CONFIG_DIR: path.join(app.dir, 'c'), OQ_PROVER_POLL: '0.2', ...env } });
  assert.ok(fs.existsSync(path.join(app.dir, 'seen.json')), r.stdout + r.stderr);
  return { seen: JSON.parse(fs.readFileSync(path.join(app.dir, 'seen.json'))), campaign: (await app.call(key, 'GET', `/api/prover/campaigns/${c}`)).data, out: r.stdout + r.stderr };
};

for (const provider of ['claude', 'codex']) {
  test(`the periodic lead on ${provider} opens a proof, and can only read`, async () => {
    const { seen, campaign, out } = await plan(provider);
    assert.deepEqual(seen.names, ['fact_read', 'fact_search', 'note_search'], out);
    assert.equal(seen.read.proof, 'By compactness, in three steps.');
    assert.deepEqual(seen.found, [fact]); assert.deepEqual(seen.notes, { results: [] });
    for (const x of seen.refused) assert.match(x.error, /The planner has no tool/);
    assert.match(seen.prompt, /fact_read, a fact in full with\s+its proof/);
    const [told] = campaign.instructions;
    assert.equal(told.status, 'applied'); assert.equal(told.response, 'By compactness, in three steps.');
    assert.equal(campaign.guidance.summary, 'S');
    assert.ok(!JSON.stringify(seen).includes(key.token), 'the key of the platform is not given to the AI');
    if (provider === 'claude') {
      const allowed = seen.args.slice(seen.args.indexOf('--allowedTools') + 1, seen.args.indexOf('--allowedTools') + 3);
      assert.deepEqual(allowed, ['mcp__prover', 'WebSearch']); assert.ok(seen.args.includes('--strict-mcp-config'));
      assert.equal(seen.args[seen.args.indexOf('--tools') + 1], 'Read,Grep,WebSearch', 'and it still searches its files');
    } else assert.ok(seen.args.includes('read-only') && seen.args.includes('--output-schema'));
  });
}

test('a lead whose tools do not load still plans, from its files', async () => {
  const { campaign } = await plan('claude', { FAKE_TOOLS_DOWN: '1' });
  assert.equal(campaign.guidance.summary, 'S'); assert.equal(campaign.instructions[0].response, 'I cannot open it.');
});
