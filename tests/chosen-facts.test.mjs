// Asked on 31 December 2026: three disputed facts mattered for a proof search among 37 waiting repairs, and a client could only take
// them all, in the platform's order. `oq.py run --fact ID` claims work on the chosen facts only, and leaves the rest untouched.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097';
const NOW = { sweeps: { quiet_minutes: 0, check_minutes: 0, rewrite_hours: 0, source_hours: 0, check_hours: 0, second_hours: 0, symbols_hours: 0, review_hours: 0, consolidate_hours: 0, repair_hours: 0, recheck_hours: 0 } };
const KINDS = ['proof_repair', 'repair_check', 'statement_fix', 'fix_check', 'review'];
let app; let ann; let key;
const project = async (title) => (await app.call(ann, 'POST', '/api/projects', { title, question_html: '<p>Q</p>' })).data.id;
const F = (ref) => ({ ref, title: ref, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `S ${ref}.`, proof_text: `Proof of ${ref}.` });
const facts = async (pid, refs) => Object.fromEntries((await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: refs.map(F) })).data.created.map((x) => [x.ref, x.id]));
const review = (fid) => app.call(key, 'POST', `/api/facts/${fid}/reviews`, { verdict: 'gap', body_text: 'Step 2 is not proved.', ai_model: 'gpt-5.5' });
const claim = (pid, model, chosen, kinds = KINDS) => app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: model, project_id: pid, kinds, models: Object.fromEntries(kinds.map((k) => [k, [model]])), features: ['procedures', 'review'], capabilities: ['document'], ...(chosen === undefined ? {} : { facts: chosen }) });
const answer = (t, model, ans) => app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: model, generation_seconds: 9, answer: ans });
const fact = async (fid) => (await app.call(ann, 'GET', `/api/facts/${fid}`)).data;

before(async () => {
  app = await startApp({ config: NOW }); ann = await app.signIn(ANN);
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

test('chosen facts are repaired, corrected and checked, and the others still wait for a client that takes everything', async () => {
  const pid = await project('Chosen');
  const id = await facts(pid, ['old', 'wanted', 'wrong', 'other']);
  for (const k of ['old', 'wanted', 'wrong', 'other']) assert.ok((await review(id[k])).status < 300);
  const chosen = [id.wanted, id.wrong];
  let t = (await claim(pid, 'claude-opus-5-5', chosen)).data.task;
  assert.equal(t.kind, 'proof_repair');
  assert.deepEqual(t.context.repairs.map((x) => x.fact.fact_id).sort(), [...chosen].sort());
  const by = Object.fromEntries(t.context.repairs.map((x) => [x.fact.fact_id, x.repair_id]));
  assert.equal((await answer(t, 'claude-opus-5-5', { summary: '', repairs: [
    { repair_id: by[id.wanted], outcome: 'review_wrong', proof: null, explanation: 'Step 2 is the hypothesis.', counterexample: null },
    { repair_id: by[id.wrong], outcome: 'real_gap', proof: null, explanation: 'Part (2) is too strong.', counterexample: null }] })).status, 200);
  assert.equal((await claim(pid, 'claude-opus-5-5', chosen, ['proof_repair'])).data.task, null, 'nothing more of the chosen ones');
  // The reviewer's side checks the answer, and the correction of the wrong statement comes to it too.
  t = (await claim(pid, 'gpt-5.5', chosen, ['repair_check'])).data.task;
  assert.deepEqual(t.context.repairs.map((x) => x.fact.fact_id), [id.wanted]);
  await answer(t, 'gpt-5.5', { summary: '', checks: [{ repair_id: by[id.wanted], verdict: 'correct', explanation: 'It is.' }] });
  assert.equal((await fact(id.wanted)).status, 'ai_checked');
  assert.equal((await claim(pid, 'gpt-5.5', [id.wanted], ['statement_fix'])).data.task, null, 'the correction of a fact not chosen waits');
  t = (await claim(pid, 'gpt-5.5', chosen, ['statement_fix'])).data.task;
  assert.equal(t.context.corrections[0].fact.fact_id, id.wrong);
  // The rest was not lost, not even delayed: a client without a choice takes it at once.
  t = (await claim(pid, 'claude-opus-5-5')).data.task;
  assert.equal(t.kind, 'proof_repair');
  assert.deepEqual(t.context.repairs.map((x) => x.fact.fact_id).sort(), [id.old, id.other].sort());
});

test('a claim with nothing on the chosen facts leaves the waiting task as it was', async () => {
  const pid = await project('Untouched');
  const id = await facts(pid, ['waits', 'fine']);
  await review(id.waits);
  for (let i = 0; i < 6; i++) assert.equal((await claim(pid, 'claude-opus-5-5', [id.fine])).data.task, null);
  assert.ok((await claim(pid, 'claude-opus-5-5')).data.task, 'six claims for other facts did not use up its attempts');
});

test('a review asked on a chosen fact is taken, one asked on another fact is not, nor any other work', async () => {
  const pid = await project('Reviews');
  const id = await facts(pid, ['a', 'b']);
  for (const k of ['a', 'b']) await app.call(ann, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'review', source_type: 'fact', source_id: id[k] });
  const all = [...KINDS, 'proof_review', 'notation', 'symbols', 'ask', 'consolidate'];
  const t = (await claim(pid, 'gpt-5.5', [id.b], all)).data.task;
  assert.equal(t.kind, 'review'); assert.equal(t.context.fact.fact_id ?? t.source_id, id.b);
  assert.equal((await claim(pid, 'gpt-5.5', [id.b], all)).data.task, null);
});

test('a wrong list of facts is refused, never read as "any work"; a stranger gets nothing from another project', async () => {
  const pid = await project('Refused');
  const id = await facts(pid, ['x']); await review(id.x);
  for (const bad of [[], ['abc'], 'abc', [0]]) assert.equal((await claim(pid, 'claude-opus-5-5', bad)).status, 422, JSON.stringify(bad));
  assert.equal((await claim(pid, 'claude-opus-5-5', Array.from({ length: 101 }, (_, i) => i + 1))).status, 422);
  const bob = await app.signIn('0000-0001-5109-3700');
  const other = { token: (await app.call(bob, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  const r = await app.call(other, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'claude-opus-5-5', kinds: ['proof_repair'], features: ['procedures', 'review'], capabilities: ['document'], facts: [id.x] });
  assert.equal(r.data.task, null);
});

test('the client sends its choice, does only work about facts, and stops on a platform that would ignore it', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-chosen-'));
  const r = spawnSync('python3', ['-c', `import importlib.util, json, sys, argparse, contextlib, io
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
level, seen, out = 6, [], {}
class Api:
    url = "http://x"
    def get(self, p): return {"api_level": level} if p.endswith("/client/info") else {}
    def post(self, p, b): seen.append((p, b)); return {"task": None}
oq.connect = lambda: (Api(), {}); oq.detect_provider = lambda p: "claude"; oq.updated_at_start = lambda w: False; oq.update_notice = lambda **k: None
oq.refresh_procedures = lambda api: [{"id": k, "label": k, "runnable": True, "independent": True} for k in ("proof_repair", "repair_check", "statement_fix", "fix_check", "proof_review", "notation")]
oq.guard = lambda p: (True, "", None, {**oq.DEFAULT_LIMITS, "agents": 1}); oq.other_tool = lambda p: None; oq.review_models = lambda o: ["claude-opus-5-5"]; oq.report_state = lambda *a: None
oq.model_hold = lambda *a: None
def run(*argv):
    seen.clear(); text = io.StringIO()
    sys.argv = ["oq.py", "run", "--once", *argv]
    try:
        with contextlib.redirect_stdout(text), contextlib.redirect_stderr(text): oq.main()
    except (oq.Stop, SystemExit) as e: text.write(str(e))
    return {"claims": [b for p, b in seen if p.endswith("/claim")], "text": text.getvalue()}
out["chosen"] = run("--fact", "12", "--fact", "7", "--fact", "12"); out["all"] = run(); out["bad"] = run("--fact", "0")
out["only"] = run("--fact", "7", "--only", "repair_check")
level = 5; out["old"] = run("--fact", "7")
print(json.dumps(out))`, 'client/oq.py'], { encoding: 'utf8', env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: path.join(tmp, 'c') } });
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(o.chosen.claims[0]?.facts, [7, 12], o.chosen.text);
  assert.deepEqual([...o.chosen.claims[0].kinds].sort(), [...KINDS].sort());
  assert.match(o.chosen.text, /Only work on facts 7, 12: everything else waits/);
  assert.ok(o.all.claims[0].kinds.includes('notation')); assert.ok(!('facts' in o.all.claims[0]));
  assert.deepEqual(o.only.claims[0].kinds, ['repair_check']);
  assert.equal(o.bad.claims.length, 0); assert.match(o.bad.text, /--fact takes the number of a fact/);
  assert.equal(o.old.claims.length, 0); assert.match(o.old.text, /needs an update/);
});
