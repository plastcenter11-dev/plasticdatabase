// Remembers which version (updated_at) of every record the screens have received, and which version an edit form was
// opened on, so a save can say "this is the record as I saw it" (X-Record-Version, checked by the server's
// middleware/staleGuard.js). If somebody else changed the record meanwhile, the server refuses the save.
//
//   - every GET of a list (/customers) or of one record (/customers/5) that carries updatedAt is remembered;
//   - when an entry window opens, the versions known at that moment are frozen for it (a refresh or a dropdown that loads
//     the list while the window is open must not make an old form look current);
//   - a GET of ONE record while the window is open refreshes that record for it (the form loads its details after opening);
//   - a successful save of a record refreshes it for the open windows, so a window that stays open can save again;
//   - the version sent is the one frozen by the FIRST window still open (the form being edited; a quick-add window opened
//     over it does not change that). No window open, or no known version: nothing is sent and nothing is checked.

export const VERSION_HEADER = 'X-Record-Version';

// '/customers/5?x=1' -> 'customers/5'
export function keyOfUrl(url) {
  const path = String(url || '').split('?')[0].replace(/^https?:\/\/[^/]+/, '').replace(/^\/?api\//, '/');
  return path.replace(/^\/+|\/+$/g, '');
}
const isRecordKey = (key) => /^[a-z][a-z-]*(\/[a-z][a-z-]*)*\/\d+$/.test(key);
const isListKey = (key) => /^[a-z][a-z-]*(\/[a-z][a-z-]*)*$/.test(key);
const rowsOf = (data) => (Array.isArray(data) ? data : (Array.isArray(data?.rows) ? data.rows : (Array.isArray(data?.items) ? data.items : null)));
// the API names it updatedAt (Sequelize); updated_at is accepted too
const versionOf = (rec) => {
  if (!rec || typeof rec !== 'object' || rec.id == null) return null;
  if (typeof rec.updatedAt === 'string') return rec.updatedAt;
  return typeof rec.updated_at === 'string' ? rec.updated_at : null;
};

export function createVersionStore() {
  const known = new Map();            // 'customers/5' -> updated_at
  const windows = [];                 // one per open entry window: { id, frozen: Map }
  let nextId = 1;

  const setEverywhere = (key, version) => {
    if (version) known.set(key, version); else known.delete(key);
    for (const w of windows) { if (version) w.frozen.set(key, version); else w.frozen.delete(key); }
  };

  return {
    // an answer came back from the server
    noteResponse(method, url, data) {
      const m = String(method || 'get').toLowerCase();
      const key = keyOfUrl(url);
      if (m === 'get') {
        if (isRecordKey(key)) {
          const v = versionOf(data);
          if (v) setEverywhere(key, v);
        } else if (isListKey(key)) {
          const rows = rowsOf(data);
          if (rows) for (const rec of rows) { const v = versionOf(rec); if (v) known.set(`${key}/${rec.id}`, v); }
        }
      } else if ((m === 'put' || m === 'patch') && isRecordKey(key)) {
        setEverywhere(key, versionOf(data));   // no version in the answer: forget it, nothing is checked until it is read again
      } else if (m === 'delete' && isRecordKey(key)) {
        setEverywhere(key, null);
      }
    },
    // an entry window opened / closed
    openWindow() { const w = { id: nextId++, frozen: new Map(known) }; windows.push(w); return w.id; },
    closeWindow(id) { const i = windows.findIndex(w => w.id === id); if (i >= 0) windows.splice(i, 1); },
    // the version to send with a save, or null
    versionFor(method, url) {
      if (String(method || '').toLowerCase() !== 'put' || !windows.length) return null;
      return windows[0].frozen.get(keyOfUrl(url)) || null;
    },
    _size: () => ({ known: known.size, windows: windows.length }),
  };
}

export const recordVersions = createVersionStore();
