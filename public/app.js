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
    kids.flat().forEach((kid) => {
      if (kid != null) node.append(kid);
    });
    return node;
  }

  function render(...parts) {
    root.replaceChildren(...parts);
  }

  function header(profile) {
    return el(
      'header',
      { class: 'top' },
      el('span', { class: 'brand' }, 'Hydrex'),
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
    const links = [['#/', 'Home'], ['#/jobs', 'Jobs'], ['#/trucks', 'Trucks'], ['#/staff', 'Staff']];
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

  const ID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';

  function route() {
    const hash = location.hash.replace(/^#/, '') || '/';
    let m;
    if (['/jobs', '/trucks', '/staff'].includes(hash)) return { name: hash.slice(1) };
    if (hash === '/new') return { name: 'form' };
    if ((m = hash.match(new RegExp('^/new/' + ID + '$')))) return { name: 'form', copyId: m[1] };
    if ((m = hash.match(new RegExp('^/job/' + ID + '$')))) return { name: 'job', id: m[1] };
    if ((m = hash.match(new RegExp('^/job/' + ID + '/edit$')))) return { name: 'form', id: m[1] };
    return { name: 'home' };
  }

  function menuFor(r) {
    if (r.name === 'home') return '#/';
    if (r.name === 'trucks' || r.name === 'staff') return '#/' + r.name;
    return '#/jobs';
  }

  async function showOfficeRoute() {
    const profile = current;
    const r = route();
    window.scrollTo(0, 0);
    officePage(profile, menuFor(r), el('p', { class: 'muted' }, 'Loading…'));
    try {
      if (r.name === 'trucks') await showTrucks(profile);
      else if (r.name === 'staff') await showStaff(profile);
      else if (r.name === 'jobs') await showJobs(profile);
      else if (r.name === 'job') await showJob(profile, r.id);
      else if (r.name === 'form') await showForm(profile, r);
      else await showOfficeHome(profile);
    } catch (e) {
      if (e.code === 'signed_out') showLogin(e.message);
      else officePage(profile, menuFor(r), el('section', { class: 'card' },
        el('p', { class: 'error' }, e.message || 'Something went wrong.'),
        el('button', { type: 'button', class: 'primary', onclick: showOfficeRoute }, 'Try again')));
    }
  }

  async function showOfficeHome(profile) {
    const [trucks, jobs, waiting] = await Promise.all([
      api.count('trucks'),
      api.count('jobs'),
      api.count('profiles', 'active=eq.false'),
    ]);
    const notice = waiting
      ? el('a', { class: 'notice', href: '#/staff' },
          waiting === 1 ? '1 person is waiting to be switched on' : waiting + ' people are waiting to be switched on')
      : null;
    officePage(
      profile,
      '#/',
      el(
        'section',
        { class: 'card' },
        el('h1', null, 'Office'),
        notice,
        el('a', { class: 'button primary', href: '#/new' }, 'New booking'),
        el('p', null, 'The truck week view comes next.'),
        el('ul', { class: 'stats' }, stat('Trucks', trucks), stat('Jobs', jobs))
      )
    );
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
      'jobs?select=id,client_name,site_address,status,cancellation_charge,created_at,bookings(id,start_at,end_at,trucks(name))&order=created_at.desc&limit=200'
    );
    const open = jobs.filter((j) => j.status === 'booked' || j.status === 'in_progress')
      .sort((a, b) => firstStart(a).localeCompare(firstStart(b)));
    const closed = jobs.filter((j) => !open.includes(j));

    function row(job) {
      return el('a', { class: 'job-row', href: '#/job/' + job.id },
        el('span', { class: 'row' }, el('strong', null, job.client_name), el('span', { class: 'badge ' + (job.status === 'cancelled' ? 'off' : 'on') }, statusText(job))),
        el('span', null, whenText(job.bookings || [])),
        el('span', { class: 'muted small' }, (job.bookings || []).map((b) => (b.trucks && b.trucks.name) || '').join(', ')));
    }

    officePage(
      profile,
      '#/jobs',
      el('h1', { class: 'page-title' }, 'Jobs'),
      el('a', { class: 'button primary', href: '#/new' }, 'New booking'),
      jobs.length ? null : el('p', { class: 'muted' }, 'No jobs yet.'),
      open.length ? el('h2', { class: 'list-title' }, 'Booked and in progress') : null,
      el('div', { class: 'stack' }, open.map(row)),
      closed.length ? el('h2', { class: 'list-title' }, 'Completed and cancelled') : null,
      el('div', { class: 'stack' }, closed.map(row))
    );
  }

  async function loadJob(id) {
    const rows = await api.list(
      'jobs?id=eq.' + encodeURIComponent(id) +
      '&select=*,bookings(id,truck_id,driver_id,start_at,end_at,trucks(name),driver:profiles!bookings_driver_id_fkey(full_name,email))'
    );
    return rows[0] || null;
  }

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

    officePage(
      profile,
      '#/jobs',
      el('a', { class: 'button secondary', href: '#/jobs' }, 'Back to jobs'),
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
      el('p', { class: 'muted' }, 'Job sheets are built in the next step.')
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
        el('a', { class: 'button secondary', href: editing ? '#/job/' + r.id : '#/jobs' }, 'Discard'))
    );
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

  function showField(profile, bookings) {
    render(
      ...page(
        profile,
        el(
          'section',
          { class: 'card' },
          el('h1', null, 'My jobs'),
          el('p', null, 'Signed in. Your jobs and job sheets come next.'),
          el('ul', { class: 'stats' }, stat('Your bookings', bookings))
        )
      )
    );
  }

  async function signOut() {
    await api.signOut();
    current = null;
    showLogin('');
  }

  async function start() {
    if (!api.hasSession()) {
      showLogin('');
      return;
    }
    showLoading();
    try {
      const profile = await api.getProfile();
      if (!profile) {
        showProblem('Your login has no profile yet. Ask the office to check it.');
      } else if (!profile.active) {
        showWaiting(profile);
      } else if (profile.role === 'office') {
        current = profile;
        await showOfficeRoute();
      } else {
        showField(profile, await api.count('bookings'));
      }
    } catch (e) {
      if (e.code === 'signed_out') showLogin(e.message);
      else showProblem(e.message || 'Something went wrong. Try again.');
    }
  }

  window.addEventListener('hashchange', () => {
    if (current) showOfficeRoute();
  });

  start();
})();
