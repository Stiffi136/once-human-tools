/// <reference lib="webworker" />
/**
 * Extraction worker: gets the needed File objects, extracts, saves to IndexedDB.
 */
import { extract, ExtractError, resArchives, type Progress } from "./extract";
import { saveExtract } from "./store";

export interface WorkerRequest {
  files: Record<string, File>;
  wasmUrl: string;
}

export type WorkerMessage =
  | ({ type: "progress" } & Progress)
  | { type: "done"; meta: import("./extract").ExtractMeta }
  | { type: "error"; code?: string; message: string };

const post = (m: WorkerMessage) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const { files, wasmUrl } = ev.data;
  try {
    const wasm = await (await fetch(wasmUrl)).arrayBuffer();
    const { meta, items, icons } = await extract({
      getFile: (p) => files[p] ?? null,
      res: resArchives(files),
      wasm,
      onProgress: (p) => post({ type: "progress", ...p }),
    });
    post({ type: "progress", step: "save", done: 0 });
    await saveExtract(meta, items, icons);
    post({ type: "done", meta });
  } catch (e) {
    post({ type: "error", code: e instanceof ExtractError ? e.code : undefined, message: String((e as Error)?.message || e) });
  }
};
