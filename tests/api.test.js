'use strict';
// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApi } = require('../public/api.js');

function memoryStorage(initial) {
  const data = new Map(Object.entries(initial || {}));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    has: (k) => data.has(k),
  };
}

function reply(status, body, headers) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: { get: (name) => (headers || {})[name.toLowerCase()] || null },
  };
}

const goodToken = { access_token: 'a1', refresh_token: 'r1', expires_in: 3600, user: { id: 'u1', email: 'x@example.com' } };

function make(handler, storage, now) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init, calls);
  };
  return { api: createApi({ fetch, storage: storage || memoryStorage(), now }), calls };
}

test('sign in stores the session and sends the email trimmed', async () => {
  const storage = memoryStorage();
  const { api, calls } = make(() => reply(200, goodToken), storage);
  const user = await api.signIn('  x@example.com ', 'pw');
  assert.equal(user.id, 'u1');
  assert.equal(api.hasSession(), true);
  assert.equal(storage.has('hydrex.session'), true);
  assert.equal(JSON.parse(calls[0].init.body).email, 'x@example.com');
});

test('wrong password gives a plain message and no session', async () => {
  const { api } = make(() => reply(400, { error_code: 'invalid_credentials' }));
  await assert.rejects(() => api.signIn('x@example.com', 'bad'), { code: 'credentials', message: 'That email or password is not right.' });
  assert.equal(api.hasSession(), false);
});

test('no signal while signing in says so', async () => {
  const { api } = make(() => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(() => api.signIn('x@example.com', 'pw'), { code: 'offline' });
});

test('too many tries is reported', async () => {
  const { api } = make(() => reply(429, {}));
  await assert.rejects(() => api.signIn('x@example.com', 'pw'), { code: 'rate' });
});

test('an expired token is refreshed before a request', async () => {
  let t = 1000;
  const { api, calls } = make((url) => {
    if (url.includes('grant_type=password')) return reply(200, goodToken);
    if (url.includes('grant_type=refresh_token')) return reply(200, { ...goodToken, access_token: 'a2', refresh_token: 'r2' });
    return reply(200, [{ id: 'u1', role: 'office', active: true }]);
  }, memoryStorage(), () => t);
  await api.signIn('x@example.com', 'pw');
  t += 3600 * 1000; // an hour later
  const profile = await api.getProfile();
  assert.equal(profile.role, 'office');
  const last = calls[calls.length - 1];
  assert.equal(last.init.headers.Authorization, 'Bearer a2');
});

test('a 401 triggers one refresh and one retry', async () => {
  let rest = 0;
  const { api, calls } = make((url) => {
    if (url.includes('grant_type=password')) return reply(200, goodToken);
    if (url.includes('grant_type=refresh_token')) return reply(200, { ...goodToken, access_token: 'a2', refresh_token: 'r2' });
    rest += 1;
    return rest === 1 ? reply(401, {}) : reply(200, [{ id: 'u1' }]);
  });
  await api.signIn('x@example.com', 'pw');
  const profile = await api.getProfile();
  assert.equal(profile.id, 'u1');
  assert.equal(calls.filter((c) => c.url.includes('/rest/v1/')).length, 2);
});

test('a refused refresh signs the person out', async () => {
  let t = 1000;
  const storage = memoryStorage();
  const { api } = make((url) => {
    if (url.includes('grant_type=password')) return reply(200, goodToken);
    return reply(400, { error: 'invalid_grant' });
  }, storage, () => t);
  await api.signIn('x@example.com', 'pw');
  t += 3600 * 1000;
  await assert.rejects(() => api.getProfile(), { code: 'signed_out' });
  assert.equal(api.hasSession(), false);
  assert.equal(storage.has('hydrex.session'), false);
});

test('no signal while refreshing keeps the sign-in', async () => {
  let t = 1000;
  let offline = false;
  const { api } = make((url) => {
    if (offline) throw new TypeError('Failed to fetch');
    return reply(200, goodToken);
  }, memoryStorage(), () => t);
  await api.signIn('x@example.com', 'pw');
  t += 3600 * 1000;
  offline = true;
  await assert.rejects(() => api.getProfile(), { code: 'offline' });
  assert.equal(api.hasSession(), true);
});

test('count reads the total from the content-range header', async () => {
  const { api } = make((url) => {
    if (url.includes('/auth/')) return reply(200, goodToken);
    return reply(200, null, { 'content-range': '0-5/6' });
  });
  await api.signIn('x@example.com', 'pw');
  assert.equal(await api.count('trucks'), 6);
});

test('count is zero for an empty table', async () => {
  const { api } = make((url) => {
    if (url.includes('/auth/')) return reply(200, goodToken);
    return reply(200, null, { 'content-range': '*/0' });
  });
  await api.signIn('x@example.com', 'pw');
  assert.equal(await api.count('jobs'), 0);
});

test('sign out clears the session even with no signal', async () => {
  const storage = memoryStorage();
  let offline = false;
  const { api } = make(() => {
    if (offline) throw new TypeError('Failed to fetch');
    return reply(200, goodToken);
  }, storage);
  await api.signIn('x@example.com', 'pw');
  offline = true;
  await api.signOut();
  assert.equal(api.hasSession(), false);
  assert.equal(storage.has('hydrex.session'), false);
});

test('the session is picked up again after the page reloads', async () => {
  const storage = memoryStorage();
  const first = make(() => reply(200, goodToken), storage).api;
  await first.signIn('x@example.com', 'pw');
  const second = make(() => reply(200, [{ id: 'u1' }]), storage).api;
  assert.equal(second.hasSession(), true);
  assert.equal(second.email(), 'x@example.com');
});
