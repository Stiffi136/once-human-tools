/// <reference lib="webworker" />
/**
 * Extraction worker: gets the needed File objects, extracts, validates the result and saves it
 * to IndexedDB (a new version next to the active one, see store.ts). With a usable snapshot of
 * the site it reads incrementally (extract-incremental.ts): only what differs from the snapshot is
 * unpacked; anything unexpected falls back to the full extraction. Icons whose entries did not
 * change since the active own version are taken from it, not decoded again (icon-cache.ts).
 */
import { APP_BUILD } from "./app-build";
import { extract, ExtractError, EXTRACT_SCHEMA, resArchives, type ExtractResult, type Progress } from "./extract";
import { extractIncremental } from "./extract-incremental";
import type { IconCache } from "./icon-cache";
import { RES_ARCHIVE } from "./icons";
import { loadSnapshotState, siteSnapshot } from "./snapshot";
import { getIconSources, getIcons, loadMeta, saveExtract } from "./store";
import { validateExtract } from "./validate";
import type { ValidationReport } from "./versions";

/** Test hooks of the browser tests (the page only sends them with ?devtest). */
export interface TestOptions {
  /** Cache keys of tables to damage (cut off) after the extraction. */
  corrupt?: string[];
  /** Cache keys of tables to remove after the extraction. */
  remove?: string[];
}

export interface WorkerRequest {
  files: Record<string, File>;
  wasmUrl: string;
  test?: TestOptions;
  /** "full": unpack everything (the user asked for it); "auto": incremental when a snapshot fits. */
  mode?: "auto" | "full";
}

export type SaveResult = "activated" | "rejected";

export type WorkerMessage =
  | ({ type: "progress" } & Progress)
  | {
      type: "done";
      meta: import("./extract").ExtractMeta;
      /** "rejected": critical problems, the active version stays. */
      outcome: SaveResult;
      report: ValidationReport;
    }
  | { type: "error"; code?: string; message: string };

const post = (m: WorkerMessage) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const { files, wasmUrl, test, mode = "auto" } = ev.data;
  try {
    const wasm = await (await fetch(wasmUrl)).arrayBuffer();
    const res = resArchives(files);
    // the icons of the active own version, unless everything is to be read again
    const iconCaches: IconCache[] = [];
    if (mode === "auto" && res.length) {
      const own = await getIconSources().catch(() => undefined);
      if (own?.extractSchema === EXTRACT_SCHEMA) iconCaches.push({ sources: own.sources, get: getIcons });
    }
    const options = {
      getFile: (p: string) => files[p] ?? null,
      res,
      wasm,
      iconCaches,
      onProgress: (p: Progress) => post({ type: "progress", ...p }),
    };
    let done: ExtractResult | null = null;
    let fallback = mode === "full" ? "asked" : "";
    if (mode === "auto") {
      const state = await loadSnapshotState();
      if (state.state === "ok") {
        try {
          const r = await extractIncremental({ ...options, snapshot: siteSnapshot(state.manifest) });
          if (r.ok) done = r.result;
          else fallback = r.reason;
        } catch (e) {
          if (e instanceof ExtractError) throw e;
          fallback = `error: ${String((e as Error)?.message || e)}`; // an unknown case: read everything
        }
      }
    }
    if (!done) {
      done = await extract(options);
      if (fallback) done.meta.fallback = fallback;
    }
    const { meta, items, icons, sources } = done;
    for (const key of test?.corrupt ?? []) {
      const i = items.findIndex(([k]) => k === key);
      if (i >= 0) items[i] = [key, items[i][1].slice(0, 100)];
    }
    for (const key of test?.remove ?? []) {
      const i = items.findIndex(([k]) => k === key);
      if (i >= 0) items.splice(i, 1);
    }

    post({ type: "progress", step: "check", done: 0 });
    let report: ValidationReport;
    try {
      report = await validateExtract({
        items,
        failed: meta.failed,
        iconsWanted: meta.iconsWanted,
        icons: meta.icons,
        resArchives: meta.resArchives,
        baselineTables: await loadMeta().then((m) => m?.gameTables ?? m?.tables),
        gameTables: meta.gameTables,
      });
    } catch (e) {
      // a validation that crashes means the data is not what the app expects
      report = {
        critical: [{ code: "validation-crashed", message: String((e as Error)?.message || e) }],
        warnings: [],
        counts: {},
        seconds: 0,
        phases: {},
      };
    }
    post({ type: "progress", step: "save", done: 0 });
    const saved = await saveExtract(meta, items, icons, {
      report,
      appBuild: APP_BUILD,
      iconSources: { extractSchema: EXTRACT_SCHEMA, sources: sources.filter((s) => RES_ARCHIVE.test(s.archive)) },
    });
    post({ type: "done", meta, outcome: saved.outcome === "rejected" ? "rejected" : "activated", report });
  } catch (e) {
    post({ type: "error", code: e instanceof ExtractError ? e.code : undefined, message: String((e as Error)?.message || e) });
  }
};
