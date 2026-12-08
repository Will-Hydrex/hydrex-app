'use strict';
// Office pages for Ready to invoice and Job history. Both only read jobs and, for invoicing,
// record the date a job was marked as invoiced. Nothing here creates or sends an invoice.
(function (root) {
  function create(deps) {
    const { api, el, S, officePage, statusLine, personName, whenText, statusText, setBack } = deps;

    const BOOKINGS = 'bookings(id,start_at,end_at,trucks(name),driver:profiles!bookings_driver_id_fkey(full_name,email),' +
      'job_sheets(sheet_date,status,time_arrived,time_left,job_sheet_photos(count)))';
    const JOB = 'id,client_name,site_address,purchase_order,status,cancellation_charge,completed_at,cancelled_at,invoiced_at,' + BOOKINGS;
    const hhmm = (t) => (t || '').slice(0, 5);
    const readyDate = (j) => j.completed_at || j.cancelled_at || '';
    const submittedSheets = (job) => (job.bookings || []).flatMap((b) => (b.job_sheets || [])
      .filter((s) => s.status === 'submitted').map((s) => ({ ...s, booking: b })));
    const photoCount = (s) => (s.job_sheet_photos && s.job_sheet_photos[0] && s.job_sheet_photos[0].count) || 0;
    const trucksOf = (job) => (job.bookings || []).map((b) => (b.trucks && b.trucks.name) || 'Truck').join(', ');
    const dayOf = (iso) => S.showDate(S.dateOf(iso));

    // ----- Ready to invoice -----

    async function showInvoice(profile, tab) {
      const LIMIT = 100;
      const [waiting, invoiced] = await Promise.all([
        api.list('jobs?select=' + JOB + '&invoiced_at=is.null&or=(status.eq.completed,and(status.eq.cancelled,cancellation_charge.eq.charge))'),
        api.list('jobs?select=' + JOB + '&invoiced_at=not.is.null&order=invoiced_at.desc&limit=' + LIMIT),
      ]);
      waiting.sort((a, b) => readyDate(a).localeCompare(readyDate(b)));
      const onInvoiced = tab === 'invoiced';
      const rows = onInvoiced ? invoiced : waiting;
      const status = statusLine();

      async function mark(job, value) {
        status.saving();
        try {
          await api.update('jobs', job.id, { invoiced_at: value });
          await showInvoice(profile, tab);
        } catch (e) { status.failed(e); }
      }

      function row(job) {
        const cancelled = job.status === 'cancelled';
        const lines = cancelled
          ? ['Cancelled last minute, to be charged', 'Was booked ' + whenText(job.bookings || []) + ', ' + trucksOf(job)]
          : submittedSheets(job).sort((a, b) => a.sheet_date.localeCompare(b.sheet_date)).map((s) =>
            S.showDay(s.sheet_date) + ', ' + ((s.booking.trucks && s.booking.trucks.name) || 'Truck') + ' (' + (personName(s.booking.driver) || 'no driver') +
            '): on site ' + hhmm(s.time_arrived) + ' to ' + hhmm(s.time_left) + ', photos: ' + photoCount(s));
        return el('section', { class: 'card tight' },
          el('strong', null, job.client_name),
          el('span', null, whenText(job.bookings || [])),
          job.purchase_order && job.purchase_order.trim()
            ? el('span', null, 'Purchase order: ' + job.purchase_order)
            : el('span', { class: 'warn' }, 'No purchase order'),
          lines.map((t) => el('span', { class: 'muted' }, t)),
          job.invoiced_at ? el('span', { class: 'good' }, 'Invoiced ' + dayOf(job.invoiced_at)) : null,
          el('div', { class: 'row-buttons' },
            el('a', { class: 'button secondary', href: '#/job/' + job.id, onclick: setBack('#/invoice' + (onInvoiced ? '/invoiced' : ''), 'Back to ready to invoice') }, 'View job'),
            job.invoiced_at
              ? el('button', { type: 'button', class: 'secondary', onclick: () => mark(job, null) }, 'Undo')
              : el('button', { type: 'button', class: 'primary', onclick: () => mark(job, new Date().toISOString()) }, 'Mark as invoiced')));
      }

      const tabButton = (label, href, on) => el('a', { class: 'button ' + (on ? 'primary' : 'secondary'), href, 'aria-current': on ? 'page' : false }, label);
      officePage(profile, '#/invoice',
        el('h1', { class: 'page-title' }, 'Ready to invoice'),
        el('p', { class: 'muted' }, 'A job appears here once all its job sheets are submitted, or if a last-minute cancellation is to be charged. Marking it does not create or send an invoice.'),
        el('div', { class: 'row-buttons' },
          tabButton('Waiting (' + waiting.length + ')', '#/invoice', !onInvoiced),
          tabButton('Invoiced (' + invoiced.length + (invoiced.length >= LIMIT ? '+' : '') + ')', '#/invoice/invoiced', onInvoiced)),
        rows.length ? null : el('p', { class: 'card' }, onInvoiced ? 'No jobs marked as invoiced yet.' : 'Nothing waiting to be invoiced.'),
        el('div', { class: 'stack' }, rows.map(row)),
        status.line);
    }

    // ----- Job history -----

    // Turns text typed as a full date, dd/mm/yyyy, into yyyy-mm-dd. null means it is not date-shaped; '' means no such date.
    function parseDate(text) {
      const m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (!m) return null;
      const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
      if (d.getUTCDate() !== +m[1] || d.getUTCMonth() !== +m[2] - 1) return '';
      return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    }

    async function showHistory(profile) {
      const PAGE = 25;
      const box = el('div', { class: 'stack' });
      const count = el('p', { class: 'muted', role: 'status' });
      const more = el('button', { type: 'button', class: 'secondary', hidden: true }, 'Show more');
      const input = el('input', { type: 'search', id: 'history-search', autocomplete: 'off', enterkeyhint: 'search' });
      let term = '';
      let shown = 0;

      function textFilter(t) {
        const safe = t.replace(/[,()*"\\%]/g, ' ').trim();
        return safe ? '&jobs.or=(client_name.ilike.*' + encodeURIComponent(safe) + '*,site_address.ilike.*' + encodeURIComponent(safe) + '*,purchase_order.ilike.*' + encodeURIComponent(safe) + '*)' : '';
      }

      function card(job) {
        const sheets = submittedSheets(job);
        const cancelled = job.status === 'cancelled';
        return el('a', { class: 'job-card', href: '#/job/' + job.id, onclick: setBack('#/history', 'Back to job history') },
          el('span', { class: 'row' }, el('span', { class: 'job-client' }, job.client_name), el('span', { class: 'badge ' + (cancelled ? 'off' : 'on') }, statusText(job))),
          el('span', null, whenText(job.bookings || [])),
          el('span', null, job.site_address || 'No site address'),
          el('span', { class: 'muted' }, [(job.purchase_order && job.purchase_order.trim()) || 'No purchase order', trucksOf(job),
            'Job sheets: ' + sheets.length, 'Photos: ' + sheets.reduce((n, s) => n + photoCount(s), 0)].join(' · ')));
      }

      // Completed and cancelled jobs, newest first by the day they were booked. Bookings are read newest
      // first and each job is shown once (a job with several trucks has several bookings).
      let offset = 0;
      let exhausted = false;
      let seen = new Set();
      async function page(filter) {
        const BATCH = 60;
        const out = [];
        while (out.length < PAGE && !exhausted) {
          const rows = await api.list('bookings?select=id,start_at,jobs!inner(' + JOB + ')&jobs.status=in.(completed,cancelled)' + filter +
            '&order=start_at.desc,id.asc&limit=' + BATCH + '&offset=' + offset);
          let used = 0;
          for (const r of rows) {
            used++;
            const j = r.jobs;
            if (!j || seen.has(j.id)) continue;
            seen.add(j.id);
            out.push(j);
            if (out.length === PAGE) break;
          }
          offset += used;
          if (used === rows.length && rows.length < BATCH) exhausted = true;
        }
        return out;
      }
      const bookedKey = (j) => (j.bookings || []).reduce((m, b) => (b.start_at > m ? b.start_at : m), '');

      async function run(reset) {
        count.className = 'muted'; count.textContent = 'Searching…';
        try {
          if (reset) { box.replaceChildren(); offset = 0; exhausted = false; seen = new Set(); shown = 0; }
          const day = parseDate(term);
          if (day === '') { count.className = 'error'; count.textContent = 'That is not a real date. Use dd/mm/yyyy, for example 30/11/2026.'; more.hidden = true; return; }
          let jobs;
          let hasMore = false;
          if (day) {
            // Jobs booked on that day, including multi-day jobs that cover it.
            const start = S.toInstant(day, '00:00').toISOString();
            const end = S.toInstant(S.addDays(day, 1), '00:00').toISOString();
            const hits = await api.list('bookings?select=job_id&start_at=lt.' + encodeURIComponent(end) + '&end_at=gt.' + encodeURIComponent(start));
            const ids = [...new Set(hits.map((h) => h.job_id))];
            jobs = ids.length
              ? (await api.list('jobs?select=' + JOB + '&id=in.(' + ids.join(',') + ')&status=in.(completed,cancelled)')).sort((x, y) => bookedKey(y).localeCompare(bookedKey(x)))
              : [];
          } else {
            jobs = await page(textFilter(term));
            hasMore = !exhausted;
          }
          jobs.forEach((j) => box.append(card(j)));
          shown += jobs.length;
          more.hidden = !hasMore;
          count.textContent = shown
            ? 'Showing ' + shown + (shown === 1 ? ' job' : ' jobs') + (term ? ' for "' + term + '"' : ', newest booked first') + '.'
            : (term ? 'No completed or cancelled jobs match "' + term + '".' : 'No completed or cancelled jobs yet.');
        } catch (e) {
          count.className = 'error'; count.textContent = e.message || 'The search did not work. Try again.'; more.hidden = true;
        }
      }

      const go = () => { term = input.value.trim(); run(true); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
      more.addEventListener('click', () => run(false));

      officePage(profile, '#/history',
        el('h1', { class: 'page-title' }, 'Job history'),
        el('label', { for: 'history-search' }, 'Search by client, site address, purchase order or date'),
        input,
        el('button', { type: 'button', class: 'primary', onclick: go }, 'Search'),
        el('ul', { class: 'hints' },
          el('li', null, el('strong', null, 'Client: '), 'name or part of it, e.g. Drainage'),
          el('li', null, el('strong', null, 'Site address: '), 'number or street, e.g. 42 Sample Street'),
          el('li', null, el('strong', null, 'Purchase order: '), 'all or part, e.g. PO-1017'),
          el('li', null, el('strong', null, 'Date: '), 'dd/mm/yyyy, e.g. 30/11/2026')),
        count, box, more);
      run(true);
    }

    return { showInvoice, showHistory, parseDate };
  }

  const out = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  else root.HydrexOfficeBilling = out;
})(typeof window !== 'undefined' ? window : globalThis);
