'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createSheetStore } = require('../public/sheets.js');

function memory() {
  const m = {};
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = v; }, removeItem: (k) => { delete m[k]; }, raw: m };
}
function fakeApi() {
  const calls = [];
  const api = { calls, online: true, fail: null,
    async upsert(table, row) {
      calls.push({ table, row });
      if (api.fail) throw api.fail;
      if (!api.online) { const e = new Error('No signal'); e.code = 'offline'; throw e; }
    } };
  return api;
}
let n = 0;
const make = (storage, api) => createSheetStore({ storage, api, newId: () => 'id' + (++n) });

test('a new sheet starts empty and a draft is saved on the phone straight away', () => {
  const storage = memory();
  const s = make(storage, fakeApi());
  assert.strictEqual(s.stateOf('b1', '2026-12-09'), 'fill');
  s.put('b1', '2026-12-09', { arrived: '07:30' });
  assert.strictEqual(s.stateOf('b1', '2026-12-09'), 'draft');
  const again = make(storage, fakeApi());                       // phone restarted
  assert.strictEqual(again.get('b1', '2026-12-09').arrived, '07:30');
});

test('submit checks the required fields and the times', () => {
  const s = make(memory(), fakeApi());
  assert.match(s.submit('b1', 'd'), /Add arrived time/);
  s.put('b1', 'd', { arrived: '10:00', left: '09:00', scope: 'Dug it' });
  assert.match(s.submit('b1', 'd'), /Left time must be after/);
  s.put('b1', 'd', { left: '15:00' });
  assert.strictEqual(s.submit('b1', 'd'), '');
});

test('with no signal the sheet waits, then sends when signal returns', async () => {
  const api = fakeApi(); api.online = false;
  const s = make(memory(), api);
  s.put('b1', 'd', { arrived: '07:00', left: '12:00', scope: 'Done' });
  s.submit('b1', 'd');
  assert.strictEqual(s.stateOf('b1', 'd'), 'queued');
  assert.deepStrictEqual(await s.sync(), { offline: true, pending: 1 });
  api.online = true;
  assert.deepStrictEqual(await s.sync(), { offline: false, pending: 0 });
  assert.strictEqual(s.stateOf('b1', 'd'), 'submitted');
  const sent = api.calls[api.calls.length - 1].row;
  assert.strictEqual(sent.status, 'submitted');
  assert.strictEqual(sent.time_arrived, '07:00');
});

test('a submitted sheet cannot be changed from the phone', () => {
  const s = make(memory(), fakeApi());
  s.put('b1', 'd', { arrived: '07:00', left: '12:00', scope: 'Done' });
  s.submit('b1', 'd');
  s.put('b1', 'd', { scope: 'Changed' });
  assert.strictEqual(s.get('b1', 'd').scope, 'Done');
});

test('typing while a send is in progress is not lost', async () => {
  const api = fakeApi();
  const s = make(memory(), api);
  s.put('b1', 'd', { scope: 'A' });
  const pending = s.sync();
  s.put('b1', 'd', { scope: 'AB' });          // edited before the first send finished
  await pending;
  assert.strictEqual(s.pending(), 1);          // the newer text is still waiting
  await s.sync();
  assert.strictEqual(s.pending(), 0);
  assert.strictEqual(api.calls[api.calls.length - 1].row.scope_completed, 'AB');
});

test('the server copy is used unless this phone has unsent changes', () => {
  const s = make(memory(), fakeApi());
  const server = { id: 'srv', status: 'draft', scope_completed: 'From office', time_arrived: '08:15:00', time_left: null };
  s.adopt('b1', 'd', server);
  assert.strictEqual(s.get('b1', 'd').arrived, '08:15');
  s.put('b1', 'd', { scope: 'Typed here' });
  s.adopt('b1', 'd', { ...server, scope_completed: 'Changed by office' });
  assert.strictEqual(s.get('b1', 'd').scope, 'Typed here');
});

test('a refused sheet is not retried over and over', async () => {
  const api = fakeApi(); api.fail = Object.assign(new Error('You are not allowed to make that change.'), { code: 'denied' });
  const s = make(memory(), api);
  s.put('b1', 'd', { scope: 'x' });
  await s.sync();
  assert.strictEqual(s.pending(), 0);
  assert.match(s.get('b1', 'd').error, /not allowed/);
  const before = api.calls.length;
  await s.sync();
  assert.strictEqual(api.calls.length, before);
});

test('delays or issues is optional and is sent with the sheet', async () => {
  const api = fakeApi();
  const s = createSheetStore({ storage: memory(), api, newId: () => 'id1' });
  s.put('b1', 'd', { arrived: '07:00', left: '12:00', scope: 'Done', delays: '  Truck stuck in mud  ' });
  assert.strictEqual(s.submit('b1', 'd'), '');
  await s.sync();
  assert.strictEqual(api.calls[api.calls.length - 1].row.delays_issues, 'Truck stuck in mud');
  s.put('b2', 'd', { arrived: '07:00', left: '12:00', scope: 'Done' });
  assert.strictEqual(s.submit('b2', 'd'), '');
  await s.sync();
  assert.strictEqual(api.calls[api.calls.length - 1].row.delays_issues, null);
});
