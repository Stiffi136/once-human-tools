/// <reference lib="webworker" />
/**
 * Diff worker of the data page: compares two data versions (the snapshot of the site and the own
 * data, or the previous and the active own version) with data-diff.ts, off the main thread.
 */
import { blobSource, type BlobStore } from "./blob-source";
import { computeDiff, type DataDiff } from "./data-diff";
import { loadSnapshotState, siteSnapshot } from "./snapshot";
import { getBlobsIn, loadVersions } from "./store";
import type { SlotId } from "./versions";

/** One side of the comparison. */
export type DiffSideRef = { kind: "snapshot" } | { kind: "slot"; slot: SlotId };

export interface DiffRequest {
  old: DiffSideRef;
  new: DiffSideRef;
  lang: string;
}

export type DiffMessage =
  | { type: "progress"; done: number; total: number; area: string }
  | { type: "done"; diff: DataDiff }
  | { type: "error"; message: string };

const post = (m: DiffMessage) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

/** The blobs of a side, and whether it holds only the texts the app uses. */
async function storeOf(ref: DiffSideRef): Promise<{ store: BlobStore; prunedTexts: boolean }> {
  if (ref.kind === "snapshot") {
    const state = await loadSnapshotState();
    if (state.state !== "ok") throw new Error("the data of this site cannot be loaded");
    const snap = siteSnapshot(state.manifest);
    return {
      store: { keys: () => snap.keys(), getBlobs: (k) => snap.getBlobs(k), texts: (l) => snap.texts(l) },
      prunedTexts: true,
    };
  }
  const v = await loadVersions();
  const meta = [v.active, v.previous].find((m) => m?.slot === ref.slot);
  if (!meta) throw new Error(`no data version in slot ${ref.slot}`);
  return {
    store: { keys: async () => meta.keys, getBlobs: (k) => getBlobsIn(ref.slot, k) },
    prunedTexts: meta.keys.some((k) => k.startsWith("texts/")),
  };
}

self.onmessage = async (ev: MessageEvent<DiffRequest>) => {
  try {
    const [a, b] = await Promise.all([storeOf(ev.data.old), storeOf(ev.data.new)]);
    const diff = await computeDiff(
      { source: blobSource(a.store), prunedTexts: a.prunedTexts },
      { source: blobSource(b.store), prunedTexts: b.prunedTexts },
      ev.data.lang,
      (done, total, area) => post({ type: "progress", done, total, area }),
    );
    post({ type: "done", diff });
  } catch (e) {
    post({ type: "error", message: String((e as Error)?.message || e) });
  }
};
