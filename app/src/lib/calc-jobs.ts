/**
 * Jobs of a long-lived calculation worker: the request logic of both sides, without the worker
 * itself (see docs/research.md, "Main thread and worker").
 *
 * - Every request has a channel ("main": the build on screen, "b": build B of the comparison, …)
 *   and a running number. Only the newest request of a channel counts: older ones are answered
 *   "stale" at once, and their results are dropped when they still arrive.
 * - The worker keeps the newest job of each channel and runs one job at a time, the channel with
 *   the highest priority first. A job pauses at checkpoints (between plans and runs of the
 *   simulation): the worker then reads new messages. A newer job of the same channel stops it
 *   (stale); a job of a channel with a higher priority stops it too, and it runs again later.
 *
 * No framework and no worker code here, so the logic can be tested.
 */

/** Progress of a job: a phase ("load", "plans", "runs", …), done of total (0 of 0: unknown). */
export interface JobProgress {
  phase: string;
  done: number;
  total: number;
}

/** Messages from the page to the worker. */
export type ToWorker<P> =
  | {
      type: "init";
      /** Identity of the game data (a new one makes the worker read the data again). */
      stamp: string;
      /** Language of the game texts ("en", "de"). */
      lang: string;
    }
  | { type: "job"; channel: string; seq: number; payload: P }
  /** Test hook (pages with ?devtest): the next job fails with this message. */
  | { type: "fail-next"; message: string };

/** Messages from the worker to the page. */
export type FromWorker<R> =
  | { type: "progress"; channel: string; seq: number; progress: JobProgress }
  | { type: "result"; channel: string; seq: number; result: R }
  | { type: "error"; channel: string; seq: number; message: string };

/** What a request gives back: the result, an error, or "stale" (a newer request replaced it). */
export type JobOutcome<R> =
  | { status: "ok"; result: R }
  | { status: "error"; message: string }
  | { status: "stale" };

interface Waiting<R> {
  channel: string;
  resolve: (o: JobOutcome<R>) => void;
  onProgress?: (p: JobProgress) => void;
}

/** The page's side: numbers the requests and keeps only the answer to the newest one per channel. */
export class JobClient<P, R> {
  private seq = 0;
  private readonly latest = new Map<string, number>();
  private readonly waiting = new Map<number, Waiting<R>>();

  constructor(private readonly post: (m: ToWorker<P>) => void) {}

  /** Send a job; an older request of the same channel is answered "stale" at once. */
  request(
    channel: string,
    payload: P,
    onProgress?: (p: JobProgress) => void,
  ): Promise<JobOutcome<R>> {
    const seq = ++this.seq;
    for (const [s, w] of this.waiting)
      if (w.channel === channel) {
        this.waiting.delete(s);
        w.resolve({ status: "stale" });
      }
    this.latest.set(channel, seq);
    const answer = new Promise<JobOutcome<R>>((resolve) =>
      this.waiting.set(seq, { channel, resolve, onProgress }),
    );
    this.post({ type: "job", channel, seq, payload });
    return answer;
  }

  /** A message of the worker: answers of older requests are dropped. */
  receive(m: FromWorker<R>): void {
    if (this.latest.get(m.channel) !== m.seq) return;
    const w = this.waiting.get(m.seq);
    if (!w) return;
    if (m.type === "progress") {
      w.onProgress?.(m.progress);
      return;
    }
    this.waiting.delete(m.seq);
    w.resolve(
      m.type === "result"
        ? { status: "ok", result: m.result }
        : { status: "error", message: m.message },
    );
  }

  /** The worker stopped (it crashed or the page replaced it): every open request fails. */
  failAll(message: string): void {
    const list = [...this.waiting.values()];
    this.waiting.clear();
    for (const w of list) w.resolve({ status: "error", message });
  }

  /** Requests without an answer yet. */
  get open(): number {
    return this.waiting.size;
  }
}

/** A job stopped at a checkpoint (a newer job replaced it, or one with a higher priority came). */
export class JobStopped extends Error {
  constructor() {
    super("stopped");
  }
}

/** What a job gets from the worker. */
export interface JobControl {
  /** Pause now and then (the worker reads new messages); throws JobStopped if the job must stop. */
  checkpoint(): Promise<void>;
  /** Report the progress (sent at most every `progressMs`, the first one at once). */
  progress(p: JobProgress): void;
}

export interface SchedulerOptions<P, R> {
  /** Channels by priority, highest first; unknown channels come last. */
  priority: string[];
  run: (payload: P, ctl: JobControl, channel: string) => Promise<R>;
  post: (m: FromWorker<R>) => void;
  /** Longest time between two pauses (ms). */
  sliceMs?: number;
  /** Shortest time between two progress messages of a job (ms). */
  progressMs?: number;
  now?: () => number;
  /** Give the event loop a turn (the worker reads its messages). */
  pause?: () => Promise<void>;
}

/** The worker's side: the newest job per channel, one at a time, by priority. */
export class JobScheduler<P, R> {
  private readonly queue = new Map<string, { seq: number; payload: P }>();
  private running: { channel: string; seq: number } | null = null;
  private looping = false;
  private readonly now: () => number;
  private readonly pause: () => Promise<void>;

  constructor(private readonly o: SchedulerOptions<P, R>) {
    this.now = o.now ?? (() => performance.now());
    this.pause = o.pause ?? (() => new Promise((r) => setTimeout(r, 0)));
  }

  /** A new job: it replaces a waiting job of the same channel (and stops a running one at its next checkpoint). */
  submit(channel: string, seq: number, payload: P): void {
    this.queue.set(channel, { seq, payload });
    void this.loop();
  }

  /** Forget the waiting jobs (new game data: the page sends its jobs again). */
  clear(): void {
    this.queue.clear();
  }

  private rank(channel: string): number {
    const i = this.o.priority.indexOf(channel);
    return i < 0 ? this.o.priority.length : i;
  }

  private next(): string | null {
    let best: string | null = null;
    for (const c of this.queue.keys())
      if (best === null || this.rank(c) < this.rank(best)) best = c;
    return best;
  }

  private async loop(): Promise<void> {
    if (this.looping) return;
    this.looping = true;
    try {
      for (let channel = this.next(); channel !== null; channel = this.next()) {
        const job = this.queue.get(channel)!;
        this.queue.delete(channel);
        await this.runJob(channel, job);
      }
    } finally {
      this.looping = false;
      this.running = null;
    }
  }

  private async runJob(channel: string, job: { seq: number; payload: P }): Promise<void> {
    const { seq } = job;
    this.running = { channel, seq };
    const slice = this.o.sliceMs ?? 12;
    const every = this.o.progressMs ?? 40;
    let lastPause = this.now();
    let lastProgress = -Infinity;
    let preempted = false;
    const ctl: JobControl = {
      checkpoint: async () => {
        if (this.now() - lastPause >= slice) {
          await this.pause();
          lastPause = this.now();
        }
        if (this.queue.has(channel)) throw new JobStopped();
        for (const c of this.queue.keys())
          if (this.rank(c) < this.rank(channel)) {
            preempted = true;
            throw new JobStopped();
          }
      },
      progress: (p) => {
        const t = this.now();
        if (t - lastProgress < every) return;
        lastProgress = t;
        this.o.post({ type: "progress", channel, seq, progress: { ...p } });
      },
    };
    try {
      const result = await this.o.run(job.payload, ctl, channel);
      // a newer job of the channel came while the last part ran: this result is old
      if (!this.queue.has(channel)) this.o.post({ type: "result", channel, seq, result });
    } catch (e) {
      if (e instanceof JobStopped) {
        // stopped for a job with a higher priority: run it again later
        if (preempted && !this.queue.has(channel)) this.queue.set(channel, job);
        return;
      }
      if (!this.queue.has(channel))
        this.o.post({ type: "error", channel, seq, message: String((e as Error)?.message || e) });
    }
  }
}
