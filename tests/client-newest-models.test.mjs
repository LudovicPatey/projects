// Asked on 22 December 2026: no default model is a fixed version, each follows its newest one. Before, ChatGPT's defaults were lists of
// versions written in the client, its menus offered fixed versions only, "Automatic" stayed on the exact version set in Codex, and an
// exact version typed for one proof search (claude-opus-5-5) stayed the default of all the next ones.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const CLIENT = path.resolve(process.env.OQ_TEST_CLIENT || 'client/oq.py');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-newest-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const LOAD = `import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.claude_code_version = lambda: ()
def offer(*ids, default=None):
    oq.codex_models = lambda wait=False: [{"id": x, "label": x.upper(), "default": x == default} for x in ids]
def configured(m): oq.codex_default_model = lambda: m
configured(None)
`;
const run = (code, prefs = {}) => {
  const home = fs.mkdtempSync(path.join(tmp, 'c')); fs.writeFileSync(path.join(home, 'prefs.json'), JSON.stringify(prefs));
  return spawnSync(process.env.PYTHON || 'python3', ['-c', LOAD + code, CLIENT], { encoding: 'utf8', env: { ...process.env, OQ_CONFIG_DIR: home, HOME: home, CODEX_HOME: home }, timeout: 60000 });
};
const python = (code, prefs) => { const r = run(code, prefs); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop()); };

test('a proof search uses the newest Sol and Astra, also versions this client has never heard of', () => {
  const s = python('offer("gpt-6.1-sol", "gpt-6.10-sol", "gpt-7-astra", "gpt-6.3-astra", "gpt-6.9-luna")\nprint(json.dumps([oq.prover_settings("codex", {}, True), oq.verifier_model_for("codex"), oq.codex_light_model()]))');
  assert.deepEqual([s[0].lead_model, s[0].model, s[0].strong_model], ['gpt-6.10-sol', 'gpt-6.10-sol', 'gpt-7-astra']);
  assert.equal(s[1], 'gpt-6.10-sol'); assert.equal(s[2], 'gpt-6.9-luna');
});

test('Automatic follows the family set in Codex, and never decides for the verifier', () => {
  const r = python('configured("gpt-6-astra"); offer("gpt-6-astra", "gpt-6.3-astra", "gpt-6.1-sol")\nprint(json.dumps([oq.chosen_model("codex", "extract"), oq.verifier_model_for("codex"), oq.models_public()["codex_auto"]]))');
  assert.deepEqual(r, ['gpt-6.3-astra', 'gpt-6.1-sol', 'astra']);
  assert.equal(python('configured("gpt-6.4-astra"); offer("gpt-6.3-astra")\nprint(json.dumps(oq.chosen_model("codex", "extract")))'), null, 'a newer version set in Codex is kept');
  assert.equal(python('configured("gpt-5.5"); offer("gpt-6.1-sol")\nprint(json.dumps(oq.chosen_model("codex", "extract")))'), null, 'a model of no family is kept');
});

test('the menus offer families, and a choice moves to each new version', () => {
  const r = python(`offer("gpt-6.1-sol", "gpt-6-sol", "gpt-5.5")
first = oq.models_public()["suggest"]["codex"]
oq.save_models("codex", {"review": "sol", "ask": "gpt-6-sol"})
a = oq.chosen_model("codex", "review")
offer("gpt-6.3-sol", "gpt-6.1-sol")
print(json.dumps([first, a, oq.chosen_model("codex", "review"), oq.verifier_model_for("codex"), oq.chosen_model("codex", "ask"), oq.models_public()["names"]]))`);
  assert.deepEqual(r[0].map((x) => [x.id, x.label]), [['auto', 'Automatic'], ['sol', 'Sol, newest (now 6.1)'], ['gpt-5.5', 'GPT-5.5']]);
  assert.deepEqual(r.slice(1, 5), ['gpt-6.1-sol', 'gpt-6.3-sol', 'gpt-6.3-sol', 'gpt-6-sol'], 'a version typed on purpose stays');
  assert.deepEqual(r[5], { 'gpt-6-sol': 'GPT-6-Sol, an older version (newest: 6.3)' }, 'and is shown as older');
});

test('ChatGPT choices saved when the menus had fixed versions only follow their family', () => {
  const r = python('offer("gpt-6.3-sol", "gpt-6.1-sol")\nprint(json.dumps([oq.chosen_model("codex", "review"), oq.rewrite_model("codex"), oq.models_public()["choices"]["codex"]]))', { models: { codex: { review: 'gpt-6.1-sol', notation: 'gpt-6.1-sol', ask: 'gpt-5.5' } } });
  assert.deepEqual(r, ['gpt-6.3-sol', 'gpt-6.3-sol', { review: 'sol', notation: 'sol', ask: 'gpt-5.5' }]);
});

test('an exact version typed for one proof search is not the default of the next ones', () => {
  const saved = { prover_models: { claude: { lead_model: 'claude-opus-5-5', model: 'claude-sonnet-5-5', adaptive: true }, codex: { lead_model: 'gpt-6-sol', model: '', adaptive: true } } };
  const r = python('offer("gpt-6.3-sol")\nprint(json.dumps([oq.saved_prover_models("claude"), oq.saved_prover_models("codex"), oq.prover_settings("codex", {"lead_model": "sol"}, True)["lead_model"], oq.prover_settings("claude", {"lead_model": "claude-opus-5-5"}, True)["lead_model"]]))', saved);
  assert.deepEqual(r, [{ model: 'sonnet' }, {}, 'gpt-6.3-sol', 'claude-opus-5-5'], 'the search itself keeps what was typed; its family, when it is the default one, is no choice');
});

test('while the list of models cannot be read, the last one seen is used; with none ever seen, a search says so and starts nothing', () => {
  assert.equal(python('offer("gpt-6.3-sol"); oq.codex_newest("sol"); offer()\nprint(json.dumps(oq.prover_default_model("codex")))'), 'gpt-6.3-sol');
  const r = run('offer()\noq.prover_settings("codex", {}, False)\noq.prover_settings("codex", {}, True)');
  assert.notEqual(r.status, 0); assert.match(r.stderr, /did not say which models your account offers/);
});

test('no default of the client or the example agent names a version', () => {
  const [auto, prover, verifier, tiers, rewrite] = python('print(json.dumps([oq.MODEL_AUTO, oq.PROVER_MODELS, oq.VERIFIER_MODELS, oq.TIER_MODEL, oq.REWRITE_AUTO]))');
  assert.doesNotMatch(JSON.stringify([auto, prover, verifier, tiers, rewrite]), /\d/);
  assert.match(fs.readFileSync('examples/claude_agent.py', 'utf8'), /^MODEL = os\.environ\.get\("OQ_MODEL"\)/m);
});
