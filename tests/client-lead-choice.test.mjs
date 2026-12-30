// Asked on 30 December 2026: "In the client, the choice of lead should be only in advanced section, and periodic by default". Until
// then a continuous main agent could be started from the command line only, and the app said nothing about the two kinds.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { FAKE_AI_READS, startApp } from './harness.mjs';

const CLIENT = path.resolve(process.env.OQ_TEST_CLIENT || 'client/oq.py');
const LOAD = 'import importlib.util, json, sys, os, time, pathlib, types\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
let app; let owner; let key; let pid; let bin;

const python = (code) => {
  const r = spawnSync('python3', ['-c', LOAD + code, CLIENT], { encoding: 'utf8', timeout: 120000, env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: app.dir, OQ_CONFIG_DIR: path.join(app.dir, 'c'), OQ_DANUS_MINUTE: '1', OQ_DANUS_POLL: '0.3', OQ_PROVER_STAGGER: '0.2', OQ_PROVER_POLL: '0.2', OQ_PROVER_BEAT: '1' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};

// Claude, played by a script: a lead session plans with its tools, then waits; a worker reads its lane; with a schema, a periodic plan.
const FAKE = `#!/usr/bin/env python3
${FAKE_AI_READS}
import json, os, subprocess, sys, time
a = sys.argv[1:]; prompt = sys.stdin.read() if "-p" in a else ""
def out(structured=None, result=""):
    print(json.dumps({"is_error": False, "result": result, "structured_output": structured, "modelUsage": {"claude-opus-5-6": {"outputTokens": 5}}}))
lanes = [{"title": "Ultrafilters", "task": "Build one."}, {"title": "Trees", "task": "Cut one."}]
if "--mcp-config" in a and "--json-schema" not in a:
    srv = json.loads(a[a.index("--mcp-config") + 1])["mcpServers"]["prover"]
    p = subprocess.Popen([srv["command"]] + srv["args"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    def rpc(method, params=None):
        p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}) + "\\n"); p.stdin.flush()
        return json.loads(p.stdout.readline())
    call = lambda name, args={}: json.loads(rpc("tools/call", {"name": name, "arguments": args})["result"]["content"][0]["text"])
    rpc("initialize")
    if "--role=lead" in srv["args"]:
        call("state"); call("set_guidance", {"summary": "Session.", "elaboration": "H.", "guidance": "G.", "lanes": lanes}); time.sleep(0.5)
    else:
        call("guidance_read"); time.sleep(0.5)
    p.stdin.close(); p.wait(); out(result="Worked.")
elif "lanes" in prompt:
    out({"summary": "Answer.", "elaboration": "", "guidance": "G.", "lanes": lanes, "routes": [], "stop": False})
else:
    out({"ok": "ok"})
`;

before(async () => {
  app = await startApp(); owner = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Leads' })).data.id;
  key = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  bin = path.join(app.dir, 'fakebin'); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'claude'), FAKE, { mode: 0o755 });
  fs.mkdirSync(path.join(app.dir, 'c'));
  fs.writeFileSync(path.join(app.dir, 'c/config.json'), JSON.stringify({ url: app.base, key: key.token }));
  fs.writeFileSync(path.join(app.dir, 'c/danus.json'), JSON.stringify({ engine: 'claude' }));
});
after(() => app?.stop());

const search = async (question, extra) => {
  const raw = { project_id: pid, question_id: question, minutes: 6, workers: 2, on_limit: 'stop', model: 'claude-opus-5-6', lead_model: 'claude-opus-5-6', finish_round: true, accept: true, ...extra };
  const run = python(`oq.DanusRun().start(json.loads(${JSON.stringify(JSON.stringify(raw))}), background=False)\nprint(json.dumps(oq.DanusRun().public()))`);
  return { run, campaign: (await app.call(key, 'GET', `/api/prover/campaigns/${run.campaign_id}`)).data };
};
const question = async (title) => (await app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title })).data.id;

test('a search started from the app follows the kind of lead chosen, periodic when nothing is', async () => {
  const q = await question('Chosen?');
  const usual = await search(await question('Usual?'), {});
  assert.equal(usual.campaign.lead_mode, 'periodic'); assert.equal(usual.campaign.guidance.summary, 'Answer.');
  const { run, campaign } = await search(q, { lead_mode: 'continuous' });
  assert.equal(campaign.lead_mode, 'continuous'); assert.equal(campaign.guidance.summary, 'Session.', JSON.stringify(run.activity));
  assert.match(run.stop_reason, /time limit of 6 minutes/); assert.equal(run.status, 'stopped');
  assert.ok(run.activity.some((x) => /the lead's session/.test(x.text))); assert.ok(run.activity.some((x) => /lane \d: (Ultrafilters|Trees)/.test(x.text)), 'the other agent proves');
  assert.ok(campaign.recent_rounds.every((x) => x.status === 'done'), JSON.stringify(campaign.recent_rounds));
  // A periodic search on the same question does not end the continuous lead that another member may run there, and still gets a plan.
  const again = await search(q, { lead_mode: 'periodic' });
  assert.equal(again.campaign.id, campaign.id); assert.equal(again.campaign.lead_mode, 'continuous');
  assert.ok(!again.run.activity.some((x) => /the lead's session/.test(x.text)));
});

test('a continuous lead needs a second agent, and an unknown kind is refused', () => {
  const said = python(`def tried(**x):
    try: return oq.clean_run({"project_id": 1, **x})["lead_mode"]
    except oq.Stop as e: return str(e)
print(json.dumps([tried(), tried(workers=1, lead_mode="continuous"), tried(workers=2, lead_mode="continuous"), tried(workers=2, lead_mode="chaos")]))`);
  assert.equal(said[0], 'periodic'); assert.match(said[1], /at least 2 agents/); assert.equal(said[2], 'continuous'); assert.match(said[3], /periodically or continuously/);
});

test('a lead session that waits hears at once that the search ends', () => {
  const [seconds, got] = python(`class Api:
    def get(self, path): return {"notes": [], "facts": [], "instructions_waiting": 0}
box = oq.ProverToolbox(Api(), {"id": 1, "project_id": 1}, {"id": 2, "kind": "lead"}, types.SimpleNamespace(wait_poll=0.1, should_stop=lambda: True), pathlib.Path("."), role="lead", deadline=time.time() + 300)
t = time.time(); r = box.call("wait", {"minutes": 0.05})
print(json.dumps([time.time() - t, r]))`);
  assert.ok(seconds < 2); assert.match(JSON.stringify(got), /The search is ending/);
});
