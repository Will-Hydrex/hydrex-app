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
    const links = [['#/', 'Home'], ['#/trucks', 'Trucks'], ['#/staff', 'Staff']];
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

  function route() {
    const hash = location.hash.replace(/^#/, '') || '/';
    return ['/', '/trucks', '/staff'].includes(hash) ? hash : '/';
  }

  async function showOfficeRoute() {
    const profile = current;
    const where = route();
    officePage(profile, '#' + where, el('p', { class: 'muted' }, 'Loading…'));
    try {
      if (where === '/trucks') await showTrucks(profile);
      else if (where === '/staff') await showStaff(profile);
      else await showOfficeHome(profile);
    } catch (e) {
      if (e.code === 'signed_out') showLogin(e.message);
      else officePage(profile, '#' + where, el('section', { class: 'card' },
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
        el('p', null, 'The truck week view and bookings come next.'),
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
