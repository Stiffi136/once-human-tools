/**
 * Start the extraction worker from the page.
 */
import type { ExtractMeta, Progress } from "./extract";
import type { WorkerMessage, WorkerRequest } from "./extract.worker";
import { resetDataCache } from "./data";

export class RunError extends Error {
  constructor(
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

export function runExtraction(files: Record<string, File>, onProgress: (p: Progress) => void): Promise<ExtractMeta> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./extract.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
      if (data.type === "progress") {
        onProgress(data);
        return;
      }
      w.terminate();
      if (data.type === "done") {
        resetDataCache();
        resolve(data.meta);
      } else {
        reject(new RunError(data.code, data.message));
      }
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new RunError(undefined, e.message || "worker error"));
    };
    const req: WorkerRequest = { files, wasmUrl: new URL(`${import.meta.env.BASE_URL}zstd.wasm`, location.href).href };
    w.postMessage(req);
  });
}
