/**
 * The game data in use: the visitor's own data (IndexedDB, store.ts) or the snapshot of the site
 * (snapshot.ts), chosen by source-choice.ts. data.ts reads all blobs, icons and texts through the
 * backend of this module, so the calculator, its worker, the knowledge base and the table browser
 * use the same data. Browser only (page and workers).
 */
import { getBlobs as idbBlobs, getIcons as idbIcons, getKV, loadVersions, setKV, type StoredMeta, type Versions } from "./store";
import { loadSnapshotState, siteSnapshot, snapshotMeta, type SnapshotState } from "./snapshot";
import type { IconVariant } from "./snapshot-format";
import {
  chooseSource,
  choiceFor,
  type DataOrigin,
  type SourceChoice,
  type SourceDecision,
  type SourceVersion,
} from "./source-choice";

/** Read access to one data version. */
export interface DataBackend {
  meta(): Promise<StoredMeta | undefined>;
  getBlobs(keys: string[]): Promise<(Uint8Array | undefined)[]>;
  getIcons(keys: string[]): Promise<(Uint8Array | undefined)[]>;
  /**
   * URLs of icon files of a size (the snapshot: the browser loads and caches each one; "thumb" for
   * lists, "full" for details); absent: use getIcons.
   */
  iconUrls?(keys: string[], variant: IconVariant): Promise<(string | undefined)[] | null>;
  /** The game texts of a language as one map (the snapshot); absent: read the translation tables. */
  texts?(lang: string): Promise<Map<string, string> | null>;
}

export interface ActiveData extends SourceDecision {
  /** Id of the data in use ("own|<fingerprint>|<date>", "snapshot|<id>", "" without data). */
  stamp: string;
  /** Meta data of the data in use. */
  meta: StoredMeta | undefined;
  /** The stored own versions; null when IndexedDB cannot be used. */
  own: Versions | null;
  snapshot: SnapshotState;
  /** Meta data of the snapshot (also when it is not in use). */
  snapshotMeta: StoredMeta | undefined;
  backend: DataBackend;
}

const CHOICE_KEY = "source";

const ownId = (m: StoredMeta) => `own|${m.fingerprint}|${m.extractedAt}`;
const version = (id: string, m: StoredMeta): SourceVersion => ({ id, svn: m.svn, extractedAt: m.extractedAt, fingerprint: m.fingerprint });
const ownVersion = (m: StoredMeta) => version(ownId(m), m);
const snapshotVersion = (manifestId: string, m: StoredMeta) => version(`snapshot|${manifestId}`, m);

const ownBackend = (meta: StoredMeta): DataBackend => ({
  meta: async () => meta,
  getBlobs: idbBlobs,
  getIcons: idbIcons,
});

const emptyBackend: DataBackend = {
  meta: async () => undefined,
  getBlobs: async (keys) => keys.map(() => undefined),
  getIcons: async (keys) => keys.map(() => undefined),
};

let active: Promise<ActiveData> | null = null;
let pinned: DataOrigin | null = null;

/**
 * The own versions; null when IndexedDB cannot be used (private mode …). A failure is tried a few
 * times first: a busy database (another tab upgrades it) must not switch the page to the snapshot.
 */
async function ownVersions(): Promise<Versions | null> {
  for (let i = 1; ; i++) {
    try {
      return await loadVersions();
    } catch {
      if (i >= 3) return null;
      await new Promise((r) => setTimeout(r, 200 * i));
    }
  }
}

async function decide(): Promise<ActiveData> {
  const [own, choice, snapshot] = await Promise.all([
    ownVersions(),
    getKV<SourceChoice>(CHOICE_KEY).catch(() => undefined),
    loadSnapshotState(),
  ]);
  const ownMeta = own?.active;
  const snap = snapshot.state === "ok" ? siteSnapshot(snapshot.manifest) : null;
  const snapMeta = snap ? await snap.meta().catch(() => undefined) : undefined;
  const ownV = ownMeta ? ownVersion(ownMeta) : null;
  const snapV = snap && snapMeta ? snapshotVersion(snap.manifest.id, snapMeta) : null;
  const d = chooseSource(ownV, snapV, choice, pinned);
  const base = { ...d, own, snapshot, snapshotMeta: snapMeta };
  if (d.origin === "own" && ownMeta) return { ...base, stamp: ownV!.id, meta: ownMeta, backend: ownBackend(ownMeta) };
  if (d.origin === "snapshot" && snap && snapMeta) {
    return {
      ...base,
      stamp: snapV!.id,
      meta: snapMeta,
      backend: {
        meta: async () => snapMeta,
        getBlobs: (k) => snap.getBlobs(k),
        getIcons: (k) => snap.getIcons(k),
        iconUrls: (k, v) => snap.iconUrls(k, v),
        texts: (lang) => snap.texts(lang),
      },
    };
  }
  return { ...base, origin: null, stamp: "", meta: undefined, backend: emptyBackend };
}

/** The data in use (decided once; resetActiveData decides again). */
export function activeData(): Promise<ActiveData> {
  if (!active) {
    const p = (active = decide());
    p.catch(() => {
      if (active === p) active = null;
    });
  }
  return active;
}

/** Decide again at the next access (after reading, switching or deleting data). */
export function resetActiveData(): void {
  active = null;
}

/**
 * Use the origin of a stamp of activeData (the calculation worker follows the page). An unknown
 * stamp lets the rule decide.
 */
export function pinStamp(stamp: string): void {
  const origin = stamp.split("|")[0];
  pinned = origin === "own" || origin === "snapshot" ? origin : null;
  resetActiveData();
}

/** Use the own data or the snapshot (the visitor's choice on the data page). */
export async function chooseOrigin(use: DataOrigin): Promise<ActiveData> {
  const a = await activeData();
  const ownMeta = a.own?.active;
  const snapMeta = a.snapshotMeta;
  const ownV = ownMeta ? ownVersion(ownMeta) : null;
  const snapV = snapMeta && a.snapshot.state === "ok" ? snapshotVersion(a.snapshot.manifest.id, snapMeta) : null;
  await setKV(CHOICE_KEY, choiceFor(use, ownV, snapV));
  resetActiveData();
  return activeData();
}
