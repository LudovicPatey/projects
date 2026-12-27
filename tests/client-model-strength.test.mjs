// The adaptive main agent and sub-agents choose from a map of the models' strength in mathematics and cost, among the models the account
// offers (asked on 27 December 2026). Before, the pairs were fixed: Fable took Claude's hard rounds although Opus 5.6 solves more.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const CLIENT = path.resolve('client/oq.py');
let tmp;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-strength-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const python = (code) => JSON.parse(execFileSync('python3', ['-c', `
import argparse, importlib.util, json, sys, time, types
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.say = lambda *a: None
def offer(*ids): oq.codex_models = lambda wait=False: [{"id": i, "default": False} for i in ids]
def opus(v): oq.claude_newest = lambda a: v if a == "opus" else oq.CLAUDE_VERSIONS[a][0]
def pick(p):
    m = oq.prover_models(p); return [m["usual"], m["strong"], m["standby"]]
${code}
`, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'config') } }));

test('ChatGPT: the cheapest model close to the best is the usual one, the best takes the hard rounds', () => {
  const r = python(`out = []
for ids in (["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-luna"], ["gpt-6-astra", "gpt-6.1-sol"], ["gpt-6.4-astra", "gpt-6.3-sol"], ["gpt-6.3-astra"], ["gpt-6.2-sol"], ["gpt-6-luna"]):
    offer(*ids); out.append(pick("codex"))
print(json.dumps(out))`);
  assert.deepEqual(r, [
    ['gpt-6.2-sol', 'gpt-6.3-astra', null], ['gpt-6.1-sol', 'gpt-6-astra', null],
    ['gpt-6.3-sol', 'gpt-6.4-astra', null], // released since the map was made: used at once, as strong as the version before
    ['gpt-6.3-astra', 'gpt-6.3-astra', null], ['gpt-6.2-sol', 'gpt-6.2-sol', null], [null, null, null]]);
});

test('Claude: Opus 5.6 does everything with Fable in reserve; an older Claude Code keeps Opus 5.5, then Fable', () => {
  const r = python(`out = []
for v in ("claude-opus-5-6", "claude-opus-5-5", "claude-opus-5-7"):
    opus(v); out.append(pick("claude"))
print(json.dumps(out))`);
  assert.deepEqual(r, [['opus', 'opus', 'fable'], ['opus', 'fable', null], ['opus', 'opus', null]]);
});

test('the map decides: a better score or a lower cost changes the models, with nothing else to edit', () => {
  const r = python(`offer("gpt-6.3-astra", "gpt-6.2-sol"); opus("claude-opus-5-6"); out = []
oq.MODEL_STRENGTH = {**oq.MODEL_STRENGTH, "gpt-6.2-sol": (60, 1.0), "claude-fable-5-2": (100, 33.0)}
print(json.dumps([pick("codex"), pick("claude")]))`);
  assert.deepEqual(r, [['gpt-6.3-astra', 'gpt-6.3-astra', null], ['opus', 'fable', null]]);
});

test('every measured model has a score out of 100 and a cost', () => {
  const map = python('print(json.dumps(oq.MODEL_STRENGTH))');
  for (const [name, [score, cost]] of Object.entries(map)) assert.ok(score > 0 && score <= 100 && cost > 0, name);
});

test('Fable takes the hard rounds only for some hours after the safety check moved Opus to an earlier version', () => {
  const r = python(`opus("claude-opus-5-6"); posts = []
class Api:
    def post(self, p, body): posts.append([body.get("strong_model"), body.get("strong_lead_model")]); return {}
oq.resolve_prover_model = lambda provider, model: "claude-fable-5-2"
opts = argparse.Namespace(provider="claude", model_used="claude-opus-5-6", lead_model_used="claude-opus-5-6", **oq.prover_settings("claude"))
go = lambda: oq.claim_round(Api(), 1, opts, True)
def round_of(ran, model="claude-opus-5-6"): oq.note_moved(oq.round_opts(opts, {"kind": "worker", "escalation": "hard", "ai_model": model}), {"ran": ran, "ai_model": model})
go()
round_of("claude-opus-5-6"); round_of(None); round_of("claude-fable-5-2", "claude-fable-5-2"); go()
round_of("claude-opus-5-6 or claude-opus-5-5"); go()
opts.moved["until"] = time.time() - 1; go()
round_of("claude-opus-5-5"); go()
fixed = argparse.Namespace(provider="claude", model_used="claude-opus-5-6", lead_model_used="claude-opus-5-6", **oq.prover_settings("claude", {"model": "opus", "lead_model": "opus"}))
opts = fixed; go(); round_of("claude-opus-5-6 or claude-opus-5-5"); go()
print(json.dumps(posts))`);
  const no = [null, null], fable = ['claude-fable-5-2', 'claude-fable-5-2'];
  assert.deepEqual(r, [no, no, fable, no, fable, no, no], 'a model the member chose does every round, moved or not');
});
