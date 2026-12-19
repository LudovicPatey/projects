// The plan of a proof search as its strategy shows it: asked on 19 December 2026, since a question showed it as one long text while
// the project-wide searches listed their routes, guidance and lanes.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { planModel, planParts } from '../public/assets/js/questions-model.js';

let app; let ann; let key; let pid; let qid; let mine; let fact; let cid; let round; let sid;
const question = async (who = ann) => (await app.call(who, 'GET', `/api/questions/${qid}`)).data;
const plan = async (who = ann) => (await question(who)).strategies.find((s) => s.id === sid).plan;
const lead = (x = {}) => app.call(key, 'POST', `/api/prover/rounds/${round.id}/lead`, { summary: `Fact ${fact} settles pairs; 999999 is nothing.`, elaboration: 'More.', guidance: 'Go.', lanes: [{ title: 'A', task: 'Do A.' }, { title: 'B', task: 'Do B.' }],
  routes: [{ id: null, name: 'Own', status: 'primary', progress: 'modest', origin: 'team', strategy: mine, lanes: [1], closed_by: [], merged_into: null }], ...x });

before(async () => {
  app = await startApp(); ann = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Plans', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  fact = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-5.6-sol', facts: [{ ref: 'f', title: 'Pairs are done', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: 'S.', proof_text: 'P.' }] })).data.created[0].id;
  qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Triples?' })).data.id;
  mine = (await app.call(ann, 'POST', `/api/questions/${qid}/strategies`, { title: 'Our idea', body_html: '<p>Code it.</p>', status: 'idea' })).data.id;
  cid = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: qid })).data.id;
  round = (await app.call(key, 'POST', `/api/prover/campaigns/${cid}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-5', client_name: 'mac' })).data.round;
  const r = await lead({ checkpoint: { write: true, trigger: 'Opening', verdict: 'Not proved.', established: 'E.' } });
  assert.equal(r.status, 200, JSON.stringify(r.data)); sid = r.data.strategy_id;
});
after(() => app?.stop());

test('the strategy of a proof search comes with its plan, its audit, the facts it names and the AIs at work', async () => {
  await app.call(key, 'POST', `/api/prover/rounds/${round.id}/finish`, { seconds: 5 });
  const w = (await app.call(key, 'POST', `/api/prover/campaigns/${cid}/rounds`, { engine: 'claude', ai_model: 'claude-fable-5-2', client_name: 'mac' })).data.round;
  const p = await plan();
  assert.deepEqual([p.guidance.routes[0].name, p.guidance.routes[0].strategy, p.checkpoint.verdict], ['Own', mine, 'Not proved.']);
  assert.equal(p.checkpoint.routes, undefined, 'one board only');
  assert.deepEqual(p.named_facts, { [fact]: 'Pairs are done' });
  assert.deepEqual(p.running.map((x) => [x.lane, x.ai_model]), [[w.lane, 'claude-fable-5-2']]);
  assert.equal((await question()).strategies.find((s) => s.id === mine).plan, null, 'a strategy of the team has none');
  assert.equal((await plan(key)), undefined, 'an AI client reads the text, not the same plan twice');
  await app.call(key, 'POST', `/api/prover/rounds/${w.id}/finish`, { seconds: 5 });
  assert.deepEqual((await plan()).running, []);
});

test('a version that a person wrote is shown as written, until the lead writes the next one', async () => {
  const s = (await question()).strategies.find((x) => x.id === sid);
  const edit = await app.call(ann, 'PATCH', `/api/strategies/${sid}`, { body_html: '<p>My words.</p>', base_revision: s.current_revision });
  assert.equal(edit.status, 200, JSON.stringify(edit.data));
  assert.equal(await plan(), null, 'the plan would hide what the person wrote');
  const restored = await app.call(ann, 'POST', `/api/strategies/${sid}/restore`, { revision_no: 1 });
  assert.equal(restored.status, 200); assert.equal(await plan(), null, 'an earlier version is a text too');
});

test('a project with no plan yet, and one saved before routes had ids', () => {
  assert.deepEqual(planModel({ guidance: null }), { routes: [], closed: [], counts: {}, otherLanes: [], working: 0 });
  const m = planModel({ running: [{ lane: 1 }, { lane: 1 }, { lane: 7 }], guidance: { lanes: [{ title: 'A' }, { title: 'B' }, { title: 'C' }],
    routes: [{ name: 'U', status: 'untried', lanes: [1] }, { name: 'D', status: 'dead', lanes: [2] }, { name: 'S', status: 'secondary', lanes: [0, 0, 9] }, { name: 'P', status: 'primary', lanes: [0] }, { name: 'X', status: 'dead', closed_by: [3] }] } });
  assert.deepEqual(m.routes.map((r) => [r.name, r.lanes.map((l) => [l.title, l.first])]), [['P', [['A', true]]], ['S', [['A', false]]], ['U', [['B', true]]]], 'the main route first, a shared task told once');
  assert.deepEqual(m.otherLanes.map((l) => l.title), ['C'], 'a lane of a closed route is not lost');
  assert.deepEqual(m.counts, { primary: 1, secondary: 1, untried: 1, parked: 1, dead: 1 }, 'dead for no recorded reason counts as set aside, as it is shown');
  assert.equal(m.working, 2);
});

test('the numbers of facts become links, and no other number does', () => {
  const facts = { 11984: 'T', 2052: 'U', 1995: 'Y', 7: 'Z' };
  const ids = (s) => planParts(s, facts).filter((p) => p.fact).map((p) => p.fact);
  assert.deepEqual(ids('Fact 11984 and 2052(3).'), [11984, 2052]);
  assert.deepEqual(ids('In 1995, 7 cases; see fact 1995, and facts 11984, 7 and 2052.'), [1995, 11984, 7, 2052]);
  assert.deepEqual(ids('$x_{11984}$, \\(2052\\), 3.11984, a-2052, 11984x, #2052, 11985'), [], 'formulas, decimals, names, unknown facts');
  const s = 'A **bold $x$ one** with $a<11984$ then 11984.';
  assert.deepEqual(planParts(s, facts), [{ text: 'A ' }, { bold: 'bold $x$ one' }, { text: ' with $a<11984$ then ' }, { fact: 11984, title: 'T' }, { text: '.' }]);
  assert.deepEqual(planParts(undefined), []); assert.deepEqual(planParts('toString constructor', facts).length, 1);
});
