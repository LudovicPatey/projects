// "Seen" under one's last message, in the live chat and in Mail, and editing a live chat message. A member asked for both
// (3 December 2026): in a group, the list of who saw it opens on demand.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { lastOwn, seenBy, seenLine } from '../public/assets/js/seen-model.js';

const ANN = '0000-0002-1825-0097'; const BOB = '0000-0001-5109-3700'; const CAL = '0000-0002-1694-233X';
let app; let ann; let bob; let cal; let pid; let key;
const chat = (who, q) => app.call(who, 'GET', `/api/projects/${pid}/chat?${q}`);
const say = (who, text, room = 'project') => app.call(who, 'POST', `/api/projects/${pid}/chat`, { room, text });

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN); bob = await app.signIn(BOB); cal = await app.signIn(CAL);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Seen', question_html: '<p>Q</p>' })).data.id;
  for (const o of [BOB, CAL]) await app.call(ann, 'POST', `/api/projects/${pid}/members`, { orcid: o });
  key = { token: (await app.call(ann, 'POST', '/api/me/keys', { name: 'k' })).data.token };
});
after(() => app?.stop());

test('the line under one\'s last message: Seen or Sent in a direct chat, who saw it in a group', () => {
  const msgs = [{ id: 1, mine: true }, { id: 2, mine: false }, { id: 3, mine: true }, { id: 4, mine: true, deleted: true }];
  const last = lastOwn(msgs, (m) => m.mine);
  assert.equal(last.id, 3, 'the last of one\'s own, not removed');
  const readers = [{ name: 'Bob', last_read_id: 3 }, { name: 'Cal', last_read_id: 2 }, { name: 'Dan', last_read_id: 9 }];
  assert.deepEqual(seenBy(last, readers), ['Bob', 'Dan']);
  assert.deepEqual(seenLine(['Bob'], 1, true), { text: 'Seen', title: 'Bob has seen it', names: ['Bob'], all: true });
  assert.equal(seenLine([], 1, true).text, 'Sent');
  assert.equal(seenLine(['Bob', 'Dan'], 3, false).text, 'Seen by Bob, Dan');
  assert.equal(seenLine(['Bob', 'Dan', 'Eve'], 5, false).text, 'Seen by Bob, Dan and 1 more');
  assert.equal(seenLine(['Bob', 'Dan', 'Eve'], 3, false).text, 'Seen by everyone');
  assert.equal(seenLine(['Bob', 'Dan', 'Eve'], 5, false).title, 'Seen by Bob, Dan, Eve', 'the overlay lists everyone');
  // Mail: seen when they opened the conversation after the message.
  const mail = { id: 7, created_at: '2026-12-03 10:00:00' };
  assert.deepEqual(seenBy(mail, [{ name: 'Bob', seen_at: '2026-12-03 10:05:00' }, { name: 'Cal', seen_at: '2026-12-03 09:00:00' }, { name: 'Dan', seen_at: null }]), ['Bob']);
});

test('the live chat says how far each other member has read', async () => {
  const id = (await say(ann, 'First')).data.message.id;
  let d = (await chat(ann, 'room=project')).data;
  assert.deepEqual(d.readers, [], 'nobody else has opened the room yet');
  await chat(bob, 'room=project&read=1');
  d = (await chat(ann, 'room=project')).data;
  assert.deepEqual(d.readers.map((x) => [x.name.length > 0, x.user_id, x.last_read_id]), [[true, bob.id, id]]);
  assert.ok(!d.readers.some((x) => x.user_id === ann.id), 'never oneself');
  // A direct chat: the other member only.
  const room = `dm:${Math.min(ann.id, cal.id)}:${Math.max(ann.id, cal.id)}`;
  const dm = (await say(ann, 'Hi Cal', room)).data.message.id;
  assert.deepEqual((await chat(ann, `room=${room}`)).data.readers, []);
  await chat(cal, `room=${room}&read=1`);
  assert.deepEqual((await chat(ann, `room=${room}`)).data.readers.map((x) => [x.user_id, x.last_read_id]), [[cal.id, dm]]);
  assert.equal((await chat(bob, `room=${room}`)).status, 403, 'and nobody else');
});

test('one\'s own chat message can be edited, by its author only; the others see it changed, marked as edited', async () => {
  const m = (await say(ann, 'A typo $x^3$')).data.message;
  assert.equal(m.text, 'A typo $x^3$', 'the author gets the text to edit');
  const since = (await chat(bob, 'room=project&read=1')).data.now;
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await app.call(bob, 'PATCH', `/api/chat/${m.id}`, { text: 'Not mine' })).status, 403, 'not another member');
  assert.equal((await app.call(key, 'PATCH', `/api/chat/${m.id}`, { text: 'AI' })).status, 403, 'not an AI client');
  assert.equal((await app.call(ann, 'PATCH', `/api/chat/${m.id}`, { text: '  ' })).status, 422, 'not empty: remove it instead');
  const e = await app.call(ann, 'PATCH', `/api/chat/${m.id}`, { text: 'Fixed $x^2$ @{user:' + cal.id + '}' });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  assert.match(e.data.message.body_html, /Fixed \$x\^2\$/); assert.ok(e.data.message.edited_at);
  const seenByBob = (await chat(bob, `room=project&after=${m.id}&since=${encodeURIComponent(since)}`)).data;
  assert.deepEqual(seenByBob.changed.map((x) => [x.id, !!x.edited_at, x.text]), [[m.id, true, null]], 'a poll brings the change; only the author gets the text');
  const notes = (await app.call(cal, 'GET', `/api/notifications?project=${pid}`)).data;
  assert.ok(JSON.stringify(notes).includes('chat'), 'someone named by the edit is told');
  await app.call(ann, 'DELETE', `/api/chat/${m.id}`);
  assert.equal((await app.call(ann, 'PATCH', `/api/chat/${m.id}`, { text: 'Back' })).status, 404, 'a removed message stays removed');
});

test('Mail says who opened the conversation after one\'s message; marking it unread does not take that back', async () => {
  const c = (await app.call(ann, 'POST', `/api/projects/${pid}/conversations`, { subject: 'Plan', body_html: '<p>Shall we?</p>', participant_ids: [bob.id, cal.id] })).data.id;
  let d = (await app.call(ann, 'GET', `/api/conversations/${c}`)).data;
  assert.deepEqual(d.seen, [], 'nobody else has opened it');
  await new Promise((r) => setTimeout(r, 1100));
  await app.call(bob, 'GET', `/api/conversations/${c}`);
  d = (await app.call(ann, 'GET', `/api/conversations/${c}`)).data;
  assert.deepEqual(d.seen.map((x) => x.user_id), [bob.id]);
  assert.ok(d.seen[0].seen_at >= d.messages[0].created_at);
  await app.call(bob, 'PATCH', `/api/conversations/${c}/flags`, { unread: true });
  assert.deepEqual((await app.call(ann, 'GET', `/api/conversations/${c}`)).data.seen.map((x) => x.user_id), [bob.id], 'still seen');
  await app.call(key, 'GET', `/api/conversations/${c}`);
  assert.ok(!(await app.call(bob, 'GET', `/api/conversations/${c}`)).data.seen.some((x) => x.user_id === ann.id && x.seen_at > d.seen[0].seen_at), 'an AI client reading for Ann does not make it seen');
});
