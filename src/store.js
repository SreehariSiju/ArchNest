// Small IndexedDB wrapper: build tabs and model geometry survive a page reload.
// 'builds': { id, name, printer, w, d, resX, resY, resinName, models: [{ uid, name, x, y, angle }] }
// 'geom':   { uid, name, pos: Float32Array }  (written once per model, not on every move)
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((resolve, reject) => {
    const r = indexedDB.open('teeth-arranger', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('builds', { keyPath: 'id' });
      r.result.createObjectStore('geom', { keyPath: 'uid' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}
async function tx(storeName, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(storeName, mode);
    const req = fn(t.objectStore(storeName));
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const quiet = (p) => p.catch((e) => console.warn('storage:', e));

export const putBuild = (rec) => tx('builds', 'readwrite', (s) => s.put(rec));
export const delBuild = (id) => quiet(tx('builds', 'readwrite', (s) => s.delete(id)));
export const getBuilds = () => tx('builds', 'readonly', (s) => s.getAll());
export const putGeom = (uid, name, pos) => quiet(tx('geom', 'readwrite', (s) => s.put({ uid, name, pos })));
export const delGeom = (uid) => quiet(tx('geom', 'readwrite', (s) => s.delete(uid)));
export const getGeom = (uid) => tx('geom', 'readonly', (s) => s.get(uid));
export const clearAll = () => quiet(Promise.all([tx('builds', 'readwrite', (s) => s.clear()), tx('geom', 'readwrite', (s) => s.clear())]));
