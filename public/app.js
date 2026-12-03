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

  function showOffice(profile, trucks, jobs) {
    render(
      ...page(
        profile,
        el(
          'section',
          { class: 'card' },
          el('h1', null, 'Office'),
          el('p', null, 'Signed in. The truck week view and bookings come next.'),
          el('ul', { class: 'stats' }, stat('Trucks', trucks), stat('Jobs', jobs))
        )
      )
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
        const [trucks, jobs] = await Promise.all([api.count('trucks'), api.count('jobs')]);
        showOffice(profile, trucks, jobs);
      } else {
        showField(profile, await api.count('bookings'));
      }
    } catch (e) {
      if (e.code === 'signed_out') showLogin(e.message);
      else showProblem(e.message || 'Something went wrong. Try again.');
    }
  }

  start();
})();
