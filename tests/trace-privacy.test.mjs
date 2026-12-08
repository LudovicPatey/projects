// Regression (Windows, 8 December 2026): a debug recording sent the output of `claude auth status` to the platform, with the member's
// e-mail address and the id of their Claude organization, and a project's owners read debug records through the audit API. The
// client removed keys and tokens only. It now removes e-mail addresses and the values of fields naming an account, an organization
// or a user; the platform removes them as well from what older clients send, and from the records it already stored.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const EMAIL = 'someone.x@example.org'; const ORG = '1a2513f9-38e4-4e02-aced-0296565228b4';
const STATUS = `{\n  "loggedIn": true,\n  "authMethod": "claude.ai",\n  "email": "${EMAIL}",\n  "orgId": "${ORG}",\n  "orgName": "${EMAIL}'s Organization",\n  "storedLoginOrganizationUuid": "${ORG}",\n  "subscriptionType": "max"\n}`;
const clean = (text) => {
  assert.ok(!text.includes(EMAIL), `no e-mail: ${text}`);
  assert.ok(!text.includes(ORG), `no organization id: ${text}`);
  assert.match(text, /subscriptionType/, 'the rest stays');
  assert.match(text, /max/);
};

test('the client removes the e-mail and the account ids from what it records', () => {
  const out = spawnSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("oq", sys.argv[1]); oq = importlib.util.module_from_spec(spec); spec.loader.exec_module(oq)
oq.known_secrets = lambda: set()
entry = {"kind": "process", "data": {"cmd": ["claude", "auth", "status"], "stdout": sys.argv[2], "stderr": "Logged in as " + sys.argv[3]}, "task_id": 2010}
print(oq.redact(json.dumps(entry, ensure_ascii=False)))
`, path.resolve('client/oq.py'), STATUS, EMAIL], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  clean(out.stdout);
  assert.equal(JSON.parse(out.stdout).task_id, 2010, 'still valid JSON');
  assert.equal(JSON.parse(JSON.parse(out.stdout).data.stdout).loggedIn, true, 'the output keeps its form');
});

let app; let key; let token;
before(async () => {
  app = await startApp(); const ann = await app.signIn('0000-0002-1825-0097');
  const pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Private', question_html: '<p>Q</p>' })).data.id;
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  token = (await app.call(ann, 'POST', `/api/projects/${pid}/audit-keys`, { label: 'audit', days: 7 })).data.token;
});
after(() => app?.stop());
const php = (code) => execFileSync('php', ['-r', `require 'src/bootstrap.php'; ${code}`], { cwd: app.dir, encoding: 'utf8' });

test('the platform removes them from what an older client sends, and from records already stored', async () => {
  const r = await app.call(key, 'POST', '/api/ai/clients/trace', { client_name: 'PC (claude)', entries: [
    { kind: 'process', data: { cmd: ['claude', 'auth', 'status'], stdout: STATUS } }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const read = await fetch(`${app.base}/api/audit/traces?after=0`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }).then((x) => x.json());
  const sent = JSON.stringify(read.entries);
  assert.ok(read.entries.length, sent); clean(sent);
  const old = JSON.stringify({ stdout: STATUS, email: EMAIL });
  const out = JSON.parse(php(`use App\\Db; use App\\Controllers\\AiTaskController;
    Db::insert('client_traces', ['user_id' => 1, 'client_name' => 'x', 'kind' => 'process', 'at' => Db::now(), 'body_json' => ${JSON.stringify(old).replace(/\$/g, '\\$')}, 'created_at' => Db::now()]);
    $n = AiTaskController::scrubTraces();
    echo json_encode([$n, Db::value('SELECT body_json FROM client_traces ORDER BY id DESC LIMIT 1'), AiTaskController::scrubTraces()]);`));
  assert.equal(out[0], 1); clean(out[1]); assert.equal(out[2], 0, 'once');
  assert.equal(JSON.parse(JSON.parse(out[1]).stdout).loggedIn, true);
});
