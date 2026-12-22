// Bugs found by reading the whole server (22 December 2026), each with the test that fails without its fix.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const NOW = { sweeps: { quiet_minutes: 0, check_minutes: 0, rewrite_hours: 0, source_hours: 0, check_hours: 0, second_hours: 0, symbols_hours: 0, review_hours: 0, consolidate_hours: 0, repair_hours: 0, recheck_hours: 0 } };
let app; let ann; let key;
const project = async (title) => (await app.call(ann, 'POST', '/api/projects', { title, question_html: '<p>Q</p>' })).data.id;
const F = (ref, deps = []) => ({ ref, title: ref, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `${ref} holds.`, proof_text: `Proof of ${ref}.`, depends_on: deps });
const facts = async (pid, list) => Object.fromEntries((await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5', facts: list })).data.created.map((x) => [x.ref, x.id]));
const claim = async (pid, kind, model) => (await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: model, ai_model: model, project_id: pid, kinds: [kind], models: { [kind]: [model] }, features: ['procedures', 'review'], capabilities: ['document', 'web_search'] })).data.task;
const answer = async (t, model, ans) => {
  const r = await app.call(key, 'POST', `/api/ai/tasks/${t.id}/answer`, { lease: t.lease, ai_model: model, generation_seconds: 9, answer: { summary: '', ...ans } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
};
const fact = async (fid) => (await app.call(ann, 'GET', `/api/facts/${fid}`)).data;
// Runs PHP in the application: how two requests at the same moment, which both read the same state, are played one after the other.
const php = (code) => execFileSync('php', ['-r', `require 'src/bootstrap.php'; ${code}`], { cwd: app.dir, encoding: 'utf8' }).trim();
const called = '$_SESSION = ["uid" => (int)App\\Db::value("SELECT MIN(id) FROM users WHERE kind = \'human\'")]; function called($c, $m, ...$a) { try { (new ReflectionMethod($c, $m))->invoke(null, ...$a); return 200; } catch (App\\HttpError $e) { return $e->status; } }';

before(async () => {
  app = await startApp({ config: NOW }); ann = await app.signIn('0000-0002-1825-0097');
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

// "Copy the last 10 messages" always copied 30: the number was read from the address, where it never is.
test('a chat copied to Mail has the number of messages asked for', async () => {
  const pid = await project('Chat');
  for (let i = 0; i < 5; i++) await app.call(ann, 'POST', `/api/projects/${pid}/chat`, { room: 'project', text: `m${i}` });
  const r = await app.call(ann, 'POST', `/api/projects/${pid}/chat/to-conversation`, { room: 'project', subject: 'Two', count: 2 });
  assert.equal(r.data.copied, 2);
});

// An agent removed from the members kept a working key, which still gave it the whole project.
test('an agent removed from a project no longer reads it', async () => {
  const pid = await project('Agents');
  const made = (await app.call(ann, 'POST', `/api/projects/${pid}/agents`, { name: 'Bot', ai_model: 'claude-opus-5-5' })).data;
  const agent = { token: made.token }; const uid = (made.agents || [made.agent]).at(-1).id;
  assert.equal((await app.call(agent, 'GET', '/api/agent/context')).status, 200);
  assert.equal((await app.call(ann, 'DELETE', `/api/projects/${pid}/members/${uid}`)).status, 200);
  assert.equal((await app.call(agent, 'GET', '/api/agent/context')).status, 401, 'its key is revoked');
  php(`App\\Db::run('UPDATE api_tokens SET revoked_at = NULL WHERE agent_user_id = ?', [${uid}]);`); // removed before this fix, its key was left
  assert.equal((await app.call(agent, 'GET', '/api/agent/context')).status, 403);
});

// A refused choice of work (an entry of another project) first erased the choice made before.
test('a refused choice of the work a cited result comes from keeps the earlier one', async () => {
  const pid = await project('Works'); const other = await project('Other works');
  const bib = async (p) => (await app.call(ann, 'POST', `/api/projects/${p}/bib`, { fields: { title: 'T', author: 'A, B', year: '2000' } })).data.created?.[0]?.id
    ?? (await app.call(ann, 'GET', `/api/projects/${p}/bib`)).data.entries[0].id;
  const mine = await bib(pid); const foreign = await bib(other);
  const { cited } = await facts(pid, [F('cited')]);
  const kept = () => php(`echo App\\Db::value('SELECT bib_id FROM fact_cited_works WHERE fact_id = ?', [${cited}]) ?? 'none';`);
  assert.equal((await app.call(ann, 'POST', `/api/facts/${cited}/cited-work`, { bib_id: mine })).status, 200);
  assert.equal((await app.call(ann, 'POST', `/api/facts/${cited}/cited-work`, { bib_id: foreign })).status, 422);
  assert.equal(kept(), String(mine));
  await app.call(ann, 'POST', `/api/facts/${cited}/cited-work`, { bib_id: null });
  assert.equal(kept(), 'none', 'and it can still be withdrawn');
});

// An empty last field took the entry's closing brace, and the entry the fields of the next one; an entry of a key alone took the next.
test('BibTeX: an empty field or an entry without fields does not swallow the next entry', () => {
  const parse = (s) => JSON.parse(php(`echo json_encode(App\\BibTex::parse(${JSON.stringify(s).replaceAll('$', '\\$')}));`)).map((e) => [e.key, Object.keys(e.fields).join()]);
  assert.deepEqual(parse('@article{a, title = {A}, note = \n}\n@book{b, title = {B}, year = 2001}'), [['a', 'title,note'], ['b', 'title,year']]);
  assert.deepEqual(parse('@article{a, note = , title = {A}}'), [['a', 'note,title']]);
  assert.deepEqual(parse('@misc{alone}\n@book{b, title = {B}}'), [['alone', ''], ['b', 'title']]);
});

// Past 26 entries of the same author and year, the next key ended with "{"; changing only the case of a key added a letter to it on
// the live site, whose database finds the entry itself under the new key.
test('cite keys stay valid past the letter z, and an entry can change the case of its key', async () => {
  const pid = await project('Keys');
  const add = () => app.call(ann, 'POST', `/api/projects/${pid}/bib`, { bibtex: '@misc{smith2020, title = {T}, author = {Smith, A}, year = 2020}' });
  for (let i = 0; i < 29; i++) await add();
  const list = (await app.call(ann, 'GET', `/api/projects/${pid}/bib`)).data.entries;
  const keys = list.map((e) => e.cite_key);
  assert.equal(new Set(keys).size, 29); assert.ok(keys.every((k) => /^smith2020[a-z]*$/.test(k)), keys.join()); assert.ok(keys.includes('smith2020aa'));
  const first = list.find((e) => e.cite_key === 'smith2020');
  await app.call(ann, 'PATCH', `/api/bib/${first.id}`, { cite_key: 'Smith2020', fields: { title: 'T' } });
  assert.equal((await app.call(ann, 'GET', `/api/bib/${first.id}`)).data.cite_key, 'Smith2020');
});

// After a first repair, the objection is about the repaired proof. When the checker was then convinced, the original proof, still
// flawed, was recorded as correct, and the repaired one kept its "gap".
test('a checker convinced about a repaired proof says so of that proof, not of the original one', async () => {
  const pid = await project('Convinced');
  const { hard } = await facts(pid, [F('hard')]);
  await app.call(key, 'POST', `/api/facts/${hard}/reviews`, { verdict: 'gap', body_text: 'Step 2 is not proved.', ai_model: 'gpt-5.5' });
  let t = await claim(pid, 'proof_repair', 'claude-opus-5-5'); const id = t.context.repairs[0].repair_id;
  await answer(t, 'claude-opus-5-5', { repairs: [{ repair_id: id, outcome: 'repaired', proof: 'First the bound, then step 2.', explanation: 'Added the bound.', counterexample: null }] });
  t = await claim(pid, 'repair_check', 'gpt-5.5');
  await answer(t, 'gpt-5.5', { checks: [{ repair_id: id, verdict: 'gap', explanation: 'The bound fails for 0.' }] });
  t = await claim(pid, 'proof_repair', 'claude-opus-5-5');
  await answer(t, 'claude-opus-5-5', { repairs: [{ repair_id: id, outcome: 'review_wrong', proof: null, explanation: '0 is excluded in line 1.', counterexample: null }] });
  t = await claim(pid, 'repair_check', 'gpt-5.5');
  await answer(t, 'gpt-5.5', { checks: [{ repair_id: id, verdict: 'correct', explanation: 'Right: 0 is excluded.' }] });
  const f = await fact(hard);
  assert.equal(f.repairs[0].state, 'proof');
  assert.deepEqual(f.reviews.map((v) => v.verdict), ['gap'], 'the original proof keeps its review');
  const rows = JSON.parse(php(`echo json_encode(App\\Db::all('SELECT v.verdict FROM fact_proof_reviews v JOIN fact_proofs p ON p.id = v.proof_id WHERE p.fact_id = ?', [${hard}]));`));
  assert.deepEqual(rows.map((v) => v.verdict), ['correct'], 'the repaired proof is the one found correct');
});

const corrected = async (pid, fid, proposal) => {
  await app.call(ann, 'POST', `/api/facts/${fid}/correction`, { request_text: 'It is over RCA.' });
  let t = await claim(pid, 'statement_fix', 'gpt-5.5'); const cid = t.context.corrections[0].correction_id;
  await answer(t, 'gpt-5.5', { corrections: [{ correction_id: cid, outcome: 'corrected', proposals: [{ title: 'fixed', statement: 'It holds over RCA.', proof: 'By induction.', from_source: true, why: 'p. 3', ...proposal }], explanation: 'RCA.' }] });
  t = await claim(pid, 'fix_check', 'claude-sonnet-5-5');
  await answer(t, 'claude-sonnet-5-5', { checks: [{ correction_id: cid, proposal: 0, verdict: 'correct', explanation: 'Yes.' }] });
  return cid;
};

// Undone, a correction brought its fact back but left what had been moved to the new facts on those, now retracted: disputed for good.
test('undoing a correction gives the old fact back to the facts that had been moved to the new one', async () => {
  const pid = await project('Undo');
  const id = await facts(pid, [F('lemma'), F('uses', ['lemma'])]);
  const cid = await corrected(pid, id.lemma, {});
  const fresh = (await fact(id.lemma)).superseded_by[0].id;
  let t = await claim(pid, 'relink', 'gpt-5.5'); const rid = t.context.relinks[0].relink_id;
  await answer(t, 'gpt-5.5', { relinks: [{ relink_id: rid, outcome: 'use', new_fact_id: fresh, explanation: 'Enough.' }] });
  t = await claim(pid, 'relink_check', 'claude-sonnet-5-5');
  await answer(t, 'claude-sonnet-5-5', { checks: [{ relink_id: rid, verdict: 'correct', explanation: 'Agreed.' }] });
  assert.deepEqual((await fact(id.uses)).deps.map((d) => d.id), [fresh]);
  assert.equal((await app.call(ann, 'POST', `/api/corrections/${cid}/undo`, {})).status, 200);
  const uses = await fact(id.uses);
  assert.deepEqual(uses.deps.map((d) => d.id), [id.lemma]); assert.equal(uses.current_revision, 3, 'as a new revision: nothing is erased');
});

// The facts a corrected statement or proof cites were not among its dependencies: an error in one of them never reached it.
test('a corrected fact rests on the facts its new proof cites, but not on one that rests on the fact it replaces', async () => {
  const pid = await project('Cites');
  const id = await facts(pid, [F('base'), F('lemma'), F('tool'), F('above', ['lemma'])]);
  await corrected(pid, id.lemma, { proof: `By @{fact:${id.tool}} and @{fact:${id.above}}.` });
  const fresh = (await fact(id.lemma)).superseded_by[0].id;
  assert.deepEqual((await fact(fresh)).deps.map((d) => d.id), [id.tool]);
});

// Two members deciding at the same moment both read "to decide", and the new facts were made twice. The second is now told.
test('a correction, or a proposal of the consolidation, is applied and undone once', async () => {
  const pid = await project('Once');
  const { alone, a, b, gone } = await facts(pid, [F('alone'), F('a'), F('b'), F('gone')]);
  const cid = await corrected(pid, alone, {});
  assert.equal((await fact(alone)).corrections[0].state, 'decide');
  const count = () => +php(`echo App\\Db::value('SELECT COUNT(*) FROM facts WHERE project_id = ?', [${pid}]);`);
  const n = count();
  assert.equal(php(`${called} $r = App\\Db::one('SELECT * FROM proof_repairs WHERE id = ${cid}'); $p = json_decode($r['proposal_json'], true);
    echo called('App\\StatementFix', 'apply', $r, $p, [0], 'Ann', ${ann.id}), ' ', called('App\\StatementFix', 'apply', $r, $p, [0], 'Bob', ${ann.id});`), '200 409');
  assert.equal(count(), n + 1, 'one new fact');
  const S = (kind, x, y) => php(`echo App\\Db::insert('fact_suggestions', ['project_id' => ${pid}, 'kind' => '${kind}', 'fact_id' => ${x}, 'other_fact_id' => ${y}, 'data_json' => '{}', 'reason_text' => 'r', 'created_at' => App\\Db::now()]);`);
  const twice = (sid, m) => php(`${called} $s = App\\Db::one('SELECT * FROM fact_suggestions WHERE id = ${sid}'); echo called('App\\Controllers\\ConsolidationController', '${m}', $s, ${ann.id}), ' ', called('App\\Controllers\\ConsolidationController', '${m}', $s, ${ann.id});`);
  const dep = S('variant', a, b);
  assert.equal(twice(dep, 'apply'), '200 409'); assert.equal(twice(dep, 'revert'), '200 409');
  // Merged into a fact retracted since the proposal, a sound fact would have been lost with it.
  await app.call(ann, 'POST', `/api/facts/${gone}/retract`, { reason: 'False.' });
  assert.ok((await fact(gone)).retracted_at);
  assert.equal((await app.call(ann, 'POST', `/api/fact-suggestions/${S('same', gone, a)}/accept`, {})).status, 409);
  assert.equal((await fact(a)).label.length > 0, true);
});

// An instruction sent while a lead was at work, after it had read the campaign: the end of that lead wrote "a lead just ran", and the
// next one, the first to see the instruction, came up to 30 minutes later.
test('an instruction sent while the lead works makes another lead due at once', async () => {
  const pid = await project('Steer');
  const request = await app.call(key, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'derive' });
  const task = (await app.call(key, 'POST', '/api/ai/tasks/claim', { kinds: ['derive'], project_id: pid, task_id: request.data.id, ai_model: 'gpt-6.3-astra' })).data.task;
  const c = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { goal: 'G' })).data;
  await app.call(key, 'POST', `/api/ai/tasks/${task.id}/heartbeat`, { lease: task.lease, progress: { campaign_id: c.id, state: 'running' } });
  const round = async () => (await app.call(key, 'POST', `/api/prover/campaigns/${c.id}/rounds`, { engine: 'codex', ai_model: 'gpt-6.3-astra' })).data.round;
  const plan = async (r, more = {}) => { await app.call(key, 'POST', `/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', lanes: [{ title: 'A', task: 'T' }], ...more }); await app.call(key, 'POST', `/api/prover/rounds/${r.id}/finish`, { seconds: 1 }); };
  const lead = await round(); assert.equal(lead.kind, 'lead');
  assert.equal((await app.call(key, 'POST', `/api/prover/runs/${task.id}/chat`, { kind: 'instruction', text: 'Try forcing.' })).status, 200);
  await plan(lead);
  const next = await round(); assert.equal(next.kind, 'lead', 'the instruction is still unread');
  const id = (await app.call(key, 'GET', `/api/prover/campaigns/${c.id}`)).data.instructions[0].id;
  await plan(next, { instructions: [{ id, response: 'Done.' }] });
  assert.equal((await round()).kind, 'worker', 'answered: the workers go on');
});
