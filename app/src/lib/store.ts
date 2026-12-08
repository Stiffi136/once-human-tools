/**
 * IndexedDB cache: the extracted bindict blobs, their meta data and the folder handle (Chrome).
 * Works in the page and in workers.
 */
import type { ExtractMeta } from "./extract";

const DB = "once-human-data";
const VERSION = 2;

export interface StoredMeta extends ExtractMeta {
  keys: string[];
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      // version 1: blobs, kv; version 2: icons (PNG bytes, key "icon/<name>")
      for (const name of ["blobs", "kv", "icons"]) {
        if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name);
      }
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function withDb<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await open();
  try {
    return await fn(db);
  } finally {
    db.close();
  }
}

export function getKV<T>(key: string): Promise<T | undefined> {
  return withDb((db) => req(db.transaction("kv").objectStore("kv").get(key)));
}

export function setKV(key: string, value: unknown): Promise<void> {
  return withDb(async (db) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(value, key);
    await done(tx);
  });
}

export function loadMeta(): Promise<StoredMeta | undefined> {
  return getKV<StoredMeta>("meta");
}

/**
 * Replace all blobs and the meta data in one transaction. `icons` (PNG bytes by key
 * "icon/<name>") replaces all stored icons; with null (no resource archives found) the
 * stored icons stay.
 */
export function saveExtract(
  meta: ExtractMeta,
  items: [string, Uint8Array][],
  icons: [string, Uint8Array][] | null = null,
): Promise<void> {
  return withDb(async (db) => {
    const kept = icons ? 0 : await req(db.transaction("icons").objectStore("icons").count());
    const tx = db.transaction(["blobs", "kv", "icons"], "readwrite");
    const bs = tx.objectStore("blobs");
    bs.clear();
    for (const [k, v] of items) bs.put(v, k);
    if (icons) {
      const is = tx.objectStore("icons");
      is.clear();
      for (const [k, v] of icons) is.put(v, k);
    }
    const stored: StoredMeta = { ...meta, icons: icons ? icons.length : kept, keys: items.map(([k]) => k) };
    tx.objectStore("kv").put(stored, "meta");
    await done(tx);
  });
}

/** PNG bytes of icons by key ("icon/<name>"); undefined for icons that are not stored. */
export function getIcons(keys: string[]): Promise<(Uint8Array | undefined)[]> {
  return withDb((db) => {
    const st = db.transaction("icons").objectStore("icons");
    return Promise.all(keys.map((k) => req<Uint8Array | undefined>(st.get(k))));
  });
}

export function getBlob(key: string): Promise<Uint8Array | undefined> {
  return withDb((db) => req(db.transaction("blobs").objectStore("blobs").get(key)));
}

export function getBlobs(keys: string[]): Promise<(Uint8Array | undefined)[]> {
  return withDb((db) => {
    const st = db.transaction("blobs").objectStore("blobs");
    return Promise.all(keys.map((k) => req<Uint8Array | undefined>(st.get(k))));
  });
}

export function clearAll(): Promise<void> {
  return withDb(async (db) => {
    const tx = db.transaction(["blobs", "kv", "icons"], "readwrite");
    tx.objectStore("blobs").clear();
    tx.objectStore("kv").clear();
    tx.objectStore("icons").clear();
    await done(tx);
  });
}
