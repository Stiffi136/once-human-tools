/**
 * The page's side of the calculation worker (calc.worker.ts): one worker for the page, started
 * on the first use; a new one after a crash. Requests go through JobClient (running numbers,
 * only the newest answer per channel counts). Browser only.
 */
import {
  JobClient,
  type JobOutcome,
  type JobProgress,
  type ToWorker,
} from "../../lib/calc-jobs";
import type { CalcChannel, CalcPayload, CalcResult } from "./calc-engine";

let worker: Worker | null = null;
let client: JobClient<CalcPayload, CalcResult> | null = null;
let init: ToWorker<CalcPayload> | null = null;

function start(): JobClient<CalcPayload, CalcResult> {
  const w = new Worker(new URL("./calc.worker.ts", import.meta.url), {
    type: "module",
  });
  const c = new JobClient<CalcPayload, CalcResult>((m) => w.postMessage(m));
  w.onmessage = ({ data }) => c.receive(data);
  w.onerror = (e) => {
    e.preventDefault();
    stopCalcWorker(e.message || "the calculation worker stopped");
  };
  worker = w;
  client = c;
  if (init) w.postMessage(init);
  return c;
}

/**
 * The game data and the language of the worker. A new stamp (another version of the game data)
 * makes it read the data again; the same stamp keeps its data.
 */
export function initCalc(stamp: string, lang: string): void {
  init = { type: "init", stamp, lang };
  if (worker) worker.postMessage(init);
  else start();
}

/** A job of a channel: "stale" when a newer request of the channel replaced it. */
export function calcRequest(
  channel: CalcChannel,
  payload: CalcPayload,
  onProgress?: (p: JobProgress) => void,
): Promise<JobOutcome<CalcResult>> {
  return (client ?? start()).request(channel, payload, onProgress);
}

/** Stop the worker: open requests fail with `message`; the next request starts a new one. */
export function stopCalcWorker(message = "the calculation was stopped"): void {
  const c = client;
  worker?.terminate();
  worker = null;
  client = null;
  c?.failAll(message);
}

/** Test hook (pages with ?devtest): the next job of the worker fails with this message. */
export function calcFailNext(message: string): void {
  worker?.postMessage({
    type: "fail-next",
    message,
  } satisfies ToWorker<CalcPayload>);
}
