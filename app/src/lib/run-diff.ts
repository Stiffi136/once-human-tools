/**
 * The diff of the data page from the main thread: which two versions it compares, the cached result
 * (IndexedDB kv), and the worker that computes it (diff.worker.ts).
 */
import { DIFF_VERSION, type DataDiff } from "./data-diff";
import type { DiffMessage, DiffRequest, DiffSideRef } from "./diff.worker";
import { activeData } from "./data-source";
import { newerOf } from "./source-choice";
import { getKV, setKV } from "./store";
import { isNewer } from "./versions";

/** One side: which data, its game version and date. */
export interface DiffSideInfo {
  ref: DiffSideRef;
  /** "site": the snapshot; "own": the active own version; "previous": the previous own version. */
  label: "site" | "own" | "previous";
  svn: number | null;
  date: string;
  /** Stable id of the data (for the cache). */
  id: string;
}

export interface DiffPair {
  old: DiffSideInfo;
  new: DiffSideInfo;
  key: string;
}

/**
 * The versions to compare: the snapshot and the own data when both exist, else the previous and
 * the active own version; the older one first (the same game version: the snapshot first).
 */
export async function diffPair(): Promise<DiffPair | null> {
  const a = await activeData();
  const own = a.own?.active;
  const prev = a.own?.previous;
  const site = a.snapshot.state === "ok" ? a.snapshotMeta : undefined;
  let x: DiffSideInfo | null = null;
  let y: DiffSideInfo | null = null;
  if (own && site && a.snapshot.state === "ok") {
    x = { ref: { kind: "snapshot" }, label: "site", svn: site.svn, date: site.extractedAt, id: `snapshot|${a.snapshot.manifest.id}` };
    y = { ref: { kind: "slot", slot: own.slot! }, label: "own", svn: own.svn, date: own.extractedAt, id: `own|${own.fingerprint}|${own.extractedAt}` };
    if (newerOf(own, site) === "snapshot") [x, y] = [y, x];
  } else if (own && prev) {
    x = { ref: { kind: "slot", slot: prev.slot! }, label: "previous", svn: prev.svn, date: prev.extractedAt, id: `own|${prev.fingerprint}|${prev.extractedAt}` };
    y = { ref: { kind: "slot", slot: own.slot! }, label: "own", svn: own.svn, date: own.extractedAt, id: `own|${own.fingerprint}|${own.extractedAt}` };
    if (isNewer(prev, own)) [x, y] = [y, x];
  }
  if (!x || !y) return null;
  return { old: x, new: y, key: `${x.id}>${y.id}` };
}

const cacheKey = (lang: string) => `diff:${lang}`;

/** The stored diff of this pair and language, if there is one. */
export async function cachedDiff(pair: DiffPair, lang: string): Promise<DataDiff | null> {
  try {
    const c = await getKV<{ key: string; diff: DataDiff }>(cacheKey(lang));
    return c && c.key === pair.key && c.diff.version === DIFF_VERSION ? c.diff : null;
  } catch {
    return null;
  }
}

export function runDiff(
  pair: DiffPair,
  lang: string,
  onProgress: (done: number, total: number, area: string) => void,
): Promise<DataDiff> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./diff.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = ({ data }: MessageEvent<DiffMessage>) => {
      if (data.type === "progress") {
        onProgress(data.done, data.total, data.area);
        return;
      }
      w.terminate();
      if (data.type === "done") {
        void setKV(cacheKey(lang), { key: pair.key, diff: data.diff }).catch(() => {});
        resolve(data.diff);
      } else reject(new Error(data.message));
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message || "worker error"));
    };
    const req: DiffRequest = { old: pair.old.ref, new: pair.new.ref, lang };
    w.postMessage(req);
  });
}
