// Asked on 30 December 2026: tell a search started from the command line what to change. Instructions could be sent only from the
// conversation of a run started from the app, so nobody could steer the others: anything that only the interface can do is a missing
// route and a missing command.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const CLIENT = path.resolve('client/oq.py');
let app, owner, key, pid, dir;
before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Terminal search' })).data.id;
  key = { token: (await app.call(owner, 'POST', '/api/me/keys', { name: 'Mac' })).data.token };
  dir = path.join(app.dir, 'client-config'); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ url: app.base, key: key.token }));
});
after(() => app?.stop());

// A campaign started as `oq.py prove run` does: no task in the queue, so no conversation.
let n = 0;
const start = async () => {
  const q = (await app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title: `Question ${++n}`, statement_html: '<p>Q</p>' })).data.id;
  const c = await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: q, goal: '' });
  assert.ok(c.data.id, JSON.stringify(c.data));
  return c.data.id;
};
const claim = async (c) => (await app.call(key, 'POST', `/api/prover/campaigns/${c}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-6' })).data;
const lead = (r, x = {}) => app.call(key, 'POST', `/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', lanes: [{ title: 'A', task: 'T' }], ...x });
const finish = (r) => app.call(key, 'POST', `/api/prover/rounds/${r.id}/finish`, { seconds: 1 });
const tell = (who, c, text) => app.call(who, 'POST', `/api/prover/campaigns/${c}/instructions`, { text });
const cli = (args, input) => {
  const r = spawnSync('python3', [CLIENT, 'prove', ...args], { env: { ...process.env, HOME: app.dir, OQ_CONFIG_DIR: dir, OQ_URL: '', OQ_KEY: '' }, encoding: 'utf8', input, timeout: 60000 });
  return { code: r.status, text: r.stdout + r.stderr };
};

test('the command instructs a search started from the command line, and shows the lead\'s answer', async () => {
  const c = await start();
  const first = (await claim(c)).round; await lead(first); await finish(first);
  const worker = (await claim(c)).round;
  assert.equal(worker.kind, 'worker', 'no lead is due for 30 minutes');

  const sent = cli(['instruct', '--campaign', String(c), '--text', 'Read fact 14287 before planning.']);
  assert.equal(sent.code, 0, sent.text);
  assert.match(sent.text, /sent to the lead of campaign/);
  assert.match(sent.text, /due at once/);
  assert.match(cli(['instructions', '--campaign', String(c)]).text, /Read fact 14287 before planning\.[\s\S]*Waiting for the lead/);

  const next = await claim(c);
  assert.equal(next.round.kind, 'lead', 'the instruction makes a lead due at once');
  const told = next.campaign.instructions.filter((i) => i.status === 'waiting');
  assert.deepEqual(told.map((i) => i.text), ['Read fact 14287 before planning.']);
  assert.ok(told[0].by, 'it says which member sent it');
  const answered = await lead(next.round, { instructions: [{ id: told[0].id, response: 'Lane A now starts from it.' }] });
  assert.equal(answered.status, 200, JSON.stringify(answered.data));
  assert.deepEqual(answered.data.instructions_applied, [told[0].id]);
  assert.match(cli(['instructions', '--campaign', String(c)]).text, /The lead answered at .*Lane A now starts from it\./);
});

test('the instruction can come from a file or the standard input, and mistakes are explained', async () => {
  const c = String(await start());
  const file = path.join(app.dir, 'told.txt'); fs.writeFileSync(file, 'Leave route R2.\n');
  assert.equal(cli(['instruct', '--campaign', c, '--file', file]).code, 0);
  const piped = cli(['instruct', '--campaign', c, '--file', '-'], 'Try ∅‴ first.\n');
  assert.equal(piped.code, 0, piped.text);
  assert.match(piped.text, /No client is working on this campaign now/);
  const list = cli(['instructions', '--campaign', c]).text;
  assert.match(list, /Leave route R2\./); assert.match(list, /Try ∅‴ first\./);
  for (const [args, why] of [
    [['instruct', '--text', 'x'], /--campaign ID/], [['instructions'], /--campaign ID/],
    [['instruct', '--campaign', c], /--text/], [['instruct', '--campaign', c, '--text', 'x', '--file', file], /--text/],
    [['instruct', '--campaign', c, '--text', '   '], /empty/], [['instruct', '--campaign', c, '--text', 'x'.repeat(4001)], /4000 characters at most/],
    [['instruct', '--campaign', c, '--file', path.join(app.dir, 'none.txt')], /cannot be read/], [['instruct', '--campaign', '999999', '--text', 'x'], /not found/i],
  ]) { const r = cli(args); assert.notEqual(r.code, 0, args.join(' ')); assert.match(r.text, why); assert.doesNotMatch(r.text, /Traceback/); }
  assert.equal((await app.call(key, 'GET', `/api/prover/campaigns/${c}`)).data.instructions.length, 2, 'a refused one is not saved');
});

test('members only, from an AI client, within the limits; a closed campaign takes none', async () => {
  const c = await start();
  assert.equal((await tell(owner, c, 'From the web')).status, 403);
  const stranger = await app.signIn('0000-0001-5109-3700');
  const theirs = { token: (await app.call(stranger, 'POST', '/api/me/keys', { name: 'Other' })).data.token };
  assert.equal((await tell(theirs, c, 'Not mine')).status, 404);
  assert.equal((await tell(key, c, ' ')).status, 422);
  assert.equal((await tell(key, c, 'x'.repeat(4001))).status, 422);
  await app.call(owner, 'POST', `/api/prover/campaigns/${c}/status`, { status: 'paused' });
  assert.match(cli(['instruct', '--campaign', String(c), '--text', 'Wait for this.']).text, /This campaign is paused/);
  await app.call(owner, 'POST', `/api/prover/campaigns/${c}/status`, { status: 'done' });
  assert.equal((await tell(key, c, 'Too late')).status, 409);
});

test('sent twice, an instruction is kept once, and at most 20 wait at a time', async () => {
  const c = await start();
  const twice = await Promise.all([tell(key, c, 'Same'), tell(key, c, 'Same')]);
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 201]);
  assert.equal(twice[0].data.instruction_id, twice[1].data.instruction_id);
  for (let i = 1; i < 20; i++) assert.equal((await tell(key, c, `Number ${i}`)).status, 201);
  const more = await tell(key, c, 'One too many');
  assert.equal(more.status, 409); assert.match(more.data.error, /20 instructions already wait/);
  assert.equal((await tell(key, c, 'Same')).status, 200, 'one already waiting is still recognised');
  assert.equal((await app.call(key, 'GET', `/api/prover/campaigns/${c}`)).data.instructions.length, 20);
});

test('a platform without the route is told apart from a campaign that is not there', () => {
  const r = spawnSync('python3', ['-c', `import importlib.util, sys, types
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
class Api:
    key = "secret-key"
    def get(s, p): return {"id": 6}
    def post(s, p, body): raise oq.ApiError(404, "Unknown route.")
try: oq.cmd_instruct(Api(), types.SimpleNamespace(action="instruct", campaign=6, text="x", file=None))
except oq.Stop as e: print(e)`, CLIENT], { encoding: 'utf8', env: { ...process.env, HOME: app.dir, OQ_CONFIG_DIR: dir } });
  assert.match(r.stdout, /The platform must be updated/, r.stderr);
});
