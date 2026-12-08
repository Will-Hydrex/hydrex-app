'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../public/schedule.js');

test('Auckland summer time is 13 hours ahead of UTC', () => {
  assert.strictEqual(S.toInstant('2026-12-08', '07:00').toISOString(), '2026-12-07T18:00:00.000Z');
});

test('Auckland winter time is 12 hours ahead of UTC', () => {
  assert.strictEqual(S.toInstant('2026-07-01', '07:00').toISOString(), '2026-06-30T19:00:00.000Z');
});

test('daylight saving changes: 27/09/2026 starts it, 04/04/2027 ends it', () => {
  assert.strictEqual(S.toInstant('2026-09-26', '12:00').toISOString(), '2026-09-26T00:00:00.000Z');
  assert.strictEqual(S.toInstant('2026-09-28', '12:00').toISOString(), '2026-09-27T23:00:00.000Z');
  assert.strictEqual(S.toInstant('2027-04-03', '12:00').toISOString(), '2027-04-02T23:00:00.000Z');
  assert.strictEqual(S.toInstant('2027-04-05', '12:00').toISOString(), '2027-04-05T00:00:00.000Z');
});

test('a saved time reads back as the same Auckland date and time', () => {
  const iso = S.toInstant('2026-12-08', '23:30').toISOString();
  assert.strictEqual(S.dateOf(iso), '2026-12-08');
  assert.strictEqual(S.timeOf(iso), '23:30');
});

test('dates: add days across a month end, count days, show dd/mm/yyyy', () => {
  assert.strictEqual(S.addDays('2026-12-30', 3), '2027-01-02');
  assert.strictEqual(S.daysBetween('2026-12-08', '2026-12-10'), 2);
  assert.strictEqual(S.showDate('2026-12-08'), '08/12/2026');
});

const job = (firstDay, lastDay, start, end) => ({ firstDay, lastDay, start, end, allDay: false });

test('same day overlap and touching times', () => {
  assert.ok(S.overlaps(job('2026-12-08', '2026-12-08', '07:00', '12:00'), job('2026-12-08', '2026-12-08', '11:00', '15:00')));
  assert.ok(!S.overlaps(job('2026-12-08', '2026-12-08', '07:00', '12:00'), job('2026-12-08', '2026-12-08', '12:00', '15:00')));
});

test('a multi-day job only blocks its working hours each day', () => {
  const twoDay = job('2026-12-08', '2026-12-09', '07:00', '12:00');
  assert.ok(!S.overlaps(twoDay, job('2026-12-08', '2026-12-08', '13:00', '16:00')));
  assert.ok(S.overlaps(twoDay, job('2026-12-09', '2026-12-09', '08:00', '09:00')));
});

test('all day downtime blocks every hour on its days', () => {
  const down = { firstDay: '2026-12-09', lastDay: '2026-12-10', allDay: true };
  assert.ok(S.overlaps(job('2026-12-10', '2026-12-10', '16:00', '17:00'), down));
  assert.ok(!S.overlaps(job('2026-12-11', '2026-12-11', '07:00', '17:00'), down));
});

test('rows saved in the database are read back correctly, including all day downtime', () => {
  const row = {
    all_day: true,
    start_at: S.toInstant('2026-12-09', '00:00').toISOString(),
    end_at: S.toInstant('2026-12-11', '00:00').toISOString(),
  };
  const r = S.fromRow(row);
  assert.strictEqual(r.firstDay, '2026-12-09');
  assert.strictEqual(r.lastDay, '2026-12-10');
});

test('findClashes words each clash and ignores cancelled jobs and the job being edited', () => {
  const names = { t1: 'HDX001' };
  const booking = (id, job_id, status) => ({
    id, job_id, truck_id: 't1', jobs: { client_name: 'Fulton Hogan', status },
    start_at: S.toInstant('2026-12-08', '07:00').toISOString(), end_at: S.toInstant('2026-12-08', '12:00').toISOString(),
  });
  const candidate = job('2026-12-08', '2026-12-08', '10:00', '14:00');
  const found = S.findClashes(candidate, ['t1'], [booking('b1', 'j1', 'booked')], [], names, null);
  assert.deepStrictEqual(found, ['HDX001 is already on Fulton Hogan, 08/12/2026, 07:00 to 12:00.']);
  assert.strictEqual(S.findClashes(candidate, ['t1'], [booking('b1', 'j1', 'cancelled')], [], names, null).length, 0);
  assert.strictEqual(S.findClashes(candidate, ['t1'], [booking('b1', 'j1', 'booked')], [], names, 'j1').length, 0);
  const down = { truck_id: 't1', reason: 'cof_inspection', all_day: true,
    start_at: S.toInstant('2026-12-08', '00:00').toISOString(), end_at: S.toInstant('2026-12-09', '00:00').toISOString() };
  assert.deepStrictEqual(S.findClashes(candidate, ['t1'], [], [down], names, null),
    ['HDX001 is down for COF inspection (08/12/2026, all day).']);
});
