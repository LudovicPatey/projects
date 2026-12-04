// The facts linked to a question. Proof searches link every fact they find, so a question gathered dozens of links shown as one
// cloud of chips, with nothing saying which a member chose and which an AI client found, nor their status (live Hindman, q10).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { factLinkCounts, factLinkRows, groupOf } from '../public/assets/js/question-facts.js';

const L = (id, o = {}) => ({ id, target_type: 'fact', target_id: id, code: `F${id}`, title: `Fact ${id}`, status: 'ai_checked', worth_reading: false, ai_model: null,
  linked_by: 'Ann', created_at: `2026-12-0${id % 9 + 1} 10:00:00`, ...o });

test('the list puts what matters first: worth reading, then members\' choices, then by status, newest first', () => {
  const links = [L(1, { ai_model: 'm' }), L(2, { ai_model: 'm', status: 'disputed' }), L(3), L(4, { ai_model: 'm', worth_reading: true }),
    L(5, { ai_model: 'm', status: 'unchecked' }), L(6, { ai_model: 'm' }), { id: 9, target_type: 'bib', target_id: 1, title: 'A paper' }];
  assert.deepEqual(factLinkRows(links).map((l) => l.id), [4, 3, 6, 1, 5, 2]);
  assert.deepEqual(factLinkRows(links, { origin: 'members' }).map((l) => l.id), [3]);
  assert.deepEqual(factLinkRows(links, { origin: 'found', group: 'disputed' }).map((l) => l.id), [2]);
  assert.deepEqual(factLinkRows(links, { group: 'worth' }).map((l) => l.id), [4]);
  assert.deepEqual(factLinkRows([L(7, { title: 'Erdős–Moser and COH' })], { query: 'erdos coh' }).map((l) => l.id), [7], 'words, accents aside');
  assert.deepEqual(factLinkRows(links, { query: 'F5' }).map((l) => l.id), [5], 'by key');
  const c = factLinkCounts(links);
  assert.deepEqual([c.all, c.members, c.found, c.worth], [6, 1, 5, 1]);
  assert.deepEqual(c.groups, { checked: 4, unchecked: 1, disputed: 1, retracted: 0 });
  assert.equal(groupOf('proof_disputed'), 'disputed');
  assert.equal(groupOf('something new'), 'unchecked');
});

const ANN = '0000-0002-1825-0097';
let app; let ann; let key; let pid; let qid; let ids;

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Links', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  const F = (ref) => ({ ref, title: `Lemma ${ref}`, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `S ${ref}.`, proof_text: 'P.' });
  ids = Object.fromEntries((await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'm', facts: [F('a'), F('b'), F('c')] })).data.created.map((x) => [x.ref, x.id]));
  qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Does it hold?' })).data.id;
  await app.call(key, 'POST', `/api/projects/${pid}/consolidation`, { ai_model: 'claude-opus-5-5', suggestions: [{ kind: 'progress', fact: String(ids.b), reason: 'Key step.', confidence: 'high' }] });
});
after(() => app?.stop());

test('a link says who made it: the AI client that found the fact, with its model, or a member', async () => {
  assert.equal((await app.call(key, 'POST', `/api/questions/${qid}/links`, { target_type: 'fact', target_id: ids.a, ai_model: 'gpt-6-astra' })).status, 201);
  assert.equal((await app.call(key, 'POST', `/api/questions/${qid}/links`, { target_type: 'fact', target_id: ids.c })).status, 201, 'an older client naming no model is not refused');
  const q = (await app.call(ann, 'POST', `/api/questions/${qid}/links`, { target_type: 'fact', target_id: ids.b })).data;
  const by = Object.fromEntries(q.links.map((l) => [l.target_id, l]));
  assert.equal(by[ids.a].ai_model, 'gpt-6-astra');
  assert.equal(by[ids.c].ai_model, 'unspecified');
  assert.equal(by[ids.b].ai_model, null, 'a member chose it');
  assert.ok(by[ids.b].linked_by && by[ids.b].linked_by === by[ids.a].linked_by, 'the member, whose key the client uses');
  // What the list shows, for every fact at once.
  assert.equal(by[ids.b].worth_reading, true);
  assert.equal(by[ids.a].worth_reading, false);
  assert.equal(by[ids.a].status, 'unchecked');
  assert.equal(by[ids.a].kind, 'lemma');
  assert.equal(by[ids.a].code, (await app.call(ann, 'GET', `/api/facts/${ids.a}`)).data.label);
  assert.ok(by[ids.a].created_at);
});

test('links made before links named their model are read once from their facts', () => {
  const php = (code) => execFileSync('php', ['-r', `require 'src/bootstrap.php'; ${code}`], { cwd: app.dir, encoding: 'utf8' });
  php(`App\\Db::run("UPDATE question_links SET ai_model = NULL");`);
  // A member who links an AI fact long after it was written made a choice: that link stays a member's.
  php(`App\\Db::run("UPDATE question_links SET created_at = '2030-01-01 00:00:00' WHERE target_id = ${ids.b}");`);
  assert.equal(php('echo App\\Db::backfillLinkModels();'), '2');
  const models = JSON.parse(php(`echo json_encode(App\\Db::all("SELECT target_id, ai_model FROM question_links ORDER BY target_id"));`));
  assert.deepEqual(Object.fromEntries(models.map((x) => [x.target_id, x.ai_model])), { [ids.a]: 'm', [ids.b]: null, [ids.c]: 'm' });
});
