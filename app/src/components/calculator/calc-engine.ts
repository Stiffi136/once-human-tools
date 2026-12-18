/**
 * The calculation of the calculator worker (calc.worker.ts): the game data of the calculator
 * (weapons, melee weapons, keywords with the formula, mods, armor, cradle, combat deviations, the logic trees),
 * loaded once, and the jobs: the simulation of the build on screen (with the search for the best
 * plan of the switches) and builds of the comparison with their numbers and simulation.
 * No Qwik code and no worker code here, so the logic can be tested.
 */
import { loadArmor, type ArmorData } from "../../lib/armor";
import { BuffEvaluator } from "../../lib/buff-effects";
import type { BuildData } from "../../lib/builds";
import type { JobControl } from "../../lib/calc-jobs";
import { loadCradle, type CradleData } from "../../lib/cradle";
import { loadCalibrations, type CalibrationData } from "../../lib/calibration";
import { loadFood, type FoodData } from "../../lib/food";
import { loadAmmo, type AmmoData } from "../../lib/ammo";
import { loadDeviations, type DeviationData } from "../../lib/deviations";
import { gameText, type Translate } from "../../lib/data";
import { loadKeywords, type KeywordData } from "../../lib/keywords";
import { loadMods, type ModData } from "../../lib/mods";
import { simulateSteps } from "../../lib/simulation";
import { replayOfBuild, type ReplayData } from "../replay/replay-calc";
import {
  loadMeleeWeapons,
  loadWeapons,
  type GetTable,
  type MeleeWeapon,
  type Weapon,
} from "../../lib/weapons";
import { armorContext } from "./armor-view";
import { evaluateBuild, type GameContext } from "./build-calc";
import { buildItemKeys } from "./calc-items";
import { cradleContext } from "./cradle-view";
import { calibContext } from "./calibration-view";
import { foodContext } from "./food-view";
import { enemyContext } from "./enemy-view";
import { loadEnemies, type EnemyData } from "../../lib/enemy-target";
import { ammoContext } from "./ammo-view";
import { deviationContext } from "./deviation-view";
import { modContext } from "./mod-view";
import {
  simOfBuild,
  type BuildEvalSim,
  type SimRunner,
  type SimView,
} from "./sim-calc";

/**
 * A job: "sim": the simulation of a build (the build on screen); "eval": numbers and simulation
 * (comparison); "replay": the event log of one fight of the build (see replay/replay-calc.ts;
 * `random`: one random fight instead of the fight of the result).
 */
export interface CalcPayload {
  kind: "sim" | "eval" | "replay";
  build: BuildData;
  random?: boolean;
}

/** The answer to a job (plain data). */
export interface CalcResult {
  /** "sim": the simulation (null without a weapon or without the keyword data). */
  sim: SimView | null;
  /** "eval": the build with its numbers and simulation (null without a weapon). */
  eval: BuildEvalSim | null;
  /** "replay": the logged fight (null without a weapon or without the keyword data). */
  replay?: ReplayData | null;
}

/**
 * Channels of the calculator, by priority: the build on screen, the replay (the user waits for
 * it in a dialog), build B, build A of the dialog.
 */
export const CALC_CHANNELS = ["main", "replay", "b", "a"] as const;
export type CalcChannel = (typeof CALC_CHANNELS)[number];

/**
 * The game data of the calculator as the loaders read it from the tables (no texts of a language):
 * the base of GameContext, and what the precomputed game context keeps (calc-pack.ts). Parts that
 * could not be read are null.
 */
export interface CalcData {
  weapons: Weapon[];
  melee: MeleeWeapon[] | null;
  keywords: KeywordData | null;
  mods: ModData | null;
  armor: ArmorData | null;
  cradle: CradleData | null;
  deviations: DeviationData | null;
  calib: CalibrationData | null;
  food: FoodData | null;
  enemies: EnemyData | null;
  ammo: AmmoData | null;
}

/** Read the game data of the calculator with the loaders (`ev` reads the trees on `getTable`). */
export async function loadCalcData(
  getTable: GetTable,
  ev: BuffEvaluator,
  /** Cache keys of the deviations' behaviour trees (see deviations.ts). */
  deviationTrees: () => Promise<string[]> = async () => [],
): Promise<CalcData> {
  const weapons = await loadWeapons(getTable);
  if (weapons.length === 0) throw new Error("the game data has no weapons");
  const optional = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
  const [
    melee,
    keywords,
    mods,
    armor,
    cradle,
    deviations,
    calib,
    food,
    enemies,
    ammo,
  ] = await Promise.all([
    optional(loadMeleeWeapons(getTable)),
    optional(loadKeywords(getTable)),
    optional(loadMods(getTable)),
    optional(loadArmor(getTable, ev)),
    optional(loadCradle(getTable, ev)),
    optional(
      deviationTrees().then((keys) => loadDeviations(getTable, ev, keys)),
    ),
    optional(loadCalibrations(getTable, ev)),
    optional(loadFood(getTable, ev)),
    optional(loadEnemies(getTable)),
    optional(loadAmmo(getTable, ev)),
  ]);
  return {
    weapons,
    melee,
    keywords,
    mods,
    armor,
    cradle,
    deviations,
    calib,
    food,
    enemies,
    ammo,
  };
}

/** The game context of the calculator from its data, with the texts of a language. */
export function gameContextOf(
  d: CalcData,
  ev: BuffEvaluator,
  tr: Translate | null,
  getTable: GetTable,
): GameContext {
  const { weapons, melee, keywords, mods, armor, cradle, deviations } = d;
  const { calib, food, enemies, ammo } = d;
  const name = (v: Parameters<typeof gameText>[0]) => gameText(v, tr);
  const traitNames = new Map<string, string>();
  for (const w of weapons)
    if (w.trait) traitNames.set(w.id, name(w.trait.name));
  for (const m of melee ?? [])
    if (m.trait) traitNames.set(m.id, name(m.trait.name));
  return {
    weapons: new Map(weapons.map((w) => [w.id, w])),
    weaponNames: new Map(weapons.map((w) => [w.id, name(w.name)])),
    traitNames,
    keywords: keywords ? { data: keywords, ev, tr, getTable } : null,
    mods: mods ? modContext(mods, ev, tr, keywords) : null,
    armor: armor ? armorContext(armor, tr, keywords) : null,
    cradle: cradle ? cradleContext(cradle, tr, keywords) : null,
    deviation: deviations ? deviationContext(deviations, tr, keywords) : null,
    calibration: calib ? calibContext(calib, tr, keywords) : null,
    food: food ? foodContext(food, tr, keywords) : null,
    enemies: enemies ? enemyContext(enemies, tr) : null,
    ammo: ammo ? ammoContext(ammo, tr, keywords) : null,
    melee: new Map((melee ?? []).map((m) => [m.id, m])),
    meleeNames: new Map((melee ?? []).map((m) => [m.id, name(m.name)])),
    getTable,
  };
}

/** The game data of the calculator from the tables; parts that could not be read are null. */
export async function loadGameContext(
  getTable: GetTable,
  tr: Translate | null,
  /** Cache keys of the deviations' behaviour trees (see deviations.ts). */
  deviationTrees: () => Promise<string[]> = async () => [],
): Promise<GameContext> {
  const ev = new BuffEvaluator(getTable);
  // the deviations' behaviour trees give buffs too: with them a check of a buff that nothing gives
  // turns its effect off (see lib/buff-sources.ts)
  ev.useSourceTrees(deviationTrees);
  const d = await loadCalcData(getTable, ev, deviationTrees);
  return gameContextOf(d, ev, tr, getTable);
}

/** A runner of the simulation that reports its progress and pauses between plans and runs. */
export function stepRunner(ctl: JobControl): SimRunner {
  return async (input, settings) => {
    const steps = simulateSteps(input, settings);
    for (;;) {
      const r = steps.next();
      if (r.done) return r.value;
      ctl.progress(r.value);
      await ctl.checkpoint();
    }
  };
}

/** The last simulations by build (as JSON): back to an earlier setting needs no new run. */
export class SimCache {
  private readonly map = new Map<string, SimView | null>();
  constructor(private readonly size = 24) {}
  get(key: string): SimView | null | undefined {
    const v = this.map.get(key);
    if (v !== undefined) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }
  set(key: string, v: SimView | null): void {
    this.map.delete(key);
    this.map.set(key, v);
    while (this.map.size > this.size)
      this.map.delete(this.map.keys().next().value!);
  }
  clear(): void {
    this.map.clear();
  }
}

/** Run a job with the game data. */
export async function runCalc(
  g: GameContext,
  job: CalcPayload,
  ctl: JobControl,
  cache: SimCache = new SimCache(0),
): Promise<CalcResult> {
  const b = job.build;
  const key = JSON.stringify(b);
  // the trees of the build's items in one round of requests (the precomputed context, calc-pack.ts)
  await g.prefetch?.(buildItemKeys(b, g)).catch(() => {});
  const sim = async (): Promise<SimView | null> => {
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    await ctl.checkpoint();
    ctl.progress({ phase: "calc", done: 0, total: 0 });
    const s = await simOfBuild(g, b, stepRunner(ctl));
    cache.set(key, s);
    return s;
  };
  if (job.kind === "sim") return { sim: await sim(), eval: null };
  if (job.kind === "replay") {
    await ctl.checkpoint();
    ctl.progress({ phase: "calc", done: 0, total: 0 });
    const replay = await replayOfBuild(
      g,
      b,
      !!job.random,
      {
        run: stepRunner(ctl),
        cached: () => cache.get(key),
        store: (v) => cache.set(key, v),
      },
      ctl,
    );
    return { sim: null, eval: null, replay };
  }
  const e = await evaluateBuild(g, b);
  return { sim: null, eval: e ? { ...e, sim: await sim() } : null };
}
