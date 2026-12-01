// The live chat: one room for the whole project and a direct chat for each pair of members. People only; @AI in the room queues an
// answer from the next AI client, posted in the room. Direct chats stay between their two members, and a chat can be copied to Mail.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { groupMessages, COPY_COUNTS, copyDefaults } from '../public/assets/js/chat-model.js';

const ANN = '0000-0002-1825-0097'; const BOB = '0000-0001-5109-3700'; const EVE = '0000-0002-1694-233X';
let app; let ann; let bob; let eve; let pid; let key;
const chat = (who, q = 'room=project') => app.call(who, 'GET', `/api/projects/${pid}/chat?${q}`);
const say = (who, text, room = 'project') => app.call(who, 'POST', `/api/projects/${pid}/chat`, { room, text });
const unread = async (who) => (await app.call(who, 'GET', `/api/counters?project=${pid}&away=1`)).data.chat;

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN); bob = await app.signIn(BOB); eve = await app.signIn(EVE);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Chat', question_html: '<p>Q</p>' })).data.id;
  await app.call(ann, 'POST', `/api/projects/${pid}/members`, { orcid: BOB });
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

test('members talk in the room; the others count it unread until they open it', async () => {
  assert.equal((await say(ann, 'Hello $x^2$')).status, 201);
  assert.equal((await say(ann, '   ')).status, 422, 'not empty');
  assert.equal((await say(ann, 'x'.repeat(4001))).status, 422, 'short: long texts go to Mail');
  assert.equal(await unread(bob), 1);
  assert.equal(await unread(ann), 0, 'one’s own message is read');
  const d = (await chat(bob, 'room=project&read=1')).data;
  assert.equal(d.messages[0].author.name.length > 0, true); assert.match(d.messages[0].body_html, /\$x\^2\$/);
  assert.equal(await unread(bob), 0, 'opened: read');
  const after = (await chat(bob, `room=project&after=${d.messages[0].id}`)).data.messages;
  assert.deepEqual(after, [], 'polling after the last message returns nothing new');
  assert.equal((await chat(eve)).status, 403, 'a stranger cannot read it');
  assert.equal((await say(eve, 'hi')).status, 403);
  assert.equal((await app.call(key, 'GET', `/api/projects/${pid}/chat?room=project`)).status, 403, 'nor an AI client with a personal key');
});

test('a direct chat is open to its two members only, and no AI reads it', async () => {
  const room = `dm:${Math.min(ann.id, bob.id)}:${Math.max(ann.id, bob.id)}`;
  assert.equal((await say(ann, 'Just between us @AI', room)).status, 201);
  assert.equal((await chat(bob, `room=${room}`)).data.messages.length, 1);
  assert.equal((await chat(bob, `room=${room}`)).data.rooms.find((r) => r.room === room).title.length > 0, true);
  await app.call(ann, 'POST', `/api/projects/${pid}/members`, { orcid: EVE });
  assert.equal((await chat(eve, `room=${room}`)).status, 403, 'a third member cannot open it');
  assert.equal((await chat(ann, `room=dm:${bob.id}:${ann.id}`)).status, 422, 'the smaller id first');
  assert.equal((await chat(ann, `room=dm:${bob.id}:999`)).status, 403, 'nor a direct chat of others');
  const tasks = (await app.call(ann, 'GET', `/api/projects/${pid}/ai`)).data;
  assert.ok(!JSON.stringify(tasks).includes('Just between us'), '@AI in a direct chat queues nothing');
  const id = (await chat(ann, `room=${room}`)).data.messages[0].id;
  const refs = (await app.call(eve, 'GET', `/api/projects/${pid}/refs/resolve?keys=chat:${id}`)).data.refs;
  assert.equal(refs[`chat:${id}`].state, 'private', 'a citation of it reveals nothing to others'); assert.equal(refs[`chat:${id}`].excerpt, '');
  assert.ok((await app.call(bob, 'GET', `/api/projects/${pid}/refs/resolve?keys=chat:${id}`)).data.refs[`chat:${id}`], 'but resolves for its members');
});

test('@AI in the room is answered in the room by the next AI client', async () => {
  const r = await say(bob, '@AI what is a Ramanujan graph?');
  assert.equal(r.data.ai, true);
  assert.equal((await chat(ann)).data.ai_pending, 1);
  const t = (await app.call(key, 'POST', '/api/ai/tasks/claim', { client_name: 'c (claude)', ai_model: 'claude-opus-5-5', kinds: ['ask'], project_id: pid })).data.task;
  assert.equal(t.source_type, 'chat');
  assert.match(t.context.thread.at(-1).text, /Ramanujan/, 'the question is the last message of the thread');
  assert.ok(t.context.thread.length >= 2, 'with the room before it');
  assert.equal((await app.call(key, 'POST', `/api/ai/tasks/${t.id}/complete`, { lease: t.lease, ai_model: 'claude-opus-5-5', generation_seconds: 12, reply_text: 'A $d$-regular graph whose nontrivial eigenvalues are at most $2\\sqrt{d-1}$.', summary: 'answered' })).status, 200);
  const last = (await chat(ann)).data.messages.at(-1);
  assert.equal(last.author.kind, 'agent'); assert.equal(last.ai_model, 'claude-opus-5-5'); assert.match(last.body_html, /Ramanujan|regular/);
  assert.equal((await chat(ann)).data.ai_pending, 0);
});

test('one removes only one’s own messages; others see that it was removed', async () => {
  const mine = (await say(bob, 'oops')).data.message;
  assert.equal((await app.call(ann, 'DELETE', `/api/chat/${mine.id}`)).status, 403);
  const before = (await chat(ann)).data.now;
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await app.call(bob, 'DELETE', `/api/chat/${mine.id}`)).status, 200);
  const d = (await chat(ann, `room=project&after=${mine.id}&since=${encodeURIComponent(before)}`)).data;
  assert.deepEqual(d.changed.map((m) => [m.id, m.deleted, m.body_html]), [[mine.id, true, '']], 'a poll learns of the removal');
});

test('a chat copied to Mail becomes a conversation with each message under its author', async () => {
  const r = await app.call(ann, 'POST', `/api/projects/${pid}/chat/to-conversation`, { room: 'project', subject: 'Ramanujan graphs', count: 3 });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.copied, 3);
  const c = (await app.call(bob, 'GET', `/api/conversations/${r.data.conversation_id}`)).data;
  const conv = c.conversation || c;
  assert.equal(conv.subject, 'Ramanujan graphs');
  const msgs = c.messages || conv.messages;
  assert.equal(msgs.length, 3);
  assert.ok(msgs.some((m) => m.author_model === 'claude-opus-5-5'), 'the AI answer keeps its model');
  assert.ok(!msgs.some((m) => /oops/.test(m.body_html)), 'removed messages are not copied');
  const room = `dm:${Math.min(ann.id, bob.id)}:${Math.max(ann.id, bob.id)}`;
  const dm = await app.call(bob, 'POST', `/api/projects/${pid}/chat/to-conversation`, { room, subject: 'Between us' });
  assert.equal((await app.call(eve, 'GET', `/api/conversations/${dm.data.conversation_id}`)).status, 403, 'a direct chat’s copy stays between its two members');
});

test('the panel groups consecutive messages of one author', () => {
  const m = (id, author, at) => ({ id, author: { id: author, kind: 'human' }, created_at: at, mine: false });
  const g = groupMessages([m(1, 1, '2026-01-01 10:00:00'), m(2, 1, '2026-01-01 10:02:00'), m(3, 2, '2026-01-01 10:03:00'), m(4, 2, '2026-01-01 10:20:00')]);
  assert.deepEqual(g.map((x) => x.items.map((i) => i.id)), [[1, 2], [3], [4]]);
});

// Regression: "To Mail" opened with a count the dropdown did not offer (the number of messages loaded), so it showed empty.
test('"To Mail" opens on a count its dropdown offers', () => {
  for (const direct of [true, false]) assert.ok(COPY_COUNTS.includes(copyDefaults(direct, 'Bob').count));
  assert.equal(copyDefaults(true, 'Bob').subject, 'Chat with Bob');
});
