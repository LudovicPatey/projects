// Who is online: a member whose tab showed the site in the last two minutes, unless they hide it on their profile. An AI client or a
// tab in the background does not count, and only members of the project are listed.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './harness.mjs';

const ANN = '0000-0002-1825-0097'; const BOB = '0000-0001-5109-3700'; const EVE = '0000-0002-1694-233X';
let app; let ann; let bob; let eve; let pid;
const counters = (who, extra = '') => app.call(who, 'GET', `/api/counters?project=${pid}${extra}`);
const online = async (who = ann) => (await counters(who, '&away=1')).data.online.slice().sort();

before(async () => {
  app = await startApp(); ann = await app.signIn(ANN); bob = await app.signIn(BOB); eve = await app.signIn(EVE);
  pid = (await app.call(ann, 'POST', '/api/projects', { title: 'Presence', question_html: '<p>Q</p>' })).data.id;
  await app.call(ann, 'POST', `/api/projects/${pid}/members`, { orcid: BOB });
});
after(() => app?.stop());

test('a member with the site in front is online; a tab in the background, an AI client or a stranger is not', async () => {
  assert.deepEqual(await online(), [], 'nobody has reported yet');
  await counters(ann);
  assert.deepEqual(await online(), [ann.id]);
  await counters(bob, '&away=1');
  assert.deepEqual(await online(), [ann.id], 'a tab in the background does not count');
  const key = { token: (await app.call(bob, 'POST', '/api/me/keys', { name: 'k' })).data.token };
  await app.call(key, 'GET', `/api/counters?project=${pid}`);
  assert.deepEqual(await online(), [ann.id], 'nor an AI client with their key');
  await counters(bob);
  assert.deepEqual(await online(), [ann.id, bob.id].sort());
  await counters(eve);
  assert.deepEqual(await online(), [ann.id, bob.id].sort(), 'someone outside the project is never listed');
  assert.deepEqual((await counters(eve)).data.online, [], 'and a stranger sees no one');
  const d = (await app.call(ann, 'GET', `/api/projects/${pid}`)).data;
  const members = d.members || d.project.members;
  assert.equal(+members.find((m) => m.id === bob.id).online, 1, 'the member list says so before the first poll');
});

test('a member who hides it never appears online, and their last visit is not kept', async () => {
  assert.equal((await app.call(bob, 'GET', '/api/me')).data.show_online, true, 'shown by default');
  assert.equal((await app.call(bob, 'PATCH', '/api/me', { show_online: false })).status, 200);
  assert.equal((await app.call(bob, 'GET', '/api/me')).data.show_online, false);
  assert.ok(!(await online()).includes(bob.id), 'hidden at once');
  await counters(bob);
  assert.ok(!(await online()).includes(bob.id), 'even while using the site');
  await app.call(bob, 'PATCH', '/api/me', { show_online: true });
  await counters(bob);
  assert.ok((await online()).includes(bob.id), 'shown again once turned back on');
});
