// "Seen" under one's last message, in the live chat and in Mail, and editing a live chat message. A member asked for both
// (3 December 2026): in a group, the list of who saw it opens on demand.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';
import { lastOwn, seenBy, seenLine } from '../public/assets/js/seen-model.js';

const ANN = '0000-0002-1825-0097'; const BOB = '0000-0001-5109-3700'; const CAL = '0000-0002-1694-233X';
let app; let ann; let bob; let cal; let pid; let key;
const chat = (who, q) => app.call(who, 'GET', `/api/projects/${pid}/chat?${q}`);
const sql = (q) => execFileSync('php', ['-r', `$p = new PDO('sqlite:' . $argv[1]); $p->exec($argv[2]);`, path.join(app.dir, 'storage/t.sqlite'), q]);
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
  const since = (await chat(bob, 'room=project&read=1')).data.now; // no wait: a change in that very second comes too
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

// Audit of 3 December: sending a message marked as read everything before it, a message of another member that had arrived since
// the last poll included, which then never counted as unread and showed as seen.
test('sending a message does not mark as read the messages one has not fetched', async () => {
  const room = 'dm:' + Math.min(ann.id, cal.id) + ':' + Math.max(ann.id, cal.id);
  const one = (await say(ann, 'one', room)).data.message.id;
  await chat(cal, `room=${room}&read=1`);
  const two = (await say(ann, 'two', room)).data.message.id;
  await say(cal, 'three', room);
  const rooms = (await chat(cal, 'room=project')).data.rooms;
  assert.equal(rooms.find((r) => r.room === room).unread, 1, '"two" still waits for Cal');
  assert.deepEqual((await chat(ann, `room=${room}`)).data.readers.map((x) => x.last_read_id), [one], 'and Ann does not see it as seen');
  await chat(cal, `room=${room}&after=${one}&read=1`);
  assert.ok((await chat(ann, `room=${room}`)).data.readers[0].last_read_id > two);
  await chat(cal, `room=${room}&before=${two}&read=1`);
  assert.ok((await chat(ann, `room=${room}`)).data.readers[0].last_read_id > two, 'reading older messages never takes a read back');
});

// Audit of 3 December: a poll asked for changes strictly after the time of the previous poll, to the second, so an edit or a removal
// in that same second was never shown.
test('an edit or a removal in the very second of the previous poll still reaches the next poll', async () => {
  const a = (await say(ann, 'to edit')).data.message.id;
  const b = (await say(ann, 'to remove')).data.message.id;
  const since = (await chat(bob, 'room=project&read=1')).data.now;
  sql(`UPDATE chat_messages SET body_html = '<p>edited</p>', edited_at = '${since}' WHERE id = ${a}`);
  sql(`UPDATE chat_messages SET deleted_at = '${since}' WHERE id = ${b}`);
  const next = (await chat(bob, `room=project&after=${b}&since=${encodeURIComponent(since)}&read=1`)).data;
  const ids = next.changed.map((x) => x.id);
  assert.ok(ids.includes(a) && ids.includes(b), JSON.stringify(ids));
  assert.ok(next.changed.find((x) => x.id === b).deleted);
  const again = (await chat(bob, `room=project&after=${b}&since=${encodeURIComponent(next.now)}&read=1`)).data;
  assert.equal(new Set(again.changed.map((x) => x.id)).size, again.changed.length, 'a change may come again, once per poll; the panel merges it by id');
});

// Audit of 3 December: Mail compared the second a member opened a conversation with the second of each message, so a message sent
// in the very second they opened it, after their fetch, showed as seen.
test('Mail counts as seen only the messages a member actually fetched', async () => {
  const c = (await app.call(ann, 'POST', `/api/projects/${pid}/conversations`, { subject: 'Same second', body_html: '<p>First</p>', participant_ids: [bob.id] })).data.id;
  await app.call(bob, 'GET', `/api/conversations/${c}`);
  const second = (await app.call(ann, 'POST', `/api/conversations/${c}/messages`, { body_html: '<p>Second</p>' })).data.id;
  // The second message carries the very second Bob opened the conversation in.
  sql(`UPDATE messages SET created_at = (SELECT seen_at FROM conversation_participants WHERE conversation_id = ${c} AND user_id = ${bob.id}) WHERE id = ${second}`);
  let d = (await app.call(ann, 'GET', `/api/conversations/${c}`)).data;
  const [first, last] = d.messages;
  assert.deepEqual(seenBy(first, d.seen), [`U${BOB.slice(-4)}`], 'the first was fetched');
  assert.deepEqual(seenBy(last, d.seen), [], 'the second was not');
  await app.call(key, 'GET', `/api/conversations/${c}`);
  await app.call(bob, 'PATCH', `/api/conversations/${c}/flags`, { unread: true });
  d = (await app.call(ann, 'GET', `/api/conversations/${c}`)).data;
  assert.deepEqual(seenBy(d.messages[0], d.seen).length, 1, 'marking it unread keeps what was seen');
  await app.call(bob, 'GET', `/api/conversations/${c}`);
  d = (await app.call(ann, 'GET', `/api/conversations/${c}`)).data;
  assert.deepEqual(seenBy(d.messages[1], d.seen).length, 1, 'seen once Bob opened it again');
  // A conversation read before receipts named messages has only a time: equal to a message's, it is not taken as seen.
  assert.deepEqual(seenBy({ id: 5, created_at: '2026-12-03 10:00:00' }, [{ name: 'Old', seen_at: '2026-12-03 10:00:00' }]), []);
  assert.deepEqual(seenBy({ id: 5, created_at: '2026-12-03 10:00:00' }, [{ name: 'Old', seen_at: '2026-12-03 10:00:01' }]), ['Old']);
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
  // Ann's own time before and after: compared with Bob's, this failed whenever a second passed between their two readings.
  const annSeen = async () => (await app.call(bob, 'GET', `/api/conversations/${c}`)).data.seen.find((x) => x.user_id === ann.id)?.seen_at;
  const before = await annSeen();
  assert.ok(before, 'Ann opened it herself');
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await app.call(key, 'GET', `/api/conversations/${c}`)).status, 200);
  assert.equal(await annSeen(), before, 'an AI client reading for Ann does not make it seen');
});
