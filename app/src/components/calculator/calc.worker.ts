/// <reference lib="webworker" />
/**
 * Calculation worker of the calculator: it keeps the game data and runs the simulations (with
 * the search for the best plan of the switches, the random runs) and the builds of the
 * comparison off the main thread. The page sends builds as plain data; see calc-engine.ts
 * (the jobs) and lib/calc-jobs.ts (running numbers, stale jobs, checkpoints).
 */
import {
  JobScheduler,
  type FromWorker,
  type ToWorker,
} from "../../lib/calc-jobs";
import {
  cacheKeys,
  resetDataCache,
  tableByKey,
  translator,
} from "../../lib/data";
import { pinStamp } from "../../lib/data-source";
import { BEHAVIOR_PREFIX } from "../../lib/deviations";
import {
  CALC_CHANNELS,
  loadGameContext,
  runCalc,
  SimCache,
  type CalcPayload,
  type CalcResult,
} from "./calc-engine";
import type { GameContext } from "./build-calc";

const post = (m: FromWorker<CalcResult>) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

let stamp = "";
let lang = "";
let game: Promise<GameContext> | null = null;
/** The `game` that has finished loading. */
let loaded: Promise<GameContext> | null = null;
let failNext = "";
const cache = new SimCache();

const scheduler = new JobScheduler<CalcPayload, CalcResult>({
  priority: [...CALC_CHANNELS],
  post,
  run: async (payload, ctl) => {
    if (failNext) {
      const message = failNext;
      failNext = "";
      throw new Error(message);
    }
    if (!game) throw new Error("the worker has no game data");
    const loading = game;
    if (loading !== loaded) ctl.progress({ phase: "load", done: 0, total: 0 });
    const g = await loading;
    loaded = loading;
    return runCalc(g, payload, ctl, cache);
  },
});

self.onmessage = (ev: MessageEvent<ToWorker<CalcPayload>>) => {
  const m = ev.data;
  if (m.type === "init") {
    if (m.stamp !== stamp) {
      // a new version of the game data: the same source as the page (own data or the snapshot)
      pinStamp(m.stamp);
      resetDataCache();
    }
    if (m.stamp !== stamp || m.lang !== lang || !game) {
      stamp = m.stamp;
      lang = m.lang;
      cache.clear();
      game = translator(lang)
        .catch(() => null)
        .then((tr) =>
          loadGameContext(tableByKey, tr, () => cacheKeys(BEHAVIOR_PREFIX)),
        );
      game.catch(() => {}); // the jobs report it
    }
  } else if (m.type === "job") scheduler.submit(m.channel, m.seq, m.payload);
  else if (m.type === "fail-next") failNext = m.message;
};
