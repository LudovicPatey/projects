// A member steers a running proof search from its conversation (15 December 2026: a lead missed fact 2768 and nobody could tell it):
// an instruction reaches the lead at once, the lead answers it in that conversation, and the workers see it until then. Members also
// see which facts the search took into account: given at the start, shown by a search, read in full, cited.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

let app, owner, key, pid, otherPid, task, campaign, chat, facts, foreign;

before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Steered search' })).data.id;
  otherPid = (await app.call(owner, 'POST', '/api/projects', { title: 'Another project' })).data.id;
  key = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'Research client' })).data.token };
  const make = async (p, n) => (await app.call(key, 'POST', `/api/projects/${p}/facts/batch`, { format: 'native', ai_model: 'claude-sonnet-5-5',
    facts: Array.from({ length: n }, (_, i) => ({ ref: `f${i}`, title: `Fact ${i}`, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `S ${i}.`, proof_text: `P ${i}.` })) })).data.created.map((x) => x.id);
  facts = await make(pid, 4); foreign = (await make(otherPid, 1))[0];
  const request = await app.call(key, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'derive' });
  task = (await app.call(key, 'POST', '/api/ai/tasks/claim', { kinds: ['derive'], project_id: pid, task_id: request.data.id, ai_model: 'gpt-6.3-astra' })).data.task;
  campaign = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { goal: 'Find a separation.' })).data;
  await app.call(key, 'POST', `/api/ai/tasks/${task.id}/heartbeat`, { lease: task.lease, progress: { campaign_id: campaign.id, state: 'running' } });
  chat = `/api/prover/runs/${task.id}/chat`;
});
after(() => app?.stop());

const claim = async () => (await app.call(key, 'POST', `/api/prover/campaigns/${campaign.id}/rounds`, { engine: 'codex', ai_model: 'gpt-6.3-astra' })).data;

test('an instruction reaches the lead at once, and the lead answers it in the conversation', async () => {
  const first = (await claim()).round;
  assert.equal(first.kind, 'lead');
  assert.equal((await app.call(key, 'POST', `/api/prover/rounds/${first.id}/lead`, { summary: 'S', guidance: 'G', lanes: [{ title: 'A', task: 'T' }] })).status, 200);
  await app.call(key, 'POST', `/api/prover/rounds/${first.id}/finish`, { seconds: 1 });
  assert.equal((await claim()).round.kind, 'worker', 'a periodic lead is not due again for 30 minutes');

  const sent = await app.call(key, 'POST', chat, { kind: 'instruction', text: `Read fact ${facts[2]} before planning.` });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  const mine = sent.data.messages.at(-1);
  assert.equal(mine.speaker, 'You');
  assert.equal(mine.instruction.status, 'waiting');
  assert.equal(sent.data.pending_id, null, 'no reply from the chat: the lead answers');

  const notes = (await app.call(key, 'GET', `/api/prover/campaigns/${campaign.id}/notes?since=0`)).data;
  assert.equal(notes.instructions_waiting, 1, 'a waiting lead wakes up for it');
  const next = await claim();
  assert.equal(next.round.kind, 'lead', 'the instruction makes a lead due at once');
  const told = next.campaign.instructions.filter((i) => i.status === 'waiting');
  assert.equal(told.length, 1);
  assert.match(told[0].text, new RegExp(`fact ${facts[2]}`));

  const empty = await app.call(key, 'POST', `/api/prover/rounds/${next.round.id}/lead`, { summary: 'S', guidance: 'G', lanes: [{ title: 'A', task: 'T' }], instructions: [{ id: told[0].id, response: ' ' }] });
  assert.equal(empty.status, 422, 'an instruction is answered with what was done');
  const answered = await app.call(key, 'POST', `/api/prover/rounds/${next.round.id}/lead`, { summary: 'S2', guidance: 'G2', lanes: [{ title: 'A', task: 'Use the fact.' }],
    instructions: [{ id: told[0].id, response: `Lane A now starts from fact ${facts[2]}.` }, { id: 999999, response: 'Not ours.' }] });
  assert.equal(answered.status, 200, JSON.stringify(answered.data));
  assert.deepEqual(answered.data.instructions_applied, [told[0].id]);

  const after = (await app.call(key, 'GET', chat)).data;
  assert.equal(after.messages.find((m) => m.id === mine.id).instruction.status, 'applied');
  const reply = after.messages.at(-1);
  assert.equal(reply.speaker, 'Main agent');
  assert.equal(reply.model, 'gpt-6.3-astra');
  assert.match(reply.text, /applied your instruction\. Lane A now starts from fact/);
  const state = (await app.call(key, 'GET', `/api/prover/campaigns/${campaign.id}`)).data;
  assert.equal(state.instructions.find((i) => i.id === told[0].id).status, 'applied');
  assert.equal((await app.call(key, 'GET', `/api/prover/campaigns/${campaign.id}/notes?since=0`)).data.instructions_waiting, 0);
});

test('only the member running the search can instruct it, within the text limit', async () => {
  assert.equal((await app.call(owner, 'POST', chat, { kind: 'instruction', text: 'From the web' })).status, 403);
  assert.equal((await app.call(key, 'POST', chat, { kind: 'instruction', text: 'x'.repeat(4001) })).status, 422);
  assert.equal((await app.call(key, 'POST', chat, { kind: 'order', text: 'x' })).status, 422);
});

test('the facts a search took into account are recorded per round and listed with how', async () => {
  const r = (await claim()).round;
  const post = (body) => app.call(key, 'POST', `/api/prover/rounds/${r.id}/consulted`, body);
  const first = await post({ given: facts, shown: [facts[1], facts[3]], read: [facts[1], foreign] });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal((await post({ read: [facts[1]], cited: [facts[1]] })).status, 200);
  const list = (await app.call(key, 'GET', `/api/prover/campaigns/${campaign.id}/consulted`)).data;
  assert.equal(list.project_facts, 4);
  assert.ok(!list.facts.some((f) => f.id === foreign), 'a fact of another project is never recorded');
  const by = Object.fromEntries(list.facts.map((f) => [f.id, f]));
  assert.deepEqual(Object.keys(by).map(Number).sort((a, b) => a - b), [...facts].sort((a, b) => a - b));
  assert.deepEqual([by[facts[1]].given, by[facts[1]].shown, by[facts[1]].read, by[facts[1]].cited], [1, 1, 1, 1]);
  assert.deepEqual([by[facts[0]].given, by[facts[0]].read], [1, 0]);
  assert.equal(list.facts[0].id, facts[1], 'cited and read facts come first');
  assert.equal(by[facts[1]].title, 'Fact 1');
  assert.equal(list.rounds, 1);
  const other = await app.signIn('0000-0001-5109-3700');
  assert.equal((await app.call(other, 'GET', `/api/prover/campaigns/${campaign.id}/consulted`)).status, 404, 'members only');
});

// Asked on 15 December 2026: members see the facts a search produced beside those it took into account: where each stands now (a
// fact its verifier accepted may since be disputed), the round and model that found it, what it was built on and what uses it.
test('the facts a search produced are listed with their round, their basis and where they stand now', async () => {
  const r = (await claim()).round;
  assert.equal((await app.call(owner, 'POST', `/api/facts/${facts[0]}/reviews`, { verdict: 'correct' })).status < 300, true);
  const add = (title, deps) => app.call(key, 'POST', `/api/prover/rounds/${r.id}/facts`, { title, statement: `${title}.`, proof: 'By the lemma.', kind: 'lemma', depends_on: deps,
    verifier: { model: 'claude-opus-5-5', report: 'Correct.' } });
  const a = await add('First found', [facts[0]]);
  assert.equal(a.status, 201, JSON.stringify(a.data));
  const b = (await add('Second found', [])).data;
  assert.equal((await app.call(owner, 'POST', `/api/facts/${b.id}/reviews`, { verdict: 'incorrect', body_html: '<p>The second step fails.</p>' })).status < 300, true);
  const list = (await app.call(key, 'GET', `/api/prover/campaigns/${campaign.id}/consulted`)).data;
  assert.deepEqual(list.produced.map((f) => f.id), [b.id, a.data.id], 'newest first');
  const [second, first] = list.produced;
  assert.equal(first.title, 'First found');
  assert.deepEqual(first.depends_on, [facts[0]]);
  assert.equal(first.round_id, r.id);
  assert.equal(first.round_kind, r.kind);
  assert.equal(first.ai_model, 'gpt-6.3-astra');
  assert.equal(first.status, 'ai_checked');
  assert.equal(second.status, 'disputed', 'where it stands now, not when it was found');
  assert.equal((await app.call(key, 'GET', `/api/prover/campaigns/${campaign.id}/consulted?round=${r.id + 1000}`)).data.produced.length, 0, 'one round only');
});

// Regression (live, 19 December 2026): a search was stopped during its lead's round and started again with another model. The lead's
// claim alone counted as a plan for 30 minutes, so the new search began with a worker on the old plan instead of a lead.
test('a lead stopped before its answer does not count: the next round is a lead\'s; one that answered or failed counts', async () => {
  const c = (await app.call(key, 'POST', `/api/projects/${(await app.call(owner, 'POST', '/api/projects', { title: 'Stopped lead', question_html: '<p>Q</p>' })).data.id}/prover/campaigns`, { goal: 'G.' })).data;
  const next = async () => (await app.call(key, 'POST', `/api/prover/campaigns/${c.id}/rounds`, { engine: 'codex', ai_model: 'gpt-6.3-astra' })).data.round;
  const finish = (r, x) => app.call(key, 'POST', `/api/prover/rounds/${r.id}/finish`, x);
  const plan = (r) => app.call(key, 'POST', `/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', lanes: [{ title: 'A', task: 'T' }] });
  const first = await next(); assert.equal(first.kind, 'lead');
  await finish(first, { seconds: 40, summary: 'Stopped before its end, as asked; its facts and notes are kept.' });
  const second = await next(); assert.equal(second.kind, 'lead', 'no plan was given');
  assert.equal((await plan(second)).status, 200);
  await finish(second, { seconds: 5, summary: 'S' });
  const worker = await next(); assert.equal(worker.kind, 'worker', 'its plan counts');
  await finish(worker, { seconds: 5, summary: 'Stopped before its end.' });
  assert.equal((await next()).kind, 'worker', 'a stopped worker calls for no lead');
  const other = (await app.call(key, 'POST', `/api/projects/${(await app.call(owner, 'POST', '/api/projects', { title: 'Failed lead', question_html: '<p>Q</p>' })).data.id}/prover/campaigns`, { goal: 'G.' })).data;
  const bad = (await app.call(key, 'POST', `/api/prover/campaigns/${other.id}/rounds`, { engine: 'codex', ai_model: 'gpt-6.3-astra' })).data.round;
  await finish(bad, { error: 'It failed.' });
  assert.equal((await app.call(key, 'POST', `/api/prover/campaigns/${other.id}/rounds`, { engine: 'codex', ai_model: 'gpt-6.3-astra' })).data.round.kind, 'worker', 'a lead that fails does not keep the workers waiting');
});
