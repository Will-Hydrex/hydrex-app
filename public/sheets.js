'use strict';
// Job sheets are saved on the phone first and sent to the server when there is signal.
// A sheet is one truck on one job for one day. Its id is made on the phone, so a sheet
// (and later its photos) can be started and finished with no signal at all.
(function (root) {
  const KEY = 'hydrex.sheets';

  function createSheetStore(opts) {
    const storage = opts.storage;
    const api = opts.api;
    const newId = opts.newId;
    let data = load();
    let running = null;

    function load() {
      try {
        return JSON.parse(storage.getItem(KEY) || '{}') || {};
      } catch (e) {
        return {};
      }
    }

    function save() {
      try {
        storage.setItem(KEY, JSON.stringify(data));
      } catch (e) {
        // If the phone cannot store it, the sheet still works until the page is closed.
      }
    }

    const keyOf = (booking, date) => booking + '|' + date;

    function ensure(booking, date) {
      const k = keyOf(booking, date);
      if (!data[k]) {
        data[k] = {
          id: newId(), booking_id: booking, sheet_date: date, scope: '', arrived: '', left: '', delays: '',
          submitted: false, dirty: false, onServer: false, rev: 0, error: '',
        };
      }
      return data[k];
    }

    const get = (booking, date) => data[keyOf(booking, date)] || null;

    // Changes the fields of a sheet that has not been submitted.
    function put(booking, date, patch) {
      const rec = ensure(booking, date);
      if (rec.submitted) return rec;
      Object.assign(rec, patch);
      rec.dirty = true;
      rec.rev += 1;
      rec.error = '';
      save();
      return rec;
    }

    // Returns the reason it cannot be submitted, or '' once it has been marked for sending.
    function submit(booking, date) {
      const rec = ensure(booking, date);
      if (rec.submitted) return '';
      if (!rec.arrived || !rec.left || !rec.scope.trim()) return 'Add arrived time, left time and work completed.';
      if (rec.left <= rec.arrived) return 'Left time must be after arrived time.';
      rec.submitted = true;
      rec.dirty = true;
      rec.rev += 1;
      rec.error = '';
      save();
      return '';
    }

    // Takes the server's copy unless this phone has changes still waiting to be sent.
    function adopt(booking, date, server) {
      if (!server) return;
      const rec = get(booking, date);
      const fields = {
        id: server.id, booking_id: booking, sheet_date: date,
        scope: server.scope_completed || '', delays: server.delays_issues || '', arrived: (server.time_arrived || '').slice(0, 5), left: (server.time_left || '').slice(0, 5),
        submitted: server.status === 'submitted', dirty: false, onServer: true, rev: 0, error: '',
      };
      if (!rec || !rec.dirty) {
        data[keyOf(booking, date)] = fields;
      } else if (!rec.onServer) {
        rec.id = server.id; // started on another phone: keep what was typed here, on the server's sheet
        rec.onServer = true;
      }
      save();
    }

    function stateOf(booking, date) {
      const rec = get(booking, date);
      if (!rec) return 'fill';
      if (rec.submitted) return rec.dirty ? 'queued' : 'submitted';
      return rec.arrived || rec.left || rec.scope ? 'draft' : 'fill';
    }

    // True once the sheet with this id exists on the server, so photos can be attached to it.
    const onServerById = (id) => Object.values(data).some((r) => r.id === id && r.onServer);

    const pending = () => Object.values(data).filter((r) => r.dirty && !r.error).length;

    function row(rec) {
      return {
        id: rec.id, booking_id: rec.booking_id, sheet_date: rec.sheet_date,
        status: rec.submitted ? 'submitted' : 'draft',
        scope_completed: rec.scope || null, time_arrived: rec.arrived || null, time_left: rec.left || null,
        delays_issues: (rec.delays || '').trim() || null,
      };
    }

    // Sends everything waiting. Stops quietly when there is no signal and tries again later.
    function sync() {
      if (running) return running;
      running = (async () => {
        let offline = false;
        for (const rec of Object.values(data)) {
          if (!rec.dirty || rec.error) continue;
          const sent = rec.rev;
          try {
            await api.upsert('job_sheets', row(rec), 'id');
            if (rec.rev === sent) rec.dirty = false;
            rec.onServer = true;
            save();
          } catch (e) {
            if (e.code === 'offline' || e.code === 'server') { offline = true; break; }
            if (e.code === 'signed_out') throw e;
            rec.error = e.message || 'Could not send this job sheet.';
            save();
          }
        }
        return { offline, pending: pending() };
      })().finally(() => { running = null; });
      return running;
    }

    return { get, put, submit, adopt, stateOf, pending, onServerById, sync };
  }

  const out = { createSheetStore };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  else root.HydrexSheets = out;
})(typeof window !== 'undefined' ? window : globalThis);
