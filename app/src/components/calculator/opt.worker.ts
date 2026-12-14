/// <reference lib="webworker" />
/**
 * A worker of the build optimizer (see opt-client.ts, the pool, and optimizer-engine.ts): it keeps
 * its own copy of the game data and rates builds of a search. Messages are handled one after the
 * other; the page splits each list of builds over the workers of the pool.
 */
import {
  cacheKeys,
  resetDataCache,
  tableByKey,
  translator,
} from "../../lib/data";
import { pinStamp } from "../../lib/data-source";
import { BEHAVIOR_PREFIX } from "../../lib/deviations";
import type { GameContext } from "./build-calc";
import { loadGameContext } from "./calc-engine";
import { OptEngine } from "./optimizer-engine";
import type { FromOptWorker, ToOptWorker } from "./opt-client";

const post = (m: FromOptWorker) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

let stamp = "";
let lang = "";
let game: Promise<GameContext> | null = null;
let engine: { run: number; e: Promise<OptEngine> } | null = null;
let chain: Promise<unknown> = Promise.resolve();

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function handle(m: ToOptWorker): Promise<void> {
  if (m.type === "init") {
    if (m.stamp !== stamp) {
      pinStamp(m.stamp);
      resetDataCache();
    }
    if (m.stamp !== stamp || m.lang !== lang || !game) {
      stamp = m.stamp;
      lang = m.lang;
      engine = null;
      game = translator(lang)
        .catch(() => null)
        .then((tr) =>
          loadGameContext(tableByKey, tr, () => cacheKeys(BEHAVIOR_PREFIX)),
        );
      game.catch(() => {});
    }
    return;
  }
  if (!game) throw new Error("the worker has no game data");
  if (m.type === "setup") {
    try {
      const g = await game;
      const e = OptEngine.create(g, m.build, m.settings, m.inventory);
      engine = { run: m.run, e };
      const x = await e;
      post({ type: "setup", run: m.run, space: x.space });
    } catch (err) {
      post({ type: "setup", run: m.run, error: message(err) });
    }
    return;
  }
  const e = engine?.run === m.run ? await engine.e.catch(() => null) : null;
  if (!e) {
    post({ type: "error", run: m.run, seq: m.seq, error: "no-setup" });
    return;
  }
  try {
    if (m.type === "score")
      post({
        type: "score",
        run: m.run,
        seq: m.seq,
        scores: await e.score(m.genomes, m.level),
      });
    else
      post({
        type: "detail",
        run: m.run,
        seq: m.seq,
        detail: await e.detail(m.genome),
      });
  } catch (err) {
    post({ type: "error", run: m.run, seq: m.seq, error: message(err) });
  }
}

self.onmessage = (ev: MessageEvent<ToOptWorker>) => {
  chain = chain.then(() => handle(ev.data)).catch(() => {});
};
