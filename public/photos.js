'use strict';
// Photos for job sheets. Each photo is shrunk on the phone, kept on the phone (in IndexedDB)
// and uploaded when there is signal and the job sheet it belongs to has reached the server.
(function (root) {
  const BUCKET = 'job-photos';

  function createPhotoStore(opts) {
    const { db, api, sheets, newId } = opts;
    const items = new Map(); // photos still on this phone, waiting to upload
    let running = null;

    const ready = (async () => {
      try {
        (await db.getAll()).forEach((r) => items.set(r.id, r));
      } catch (e) {
        // No saved photos could be read; carry on with an empty queue.
      }
    })();

    async function keep(rec) {
      try { await db.put(rec); } catch (e) { /* kept in memory until the page closes */ }
    }

    async function drop(id) {
      items.delete(id);
      try { await db.delete(id); } catch (e) { /* nothing to do */ }
    }

    async function add(sheetId, blob) {
      await ready;
      const rec = { id: newId(), sheet_id: sheetId, blob, size: blob.size, error: '' };
      items.set(rec.id, rec);
      await keep(rec);
      return rec;
    }

    const queuedFor = (sheetId) => [...items.values()].filter((r) => r.sheet_id === sheetId);
    const pending = () => [...items.values()].filter((r) => !r.error).length;
    const removeQueued = (id) => drop(id);

    // Photos already on the server for a sheet.
    function sentFor(sheetId) {
      return api.list('job_sheet_photos?select=id,storage_path,file_size&order=created_at&sheet_id=eq.' + encodeURIComponent(sheetId));
    }

    // Takes a sent photo off (only allowed while the sheet is a draft; the database enforces it).
    // Removes the stored file first, then its record, so a photo is never left behind half removed.
    // If the file cannot be removed the record stays and the error is shown; trying again is safe.
    async function removeSent(photo) {
      await api.removeFile(BUCKET, photo.storage_path);
      await api.remove('job_sheet_photos', photo.id);
    }

    function sync() {
      if (running) return running;
      running = (async () => {
        await ready;
        let offline = false;
        let changed = false;
        for (const rec of [...items.values()]) {
          if (rec.error || !sheets.onServerById(rec.sheet_id)) continue;
          const path = rec.sheet_id + '/' + rec.id + '.jpg';
          try {
            await api.uploadFile(BUCKET, path, rec.blob);
            try {
              await api.insert('job_sheet_photos', { id: rec.id, sheet_id: rec.sheet_id, storage_path: path, file_size: rec.size });
            } catch (e) {
              if (e.code !== 'duplicate') throw e; // an earlier try already recorded it
            }
            await drop(rec.id);
            changed = true;
          } catch (e) {
            if (e.code === 'offline' || e.code === 'server') { offline = true; break; }
            if (e.code === 'signed_out') throw e;
            rec.error = e.message || 'Could not upload this photo.';
            await keep(rec);
            changed = true;
          }
        }
        return { offline, changed, pending: pending() };
      })().finally(() => { running = null; });
      return running;
    }

    return { add, queuedFor, pending, removeQueued, sentFor, removeSent, sync, ready };
  }

  // ----- browser only -----

  // Shrinks a picture to a JPEG that is long edge 1600 pixels at most (a few hundred KB).
  async function compressImage(file, maxSide, quality) {
    const limit = maxSide || 1600;
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) {
      bitmap = await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a picture this phone can read.')); };
        img.src = url;
      });
    }
    const w0 = bitmap.width || bitmap.naturalWidth;
    const h0 = bitmap.height || bitmap.naturalHeight;
    const scale = Math.min(1, limit / Math.max(w0, h0));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w0 * scale));
    canvas.height = Math.max(1, Math.round(h0 * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality || 0.75));
    if (!blob) throw new Error('The photo could not be prepared.');
    return blob;
  }

  // Keeps queued photos in IndexedDB so they survive closing the app.
  function indexedDbQueue() {
    let opened = null;
    const open = () => opened || (opened = new Promise((resolve, reject) => {
      const req = indexedDB.open('hydrex', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('photos', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
    const run = async (mode, fn) => {
      const database = await open();
      return new Promise((resolve, reject) => {
        const tx = database.transaction('photos', mode);
        const request = fn(tx.objectStore('photos'));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    };
    return {
      put: (rec) => run('readwrite', (s) => s.put(rec)),
      delete: (id) => run('readwrite', (s) => s.delete(id)),
      getAll: () => run('readonly', (s) => s.getAll()),
    };
  }

  const out = { createPhotoStore, compressImage, indexedDbQueue };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  else root.HydrexPhotos = out;
})(typeof window !== 'undefined' ? window : globalThis);
