/// <reference lib="webworker" />
/**
 * Simulation worker: runs the combat simulation (many random runs) off the main thread.
 */
import { simulate, type SimInput, type SimResult, type SimSettings } from "./simulation";

export type SimWorkerReply = { ok: true; result: SimResult } | { ok: false; message: string };

const post = (m: SimWorkerReply) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

self.onmessage = (ev: MessageEvent<{ input: SimInput; settings: SimSettings }>) => {
  try {
    post({ ok: true, result: simulate(ev.data.input, ev.data.settings) });
  } catch (e) {
    post({ ok: false, message: String((e as Error)?.message || e) });
  }
};
