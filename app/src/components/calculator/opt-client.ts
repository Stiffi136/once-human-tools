/**
 * The page's side of the build optimizer: a pool of workers (opt.worker.ts, at most 6, after
 * navigator.hardwareConcurrency) that rate the builds of a search. A list of builds is cut into
 * small chunks; a free worker takes the next one, so the pool stays busy. The scores do not depend
 * on the worker that made them, so the search stays deterministic (lib/optimizer.ts). Browser only.
 */
import type { BuildData, InventoryItem } from "../../lib/builds";
import type {
  Genome,
  OptLevel,
  OptScorer,
  OptSettings,
} from "../../lib/optimizer";
import type { OptDetail, OptSpaceInfo } from "./optimizer-engine";

export type ToOptWorker =
  | { type: "init"; stamp: string; lang: string }
  | {
      type: "setup";
      run: number;
      build: BuildData;
      settings: OptSettings;
      inventory: InventoryItem[];
    }
  | {
      type: "score";
      run: number;
      seq: number;
      genomes: Genome[];
      level: OptLevel;
    }
  | { type: "detail"; run: number; seq: number; genome: Genome };

export type FromOptWorker =
  | { type: "setup"; run: number; space?: OptSpaceInfo; error?: string }
  | { type: "score"; run: number; seq: number; scores: number[] }
  | { type: "detail"; run: number; seq: number; detail: OptDetail }
  | { type: "error"; run: number; seq: number; error: string };

/**
 * Workers of the pool: one per core but one (for the page), at most 6, and one per 2 GB of the
 * device memory (navigator.deviceMemory, Chrome: at most 8): each worker holds its own copy of the
 * game data (about 400 MB in Chrome).
 */
export function poolSize(): number {
  const nav =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & { deviceMemory?: number })
      : null;
  const cores = (nav?.hardwareConcurrency || 2) - 1;
  const memory = nav?.deviceMemory ? Math.floor(nav.deviceMemory / 2) : 6;
  return Math.max(1, Math.min(6, cores, memory));
}

interface Slot {
  w: Worker;
  busy: boolean;
}

interface Job {
  msg: ToOptWorker & { seq: number };
  resolve: (m: FromOptWorker) => void;
  reject: (e: Error) => void;
}

export class OptPool implements OptScorer {
  private slots: Slot[] = [];
  private queue: Job[] = [];
  private waiting = new Map<number, Job>();
  private seq = 0;
  private run = 0;
  private failed: string | null = null;

  constructor(readonly size = poolSize()) {}

  /** Start the workers (once) and give them the game data version and the language. */
  init(stamp: string, lang: string): void {
    if (!this.slots.length)
      for (let i = 0; i < this.size; i++) {
        const w = new Worker(new URL("./opt.worker.ts", import.meta.url), {
          type: "module",
        });
        const slot: Slot = { w, busy: false };
        w.onmessage = ({ data }: MessageEvent<FromOptWorker>) =>
          this.receive(slot, data);
        w.onerror = (e) => {
          e.preventDefault();
          this.fail(e.message || "an optimizer worker stopped");
        };
        this.slots.push(slot);
      }
    for (const s of this.slots)
      s.w.postMessage({ type: "init", stamp, lang } satisfies ToOptWorker);
  }

  /** A new search: every worker builds the same space (deterministic); the first answer is returned. */
  async setup(
    build: BuildData,
    settings: OptSettings,
    inventory: InventoryItem[],
  ): Promise<OptSpaceInfo> {
    this.failed = null;
    const run = ++this.run;
    for (const j of this.queue) j.reject(new Error("replaced"));
    this.queue = [];
    const answers = await Promise.all(
      this.slots.map(
        (s) =>
          new Promise<FromOptWorker>((resolve, reject) => {
            const h = (ev: MessageEvent<FromOptWorker>) => {
              if (ev.data.type !== "setup" || ev.data.run !== run) return;
              s.w.removeEventListener("message", h);
              resolve(ev.data);
            };
            s.w.addEventListener("message", h);
            s.w.addEventListener(
              "error",
              () => reject(new Error(this.failed ?? "worker error")),
              { once: true },
            );
            s.w.postMessage({
              type: "setup",
              run,
              build,
              settings,
              inventory,
            } satisfies ToOptWorker);
          }),
      ),
    );
    const a = answers[0] as Extract<FromOptWorker, { type: "setup" }>;
    if (a.error || !a.space) throw new Error(a.error ?? "setup");
    return a.space;
  }

  private receive(slot: Slot, m: FromOptWorker) {
    if (m.type === "setup") return;
    slot.busy = false;
    const job = this.waiting.get(m.seq);
    if (job) {
      this.waiting.delete(m.seq);
      if (m.run !== this.run) job.reject(new Error("replaced"));
      else if (m.type === "error") job.reject(new Error(m.error));
      else job.resolve(m);
    }
    this.pump();
  }

  private fail(message: string) {
    this.failed = message;
    for (const j of [...this.waiting.values(), ...this.queue])
      j.reject(new Error(message));
    this.waiting.clear();
    this.queue = [];
  }

  private pump() {
    for (const s of this.slots) {
      if (s.busy || !this.queue.length) continue;
      const job = this.queue.shift()!;
      s.busy = true;
      this.waiting.set(job.msg.seq, job);
      s.w.postMessage(job.msg);
    }
  }

  private send(
    msg:
      | { type: "score"; genomes: Genome[]; level: OptLevel }
      | { type: "detail"; genome: Genome },
  ): Promise<FromOptWorker> {
    if (this.failed) return Promise.reject(new Error(this.failed));
    return new Promise((resolve, reject) => {
      const full = { ...msg, run: this.run, seq: ++this.seq } as ToOptWorker & {
        seq: number;
      };
      this.queue.push({ msg: full, resolve, reject });
      this.pump();
    });
  }

  async score(list: Genome[], level: OptLevel): Promise<number[]> {
    if (!list.length) return [];
    // small chunks: a free worker takes the next one (the costs of builds differ)
    const size = Math.max(
      1,
      Math.min(24, Math.ceil(list.length / (this.slots.length * 3))),
    );
    const parts: Promise<number[]>[] = [];
    for (let i = 0; i < list.length; i += size)
      parts.push(
        this.send({
          type: "score",
          genomes: list.slice(i, i + size),
          level,
        }).then((m) => (m as Extract<FromOptWorker, { type: "score" }>).scores),
      );
    return (await Promise.all(parts)).flat();
  }

  async detail(genome: Genome): Promise<OptDetail> {
    const m = await this.send({ type: "detail", genome });
    return (m as Extract<FromOptWorker, { type: "detail" }>).detail;
  }

  /** Stop the workers (their game data is freed). */
  dispose(): void {
    this.fail("the optimizer was closed");
    for (const s of this.slots) s.w.terminate();
    this.slots = [];
  }
}
