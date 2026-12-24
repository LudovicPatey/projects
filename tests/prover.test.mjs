// The native prover on the platform: campaigns, rounds, notes, verified facts, citations, and the comparison with Danus.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097'; const BOB = '0000-0001-5109-3700';
let app; let ann; let bob; let key; let bobKey; let pid; let qid; let id; let cid;

const claim = (who = key, body = {}) => app.call(who, 'POST', `/api/prover/campaigns/${cid}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-5', client_name: 'mac', ...body });

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN); bob = await app.signIn(BOB);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Prover', question_html: '<p>Q</p>' })).data.id;
  await app.call(ann, 'POST', `/api/projects/${pid}/members`, { orcid: BOB, role: 'member' });
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  bobKey = { token: (await app.call(bob, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Triples?' })).data.id;
  const F = (ref, extra) => ({ ref, title: ref, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `S ${ref}.`, proof_text: `P ${ref}.`, ...extra });
  id = Object.fromEntries((await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-5.6-sol', facts: [F('checked'), F('loose')] })).data.created.map((x) => [x.ref, x.id]));
  await app.call(ann, 'POST', `/api/facts/${id.checked}/reviews`, { verdict: 'correct' });
});
after(() => app?.stop());

test('a campaign on a question is shared: starting it again joins it', async () => {
  const r = await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: qid, goal: 'Settle triples.' });
  assert.equal(r.status, 201); cid = r.data.id;
  assert.equal(r.data.status, 'active'); assert.equal(r.data.goal, 'Settle triples.');
  assert.equal((await app.call(bobKey, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: qid })).data.id, cid, 'another member joins it');
  assert.equal((await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: 999999 })).status, 422);
});

test('the first round is the lead; its guidance gives the workers their lanes, and becomes a strategy of the question', async () => {
  const lead = (await claim()).data.round;
  assert.equal(lead.kind, 'lead');
  assert.equal((await claim(bobKey)).data.round.kind, 'worker', 'one lead at a time');
  assert.equal((await app.call(bobKey, 'POST', `/api/prover/rounds/${lead.id}/lead`, { lanes: [] })).status, 403, 'only its client answers');
  assert.equal((await app.call(key, 'POST', `/api/prover/rounds/${lead.id}/lead`, { lanes: [] })).status, 422);
  const r = await app.call(key, 'POST', `/api/prover/rounds/${lead.id}/lead`, { summary: 'Pairs are done.', elaboration: 'Closed: induction.', guidance: 'Try ultrafilters.',
    lanes: [{ title: 'Ultrafilters', task: 'Build an idempotent.' }, { title: 'Counterexamples', task: 'Look for a coloring.' }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await app.call(key, 'POST', `/api/prover/rounds/${lead.id}/finish`, { seconds: 90, summary: 'Lanes set.' });
  const s = (await app.call(ann, 'GET', `/api/strategies/${r.data.strategy_id}`)).data;
  assert.equal(s.strategy?.title ?? s.title, 'Proof search with the native prover');
  const w = (await claim()).data.round;
  assert.equal(w.kind, 'worker'); assert.ok(['Ultrafilters', 'Counterexamples'].includes(w.lane_task.title));
  const w2 = (await claim()).data.round;
  assert.notEqual(w2.lane, w.lane, 'the lane worked least recently');
  for (const x of [w, w2]) await app.call(key, 'POST', `/api/prover/rounds/${x.id}/finish`, { seconds: 10 });
});

test('a verified fact is created with the verifier\'s review, and may rely only on facts the prover can build on', async () => {
  const w = (await claim()).data.round;
  const post = (body) => app.call(key, 'POST', `/api/prover/rounds/${w.id}/facts`, { title: 'Step', kind: 'lemma', statement: 'S new.', proof: 'By the checked lemma.', verifier: { model: 'gpt-5.6-sol', report: 'All steps check.' }, ...body });
  assert.match((await post({ depends_on: [id.loose] })).data.error, /before building on it/);
  assert.equal((await post({ verifier: {} })).status, 422);
  const r = await post({ depends_on: [id.checked] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = (await app.call(ann, 'GET', `/api/facts/${r.data.id}`)).data;
  assert.equal(f.tool, 'prover'); assert.equal(f.method, 'deduced'); assert.equal(f.ai_model, 'claude-opus-5-5'); assert.deepEqual(f.deps.map((d) => d.id), [id.checked]);
  assert.equal(f.status, 'ai_checked', 'another model verified it'); assert.equal(f.reviews[0].ai_model, 'gpt-5.6-sol');
  const same = await post({ statement: 'S same.', verifier: { model: 'claude-opus-5-5' } });
  const g = (await app.call(ann, 'GET', `/api/facts/${same.data.id}`)).data;
  assert.equal(g.status, 'unchecked', 'the same model is not an independent check');
  const ctx = Object.fromEntries((await app.call(key, 'GET', `/api/projects/${pid}/proving-context`)).data.facts.map((x) => [x.id, x]));
  assert.equal(ctx[same.data.id].usable, true, 'but the prover may build on what its verifier accepted'); assert.equal(ctx[same.data.id].trusted, false);
  assert.equal(ctx[id.loose].usable, false);
  await app.call(key, 'POST', `/api/prover/rounds/${w.id}/rejected`, { statement: 'S bad.', hints: 'Step 3 fails.' });
  await app.call(key, 'POST', `/api/prover/rounds/${w.id}/notes`, { kind: 'dead_end', claim: 'Induction on k', evidence: 'Fails at k = 3.' });
  assert.equal((await app.call(key, 'POST', `/api/prover/rounds/${w.id}/notes`, { kind: 'gossip', claim: 'x' })).status, 422);
  await app.call(key, 'POST', `/api/prover/rounds/${w.id}/finish`, { seconds: 1800, summary: 'Two facts.' });
  assert.equal((await app.call(key, 'POST', `/api/prover/rounds/${w.id}/notes`, { kind: 'plan', claim: 'late' })).status, 409, 'a finished round writes nothing');
  const notes = (await app.call(key, 'GET', `/api/prover/campaigns/${cid}/notes`)).data.notes;
  assert.deepEqual(notes.map((n) => n.kind), ['conclusion', 'conclusion', 'verification', 'dead_end']);
  assert.match(notes[2].evidence, /Step 3 fails/);
  const c = (await app.call(ann, 'GET', `/api/prover/campaigns/${cid}`)).data;
  assert.equal(c.facts, 2); assert.equal(c.rejected, 1);
});

test('a result of the literature becomes a cited result with its source check', async () => {
  const w = (await claim()).data.round;
  assert.equal((await app.call(key, 'POST', `/api/prover/rounds/${w.id}/cited`, { title: 'Hindman', statement: 'FS.', reference: {}, check: { verdict: 'confirmed' } })).status, 422);
  const r = await app.call(key, 'POST', `/api/prover/rounds/${w.id}/cited`, { title: 'Hindman\'s theorem', statement: 'Every finite coloring of N has an IP set.',
    reference: { title: 'Finite sums from sequences within cells of a partition of N', year: 1974, cited_for: 'Theorem 3.1' }, check: { verdict: 'confirmed', model: 'claude-sonnet-5-5', explanation: 'Theorem 3.1.' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = (await app.call(ann, 'GET', `/api/facts/${r.data.id}`)).data;
  assert.equal(f.basis, 'cited'); assert.equal(f.status, 'source_confirmed'); assert.equal(f.external_refs[0].cited_for, 'Theorem 3.1');
  const ctx = (await app.call(key, 'GET', `/api/projects/${pid}/proving-context`)).data.facts.find((x) => x.id === r.data.id);
  assert.equal(ctx.usable, true); assert.equal(ctx.trusted, false, 'a person has not accepted it');
  await app.call(key, 'POST', `/api/prover/rounds/${w.id}/finish`, { seconds: 60 });
});

test('a paused campaign gives no rounds; only people pause it', async () => {
  assert.equal((await app.call(key, 'POST', `/api/prover/campaigns/${cid}/status`, { status: 'paused' })).status, 403);
  assert.equal((await app.call(ann, 'POST', `/api/prover/campaigns/${cid}/status`, { status: 'paused' })).status, 200);
  assert.equal((await claim()).status, 409);
  await app.call(ann, 'POST', `/api/prover/campaigns/${cid}/status`, { status: 'active' });
});

test('the comparison puts Danus and the native prover side by side', async () => {
  const s = (await app.call(ann, 'GET', `/api/projects/${pid}/prover/stats`)).data;
  assert.equal(s.native.facts, 3); assert.equal(s.native.rejected_by_verifier, 1); assert.equal(s.native.established, 1);
  assert.ok(s.native.seconds >= 1900); assert.ok(s.native.facts_per_hour > 0);
  assert.equal(s.danus.facts, 0); assert.equal(s.danus.facts_per_hour, null);
});

// After Pharos: the lead keeps a route board, never loses a route by omission, and records its audits as write-once checkpoints.
test('the lead keeps a route board and records its audits as checkpoints', async () => {
  const q2 = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Does RCA_0 prove the finite union theorem for 2 colors?' })).data.id;
  const c2 = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: q2 })).data.id;
  const round = (await app.call(key, 'POST', `/api/prover/campaigns/${c2}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-5', client_name: 'mac' })).data.round;
  assert.equal(round.kind, 'lead');
  let c = (await app.call(ann, 'GET', `/api/prover/campaigns/${c2}`)).data;
  assert.equal(c.audit_due, false, 'no audit before the lead has started'); assert.equal(c.checkpoint, null);
  const routes = [
    { name: 'Ultrafilters', mechanism: 'Idempotent ultrafilters, formalized.', origin: 'literature', status: 'primary', progress: 'untested', evidence: '', frontier: 'An idempotent ultrafilter exists in ACA_0^+.', obstruction: 'Existence of ultrafilters.', revisit: '', lanes: [0, 7] },
    { name: 'Direct coding', mechanism: 'Code the jump.', origin: 'bogus', status: 'nonsense', progress: 'nope', frontier: '', lanes: [1] },
  ];
  const ans = await app.call(key, 'POST', `/api/prover/rounds/${round.id}/lead`, { summary: 'Open.', elaboration: '', guidance: 'Probe both.', lanes: [{ title: 'A', task: 'Probe the ultrafilter route.' }, { title: 'B', task: 'Probe the coding.' }],
    routes, checkpoint: { write: true, trigger: 'Opening', verdict: 'Not proved: no route probed yet.', established: 'Nothing yet.', expected: 'Ultrafilters: existence.', dangerous: 'None yet.', changes: 'First checkpoint.' } });
  assert.equal(ans.status, 200, JSON.stringify(ans.data)); assert.ok(ans.data.checkpoint_id);
  c = (await app.call(ann, 'GET', `/api/prover/campaigns/${c2}`)).data;
  const [u, d] = c.guidance.routes;
  assert.deepEqual(u.lanes, [0], 'only lanes that exist'); assert.equal(u.origin, 'literature');
  assert.deepEqual([d.origin, d.status, d.progress], ['lead', 'untried', 'untested'], 'unknown values fall back to safe defaults');
  assert.equal(c.checkpoint.verdict, 'Not proved: no route probed yet.'); assert.equal(c.checkpoint.routes.length, 2, 'a checkpoint copies the board');
  assert.equal(c.audit_due, false); assert.equal(c.checkpoints, 1);
  const s = (await app.call(ann, 'GET', `/api/questions/${q2}`)).data.strategies[0];
  assert.ok(s, 'the strategy of the question shows the board');
});

// Asked on 9 December 2026: question 12's lead never saw the strategy written on its parent question 3, nor those of sub-questions, which
// may have tried the same routes. The campaign now gives the lead the strategies of its ancestors and sub-questions, apart from its own
// question's, and none of an unrelated question.
test('the lead reads the strategies of the parent, ancestor and sub-questions, not of unrelated questions', async () => {
  const Q = async (title, parent_id) => (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title, parent_id })).data.id;
  const S = async (q, title) => (await app.call(ann, 'POST', `/api/questions/${q}/strategies`, { title, body_html: `<p>${title} body.</p>`, status: 'idea' })).data.id;
  const root = await Q('Root question'); const parent = await Q('Parent question', root); const q = await Q('The question', parent);
  const sub = await Q('A sub-question', q); const subsub = await Q('A sub-sub-question', sub); const sibling = await Q('A sibling', parent); const apart = await Q('Unrelated');
  const ids = { root: await S(root, 'Root route'), parent: await S(parent, 'Parent route'), own: await S(q, 'Own route'), sub: await S(sub, 'Sub route'),
    subsub: await S(subsub, 'Deep route'), sibling: await S(sibling, 'Sibling route'), apart: await S(apart, 'Apart route') };
  const c = (await app.call(key, 'GET', `/api/prover/campaigns/${(await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: q })).data.id}`)).data;
  assert.deepEqual(c.team_strategies.map((x) => x.id), [ids.own], 'its own question\'s strategies stay the ones it may follow');
  const rel = Object.fromEntries(c.related_strategies.map((x) => [x.id, [x.relation, x.question_id, x.body]]));
  assert.deepEqual(rel, { [ids.root]: ['ancestor question', root, 'Root route body.'], [ids.parent]: ['parent question', parent, 'Parent route body.'],
    [ids.sub]: ['sub-question', sub, 'Sub route body.'], [ids.subsub]: ['sub-question', subsub, 'Deep route body.'] }, 'not the sibling, not the unrelated question');
});

// Asked on 4 December 2026: a member's strategy showed nothing when a prover pursued it, and the prover's strategy did not say whose
// approach it was developing. The lead now sees the team's strategies, a route names the one it develops, and both strategies show it.
test('a route that develops a team strategy shows on both strategies, which the prover never changes', async () => {
  const q3 = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Is IHT provable in ACA_0^+?' })).data.id;
  const mine = (await app.call(ann, 'POST', `/api/questions/${q3}/strategies`, { title: 'Milliken–Taylor route', body_html: '<p>Go through Milliken–Taylor.</p>', status: 'active' })).data.id;
  const other = (await app.call(ann, 'POST', `/api/questions/${q3}/strategies`, { title: 'Coding route', body_html: '<p>Code it.</p>', status: 'idea' })).data.id;
  const elsewhere = (await app.call(ann, 'POST', `/api/questions/${qid}/strategies`, { title: 'Elsewhere', status: 'idea' })).data.id;
  const c3 = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: q3 })).data.id;
  let c = (await app.call(key, 'GET', `/api/prover/campaigns/${c3}`)).data;
  assert.deepEqual(c.team_strategies.map((x) => [x.id, x.title, x.body]), [[mine, 'Milliken–Taylor route', 'Go through Milliken–Taylor.'], [other, 'Coding route', 'Code it.']], 'the lead sees the team\'s strategies with their ids');
  const round = (await app.call(key, 'POST', `/api/prover/campaigns/${c3}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-5', client_name: 'mac' })).data.round;
  const route = (name, status, strategy) => ({ name, mechanism: 'M.', origin: 'team', status, progress: 'modest', evidence: '', frontier: 'F.', obstruction: '', revisit: '', lanes: [0], strategy });
  const ans = await app.call(key, 'POST', `/api/prover/rounds/${round.id}/lead`, { summary: 'Open.', guidance: 'Go.', lanes: [{ title: 'A', task: 'T.' }],
    routes: [route('MT, parked variant', 'parked', mine), route('MT', 'primary', mine), route('Elsewhere', 'secondary', elsewhere), route('Unknown', 'secondary', 999999)] });
  assert.equal(ans.status, 200, JSON.stringify(ans.data));
  c = (await app.call(key, 'GET', `/api/prover/campaigns/${c3}`)).data;
  assert.deepEqual(c.guidance.routes.map((x) => x.strategy), [mine, mine, null, null], 'only a strategy of this question is kept on a route');
  assert.deepEqual(c.team_strategies.map((x) => x.id), [mine, other], 'the prover\'s own strategy is not one of the team\'s');
  let q = (await app.call(ann, 'GET', `/api/questions/${q3}`)).data;
  const by = (id) => q.strategies.find((s) => s.id === id);
  const prover = by(ans.data.strategy_id);
  assert.deepEqual(prover.follows.map((f) => [f.id, f.route, f.title]), [[mine, 'primary', 'Milliken–Taylor route']], 'the more active route counts');
  assert.match(prover.body_text, /from the team's strategy “Milliken–Taylor route”/);
  assert.deepEqual(by(mine).followed_by.map((f) => [f.id, f.route, f.title]), [[ans.data.strategy_id, 'primary', 'Proof search with the native prover']]);
  assert.deepEqual(by(other).followed_by, []);
  assert.equal(by(mine).current_revision, 1, 'the team\'s strategy is not changed');

  // The next answer leaves the route out (a lead session answers several times in its round): its open form goes, since this client
  // sends no ids, its parked one stays on the board, and only the prover's strategy changes.
  const again = await app.call(key, 'POST', `/api/prover/rounds/${round.id}/lead`, { summary: 'Open.', guidance: 'Go.', lanes: [{ title: 'A', task: 'T.' }], routes: [route('Own', 'primary', null)] });
  assert.equal(again.status, 200, JSON.stringify(again.data));
  q = (await app.call(ann, 'GET', `/api/questions/${q3}`)).data;
  assert.deepEqual(by(mine).followed_by.map((f) => f.route), ['parked']); assert.equal(by(mine).current_revision, 1);
  assert.deepEqual(by(ans.data.strategy_id).follows.map((f) => f.route), ['parked']);
  assert.deepEqual(by(ans.data.strategy_id).revisions.at(-1).follows.map((f) => f.id), [mine], 'the history keeps what an earlier version followed');
});

test('only an AI client says what a strategy follows; a person\'s edit keeps it', async () => {
  const q4 = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Q4' })).data.id;
  const team = (await app.call(ann, 'POST', `/api/questions/${q4}/strategies`, { title: 'Team', status: 'active' })).data.id;
  const human = (await app.call(ann, 'POST', `/api/questions/${q4}/strategies`, { title: 'Human', status: 'idea', follows: [team] })).data.id;
  const ai = (await app.call(key, 'POST', `/api/questions/${q4}/strategies`, { title: 'Proof search with Danus', body_text: 'State.', status: 'active', ai_model: 'gpt-6.2-sol', follows: [{ id: team }, { id: 123456 }] })).data.id;
  let q = (await app.call(ann, 'GET', `/api/questions/${q4}`)).data;
  const by = (id) => q.strategies.find((s) => s.id === id);
  assert.deepEqual(by(human).follows, [], 'a person does not set it through the API');
  assert.deepEqual(by(ai).follows.map((f) => [f.id, f.route]), [[team, null]]);
  await app.call(ann, 'PATCH', `/api/strategies/${ai}`, { status: 'blocked' });
  q = (await app.call(ann, 'GET', `/api/questions/${q4}`)).data;
  assert.deepEqual(by(ai).follows.map((f) => f.id), [team], 'a person\'s edit keeps what it follows');
  const same = await app.call(key, 'PATCH', `/api/strategies/${ai}`, { body_text: 'State.', follows: [{ id: team }], ai_model: 'gpt-6.2-sol' });
  assert.equal(same.status, 200);
  q = (await app.call(ann, 'GET', `/api/questions/${q4}`)).data;
  assert.equal(by(ai).current_revision, 2, 'nothing changed, no new version');
  await app.call(key, 'PATCH', `/api/strategies/${ai}`, { body_text: 'State.', follows: [], ai_model: 'gpt-6.2-sol' });
  q = (await app.call(ann, 'GET', `/api/questions/${q4}`)).data;
  assert.equal(by(ai).current_revision, 3); assert.deepEqual(by(team).followed_by, [], 'it no longer follows it');
});

// Regression (23 December 2026, rounds 384 and 385): Claude Code moved two sessions from Opus 5.6 to Opus 5.5 on the way, and what they
// wrote stayed under the model planned, so that a check by the other one would have counted as independent.
test('a round moved to another model records both, and neither is an independent check of its facts', async () => {
  const both = 'claude-opus-5-6 or claude-opus-5-5';
  const w = (await claim(key, { ai_model: 'claude-opus-5-6' })).data.round; assert.equal(w.kind, 'worker');
  const post = (body) => app.call(key, 'POST', `/api/prover/rounds/${w.id}/facts`, { title: 'Moved', kind: 'lemma', statement: 'S moved.', proof: 'By the checked lemma.', depends_on: [id.checked], verifier: { model: 'claude-opus-5-5', report: 'Fine.' }, ...body });
  const a = (await post()).data.id; const b = (await post({ statement: 'S moved too.', verifier: { model: 'gpt-5.6-sol', report: 'Fine.' } })).data.id;
  // One it only verified, by the same model in an earlier batch, is not its work.
  const old = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-6', facts: [{ ref: 'theirs', title: 'theirs', kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: 'S theirs.', proof_text: 'P theirs.' }] })).data.created[0].id;
  await app.call(key, 'POST', `/api/prover/rounds/${w.id}/notes`, { kind: 'dead_end', claim: 'Moved note' });
  const get = async (x) => (await app.call(ann, 'GET', `/api/facts/${x}`)).data;
  assert.equal((await get(a)).status, 'ai_checked', 'before the end, Opus 5.5 seems independent');
  const end = (body) => app.call(key, 'POST', `/api/prover/rounds/${w.id}/finish`, { seconds: 60, summary: 'Done.', ...body });
  assert.equal((await app.call(bobKey, 'POST', `/api/prover/rounds/${w.id}/finish`, { ai_model: 'gpt-5.6-sol' })).status, 403, 'only its client says so');
  assert.equal((await end({ ai_model: both })).status, 200);
  const fa = await get(a); assert.equal(fa.ai_model, both); assert.equal(fa.status, 'unchecked'); assert.equal(fa.reviews[0].independent, false);
  const fb = await get(b); assert.equal(fb.ai_model, both); assert.equal(fb.status, 'ai_checked', 'another model still checks it');
  assert.equal((await get(old)).ai_model, 'claude-opus-5-6');
  assert.equal((await app.call(key, 'GET', `/api/prover/campaigns/${cid}/notes`)).data.notes.find((n) => n.claim === 'Moved note').ai_model, both);
  assert.equal((await app.call(ann, 'GET', `/api/prover/campaigns/${cid}`)).data.recent_rounds.find((x) => x.id === w.id).ai_model, both);
  assert.equal((await end({ ai_model: 'gpt-5.6-sol' })).status, 409, 'a finished round is not relabelled');
});

test('a model name that cannot be one is ignored, and the round still ends', async () => {
  for (const bad of ['', 'x'.repeat(121), '<b>opus</b>', 'claude-opus-5-6 or ', ['claude-opus-5-5'], 7, null, undefined]) {
    const w = (await claim(key, { ai_model: 'claude-opus-5-6' })).data.round;
    assert.equal((await app.call(key, 'POST', `/api/prover/rounds/${w.id}/finish`, { seconds: 1, ai_model: bad })).status, 200, String(bad));
    assert.equal((await app.call(ann, 'GET', `/api/prover/campaigns/${cid}`)).data.recent_rounds.find((x) => x.id === w.id).ai_model, 'claude-opus-5-6', String(bad));
  }
});

// Regression (23 December 2026): the search proved again facts 12197 and 12210, which were disputed, and nothing linked the new facts
// to them: their pages still showed a refused result with no way to its repair.
test('a fact that repairs a refused one is linked to it both ways, and the refused one stays', async () => {
  const F = (ref, deps = []) => ({ ref, title: ref, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `S ${ref}.`, proof_text: `P ${ref}.`, depends_on: deps });
  const made = Object.fromEntries((await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-5.6-sol', facts: [F('refused'), F('above', ['refused']), F('fine')] })).data.created.map((x) => [x.ref, x.id]));
  assert.ok((await app.call(ann, 'POST', `/api/facts/${made.refused}/reviews`, { verdict: 'incorrect', body_html: '<p>False step.</p>' })).status < 300);
  const w = (await claim()).data.round;
  const post = (body) => app.call(key, 'POST', `/api/prover/rounds/${w.id}/facts`, { title: 'Repair', kind: 'lemma', statement: 'S refused, with a proof.', proof: 'By the checked lemma.', depends_on: [id.checked], verifier: { model: 'claude-opus-5-5', report: 'Fine.' }, ...body });
  const r = await post({ repairs: [made.refused, made.above, made.fine, 999999] });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.deepEqual(r.data.repairs, [made.refused, made.above]);
  assert.deepEqual(r.data.repairs_refused.map((x) => x.id), [made.fine, 999999], 'a wrong link never costs the fact');
  const get = async (x) => (await app.call(ann, 'GET', `/api/facts/${x}`)).data;
  const refused = await get(made.refused);
  assert.equal(refused.status, 'disputed'); assert.equal(refused.retracted_at, null); assert.deepEqual(refused.superseded_by, []);
  assert.deepEqual(refused.repaired_by.map((x) => [x.id, x.status]), [[r.data.id, 'unchecked']]);
  assert.deepEqual((await get(r.data.id)).repair_of.map((x) => x.id), [made.refused, made.above]);
  assert.deepEqual((await get(made.fine)).repaired_by, []);
  const ctx = Object.fromEntries((await app.call(key, 'GET', `/api/projects/${pid}/proving-context`)).data.facts.map((x) => [x.id, x]));
  assert.deepEqual(ctx[made.refused].repaired_by, [r.data.id], 'the next search finds the repair'); assert.equal(ctx[made.fine].repaired_by, undefined);
  assert.equal((await post({ statement: 'S many.', repairs: Array.from({ length: 5000 }, (_, i) => i + 500000) })).data.repairs_refused.length, 20, 'the answer stays short');
  assert.equal((await post({ statement: 'S odd.', repairs: 'x' })).status, 201);
  // A repair that is retracted is no longer one.
  assert.ok((await app.call(ann, 'POST', `/api/facts/${r.data.id}/retract`, { reason: 'Wrong.' })).status < 300);
  assert.deepEqual((await get(made.refused)).repaired_by, []);
  await app.call(key, 'POST', `/api/prover/rounds/${w.id}/finish`, { seconds: 1 });
});

test('a citation that its own model finds to differ from the source is no brick, until another model says otherwise', async () => {
  // Checks by the model that wrote the citation were left out whole: its "confirmed" rightly, but its "differs" too, and a search where
  // Claude both cites and checks was told "usable: true" beside "the source says something else" (24 December 2026).
  const w = (await claim()).data.round;
  const cite = async (title, verdict, model) => (await app.call(key, 'POST', `/api/prover/rounds/${w.id}/cited`, { title, statement: `${title}.`, reference: { title: 'A work', year: 1974, cited_for: title }, check: { verdict, model, explanation: 'x' } })).data.id;
  const own = w.ai_model ?? (await app.call(ann, 'GET', `/api/facts/${await cite('Probe', 'secondhand', 'claude-sonnet-5-5')}`)).data.ai_model;
  const ids = [await cite('Theorem A', 'differs', own), await cite('Theorem B', 'confirmed', own), await cite('Theorem C', 'secondhand', own)];
  const facts = (await app.call(key, 'GET', `/api/projects/${pid}/proving-context`)).data.facts;
  assert.deepEqual(ids.map((id) => facts.find((x) => x.id === id).usable), [false, true, true]);
  assert.equal((await app.call(ann, 'GET', `/api/facts/${ids[1]}`)).data.status, 'unchecked', 'and its own confirmation still confirms nothing');
  const rule = (checks) => JSON.parse(execFileSync('php', ['-r', `require 'src/bootstrap.php'; echo json_encode(App\\FactBasis::sourceDiffers(json_decode($argv[1], true), 'claude-opus-5-6'));`, JSON.stringify(checks)], { cwd: app.dir, encoding: 'utf8' }));
  const by = (verdict, ai_model) => ({ verdict, ai_model });
  assert.equal(rule([by('differs', 'claude-opus-5-6'), by('confirmed', 'gpt-6-astra')]), false, 'another model settles it');
  assert.equal(rule([by('confirmed', 'claude-opus-5-6'), by('differs', 'gpt-6-astra')]), true);
  assert.equal(rule([]), false);
  await app.call(key, 'POST', `/api/prover/rounds/${w.id}/finish`, { seconds: 60 });
});
