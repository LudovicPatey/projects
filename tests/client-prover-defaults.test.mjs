// Regressions found by the runs of 8 December 2026 (a Mac with Claude, a Windows computer with ChatGPT):
// - ChatGPT workers ended each round in 30 seconds without one fact or note: `codex exec` refused every call of the prover's tools
//   ("MCP tool call requires approval, but approval policy is never"), and the round's summary was Codex's "turn.completed" event.
// - A proof search stopped within the hour on the daily caps meant for background tasks (Balanced: 120 minutes, 2 million tokens).
// - The "Longest task" could not be set to 0, as the caps beside it can.
// - The default models of a proof search were not the strongest ones (Claude Opus; the ChatGPT account's default).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const CLIENT = 'client/oq.py';
const LOAD = 'import importlib.util, json, sys, os, time, pathlib\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-prover-defaults-'));
const python = (code) => {
  const r = spawnSync(process.env.PYTHON || 'python3', ['-c', `${LOAD}${code}`, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c') }, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};

test('Codex may call the prover\'s tools without asking anybody', () => {
  const cmd = python('g = type("G", (), {})()\noq.tools_command = lambda gate, role: ["python3", "tools.py"]\nprint(json.dumps(oq.worker_command("codex", g, pathlib.Path("."), "gpt-6.2-astra", False)))');
  const server = cmd[cmd.indexOf('-c') + 1];
  assert.match(server, /^mcp_servers\.prover=\{/);
  assert.match(server, /default_tools_approval_mode="approve"/);
});

test('a Codex round says its last message, and a round whose every tool call was refused is an error', () => {
  const ev = (o) => JSON.stringify(o);
  const out = [ev({ type: 'thread.started' }), ev({ type: 'item.completed', item: { type: 'agent_message', text: 'I will look.' } }),
    ev({ type: 'item.completed', item: { type: 'mcp_tool_call', status: 'failed', error: { message: 'MCP tool call requires approval, but approval policy is never' } } }),
    ev({ type: 'item.completed', item: { type: 'agent_message', text: 'I could not use the tools.' } }), ev({ type: 'turn.completed', usage: { input_tokens: 5 } })].join('\n');
  const good = [ev({ type: 'item.completed', item: { type: 'mcp_tool_call', status: 'failed', error: { message: 'bad id' } } }),
    ev({ type: 'item.completed', item: { type: 'mcp_tool_call', status: 'completed' } }), ev({ type: 'item.completed', item: { type: 'agent_message', text: 'Fact 7 submitted.' } })].join('\n');
  const [said, refused, fine, none] = python(`print(json.dumps([oq.codex_said(${JSON.stringify(out)}), oq.codex_tools_refused(${JSON.stringify(out)}), oq.codex_tools_refused(${JSON.stringify(good)}), oq.codex_tools_refused("")]))`);
  assert.equal(said, 'I could not use the tools.');
  assert.match(refused, /requires approval/);
  assert.equal(fine, null, 'one call that worked: the round did work');
  assert.equal(none, null);
});

test('a proof search is not cut by the daily caps of background work, and the longest task may be 0', () => {
  const [block, limits, cleaned] = python(`oq.save_limits({**oq.load_limits(), "minutes_per_day": 1, "tokens_per_day": 10})
oq.Ledger().add(seconds=7200, tokens=10 ** 7)
run = {"engine": "claude", "project_id": 1}
print(json.dumps([oq.danus_block(run), oq.load_limits()["minutes_per_day"], oq.clean_limits({**oq.load_limits(), "task_minutes": 0})["task_minutes"]]))`);
  assert.equal(limits, 1, 'the cap is set');
  assert.equal(block, null, `the run is not blocked by the daily caps: ${JSON.stringify(block)}`);
  assert.equal(cleaned, 0);
});

// Asked on 8 December 2026: checking a proof takes less than finding one, so the verifier defaults to the next model down (Sol, Opus),
// also when the same AI checks its own agents (it used their model, Fable or Astra); a model chosen for proof reviews still wins.
test('the verifier of a proof search defaults to Sol or Opus, unless a review model is chosen', () => {
  const [codex, claude, chosen] = python(`oq.codex_models = lambda wait=False: [{"id": "gpt-6.2-astra", "default": True}, {"id": "gpt-6.1-sol", "default": False}, {"id": "gpt-6-sol", "default": False}]
a = oq.verifier_model_for("codex")
b = oq.verifier_model_for("claude")
oq.save_prefs(models={"codex": {"review": "gpt-6-luna"}})
print(json.dumps([a, b, oq.verifier_model_for("codex")]))`);
  assert.equal(codex, 'gpt-6.1-sol', 'the strongest Sol the account offers');
  assert.equal(claude, 'opus');
  assert.equal(chosen, 'gpt-6-luna');
  const ui = fs.readFileSync(CLIENT, 'utf8');
  assert.equal((ui.match(/(?<!def )verifier_model_for\((?:verifier|a\.verifier)\)/g) || []).length, 2, 'the app and the command line, the same AI included');
});

test('the strongest models are the defaults of a proof search', () => {
  const [claude, astra, older, none] = python(`oq.codex_models = lambda wait=False: [{"id": "gpt-6.1-sol", "default": True}, {"id": "gpt-6.2-astra", "default": False}]
a = oq.prover_default_model("codex")
oq.codex_models = lambda wait=False: [{"id": "gpt-6.1-sol", "default": True}, {"id": "gpt-6-astra", "default": False}]
b = oq.prover_default_model("codex")
oq.codex_models = lambda wait=False: [{"id": "gpt-6.1-sol", "default": True}]
oq.codex_default_model = lambda: None
print(json.dumps([oq.prover_default_model("claude"), a, b, oq.prover_default_model("codex")]))`);
  assert.equal(claude, 'fable', 'Claude: Fable, the latest one');
  assert.equal(astra, 'gpt-6.2-astra');
  assert.equal(older, 'gpt-6-astra', 'an account without 6.2 Astra gets the strongest it offers');
  assert.equal(none, 'gpt-6.1-sol', 'or its default model');
});

// Asked on 8 December 2026: the app no longer offers Danus. A choice of Danus saved by an earlier client is ignored, and the page has
// no Danus installation, isolated machine or engine choice; Danus stays in the command line.
test('the app offers the platform\'s prover only', () => {
  const [engine, ui] = python('oq.save_prefs(proof_engine="danus")\nprint(json.dumps([oq.proof_engine(), oq.UI_HTML]))');
  assert.equal(engine, 'native');
  for (const gone of ['data-pchoice', 'const danusPage=', 'data-a=danusmode', 'data-a=danusremove', 'Set up proving', 'data-dmode']) assert.ok(!ui.includes(gone), gone);
  assert.match(ui, /<h2>AI of the agents<\/h2>/);
});

// Regression (8 December 2026, Mac run with Claude agents and ChatGPT as verifier): ChatGPT reached its limit; each agent's submission
// came back as a tool error, an agent tried three times, and its round ended with nothing verified. As Danus does (asked the same day:
// many members have one AI only), the agents' own AI now checks the proof in a fresh session, with its verifier model, and the other
// AI is held until its limit resets, so the next proofs go straight to the agents' own AI.
test('a verifier at its limit hands the check to the agents\' own AI, and is held', () => {
  const [calls, answer, held, steps, again] = python(`until = time.time() + 3600
calls = []
def ai(tool, prompt, schema, folder, model, web, timeout):
    calls.append([tool, model])
    if tool == "codex":
        raise oq.LimitReached("ChatGPT reports that its limit is reached.", until, "codex")
    return {"verdict": "correct", "report": "ok"}, "claude-opus-5-5", 3
oq.run_ai = ai
steps = []
box = object.__new__(oq.ProverToolbox)
box.opts = type("O", (), {"verifier": "codex", "provider": "claude", "verifier_model": "gpt-6.1-sol", "verify_timeout": 60, "on_step": staticmethod(lambda t: steps.append(t))})()
box.facts, box.notation, box.fallback_said = {}, [], False
answer = box.verify("S", "P", [], {})
held = oq.day_for(oq.Ledger().read(), "codex")["blocked_until"] > time.time()
box.fallback_said = False
box.verify("S", "P", [], {})
print(json.dumps([calls, answer[0]["verdict"], held, steps, len(calls)]))`);
  assert.deepEqual(calls.slice(0, 2), [['codex', 'gpt-6.1-sol'], ['claude', 'opus']], 'ChatGPT first, then Claude with its verifier model');
  assert.equal(answer, 'correct');
  assert.equal(held, true, 'ChatGPT is held until its limit resets');
  assert.match(steps[0], /ChatGPT cannot check proofs now \(ChatGPT reports that its limit is reached\): Claude checks them meanwhile/);
  assert.match(steps[0], /not independent/);
  assert.deepEqual(calls[2], ['claude', 'opus'], 'while ChatGPT is held, it is not asked again');
  assert.equal(again, 3);
  const src = fs.readFileSync(CLIENT, 'utf8');
  assert.ok(!/danus_block\([^)]*\) or verifier_block/.test(src), 'the agents no longer wait for the other AI');
});

// One AI only: the agents' own AI checks every proof, in a fresh session.
test('with one AI, the agents\' own AI checks the proofs', () => {
  const calls = python(`calls = []
oq.run_ai = lambda tool, prompt, schema, folder, model, web, timeout: (calls.append([tool, model]), ({"verdict": "correct"}, "gpt-6.1-sol", 1))[1]
oq.codex_models = lambda wait=False: [{"id": "gpt-6.2-astra", "default": True}, {"id": "gpt-6.1-sol", "default": False}]
box = object.__new__(oq.ProverToolbox)
box.opts = type("O", (), {"verifier": "codex", "provider": "codex", "verifier_model": "gpt-6.1-sol", "verify_timeout": 60})()
box.facts, box.notation, box.fallback_said = {}, [], False
box.verify("S", "P", [], {})
print(json.dumps(calls))`);
  assert.deepEqual(calls, [['codex', 'gpt-6.1-sol']]);
});

test('the verifier\'s share of the subscription counts against the session and weekly caps', () => {
  const [over, under] = python(`oq.day_for = lambda day, tool: {"blocked_until": 0}  # no hold: the test before left one
oq.save_limits({**oq.load_limits(), "max_session_percent": 90, "max_weekly_percent": 95})
oq.UsageReader.read = staticmethod(lambda tool, max_age=60: [{"name": "session", "used": 92, "resets_at": time.time() + 900}, {"name": "weekly", "used": 50}])
a = oq.verifier_block("codex", "claude")
oq.UsageReader.read = staticmethod(lambda tool, max_age=60: [{"name": "session", "used": 40}, {"name": "weekly", "used": 50}])
print(json.dumps([a and a[0], oq.verifier_block("codex", "claude")]))`);
  assert.match(over, /^The verifier, ChatGPT: its session usage is at 92%, and your limit is 90%\.$/);
  assert.equal(under, null);
});
