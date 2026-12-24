// Regression (live, Hindman project, fact 2011, 8 December 2026): a fact found by the prover used "the colouring constructed in the
// proof of" two of its dependencies, and quoted a published theorem that the platform follows as an outside reference. Its referee got
// the dependencies' statements only, and instructions to count any result of another work outside the dependencies as a gap: it reported
// both as gaps, which the platform then tried to repair. The referee now gets the proof of a dependency whose construction the fact uses,
// and checks the use of an outside reference, which becomes a cited result that people check, instead of counting it as a gap: both
// the referee a member asks for and the automatic review of new proofs, which is the one that reviewed fact 2011.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { startApp, legacyDanus } from './harness.mjs';

let app; let ann; let key; let pid; let id;
before(async () => {
  app = await startApp({ config: { sweeps: { quiet_minutes: 0, check_minutes: 0, review_hours: 0, consolidate_hours: 0 } } }); ann = await app.signIn('0000-0002-1825-0097');
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Constructions', question_html: '<p>Q</p>' })).data.id;
  // As the prover sends them: Danus ids, and references written @{fact:<Danus id>}.
  const N = 'aaaaaaaaaaaaaaa1', B = 'aaaaaaaaaaaaaaa2', P = 'aaaaaaaaaaaaaaa3', U = 'aaaaaaaaaaaaaaa4';
  const r = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { ai_model: 'claude-fable-5-2', facts: legacyDanus([
    { fact_id: N, statement: '(named) Some colouring $f$ forces the double jump.', proof: 'Let $f(U)=\\sum q(u)\\bmod 2$, with $q$ the function built here.' },
    { fact_id: B, statement: '(built) A colouring with property P exists.', proof: 'Take $\\chi=2f+F$ where $F$ counts gaps.' },
    { fact_id: P, statement: '(plain) Every set is finite or infinite.', proof: 'Excluded middle.' },
    { fact_id: U, statement: `(uses) The colouring $f$ of fact @{fact:${N}} has a solution of low degree.`, proof: `By the construction in the proof of fact @{fact:${B}}, and by fact @{fact:${P}}; by a theorem of Cholak, Jockusch and Slaman.`,
      predecessors: [N, B, P], external_refs: [{ key: 'CJS01', authors: ['Cholak', 'Jockusch', 'Slaman'], title: 'On the strength of Ramsey\'s theorem for pairs', year: 2001, cited_for: 'Theorem 12.1' }] },
  ]) });
  id = Object.fromEntries(r.data.created.map((x, i) => [['named', 'built', 'plain', 'uses'][i], x.id]));
});
after(() => app?.stop());

test('the automatic review of new proofs gets them too, and counts an outside reference as cited, not as a gap', async () => {
  const t = (await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'gpt-6.1-sol', project_id: pid, kinds: ['proof_review'], features: ['procedures', 'review'], capabilities: ['web_search', 'document'] })).data.task;
  assert.ok(t, 'a sweep'); assert.equal(t.recipe.variant, 'proof_review');
  const f = t.context.facts.find((x) => x.fact_id === id.uses);
  assert.ok(f, 'the fact is in the sweep');
  const dep = (word) => f.dependencies.find((d) => d.statement.includes(`(${word})`));
  assert.match(dep('named').proof || '', /q\(u\)/);
  assert.match(dep('built').proof || '', /2f\+F/);
  assert.equal(dep('plain').proof, undefined);
  assert.equal(f.outside_refs.length, 1);
  assert.match(t.recipe.instructions, /it is not a\s+gap/);
  assert.match(t.recipe.instructions, /neither a dependency nor in "outside_refs"/);
  assert.doesNotMatch(t.recipe.instructions, /not among its dependencies/);
  await app.call(key, 'POST', `/api/ai/tasks/${t.id}/release`, { lease: t.lease });
});

test('the referee gets the proofs of the dependencies whose constructions the fact uses, and only those', async () => {
  await app.call(ann, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'review', source_type: 'fact', source_id: id.uses });
  const t = (await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c', ai_model: 'gpt-6.1-sol', project_id: pid, kinds: ['review'], models: { review: ['gpt-6.1-sol'] }, features: ['procedures', 'review'], capabilities: [] })).data.task;
  assert.ok(t, 'a review task');
  const deps = Object.fromEntries(t.context.dependencies.map((d) => [Object.keys(id).find((k) => id[k] === d.id), d]));
  assert.match(deps.named.proof || '', /q\(u\)/, 'named in the statement: its proof is shown');
  assert.match(deps.built.proof || '', /2f\+F/, '"proof of" it in the proof: shown');
  assert.equal(deps.plain.proof, undefined, 'a dependency used for its statement only: no proof');
  assert.equal(t.context.fact.outside_refs.length, 1, 'the outside reference is listed for the referee');
  await app.call(key, 'POST', `/api/ai/tasks/${t.id}/release`, { lease: t.lease });
});

test('the referee checks the use of an outside reference instead of counting it as a gap', () => {
  const prompt = JSON.parse(execFileSync('python3', ['-c', 'import importlib.util,json,sys; s=importlib.util.spec_from_file_location("oq",sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); print(json.dumps(m.INSTRUCTIONS["review"]))', 'client/oq.py'], { encoding: 'utf8' }));
  assert.match(prompt, /"outside_refs"/);
  assert.match(prompt, /it is not a gap/);
  assert.match(prompt, /in neither list, report a gap/);
  assert.match(prompt, /comes with its "proof"/);
  assert.ok(/VERSION = "1\.(26\.(1[6-9]|[2-9]\d)|(2[7-9]|[3-9]\d)\.\d+)"/.test(fs.readFileSync('client/oq.py', 'utf8')), 'a new client carries the new instructions');
});
