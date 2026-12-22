// The run form of Prove new facts, and how a proof search ends its rounds and waits at a limit (client/oq.py).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

const py = (body) => execFileSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oq", "client/oq.py"); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
${body}`], { encoding: 'utf8' });

test('a run lets its agents finish their round unless asked not to', () => {
  const out = JSON.parse(py(`
oq.load_limits = lambda: {"max_session_percent": 50, "max_weekly_percent": 50, "danus_workers": 1}
print(json.dumps([oq.clean_run({"project_id": 1})["finish_round"], oq.clean_run({"project_id": 1, "finish_round": False})["finish_round"]]))`));
  assert.deepEqual(out, [true, false]);
});

// Regression: "You've hit your 5-hour limit" did not match the limit pattern (the hyphen), so a proof search set to wait for the
// reset counted it as an error and failed after three rounds (the run of 1 December on question 10).
test('Claude’s "5-hour limit" is a limit to wait for, with its reset time', () => {
  const out = JSON.parse(py(`
import time
res = []
for t in ["You've hit your 5-hour limit \\u00b7 resets 1pm (Europe/Paris)", "You've hit your weekly limit \\u00b7 resets Dec 3", "You have hit your usage limit"]:
    try:
        oq.check_limit_text(t); res.append(None)
    except oq.LimitReached as e:
        res.append(time.strftime("%H:%M", time.localtime(e.until)) if e.until else "no time")
print(json.dumps(res))`));
  assert.equal(out[0], '13:00');
  assert.ok(out[1] && out[2], 'the other wordings still count');
});

// The run form suggests agents and time for the chosen goal, and warns about settings likely to waste the run.
import fs from 'node:fs';
const ui = fs.readFileSync('client/oq.py', 'utf8');
const between = (a, b) => ui.slice(ui.indexOf(a), ui.indexOf(b));
const advice = new Function(`${ui.match(/^const fmtMin=.*$/m)[0]}\n${between('const danusAdvice=', 'const adviceBox=')}\nreturn {danusAdvice, danusWarnings};`)();

// Since client 1.26.39 the questions are checked in a tree, each alone: a question's sub-questions no longer count as work to
// share out unless they are checked too (asked on 16 December 2026).
test('the suggestion follows the goal: one question, several checked questions, a request, the whole project', () => {
  const o = { questions: [{ id: 3 }, { id: 4 }, { id: 5 }], open_questions: 7 };
  const a = (goal, qs = [], engine = 'claude') => { const x = advice.danusAdvice(o, goal, engine, qs); return [x.workers, x.minutes]; };
  // From client 1.26.17 runs are longer (8 December 2026): new results take several rounds of 20 to 30 minutes each.
  assert.deepEqual(a('q', [3]), [1, 360], 'one deep question: one agent, longer');
  assert.deepEqual(a('q', [3], 'chatgpt'), [1, 360]);
  assert.deepEqual(a('q', [3, 4]), [2, 240], 'two checked questions: two agents');
  assert.deepEqual(a('q', [3, 4, 5, 6]), [3, 240], 'at most three');
  assert.deepEqual(a('t9'), [1, 180], 'a request');
  assert.deepEqual(a(''), [4, 240], 'the whole project, at most four');
  assert.deepEqual(advice.danusAdvice({ open_questions: 1 }, '', 'claude').workers, 2);
  assert.match(advice.danusAdvice(o, 'q', 'claude', [3, 4]).why, /2 questions checked.*sub-questions are not included/);
});

test('a run that would mostly read, or more agents than the goal shares out, is warned about', () => {
  const sug = { workers: 1, minutes: 180 };
  assert.match(advice.danusWarnings({ minutes: 30, workers: 1, prompt: '' }, sug, 'claude').join(' '), /about one round of reading for an agent with Claude/);
  assert.match(advice.danusWarnings({ minutes: 60, workers: 4, prompt: '' }, sug, 'claude').join(' '), /Many agents for a short time/);
  assert.match(advice.danusWarnings({ minutes: 180, workers: 3, prompt: '' }, sug, 'claude').join(' '), /give each a different angle in Instructions, or use 1/);
  assert.deepEqual(advice.danusWarnings({ minutes: 180, workers: 3, prompt: 'one tries k = 3' }, sug, 'claude'), [], 'instructions that split the work');
  assert.deepEqual(advice.danusWarnings({ minutes: 180, workers: 1, prompt: '' }, sug, 'claude'), []);
});

test('the goal options give every question with its parent and status, for the tree', () => {
  const out = JSON.parse(py(`
class A:
    def get(self, p):
        if p.endswith("/questions"): return {"questions": [{"id": 1, "title": "Top", "status": "open", "parent_id": None}, {"id": 2, "title": "A", "status": "open", "parent_id": 1}, {"id": 3, "title": "B", "status": "solved", "parent_id": 1}, {"id": 4, "title": "C", "status": "open", "parent_id": 1}]}
        return {"tasks": []}
oq.connect = lambda: (A(), None)
print(json.dumps(oq.danus_options(1)))`));
  assert.equal(out.open_questions, 3);
  assert.deepEqual(out.questions.map((q) => [q.id, q.parent_id, q.status, q.open]), [[1, null, 'open', true], [2, 1, 'open', true], [3, 1, 'solved', false], [4, 1, 'open', true]]);
});

// Ready-made settings: the suggestion for the goal first, then a short try, a long run and a team; a change under Advanced is "Custom".
test('the run form offers ready-made settings, the suggestion for the goal first', () => {
  const env = new Function('S', 'O', `let R = { project_id: 1, goal: 'q', qs: [3] };
${ui.match(/^const fmtMin=.*$/m)[0]}
${between('const runChoices=', 'const runForm=')}
${between('const danusAdvice=', 'const adviceBox=')}
return { choices: () => runChoices(O[1]), apply: (id) => { applyChoice(id); return { ...R }; }, set: (k, v) => { R[k] = v; } };`)(
    { danus: { engine: 'claude' } }, { 1: { questions: [{ id: 3 }], open_questions: 5 } });
  assert.deepEqual(env.choices().map((c) => c[0]), ['suggested', 'short', 'long', 'team']);
  assert.match(env.choices()[0][2], /^1 agent, 6 h 00\./);
  const r = env.apply('team');
  assert.deepEqual([r.preset, r.workers, r.minutes, r.on_limit], ['team', 3, 240, 'resume']);
  assert.equal(env.apply('short').on_limit, 'stop', 'a short try ends at a usage limit');
  env.set('goal', ''); // the whole project: the suggestion follows the goal
  assert.deepEqual([env.apply('suggested').workers, env.apply('suggested').minutes], [4, 240]);
});

// A run that waits for a usage limit says when it continues, that it does so by itself, and that nothing is lost.
test('a run waiting for a reset says when it continues, by itself', () => {
  const waitText = new Function('e', `${ui.match(/^const fmtMin=.*$/m)[0]}\n${ui.match(/^const limitPlace=.*$/m)[0]}\n${ui.match(/^const signinTool=.*$/m)[0]}\n${ui.match(/^const waitText=.*$/m)[0]}\nreturn waitText;`)((x) => String(x));
  const t = waitText({ wait_reason: 'Claude reports that its limit is reached.', retry_at: Date.now() / 1000 + 80 * 60, minutes: 120 });
  assert.match(t, /continues by itself, in about 1 h 2\d/);
  assert.match(t, /keep this app open/); assert.match(t, /Nothing found so far is lost/); assert.match(t, /does not count in the 2 h 00 of running time/);
  assert.match(waitText({}), /once the limit resets/);
  assert.match(ui, /Proof search paused until \$\{e\(when\(r\.retry_at\)\)\}/, 'the title says until when');
});

// Regression (a member, 2 December 2026): back on Prove new facts, the questions of the project were often missing from the goal
// list, until the member switched to another project and back. They were loaded only when the form was first made, and emptied when a
// run started; a load that failed was never tried again.
test('the run form loads the project\'s questions whenever they are missing, one load at a time', async () => {
  assert.match(ui, /if\(!O\[R\.project_id\]&&!\(\(OF\[R\.project_id\]\|\|0\)>Date\.now\(\)\)\)options\(\);/, 'the form asks for them at every display while they are missing, a minute after a failure');
  const calls = [];
  const env = new Function('fetch', 'T', `let OP = {}, OF = {}, O = {}, R = { project_id: 7, preset: 'custom' }, view = 'work';
const render = () => {}; const applyChoice = () => {};
${ui.match(/^const options=async[^\n]*$/m)[0]}
return { options, O: () => O, OF: () => OF, reset: () => { O = {}; } };`)(async (u, o) => { calls.push(JSON.parse(o.body).project_id); if (down) throw new Error('down'); return { ok: true, json: async () => ({ questions: [{ id: 10 }] }) }; }, 't');
  let down = false;
  await Promise.all([env.options(), env.options()]);
  assert.deepEqual(calls, [7], 'one load at a time');
  assert.deepEqual(env.O()[7].questions, [{ id: 10 }]);
  await env.options(); assert.equal(calls.length, 1, 'loaded: not asked again');
  env.reset(); await env.options(); assert.equal(calls.length, 2, 'emptied when a run started: loaded again');
  env.reset(); down = true; await env.options(); assert.ok(env.OF()[7] > Date.now(), 'a failed load is tried again later, not lost');
  down = false; await env.options(); assert.equal(calls.length, 4); assert.ok(env.O()[7]);
});
