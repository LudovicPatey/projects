import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const python = promisify(execFile);
let app, owner, other, key, otherKey, pid, task, campaign, mailPath;

before(async () => {
  app = await startApp();
  owner = await app.signIn('0000-0002-1825-0097');
  other = await app.signIn('0000-0001-5109-3700');
  pid = (await app.call(owner, 'POST', '/api/projects', { title: 'Search for a separation' })).data.id;
  await app.call(owner, 'POST', `/api/projects/${pid}/members`, { orcid: '0000-0001-5109-3700' });
  const personal = async user => ({ token: (await app.call(user, 'POST', '/api/me/keys', { name: 'Research client' })).data.token });
  key = await personal(owner); otherKey = await personal(other);
  const request = await app.call(key, 'POST', `/api/projects/${pid}/ai/tasks`, { kind: 'derive' });
  task = (await app.call(key, 'POST', '/api/ai/tasks/claim', { kinds: ['derive'], project_id: pid, task_id: request.data.id, ai_model: 'gpt-6.3-astra' })).data.task;
  campaign = (await app.call(key, 'POST', `/api/projects/${pid}/prover/campaigns`, { goal: 'Find a separation.' })).data;
  mailPath = `/api/prover/runs/${task.id}/chat`;
});
after(() => app?.stop());

// The lead used to be stamped with the worker's model even though the roles now use different models.
test('each prover round records the model selected for its role; existing clients can omit lead_model', async () => {
  const path = `/api/prover/campaigns/${campaign.id}/rounds`;
  const body = { engine: 'codex', ai_model: 'gpt-6.3-astra', lead_model: 'gpt-6.2-sol' };
  const lead = (await app.call(key, 'POST', path, body)).data.round;
  const worker = (await app.call(key, 'POST', path, body)).data.round;
  const legacy = (await app.call(otherKey, 'POST', path, { engine: 'claude', ai_model: 'claude-fable-5-2' })).data.round;
  assert.equal(lead.kind, 'lead'); assert.equal(worker.kind, 'worker');
  const leadResult = await app.call(key, 'POST', `/api/prover/rounds/${lead.id}/lead`, {
    summary: 'Use sparse oracle sequences.', guidance: 'Prove the induction claim next.',
    lanes: [{ title: 'Induction', task: 'Isolate the extension step.' }],
  });
  assert.equal(leadResult.status, 200);
  await app.call(key, 'POST', `/api/prover/rounds/${lead.id}/finish`, { seconds: 60 });
  await app.call(key, 'POST', `/api/prover/rounds/${worker.id}/notes`, { kind: 'obstacle', claim: 'The current bound depends on the coloring.' });
  const state = (await app.call(key, 'GET', `/api/prover/campaigns/${campaign.id}`)).data;
  const models = new Map(state.recent_rounds.map(r => [r.id, r.ai_model]));
  assert.equal(models.get(lead.id), body.lead_model);
  assert.equal(models.get(worker.id), body.ai_model);
  assert.equal(models.get(legacy.id), 'claude-fable-5-2');
  assert.equal(state.guidance.model, body.lead_model);
});

// Questions used to have no route to the lead and its saved research state, or an archive in Mail.
test('the client answers using the lead model and saved state, and keeps a private Mail transcript', async () => {
  assert.equal((await app.call(key, 'GET', mailPath)).status, 409, 'an unlinked run cannot chat');
  const saved = await app.call(key, 'POST', `/api/ai/tasks/${task.id}/heartbeat`, { lease: task.lease, progress: { campaign_id: campaign.id, state: 'running' } });
  assert.equal(saved.status, 200);
  assert.equal((await app.call(otherKey, 'GET', mailPath)).status, 403);
  assert.equal((await app.call(owner, 'POST', mailPath, { kind: 'question', text: 'Start on the web' })).status, 403);
  const py = `import json, os, sys
sys.path.insert(0,"client")
import oq
run = oq.DanusRun()
run.write(task_id=${task.id}, campaign_id=${campaign.id}, project_id=${pid}, engine="chatgpt", status="running", lead_model="gpt-6.2-sol", lead_effort="medium", model="gpt-6.3-astra")
oq.billing_problem = lambda *a: None
oq.danus_block = lambda *a: None

def fail(*a, **kw):
    raise RuntimeError("Connection to the model failed")
oq.run_ai = fail
try:
    run.chat({"task_id": ${task.id}, "question": "What is the current strategy?"})
    raise AssertionError("the failed answer must be visible")
except oq.Stop as e:
    assert "Connection" in str(e)

pending = run.chat({"task_id": ${task.id}})
assert pending["pending_id"]
assert len(pending["messages"]) == 1

def answer(provider, prompt, schema, folder, model, web, timeout, *, effort, **kw):
    assert (provider, model, effort, web) == ("codex", "gpt-6.2-sol", "medium", False)
    data = json.loads((folder / "chat.json").read_text())
    assert data["latest_plan"]["summary"] == "Use sparse oracle sequences."
    assert data["member_question"] == "What is the current strategy?"
    assert "depends on the coloring" in data["notes"][0]["claim"]
    return {"reply": "Try the induction step first."}, model, 1.25

oq.run_ai = answer
print(json.dumps(run.chat({"task_id": ${task.id}, "retry": True})))`;
  const { stdout } = await python('python3', ['-c', py], { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', OQ_CONFIG_DIR: app.dir, OQ_URL: app.base, OQ_KEY: key.token } });
  const chat = JSON.parse(stdout);
  assert.equal(chat.pending_id, null);
  assert.deepEqual(chat.messages.map(x => x.speaker), ['You', 'Main agent']);
  const path = `/api/conversations/${chat.conversation_id}`;
  const thread = (await app.call(owner, 'GET', `${path}?text=1`)).data;
  assert.equal(thread.visibility, 'chosen');
  assert.deepEqual(thread.messages.map(x => [x.body_text, x.author_kind, x.author_model]), [
    ['What is the current strategy?', 'human', null], ['Try the induction step first.', 'agent', 'gpt-6.2-sol'],
  ]);
  assert.equal(thread.messages[1].ai_generation_ms, 1250);
  const inbox = (await app.call(owner, 'GET', `/api/projects/${pid}/conversations`)).data.conversations;
  assert.ok(inbox.some(x => x.id === chat.conversation_id));
  assert.equal((await app.call(other, 'GET', path)).status, 403);
  assert.ok(!(await app.call(other, 'GET', `/api/projects/${pid}/conversations`)).data.conversations.some(x => x.id === chat.conversation_id));
  assert.equal((await app.call(key, 'POST', mailPath, { kind: 'reply', text: 'Duplicate', question_id: chat.messages[0].id, ai_model: 'gpt-6.2-sol' })).status, 409);
});
