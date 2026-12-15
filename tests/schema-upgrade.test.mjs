// The schema upgrade runs with nobody signed in: on the live site it runs at the start of a request, before the session, and here from
// bin/install.php. Its catch-up steps record activity like any other work, with no actor. Recording it as the signed-in member
// stopped the upgrade with "Not authenticated" on the Hindman project, where proof repairs had ended in a gap before corrections
// followed them (StatementFix::afterGaps): the request that started the upgrade failed, and every later one tried again.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097';
let app; let ann; let pid; let fid;

const rows = (q) => JSON.parse(execFileSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); echo json_encode($p->query($argv[2])->fetchAll(PDO::FETCH_ASSOC));',
  path.join(app.dir, 'storage/t.sqlite'), q]).toString());
const exec = (q) => execFileSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $p->exec($argv[2]);', path.join(app.dir, 'storage/t.sqlite'), q]);

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Upgrade', question_html: '<p>Q</p>' })).data.id;
  const key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  const r = await app.call(key, 'POST', `/api/projects/${pid}/facts/batch`, { format: 'native', ai_model: 'claude-opus-5-5',
    facts: [{ ref: 'a', title: 'A', kind: 'theorem', labels: ['conclusion'], method: 'deduced', statement_text: 'Every $X$ is large.', proof_text: 'Clear.' }] });
  fid = r.data.created[0].id;
  assert.equal((await app.call(ann, 'POST', `/api/facts/${fid}/reviews`, { verdict: 'incorrect', body_text: 'The last step does not follow.' })).status, 201);
});
after(() => app?.stop());

test('the schema upgrade, with nobody signed in, gives a repair that ended in a gap its correction', () => {
  const review = rows(`SELECT id FROM fact_reviews WHERE fact_id = ${fid}`)[0].id;
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const steps = JSON.stringify([{ step: 'review', text: 'The last step does not follow.' }, { step: 'repair', text: 'No repair found.' }]).replaceAll("'", "''");
  exec(`INSERT INTO proof_repairs (kind, project_id, fact_id, revision_no, review_id, state, round, steps_json, created_at, updated_at)
        VALUES ('proof', ${pid}, ${fid}, 1, ${review}, 'gap', 1, '${steps}', '${now}', '${now}')`);
  const run = spawnSync('php', ['bin/install.php'], { cwd: app.dir, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const fix = rows(`SELECT id FROM proof_repairs WHERE kind = 'statement' AND fact_id = ${fid}`);
  assert.equal(fix.length, 1, 'the correction follows the gap');
  const activity = rows(`SELECT actor_id FROM activity WHERE item_type = 'fact' AND item_id = ${fid} AND kind = 'correction'`);
  assert.deepEqual(activity, [{ actor_id: null }], 'the upgrade acts for nobody');
  assert.equal(spawnSync('php', ['bin/install.php'], { cwd: app.dir }).status, 0, 'and it can run again');
  assert.equal(rows(`SELECT id FROM proof_repairs WHERE kind = 'statement' AND fact_id = ${fid}`).length, 1);
});
