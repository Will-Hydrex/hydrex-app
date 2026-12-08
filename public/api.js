'use strict';
// Talks to Supabase (sign-in and database) using plain fetch, with no libraries.
// The publishable key is meant to be public: what each person can see is decided
// by the database's row level security, not by hiding this key.
(function (root) {
  const SUPABASE_URL = 'https://zagqkofesxfrbqwgoqef.supabase.co';
  const PUBLISHABLE_KEY = 'sb_publishable_b5Q6HsYTaCLWST104PTXcw_igWh-38r';
  const STORE_KEY = 'hydrex.session';

  class AppError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code; // offline, credentials, rate, server, signed_out
    }
  }

  function createApi(opts) {
    const fetchFn = opts.fetch;
    const storage = opts.storage;
    const now = opts.now || (() => Date.now());
    const url = opts.url || SUPABASE_URL;
    const key = opts.key || PUBLISHABLE_KEY;
    let session = read();
    let refreshing = null;

    function read() {
      try {
        const raw = storage.getItem(STORE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    }

    function write(next) {
      session = next;
      try {
        if (next) storage.setItem(STORE_KEY, JSON.stringify(next));
        else storage.removeItem(STORE_KEY);
      } catch (e) {
        // Storage can be unavailable; the app still works until the page closes.
      }
    }

    // A failed fetch means no signal. Keep the sign-in and say so.
    async function send(path, init) {
      try {
        return await fetchFn(url + path, init);
      } catch (e) {
        throw new AppError('offline', 'No signal. Check your connection and try again.');
      }
    }

    function toSession(data) {
      const expiresAt = data.expires_at ? data.expires_at * 1000 : now() + (data.expires_in || 3600) * 1000;
      return {
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: expiresAt,
        user: { id: data.user && data.user.id, email: data.user && data.user.email },
      };
    }

    async function signIn(email, password) {
      const res = await send('/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: String(email).trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) throw new AppError('rate', 'Too many tries. Wait a minute, then try again.');
      if (res.status >= 500) throw new AppError('server', 'The server had a problem. Try again in a minute.');
      if (!res.ok || !data.access_token) throw new AppError('credentials', 'That email or password is not right.');
      write(toSession(data));
      return session.user;
    }

    async function doRefresh() {
      const res = await send('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: session.refresh_token }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.access_token) {
        write(toSession(data));
        return;
      }
      if (res.status >= 500 || res.status === 429) {
        throw new AppError('server', 'The server had a problem. Try again in a minute.');
      }
      write(null);
      throw new AppError('signed_out', 'Your sign-in has expired. Please sign in again.');
    }

    function refresh() {
      if (!session) return Promise.reject(new AppError('signed_out', 'Please sign in.'));
      if (!refreshing) {
        refreshing = doRefresh().finally(() => {
          refreshing = null;
        });
      }
      return refreshing;
    }

    async function token() {
      if (!session) throw new AppError('signed_out', 'Please sign in.');
      if (session.expires_at - now() < 60000) await refresh();
      return session.access_token;
    }

    async function restOnce(path, init) {
      const t = await token();
      return send('/rest/v1/' + path, {
        ...init,
        headers: { apikey: key, Authorization: 'Bearer ' + t, ...((init && init.headers) || {}) },
      });
    }

    async function rest(path, init) {
      let res = await restOnce(path, init || {});
      if (res.status === 401) {
        await refresh();
        res = await restOnce(path, init || {});
      }
      return res;
    }

    function failure(res) {
      return new AppError('server', 'The server had a problem (' + res.status + '). Try again in a minute.');
    }

    async function getProfile() {
      if (!session) throw new AppError('signed_out', 'Please sign in.');
      const res = await rest(
        'profiles?select=id,full_name,email,role,active&id=eq.' + encodeURIComponent(session.user.id)
      );
      if (!res.ok) throw failure(res);
      const rows = await res.json();
      return rows[0] || null;
    }

    // Number of rows the signed-in person is allowed to see in a table.
    async function count(table, filter) {
      const res = await rest(table + '?select=id' + (filter ? '&' + filter : ''), { method: 'HEAD', headers: { Prefer: 'count=exact' } });
      if (!res.ok) throw failure(res);
      const total = Number((res.headers.get('content-range') || '').split('/')[1]);
      return Number.isFinite(total) ? total : 0;
    }

    // Reads rows. The path is a table name with filters, e.g. 'trucks?select=*&order=name'.
    async function list(path) {
      const res = await rest(path);
      if (!res.ok) throw failure(res);
      return res.json();
    }

    // Turns a refused save into a short message for the screen.
    async function saveFailure(res) {
      const body = await res.json().catch(() => ({}));
      if (res.status === 409 || body.code === '23505') {
        return new AppError('duplicate', 'That name is already in use.');
      }
      if ((body.code === '42501' && body.message && body.message.startsWith('You cannot')) || body.code === 'P0001') {
        return new AppError('denied', body.message);
      }
      if (body.code === '23503') {
        return new AppError('denied', 'A truck that already has a job sheet cannot be taken off the job.');
      }
      if (body.code === '23514') {
        return new AppError('denied', 'Check the dates and times, and that the client name is filled in.');
      }
      if (res.status === 401 || res.status === 403) {
        return new AppError('denied', 'You are not allowed to make that change.');
      }
      return failure(res);
    }

    // Saves one row by id and hands back the saved row. Nothing saved means not allowed.
    async function update(table, id, changes) {
      const res = await rest(table + '?id=eq.' + encodeURIComponent(id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(changes),
      });
      if (!res.ok) throw await saveFailure(res);
      const rows = await res.json();
      if (!rows.length) throw new AppError('denied', 'You are not allowed to make that change.');
      return rows[0];
    }

    // Changes every row that matches a filter, e.g. updateWhere('notifications', 'read_at=is.null', {...}).
    async function updateWhere(table, filter, changes) {
      const res = await rest(table + '?' + filter, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(changes),
      });
      if (!res.ok) throw await saveFailure(res);
    }

    // Saves a row, adding it or replacing the one with the same conflict column.
    // Used for job sheets, whose id is made on the phone so they can be saved without signal.
    async function upsert(table, row, conflict) {
      const res = await rest(table + '?on_conflict=' + encodeURIComponent(conflict || 'id'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(row),
      });
      if (!res.ok) throw await saveFailure(res);
    }

    // Deletes one row by id. Nothing deleted means not allowed.
    async function remove(table, id) {
      const res = await rest(table + '?id=eq.' + encodeURIComponent(id), {
        method: 'DELETE',
        headers: { Prefer: 'return=representation' },
      });
      if (!res.ok) throw await saveFailure(res);
      const rows = await res.json();
      if (!rows.length) throw new AppError('denied', 'You are not allowed to make that change.');
    }

    // Runs a database function (used to save a job and its trucks in one step).
    async function rpc(name, args) {
      const res = await rest('rpc/' + name, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      });
      if (!res.ok) throw await saveFailure(res);
      return res.json();
    }

    async function insert(table, row) {
      const res = await rest(table, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(row),
      });
      if (!res.ok) throw await saveFailure(res);
      const rows = await res.json();
      return rows[0];
    }

    // ----- photo files (private storage bucket) -----

    async function storageCall(path, init) {
      const go = async () => {
        const t = await token();
        return send('/storage/v1/' + path, {
          ...init,
          headers: { apikey: key, Authorization: 'Bearer ' + t, ...((init && init.headers) || {}) },
        });
      };
      let res = await go();
      if (res.status === 401) {
        await refresh();
        res = await go();
      }
      return res;
    }

    // Saves a file. A file that is already there (an earlier try got through) counts as saved.
    async function uploadFile(bucket, path, blob) {
      const res = await storageCall('object/' + bucket + '/' + path, {
        method: 'POST',
        headers: { 'Content-Type': blob.type || 'image/jpeg', 'Cache-Control': 'max-age=3600' },
        body: blob,
      });
      if (res.ok) return;
      const body = await res.json().catch(() => ({}));
      if (res.status === 409 || String(body.statusCode) === '409') return;
      if (res.status === 413 || String(body.statusCode) === '413') throw new AppError('denied', 'That photo is too big to upload.');
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new AppError('denied', 'This photo could not be added to the job sheet.');
      }
      throw failure(res);
    }

    async function downloadFile(bucket, path) {
      const res = await storageCall('object/authenticated/' + bucket + '/' + path, { method: 'GET' });
      if (!res.ok) throw failure(res);
      return res.blob();
    }

    async function removeFile(bucket, path) {
      const res = await storageCall('object/' + bucket + '/' + path, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw failure(res);
    }

    async function signOut() {
      const t = session && session.access_token;
      write(null);
      if (!t) return;
      try {
        await fetchFn(url + '/auth/v1/logout', {
          method: 'POST',
          headers: { apikey: key, Authorization: 'Bearer ' + t },
        });
      } catch (e) {
        // Signed out on this phone either way.
      }
    }

    return {
      signIn,
      signOut,
      getProfile,
      count,
      list,
      update,
      insert,
      upsert,
      updateWhere,
      uploadFile,
      downloadFile,
      removeFile,
      rpc,
      remove,
      hasSession: () => !!session,
      email: () => (session && session.user && session.user.email) || '',
    };
  }

  const api = { createApi, AppError };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HydrexApi = api;
})(typeof window !== 'undefined' ? window : globalThis);
