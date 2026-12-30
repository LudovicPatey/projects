// Asked on 30 December 2026. A member's two searches went on for hours while every plan failed for the same reason, and nobody was at
// that computer: a run now stops by itself after repeated failures, with a message, and an owner can stop the run of another computer.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { aiWorkRows } from '../public/assets/js/questions-model.js';
import { runProgress } from '../public/assets/js/run-progress.js';

const CLIENT = path.resolve('client/oq.py');
const LOAD = 'import importlib.util, json, sys, os, time, pathlib, types, threading\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\n';
let app, owner, member, ownerKey, memberKey, pid, tmp;
const keyOf = async (who) => ({ token: (await app.call(who, 'POST', '/api/me/keys', { name: 'k' })).data.token });
before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097'); member = await app.signIn('0000-0001-5109-3700');
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Stops' })).data.id;
  await app.call(owner, 'POST', `/api/projects/${pid}/members`, { orcid: '0000-0001-5109-3700' });
  ownerKey = await keyOf(owner); memberKey = await keyOf(member);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oq-stop-'));
});
after(() => { app?.stop(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

let n = 0;
const question = async () => (await app.call(owner, 'POST', `/api/projects/${pid}/questions`, { title: `Question ${++n}`, statement_html: '<p>Q</p>' })).data.id;
const begin = async (who, q, x = {}) => (await app.call(who, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: q, goal: '', ...x })).data.id;
const claim = (who, c, client_name) => app.call(who, 'POST', `/api/prover/campaigns/${c}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-6', client_name });
const stop = (who, c, round_id, reason) => app.call(who, 'POST', `/api/prover/campaigns/${c}/stop`, { round_id, reason });
const work = async (who, q) => (await app.call(who, 'GET', `/api/questions/${q}`)).data.ai_work;
const python = (code, key, extra = {}) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'c-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ url: app.base, key: key?.token || 'none' }));
  return { args: ['-c', LOAD + code, CLIENT], opts: { encoding: 'utf8', timeout: 90000, env: { ...process.env, HOME: tmp, OQ_CONFIG_DIR: dir, OQ_URL: '', OQ_KEY: '', ...extra } } };
};
const py = (...a) => { const { args, opts } = python(...a); return spawnSync('python3', args, opts); };

test('an owner stops the run of one computer: it gets no round until its member starts it again, and the others go on', async () => {
  const q = await question(); const c = await begin(memberKey, q);
  const a = (await claim(memberKey, c, 'laptop.local (prover)')).data.round;
  await claim(memberKey, c, 'laptop.local (prover)');
  const b = (await claim(memberKey, c, 'office.local (prover)')).data.round;
  const shown = (await work(owner, q)).find((w) => w.kind === 'prover').runs;
  assert.deepEqual(shown.map((r) => [r.round_id, r.rounds, r.can_stop]), [[a.id, 2, true], [b.id, 1, true]], 'one entry for each computer');
  assert.ok(!JSON.stringify(shown).includes('laptop.local'), 'never the computer\'s own name');

  assert.equal((await stop(owner, c, a.id, 'Every plan fails: update first.')).status, 200);
  assert.equal((await stop(owner, c, a.id, 'Again')).status, 200, 'asked twice, it is one stop');
  const refused = await claim(memberKey, c, 'laptop.local (prover)');
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /^Stopped by .+: Every plan fails: update first\. Its facts and notes are kept\.$/);
  assert.equal((await claim(memberKey, c, 'office.local (prover)')).status, 201, 'the other computer goes on');
  assert.equal((await app.call(memberKey, 'POST', `/api/prover/rounds/${a.id}/finish`, { seconds: 1, summary: 'x' })).status, 200, 'its round in progress still ends as usual');
  assert.equal((await app.call(memberKey, 'GET', `/api/prover/campaigns/${c}/stops`)).data.stops.length, 1);
  assert.equal((await app.call(ownerKey, 'GET', `/api/prover/campaigns/${c}/stops`)).data.stops.length, 0, 'only the caller\'s own');

  const told = (await app.call(member, 'GET', '/api/notifications')).data.notifications.filter((x) => x.kind === 'search_stopped');
  assert.equal(told.length, 1); assert.equal(told[0].payload.link.id, q);

  await begin(memberKey, q, { client_name: 'office.local (prover)' });
  assert.equal((await claim(memberKey, c, 'laptop.local (prover)')).status, 409, 'starting another computer changes nothing for this one');
  await begin(memberKey, q, { client_name: 'laptop.local (prover)' });
  assert.equal((await claim(memberKey, c, 'laptop.local (prover)')).status, 201);
});

test('only an owner stops somebody else\'s run, and mistakes are explained', async () => {
  const q = await question(); const c = await begin(ownerKey, q); await begin(memberKey, q);
  const mine = (await claim(ownerKey, c, 'a.b (prover)')).data.round; const theirs = (await claim(memberKey, c, 'c.d (prover)')).data.round;
  assert.equal((await stop(member, c, mine.id)).status, 403);
  assert.equal((await stop(memberKey, c, mine.id)).status, 403);
  assert.equal((await work(member, q)).find((w) => w.kind === 'prover').runs.find((r) => r.round_id === mine.id).can_stop, false);
  assert.equal((await stop(owner, c, 999999)).status, 404);
  assert.equal((await stop(owner, c, theirs.id, 'x'.repeat(501))).status, 422);
  const stranger = await app.signIn('0000-0003-1415-9269');
  assert.equal((await stop(stranger, c, theirs.id)).status, 404);
  assert.equal((await stop(member, c, theirs.id)).status, 200, 'a member stops their own');
  assert.equal((await app.call(member, 'GET', '/api/notifications')).data.notifications.filter((x) => x.payload.link?.id === q).length, 0, 'and is not told what they did');
  assert.equal((await claim(ownerKey, c, 'a.b (prover)')).status, 201);
});

test('a run started from the app is stopped through its task, and its client is told who and why', async () => {
  const q = await question();
  await app.call(memberKey, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'derive', source_type: 'question', source_id: q });
  const name = 'laptop.local (prover)';
  const t = (await app.call(memberKey, 'POST', '/api/ai/tasks/claim', { client_name: name, ai_model: 'claude-opus-5-6', kinds: ['derive'], project_id: pid })).data.task;
  const c = await begin(memberKey, q, { client_name: name });
  const beat = () => app.call(memberKey, 'POST', `/api/ai/tasks/${t.id}/heartbeat`, { lease: t.lease, progress: { state: 'waiting', reason: 'A usage limit.', campaign_id: c } });
  assert.equal((await beat()).status, 200);
  const r = (await claim(memberKey, c, name)).data.round;
  const before = await work(owner, q);
  assert.deepEqual(before.find((w) => w.kind === 'prover').runs, [], 'listed once, with its task');
  assert.equal(before.find((w) => w.id === t.id).can_stop, true);
  assert.equal((await stop(ownerKey, c, r.id, 'Update first')).status, 200, 'also from the command line');
  const heard = await beat();
  assert.equal(heard.status, 409); assert.match(heard.data.error, /^Stopped by .+: Update first\./);
  const ended = aiWorkRows(await work(member, q)).find((w) => w.id === t.id);
  assert.equal(ended.ended, true); assert.match(ended.text, /^Stopped by .+: Update first/);
  assert.equal(runProgress(ended.progress, { status: ended.status }).reason, '', 'not why it waited before');
});

test('each computer of a search has its row and its Stop, also beside a run started from an app', () => {
  const run = (id, x = {}) => ({ round_id: id, member: 'Ann', client: 'Computer (prover)', ai_model: 'm', started_at: 'x', rounds: 1, stop: null, can_stop: true, ...x });
  const rows = aiWorkRows([{ id: 5, kind: 'derive', status: 'running', client: 'Computer (prover)', can_stop: true, owner: 'Bob', started_at: 'x' },
    { id: null, campaign_id: 6, kind: 'prover', status: 'running', runs: [run(1), run(2, { stop: 'Stopped by Bob.' }), run(3, { can_stop: false })], has_strategy: true }]);
  assert.equal(rows.length, 4, 'the runs without a task were hidden beside one that has a task');
  assert.deepEqual(rows.map((r) => r.stop?.url || null), ['api/ai/tasks/5/cancel', 'api/prover/campaigns/6/stop', null, null]);
  assert.match(rows[2].head, /asked to stop/); assert.equal(rows[2].text, 'Stopped by Bob.');
  const failed = aiWorkRows([{ id: 7, kind: 'derive', status: 'done', progress: { state: 'failed', reason: 'Repeated failures: …' }, finished_at: 'x' }])[0];
  assert.match(failed.head, /stopped on an error/);
});

test('failures in a row stop a run; a success starts the count again, and plans are counted apart from the workers', () => {
  const r = py(`
f = oq.RunFailures(1)
assert not f.failed("lead", "x") and not f.failed("lead", "x")
f.done("worker")
m = f.failed("lead", "The AI did not confirm it read lead.json.")
assert m and m.startswith(oq.FAILURES) and "3 times in a row" in m and "lead.json" in m, m
assert len(oq.RunFailures(1).failed("worker", "x") or "") == 0
g = oq.RunFailures(1)
g.failed("worker", "x"); g.failed("worker", "x"); g.done("worker")
assert not g.failed("worker", "x")
many = oq.RunFailures(4)
assert [bool(many.failed("worker", "e")) for _ in range(8)] == [False] * 7 + [True], "one outage fails a round of each agent"
for i in range(3): long = f.failed("lead", "y" * 5000)
assert len(long) < 600, "the platform keeps 600 characters of it"
oq.read_update = lambda: {"available": True, "latest": "9.9.9"}
assert "Version 9.9.9" in f.failed("lead", "x")
oq.read_update = lambda: 1 / 0
assert "Start the search again" in f.failed("lead", "x")
assert oq.stopped_because("the time limit of 60 minutes") == "Stopped at the time limit of 60 minutes."
assert oq.stopped_because("Stopped by Ann.") == "Stopped by Ann."
print("fine")`);
  assert.match(r.stdout, /fine/, r.stderr);
});

// The run of `oq.py prove run`, with rounds played by a function.
const TERMINAL = (round, workers = 1) => `
oq.guard = lambda *a, **k: (True, "", None, None)
oq.round_model = lambda r: {}
oq.strong_model_now = lambda *a, **k: None
api = oq.connect()[0]
opts = types.SimpleNamespace(provider="claude", minutes=0, workers=${workers}, lead=False, once=False, model="claude-opus-5-6", model_used="claude-opus-5-6", lead_model_used="claude-opus-5-6")
c = int(os.environ["CAMPAIGN"])
run = oq.ProverRun(api, opts, c)
${round}
oq.prover_round = play
threading.Thread(target=run.watch, daemon=True).start()
w = [threading.Thread(target=run.worker, args=(i + 1, c), daemon=True) for i in range(${workers})]
[t.start() for t in w]; [t.join(60) for t in w]
print("WHY", run.why, any(t.is_alive() for t in w))`;

test('a run from a terminal ends after three failed rounds in a row, and says why', async () => {
  const c = await begin(memberKey, await question());
  const r = py(TERMINAL('def play(*a): raise RuntimeError("The AI did not answer")'), memberKey, { CAMPAIGN: String(c) });
  assert.match(r.stdout, /WHY Repeated failures: \d rounds? .*The AI did not answer.*False/, r.stdout + r.stderr);
  const rounds = (await app.call(memberKey, 'GET', `/api/prover/campaigns/${c}`)).data.recent_rounds;
  assert.ok(rounds.length <= 5, `${rounds.length} rounds`); assert.ok(rounds.every((x) => x.status === 'failed'), 'none is left open');
});

test('a run from a terminal hears an owner\'s stop during a round, and ends it', async () => {
  const c = await begin(memberKey, await question());
  const { args, opts } = python(TERMINAL(`def play(*a):
    print("PLAYING", flush=True)
    while not run.procs.stopped: time.sleep(0.1)
    raise RuntimeError("killed")`), memberKey, { CAMPAIGN: String(c), OQ_PROVER_WATCH: '0.3' });
  const p = spawn('python3', args, opts); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const end = new Promise((ok) => p.on('close', ok));
  while (!out.includes('PLAYING') && p.exitCode === null) await new Promise((ok) => setTimeout(ok, 50));
  const [run] = (await app.call(ownerKey, 'GET', `/api/prover/campaigns/${c}`)).data.runs;
  const cli = (a) => { const x = python('sys.argv = ["oq.py"] + json.loads(os.environ["ARGS"]); sys.exit(oq.main())', ownerKey, { ARGS: JSON.stringify(a) }); return spawnSync('python3', x.args, x.opts); };
  assert.match(cli(['prove', 'runs', '--campaign', String(c)]).stdout, new RegExp(`round ${run.round_id} `));
  const asked = cli(['prove', 'stop', '--campaign', String(c), '--round', String(run.round_id), '--reason', 'Enough']);
  assert.equal(asked.status, 0, asked.stdout + asked.stderr); assert.match(asked.stdout, /asked to stop/);
  await end;
  assert.match(out, /WHY Stopped by .+: Enough\. Its facts and notes are kept\. False/);
  const [last] = (await app.call(memberKey, 'GET', `/api/prover/campaigns/${c}`)).data.recent_rounds;
  assert.equal(last.status, 'done', 'stopped on purpose, a round is not a failure');
  assert.notEqual(cli(['prove', 'stop', '--reason', 'x']).status, 0, 'a reason without a round would stop every run of this computer');
});

// Asked on 30 December 2026: two clients on one question must work together. The plans of one client failed five times, and each time
// the other waited 30 minutes to write one; and a lead gave lanes for its own workers only.
test('a plan that failed on one computer is written at once by another, and each tries once', async () => {
  const c = await begin(memberKey, await question()); const A = 'a.local (prover)'; const B = 'b.local (prover)';
  const end = (r, x) => app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/finish`, { seconds: 1, ...x });
  const first = (await claim(memberKey, c, A)).data.round; assert.equal(first.kind, 'lead');
  assert.equal((await claim(memberKey, c, B)).data.round.kind, 'worker', 'not while a lead works');
  await end(first, { error: 'too large' });
  assert.equal((await claim(memberKey, c, A)).data.round.kind, 'worker', 'the one that failed goes on proving');
  const second = (await claim(memberKey, c, B)).data;
  assert.equal(second.round.kind, 'lead');
  assert.deepEqual(second.campaign.other_clients.map((x) => [x.client, x.workers]), [['Computer (prover)', 1]], 'the lead knows who else works');
  await end(second.round, { error: 'too large' });
  for (const name of [A, B, A]) assert.equal((await claim(memberKey, c, name)).data.round.kind, 'worker', 'a plan that fails everywhere waits its half hour');
});

test('a lead plans for the workers of every computer', () => {
  const r = py(`
o = types.SimpleNamespace(workers=1, model_used="a", strong_model=None)
others = {"other_clients": [{"client": "Computer", "model": "b", "workers": 2}]}
assert oq.workers_count(o, {}) == 1 and oq.workers_count(o, others) == 3
b = oq.workers_brief(o, others)
assert b["count"] == 1 and b["other_clients"][0]["model"] == "b", b
assert "other_clients" in oq.PROVER_LEAD.format(minutes=1, lanes=6, rules=oq.PROVER_RULES, strategy=oq.PROVER_STRATEGY)
print("fine")`);
  assert.match(r.stdout, /fine/, r.stderr);
});

test('the computers on one question plan in turn, and share out the lanes', async () => {
  const c = await begin(memberKey, await question()); const A = 'a.local (prover)'; const B = 'b.local (prover)';
  const sql = (q) => execFileSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec("PRAGMA busy_timeout = 5000"); $p->exec($argv[2]);', path.join(app.dir, 'storage/t.sqlite'), q]);
  const later = (minutes) => sql(`UPDATE prover_campaigns SET lead_at = '${new Date(Date.now() - minutes * 60000).toISOString().slice(0, 19).replace('T', ' ')}' WHERE id = ${c}`);
  const next = async (name) => (await claim(memberKey, c, name)).data.round;
  const end = (r, x = {}) => app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/finish`, { seconds: 1, ...x });
  const lead = async (r, n = 4) => { assert.equal(r.kind, 'lead'); assert.equal((await app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', lanes: Array.from({ length: n }, (_, i) => ({ title: `L${i}`, task: 'T' })) })).status, 200); await end(r); };
  await lead(await next(A));
  const rounds = [await next(A), await next(B), await next(A), await next(B)];
  assert.deepEqual(rounds.map((r) => r.lane).sort(), [0, 1, 2, 3], 'each worker has a lane of its own, on whichever computer');
  later(31);
  const kept = await next(A); assert.equal(kept.kind, 'worker', 'A led last: the plan waits for B');
  await lead(await next(B));
  later(31);
  assert.equal((await next(B)).kind, 'worker'); await lead(await next(A));
  later(31);
  const failed = await next(B); assert.equal(failed.kind, 'lead'); await end(failed, { error: 'x' });
  await lead(await next(A)); // B's turn, but B failed
  later(61);
  await lead(await next(A)); // B never came: the search does not wait for it more than half an hour
  later(31);
  sql(`UPDATE prover_rounds SET status = 'done', finished_at = '2026-01-01 00:00:00' WHERE campaign_id = ${c} AND client_name = '${B}'`);
  await lead(await next(A)); // B is gone
});

// On 30 December 2026 one computer led continuously: it asked for its next session the second the last one ended, and the other never planned.
test('a continuous lead leaves its place to the other computer after each session, for half an hour at most', async () => {
  const c = await begin(memberKey, await question(), { lead_mode: 'continuous' }); const A = 'a.local (prover)'; const B = 'b.local (prover)';
  const at = (minutes) => new Date(Date.now() - minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const sql = (q) => execFileSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec("PRAGMA busy_timeout = 5000"); $p->exec($argv[2]);', path.join(app.dir, 'storage/t.sqlite'), q]);
  const next = async (client_name, offer_lead) => (await app.call(memberKey, 'POST', `/api/prover/campaigns/${c}/rounds`, { engine: 'claude', ai_model: 'claude-opus-5-6', client_name, offer_lead })).data.round;
  const session = async (r, minutes = 60) => {
    assert.equal(r.kind, 'lead');
    assert.equal((await app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', lanes: [0, 1, 2, 3].map((i) => ({ title: `L${i}`, task: 'T' })) })).status, 200);
    await app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/finish`, { seconds: 1, summary: 'x' });
    sql(`UPDATE prover_campaigns SET lead_at = '${at(minutes)}' WHERE id = ${c}`);
  };
  const first = await next(A, true); assert.equal(first.session, true); await session(first);
  const alone = await next(A, true); assert.equal(alone.kind, 'lead', 'alone, it goes on leading'); await session(alone);
  assert.equal((await next(B, false)).kind, 'lead', 'the other computer arrives, and writes the plan that is due');
  sql(`UPDATE prover_rounds SET status = 'done', finished_at = '${at(0)}' WHERE campaign_id = ${c} AND status = 'running'`);
  const again = await next(A, true); assert.equal(again.kind, 'lead', 'then the continuous lead takes its next session at once'); await session(again);
  assert.equal((await next(A, true)).kind, 'worker', 'and leaves its place again: the plan is for B');
  sql(`UPDATE prover_rounds SET finished_at = '${at(31)}' WHERE campaign_id = ${c} AND kind = 'lead'`);
  assert.equal((await next(A, true)).kind, 'lead', 'B did not come for half an hour');
});

// Asked on 30 December 2026: a stalled search gets a fresh look, for all combinations of computers and kinds of lead. Each computer is
// [AI, whether it offers a continuous lead]; the first one wrote the last plan.
const stalledSearch = async (mode, computers, { stalled = 2, ago = 0 } = {}) => {
  const at = (minutes) => new Date(Date.now() - minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
  const sql = (q) => execFileSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec("PRAGMA busy_timeout = 5000"); $p->exec($argv[2]);', path.join(app.dir, 'storage/t.sqlite'), q]);
  const c = await begin(memberKey, await question(), { lead_mode: mode });
  const next = async (i, x = {}) => (await app.call(memberKey, 'POST', `/api/prover/campaigns/${c}/rounds`, { engine: computers[i][0], ai_model: computers[i][0] === 'claude' ? 'claude-opus-5-6' : 'gpt-6.2-sol',
    client_name: `c${i}.local (prover)`, offer_lead: computers[i][1], adviser: true, ...x })).data.round;
  const finish = (r, x = {}) => app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/finish`, { seconds: 1, summary: 'x', ...x });
  const plan = async (r) => { assert.equal(r.kind, 'lead'); await app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', lanes: [0, 1, 2, 3, 4, 5].map((i) => ({ title: `L${i}`, task: 'T' })) }); await finish(r); };
  const stall = (n = 2) => sql(`UPDATE prover_campaigns SET guidance_json = json_set(guidance_json, '$.stalled', ${n}) WHERE id = ${c}`);
  await plan(await next(0)); for (let i = 1; i < computers.length; i++) assert.equal((await next(i, { offer_lead: false })).kind, 'worker', 'the others are there, and the plan is new');
  stall(stalled);
  sql(`UPDATE prover_rounds SET finished_at = '${at(ago)}' WHERE campaign_id = ${c} AND kind = 'lead'`);
  sql(`UPDATE prover_campaigns SET lead_at = '${at(ago)}' WHERE id = ${c}`);
  return { next, finish, plan, stall };
};
const C = ['claude', true]; const G = ['codex', true]; const c1 = ['claude', false]; const g1 = ['codex', false]; // capital: it offers a continuous lead

test('a stalled continuous lead: the other computer plans at once and once, whatever its AI and its kind of lead, with its own fresh look', async () => {
  for (const other of [C, G, c1, g1]) {
    const s = await stalledSearch('continuous', [C, other]);
    assert.equal((await s.next(0)).kind, 'worker', 'the first computer leaves its place');
    const r = await s.next(1); assert.equal(r.escalation, 'advised'); await s.plan(r);
    s.stall(); assert.equal((await s.next(1)).kind, 'worker', 'once'); assert.equal((await s.next(0)).kind, 'lead', 'then the first one leads again');
  }
  const well = await stalledSearch('continuous', [C, g1], { stalled: 1 });
  assert.equal((await well.next(1)).kind, 'worker', 'a search that advances changes nothing');
  const strong = await stalledSearch('continuous', [C, c1]);
  const r = await strong.next(1, { strong_lead_model: 'claude-fable-5-2' }); assert.deepEqual([r.kind, r.escalation, r.ai_model], ['lead', 'stalled', 'claude-fable-5-2'], 'with its stronger model when it has one');
});

test('a stalled search waits longer for another AI than for the same one, and never for ever', async () => {
  const kind = async (mode, computers, ago) => (await (await stalledSearch(mode, computers, { ago })).next(0)).kind;
  assert.equal(await kind('continuous', [C, c1], 40), 'lead', 'the same AI brings little more than a fresh look here: half an hour');
  assert.equal(await kind('continuous', [C, g1], 40), 'worker', 'another AI: up to an hour');
  assert.equal(await kind('continuous', [C, g1], 61), 'lead');
  assert.equal(await kind('periodic', [c1, g1], 31), 'worker', 'a periodic plan is due after half an hour, and the other computer has half an hour to write it');
  assert.equal(await kind('periodic', [c1, g1], 61), 'lead');
  const alone = await stalledSearch('continuous', [C]);
  assert.equal((await alone.next(0)).escalation, 'advised', 'alone, it takes its own fresh look at once');
});

test('of several computers, one of another AI takes the plan of a stalled search', async () => {
  for (const [mode, ago] of [['continuous', 0], ['periodic', 31]]) {
    const s = await stalledSearch(mode, [mode === 'continuous' ? C : c1, c1, g1], { ago });
    assert.equal((await s.next(1)).kind, 'worker', 'the same AI as the last plan leaves it to the other one');
    assert.equal((await s.next(2)).kind, 'lead');
  }
});

test('a fresh look that fails on one computer is tried on the other, which keeps its own; the first one goes on working', async () => {
  for (const [mode, ago] of [['continuous', 0], ['periodic', 31]]) {
    const s = await stalledSearch(mode, [mode === 'continuous' ? C : c1, g1], { ago });
    await s.finish(await s.next(1), { error: 'x' });
    assert.equal((await s.next(1)).kind, 'worker', 'not tried there again');
    const r = await s.next(0); assert.deepEqual([r.kind, r.escalation], ['lead', 'advised']);
    await s.finish(r, { error: 'x' });
    const last = await s.next(0); assert.notEqual(last.escalation, 'advised', 'a fresh look that failed here is not asked here again');
  }
});

test('a plan written while a computer works on a lane does not send another computer to that lane', async () => {
  // A real run of 30 December 2026: the second computer got the lane the first one was on, while another lane was free.
  const c = await begin(memberKey, await question()); const A = 'a.local (prover)'; const B = 'b.local (prover)';
  const plan = async (r, titles) => { await app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', lanes: titles.map((title) => ({ title, task: 'T' })) }); await app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/finish`, { seconds: 1 }); };
  const due = () => execFileSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec("PRAGMA busy_timeout = 5000"); $p->exec("UPDATE prover_campaigns SET lead_at = NULL WHERE id = " . (int)$argv[2]);', path.join(app.dir, 'storage/t.sqlite'), String(c)]);
  await plan((await claim(memberKey, c, A)).data.round, ['One', 'Two']);
  const held = (await claim(memberKey, c, A)).data.round; assert.equal(held.lane_task.title, 'One');
  due();
  await plan((await claim(memberKey, c, B)).data.round, ['Three', ' one ']);
  assert.equal((await claim(memberKey, c, B)).data.round.lane_task.title, 'Three');
  // Over two plans, and with its own number in the new plan when it reports the lane finished.
  due();
  const lead = (await claim(memberKey, c, B)).data.round; await plan(lead, ['Four', 'One', 'Five']);
  assert.deepEqual([(await claim(memberKey, c, B)).data.round.lane_task.title, (await claim(memberKey, c, B)).data.round.lane_task.title], ['Four', 'Five']);
  const done = await app.call(memberKey, 'POST', `/api/prover/rounds/${held.id}/lane-done`, { plan: lead.id, report: 'Settled.' });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  const lanes = (await app.call(memberKey, 'GET', `/api/prover/campaigns/${c}`)).data.guidance.lanes;
  assert.deepEqual(lanes.map((l) => !!l.done), [false, true, false], 'its own lane, not the one with its old number');
});

// "Be careful about all possible outcomes and failures of other clients, so that the proof run does not get stuck or useless."
const sql = (q) => execFileSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec("PRAGMA busy_timeout = 5000"); $p->exec($argv[2]);', path.join(app.dir, 'storage/t.sqlite'), q]);
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');
const alive = (who, c, name) => app.call(who, 'GET', `/api/prover/campaigns/${c}/stops?client_name=${encodeURIComponent(name)}`);
const silent = (name, minutes, version = '1.27.10') => sql(`UPDATE ai_clients SET last_seen_at = '${ago(minutes)}', version = '${version}' WHERE name = '${name}'`);
const answer = async (r, x = {}) => { const a = await app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/lead`, { summary: 'S', guidance: 'G', lanes: [{ title: 'One', task: 'T' }, { title: 'Two', task: 'T' }], ...x }); await app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/finish`, { seconds: 1 }); return a; };

test('a computer that went to sleep keeps neither the lead nor its lane from the others', async () => {
  const c = await begin(memberKey, await question()); const A = 'sleepy.a (prover)'; const B = 'awake.a (prover)';
  const lead = (await claim(memberKey, c, A)).data.round; assert.equal(lead.kind, 'lead');
  assert.equal((await claim(memberKey, c, B)).data.round.kind, 'worker', 'while it answers, its plan is waited for');
  silent(A, 11);
  const taken = (await claim(memberKey, c, B)).data.round; assert.equal(taken.kind, 'lead', 'ten minutes later, another computer writes it');
  assert.equal((await answer(lead)).status, 409, 'the late plan does not replace the new one');
  await answer(taken);
  const lane = (await claim(memberKey, c, A)).data.round; assert.equal(lane.lane, 0);
  assert.equal((await claim(memberKey, c, B)).data.round.lane, 1);
  silent(A, 11);
  assert.equal((await claim(memberKey, c, B)).data.round.lane, 0, 'its lane is free again');
  await alive(memberKey, c, A);
  // A client that never says it is there is not taken for gone.
  silent(B, 11, '1.27.9');
  sql(`UPDATE prover_campaigns SET lead_at = NULL WHERE id = ${c}`);
  const l = (await claim(memberKey, c, B)).data.round; assert.equal(l.kind, 'lead'); silent(B, 11, '1.27.9');
  assert.equal((await claim(memberKey, c, A)).data.round.kind, 'worker');
});

test('a computer whose rounds all fail does not use up the lanes of the others', async () => {
  const c = await begin(memberKey, await question()); const A = 'broken.b (prover)'; const B = 'works.b (prover)';
  await answer((await claim(memberKey, c, B)).data.round);
  const seen = [];
  for (let i = 0; i < 3; i++) { const r = (await claim(memberKey, c, A)).data.round; seen.push(r.lane); await app.call(memberKey, 'POST', `/api/prover/rounds/${r.id}/finish`, { seconds: 1, error: 'x' }); }
  assert.deepEqual(seen, [0, 1, 0], 'the one that fails tries another lane');
  assert.equal((await claim(memberKey, c, B)).data.round.lane, 0, 'and the first lane still comes first for the one that works');
});

test('with several computers at work, two leads must agree before the search ends', async () => {
  const c = await begin(memberKey, await question()); const A = 'one.c (prover)'; const B = 'two.c (prover)';
  const state = async () => (await app.call(memberKey, 'GET', `/api/prover/campaigns/${c}`)).data.status;
  await answer((await claim(memberKey, c, A)).data.round);
  await claim(memberKey, c, B);
  sql(`UPDATE prover_campaigns SET lead_at = NULL WHERE id = ${c}`);
  assert.equal((await answer((await claim(memberKey, c, A)).data.round, { stop: true })).data.paused, false);
  assert.equal(await state(), 'active');
  assert.equal((await claim(memberKey, c, A)).data.round.kind, 'worker', 'not the same one again');
  const second = (await claim(memberKey, c, B)).data.round; assert.equal(second.kind, 'lead', 'the other is asked at once');
  assert.equal((await answer(second)).data.paused, false, 'it sees something left to do: the search goes on');
  assert.equal(await state(), 'active');
  sql(`UPDATE prover_campaigns SET lead_at = '${ago(31)}' WHERE id = ${c}`);
  await answer((await claim(memberKey, c, A)).data.round, { stop: true });
  assert.equal((await answer((await claim(memberKey, c, B)).data.round, { stop: true })).data.paused, true);
  const alone = await begin(memberKey, await question());
  assert.equal((await answer((await claim(memberKey, alone, A)).data.round, { stop: true })).data.paused, true, 'alone, a lead ends its search as before');
});
