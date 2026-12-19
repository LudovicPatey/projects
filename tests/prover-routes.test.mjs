// The route board across runs and AI models. Asked on 19 December 2026: a route that a weaker model gave up must not stay closed
// for a stronger one. Before, "dead" needed no proof, nothing said which models had tried, and the board held what the last lead sent.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { routeModels, splitRoutes } from '../public/assets/js/questions-model.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let app; let ann; let key; let pid; let good; let loose; let cid;
const OPUS = 'claude-opus-5-5'; const FABLE = 'claude-fable-5-2';
const route = (name, status, x = {}) => ({ id: null, name, mechanism: `How ${name} works.`, origin: 'lead', status, progress: 'none', evidence: 'E.', frontier: 'F.', obstruction: 'O.', revisit: '', lanes: [], strategy: null, closed_by: [], merged_into: null, ...x });
const board = async () => Object.fromEntries((await app.call(key, 'GET', `/api/prover/campaigns/${cid}`)).data.guidance.routes.map((r) => [r.name, r]));
const round = async (model, lead) => (await app.call(key, 'POST', `/api/prover/campaigns/${cid}/rounds`, { engine: 'claude', ai_model: model, lead_model: model, client_name: 'mac', offer_lead: lead })).data.round;
const answer = (r, routes, worker, lanes = ['A', 'B']) => app.call(key, 'POST', `/api/prover/rounds/${r.id}/lead`, { summary: 'S.', guidance: 'G.', lanes: lanes.map((t) => ({ title: t, task: 'T.' })), ...(routes ? { routes } : {}), ...(worker ? { worker_model: worker } : {}) });
const finish = (r, x = { seconds: 5, summary: 'ok' }) => app.call(key, 'POST', `/api/prover/rounds/${r.id}/finish`, x);

before(async () => {
  app = await startApp(); ann = await app.signIn('0000-0002-1825-0097');
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Routes', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  const F = (ref) => ({ ref, title: ref, kind: 'lemma', labels: ['conclusion'], method: 'deduced', statement_text: `S ${ref}.`, proof_text: `P ${ref}.` });
  [good, loose] = (await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'gpt-5.6-sol', facts: [F('good'), F('loose')] })).data.created.map((x) => x.id);
  await app.call(ann, 'POST', `/api/facts/${good}/reviews`, { verdict: 'correct' });
  const qid = (await app.call(ann, 'POST', `/api/projects/${pid}/questions`, { title: 'Triples?' })).data.id;
  cid = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { question_id: qid, lead_mode: 'continuous' })).data.id;
});
after(() => app?.stop());

test('a route is dead only when a usable fact rules it out, or another route took it over', async () => {
  const lead = await round(OPUS, true);
  await answer(lead, [route('Alive', 'primary', { lanes: [0] }), route('Stuck later', 'secondary', { lanes: [1] })], OPUS);
  const alive = (await board()).Alive.id;
  const r = await answer(lead, [route('Refuted', 'dead', { closed_by: [good] }), route('Gave up', 'dead'), route('Unchecked reason', 'dead', { closed_by: [loose, 999999] }),
    route('Merged', 'dead', { merged_into: alive }), route('Merged into nothing', 'dead', { merged_into: 777 })], OPUS);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.routes_parked.sort(), ['Gave up', 'Merged into nothing', 'Unchecked reason'], 'the lead is told');
  const b = await board();
  assert.deepEqual([b.Refuted.status, b.Refuted.closed_by], ['dead', [good]]);
  assert.deepEqual([b.Merged.status, b.Merged.merged_into], ['dead', alive]);
  for (const n of ['Gave up', 'Unchecked reason', 'Merged into nothing']) assert.equal(b[n].status, 'parked', n);
  assert.equal(b.Alive.status, 'primary', 'a route left out of an answer stays'); assert.equal(b['Stuck later'].status, 'secondary');
  await finish(lead);
});

test('a route records the models that led and worked on it, and keeps them when it is renamed', async () => {
  const lead = await round(OPUS, true);
  const b0 = await board();
  await answer(lead, [route('Alive', 'primary', { id: b0.Alive.id, lanes: [0] }), route('Stuck later', 'secondary', { id: b0['Stuck later'].id, lanes: [1] })], OPUS);
  const w = [await round(OPUS, false), await round('claude-sonnet-5-5', false)];
  const onB = w.find((x) => x.lane === 1); const onA = w.find((x) => x.lane === 0);
  await finish(onB); await finish(onA, { error: 'It never reached its tools.' });
  await answer(lead, [route('Stuck, renamed', 'parked', { id: b0['Stuck later'].id, mechanism: '', obstruction: '' })], OPUS);
  const b = await board(); const s = b['Stuck, renamed'];
  assert.ok(!b['Stuck later'], 'one route, not two'); assert.equal(s.id, b0['Stuck later'].id);
  assert.deepEqual(s.leads, [OPUS]); assert.equal(s.workers.length, 1); assert.deepEqual(s.reviewed, [`${OPUS} + ${OPUS}`]);
  assert.deepEqual([s.mechanism, s.obstruction], ['How Stuck later works.', 'O.'], 'a shortened entry sent back erases nothing');
  assert.deepEqual(b.Alive.workers, [], 'a round that failed did not work on the route');
  await finish(lead);
});

const python = (code, data) => {
  const r = spawnSync('python3', ['-c', `import importlib.util, json, sys, types\nspec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)\nd = json.load(sys.stdin)\n${code}`, path.join(ROOT, 'client/oq.py')],
    { encoding: 'utf8', input: JSON.stringify(data), timeout: 60000 });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').at(-1));
};
const toReview = async (lead, worker, usable = true) => {
  const guidance = (await app.call(key, 'GET', `/api/prover/campaigns/${cid}`)).data.guidance;
  return python(`facts = {d["good"]: {"usable": d["usable"]}}
plan, review = oq.lead_board(d["guidance"], facts, types.SimpleNamespace(lead_model_used=d["lead"], model_used=d["worker"]))
print(json.dumps({"plan": plan["routes"], "review": review}))`, { guidance, good, lead, worker, usable });
};

test('another model is asked to review what was given up, once; what a fact rules out stays closed', async () => {
  assert.deepEqual((await toReview(OPUS, OPUS)).review.map((x) => x.name), [], 'the models that closed them already judged them');
  const { review, plan } = await toReview(FABLE, FABLE);
  assert.deepEqual(review.map((x) => x.name).sort(), ['Gave up', 'Merged into nothing', 'Stuck, renamed', 'Unchecked reason']);
  assert.deepEqual(review.find((x) => x.name === 'Stuck, renamed').led_by, [OPUS]);
  assert.ok(plan.find((x) => x.name === 'Gave up').mechanism, 'a route to review comes in full');
  assert.equal(plan.find((x) => x.name === 'Refuted').mechanism, undefined, 'a settled one shortened');
  assert.equal((await toReview(OPUS, FABLE)).review.length, 4, 'also when only the workers changed');

  const lead = await round(FABLE, true); const b = await board();
  await answer(lead, [route('Gave up', 'secondary', { id: b['Gave up'].id, lanes: [0] }), route('Unchecked reason', 'parked', { id: b['Unchecked reason'].id, evidence: 'No idea either.' })], FABLE);
  assert.equal((await board())['Gave up'].status, 'secondary', 'reopened');
  assert.deepEqual((await toReview(FABLE, FABLE)).review.map((x) => x.name).sort(), ['Merged into nothing', 'Stuck, renamed'], 'those it did not answer stay listed');
  await finish(lead);
});

test('a long list of closed routes is reviewed part by part', () => {
  const routes = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, name: `R${i}`, status: 'parked', mechanism: 'M'.repeat(4000), obstruction: 'O'.repeat(4000), reviewed: [], closed_by: [] }));
  const r = python('plan, review = oq.lead_board({"routes": d}, {}, types.SimpleNamespace(lead_model_used="a", model_used="b"))\nprint(json.dumps([len(plan["routes"]), [x["id"] for x in review], len(json.dumps(plan))]))', routes);
  assert.equal(r[0], 40, 'every route is listed'); assert.deepEqual(r[1], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.ok(r[2] < 120000, `${r[2]} characters`);
});

test('a route whose fact is disputed later is reviewed again, by any model', async () => {
  const { review } = await toReview(OPUS, OPUS, false);
  assert.equal(review.find((x) => x.name === 'Refuted')?.why, 'its facts are no longer usable');
});

test('an earlier client, which sends no ids, loses no closed route and cannot close one silently', async () => {
  const lead = await round(OPUS, true);
  const old = ({ id, closed_by, merged_into, ...x }) => x;
  const r = await answer(lead, [old(route('Alive', 'primary')), old(route('Refuted', 'dead')), old(route('Old dead', 'dead'))]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const b = await board();
  assert.deepEqual(b.Refuted.closed_by, [good], 'what ruled it out is kept'); assert.ok(b.Merged); assert.ok(b['Stuck, renamed']);
  assert.ok(!b['Gave up'], 'an open route it left out is dropped, as before');
  assert.equal(b['Old dead'].status, 'dead');
  assert.ok((await toReview(OPUS, OPUS)).review.some((x) => x.name === 'Old dead'), 'dead for no recorded reason: reviewed');
  await finish(lead);
});

test('a board saved before routes had ids keeps its routes, and sizes are bounded', () => {
  const php = (code) => { const r = spawnSync('php', ['-r', `require '${ROOT}/src/RouteBoard.php'; use App\\RouteBoard; ${code}`], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout); };
  const legacy = php(`$old = [['name' => 'A', 'status' => 'dead', 'lanes' => []], ['name' => 'B', 'status' => 'primary', 'lanes' => [0]]];
    $s = RouteBoard::saved($old); [$b] = RouteBoard::apply($old, [['id' => $s[0]['id'], 'name' => 'A again', 'status' => 'secondary']], 1, 'x', 'y', [0 => ['w']], []);
    echo json_encode([array_column($s, 'id'), array_map(fn($r) => [$r['id'], $r['name'], $r['status'], $r['workers']], $b)]);`);
  assert.deepEqual(legacy, [[1, 2], [[1, 'A again', 'secondary', []], [2, 'B', 'primary', ['w']]]]);
  const full = php(`$b = []; for ($i = 0; $i < 4; $i++) { $raw = []; for ($k = 0; $k < 40; $k++) $raw[] = ['id' => null, 'name' => "R$i-$k", 'status' => $k % 2 ? 'dead' : 'parked', 'closed_by' => [7], 'evidence' => str_repeat('é', 9000)];
    [$b] = RouteBoard::apply($b, $raw, 1, 'x', 'y', [], [7 => true]); }
    echo json_encode([count($b), count(array_filter($b, fn($r) => $r['status'] === 'parked')), mb_strlen($b[0]['evidence']), count(array_unique(array_column($b, 'id')))]);`);
  assert.deepEqual(full, [80, 80, 4000, 80], 'the settled ones leave first: their fact stays');
  assert.deepEqual(php(`[$b] = RouteBoard::apply('broken', ['x', 3, ['name' => ''], ['name' => ['a']], ['id' => 'zz', 'name' => 'Ok', 'closed_by' => 'no', 'lanes' => 'no', 'merged_into' => [], 'status' => 'dead']], 1, null, null, [], []);
    echo json_encode(array_map(fn($r) => [$r['id'], $r['name'], $r['status']], $b));`), [[1, 'Ok', 'parked']], 'malformed entries are skipped');
  assert.deepEqual(php(`$x = fn($n, $i, $m) => ['id' => $i, 'name' => $n, 'status' => 'dead', 'closed_by' => [], 'merged_into' => $m];
    [$b] = RouteBoard::apply([['id' => 1, 'name' => 'P', 'status' => 'primary', 'lanes' => []], ['id' => 2, 'name' => 'Q', 'status' => 'primary', 'lanes' => []]], [$x('P', 1, 2), $x('Q', 2, 1)], 1, 'x', 'y', [], []);
    echo json_encode(array_column($b, 'status'));`), ['parked', 'dead'], 'two routes cannot bury each other');
});

test('the page separates open routes from closed ones, and says which a fact rules out', () => {
  const x = splitRoutes([{ id: 1, name: 'A', status: 'primary' }, { id: 2, name: 'B', status: 'dead', closed_by: [7] }, { id: 3, name: 'C', status: 'parked', leads: [OPUS], workers: [FABLE] }, { id: 4, name: 'D', status: 'dead', merged_into: 1 }, { name: 'E', status: 'dead' }]);
  assert.deepEqual(x.open.map((r) => r.name), ['A']);
  assert.deepEqual(x.closed.map((r) => [r.name, r.retry, r.takenOver]), [['B', false, null], ['C', true, null], ['D', false, 'A'], ['E', true, null]]);
  assert.equal(routeModels(x.closed[1]), `Led by ${OPUS}; worked on by ${FABLE}`); assert.equal(routeModels(x.closed[0]), '');
  assert.deepEqual(splitRoutes(undefined), { open: [], closed: [] });
});
