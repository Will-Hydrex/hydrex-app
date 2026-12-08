'use strict';
// Office screens for job sheets: the Job sheets list, one sheet (view, change, photos),
// and the Job sheets and photos section on a job.
(function (root) {
  function create(deps) {
    const { api, el, S, officePage, statusLine, personName } = deps;

    let back = null; // where the Back button on a sheet goes, set when a sheet is opened from the list
    const fullDate = (d) => S.dayName(d) + ' ' + S.showDate(d);
    const hhmm = (t) => (t || '').slice(0, 5);
    const SELECT = 'id,booking_id,sheet_date,status,scope_completed,time_arrived,time_left,delays_issues,' +
      'bookings(id,job_id,trucks(name),driver:profiles!bookings_driver_id_fkey(full_name,email),jobs(client_name))';

    function who(sheet) {
      const b = sheet.bookings || {};
      return {
        client: (b.jobs && b.jobs.client_name) || 'Job',
        truck: (b.trucks && b.trucks.name) || 'Truck',
        driver: personName(b.driver) || 'No driver',
        jobId: b.job_id,
      };
    }

    // ----- photos -----

    function closeView() {
      const open = document.getElementById('photo-view');
      if (open) { open.querySelectorAll('img').forEach((i) => URL.revokeObjectURL(i.src)); open.remove(); }
    }

    // Shows one photo large, with Download and (when allowed) Remove photo.
    async function openPhoto(photo, label, onRemoved) {
      closeView();
      const note = el('p', { class: 'status', role: 'status' }, 'Loading photo…');
      const close = el('button', { type: 'button', class: 'secondary', onclick: closeView }, 'Close');
      const box = el('div', { class: 'photo-box' }, note);
      const overlay = el('div', { id: 'photo-view', class: 'photo-view', role: 'dialog', 'aria-label': 'Photo' }, box);
      document.body.append(overlay);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) closeView(); });
      try {
        const blob = await api.downloadFile('job-photos', photo.storage_path);
        const url = URL.createObjectURL(blob);
        const remove = el('button', { type: 'button', class: 'danger', onclick: async () => {
          if (!window.confirm('Remove this photo from the job sheet? This cannot be undone.')) return;
          try {
            // File first, then its record, so a photo is never left half removed. Trying again is safe.
            await api.removeFile('job-photos', photo.storage_path);
            await api.remove('job_sheet_photos', photo.id);
            closeView();
            onRemoved();
          } catch (e) { note.className = 'status error'; note.textContent = e.message; }
        } }, 'Remove photo');
        box.replaceChildren(
          el('img', { src: url, alt: label }),
          el('div', { class: 'photo-actions' },
            el('a', { class: 'button primary', href: url, download: label.replace(/[^A-Za-z0-9]+/g, '-') + '.jpg' }, 'Download'),
            remove, close),
          note);
        note.textContent = '';
      } catch (e) {
        note.className = 'status error';
        note.textContent = e.message || 'The photo could not be loaded.';
        box.append(close);
      }
    }

    // A row of photo tiles for one sheet. Tap a tile to see it large.
    function photoGrid(sheetId, label, photos) {
      const grid = el('div', { class: 'photo-grid' });
      let urls = [];
      async function paint() {
        let list;
        try {
          list = await api.list('job_sheet_photos?select=id,storage_path&order=created_at&sheet_id=eq.' + encodeURIComponent(sheetId));
        } catch (e) {
          grid.replaceChildren(el('p', { class: 'error' }, e.message || 'The photos could not be loaded.'));
          return;
        }
        urls.forEach((u) => URL.revokeObjectURL(u));
        urls = [];
        if (!list.length) { grid.replaceChildren(el('p', { class: 'muted' }, 'No photos.')); return; }
        grid.replaceChildren(...list.map((p, i) => {
          const tile = el('button', { type: 'button', class: 'thumb', 'aria-label': 'Photo ' + (i + 1) + ', tap to enlarge',
            onclick: () => openPhoto(p, label + '-' + (i + 1), paint) }, el('span', { class: 'thumb-wait' }, 'Loading'));
          api.downloadFile('job-photos', p.storage_path).then((blob) => {
            const url = URL.createObjectURL(blob); urls.push(url);
            tile.replaceChildren(el('img', { src: url, alt: 'Job photo ' + (i + 1) }));
          }).catch(() => tile.replaceChildren(el('span', { class: 'thumb-wait' }, 'Photo')));
          return tile;
        }));
      }
      paint();
      return grid;
    }

    // ----- Job sheets list -----

    async function showList(profile) {
      const LIMIT = 100;
      const sheets = await api.list('job_sheets?select=' + SELECT + ',job_sheet_photos(count)&status=eq.submitted&order=sheet_date.desc,submitted_at.desc&limit=' + LIMIT);
      officePage(profile, '#/sheets',
        el('h1', { class: 'page-title' }, 'Submitted job sheets'),
        sheets.length ? null : el('p', { class: 'card' }, 'No job sheets have been submitted yet.'),
        el('div', { class: 'stack' }, sheets.map((s) => {
          const w = who(s);
          const photos = (s.job_sheet_photos && s.job_sheet_photos[0] && s.job_sheet_photos[0].count) || 0;
          return el('a', { class: 'job-card', href: '#/sheet/' + s.id, onclick: () => { back = { href: '#/sheets', label: 'Back to job sheets' }; } },
            el('span', { class: 'job-client' }, w.client),
            el('span', null, fullDate(s.sheet_date) + ', ' + w.truck + ' (' + w.driver + ')'),
            el('span', { class: 'muted' }, 'On site ' + hhmm(s.time_arrived) + ' to ' + hhmm(s.time_left) + ' · Photos: ' + photos));
        })),
        sheets.length >= LIMIT ? el('p', { class: 'muted' }, 'Showing the newest ' + LIMIT + ' job sheets. Open a job to see all of its sheets.') : null);
    }

    // ----- one sheet -----

    async function showSheet(profile, id) {
      const rows = await api.list('job_sheets?select=' + SELECT + '&id=eq.' + encodeURIComponent(id));
      const sheet = rows[0];
      if (!sheet) {
        officePage(profile, '#/sheets', el('section', { class: 'card' }, el('h1', null, 'Job sheet not found'),
          el('a', { class: 'button secondary', href: '#/sheets' }, 'Back to job sheets')));
        return;
      }
      const w = who(sheet);
      const goBack = back || { href: '#/job/' + w.jobId, label: 'Back to job' };
      const label = (w.client + '-' + w.truck + '-' + sheet.sheet_date).replace(/[^A-Za-z0-9-]+/g, '-');
      const status = statusLine();
      const arrived = el('input', { type: 'time', 'aria-label': 'Arrived on site' });
      const left = el('input', { type: 'time', 'aria-label': 'Left site' });
      const work = el('textarea', { rows: '4', 'aria-label': 'Work completed' });
      const delays = el('textarea', { rows: '3', 'aria-label': 'Delays or issues' });
      arrived.value = hhmm(sheet.time_arrived); left.value = hhmm(sheet.time_left);
      work.value = sheet.scope_completed || ''; delays.value = sheet.delays_issues || '';
      const error = el('p', { class: 'error', role: 'alert' });
      const draft = sheet.status !== 'submitted';

      const save = el('button', { type: 'button', class: 'primary' }, 'Save office changes');
      save.addEventListener('click', async () => {
        error.textContent = '';
        if (!arrived.value || !left.value || !work.value.trim()) { error.textContent = 'Add arrived time, left time and work completed.'; return; }
        if (left.value <= arrived.value) { error.textContent = 'Left time must be after arrived time.'; return; }
        save.disabled = true;
        status.saving();
        try {
          await api.update('job_sheets', sheet.id, {
            time_arrived: arrived.value, time_left: left.value,
            scope_completed: work.value.trim(), delays_issues: delays.value.trim() || null,
          });
          status.saved();
        } catch (e) { status.failed(e); }
        save.disabled = false;
      });

      officePage(profile, '#/sheets',
        el('a', { class: 'button secondary', href: goBack.href }, goBack.label),
        el('section', { class: 'card' },
          el('h1', null, w.client),
          el('p', null, el('strong', null, 'Truck: '), w.truck + ' (' + w.driver + ')'),
          el('p', null, el('strong', null, 'Day: '), fullDate(sheet.sheet_date)),
          el('p', { class: 'muted' }, draft ? 'This job sheet is still a draft on the driver\'s phone.' : 'Submitted. You can change it here.'),
          el('label', null, 'Arrived on site'), arrived,
          el('label', null, 'Left site'), left,
          el('label', null, 'Work completed'), work,
          el('label', null, 'Delays or issues'), delays,
          error, save, status.line),
        el('h2', { class: 'list-title' }, 'Photos'),
        photoGrid(sheet.id, label));
    }

    // ----- section on the job screen -----

    // bookings is the job's list of bookings (with trucks and drivers), so days still waiting can be listed.
    async function jobSection(jobId, bookings, cancelled) {
      const ids = bookings.map((b) => b.id);
      const box = el('div', { class: 'stack' });
      if (!ids.length) return box;
      let sheets;
      try {
        sheets = await api.list('job_sheets?select=' + SELECT + ',job_sheet_photos(count)&booking_id=in.(' + ids.join(',') + ')&order=sheet_date,created_at');
      } catch (e) {
        return el('p', { class: 'error' }, e.message || 'Job sheets could not be loaded.');
      }
      const submitted = sheets.filter((s) => s.status === 'submitted');
      if (!submitted.length) box.append(el('p', { class: 'card' }, 'No job sheets submitted yet.'));
      submitted.forEach((s) => {
        const w = who(s);
        const photos = (s.job_sheet_photos && s.job_sheet_photos[0] && s.job_sheet_photos[0].count) || 0;
        const shown = el('div');
        const showButton = photos
          ? el('button', { type: 'button', class: 'secondary', onclick: () => {
            showButton.hidden = true;
            shown.append(photoGrid(s.id, (w.client + '-' + w.truck + '-' + s.sheet_date).replace(/[^A-Za-z0-9-]+/g, '-')));
          } }, 'Show ' + photos + (photos === 1 ? ' photo' : ' photos'))
          : null;
        box.append(el('section', { class: 'card tight' },
          el('strong', null, fullDate(s.sheet_date)),
          el('p', null, w.truck + ' (' + w.driver + '), on site ' + hhmm(s.time_arrived) + ' to ' + hhmm(s.time_left)),
          el('p', null, s.scope_completed || ''),
          s.delays_issues ? el('p', null, el('strong', null, 'Delays or issues: '), s.delays_issues) : null,
          photos ? null : el('p', { class: 'muted' }, 'No photos.'),
          shown, showButton,
          el('a', { class: 'button secondary', href: '#/sheet/' + s.id, onclick: () => { back = null; } }, 'Open job sheet')));
      });
      if (!cancelled) {
        const done = new Set(submitted.map((s) => s.booking_id + '|' + s.sheet_date));
        const waiting = [];
        bookings.forEach((b) => {
          const r = S.fromRow(b);
          for (let d = r.firstDay; d <= r.lastDay; d = S.addDays(d, 1)) {
            if (!done.has(b.id + '|' + d)) waiting.push(((b.trucks && b.trucks.name) || 'Truck') + ' ' + S.dayName(d) + ' ' + S.showDate(d).slice(0, 5));
          }
        });
        if (waiting.length && submitted.length) box.append(el('p', { class: 'muted' }, 'Not yet submitted: ' + waiting.join(', ') + '.'));
      }
      return box;
    }

    return { showList, showSheet, jobSection };
  }

  root.HydrexOfficeSheets = { create };
})(typeof window !== 'undefined' ? window : globalThis);
