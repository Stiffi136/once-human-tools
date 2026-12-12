/**
 * Start the extraction worker from the page.
 */
import type { ExtractMeta, Progress } from "./extract";
import type { SaveResult, TestOptions, WorkerMessage, WorkerRequest } from "./extract.worker";
import { dropPrevious, switchVersion } from "./store";
import type { ValidationReport, VersionState } from "./versions";
import { resetDataCache } from "./data";

export class RunError extends Error {
  constructor(
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

export interface ExtractionResult {
  meta: ExtractMeta;
  /** "rejected": the update has critical problems; the app keeps the active version. */
  outcome: SaveResult;
  report: ValidationReport;
}

export function runExtraction(
  files: Record<string, File>,
  onProgress: (p: Progress) => void,
  test?: TestOptions,
  /** "full": read everything, without the snapshot of the site. */
  mode: "auto" | "full" = "auto",
): Promise<ExtractionResult> {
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
        resolve({ meta: data.meta, outcome: data.outcome, report: data.report });
      } else {
        reject(new RunError(data.code, data.message));
      }
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new RunError(undefined, e.message || "worker error"));
    };
    const req: WorkerRequest = {
      files,
      wasmUrl: new URL(`${import.meta.env.BASE_URL}zstd.wasm`, location.href).href,
      test,
      mode,
    };
    w.postMessage(req);
  });
}

/** Switch between the active and the previous version; the decoded data of the old one is dropped. */
export async function switchDataVersion(): Promise<VersionState> {
  const state = await switchVersion();
  resetDataCache();
  return state;
}

/** Delete the previous version. */
export async function deletePreviousVersion(): Promise<VersionState> {
  return dropPrevious();
}
