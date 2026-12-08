'use strict';
// Screens for signing in, plus a simple landing page for each kind of person.
// The scheduling and job sheet screens are built in the next steps.
(function () {
  const api = HydrexApi.createApi({ fetch: window.fetch.bind(window), storage: window.localStorage });
  const root = document.getElementById('app');

  // Builds an element. Text is always added as text, never as HTML.
  function el(tag, props, ...kids) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (k === 'class') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v === true) node.setAttribute(k, '');
      else if (v !== false && v != null) node.setAttribute(k, v);
    });
    kids.flat(Infinity).forEach((kid) => {
      if (kid != null) node.append(kid);
    });
    return node;
  }

  // Lists of elements can be nested; this flattens them and drops empty slots.
  function flat(...parts) {
    return parts.flat(Infinity).filter((x) => x != null);
  }

  function render(...parts) {
    root.replaceChildren(...parts);
  }

  function header(profile) {
    return el(
      'header',
      { class: 'top' },
      el('img', { class: 'brand-logo', src: 'logo.png', alt: 'Hydrex', width: 60, height: 52 }),
      profile
        ? el(
            'span',
            { class: 'who' },
            el('span', { class: 'who-name' }, profile.full_name || profile.email || ''),
            el('button', { type: 'button', class: 'link', onclick: signOut }, 'Sign out')
          )
        : null
    );
  }

  function page(profile, ...content) {
    return [header(profile), el('main', { class: 'page' }, ...content)];
  }

  function showLoading() {
    render(...page(null, el('p', { class: 'muted' }, 'Loading…')));
  }

  function showLogin(message) {
    const email = el('input', {
      id: 'email', type: 'email', name: 'email', autocomplete: 'username', inputmode: 'email',
      autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', required: true,
    });
    const password = el('input', {
      id: 'password', type: 'password', name: 'password', autocomplete: 'current-password', required: true,
    });
    const show = el('input', {
      id: 'show', type: 'checkbox',
      onchange: () => { password.type = show.checked ? 'text' : 'password'; },
    });
    const error = el('p', { class: 'error', role: 'alert' }, message || '');
    const button = el('button', { type: 'submit', class: 'primary' }, 'Sign in');

    const form = el(
      'form',
      { class: 'card', novalidate: true },
      el('h1', null, 'Sign in'),
      el('label', { for: 'email' }, 'Email'),
      email,
      el('label', { for: 'password' }, 'Password'),
      password,
      el('label', { class: 'check', for: 'show' }, show, 'Show password'),
      error,
      button
    );

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!email.value.trim() || !password.value) {
        error.textContent = 'Enter your email and password.';
        return;
      }
      error.textContent = '';
      button.disabled = true;
      button.textContent = 'Signing in…';
      try {
        await api.signIn(email.value, password.value);
        password.value = '';
        await start();
      } catch (e) {
        error.textContent = e.message;
        button.disabled = false;
        button.textContent = 'Sign in';
        password.value = '';
        password.focus();
      }
    });

    render(...page(null, form));
    if (!email.value) email.focus();
  }

  function showProblem(message) {
    render(
      ...page(
        null,
        el(
          'section',
          { class: 'card' },
          el('h1', null, 'Cannot load'),
          el('p', { class: 'error' }, message),
          el('button', { type: 'button', class: 'primary', onclick: start }, 'Try again'),
          el('button', { type: 'button', class: 'secondary', onclick: signOut }, 'Sign out')
        )
      )
    );
  }

  function showWaiting(profile) {
    render(
      ...page(
        profile,
        el(
          'section',
          { class: 'card' },
          el('h1', null, 'Waiting to be switched on'),
          el('p', null, 'You are signed in as ' + (profile.email || api.email()) + '.'),
          el('p', null, 'The office needs to switch your login on before you can see any jobs. Ask them, then try again.'),
          el('button', { type: 'button', class: 'primary', onclick: start }, 'Try again')
        )
      )
    );
  }

  function stat(label, value) {
    return el('li', null, el('span', { class: 'stat-value' }, String(value)), el('span', { class: 'stat-label' }, label));
  }

  // ---------- Office pages ----------

  let current = null; // the signed-in office person, so the menu works without reloading

  function menu(active) {
    const links = [['#/', 'Week'], ['#/jobs', 'Jobs'], ['#/sheets', 'Job sheets'], ['#/invoice', 'Ready to invoice'], ['#/history', 'Job history'], ['#/trucks', 'Trucks'], ['#/staff', 'Staff']];
    if (current && current.drives) links.push(['#/my', 'My jobs']);
    return el(
      'nav',
      { class: 'menu', 'aria-label': 'Office menu' },
      links.map(([href, label]) =>
        el('a', { href, class: 'menu-link', 'aria-current': href === active ? 'page' : false }, label)
      )
    );
  }

  function officePage(profile, active, ...content) {
    render(...page(profile, menu(active), ...content));
  }

  // The week view needs more width than the other pages.
  function widePage(profile, active, ...content) {
    render(header(profile), el('main', { class: 'page wide' }, menu(active), ...content));
  }

  // Where the Back button on a job goes: the screen the person came from.
  let backTo = { href: '#/', label: 'Back to week view' };
  function setBack(href, label) {
    return () => { backTo = { href, label }; };
  }

  const ID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';

  function route() {
    const hash = location.hash.replace(/^#/, '') || '/';
    let m;
    if (hash === '/my' || hash.startsWith('/my/')) return { name: 'my' };
    if (hash === '/sheets') return { name: 'sheets' };
    if (hash === '/invoice' || hash === '/invoice/invoiced') return { name: 'invoice', tab: hash === '/invoice' ? 'waiting' : 'invoiced' };
    if (hash === '/history') return { name: 'history' };
    if ((m = hash.match(new RegExp('^/sheet/' + ID + '$')))) return { name: 'sheet', id: m[1] };
    if (['/jobs', '/trucks', '/staff'].includes(hash)) return { name: hash.slice(1) };
    if (hash === '/new') return { name: 'form' };
    if (hash === '/downtime/new') return { name: 'downtime' };
    if ((m = hash.match(new RegExp('^/downtime/' + ID + '$')))) return { name: 'downtime', id: m[1] };
    if ((m = hash.match(/^\/week\/(\d{4}-\d{2}-\d{2})$/))) return { name: 'week', date: m[1] };
    if ((m = hash.match(new RegExp('^/new/' + ID + '$')))) return { name: 'form', copyId: m[1] };
    if ((m = hash.match(new RegExp('^/job/' + ID + '$')))) return { name: 'job', id: m[1] };
    if ((m = hash.match(new RegExp('^/job/' + ID + '/edit$')))) return { name: 'form', id: m[1] };
    return { name: 'week' };
  }

  function menuFor(r) {
    if (r.name === 'week') return '#/';
    if (r.name === 'downtime') return '#/';
    if (r.name === 'my') return '#/my';
    if (r.name === 'sheets' || r.name === 'sheet') return '#/sheets';
    if (r.name === 'invoice') return '#/invoice';
    if (r.name === 'history') return '#/history';
    if (r.name === 'trucks' || r.name === 'staff') return '#/' + r.name;
    return '#/jobs';
  }

  async function showOfficeRoute() {
    const profile = current;
    const r = route();
    window.scrollTo(0, 0);
    if (r.name === 'my') { await showFieldRoute(profile, 'office'); return; }
    officePage(profile, menuFor(r), el('p', { class: 'muted' }, 'Loading…'));
    try {
      if (r.name === 'invoice') await OB.showInvoice(profile, r.tab);
      else if (r.name === 'history') await OB.showHistory(profile);
      else if (r.name === 'sheets') await OS.showList(profile);
      else if (r.name === 'sheet') await OS.showSheet(profile, r.id);
      else if (r.name === 'trucks') await showTrucks(profile);
      else if (r.name === 'staff') await showStaff(profile);
      else if (r.name === 'jobs') await showJobs(profile);
      else if (r.name === 'job') await showJob(profile, r.id);
      else if (r.name === 'form') await showForm(profile, r);
      else if (r.name === 'downtime') await showDowntime(profile, r);
      else await showWeek(profile, r);
    } catch (e) {
      if (e.code === 'signed_out') showLogin(e.message);
      else officePage(profile, menuFor(r), el('section', { class: 'card' },
        el('p', { class: 'error' }, e.message || 'Something went wrong.'),
        el('button', { type: 'button', class: 'primary', onclick: showOfficeRoute }, 'Try again')));
    }
  }

  // Shows "Saving…", then "Saved" or the reason it failed, under a card.
  function statusLine() {
    const line = el('p', { class: 'status', role: 'status' });
    return {
      line,
      saving() { line.className = 'status'; line.textContent = 'Saving…'; },
      saved() { line.className = 'status ok'; line.textContent = 'Saved'; },
      failed(e) {
        if (e && e.code === 'signed_out') { showLogin(e.message); return; }
        line.className = 'status error';
        line.textContent = (e && e.message) || 'Could not save. Try again.';
      },
    };
  }

  // ---------- Jobs ----------

  const S = HydrexSchedule;
  const STATUS = { booked: 'Booked', in_progress: 'In progress', completed: 'Completed' };

  function statusText(job) {
    if (job.status === 'cancelled') return job.cancellation_charge === 'charge' ? 'Cancelled, charged' : 'Cancelled, no charge';
    return STATUS[job.status] || job.status;
  }

  // When a job runs, from its bookings: dates, and the daily start and finish time.
  function whenText(bookings) {
    if (!bookings.length) return 'No date yet';
    const rows = bookings.map(S.fromRow);
    const first = rows.map((r) => r.firstDay).sort()[0];
    const last = rows.map((r) => r.lastDay).sort().slice(-1)[0];
    return S.showDate(first) + (last !== first ? ' to ' + S.showDate(last) : '') + ', ' + rows[0].start + ' to ' + rows[0].end;
  }

  function firstStart(job) {
    const times = (job.bookings || []).map((b) => b.start_at).sort();
    return times[0] || '';
  }

  function personName(p) {
    return (p && (p.full_name || p.email)) || '';
  }

  function trucksText(bookings) {
    if (!bookings.length) return 'None';
    return bookings
      .map((b) => ((b.trucks && b.trucks.name) || 'Truck') + ' (' + (personName(b.driver) || 'no driver') + ')')
      .join(', ');
  }

  async function showJobs(profile) {
    const jobs = await api.list(
      'jobs?select=id,client_name,site_address,status,cancellation_charge,created_at,bookings(id,start_at,end_at,trucks(name))&status=in.(booked,in_progress)&order=created_at.desc&limit=200'
    );
    const open = jobs.filter((j) => j.status === 'booked' || j.status === 'in_progress')
      .sort((a, b) => firstStart(a).localeCompare(firstStart(b)));

    function row(job) {
      return el('a', { class: 'job-row', href: '#/job/' + job.id, onclick: setBack('#/jobs', 'Back to jobs') },
        el('span', { class: 'row' }, el('strong', null, job.client_name), el('span', { class: 'badge ' + (job.status === 'cancelled' ? 'off' : 'on') }, statusText(job))),
        el('span', null, whenText(job.bookings || [])),
        el('span', { class: 'muted small' }, (job.bookings || []).map((b) => (b.trucks && b.trucks.name) || '').join(', ')));
    }

    officePage(
      profile,
      '#/jobs',
      el('h1', { class: 'page-title' }, 'Jobs'),
      el('a', { class: 'button primary', href: '#/new', onclick: setBack('#/jobs', 'Back to jobs') }, 'New booking'),
      open.length ? null : el('p', { class: 'muted' }, 'No booked or in-progress jobs.'),
      open.length ? el('h2', { class: 'list-title' }, 'Booked and in progress') : null,
      el('div', { class: 'stack' }, open.map(row)),
      el('a', { class: 'button secondary', href: '#/history' }, 'Completed and cancelled jobs: Job history')
    );
  }

  async function loadJob(id) {
    const rows = await api.list(
      'jobs?id=eq.' + encodeURIComponent(id) +
      '&select=*,bookings(id,truck_id,driver_id,start_at,end_at,trucks(name),driver:profiles!bookings_driver_id_fkey(full_name,email))'
    );
    return rows[0] || null;
  }

  const OB = HydrexOfficeBilling.create({ api, el, S, officePage, statusLine, personName, whenText, statusText, setBack });
  const OS = HydrexOfficeSheets.create({ api, el, S, officePage, statusLine, personName });

  async function showJob(profile, id) {
    const job = await loadJob(id);
    if (!job) {
      officePage(profile, '#/jobs', el('section', { class: 'card' },
        el('h1', null, 'Job not found'),
        el('a', { class: 'button secondary', href: '#/jobs' }, 'Back to jobs')));
      return;
    }
    const bookings = job.bookings || [];
    const open = job.status === 'booked' || job.status === 'in_progress';
    const status = statusLine();

    function field(label, value) {
      return el('p', null, el('strong', null, label + ': '), value || 'Not given');
    }
    const phone = job.site_contact_phone
      ? el('a', { href: 'tel:' + job.site_contact_phone.replace(/[^\d+]/g, '') }, job.site_contact_phone)
      : null;

    async function patch(changes) {
      status.saving();
      try {
        await api.update('jobs', job.id, changes);
        await showJob(profile, id);
      } catch (e) {
        status.failed(e);
      }
    }

    const ask = el('div', { class: 'ask', hidden: true },
      el('strong', null, 'Cancel this job. Was it a last-minute cancellation to charge for?'),
      el('button', { type: 'button', class: 'danger', onclick: () => patch({ status: 'cancelled', cancellation_charge: 'charge' }) }, 'Cancel and charge'),
      el('button', { type: 'button', class: 'secondary', onclick: () => patch({ status: 'cancelled', cancellation_charge: 'no_charge' }) }, 'Cancel, no charge'),
      el('button', { type: 'button', class: 'secondary', onclick: () => { ask.hidden = true; cancelButton.hidden = false; } }, 'Keep job'));
    const cancelButton = el('button', { type: 'button', class: 'secondary', hidden: !open,
      onclick: () => { ask.hidden = false; cancelButton.hidden = true; ask.scrollIntoView({ block: 'center' }); } }, 'Cancel job');

    const chargeButton = job.status === 'cancelled' && !job.invoiced_at
      ? el('button', { type: 'button', class: 'secondary',
          onclick: () => patch({ cancellation_charge: job.cancellation_charge === 'charge' ? 'no_charge' : 'charge' }) },
        job.cancellation_charge === 'charge' ? 'Remove charge' : 'Charge last-minute cancellation')
      : null;

    const sheetsSection = await OS.jobSection(job.id, bookings, job.status === 'cancelled');

    officePage(
      profile,
      '#/jobs',
      el('a', { class: 'button secondary', href: backTo.href }, backTo.label),
      el('section', { class: 'card' },
        el('h1', null, job.client_name),
        field('Status', statusText(job)),
        field('When', whenText(bookings)),
        field('Site', job.site_address),
        el('p', null, el('strong', null, 'Site contact: '), [job.site_contact, phone].filter(Boolean).length
          ? [job.site_contact, job.site_contact && phone ? ', ' : '', phone] : 'Not given'),
        field('Scope', job.scope),
        field('Purchase order', job.purchase_order),
        field('Trucks', trucksText(bookings)),
        ask,
        el('a', { class: 'button primary', href: '#/job/' + job.id + '/edit' }, 'Edit or move'),
        el('a', { class: 'button secondary', href: '#/new/' + job.id }, 'Copy job'),
        cancelButton,
        chargeButton,
        status.line),
      el('h2', { class: 'list-title' }, 'Job sheets and photos'),
      sheetsSection
    );
  }

  async function showForm(profile, r) {
    const sourceId = r.id || r.copyId || null;
    const [trucks, staff, job] = await Promise.all([
      api.list('trucks?select=id,name,active,sort_order&order=sort_order,name'),
      api.list('profiles?select=id,full_name,email,usual_truck_id&active=eq.true&order=full_name'),
      sourceId ? loadJob(sourceId) : Promise.resolve(null),
    ]);
    if (sourceId && !job) {
      officePage(profile, '#/jobs', el('section', { class: 'card' },
        el('h1', null, 'Job not found'), el('a', { class: 'button secondary', href: '#/jobs' }, 'Back to jobs')));
      return;
    }
    const editing = !!r.id;
    const names = Object.fromEntries(trucks.map((t) => [t.id, t.name]));
    const f = { client: '', address: '', cname: '', phone: '', first: '', last: '', start: '', end: '', scope: '', po: '', trucks: {} };
    let span = 0;
    if (job) {
      Object.assign(f, {
        client: job.client_name, address: job.site_address || '', cname: job.site_contact || '',
        phone: job.site_contact_phone || '', scope: job.scope || '', po: job.purchase_order || '',
      });
      (job.bookings || []).forEach((b) => { f.trucks[b.truck_id] = b.driver_id || ''; });
      if ((job.bookings || []).length) {
        const rows = job.bookings.map(S.fromRow);
        span = S.daysBetween(rows[0].firstDay, rows[0].lastDay);
        f.start = rows[0].start;
        f.end = rows[0].end;
        if (editing) {
          f.first = rows.map((x) => x.firstDay).sort()[0];
          f.last = rows.map((x) => x.lastDay).sort().slice(-1)[0];
        }
      }
    }
    const usualDriver = (truckId) => (staff.find((p) => p.usual_truck_id === truckId) || {}).id || '';
    const shownTrucks = trucks.filter((t) => t.active || f.trucks[t.id] !== undefined);

    function input(label, key, props) {
      const node = el('input', { type: 'text', 'aria-label': label, ...props });
      node.value = f[key];
      node.addEventListener('input', () => { f[key] = node.value; recheck(); });
      return [el('label', null, label), node];
    }

    const first = el('input', { type: 'date', 'aria-label': 'First day' });
    const last = el('input', { type: 'date', 'aria-label': 'Last day' });
    first.value = f.first; last.value = f.last;
    first.addEventListener('change', () => {
      f.first = first.value;
      if (f.first && (!f.last || f.last < f.first)) { f.last = S.addDays(f.first, span); last.value = f.last; }
      recheck();
    });
    last.addEventListener('change', () => { f.last = last.value; recheck(); });
    const start = el('input', { type: 'time', 'aria-label': 'Start time' });
    const end = el('input', { type: 'time', 'aria-label': 'Finish time' });
    start.value = f.start; end.value = f.end;
    start.addEventListener('change', () => { f.start = start.value; recheck(); });
    end.addEventListener('change', () => { f.end = end.value; recheck(); });
    const scope = el('textarea', { rows: '3', 'aria-label': 'Brief scope of work' });
    scope.value = f.scope;
    scope.addEventListener('input', () => { f.scope = scope.value; });

    const truckRows = shownTrucks.map((t) => {
      const select = el('select', { 'aria-label': 'Driver for ' + t.name }, el('option', { value: '' }, 'No driver'));
      staff.forEach((p) => select.append(el('option', { value: p.id }, personName(p))));
      select.value = f.trucks[t.id] || '';
      const toggle = el('button', { type: 'button', class: 'pick' });
      const paint = () => {
        const on = f.trucks[t.id] !== undefined;
        toggle.textContent = (on ? 'Selected: ' : 'Add ') + t.name + (t.active ? '' : ' (not in use)');
        toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
        toggle.className = 'pick' + (on ? ' on' : '');
        select.hidden = !on;
      };
      toggle.addEventListener('click', () => {
        if (f.trucks[t.id] === undefined) { f.trucks[t.id] = usualDriver(t.id); select.value = f.trucks[t.id]; }
        else delete f.trucks[t.id];
        paint();
        recheck();
      });
      select.addEventListener('change', () => { f.trucks[t.id] = select.value; });
      paint();
      return el('div', { class: 'pick-row' }, toggle, select);
    });

    // ----- overlap checking -----
    const clashBox = el('div', { class: 'clash', hidden: true, role: 'status' });
    const error = el('p', { class: 'error', role: 'alert' });
    const saveButton = el('button', { type: 'button', class: 'primary' });
    let latest = []; let seen = ''; let ticket = 0; let timer = null;

    function candidate() {
      const ids = Object.keys(f.trucks);
      if (!ids.length || !f.first || !f.last || f.last < f.first || !f.start || !f.end || f.end <= f.start) return null;
      return { ids, item: { firstDay: f.first, lastDay: f.last, start: f.start, end: f.end, allDay: false } };
    }

    async function check() {
      const c = candidate();
      if (!c) return [];
      const lo = S.toInstant(f.first, '00:00').toISOString();
      const hi = S.toInstant(S.addDays(f.last, 1), '00:00').toISOString();
      const list = 'in.(' + c.ids.join(',') + ')';
      const range = '&start_at=lt.' + encodeURIComponent(hi) + '&end_at=gt.' + encodeURIComponent(lo);
      const [bookings, downtime] = await Promise.all([
        api.list('bookings?select=id,job_id,truck_id,start_at,end_at,jobs(client_name,status)&truck_id=' + list + range),
        api.list('truck_downtime?select=id,truck_id,reason,all_day,start_at,end_at&truck_id=' + list + range),
      ]);
      return S.findClashes(c.item, c.ids, bookings, downtime, names, editing ? r.id : null);
    }

    function paintClashes(found) {
      latest = found;
      clashBox.hidden = !found.length;
      clashBox.replaceChildren(...(found.length
        ? [el('strong', null, 'Overlap: '), found.join(' '), ' Change the time or truck, or book anyway.'] : []));
      saveButton.textContent = found.length && found.join('|') === seen ? 'Override and save booking' : 'Save booking';
    }

    function recheck() {
      error.textContent = '';
      clearTimeout(timer);
      const mine = ++ticket;
      timer = setTimeout(async () => {
        try {
          const found = await check();
          if (mine === ticket) paintClashes(found);
        } catch (e) {
          if (mine === ticket && e.code === 'signed_out') showLogin(e.message);
          // No signal: the check runs again when the person presses Save.
        }
      }, 300);
    }

    saveButton.textContent = 'Save booking';
    saveButton.addEventListener('click', async () => {
      error.textContent = '';
      if (!f.client.trim()) { error.textContent = 'Enter the client name.'; return; }
      if (!Object.keys(f.trucks).length) { error.textContent = 'Add at least one truck.'; return; }
      if (!f.first || !f.last) { error.textContent = 'Choose the first and last day.'; return; }
      if (f.last < f.first) { error.textContent = 'The last day cannot be before the first day.'; return; }
      if (!f.start || !f.end) { error.textContent = 'Choose the start and finish times.'; return; }
      if (f.end <= f.start) { error.textContent = 'The finish time must be after the start time.'; return; }
      saveButton.disabled = true;
      try {
        ticket += 1;
        clearTimeout(timer);
        const found = await check();
        paintClashes(found);
        const key = found.join('|');
        if (found.length && key !== seen) {
          seen = key;
          saveButton.textContent = 'Override and save booking';
          clashBox.scrollIntoView({ block: 'center' });
          saveButton.disabled = false;
          return;
        }
        const startAt = S.toInstant(f.first, f.start).toISOString();
        const endAt = S.toInstant(f.last, f.end).toISOString();
        const savedId = await api.rpc('save_job', {
          p_job_id: editing ? r.id : null,
          p_job: {
            client_name: f.client, scope: f.scope, purchase_order: f.po,
            site_address: f.address, site_contact: f.cname, site_contact_phone: f.phone,
          },
          p_bookings: Object.entries(f.trucks).map(([truck_id, driver_id]) => ({
            truck_id, driver_id: driver_id || null, start_at: startAt, end_at: endAt,
          })),
        });
        location.hash = '#/job/' + savedId;
      } catch (e) {
        if (e.code === 'signed_out') { showLogin(e.message); return; }
        error.textContent = e.message || 'Could not save. Try again.';
        saveButton.disabled = false;
      }
    });

    const title = editing ? 'Edit booking' : job ? 'Copy job' : 'New booking';
    officePage(
      profile,
      '#/jobs',
      el('h1', { class: 'page-title' }, title),
      el('section', { class: 'card' },
        input('Client name', 'client', { autocapitalize: 'words', maxlength: '120' }),
        input('Site address', 'address', { autocapitalize: 'words', maxlength: '200' }),
        input('Site contact name', 'cname', { autocapitalize: 'words', maxlength: '80' }),
        input('Site contact phone', 'phone', { type: 'tel', inputmode: 'tel', maxlength: '30' }),
        el('label', null, 'First day'), first,
        el('label', null, 'Last day'), last,
        el('label', null, 'Start time'), start,
        el('label', null, 'Finish time'), end,
        el('label', null, 'Brief scope of work'), scope,
        input('Purchase order', 'po', { maxlength: '60' })),
      el('section', { class: 'card' },
        el('h2', null, 'Trucks and drivers'),
        truckRows,
        clashBox,
        error,
        saveButton,
        el('a', { class: 'button secondary', href: editing ? '#/job/' + r.id : backTo.href }, 'Discard'))
    );
    if (candidate()) recheck();
  }

  // ---------- Week view ----------

  async function showWeek(profile, r) {
    const today = S.today();
    const thisMonday = S.mondayOf(today);
    const upcoming = S.addDays(thisMonday, 7);
    const monday = r.date ? S.mondayOf(r.date) : upcoming;
    const sunday = S.addDays(monday, 6);
    const lo = encodeURIComponent(S.toInstant(monday, '00:00').toISOString());
    const hi = encodeURIComponent(S.toInstant(S.addDays(monday, 7), '00:00').toISOString());
    const range = '&start_at=lt.' + hi + '&end_at=gt.' + lo;
    const [trucks, bookings, downtime, staff, waiting] = await Promise.all([
      api.list('trucks?select=id,name,active,sort_order&order=sort_order,name'),
      api.list('bookings?select=id,job_id,truck_id,start_at,end_at,jobs(client_name,status),driver:profiles!bookings_driver_id_fkey(full_name,email)' + range),
      api.list('truck_downtime?select=id,truck_id,reason,all_day,start_at,end_at' + range),
      api.list('profiles?select=id,full_name,email,usual_truck_id&active=eq.true'),
      api.count('profiles', 'active=eq.false'),
    ]);
    const busy = new Set([...bookings, ...downtime].map((x) => x.truck_id));
    const shown = trucks.filter((t) => t.active || busy.has(t.id));
    const week = S.buildWeek(monday, shown.map((t) => t.id), bookings, downtime);
    const names = Object.fromEntries(trucks.map((t) => [t.id, t.name]));
    const usual = (t) => {
      const who = staff.filter((p) => p.usual_truck_id === t.id).map(personName);
      return who.length ? 'Usually ' + who.join(', ') : 'No usual driver';
    };
    const goWeek = (date) => () => { location.hash = '#/week/' + date; };

    function navButton(label, onclick, on, aria) {
      return el('button', { type: 'button', class: 'nav-button' + (on ? ' on' : ''), onclick, 'aria-label': aria || false }, label);
    }
    const goDate = el('input', { type: 'date', 'aria-label': 'Go to date', value: monday });
    goDate.addEventListener('change', () => { if (goDate.value) location.hash = '#/week/' + goDate.value; });

    const clashText = week.clashes.length
      ? 'Overlap to check: ' + week.clashes.map((c) => names[c.truckId] + ' on ' + S.showDay(c.day)).join(', ')
      : null;

    function chip(cell, c, truckId) {
      const b = c.row;
      return el('a', { class: 'chip' + (c.clash ? ' over' : ''), href: '#/job/' + b.job_id, onclick: setBack(location.hash || '#/', 'Back to week view') },
        el('strong', null, c.start + ' to ' + c.end),
        el('span', null, (b.jobs && b.jobs.client_name) || 'Job'),
        el('span', { class: 'small' }, personName(b.driver) || 'No driver'));
    }
    function downChip(d) {
      return el('a', { class: 'chip down', href: '#/downtime/' + d.row.id, onclick: setBack(location.hash || '#/', 'Back to week view') },
        el('strong', null, 'Truck down'),
        el('span', null, S.REASONS[d.row.reason] || d.row.reason),
        el('span', { class: 'small' }, d.allDay ? 'All day' : d.start + ' to ' + d.end));
    }

    // Wide screens: trucks down the side, days across the top.
    const wide = el('div', { class: 'week-wide' },
      el('div', { class: 'week-scroll' },
        el('div', { class: 'week-grid head' },
          el('div', { class: 'cell head' }, 'Truck'),
          week.days.map((d) => el('div', { class: 'cell head' + (d === today ? ' today' : '') }, S.dayName(d) + ' ' + S.showDate(d).slice(0, 5))),
          shown.map((t) => [
            el('div', { class: 'cell truck' }, el('strong', null, t.name), el('span', { class: 'small muted' }, usual(t))),
            week.byTruck[t.id].map((cell) =>
              el('div', { class: 'cell' + (cell.clash ? ' over' : '') + (cell.day === today ? ' today' : '') },
                cell.free ? el('span', { class: 'small muted' }, 'Free') : null,
                cell.clash ? el('span', { class: 'small clash-label' }, 'Overlap') : null,
                cell.downs.map(downChip),
                cell.chips.map((c) => chip(cell, c, t.id)))),
          ]))));

    // Phones: a small overview, then the details of the chosen day.
    let selDay = week.days.includes(today) ? week.days.indexOf(today) : 0;
    const mini = el('div', { class: 'mini' });
    const detail = el('div', { class: 'stack' });
    function paintNarrow() {
      mini.replaceChildren(...flat(
        el('div'),
        week.days.map((d, i) => el('button', { type: 'button', class: 'mini-head' + (i === selDay ? ' on' : ''), 'aria-label': 'Show ' + S.showDay(d), onclick: () => { selDay = i; paintNarrow(); } },
          el('span', null, S.dayName(d)), el('span', null, S.showDate(d).slice(0, 2)))),
        shown.map((t) => [
          el('div', { class: 'mini-name' }, t.name),
          week.byTruck[t.id].map((cell, i) => {
            const n = cell.chips.length;
            const partOnly = cell.downs.length && cell.downs.every((d) => !d.allDay);
            const [one, two] = cell.clash ? ['Over', 'lap'] : n ? [String(n), n > 1 ? 'jobs' : 'job']
              : partOnly ? ['Part', 'down'] : cell.downs.length ? ['Down', ''] : ['Free', ''];
            const kind = cell.clash ? 'over' : n ? 'busy' : cell.downs.length ? 'down' : 'free';
            return el('button', { type: 'button', class: 'mini-cell ' + kind + (i === selDay ? ' on' : ''),
              'aria-label': t.name + ' ' + S.showDay(week.days[i]) + ': ' + (one + ' ' + two).trim(), onclick: () => { selDay = i; paintNarrow(); } },
              el('span', null, one), el('span', null, two));
          }),
        ])));
      detail.replaceChildren(...flat(
        el('h2', null, S.showDay(week.days[selDay])),
        shown.map((t) => {
          const cell = week.byTruck[t.id][selDay];
          return el('section', { class: 'card tight' },
            el('div', { class: 'row' }, el('strong', null, t.name), el('span', { class: 'small muted' }, usual(t))),
            cell.free ? el('span', { class: 'muted' }, 'Free') : null,
            cell.clash ? el('strong', { class: 'clash-label' }, 'Overlap') : null,
            cell.downs.map(downChip),
            cell.chips.map((c) => chip(cell, c, t.id)));
        })));
    }
    paintNarrow();

    widePage(
      profile,
      '#/',
      waiting ? el('a', { class: 'notice', href: '#/staff' },
        waiting === 1 ? '1 person is waiting to be switched on' : waiting + ' people are waiting to be switched on') : null,
      el('h1', { class: 'page-title' }, 'Truck week view'),
      el('p', { class: 'muted' }, 'Week of ' + S.showDate(monday) + ' to ' + S.showDate(sunday)),
      el('div', { class: 'week-tools' },
        navButton('‹ Previous week', goWeek(S.addDays(monday, -7)), false, 'Show the previous week'),
        navButton('This week', () => { location.hash = '#/week/' + thisMonday; }, monday === thisMonday),
        navButton('Upcoming week', () => { location.hash = '#/'; }, monday === upcoming),
        navButton('Next week ›', goWeek(S.addDays(monday, 7)), false, 'Show the next week'),
        el('label', { class: 'go-date' }, 'Go to date', goDate)),
      el('div', { class: 'week-actions' },
        el('a', { class: 'button primary', href: '#/new', onclick: setBack(location.hash || '#/', 'Back to week view') }, 'New booking'),
        el('a', { class: 'button down', href: '#/downtime/new', onclick: setBack(location.hash || '#/', 'Back to week view') }, 'Add truck downtime')),
      clashText ? el('div', { class: 'clash' }, clashText) : null,
      wide,
      el('div', { class: 'week-narrow' }, mini, detail)
    );
  }

  // ---------- Truck downtime ----------

  async function showDowntime(profile, r) {
    const editing = !!r.id;
    const [trucks, rows] = await Promise.all([
      api.list('trucks?select=id,name,active,sort_order&order=sort_order,name'),
      editing ? api.list('truck_downtime?id=eq.' + encodeURIComponent(r.id) + '&select=*') : Promise.resolve([]),
    ]);
    const row = rows[0];
    if (editing && !row) {
      officePage(profile, '#/', el('section', { class: 'card' },
        el('h1', null, 'Downtime not found'), el('a', { class: 'button secondary', href: '#/' }, 'Back to week view')));
      return;
    }
    const dt = { truck: (trucks.find((t) => t.active) || trucks[0] || {}).id, reason: 'maintenance', first: '', last: '', allDay: true, start: '', end: '', note: '' };
    if (row) {
      const x = S.fromRow(row);
      Object.assign(dt, { truck: row.truck_id, reason: row.reason, first: x.firstDay, last: x.lastDay, allDay: row.all_day, start: row.all_day ? '' : x.start, end: row.all_day ? '' : x.end, note: row.notes || '' });
    }
    const names = Object.fromEntries(trucks.map((t) => [t.id, t.name]));

    const truck = el('select', { 'aria-label': 'Truck' });
    trucks.filter((t) => t.active || t.id === dt.truck).forEach((t) => truck.append(el('option', { value: t.id }, t.name + (t.active ? '' : ' (not in use)'))));
    truck.value = dt.truck;
    const reason = el('select', { 'aria-label': 'Reason' });
    Object.entries(S.REASONS).forEach(([v, label]) => reason.append(el('option', { value: v }, label)));
    reason.value = dt.reason;
    const first = el('input', { type: 'date', 'aria-label': 'First day' });
    const last = el('input', { type: 'date', 'aria-label': 'Last day' });
    first.value = dt.first; last.value = dt.last;
    const start = el('input', { type: 'time', 'aria-label': 'From' });
    const end = el('input', { type: 'time', 'aria-label': 'Until' });
    start.value = dt.start; end.value = dt.end;
    const note = el('input', { type: 'text', 'aria-label': 'Note', maxlength: '200' });
    note.value = dt.note;
    const allDay = el('button', { type: 'button', class: 'pick' });
    const times = el('div', { class: 'stack tight' }, el('label', null, 'From'), start, el('label', null, 'Until'), end);
    function paintAllDay() {
      allDay.textContent = dt.allDay ? 'All day (tap to set times)' : 'Set times (tap for all day)';
      allDay.setAttribute('aria-pressed', dt.allDay ? 'true' : 'false');
      allDay.className = 'pick' + (dt.allDay ? ' on' : '');
      times.hidden = dt.allDay;
    }

    const clashBox = el('div', { class: 'clash', hidden: true, role: 'status' });
    const error = el('p', { class: 'error', role: 'alert' });
    const saveButton = el('button', { type: 'button', class: 'primary' }, 'Save downtime');
    let seen = ''; let ticket = 0; let timer = null;

    function candidate() {
      if (!dt.truck || !dt.first || !dt.last || dt.last < dt.first) return null;
      if (!dt.allDay && (!dt.start || !dt.end || dt.end <= dt.start)) return null;
      return { firstDay: dt.first, lastDay: dt.last, start: dt.start, end: dt.end, allDay: dt.allDay };
    }
    async function check() {
      const c = candidate();
      if (!c) return [];
      const lo = encodeURIComponent(S.toInstant(dt.first, '00:00').toISOString());
      const hi = encodeURIComponent(S.toInstant(S.addDays(dt.last, 1), '00:00').toISOString());
      const range = '&truck_id=eq.' + dt.truck + '&start_at=lt.' + hi + '&end_at=gt.' + lo;
      const [bookings, downtime] = await Promise.all([
        api.list('bookings?select=id,job_id,truck_id,start_at,end_at,jobs(client_name,status)' + range),
        api.list('truck_downtime?select=id,truck_id,reason,all_day,start_at,end_at' + range),
      ]);
      return S.inTheWayOfDowntime(c, dt.truck, bookings, downtime, editing ? r.id : null);
    }
    function paintClashes(found) {
      clashBox.hidden = !found.length;
      clashBox.replaceChildren(...(found.length ? [el('strong', null, 'Overlap: '), found.join(' '), ' Move the booking, or save anyway.'] : []));
      saveButton.textContent = found.length && found.join('|') === seen ? 'Override and save downtime' : 'Save downtime';
    }
    function recheck() {
      error.textContent = '';
      clearTimeout(timer);
      const mine = ++ticket;
      timer = setTimeout(async () => {
        try {
          const found = await check();
          if (mine === ticket) paintClashes(found);
        } catch (e) {
          if (mine === ticket && e.code === 'signed_out') showLogin(e.message);
        }
      }, 300);
    }

    truck.addEventListener('change', () => { dt.truck = truck.value; recheck(); });
    reason.addEventListener('change', () => { dt.reason = reason.value; });
    first.addEventListener('change', () => {
      dt.first = first.value;
      if (dt.first && (!dt.last || dt.last < dt.first)) { dt.last = dt.first; last.value = dt.last; }
      recheck();
    });
    last.addEventListener('change', () => { dt.last = last.value; recheck(); });
    start.addEventListener('change', () => { dt.start = start.value; recheck(); });
    end.addEventListener('change', () => { dt.end = end.value; recheck(); });
    note.addEventListener('input', () => { dt.note = note.value; });
    allDay.addEventListener('click', () => { dt.allDay = !dt.allDay; paintAllDay(); recheck(); });
    paintAllDay();

    saveButton.addEventListener('click', async () => {
      error.textContent = '';
      if (!dt.first || !dt.last) { error.textContent = 'Choose the first and last day.'; return; }
      if (dt.last < dt.first) { error.textContent = 'The last day cannot be before the first day.'; return; }
      if (!dt.allDay && (!dt.start || !dt.end)) { error.textContent = 'Choose the From and Until times, or use all day.'; return; }
      if (!dt.allDay && dt.end <= dt.start) { error.textContent = 'The Until time must be after the From time.'; return; }
      saveButton.disabled = true;
      try {
        ticket += 1;
        clearTimeout(timer);
        const found = await check();
        paintClashes(found);
        const key = found.join('|');
        if (found.length && key !== seen) {
          seen = key;
          saveButton.textContent = 'Override and save downtime';
          clashBox.scrollIntoView({ block: 'center' });
          saveButton.disabled = false;
          return;
        }
        const body = {
          truck_id: dt.truck, reason: dt.reason, all_day: dt.allDay, notes: dt.note.trim() || null,
          start_at: S.toInstant(dt.first, dt.allDay ? '00:00' : dt.start).toISOString(),
          end_at: (dt.allDay ? S.toInstant(S.addDays(dt.last, 1), '00:00') : S.toInstant(dt.last, dt.end)).toISOString(),
        };
        if (editing) await api.update('truck_downtime', r.id, body);
        else await api.insert('truck_downtime', body);
        location.hash = '#/week/' + dt.first;
      } catch (e) {
        if (e.code === 'signed_out') { showLogin(e.message); return; }
        error.textContent = e.message || 'Could not save. Try again.';
        saveButton.disabled = false;
      }
    });

    const removeButton = editing
      ? el('button', { type: 'button', class: 'secondary danger-outline', onclick: async () => {
          if (!window.confirm('Remove this downtime? ' + names[dt.truck] + ' will show as free on those days.')) return;
          try {
            await api.remove('truck_downtime', r.id);
            location.hash = '#/week/' + dt.first;
          } catch (e) {
            if (e.code === 'signed_out') showLogin(e.message);
            else error.textContent = e.message || 'Could not remove. Try again.';
          }
        } }, 'Remove downtime')
      : null;

    officePage(
      profile,
      '#/',
      el('h1', { class: 'page-title' }, editing ? 'Edit truck downtime' : 'Add truck downtime'),
      el('section', { class: 'card' },
        el('label', null, 'Truck'), truck,
        el('label', null, 'Reason'), reason,
        el('label', null, 'First day'), first,
        el('label', null, 'Last day'), last,
        allDay, times,
        el('label', null, 'Note (optional)'), note,
        clashBox, error, saveButton,
        el('a', { class: 'button secondary', href: backTo.href }, 'Discard'),
        removeButton));
    if (candidate()) recheck();
  }

  async function showTrucks(profile) {
    const trucks = await api.list('trucks?select=id,name,active,sort_order&order=sort_order,name');
    const list = el('div', { class: 'stack' });

    function truckCard(truck) {
      const status = statusLine();
      const name = el('input', { type: 'text', value: truck.name, 'aria-label': 'Truck name', autocapitalize: 'characters', maxlength: '40' });
      const badge = el('span', { class: 'badge' });
      const toggle = el('button', { type: 'button', class: 'secondary' });
      const saveName = el('button', { type: 'button', class: 'secondary' }, 'Save name');

      function paint() {
        badge.textContent = truck.active ? 'In use' : 'Not in use';
        badge.className = 'badge ' + (truck.active ? 'on' : 'off');
        toggle.textContent = truck.active ? 'Take out of use' : 'Put back in use';
      }

      async function change(changes, button) {
        button.disabled = true;
        status.saving();
        try {
          Object.assign(truck, await api.update('trucks', truck.id, changes));
          name.value = truck.name;
          paint();
          status.saved();
        } catch (e) {
          status.failed(e);
        }
        button.disabled = false;
      }

      saveName.addEventListener('click', () => {
        const value = name.value.trim();
        if (!value) { status.failed({ message: 'Enter a truck name.' }); return; }
        change({ name: value }, saveName);
      });
      toggle.addEventListener('click', () => change({ active: !truck.active }, toggle));
      paint();

      return el('section', { class: 'card' },
        el('div', { class: 'row' }, el('strong', null, 'Truck'), badge),
        name, saveName, toggle, status.line);
    }

    trucks.forEach((t) => list.append(truckCard(t)));

    const addStatus = statusLine();
    const newName = el('input', { type: 'text', 'aria-label': 'New truck name', placeholder: 'e.g. HDX007', autocapitalize: 'characters', maxlength: '40' });
    const addButton = el('button', { type: 'button', class: 'primary' }, 'Add truck');
    addButton.addEventListener('click', async () => {
      const value = newName.value.trim();
      if (!value) { addStatus.failed({ message: 'Enter a truck name.' }); return; }
      addButton.disabled = true;
      addStatus.saving();
      try {
        const next = trucks.reduce((m, t) => Math.max(m, t.sort_order), 0) + 1;
        const created = await api.insert('trucks', { name: value, sort_order: next });
        trucks.push(created);
        list.append(truckCard(created));
        newName.value = '';
        addStatus.saved();
      } catch (e) {
        addStatus.failed(e);
      }
      addButton.disabled = false;
    });

    officePage(
      profile,
      '#/trucks',
      el('h1', { class: 'page-title' }, 'Trucks'),
      el('p', { class: 'muted' }, 'A truck that is not in use cannot be picked for new bookings. Its past jobs are kept.'),
      list,
      el('section', { class: 'card add' }, el('h2', null, 'Add a truck'), newName, addButton, addStatus.line)
    );
  }

  async function showStaff(profile) {
    const [people, trucks] = await Promise.all([
      api.list('profiles?select=id,full_name,email,role,active,usual_truck_id&order=full_name'),
      api.list('trucks?select=id,name,active,sort_order&order=sort_order,name'),
    ]);
    // People waiting to be switched on come first, so they are not missed.
    people.sort((a, b) => Number(a.active) - Number(b.active) || (a.full_name || a.email || '').localeCompare(b.full_name || b.email || ''));

    function personCard(person) {
      const isMe = person.id === profile.id;
      const status = statusLine();
      const name = el('input', { type: 'text', value: person.full_name || '', 'aria-label': 'Name', placeholder: 'Full name', autocapitalize: 'words', maxlength: '80' });
      const saveName = el('button', { type: 'button', class: 'secondary' }, 'Save name');
      const badge = el('span', { class: 'badge' });
      const login = el('button', { type: 'button' });
      const role = el('select', { 'aria-label': 'Role', disabled: isMe },
        el('option', { value: 'driver' }, 'Field staff'),
        el('option', { value: 'office' }, 'Office'));
      role.value = person.role;
      const truck = el('select', { 'aria-label': 'Usual truck' }, el('option', { value: '' }, 'No usual truck'));
      trucks
        .filter((t) => t.active || t.id === person.usual_truck_id)
        .forEach((t) => truck.append(el('option', { value: t.id }, t.name + (t.active ? '' : ' (not in use)'))));
      truck.value = person.usual_truck_id || '';

      function paint() {
        badge.textContent = person.active ? 'Login on' : 'Waiting / off';
        badge.className = 'badge ' + (person.active ? 'on' : 'off');
        login.textContent = person.active ? 'Switch login off' : 'Switch login on';
        login.className = person.active ? 'secondary' : 'primary';
        login.disabled = isMe;
      }

      async function change(changes, button, undo) {
        if (button) button.disabled = true;
        status.saving();
        try {
          Object.assign(person, await api.update('profiles', person.id, changes));
          status.saved();
        } catch (e) {
          if (undo) undo();
          status.failed(e);
        }
        paint();
        if (button) button.disabled = false;
      }

      saveName.addEventListener('click', () => change({ full_name: name.value.trim() }, saveName));
      login.addEventListener('click', () => change({ active: !person.active }, login));
      truck.addEventListener('change', () => {
        const before = person.usual_truck_id || '';
        change({ usual_truck_id: truck.value || null }, null, () => { truck.value = before; });
      });
      role.addEventListener('change', () => {
        const before = person.role;
        if (role.value === 'office' && !window.confirm('Make this person an office user? Office users can see and change everything.')) {
          role.value = before;
          return;
        }
        change({ role: role.value }, null, () => { role.value = before; });
      });
      paint();

      return el('section', { class: 'card' },
        el('div', { class: 'row' }, el('strong', null, person.full_name || 'No name yet'), badge),
        el('p', { class: 'muted small' }, (person.email || '') + (isMe ? ' (this is you)' : '')),
        el('label', null, 'Name'), name, saveName,
        el('label', null, 'Role'), role,
        el('label', null, 'Usual truck'), truck,
        login,
        status.line);
    }

    officePage(
      profile,
      '#/staff',
      el('h1', { class: 'page-title' }, 'Staff'),
      el('p', { class: 'muted' }, 'New people appear here after they sign up. Switch their login on before they can see any jobs.'),
      el('div', { class: 'stack' }, people.map(personCard))
    );
  }

  // ---------- Field screens (drivers, and office people who also drive) ----------

  const store = HydrexSheets.createSheetStore({
    storage: window.localStorage, api, newId: () => crypto.randomUUID(),
  });
  const photos = HydrexPhotos.createPhotoStore({
    db: HydrexPhotos.indexedDbQueue(), api, sheets: store, newId: () => crypto.randomUUID(),
  });
  let field = null;

  // Draws a field screen with the bottom tabs. mode is 'field' (a driver) or 'office' (Will, driving).
  function fieldShell(ctx, active, data, ...content) {
    const unread = data.unread.length;
    const tabs = el('nav', { class: 'tabs', 'aria-label': 'Field menu' },
      el('a', { href: ctx.base, class: 'tab', 'aria-current': active === 'jobs' ? 'page' : false }, 'My jobs'),
      el('a', { href: ctx.base + 'alerts', class: 'tab', 'aria-current': active === 'alerts' ? 'page' : false },
        'Alerts', unread ? el('span', { class: 'count' }, String(unread)) : null),
      ctx.mode === 'field' ? el('button', { type: 'button', class: 'tab', onclick: signOut }, 'Sign out') : null);
    const banner = el('p', { id: 'sync-banner', class: 'sync-banner', role: 'status', hidden: true });
    const main = el('main', { class: 'page has-tabs' }, ...content);
    if (ctx.mode === 'office') render(header(ctx.profile), el('main', { class: 'page' }, menu('#/my'), banner, ...content), tabs);
    else render(header(ctx.profile), banner, main, tabs);
    field.paintBanner();
  }

  async function showFieldRoute(profile, mode) {
    if (!field) {
      field = HydrexField.create({ api, store, photos, storage: window.localStorage, compress: HydrexPhotos.compressImage, el, flat, S: HydrexSchedule, personName, showLogin });
      field.start();
    }
    const hash = location.hash.replace(/^#/, '') || '/';
    const base = mode === 'office' ? '#/my/' : '#/';
    const sub = mode === 'office' ? hash.replace(/^\/my\/?/, '') : hash.replace(/^\//, '');
    const ctx = { profile, mode, base, shell: (active, data, ...content) => fieldShell(ctx, active, data, ...content) };
    window.scrollTo(0, 0);
    try {
      await field.show(ctx, sub);
    } catch (e) {
      if (e.code === 'signed_out') { showLogin(e.message); return; }
      const retry = el('button', { type: 'button', class: 'primary', onclick: () => showFieldRoute(profile, mode) }, 'Try again');
      const box = el('section', { class: 'card' }, el('p', { class: 'error' }, e.message || 'Something went wrong.'), retry);
      if (mode === 'office') officePage(profile, '#/my', box); else render(...page(profile, box));
    }
  }

  // The signed-in person is remembered on the phone so the app can open with no signal.
  const PROFILE_KEY = 'hydrex.profile';
  const noSignal = (e) => e && (e.code === 'offline' || e.code === 'server');

  async function loadProfile() {
    try {
      const profile = await api.getProfile();
      if (profile) {
        try { window.localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch (e) { /* fine */ }
      }
      return { profile, saved: false };
    } catch (e) {
      if (!noSignal(e)) throw e;
      let saved = null;
      try { saved = JSON.parse(window.localStorage.getItem(PROFILE_KEY) || 'null'); } catch (x) { saved = null; }
      // Only a copy for the same login counts, and only for people who work from My jobs.
      if (saved && saved.active && saved.email === api.email() && (saved.role === 'driver' || (saved.role === 'office' && saved.drives))) {
        return { profile: saved, saved: true };
      }
      throw e;
    }
  }

  async function signOut() {
    const waiting = store.pending() + photos.pending();
    if (waiting && !window.confirm('Some job sheets or photos have not uploaded yet. If you sign out now they stay on this phone and upload after you sign in again with signal. Sign out anyway?')) return;
    await api.signOut();
    ['hydrex.profile'].concat(Object.keys(window.localStorage).filter((k) => /^hydrex\.(mine|alerts)\./.test(k)))
      .forEach((k) => { try { window.localStorage.removeItem(k); } catch (e) { /* fine */ } });
    current = null;
    fieldProfile = null;
    showLogin('');
  }

  async function start() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    if (!api.hasSession()) {
      showLogin('');
      return;
    }
    showLoading();
    try {
      const { profile, saved } = await loadProfile();
      if (!profile) {
        showProblem('Your login has no profile yet. Ask the office to check it.');
      } else if (!profile.active) {
        showWaiting(profile);
      } else if (profile.role === 'office') {
        current = profile;
        if (saved) {
          if (!location.hash.startsWith('#/my')) history.replaceState(null, '', '#/my/');
        } else {
          profile.drives = (await api.count('bookings', 'driver_id=eq.' + profile.id)) > 0;
          try { window.localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch (e) { /* fine */ }
        }
        await showOfficeRoute();
      } else {
        fieldProfile = profile;
        await showFieldRoute(profile, 'field');
      }
    } catch (e) {
      if (e.code === 'signed_out') showLogin(e.message);
      else showProblem(e.message || 'Something went wrong. Try again.');
    }
  }

  let fieldProfile = null;
  window.addEventListener('hashchange', () => {
    if (current) showOfficeRoute();
    else if (fieldProfile) showFieldRoute(fieldProfile, 'field');
  });

  start();
})();
