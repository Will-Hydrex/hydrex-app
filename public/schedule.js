'use strict';
// Dates, times and overlap checks. All times are Pacific/Auckland, including daylight saving.
// A booking that runs over several days uses the same start and finish time each day,
// so a truck is only "busy" during those hours on each of those days.
(function (root) {
  const TZ = 'Pacific/Auckland';
  const DAY = 86400000;
  const fmt = new Intl.DateTimeFormat('en-NZ', {
    timeZone: TZ, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });

  // Auckland's date and time for a moment in time.
  function parts(ms) {
    const o = {};
    fmt.formatToParts(new Date(ms)).forEach((p) => { o[p.type] = p.value; });
    return { date: o.year + '-' + o.month + '-' + o.day, time: o.hour + ':' + o.minute, secs: Number(o.second) };
  }

  function offsetMs(utcMs) {
    const p = parts(utcMs);
    const [y, m, d] = p.date.split('-').map(Number);
    const [h, mi] = p.time.split(':').map(Number);
    return Date.UTC(y, m - 1, d, h, mi, p.secs) - utcMs;
  }

  // The moment in time for an Auckland date ('2026-12-08') and time ('07:00').
  function toInstant(date, time) {
    const [y, m, d] = date.split('-').map(Number);
    const [h, mi] = (time || '00:00').split(':').map(Number);
    const wall = Date.UTC(y, m - 1, d, h, mi);
    let guess = wall - offsetMs(wall);
    const second = wall - offsetMs(guess);
    if (second !== guess) guess = second;
    return new Date(guess);
  }

  function addDays(date, n) {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  }

  function daysBetween(a, b) {
    const [y1, m1, d1] = a.split('-').map(Number);
    const [y2, m2, d2] = b.split('-').map(Number);
    return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY);
  }

  const dateOf = (iso) => parts(new Date(iso).getTime()).date;
  const timeOf = (iso) => parts(new Date(iso).getTime()).time;

  // 2026-12-08 -> 08/12/2026
  function showDate(date) {
    const [y, m, d] = date.split('-');
    return d + '/' + m + '/' + y;
  }

  // One window per day: [start, end) in milliseconds.
  function windows(item) {
    const out = [];
    const n = daysBetween(item.firstDay, item.lastDay);
    for (let i = 0; i <= n; i += 1) {
      const day = addDays(item.firstDay, i);
      if (item.allDay) out.push({ day, from: toInstant(day, '00:00').getTime(), to: toInstant(addDays(day, 1), '00:00').getTime() });
      else out.push({ day, from: toInstant(day, item.start).getTime(), to: toInstant(day, item.end).getTime() });
    }
    return out;
  }

  // Turns a saved booking or downtime row into the same shape as the form.
  function fromRow(row) {
    const allDay = row.all_day === true;
    const lastInstant = allDay ? new Date(new Date(row.end_at).getTime() - 1).toISOString() : row.end_at;
    return {
      firstDay: dateOf(row.start_at),
      lastDay: dateOf(lastInstant),
      start: timeOf(row.start_at),
      end: timeOf(row.end_at),
      allDay,
    };
  }

  function overlaps(a, b) {
    const wb = windows(b);
    return windows(a).some((x) => wb.some((y) => x.day === y.day && x.from < y.to && y.from < x.to));
  }

  const REASONS = { maintenance: 'Maintenance', repair: 'Repair', cof_inspection: 'COF inspection', other: 'Other' };

  // What the new booking clashes with. 'bookings' and 'downtime' are saved rows for the chosen trucks.
  // truckNames maps truck id to its name. Cancelled jobs and the job being edited are ignored.
  function findClashes(candidate, trucks, bookings, downtime, truckNames, ignoreJobId) {
    const out = [];
    bookings.forEach((b) => {
      const job = b.jobs || {};
      if (job.status === 'cancelled' || (ignoreJobId && b.job_id === ignoreJobId)) return;
      if (!trucks.includes(b.truck_id)) return;
      const row = fromRow(b);
      if (!overlaps(candidate, row)) return;
      out.push(
        (truckNames[b.truck_id] || 'That truck') + ' is already on ' + (job.client_name || 'another job') + ', ' +
        showDate(row.firstDay) + (row.lastDay !== row.firstDay ? ' to ' + showDate(row.lastDay) : '') +
        ', ' + row.start + ' to ' + row.end + '.'
      );
    });
    downtime.forEach((d) => {
      if (!trucks.includes(d.truck_id)) return;
      const row = fromRow(d);
      if (!overlaps(candidate, row)) return;
      out.push(
        (truckNames[d.truck_id] || 'That truck') + ' is down for ' + (REASONS[d.reason] || d.reason) + ' (' +
        showDate(row.firstDay) + (row.lastDay !== row.firstDay ? ' to ' + showDate(row.lastDay) : '') +
        (row.allDay ? ', all day' : ', ' + row.start + ' to ' + row.end) + ').'
      );
    });
    return out;
  }


  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const weekday = (date) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
  const dayName = (date) => DAY_NAMES[weekday(date)];
  // The Monday of the week that holds this date.
  const mondayOf = (date) => addDays(date, -((weekday(date) + 6) % 7));
  // "Mon 14/12/2026"
  const showDay = (date) => dayName(date) + ' ' + showDate(date);

  // Lays one Monday-to-Sunday week out for the truck by day view.
  // bookings need jobs.status; cancelled jobs are left out. Returns the 7 days of each truck.
  function buildWeek(monday, truckIds, bookings, downtime) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    const byTruck = {};
    const clashes = [];
    truckIds.forEach((id) => {
      byTruck[id] = days.map((day) => {
        const chips = [];
        const downs = [];
        bookings.forEach((b) => {
          if (b.truck_id !== id || (b.jobs && b.jobs.status === 'cancelled')) return;
          const r = fromRow(b);
          if (day >= r.firstDay && day <= r.lastDay) chips.push({ row: b, start: r.start, end: r.end, clash: false });
        });
        downtime.forEach((d) => {
          if (d.truck_id !== id) return;
          const r = fromRow(d);
          if (day >= r.firstDay && day <= r.lastDay) downs.push({ row: d, start: r.start, end: r.end, allDay: r.allDay });
        });
        chips.sort((a, b) => a.start.localeCompare(b.start));
        chips.forEach((a) => {
          const hitsJob = chips.some((b) => b !== a && a.start < b.end && b.start < a.end);
          const hitsDown = downs.some((d) => d.allDay || (a.start < d.end && d.start < a.end));
          if (hitsJob || hitsDown) a.clash = true;
        });
        const clash = chips.some((c) => c.clash);
        if (clash) clashes.push({ truckId: id, day });
        return { day, chips, downs, clash, free: !chips.length && !downs.length };
      });
    });
    return { days, byTruck, clashes };
  }

  // Bookings and other downtime in the way of a new truck downtime, worded for the office.
  function inTheWayOfDowntime(candidate, truckId, bookings, downtime, ignoreDowntimeId) {
    const out = [];
    bookings.forEach((b) => {
      if (b.truck_id !== truckId || (b.jobs && b.jobs.status === 'cancelled')) return;
      const r = fromRow(b);
      if (!overlaps(candidate, r)) return;
      out.push((b.jobs && b.jobs.client_name || 'A job') + ' is booked ' + showDate(r.firstDay) +
        (r.lastDay !== r.firstDay ? ' to ' + showDate(r.lastDay) : '') + ', ' + r.start + ' to ' + r.end + '.');
    });
    downtime.forEach((d) => {
      if (d.truck_id !== truckId || d.id === ignoreDowntimeId) return;
      const r = fromRow(d);
      if (!overlaps(candidate, r)) return;
      out.push('Already down for ' + (REASONS[d.reason] || d.reason) + ' (' + showDate(r.firstDay) +
        (r.lastDay !== r.firstDay ? ' to ' + showDate(r.lastDay) : '') + ').');
    });
    return out;
  }

  const api = { REASONS, DAY_NAMES, dayName, mondayOf, showDay, buildWeek, inTheWayOfDowntime, TZ, toInstant, addDays, daysBetween, dateOf, timeOf, showDate, windows, fromRow, overlaps, findClashes, today: () => parts(Date.now()).date };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HydrexSchedule = api;
})(typeof window !== 'undefined' ? window : globalThis);
