/**
 * Run the combat simulation: many random runs in a web worker (the page stays responsive),
 * everything else at once.
 */
import { simulate, type SimInput, type SimResult, type SimSettings } from "./simulation";
import type { SimWorkerReply } from "./sim.worker";

/** Runs × seconds above which the browser uses the worker. */
const WORKER_LOAD = 600;

export function runSimulation(input: SimInput, settings: SimSettings): Promise<SimResult> {
  const load = (settings.mode === "random" ? settings.runs : 1) * settings.duration;
  if (typeof Worker === "undefined" || typeof window === "undefined" || load <= WORKER_LOAD) {
    return Promise.resolve(simulate(input, settings));
  }
  return new Promise((resolve) => {
    let w: Worker;
    try {
      w = new Worker(new URL("./sim.worker.ts", import.meta.url), { type: "module" });
    } catch {
      resolve(simulate(input, settings));
      return;
    }
    const fallback = () => {
      w.terminate();
      resolve(simulate(input, settings));
    };
    w.onmessage = ({ data }: MessageEvent<SimWorkerReply>) => {
      w.terminate();
      if (data.ok) resolve(data.result);
      else resolve(simulate(input, settings));
    };
    w.onerror = fallback;
    w.postMessage({ input, settings });
  });
}
