// On 30 December 2026 thirteen rounds of a member's searches wrote full proofs that could not be submitted (a wrong name for the
// verifier's model). They stayed in notes. Another AI could check them, but no command read the notes of a search, and none added a
// fact under the model that wrote it: anything only a proof round can do is a missing command.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const CLIENT = path.resolve('client/oq.py');
let app, owner, key, pid, qid, dir, campaign, round;
before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Notes' })).data.id;
  key = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'Mac' })).data.token };
  dir = path.join(app.dir, 'client-config'); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ url: app.base, key: key.token }));
  qid = (await app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title: 'Question', statement_html: '<p>Q</p>' })).data.id;
  campaign = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: qid, goal: '' })).data.id;
  round = (await app.call(key, 'POST', `/api/prover/campaigns/${campaign}/rounds`, { engine: 'codex', ai_model: 'gpt-6.3-astra' })).data.round;
});
after(() => app?.stop());

const cli = (args, config = dir) => {
  const r = spawnSync('python3', [CLIENT, ...args.map(String)], { env: { ...process.env, HOME: app.dir, OQ_CONFIG_DIR: config, OQ_URL: '', OQ_KEY: '' }, encoding: 'utf8', timeout: 60000 });
  return { code: r.status, text: r.stdout + r.stderr, out: r.stdout };
};
const file = (name, content) => { const p = path.join(app.dir, name); fs.writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content)); return p; };
const REPORT = 'Every step was checked, with the case of one colour.';
const proof = (id, x = {}) => ({ title: `Result ${id}`, kind: 'lemma', statement: 'Every finite colouring has a large monochromatic set.', proof: 'Take a colour used infinitely often, and thin its set by induction on its elements.', model: 'gpt-6.3-astra', id, ...x });
const add = (item, x = {}, config = dir) => cli(['fact', 'add', '--project', x.project ?? pid, '--file', file('item.json', item), '--checked-by', x.by ?? 'claude-opus-5-6', '--report', file('report.txt', x.report ?? REPORT), ...(x.question ? ['--question', x.question] : [])], config);
const facts = async () => (await app.call(owner, 'GET', `/api/projects/${pid}/facts`)).data.facts;

test('the notes of a search are read from the command line: the list, one note whole, and all of them past a page of 2,000', async () => {
  const long = 'A step of the proof. '.repeat(1500);
  const id = (await app.call(key, 'POST', `/api/prover/rounds/${round.id}/notes`, { kind: 'proof_attempt', claim: 'Full proof of the bound', evidence: long })).data.id;
  const list = cli(['prove', 'notes', '--campaign', campaign]);
  assert.equal(list.code, 0, list.text);
  assert.match(list.text, new RegExp(`#${id} .*gpt-6.3-astra`)); assert.match(list.text, /Full proof of the bound \(31,499 characters/);
  assert.ok(cli(['prove', 'notes', '--campaign', campaign, '--note', id]).out.includes(long.trim()), 'one note is printed whole');
  assert.deepEqual(JSON.parse(cli(['prove', 'notes', '--campaign', campaign, '--round', round.id, '--json']).out).map((x) => x.id), [id]);
  const none = cli(['prove', 'notes', '--campaign', campaign, '--note', 999999]);
  assert.equal(none.code, 1); assert.match(none.text, /Not in this search: 999999/);
  assert.match(cli(['prove', 'notes']).text, /Give the search/);
  const r = spawnSync('python3', ['-c', `import importlib.util, sys, json, re
s = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(s); s.loader.exec_module(oq)
class Api:
    def get(self, p):
        since = int(re.search(r"since=(\\d+)", p).group(1)); return {"notes": [{"id": i} for i in range(since + 1, min(since + 2000, 4100) + 1)]}
print(len(oq.campaign_notes(Api(), 1)))`, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: app.dir, OQ_CONFIG_DIR: dir } });
  assert.equal(r.stdout.trim(), '4100', r.stderr);
});

test('a checked proof becomes a fact of the model that wrote it, with the other model\'s check, linked to its question, once', async () => {
  const r = add(proof('note-6011'), { question: qid });
  assert.equal(r.code, 0, r.text);
  const id = Number(r.text.match(/Fact (\d+) added/)[1]);
  const f = (await app.call(owner, 'GET', `/api/facts/${id}`)).data;
  assert.equal(f.ai_model, 'gpt-6.3-astra'); assert.equal(f.status, 'ai_checked'); assert.equal(f.check_level, 'other_ai');
  assert.equal(f.reviews.length, 1); assert.equal(f.reviews[0].ai_model, 'claude-opus-5-6'); assert.match(f.reviews[0].body_text, /one colour/);
  assert.match(JSON.stringify((await app.call(owner, 'GET', `/api/questions/${qid}`)).data.links), new RegExp(`"target_id":${id}\\b`));
  const again = add(proof('note-6011'), { question: qid });
  assert.equal(again.code, 0, again.text); assert.match(again.text, new RegExp(`Fact ${id} was already there`));
  assert.equal((await facts()).length, 1); assert.equal((await app.call(owner, 'GET', `/api/facts/${id}`)).data.reviews.length, 1);
  const next = add(proof('note-6032', { depends_on: [id] }));
  assert.equal(next.code, 0, next.text);
  const g = (await app.call(owner, 'GET', `/api/facts/${next.text.match(/Fact (\d+)/)[1]}`)).data;
  assert.deepEqual(g.deps.map((d) => d.id ?? d), [id]);
});

test('nothing is added without a real check, on a fact that does not stand, or by someone outside the project', async () => {
  const before = (await facts()).length;
  const refused = (r, why) => { assert.notEqual(r.code, 0, r.text); assert.match(r.text, why); };
  refused(add(proof('n1'), { by: 'gpt-6.3-astra' }), /cannot be the one that checks it/);
  refused(add(proof('n2'), { report: '  ' }), /empty|write what was checked/);
  refused(add(proof('n3', { proof: 'Clear.' })), /too short/);
  refused(add(proof('n4', { author: 'me' })), /Unknown fields: author/);
  refused(add({ ...proof('n5'), id: undefined }), /needs "id"/);
  refused(add('{not json'), /not valid JSON/);
  refused(add([1]), /one JSON object/);
  refused(add(proof('n6', { depends_on: ['x'] })), /list of fact numbers/);
  refused(add(proof('n7', { depends_on: [999999] })), /404|not found/i);
  const id = Number(add(proof('note-1')).text.match(/Fact (\d+)/)[1]);
  assert.equal((await app.call(owner, 'POST', `/api/facts/${id}/retract`, { reason: 'Wrong.' })).status, 200);
  refused(add(proof('n8', { depends_on: [id] })), /retracted: this proof cannot rely on it/);
  const other = await app.signIn('0000-0001-5109-3700');
  const config = path.join(app.dir, 'other-config'); fs.mkdirSync(config);
  fs.writeFileSync(path.join(config, 'config.json'), JSON.stringify({ url: app.base, key: (await app.call(other, 'POST', '/api/me/keys', { name: 'k' })).data.token }));
  refused(add(proof('n9'), {}, config), /403|404|member|not found/i);
  refused(cli(['prove', 'notes', '--campaign', campaign], config), /403|404|member|not found/i);
  assert.equal((await facts()).length, before + 1, 'only the retracted one was added');
});
