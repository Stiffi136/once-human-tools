/**
 * IndexedDB cache: the extracted bindict blobs, their meta data and the folder handle (Chrome).
 * Works in the page and in workers.
 */
import type { ExtractMeta } from "./extract";

const DB = "once-human-data";
const VERSION = 1;

export interface StoredMeta extends ExtractMeta {
  keys: string[];
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("blobs");
      r.result.createObjectStore("kv");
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

/** Replace all blobs and the meta data in one transaction. */
export function saveExtract(meta: ExtractMeta, items: [string, Uint8Array][]): Promise<void> {
  return withDb(async (db) => {
    const tx = db.transaction(["blobs", "kv"], "readwrite");
    const bs = tx.objectStore("blobs");
    bs.clear();
    for (const [k, v] of items) bs.put(v, k);
    const stored: StoredMeta = { ...meta, keys: items.map(([k]) => k) };
    tx.objectStore("kv").put(stored, "meta");
    await done(tx);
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
    const tx = db.transaction(["blobs", "kv"], "readwrite");
    tx.objectStore("blobs").clear();
    tx.objectStore("kv").clear();
    await done(tx);
  });
}
