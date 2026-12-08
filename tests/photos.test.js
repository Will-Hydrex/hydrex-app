'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createPhotoStore } = require('../public/photos.js');

function fakeDb() {
  const m = new Map();
  return { m, put: async (r) => { m.set(r.id, r); }, delete: async (id) => { m.delete(id); }, getAll: async () => [...m.values()] };
}
function fakeApi() {
  const api = { uploads: [], inserts: [], offline: false, uploadError: null, insertError: null,
    async uploadFile(bucket, path, blob) {
      if (api.offline) { const e = new Error('No signal'); e.code = 'offline'; throw e; }
      if (api.uploadError) throw api.uploadError;
      api.uploads.push({ bucket, path, blob });
    },
    async insert(table, row) {
      if (api.insertError) throw api.insertError;
      api.inserts.push({ table, row });
    } };
  return api;
}
let n = 0;
const make = (db, api, ready) => createPhotoStore({ db, api, sheets: { onServerById: () => ready.value }, newId: () => 'p' + (++n) });
const blob = { size: 1234, type: 'image/jpeg' };

test('a photo is kept on the phone and counted as waiting', async () => {
  const db = fakeDb(); const ready = { value: false };
  const s = make(db, fakeApi(), ready);
  const rec = await s.add('sheet1', blob);
  assert.strictEqual(s.pending(), 1);
  assert.strictEqual(s.queuedFor('sheet1').length, 1);
  assert.ok(db.m.has(rec.id));
});

test('queued photos survive the app being closed and reopened', async () => {
  const db = fakeDb(); const ready = { value: false };
  await make(db, fakeApi(), ready).add('sheet1', blob);
  const again = make(db, fakeApi(), ready);
  await again.ready;
  assert.strictEqual(again.pending(), 1);
});

test('a photo waits until its job sheet has reached the server', async () => {
  const api = fakeApi(); const ready = { value: false };
  const s = make(fakeDb(), api, ready);
  await s.add('sheet1', blob);
  await s.sync();
  assert.strictEqual(api.uploads.length, 0);
  ready.value = true;
  const r = await s.sync();
  assert.strictEqual(api.uploads.length, 1);
  assert.match(api.uploads[0].path, /^sheet1\/p\d+\.jpg$/);
  assert.strictEqual(api.uploads[0].bucket, 'job-photos');
  assert.strictEqual(api.inserts[0].table, 'job_sheet_photos');
  assert.strictEqual(api.inserts[0].row.sheet_id, 'sheet1');
  assert.strictEqual(r.changed, true);
  assert.strictEqual(s.pending(), 0);
});

test('with no signal the photo stays queued and is sent later', async () => {
  const api = fakeApi(); const db = fakeDb(); const ready = { value: true };
  const s = make(db, api, ready);
  await s.add('sheet1', blob);
  api.offline = true;
  const r = await s.sync();
  assert.strictEqual(r.offline, true);
  assert.strictEqual(s.pending(), 1);
  assert.strictEqual(db.m.size, 1);
  api.offline = false;
  await s.sync();
  assert.strictEqual(s.pending(), 0);
  assert.strictEqual(db.m.size, 0);
});

test('a photo that an earlier try already recorded counts as sent', async () => {
  const api = fakeApi(); const ready = { value: true };
  const e = new Error('dup'); e.code = 'duplicate'; api.insertError = e;
  const s = make(fakeDb(), api, ready);
  await s.add('sheet1', blob);
  await s.sync();
  assert.strictEqual(s.pending(), 0);
});

test('a refused photo is marked and not retried', async () => {
  const api = fakeApi(); const ready = { value: true };
  const e = new Error('Not allowed'); e.code = 'denied'; api.uploadError = e;
  const s = make(fakeDb(), api, ready);
  await s.add('sheet1', blob);
  await s.sync();
  assert.strictEqual(s.pending(), 0);
  assert.strictEqual(s.queuedFor('sheet1')[0].error, 'Not allowed');
  api.uploadError = null;
  await s.sync();
  assert.strictEqual(api.uploads.length, 0);
});

test('a photo not yet uploaded can be taken off the phone', async () => {
  const db = fakeDb(); const ready = { value: false };
  const s = make(db, fakeApi(), ready);
  const rec = await s.add('sheet1', blob);
  await s.removeQueued(rec.id);
  assert.strictEqual(s.pending(), 0);
  assert.strictEqual(db.m.size, 0);
});

test('removing a sent photo deletes the file and then its record', async () => {
  const api = fakeApi(); const calls = [];
  api.removeFile = async (b, p) => { calls.push('file:' + b + '/' + p); };
  api.remove = async (t, id) => { calls.push('record:' + t + '/' + id); };
  const s = make(fakeDb(), api, { value: true });
  await s.removeSent({ id: 'r1', storage_path: 'sheet1/r1.jpg' });
  assert.deepStrictEqual(calls, ['file:job-photos/sheet1/r1.jpg', 'record:job_sheet_photos/r1']);
});

test('if the file cannot be removed the record is kept and the error is shown', async () => {
  const api = fakeApi(); const calls = [];
  api.removeFile = async () => { throw new Error('No signal'); };
  api.remove = async () => { calls.push('record'); };
  const s = make(fakeDb(), api, { value: true });
  await assert.rejects(() => s.removeSent({ id: 'r1', storage_path: 'x' }), /No signal/);
  assert.deepStrictEqual(calls, []);
});
