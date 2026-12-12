/**
 * IndexedDB cache: the extracted bindict blobs, their meta data and the folder handle (Chrome).
 * Works in the page and in workers.
 *
 * Two versions of the game data are kept (see versions.ts for the rules). Each lives in a slot:
 *
 *   slot "a": stores "blobs" and "icons", meta in kv "meta"      (the layout of database version 2)
 *   slot "b": stores "blobs_b" and "icons_b", meta in kv "meta_b"
 *   kv "slots": which slot is active and which is the previous one (VersionState)
 *
 * The icons store of a slot also holds the record "sources" (StoredIconSources): the NPK entries the
 * icons were made from (the icon pack and the reuse of unchanged icons need them).
 *
 * Reading (getBlob, getBlobs, getIcons, loadMeta) always uses the active slot. The upgrade from
 * database version 2 only adds the stores of slot "b" and the pointer: the data of version 2 stays
 * where it is and becomes the active version.
 */
import type { ExtractMeta, ItemSource } from "./extract";
import {
  afterActivate,
  afterDropPrevious,
  afterReject,
  afterSwitch,
  beforeWrite,
  decideUpdate,
  EMPTY_STATE,
  migrateState,
  targetSlot,
  type FailedUpdate,
  type SlotId,
  type UpdateDecision,
  type ValidationReport,
  type VersionState,
} from "./versions";

const DB = "once-human-data";
const VERSION = 3;

export interface StoredMeta extends ExtractMeta {
  keys: string[];
  /** Slot of this version. */
  slot?: SlotId;
  /** Result of the validation before this version was stored (absent in versions of older apps). */
  validation?: ValidationReport;
}

const SLOT_STORES: Record<SlotId, { blobs: string; icons: string; meta: string }> = {
  a: { blobs: "blobs", icons: "icons", meta: "meta" },
  b: { blobs: "blobs_b", icons: "icons_b", meta: "meta_b" },
};
const STATE_KEY = "slots";
/** Key of the icon sources in the icons store of a slot (no "icon/" prefix: not an icon). */
const ICON_SOURCES = "sources";

/** The entries of the resource archives that the stored icons were made from. */
export interface StoredIconSources {
  /** EXTRACT_SCHEMA of the app that made the icons: another one does not reuse them. */
  extractSchema: number;
  sources: ItemSource[];
}

const isIconKey = (k: IDBValidKey) => String(k).startsWith("icon/");
const ALL_STORES = ["blobs", "kv", "icons", "blobs_b", "icons_b"];

function openOnce(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      // version 1: blobs, kv; version 2: icons (PNG bytes, key "icon/<name>");
      // version 3: the stores of slot "b" and the pointer to the active version
      for (const name of ALL_STORES) {
        if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name);
      }
      const kv = r.transaction!.objectStore("kv");
      const hasData = kv.get(SLOT_STORES.a.meta);
      hasData.onsuccess = () => {
        // a database of an older app: its version is the active one; a new one has no data
        const old = kv.get(STATE_KEY);
        old.onsuccess = () => {
          if (old.result === undefined) kv.put(migrateState(hasData.result !== undefined), STATE_KEY);
        };
      };
    };
    r.onsuccess = () => {
      // a newer app in another tab upgrades the database: let it
      r.result.onversionchange = () => r.result.close();
      resolve(r.result);
    };
    r.onerror = () => reject(r.error);
    // blocked is only a notice: the request goes on when the other tab lets go; wait a while for it
    r.onblocked = () =>
      setTimeout(() => reject(new Error("the data store is in use by another tab; close it and reload")), BLOCKED_WAIT_MS);
  });
}

const BLOCKED_WAIT_MS = 3000;
const OPEN_TRIES = 3;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Open the database; a failure (e.g. while another connection upgrades it) is tried again. */
async function open(): Promise<IDBDatabase> {
  for (let i = 1; ; i++) {
    try {
      return await openOnce();
    } catch (e) {
      if (i >= OPEN_TRIES) throw e;
      await wait(50 * i);
    }
  }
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
  for (let i = 1; ; i++) {
    const db = await open();
    try {
      return await fn(db);
    } catch (e) {
      // the connection was closed under us (another tab or an upgrade): open it again
      if (i >= OPEN_TRIES || (e as Error)?.name !== "InvalidStateError") throw e;
    } finally {
      db.close();
    }
    await wait(50 * i);
  }
}

/** The version state; a database without the pointer (made by hand or damaged) is inferred. */
async function readState(db: IDBDatabase): Promise<VersionState> {
  const kv = db.transaction("kv").objectStore("kv");
  const state = await req<VersionState | undefined>(kv.get(STATE_KEY));
  if (state) return state;
  return migrateState((await req(kv.get(SLOT_STORES.a.meta))) !== undefined);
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

export function loadState(): Promise<VersionState> {
  return withDb(readState);
}

/** Meta data of the active version. */
export function loadMeta(): Promise<StoredMeta | undefined> {
  return withDb(async (db) => {
    const { active } = await readState(db);
    if (!active) return undefined;
    const m = await req<StoredMeta | undefined>(db.transaction("kv").objectStore("kv").get(SLOT_STORES[active].meta));
    return m && { ...m, slot: active };
  });
}

/** The state with the meta data of the active and the previous version. */
export interface Versions {
  state: VersionState;
  active?: StoredMeta;
  previous?: StoredMeta;
}

export function loadVersions(): Promise<Versions> {
  return withDb(async (db) => {
    const state = await readState(db);
    const kv = db.transaction("kv").objectStore("kv");
    const metaOf = async (slot: SlotId | null) => {
      const m = slot ? await req<StoredMeta | undefined>(kv.get(SLOT_STORES[slot].meta)) : undefined;
      return m && slot ? { ...m, slot } : undefined;
    };
    return { state, active: await metaOf(state.active), previous: await metaOf(state.previous) };
  });
}

export type SaveOutcome =
  | { outcome: "activated"; decision: UpdateDecision; state: VersionState }
  | { outcome: "rejected"; decision: UpdateDecision; state: VersionState; failed: FailedUpdate };

export interface SaveOptions {
  /** Result of the validation. Critical problems keep the active version (see decideUpdate). */
  report?: ValidationReport;
  /** Build of the app, kept with a rejected update so that a newer app tries again. */
  appBuild?: string;
  /** The entries the icons were made from (stored with them; ignored when `icons` is null). */
  iconSources?: StoredIconSources;
}

/**
 * Store a new version. Without critical problems it is written to the slot that is not active
 * (this deletes the old previous version) and becomes the active one in the same transaction;
 * the version so far becomes the previous one. With critical problems and an active version, no
 * data is written: only a record of the failed update is kept. `icons` (PNG bytes by key
 * "icon/<name>"); with null (no resource archives found) the icons of the active version are
 * copied.
 */
export function saveExtract(
  meta: ExtractMeta,
  items: [string, Uint8Array][],
  icons: [string, Uint8Array][] | null = null,
  { report, appBuild = "", iconSources }: SaveOptions = {},
): Promise<SaveOutcome> {
  return withDb(async (db) => {
    const state = await readState(db);
    const decision = decideUpdate(state, report);
    if (decision === "reject") {
      const failed: FailedUpdate = {
        fingerprint: meta.fingerprint,
        svn: meta.svn,
        packageType: meta.packageType,
        at: meta.extractedAt,
        appBuild,
        bytes: meta.bytes + meta.iconBytes,
        report: report!,
        failedFiles: meta.failed.slice(0, 50),
      };
      const next = afterReject(state, failed);
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(next, STATE_KEY);
      await done(tx);
      return { outcome: "rejected", decision, state: next, failed };
    }

    const slot = targetSlot(state);
    const names = SLOT_STORES[slot];
    // 1. free the slot (the old previous version) before the new data is written
    {
      const tx = db.transaction([names.blobs, names.icons, "kv"], "readwrite");
      tx.objectStore(names.blobs).clear();
      tx.objectStore(names.icons).clear();
      tx.objectStore("kv").delete(names.meta);
      tx.objectStore("kv").put(beforeWrite(state), STATE_KEY);
      await done(tx);
    }
    // icons of the active version (with their sources), when this extraction had no resource archives
    let kept: [string, unknown][] = [];
    let keptCount = 0;
    let keptBytes = 0;
    if (!icons && state.active) {
      const st = db.transaction(SLOT_STORES[state.active].icons).objectStore(SLOT_STORES[state.active].icons);
      const [keys, values] = await Promise.all([req(st.getAllKeys()), req(st.getAll())]);
      kept = keys.map((k, i) => [String(k), values[i]]);
      for (const [k, v] of kept) {
        if (!isIconKey(k)) continue;
        keptCount++;
        keptBytes += (v as Uint8Array).length;
      }
    }
    // an active version with critical problems is no fallback: it is deleted, not kept
    const activeMeta = state.active
      ? await req<StoredMeta | undefined>(db.transaction("kv").objectStore("kv").get(SLOT_STORES[state.active].meta))
      : undefined;
    const keepActive = !activeMeta?.validation?.critical.length;
    // 2. write the version and switch to it in one transaction
    const old = state.active && !keepActive ? SLOT_STORES[state.active] : null;
    const tx = db.transaction([names.blobs, names.icons, "kv", ...(old ? [old.blobs, old.icons] : [])], "readwrite");
    if (old) {
      tx.objectStore(old.blobs).clear();
      tx.objectStore(old.icons).clear();
      tx.objectStore("kv").delete(old.meta);
    }
    const bs = tx.objectStore(names.blobs);
    for (const [k, v] of items) bs.put(v, k);
    const is = tx.objectStore(names.icons);
    if (icons) {
      for (const [k, v] of icons) is.put(v, k);
      if (iconSources) is.put(iconSources, ICON_SOURCES);
    } else for (const [k, v] of kept) is.put(v, k);
    const stored: StoredMeta = {
      ...meta,
      icons: icons ? icons.length : keptCount,
      iconBytes: icons ? meta.iconBytes : keptBytes,
      keys: items.map(([k]) => k),
      slot,
      validation: report,
    };
    const next = afterActivate(state, keepActive);
    tx.objectStore("kv").put(stored, names.meta);
    tx.objectStore("kv").put(next, STATE_KEY);
    await done(tx);
    return { outcome: "activated", decision, state: next };
  });
}

/** Make the previous version the active one (and the active one the previous one). */
export function switchVersion(): Promise<VersionState> {
  return withDb(async (db) => {
    const next = afterSwitch(await readState(db));
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(next, STATE_KEY);
    await done(tx);
    return next;
  });
}

/** Delete the previous version (frees its space). */
export function dropPrevious(): Promise<VersionState> {
  return withDb(async (db) => {
    const state = await readState(db);
    if (!state.previous) return state;
    const names = SLOT_STORES[state.previous];
    const next = afterDropPrevious(state);
    const tx = db.transaction([names.blobs, names.icons, "kv"], "readwrite");
    tx.objectStore(names.blobs).clear();
    tx.objectStore(names.icons).clear();
    tx.objectStore("kv").delete(names.meta);
    tx.objectStore("kv").put(next, STATE_KEY);
    await done(tx);
    return next;
  });
}

/** PNG bytes of icons by key ("icon/<name>") of the active version; undefined for icons that are not stored. */
export function getIcons(keys: string[]): Promise<(Uint8Array | undefined)[]> {
  return withDb(async (db) => {
    const { active } = await readState(db);
    if (!active) return keys.map(() => undefined);
    const st = db.transaction(SLOT_STORES[active].icons).objectStore(SLOT_STORES[active].icons);
    return Promise.all(keys.map((k) => req<Uint8Array | undefined>(st.get(k))));
  });
}

/** The icon sources of the active version; undefined for icons of an older app (or none). */
export function getIconSources(): Promise<StoredIconSources | undefined> {
  return withDb(async (db) => {
    const { active } = await readState(db);
    if (!active) return undefined;
    const st = db.transaction(SLOT_STORES[active].icons).objectStore(SLOT_STORES[active].icons);
    const v = await req<StoredIconSources | undefined>(st.get(ICON_SOURCES));
    return v && Array.isArray(v.sources) ? v : undefined;
  });
}

/** All icons of the active version (PNG bytes by key "icon/<name>"), for the icon pack. */
export function allIcons(): Promise<[string, Uint8Array][]> {
  return withDb(async (db) => {
    const { active } = await readState(db);
    if (!active) return [];
    const st = db.transaction(SLOT_STORES[active].icons).objectStore(SLOT_STORES[active].icons);
    const [keys, values] = await Promise.all([req(st.getAllKeys()), req(st.getAll())]);
    return keys.flatMap((k, i): [string, Uint8Array][] => (isIconKey(k) ? [[String(k), values[i] as Uint8Array]] : []));
  });
}

export function getBlob(key: string): Promise<Uint8Array | undefined> {
  return getBlobs([key]).then((b) => b[0]);
}

export function getBlobs(keys: string[]): Promise<(Uint8Array | undefined)[]> {
  return withDb(async (db) => {
    const { active } = await readState(db);
    if (!active) return keys.map(() => undefined);
    const st = db.transaction(SLOT_STORES[active].blobs).objectStore(SLOT_STORES[active].blobs);
    return Promise.all(keys.map((k) => req<Uint8Array | undefined>(st.get(k))));
  });
}

/** Blobs of one slot (not only the active one): the diff of the data page reads two versions. */
export function getBlobsIn(slot: SlotId, keys: string[]): Promise<(Uint8Array | undefined)[]> {
  return withDb(async (db) => {
    const st = db.transaction(SLOT_STORES[slot].blobs).objectStore(SLOT_STORES[slot].blobs);
    return Promise.all(keys.map((k) => req<Uint8Array | undefined>(st.get(k))));
  });
}

/** Delete everything: both versions, the failed update and the folder handle. */
export function clearAll(): Promise<void> {
  return withDb(async (db) => {
    const tx = db.transaction(ALL_STORES, "readwrite");
    for (const name of ALL_STORES) tx.objectStore(name).clear();
    tx.objectStore("kv").put(EMPTY_STATE, STATE_KEY);
    await done(tx);
  });
}
