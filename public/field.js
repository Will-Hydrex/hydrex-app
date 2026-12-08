'use strict';
// Screens for field staff: My jobs, a job, its job sheets, Alerts and Past jobs.
// The office user who also drives (Will) sees the same screens under "My jobs".
(function (root) {
  function create(deps) {
    const { api, store, el, flat, S, personName, showLogin } = deps;

    const WAITING = 'Saved on this phone. It will upload when signal returns. Keep the app handy.';
    const SENT = 'Job sheet sent to the office.';
    let syncTimer = null;
    let lastOffline = false;
    let repaint = null; // redraws the screen being shown, unless the person is typing in a form

    // ----- sending job sheets -----

    function paintBanner() {
      const banner = document.getElementById('sync-banner');
      if (!banner) return;
      const waiting = store.pending();
      const noSignal = lastOffline || (typeof navigator !== 'undefined' && navigator.onLine === false);
      if (noSignal) {
        banner.textContent = 'No signal. Your work is saved on this phone.' + (waiting ? ' ' + waiting + ' waiting to upload.' : '');
        banner.hidden = false;
      } else if (waiting) {
        banner.textContent = waiting + ' waiting to upload.';
        banner.hidden = false;
      } else {
        banner.hidden = true;
      }
    }

    async function syncNow() {
      const before = store.pending();
      try {
        const result = await store.sync();
        lastOffline = result.offline;
      } catch (e) {
        if (e.code === 'signed_out') showLogin(e.message);
        return;
      }
      paintBanner();
      if (store.pending() < before && repaint) repaint();
      if (store.pending() && !syncTimer) syncTimer = setTimeout(() => { syncTimer = null; syncNow(); }, 30000);
    }

    function later() {
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => { syncTimer = null; syncNow(); }, 1200);
    }

    function start() {
      window.addEventListener('online', () => { lastOffline = false; syncNow(); });
      window.addEventListener('offline', () => { lastOffline = true; paintBanner(); });
      syncNow();
    }

    // ----- helpers -----

    const short = (d) => S.dayName(d) + ' ' + S.showDate(d).slice(0, 5);

    function daysOf(b) {
      const r = S.fromRow(b);
      const out = [];
      for (let d = r.firstDay; d <= r.lastDay; d = S.addDays(d, 1)) out.push(d);
      return out;
    }

    function whenText(b, today) {
      const r = S.fromRow(b);
      const times = r.start + ' to ' + r.end;
      if (r.firstDay === r.lastDay) return (r.firstDay === today ? 'Today, ' : '') + short(r.firstDay) + ', ' + times;
      return short(r.firstDay) + ' to ' + short(r.lastDay) + ', ' + times;
    }

    const dayText = { fill: 'Fill in', draft: 'Draft saved', queued: 'Waiting to upload', submitted: 'Submitted' };

    function progress(b) {
      const states = daysOf(b).map((d) => store.stateOf(b.id, d));
      const sent = (x) => x === 'submitted' || x === 'queued';
      if (states.every(sent)) return states.includes('queued') ? 'queued' : 'completed';
      return states.some((x) => x !== 'fill') ? 'in_progress' : 'booked';
    }
    const progressText = { booked: 'Booked', in_progress: 'In progress', completed: 'Completed', queued: 'Completed' };

    const isPast = (b) => (b.jobs && b.jobs.status === 'cancelled') || ['completed', 'queued'].includes(progress(b));

    async function loadMine(profile) {
      const [bookings, unread] = await Promise.all([
        api.list('bookings?select=id,job_id,truck_id,driver_id,start_at,end_at,trucks(name),jobs(client_name,site_address,site_contact,site_contact_phone,scope,purchase_order,status)&driver_id=eq.' + profile.id + '&order=start_at'),
        api.list('notifications?select=id,booking_id&read_at=is.null'),
      ]);
      if (bookings.length) {
        const ids = bookings.map((b) => b.id).join(',');
        const sheets = await api.list('job_sheets?select=id,booking_id,sheet_date,status,scope_completed,time_arrived,time_left&booking_id=in.(' + ids + ')');
        sheets.forEach((x) => store.adopt(x.booking_id, x.sheet_date, x));
      }
      return { bookings, unread };
    }

    function card(href, badge, lines) {
      return el('a', { class: 'job-card', href },
        badge ? el('span', { class: 'badge-tag ' + (badge === 'NEW' || badge === 'TODAY' ? 'hot' : '') }, badge) : null,
        lines.map((t, i) => el('span', { class: i === 0 ? 'job-client' : 'muted' }, t)));
    }

    // ----- screens -----

    async function showJobs(ctx, data) {
      const today = S.today();
      const newIds = new Set(data.unread.map((u) => u.booking_id));
      const todo = data.bookings.filter((b) => !isPast(b));
      ctx.shell('jobs', data,
        el('div', { class: 'row' }, el('h1', { class: 'page-title' }, 'My jobs'),
          el('a', { class: 'button secondary compact', href: ctx.base + 'past' }, 'Past jobs')),
        el('p', { class: 'muted' }, personName(ctx.profile)),
        todo.length ? null : el('p', { class: 'card' }, 'No jobs to do.'),
        el('div', { class: 'stack' }, todo.map((b) => {
          const r = S.fromRow(b);
          const badge = newIds.has(b.id) ? 'NEW' : r.firstDay <= today && today <= r.lastDay ? 'TODAY' : r.lastDay < today ? 'SHEET NEEDED' : 'COMING UP';
          return card(ctx.base + 'b/' + b.id, badge, [
            (b.jobs && b.jobs.client_name) || 'Job', whenText(b, today), (b.jobs && b.jobs.site_address) || '',
            'Status: ' + progressText[progress(b)],
          ]);
        })));
    }

    async function showPast(ctx, data) {
      const past = data.bookings.filter(isPast).sort((a, b) => b.start_at.localeCompare(a.start_at));
      ctx.shell('jobs', data,
        el('a', { class: 'button secondary', href: ctx.base }, 'Back'),
        el('h1', { class: 'page-title' }, 'Past jobs'),
        past.length ? null : el('p', { class: 'card' }, 'No past jobs yet. A job moves here once its job sheets are submitted.'),
        el('div', { class: 'stack' }, past.map((b) => {
          const cancelled = b.jobs && b.jobs.status === 'cancelled';
          const badge = cancelled ? 'CANCELLED' : progress(b) === 'queued' ? 'WAITING TO UPLOAD' : 'COMPLETED';
          return card(ctx.base + 'b/' + b.id, badge, [
            (b.jobs && b.jobs.client_name) || 'Job', daysOf(b).map(short).join(', '), (b.jobs && b.jobs.site_address) || '']);
        })));
    }

    async function showAlerts(ctx, data) {
      const list = await api.list('notifications?select=id,booking_id,message,read_at,created_at&order=created_at.desc&limit=50');
      const known = new Set(data.bookings.map((b) => b.id));
      ctx.shell('alerts', { ...data, unread: [] },
        el('a', { class: 'button secondary', href: ctx.base }, 'Back to My jobs'),
        el('h1', { class: 'page-title' }, 'Alerts'),
        list.length ? null : el('p', { class: 'card' }, 'No alerts.'),
        el('div', { class: 'stack' }, list.map((n) => {
          const when = S.showDate(S.dateOf(n.created_at)) + ', ' + S.timeOf(n.created_at);
          const body = [el('strong', null, n.message), el('span', { class: 'muted small' }, when)];
          return n.booking_id && known.has(n.booking_id)
            ? el('a', { class: 'job-card' + (n.read_at ? '' : ' unread'), href: ctx.base + 'b/' + n.booking_id }, body)
            : el('div', { class: 'job-card' + (n.read_at ? '' : ' unread') }, body);
        })));
      if (list.some((n) => !n.read_at)) {
        try { await api.updateWhere('notifications', 'read_at=is.null', { read_at: new Date().toISOString() }); } catch (e) { /* they stay new */ }
      }
    }

    async function showBooking(ctx, data, id) {
      const b = data.bookings.find((x) => x.id === id);
      if (!b) {
        ctx.shell('jobs', data, el('section', { class: 'card' }, el('h1', null, 'Job not found'),
          el('p', null, 'This job may have been removed. Check Alerts or ask the office.'),
          el('a', { class: 'button secondary', href: ctx.base }, 'Back to My jobs')));
        return;
      }
      const job = b.jobs || {};
      const today = S.today();
      const phone = job.site_contact_phone
        ? el('a', { href: 'tel:' + job.site_contact_phone.replace(/[^\d+]/g, '') }, job.site_contact_phone) : null;
      const contact = [job.site_contact, phone].filter(Boolean);
      const field = (label, value) => el('p', null, el('strong', null, label + ': '), value || 'Not given');
      ctx.shell('jobs', data,
        el('a', { class: 'button secondary', href: ctx.base + (isPast(b) ? 'past' : '') }, 'Back'),
        el('h1', { class: 'page-title' }, job.client_name || 'Job'),
        job.status === 'cancelled' ? el('p', { class: 'clash' }, 'This job has been cancelled.') : null,
        el('section', { class: 'card' },
          field('When', whenText(b, today)),
          field('Truck', b.trucks && b.trucks.name),
          field('Site', job.site_address),
          el('p', null, el('strong', null, 'Contact: '), contact.length ? [job.site_contact, job.site_contact && phone ? ', ' : '', phone] : 'Not given'),
          field('Scope', job.scope),
          field('Purchase order', job.purchase_order)),
        el('h2', { class: 'list-title' }, 'Job sheets, one for each day'),
        el('div', { class: 'stack' }, daysOf(b).map((d) =>
          el('a', { class: 'job-card row', href: ctx.base + 'b/' + b.id + '/' + d },
            el('span', null, short(d)), el('strong', null, dayText[store.stateOf(b.id, d)])))));
    }

    async function showSheet(ctx, data, id, date) {
      const b = data.bookings.find((x) => x.id === id);
      if (!b || !daysOf(b).includes(date)) {
        ctx.shell('jobs', data, el('section', { class: 'card' }, el('h1', null, 'Job sheet not found'),
          el('a', { class: 'button secondary', href: ctx.base }, 'Back to My jobs')));
        return;
      }
      const job = b.jobs || {};
      const back = el('a', { class: 'button secondary', href: ctx.base + 'b/' + id }, 'Back');
      const title = el('h1', { class: 'page-title' }, 'Job sheet, ' + short(date));
      let rec = store.get(id, date);

      if (rec && rec.submitted) {
        repaint = () => showSheet(ctx, data, id, date);
        const queued = store.stateOf(id, date) === 'queued';
        ctx.shell('jobs', data, back, title,
          el('p', { class: queued ? 'clash' : 'notice ok' }, queued ? WAITING : SENT),
          el('section', { class: 'card' },
            el('p', null, el('strong', null, 'Arrived: '), rec.arrived),
            el('p', null, el('strong', null, 'Left: '), rec.left),
            el('p', null, el('strong', null, 'Work: '), rec.scope),
            rec.delays ? el('p', null, el('strong', null, 'Delays or issues: '), rec.delays) : null),
          el('p', { class: 'muted' }, 'Need a change? Contact the office.'));
        return;
      }

      repaint = null;
      const saved = el('p', { class: 'status', role: 'status' }, rec ? 'Draft saved on this phone.' : '');
      const error = el('p', { class: 'error', role: 'alert' });
      const mark = () => { saved.className = 'status'; saved.textContent = 'Saved on this phone.'; later(); paintBanner(); };
      const now = () => S.timeOf(new Date().toISOString());

      const arrived = el('input', { type: 'time', 'aria-label': 'Arrived on site' });
      const left = el('input', { type: 'time', 'aria-label': 'Left site' });
      const work = el('textarea', { rows: '4', 'aria-label': 'Work completed' });
      const delays = el('textarea', { rows: '3', 'aria-label': 'Delays or issues' });
      arrived.value = rec ? rec.arrived : ''; left.value = rec ? rec.left : ''; work.value = rec ? rec.scope : '';
      delays.value = rec ? rec.delays || '' : '';
      const put = (patch) => { error.textContent = ''; store.put(id, date, patch); mark(); };
      arrived.addEventListener('change', () => put({ arrived: arrived.value }));
      left.addEventListener('change', () => put({ left: left.value }));
      work.addEventListener('input', () => put({ scope: work.value }));
      delays.addEventListener('input', () => put({ delays: delays.value }));
      const submit = el('button', { type: 'button', class: 'primary' }, 'Submit job sheet');
      submit.addEventListener('click', async () => {
        put({ arrived: arrived.value, left: left.value, scope: work.value, delays: delays.value });
        const problem = store.submit(id, date);
        if (problem) { error.textContent = problem; return; }
        submit.disabled = true;
        await syncNow();
        showSheet(ctx, data, id, date);
      });

      ctx.shell('jobs', data, back, title,
        el('section', { class: 'card' },
          el('label', null, 'Arrived on site (required)'),
          el('div', { class: 'with-now' }, arrived, el('button', { type: 'button', class: 'secondary now', onclick: () => { arrived.value = now(); put({ arrived: arrived.value }); } }, 'Now')),
          el('label', null, 'Left site (required)'),
          el('div', { class: 'with-now' }, left, el('button', { type: 'button', class: 'secondary now', onclick: () => { left.value = now(); put({ left: left.value }); } }, 'Now')),
          el('label', null, 'Work completed (required)'),
          work,
          el('button', { type: 'button', class: 'secondary', onclick: () => {
            work.value = work.value.trim() ? work.value.trim() + '\n' + (job.scope || '') : job.scope || '';
            put({ scope: work.value });
          } }, 'Done as booked: copy the scope'),
          el('label', null, 'Delays or issues (optional)'),
          delays,
          el('p', { class: 'muted small' }, 'Photos are added in the next update.'),
          error, submit, saved,
          el('p', { class: 'muted small' }, 'Drafts save as you type. Once submitted, only the office can edit.')));
    }

    // ----- entry point -----

    // sub is the part of the address after the base: '' (My jobs), 'past', 'alerts', 'b/<id>' or 'b/<id>/<date>'.
    async function show(ctx, sub) {
      const data = await loadMine(ctx.profile);
      repaint = () => show(ctx, sub);
      let m;
      if (sub === 'past') await showPast(ctx, data);
      else if (sub === 'alerts') await showAlerts(ctx, data);
      else if ((m = sub.match(/^b\/([0-9a-f-]{36})\/(\d{4}-\d{2}-\d{2})$/))) await showSheet(ctx, data, m[1], m[2]);
      else if ((m = sub.match(/^b\/([0-9a-f-]{36})$/))) await showBooking(ctx, data, m[1]);
      else await showJobs(ctx, data);
      paintBanner();
      syncNow();
    }

    return { show, start, paintBanner };
  }

  root.HydrexField = { create };
})(typeof window !== 'undefined' ? window : globalThis);
