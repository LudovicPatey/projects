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
