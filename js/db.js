// Local storage on the user's own device (IndexedDB). Nothing is sent anywhere.
const DB_NAME = 'series-studio', DB_VER = 1;
let dbp;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('media')) d.createObjectStore('media');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
export const kvGet = k => tx('kv', 'readonly', s => s.get(k));
export const kvSet = (k, v) => tx('kv', 'readwrite', s => s.put(v, k));
export const mediaGet = k => tx('media', 'readonly', s => s.get(k));
export const mediaSet = (k, blob) => tx('media', 'readwrite', s => s.put(blob, k));
export const mediaDel = k => tx('media', 'readwrite', s => s.delete(k));
export const mediaKeys = () => tx('media', 'readonly', s => s.getAllKeys());

const urlCache = new Map();
export async function mediaURL(k) {
  if (!k) return '';
  if (urlCache.has(k)) return urlCache.get(k);
  const b = await mediaGet(k);
  if (!b) return '';
  const u = URL.createObjectURL(b);
  urlCache.set(k, u);
  return u;
}
export function forgetURL(k) {
  const u = urlCache.get(k);
  if (u) { URL.revokeObjectURL(u); urlCache.delete(k); }
}
export async function persist() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (e) {}
  return false;
}
export async function usage() {
  try { if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate(); } catch (e) {}
  return null;
}
