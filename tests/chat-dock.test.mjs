// The live chat panel's requests, run with the real ChatDock methods and answers resolved in a chosen order (audit of 3 December):
// a message sent between two polls hid the one a member had sent just before it; a room opened late showed another room's messages.
import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.Vue = { reactive: (x) => x, ref: (x) => ({ value: x }), computed: (f) => ({ get value() { return f(); } }), watch() {}, nextTick: (f) => f && f() };
globalThis.window = globalThis; globalThis.addEventListener = () => {};
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
globalThis.document = { addEventListener() {}, removeEventListener() {}, hidden: false, visibilityState: 'visible', querySelector() { return null; } };
globalThis.location = { hash: '' };
const { ChatDock } = await import('../public/assets/js/chat.js');
const { api } = await import('../public/assets/js/api.js');
const { store } = await import('../public/assets/js/store.js');

// A ChatDock as Vue would make it, without drawing it: its data, methods and computed values on one object.
const dock = () => {
  const vm = ChatDock.data();
  for (const [k, f] of Object.entries(ChatDock.methods)) vm[k] = typeof f === 'function' ? f.bind(vm) : f;
  for (const [k, f] of Object.entries(ChatDock.computed)) Object.defineProperty(vm, k, { get: f.bind(vm) });
  Object.assign(vm, { $refs: {}, $nextTick: (f) => f && f(), grow() {}, scrollEnd() {}, start() {} });
  return vm;
};
// Each request waits until the test answers it.
let calls = [];
const deferred = (url) => { let resolve; const p = new Promise((r) => { resolve = r; }); calls.push({ url, resolve }); return p; };
api.get = (url) => deferred(url); api.post = (url, body) => deferred(url + ' ' + JSON.stringify(body));
store.project = { id: 1, members: [] }; store.counters = {};
const msg = (id, room = 'project', mine = false) => ({ id, room, mine, author: { id: mine ? 1 : 2, name: 'x', kind: 'human' }, created_at: '2026-12-03 10:00:00', body_html: `m${id}` });
const page = (room, ids, more = {}) => ({ room, messages: ids.map((i) => msg(i, room)), more: false, rooms: [], now: '2026-12-03 10:00:00', changed: [], readers: [], ai_pending: 0, ...more });
const flush = () => new Promise((r) => setTimeout(r, 0));

test('a message sent between two polls does not hide the one before it', async () => {
  calls = []; const vm = dock();
  const shown = vm.show('project'); calls[0].resolve(page('project', [1])); await shown;
  const sent = (vm.text = 'three', vm.send()); calls[1].resolve({ message: msg(3, 'project', true) }); await sent;
  const polled = vm.poll();
  assert.match(calls[2].url, /after=1&/, 'the poll asks for what came after the last message fetched, not the one sent');
  calls[2].resolve(page('project', [2, 3])); await polled;
  assert.deepEqual(vm.messages.map((m) => m.id), [1, 2, 3]);
});

test('polls do not overlap', async () => {
  calls = []; const vm = dock();
  const shown = vm.show('project'); calls[0].resolve(page('project', [1])); await shown;
  const a = vm.poll(); const b = vm.poll();
  assert.equal(calls.length, 2, 'one poll at a time');
  calls[1].resolve(page('project', [2])); await Promise.all([a, b]);
  assert.deepEqual(vm.messages.map((m) => m.id), [1, 2]);
});

test('a room answered late does not fill the room opened after it', async () => {
  calls = []; const vm = dock();
  const a = vm.show('dm:1:2'); const b = vm.show('project');
  calls[1].resolve(page('project', [7, 8], { readers: [{ name: 'B', last_read_id: 8 }] })); await b;
  calls[0].resolve(page('dm:1:2', [3])); await a; await flush();
  assert.equal(vm.room, 'project');
  assert.deepEqual(vm.messages.map((m) => m.id), [7, 8]);
  assert.equal(vm.readers[0].name, 'B');
  const polled = vm.poll(); assert.match(calls[2].url, /room=project&after=8&/); calls[2].resolve(page('project', [])); await polled;
});

test('a late answer after leaving and reopening the same room is dropped', async () => {
  calls = []; const vm = dock();
  const first = vm.show('project'); vm.close();
  const second = vm.show('project'); calls[1].resolve(page('project', [5])); await second;
  calls[0].resolve(page('project', [9])); await first;
  assert.deepEqual(vm.messages.map((m) => m.id), [5]);
});

test('a message sent from a room left meanwhile is not added to the next one, nor clears its draft', async () => {
  calls = []; const vm = dock();
  const shown = vm.show('project'); calls[0].resolve(page('project', [1])); await shown;
  vm.text = 'hello'; const sent = vm.send();
  const other = vm.show('dm:1:2'); calls[2].resolve(page('dm:1:2', [4])); await other;
  vm.text = 'draft for B';
  calls[1].resolve({ message: msg(6, 'project', true) }); await sent;
  assert.deepEqual(vm.messages.map((m) => m.id), [4]);
  assert.equal(vm.text, 'draft for B');
});
