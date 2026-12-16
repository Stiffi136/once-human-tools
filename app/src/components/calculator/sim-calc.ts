/**
 * The combat simulation of a build: which buffs run as logic trees (weapon trait, mod,
 * armor, hide, cradle and deviation trait effects), the damage model input without the effects that the trees run, and the
 * list of the effects with their status (simulated, average, not modelled).
 * No Qwik code here, so the logic can be tested.
 */
import {
  defaultSetting,
  effectValue,
  type AttrEffect,
  type BuffEvaluator,
} from "../../lib/buff-effects";
import {
  secondaryModSlot,
  type BuildData,
  type SimSettingsState,
} from "../../lib/builds";
import { gameText, tableByKey } from "../../lib/data";
import {
  bucketOf,
  bucketOfBase,
  modDetails,
  statusOfBucket,
  type BucketValue,
} from "../../lib/mods";
import { anyStatusShare, type TargetStatus } from "../../lib/target";
import {
  analyzeBuff,
  buffKey,
  DEVIATION_SUMMON,
  killOf,
  loadSimProgram,
  staticLimits,
  type AttackInfo,
  type SimProgram,
  type TreeSupport,
} from "../../lib/sim-tree";
import { computeDamage, type DamageInput } from "../../lib/damage";
import { keywordBonusesOf } from "../../lib/keywords";
import {
  changeFraction,
  cleanPlan,
  DEFAULT_SIM_SETTINGS,
  simulate,
  MELEE_HEAVY_INTERVAL,
  type ArmKey,
  type SimArm,
  type SimLoadout,
  type SimMeleeArm,
  type SimInput,
  type SimResult,
  type SimRoot,
  type SimSettings,
  type SimTrack,
  type SimWatch,
  type EffectStat,
} from "../../lib/simulation";
import type { GetTable, MeleeWeapon, Weapon } from "../../lib/weapons";
import { PSI_INTENSITY } from "../../lib/armor";
import { computeArmor, type ArmorResult, type ArmorView } from "./armor-view";
import {
  computeCradle,
  type CradleResult,
  type CradleView,
} from "./cradle-view";
import {
  computeDeviation,
  OWN_KEY,
  type DeviationResult,
  type DeviationView,
} from "./deviation-view";
import {
  computeBuild,
  resolveScenario,
  traitViewOf,
  typedNumber,
  type BuildEval,
  type GameContext,
  type KeywordContext,
  type TraitView,
} from "./build-calc";
import { calibratedWeapon, type CalibratedWeapon } from "../../lib/calibration";
import { withAmmo } from "../../lib/ammo";
import {
  scenarioDecides,
  scenarioOf,
  scenarioRule,
  traitBuffsOf,
} from "../../lib/scenario";
import { killCheck, meleeInput, simKillOf } from "./kill-calc";
import { computeFood, type FoodResult, type FoodView } from "./food-view";
import { simEnemyOf, type EnemyData } from "../../lib/enemy-target";
import {
  classifyFeatureEffects,
  featureInfoKey,
  featureSources,
  type FeatureMode,
} from "./feature-modes";
import {
  customValue,
  isModelEffect,
  slotView,
  type ModContext,
  type SlotView,
} from "./mod-view";

/** Status of an effect in the simulation. */
export type SimStatus =
  | "simulated"
  | "partial"
  | "average"
  | "scenario"
  | "missing";

export interface SimEffect {
  source:
    | "trait"
    | "keyword"
    | "mod"
    | "armor"
    | "cradle"
    | "deviation"
    | "food"
    | "calibration";
  name: string;
  /** Bound to the weapon (trait, weapon mod). */
  bound?: boolean;
  /** Weapon of the loadout it belongs to (secondary, melee); missing: the main weapon or the armor. */
  arm?: ArmKey;
  status: SimStatus;
  /** What is not simulated: node types, "kill", "state", "chance". */
  notes: string[];
}

/**
 * How the calculator counts an effect (see docs/research.md, "Simulated effects and assumptions"):
 * "simulated": the simulation runs it from the logic tree (triggers, stacks, duration, course);
 * "scenario": the combat scenario of the build decides it (player HP, stamina, airborne, height,
 * hits from behind: see lib/scenario.ts), on, off or with a share, without an uptime of its own;
 * "assumed": the simulation cannot decide it (a kill, sanity, a tree it cannot run): it counts
 * with the user's stacks and uptime; "static": always on.
 */
export type EffectMode = "simulated" | "scenario" | "assumed" | "static";

/**
 * Conditions that the fight itself does not have (no height difference, no direction of the hits,
 * no HP scaling in the interpreter, no shield, no stamina): an effect with one of them is never
 * "simulated", the scenario gives its share (see lib/scenario.ts).
 */
const NOT_IN_FIGHT = new Set([
  "height",
  "behind",
  "hpLow",
  "shield",
  "shieldStacks",
  "stamina",
  "staminaLost",
]);

/**
 * The events of a simulated effect (EffectStat): activations, stacks and value at the start,
 * activations on the last bullet, last bullets of the fight, used-up activations, mean life.
 * `eventBound` tells that the effect is bound to a shot or hit: show the events, not "% active"
 * (see isEventBound in simulation.ts).
 */
export type EffectEventInfo = Partial<
  Pick<
    EffectStat,
    | "activations"
    | "startStacks"
    | "startValue"
    | "onLastBullet"
    | "lastBullets"
    | "consumed"
    | "lifetime"
    | "eventBound"
  >
>;

/** The events of an effect that is only active while the target has a status: scaled by the share. */
const gateEvents = <T extends EffectEventInfo>(x: T, share: number): T =>
  x.activations === undefined
    ? x
    : {
        ...x,
        activations: x.activations * share,
        onLastBullet: (x.onLastBullet ?? 0) * share,
        consumed: (x.consumed ?? 0) * share,
      };

/**
 * The effect has the condition "on a shot" (shoot_once_checker): it holds for one shot, so its
 * watch is tagged `shot` and the result shows its activations (SimWatch.shot).
 */
const shotTag = (e: AttrEffect): { shot?: true } =>
  e.conditions.some((c) => c.id === "shoot_once_checker") ? { shot: true } : {};

/** An effect in the result of a simulation: its mode and, if simulated, its activity. */
export interface EffectInfo extends EffectEventInfo {
  mode: EffectMode;
  /** Simulated: share of the fight with the effect active (0..1). */
  active?: number;
  /** Simulated: mean stacks while active. */
  stacks?: number;
  /** Simulated: mean value over the fight (fraction). */
  value?: number;
}

/** An effect of a weapon's features in the result of a simulation: its mode and its activity. */
export interface FeatureInfo extends EffectEventInfo {
  mode: FeatureMode;
  /** Share of the fight with the effect active (0..1). */
  active?: number;
  /** Mean stacks while active. */
  stacks?: number;
  /** Mean value over the fight (fraction). */
  value?: number;
}

/**
 * Key of a mod effect in EffectInfo maps ("mod:helmet:core:0"); the weapon mod of the secondary
 * weapon has the prefix "mod2" ("mod2:weapon:core:0").
 */
export const modEffectKey = (
  slot: string,
  key: string,
  prefix: string = MAIN_MODS,
): string => `${prefix}:${slot}:${key}`;
export const MAIN_MODS = "mod";
export const SECONDARY_MODS = "mod2";
/** Key of an armor effect ("armor:hide:mask:0"); cradle effects use their own key ("cradle:…"). */
export const armorEffectKey = (key: string): string => `armor:${key}`;

/** Everything the simulation of a build needs (plain data, serializable). */
export interface SimPlan {
  input: SimInput;
  effects: SimEffect[];
  /** Names of the tracked buffs by key ("kw" = the keyword). */
  trackNames: Record<string, string>;
  /** Mode of every effect of the calculator by key (modEffectKey, armorEffectKey, cradle key). */
  modes: Record<string, EffectMode>;
  /** Effects that the scenario decides: their share (0..1) by key (missing in older plans: none). */
  shares?: Record<string, number>;
  /** Effects whose stacks the scenario decides (Crescent: the shield): the stacks by key. */
  scenarioStacks?: Record<string, number>;
  /**
   * Effects against a status of the target ("vs.mark", "vs.mark.critRate"): the status by key.
   * Their bucket counts only while the target has it; the result shows the share of the fight.
   */
  statusGate?: Record<string, string>;
  /** Roots bound to the weapon (its trait and its weapon mod): they run while it is in hand. */
  boundRoots: SimRoot[];
  /**
   * Effects of the weapon traits that the simulation follows (the weapon features, see
   * feature-modes.ts): their mode by key (featureInfoKey). Missing in older plans: none.
   */
  features?: Record<string, FeatureMode>;
  /** Names of the buffs of the program by id (for the switches of the result). */
  buffNames: Record<string, string>;
  /** Names of the weapons of the loadout (only with a secondary or melee weapon). */
  armNames: Partial<Record<ArmKey, string>>;
  /** Buffs that a kill can cast (melee kill switch): the effect they belong to and their changes. */
  killInfo: Record<string, KillBuffInfo>;
}

/** A buff that a kill casts: the name of its effect (trait, mod, armor) and its own changes. */
export interface KillBuffInfo {
  name: string;
  /** Changes of its entry flow (bucket, fraction: 0.3 = +30 %). */
  effects: { bucket: string; value: number }[];
}

/** The combat deviation of a build for the simulation (view: its effects; result: target, own hits). */
export type SimDeviation = {
  view: DeviationView | null;
  result: DeviationResult;
} | null;

/** Food and drinks of a build for the simulation (see food-view.ts computeFood). */
export type SimFood = { view: FoodView; result: FoodResult } | null;

/** Options of a simulation plan. */
export interface SimPlanOptions {
  /** The fight has weapon switches (the trees' switch checkers are simulated). */
  switching?: boolean;
  /** Prefix of the mod effect keys (SECONDARY_MODS for the secondary weapon). */
  modPrefix?: string;
  /** The combat deviation (missing: none). */
  deviation?: SimDeviation;
  /** Food and drinks (missing: none). */
  food?: SimFood;
  /** The kills of the fight (the melee kill switch, see killOf; missing: the target does not die). */
  kills?: AttackInfo[];
}

export interface SimContext {
  keywords: KeywordContext;
  mods: ModContext | null;
  getTable?: GetTable;
  /** Buff of a deviation trait (deviation_quality_data buff_id), 0 if unknown. */
  deviationTraitBuff?: (id: string) => number;
  /**
   * The program of a set of roots (missing: one program per set of roots, kept for the page). The
   * build optimizer passes a shared program that grows (sharedPrograms): thousands of builds.
   */
  program?: ProgramSource;
  /** Leave out the names of all buffs of the program (SimPlan.buffNames; the optimizer needs none). */
  lean?: boolean;
  /** The enemies of the game data: the HP and phases of a target enemy (missing: the dummy). */
  enemies?: EnemyData | null;
}

/** A program with the trees of the roots (and of what they cast). */
export type ProgramSource = (
  roots: SimRoot[],
  keywordBuffs: Map<number, string>,
) => Promise<SimProgram>;

type Rows = Record<string, Record<string, unknown>>;

/** Settings of a build as numbers (empty fields: defaults; weakspot rate: the build's value). */
export function simSettingsOf(b: BuildData): SimSettings {
  const s: SimSettingsState = b.sim;
  const n = (x: string, d: number) => {
    const v = typedNumber(x);
    return x.trim() && Number.isFinite(v) ? v : d;
  };
  return {
    duration: Math.min(
      600,
      Math.max(5, n(s.duration, DEFAULT_SIM_SETTINGS.duration)),
    ),
    // the combat scenario's hit rate (it was a setting of the simulation before)
    hitRate: scenarioOf(b.scenario).hitRate,
    weakspotRate: Math.min(
      1,
      Math.max(
        0,
        n(s.weakspotRate, typedNumber(b.bonuses.weakspotHitRate)) / 100,
      ),
    ),
    mode: s.mode,
    runs: Math.min(
      500,
      Math.max(1, Math.round(n(s.runs, DEFAULT_SIM_SETTINGS.runs))),
    ),
    seed: 1,
  };
}

/** A program per evaluator and set of roots (the trees are the same for every build). */
const programs = new WeakMap<BuffEvaluator, Map<string, Promise<SimProgram>>>();

async function programOf(
  ev: BuffEvaluator,
  roots: SimRoot[],
  keywordBuffs: Map<number, string>,
  getTable: GetTable,
  keep = true,
): Promise<SimProgram> {
  let m = programs.get(ev);
  if (!m) programs.set(ev, (m = new Map()));
  const key = roots.map((r) => buffKey(r.buffId, r.level)).join(",");
  let p = keep ? m.get(key) : undefined;
  if (!p) {
    p = (async () => {
      const props = ((await getTable("data/char_property_data").catch(
        () => ({}),
      )) ?? {}) as Rows;
      const init = (attr: string) => {
        const v = props[attr]?.init_val;
        return typeof v === "number" ? v : 0;
      };
      return loadSimProgram(ev, roots, keywordBuffs, init);
    })();
    if (keep) m.set(key, p);
  }
  return p;
}

/**
 * One program that grows with the roots it is asked for: a root that it has holds its closure
 * already (loadSimProgram reads the closure of every root). A superset of the trees is the same for
 * the simulation (it starts the roots of SimInput only), so every build can use it.
 */
export function sharedPrograms(
  ev: BuffEvaluator,
  getTable: GetTable,
): ProgramSource {
  const shared: SimProgram = { buffs: {}, attrInit: {} };
  let queue: Promise<unknown> = Promise.resolve();
  return (roots, keywordBuffs) => {
    const run = queue.then(async () => {
      const missing = roots.filter(
        (r) => !shared.buffs[buffKey(r.buffId, r.level)],
      );
      if (missing.length) {
        const p = await programOf(ev, missing, keywordBuffs, getTable, false);
        Object.assign(shared.buffs, p.buffs);
        Object.assign(shared.attrInit, p.attrInit);
      }
      return shared;
    });
    queue = run.catch(() => {});
    return run;
  };
}

/**
 * The analysis of a weapon trait's tree as the simulation runs it (null: the trait has no tree):
 * for the weapon features of the calculator (feature-view.ts). `switching`: the fight has weapon
 * switches; `kills`: the kills of the melee kill switch.
 */
export async function traitSupportOf(
  c: Pick<SimContext, "keywords" | "getTable">,
  buffId: number,
  opts: {
    switching?: boolean;
    kills?: AttackInfo[];
    /** The keyword buffs that the fight procs (the plan of a gun: its keyword; melee: none). */
    procs?: number[];
  } = {},
): Promise<TreeSupport | null> {
  const keywordBuffs = new Map<number, string>(
    c.keywords.data.list.map((k) => [k.buffId, k.spec.id]),
  );
  const procs = opts.procs ?? [];
  const roots = [
    { buffId, level: 1 },
    ...procs.map((id) => ({ buffId: id, level: 1 })),
  ];
  const program = await programOf(
    c.keywords.ev,
    roots,
    keywordBuffs,
    c.getTable ?? tableByKey,
  );
  const key = buffKey(buffId, 1);
  return program.buffs[key]?.tree
    ? analyzeBuff(program, key, {
        switching: opts.switching,
        kills: opts.kills,
        procs,
      })
    : null;
}

/** A root runs completely, partly (some branches are not run) or not at all. */
/** What the runtime cannot do in a tree: unknown nodes, checkers that never hold because it does not know them. */
const blockedOf = (s: TreeSupport): string[] => [
  ...s.unsupported,
  ...s.never.filter(
    (x) => x.startsWith("checker:") || x.startsWith("property:"),
  ),
];

function statusOf(s: TreeSupport): SimStatus {
  return blockedOf(s).length ? "partial" : "simulated";
}

const notesOf = (s: TreeSupport): string[] => [...s.unsupported, ...s.never];

/** Buff ids of the closure of a root (to tell its effects from linked ones). */
const idsOf = (s: TreeSupport): Set<number> =>
  new Set(s.buffs.map((k) => Number(k.split(":")[0])));

const sourceBuff = (source: string | undefined): number =>
  Number((source ?? "").split(":")[0]) || 0;

/** An effect that the average model counts with a condition, a duration, stacks or a course. */
const conditional = (e: {
  conditions: unknown[];
  duration: number;
  perStack: number;
  course?: unknown[];
}) =>
  e.conditions.length > 0 ||
  e.duration > 0 ||
  e.perStack !== 0 ||
  !!e.course?.length;

/** The logic tree of a buff puts rounds into the magazine (NodeAddAmmunition). */
async function addsAmmunition(
  ev: BuffEvaluator,
  buffId: number,
  level: number,
): Promise<boolean> {
  const t = await ev.treeOf(buffId, level).catch(() => null);
  return (
    !!t &&
    Object.values(t.nodes).some((n) =>
      JSON.stringify(n).includes('"NodeAddAmmunition"'),
    )
  );
}

/** A buff whose tree does nothing (only its entry node, no outputs): a mark that other trees check. */
async function isMarker(
  ev: BuffEvaluator,
  buffId: number,
  level: number,
): Promise<boolean> {
  const t = await ev.treeOf(buffId, level).catch(() => null);
  if (!t) return false;
  return Object.values(t.nodes).every((n) => {
    const x = n as {
      effect_params?: { type?: string };
      event_action?: Record<string, number[]>;
    };
    return (
      x.effect_params?.type === "NodeBuffNone" &&
      Object.values(x.event_action ?? {}).every((o) => !o.length)
    );
  });
}

/** "buff:node" of the changes of an effect. */
const sourcesOf = (e: AttrEffect): string[] =>
  e.sources ?? (e.source ? [e.source] : []);

/** Item number of a weapon's tier (the trees' item checks, `check_weapon_no`); undefined: not known. */
const itemNoOf = (w: Pick<Weapon, "tiers">, tier: number): number | undefined =>
  Number((w.tiers.find((t) => t.tier === tier) ?? w.tiers[0])?.itemId) ||
  undefined;

/**
 * The simulation plan of a build: the roots, the static input without the simulated effects,
 * the tracked buffs and the list of effects.
 */
export async function simPlan(
  c: SimContext,
  w: Weapon,
  b: BuildData,
  tv: TraitView | null,
  views: (SlotView | null)[],
  armor: { view: ArmorView; result: ArmorResult } | null,
  cradle: { view: CradleView; result: CradleResult } | null = null,
  opts: SimPlanOptions = {},
): Promise<SimPlan> {
  const getTable = c.getTable ?? tableByKey;
  // the scenario of this weapon's plan (its trait decides checks of weapon trait buffs)
  const sc = scenarioOf(
    b.scenario,
    undefined,
    traitBuffsOf(w),
    undefined,
    b.target?.enemyClass,
  );
  // the trees follow the weapon switch state in a fight with switches, and when a deviation skill draws
  // the weapon again (SimSkill.redraw, e.g. Butterfly Swarm: Reverb of SN700 - Finale ends there)
  const switching =
    !!opts.switching ||
    !!opts.deviation?.result.skills.some((x) => x.redraw !== undefined);
  // an enemy of the game data: its HP, immunity phases, the kill (lib/enemy-target.ts)
  const foe = simEnemyOf(c.enemies, b.target);
  const kills = opts.kills ?? [];
  const prefix = opts.modPrefix ?? MAIN_MODS;
  const kwData = c.keywords.data;
  const keywordBuffs = new Map<number, string>(
    kwData.list.map((k) => [k.buffId, k.spec.id]),
  );
  const effects: SimEffect[] = [];

  // ---- roots: weapon trait, mod entries with a buff, armor buffs
  type Candidate = {
    root: SimRoot;
    source: SimEffect["source"];
    name: string;
    skip: () => boolean;
    /** Bound to the weapon (trait, weapon mod). */
    bound?: boolean;
  };
  const candidates: Candidate[] = [];
  /** Roots that run only for their rounds (NodeAddAmmunition), without an effect of the damage model. */
  const ammoRoots = new Set<SimRoot>();
  /** Buffs of the build with an empty tree (marks that other trees check): on the player from the start. */
  const markerRoots: SimRoot[] = [];
  if (w.trait?.buffId) {
    candidates.push({
      root: { buffId: w.trait.buffId, level: 1 },
      source: "trait",
      name: tv?.traitName ?? w.trait.code,
      skip: () => false,
      bound: true,
    });
  }
  // mods: entries with a buff (core effects, a few sub-attributes, shiny effects)
  const modEntries: {
    slot: string;
    key: string;
    root: SimRoot;
    view: SlotView;
  }[] = [];
  if (c.mods) {
    for (const v of views) {
      if (!v) continue;
      const s = b.mods.find((x) => x.slot === v.slot);
      const mod = c.mods.byCode.get(v.code);
      if (!s || !mod) continue;
      const d = modDetails(c.mods.data, mod, s.level, v.shiny);
      const entries: [string, typeof d.core][] = [
        ["core", d.core],
        ...d.subs.map((e, i) => [`sub${i}`, e] as [string, typeof d.core]),
        ["shiny", d.shiny],
      ];
      for (const [key, e] of entries) {
        if (!e?.buffId || e.attrs.length) continue;
        const ev = v.entries.find((x) => x.key === key);
        if (!ev || !ev.effects.some((x) => isModelEffect(x) && conditional(x)))
          continue;
        // effects the user switched off stay off
        const anyOn = ev.effects.some((x) => s.effects[x.key]?.on !== false);
        const root = { buffId: e.buffId, level: e.level };
        modEntries.push({ slot: v.slot, key, root, view: v });
        candidates.push({
          root,
          source: "mod",
          name: ev.title || v.name,
          skip: () => !anyOn,
          bound: v.slot === "weapon",
        });
      }
    }
  }
  // armor: set bonuses and part effects with a buff
  const armorEntries: { source: string; root: SimRoot }[] = [];
  if (armor) {
    const [suits, skills] = (await Promise.all(
      ["data/suit_data", "data/passive_skill_data"].map((n) =>
        getTable(n).catch(() => ({})),
      ),
    )) as Rows[];
    for (const set of armor.view.sets) {
      const s = suits[String(set.id)];
      const need = (s?.affix_need_num_list as number[] | undefined) ?? [];
      const buffs = (s?.buff_info_list as number[][] | undefined) ?? [];
      for (const bonus of set.bonuses) {
        if (!bonus.active) continue;
        const i = need.findIndex(
          (p, j) => p === bonus.pieces && (buffs[j]?.[0] ?? 0) > 0,
        );
        if (i < 0) continue;
        const [buffId, level = 1] = buffs[i];
        // a bonus without an effect of the damage model runs when its tree puts rounds into the
        // magazine (Renegade Set (4): extra rounds after a reload)
        const ammo =
          !bonus.effects.some((x) => x.inModel && conditional(x.effect)) &&
          (await addsAmmunition(c.keywords.ev, buffId, level || 1));
        if (
          !ammo &&
          !bonus.effects.some((x) => x.inModel && conditional(x.effect))
        ) {
          // a bonus whose buff only marks the pieces (an empty tree, Gravity Tide Set (4)): on
          // the player, so that the trees of the other bonuses find it
          if (await isMarker(c.keywords.ev, buffId, level || 1))
            markerRoots.push({ buffId, level: level || 1 });
          continue;
        }
        // one root object: the modes and the closure of the root are kept by it
        const root = { buffId, level: level || 1 };
        if (ammo) ammoRoots.add(root);
        armorEntries.push({ source: bonus.source, root });
        candidates.push({
          root,
          source: "armor",
          name: `${set.name} (${bonus.pieces})`,
          skip: () =>
            bonus.effects.length > 0 &&
            bonus.effects.every((x) => !x.setting.on),
        });
      }
    }
    for (const p of armor.view.parts) {
      if (
        !p?.skill ||
        !p.skill.effects.some((x) => x.inModel && conditional(x.effect))
      )
        continue;
      const part = await partSkill(getTable, p.id, skills);
      if (!part) continue;
      const root = { buffId: part, level: 1 };
      armorEntries.push({ source: p.skill.source, root });
      candidates.push({
        root,
        source: "armor",
        name: p.skill.name || p.name,
        skip: () => p.skill!.effects.every((x) => !x.setting.on),
      });
    }
    // hides in the parts
    for (const p of armor.view.parts) {
      const h = p?.hide;
      if (
        !h?.buffId ||
        !h.effects.some((x) => x.inModel && conditional(x.effect))
      )
        continue;
      const root = { buffId: h.buffId, level: 1 };
      armorEntries.push({ source: h.source, root });
      candidates.push({
        root,
        source: "armor",
        name: `${h.name} (${p!.name})`,
        skip: () => h.effects.every((x) => !x.setting.on),
      });
    }
    // set bonuses of the hide families
    for (const h of armor.view.hideSets) {
      if (
        !h.active ||
        !h.buffId ||
        !h.effects.some((x) => x.inModel && conditional(x.effect))
      )
        continue;
      const root = { buffId: h.buffId, level: 1 };
      armorEntries.push({ source: h.source, root });
      candidates.push({
        root,
        source: "armor",
        name: `${h.name} (${h.family})`,
        skip: () => h.effects.every((x) => !x.setting.on),
      });
    }
  }
  // cradle overrides
  const cradleEntries: { source: string; root: SimRoot }[] = [];
  if (cradle) {
    for (const s of cradle.view.slots) {
      if (
        !s ||
        s.duplicate ||
        !s.buffId ||
        !s.effects.some(
          (x) => x.inModel && !x.otherWeapon && conditional(x.effect),
        )
      )
        continue;
      const root = { buffId: s.buffId, level: 1 };
      cradleEntries.push({ source: s.source, root });
      candidates.push({
        root,
        source: "cradle",
        name: s.name,
        skip: () => s.effects.every((x) => !x.setting.on || x.otherWeapon),
      });
    }
  }

  // food and drinks: like the cradle (common to all weapons)
  const food = opts.food ?? null;
  const foodEntries: { source: string; root: SimRoot }[] = [];
  if (food) {
    for (const s of food.view.slots) {
      if (
        !s.buffId ||
        !s.effects.some((x) => x.inModel && conditional(x.effect))
      )
        continue;
      const root = { buffId: s.buffId, level: 1 };
      foodEntries.push({ source: s.source, root });
      candidates.push({
        root,
        source: "food",
        name: s.name,
        skip: () => s.effects.every((x) => !x.setting.on),
      });
    }
  }

  // traits of the combat deviation with a buff on the player (the skill's debuff runs in the
  // deviation's own trees: the simulation counts it with the user's uptime)
  const devView = opts.deviation?.view ?? null;
  const devEntries: { source: string; root: SimRoot }[] = [];
  // a skill that needs Deviant Power: the traits whose trees give it run too (NodeBuffDeviationContainment)
  const usesPower = !!opts.deviation?.result.skills.some((x) => x.energy);
  if (devView) {
    for (const tv of devView.traits) {
      const buffId = c.deviationTraitBuff?.(tv.id) ?? 0;
      if (
        !buffId ||
        (!tv.effects.some(
          (x) => x.inModel && !x.targetKey && conditional(x.effect),
        ) &&
          !(usesPower && tv.power))
      )
        continue;
      const root = { buffId, level: 1 };
      devEntries.push({ source: tv.source, root });
      candidates.push({
        root,
        source: "deviation",
        name: tv.name,
        // a trait that only gives Deviant Power has no effect to switch off
        skip: () =>
          tv.effects.length > 0 && tv.effects.every((x) => !x.setting.on),
      });
    }
  }

  // the style of the weapon's calibration (Frugal Style: after a miss a round back and Attack on
  // the next hit): its tree runs with the weapon (bound to it)
  const calibStyle = (w as CalibratedWeapon).calibStyle;
  const calibRoot =
    calibStyle &&
    calibStyle.effects.some((x) => x.inModel && conditional(x.effect))
      ? { buffId: calibStyle.buffId, level: calibStyle.level }
      : null;
  if (calibStyle && calibRoot)
    candidates.push({
      root: calibRoot,
      source: "calibration",
      name:
        gameText(calibStyle.name, c.keywords.tr) || String(calibStyle.buffId),
      skip: () => calibStyle.effects.every((x) => !x.setting.on),
      bound: true,
    });

  // buffs of active effects that cap an attribute (NodeLimitAttr), also the static ones
  const limitRoots = await limitRootsOf(getTable, c, b, views, armor, cradle);
  // the weapon's keyword: the program holds its branches behind checks of the build's buffs
  // (weapon mods: Shoot Out when Fast Gunner triggers), which each proc runs
  const procs = w.trait?.keywordBuffId ? [w.trait.keywordBuffId] : [];
  const allRoots = [
    ...candidates.map((x) => x.root),
    ...limitRoots,
    ...markerRoots,
    ...procs.map((buffId) => ({ buffId, level: 1 })),
  ];
  const program = c.program
    ? await c.program(allRoots, keywordBuffs)
    : await programOf(c.keywords.ev, allRoots, keywordBuffs, getTable);

  // ---- which roots run: every root, as the weapon trait, in part when the runtime cannot do some of
  // its nodes (what follows them is an assumption: TreeSupport.assumed)
  const roots: SimRoot[] = [];
  // the entry of each root that runs in the effect list (not the trait)
  const listed = new Map<SimRoot, SimEffect>();
  // the entry of every root in the effect list (not the trait): the scenario may decide all of it
  const entryOf = new Map<SimRoot, SimEffect>();
  let traitSupport: TreeSupport | null = null;
  for (const cand of candidates) {
    const support = analyzeBuff(
      program,
      buffKey(cand.root.buffId, cand.root.level),
      { switching, kills, procs, targetHp: !!foe },
    );
    const runs =
      cand.source === "trait"
        ? !!program.buffs[buffKey(cand.root.buffId, 1)]?.tree
        : !cand.skip();
    if (cand.source === "trait") traitSupport = support;
    if (runs) {
      roots.push(cand.root);
      const eff: SimEffect = {
        source: cand.source,
        name: cand.name,
        status: statusOf(support),
        notes: notesOf(support),
        ...(cand.bound ? { bound: true } : {}),
      };
      effects.push(eff);
      if (cand.source !== "trait") {
        listed.set(cand.root, eff);
        entryOf.set(cand.root, eff);
      }
    } else {
      const eff: SimEffect = {
        source: cand.source,
        name: cand.name,
        status: cand.skip() ? "missing" : "average",
        notes: cand.skip() ? ["off"] : notesOf(support),
        ...(cand.bound ? { bound: true } : {}),
      };
      effects.push(eff);
      if (cand.source !== "trait" && !cand.skip()) entryOf.set(cand.root, eff);
    }
  }

  // the marks of the build run with the roots (empty trees: they only exist on the player)
  roots.push(...markerRoots);

  // ---- every effect of the calculator: simulated (the trees decide) or an assumption (uptime)
  const traitRuns = roots.some((r) => r.buffId === w.trait?.buffId);
  const tvStatic: TraitView | null =
    tv && traitRuns ? { ...tv, bonuses: [] } : tv;
  // closure and assumed changes of the roots that run
  const closureOf = new Map<SimRoot, Set<number>>();
  const assumed = new Set<string>();
  for (const r of roots) {
    const sup = analyzeBuff(program, buffKey(r.buffId, r.level), {
      switching,
      kills,
      procs,
      targetHp: !!foe,
    });
    closureOf.set(r, idsOf(sup));
    for (const a of sup.assumed) assumed.add(a);
  }
  const muted = new Set<string>();
  const watch: SimWatch[] = [];
  const simulatedRoots = new Set<SimRoot>();
  const modes: Record<string, EffectMode> = {};
  const shares: Record<string, number> = {};
  const scenarioStacks: Record<string, number> = {};
  const statusGate: Record<string, string> = {};
  /** Mode of an effect that the simulation does not run: the scenario, an assumption or static. */
  const staticMode = (key: string, e: AttrEffect): EffectMode => {
    if (scenarioDecides(e, sc)) {
      const r = scenarioRule(e, sc)!;
      shares[key] = r.share;
      if (r.stacks !== undefined)
        scenarioStacks[key] = Math.min(e.maxStacks, r.stacks);
      return "scenario";
    }
    return conditional(e) ? "assumed" : "static";
  };
  /**
   * Mode of one effect (`root`: the buff of its entry, null without one). Simulated: the root
   * runs and every change of the effect is in its closure on a path the simulation can decide;
   * the static values leave it out, "off" mutes it in the simulation. Else determined by the
   * scenario, an assumption (with a condition) or a static value: the static values count it with
   * the user's setting (or the scenario's share), and the simulation mutes it (no double count).
   * Returns whether the static values count it.
   */
  /** The modes of the conditional effects of each root (for the status of its entry). */
  const rootModes = new Map<SimRoot, EffectMode[]>();
  const classify = (
    key: string,
    e: AttrEffect,
    root: SimRoot | null,
    on: boolean,
  ): boolean => {
    const counted = classifyOne(key, e, root, on);
    if (root && conditional(e))
      rootModes.set(root, [...(rootModes.get(root) ?? []), modes[key]]);
    return counted;
  };
  const classifyOne = (
    key: string,
    e: AttrEffect,
    root: SimRoot | null,
    on: boolean,
  ): boolean => {
    const sources = sourcesOf(e);
    const ids = root ? closureOf.get(root) : undefined;
    const st = statusOfBucket(e.bucket);
    if (st) statusGate[key] = st;
    // a status on the player that no item of the build gives (Drifter Gauntlets without Dual Fury):
    // off by the scenario, also where the root runs
    const offSelf =
      e.conditions.some((c) => c.id === "selfStatus") &&
      scenarioRule(e, sc)?.share === 0;
    const simulated =
      !offSelf &&
      !!ids &&
      sources.length > 0 &&
      // (stacks of the time in the air: the fight has no phases in the air, the scenario's share)
      !e.conditions.some((c) => NOT_IN_FIGHT.has(c.id) || !!c.linger) &&
      sources.every((x) => ids.has(sourceBuff(x)) && !assumed.has(x));
    if (simulated) {
      modes[key] = "simulated";
      simulatedRoots.add(root!);
      if (!on) for (const x of sources) muted.add(`${x}|${e.attr}`);
      else if (conditional(e))
        watch.push({ id: key, attr: e.attr, sources, ...shotTag(e) });
      return false;
    }
    modes[key] = staticMode(key, e);
    if (ids) for (const x of sources) muted.add(`${x}|${e.attr}`);
    return true;
  };

  const modValues: BucketValue[] = [];
  for (const v of views) {
    if (!v) continue;
    const s = b.mods.find((x) => x.slot === v.slot);
    for (const e of v.entries) {
      const root =
        modEntries.find((m) => m.view === v && m.key === e.key)?.root ?? null;
      for (const x of e.effects) {
        if (!isModelEffect(x)) continue;
        const set = s?.effects[x.key] ?? defaultSetting(x);
        if (!classify(modEffectKey(v.slot, x.key, prefix), x, root, set.on))
          continue;
        if (set.on)
          modValues.push({
            bucket: x.bucket,
            attr: x.attr,
            value: effectValue(x, set, sc),
          });
      }
    }
  }
  for (const s of b.mods) {
    if (!s.code) continue;
    for (const cb of s.custom)
      modValues.push({
        bucket: cb.bucket,
        attr: "custom",
        value: customValue(cb),
      });
  }
  let armorStatic: ArmorResult | null = armor?.result ?? null;
  if (armor) {
    const rootOf = (source: string) =>
      armorEntries.find((a) => a.source === source)?.root ?? null;
    const bonuses: BucketValue[] = [];
    const push = (
      source: string,
      list: {
        key: string;
        inModel: boolean;
        value: number;
        setting: { on: boolean };
        effect: AttrEffect;
      }[],
    ) => {
      for (const x of list) {
        if (!x.inModel) continue;
        if (
          !classify(
            armorEffectKey(x.key),
            x.effect,
            rootOf(source),
            x.setting.on,
          )
        )
          continue;
        bonuses.push({
          bucket: x.effect.bucket as BucketValue["bucket"],
          attr: x.effect.attr,
          value: x.value,
        });
      }
    };
    for (const p of armor.view.parts) {
      if (p?.skill) push(p.skill.source, p.skill.effects);
      if (p?.hide) push(p.hide.source, p.hide.effects);
    }
    for (const set of armor.view.sets)
      for (const bo of set.bonuses) if (bo.active) push(bo.source, bo.effects);
    for (const h of armor.view.hideSets)
      if (h.active) push(h.source, h.effects);
    const active = new Set<string>();
    for (const p of armor.view.parts) {
      if (p?.skill) active.add(p.skill.source);
      if (p?.hide) active.add(p.hide.source);
    }
    for (const set of armor.view.sets)
      for (const bo of set.bonuses) if (bo.active) active.add(bo.source);
    for (const h of armor.view.hideSets) if (h.active) active.add(h.source);
    for (const key in b.armor.custom) {
      if (!active.has(key)) continue;
      for (const cb of b.armor.custom[key])
        bonuses.push({
          bucket: cb.bucket,
          attr: "custom",
          value: customValue(cb),
        });
    }
    armorStatic = {
      ...armor.result,
      bonuses,
      psiIntensity:
        armor.view.stats[PSI_INTENSITY] ?? armor.result.psiIntensity,
    };
  }
  // cradle: the effects without the simulated ones, and the own bonuses
  if (cradle) {
    for (const s of cradle.view.slots) {
      if (!s || s.duplicate) continue;
      const root =
        cradleEntries.find((a) => a.source === s.source)?.root ?? null;
      for (const x of s.effects) {
        if (!x.inModel || x.otherWeapon) continue;
        if (!classify(x.key, x.effect, root, x.setting.on)) continue;
        modValues.push({
          bucket: x.effect.bucket,
          attr: x.effect.attr,
          value: x.value,
        });
      }
      for (const cb of b.cradle.custom[s.source] ?? [])
        modValues.push({
          bucket: cb.bucket,
          attr: "custom",
          value: customValue(cb),
        });
    }
  }
  // food and drinks: the effects without the simulated ones, and the own bonuses
  if (food) {
    for (const s of food.view.slots) {
      const root = foodEntries.find((a) => a.source === s.source)?.root ?? null;
      for (const x of s.effects) {
        if (!x.inModel) continue;
        if (!classify(x.key, x.effect, root, x.setting.on)) continue;
        modValues.push({
          bucket: x.effect.bucket,
          attr: x.effect.attr,
          value: x.value,
        });
      }
    }
    for (const v of food.result.bonuses)
      if (v.attr === "custom") modValues.push(v);
  }
  // the combat deviation: its traits (simulated when their buff runs) and the skill (an assumption
  // with the user's uptime: the deviation's trees do not run); the target changes stay static
  const devResult = opts.deviation?.result ?? null;
  // the debuffs of the deviation's own hits ("marks the weakspot upon hit … for 5 s"): a window after
  // each hit of the fight (the rhythm of the hits stays an assumption), not an uptime
  const devDebuffs: NonNullable<SimInput["devDebuffs"]> = [];
  let devStatic = devResult;
  if (devView && devResult) {
    if (devView.ownFull) modes[OWN_KEY] = "assumed";
    const target = { ...devResult.target };
    for (const x of devView.effects) {
      if (!x.inModel) continue;
      const afterHit =
        !!devResult.own &&
        !!x.targetKey &&
        x.effect.duration > 0 &&
        x.effect.conditions.length > 0 &&
        x.effect.conditions.every((c) => c.id === "deviationHit");
      if (afterHit) {
        modes[x.key] = "simulated";
        target[x.targetKey!] = (target[x.targetKey!] ?? 0) - x.value;
        if (x.setting.on)
          devDebuffs.push({
            key: x.key,
            target: {
              [x.targetKey!]: effectValue(
                x.effect,
                { ...x.setting, uptime: 1 },
                sc,
              ),
            },
            duration: x.effect.duration,
          });
        continue;
      }
      modes[x.key] = staticMode(x.key, x.effect);
    }
    devStatic = { ...devResult, target };
    for (const tv of devView.traits) {
      const root = devEntries.find((a) => a.source === tv.source)?.root ?? null;
      for (const x of tv.effects) {
        if (!x.inModel) continue;
        if (x.targetKey) {
          modes[x.key] = staticMode(x.key, x.effect);
          continue;
        }
        if (!classify(x.key, x.effect, root, x.setting.on)) continue;
        modValues.push({
          bucket: x.effect.bucket,
          attr: x.effect.attr,
          value: x.value,
        });
      }
    }
    // skill bucket effects (vulnerability) and the own bonuses
    for (const x of devView.effects)
      if (x.inModel && !x.targetKey)
        modValues.push({
          bucket: x.effect.bucket,
          attr: x.effect.attr,
          value: x.value,
        });
    for (const v of devResult.bonuses)
      if (v.attr === "custom") modValues.push(v);
  }
  // the calibration's style: a simulated effect leaves the static values of the weapon
  let wStatic: CalibratedWeapon = w;
  if (calibStyle && calibRoot) {
    const drop = new Set<number>();
    for (const x of calibStyle.effects) {
      if (!x.inModel) continue;
      const key = `${prefix === MAIN_MODS ? "calib" : "calib2"}:${x.key.split(":")[1]}`;
      if (
        !classify(key, x.effect, calibRoot, x.setting.on) &&
        x.bonusIndex !== undefined
      )
        drop.add(x.bonusIndex);
    }
    const all = (w as CalibratedWeapon).calibBonuses ?? [];
    if (drop.size)
      wStatic = { ...w, calibBonuses: all.filter((_, i) => !drop.has(i)) };
  }
  // a root that runs but whose effects are all assumptions (airborne, HP threshold): averages
  // (a root for its rounds only stays simulated: Renegade Set (4))
  for (const [root, eff] of listed)
    if (!simulatedRoots.has(root) && !ammoRoots.has(root))
      eff.status = "average";
  // a root whose conditional effects the scenario decides (and none is simulated or an assumption)
  for (const [root, eff] of entryOf) {
    const m = rootModes.get(root) ?? [];
    if (m.length && m.every((x) => x === "scenario")) {
      eff.status = "scenario";
      eff.notes = [];
    }
  }

  // caps of the effects of the build (Fortune's Favor: Weakspot DMG at most 0): in the static
  // values and, through the damage input, after the changes of the trees
  const staticCaps = limitRoots.flatMap((r) =>
    staticLimits(program, buffKey(r.buffId, r.level)),
  );
  const numbers = computeBuild(
    wStatic,
    b,
    tvStatic,
    modValues,
    armorStatic ?? {
      bonuses: [],
      totals: armor?.result.totals ?? ({} as ArmorResult["totals"]),
      psiIntensity: 0,
      stats: {},
    },
    kwData.formula,
    devStatic,
    staticCaps,
  );

  // ---- keyword trigger
  const kw = tv?.keyword ? kwData.byId.get(tv.keyword) : null;
  const treeTrigger =
    !!kw &&
    traitRuns &&
    !!traitSupport?.castsKeyword &&
    numbers.override === null;
  if (kw) {
    effects.unshift({
      source: "keyword",
      name: tv?.keywordName || kw.spec.id,
      status: treeTrigger ? "simulated" : "average",
      notes: treeTrigger ? [] : ["chance"],
    });
  }

  // ---- tracked buffs: stacks of the simulated buffs, and the keyword
  const track: SimTrack[] = [];
  const names = (await getTable("data/buff_level_data").catch(
    () => ({}),
  )) as Rows;
  const trackNames: Record<string, string> = {};
  const tr = c.keywords.tr;
  const seen = new Set<number>();
  for (const r of roots) {
    for (const k of analyzeBuff(program, buffKey(r.buffId, r.level), {
      switching,
      kills,
    }).buffs) {
      const def = program.buffs[k];
      if (!def || def.keyword || def.maxStack <= 1 || seen.has(def.id))
        continue;
      seen.add(def.id);
      track.push({ key: k, id: def.id });
      const row = names[`(${def.id}, 1)`];
      trackNames[k] = row?.buff_name
        ? gameText(row.buff_name as never, tr)
        : String(def.id);
    }
  }
  const p = kw?.params;
  if (p && (p.kind === "dot" || p.kind === "buff")) {
    track.push({ key: "kw", id: kw!.buffId });
    trackNames.kw = tv?.keywordName || kw!.spec.id;
  }

  // ---- the weapon features (feature-modes.ts): the fight follows the effects of the trait's tree
  const features: Record<string, FeatureMode> = {};
  if (w.trait?.buffId && traitRuns && traitSupport && !c.lean) {
    const own = await c.keywords.ev.evaluate(w.trait.buffId, 1);
    const arm = prefix === SECONDARY_MODS ? "secondary" : "main";
    classifyFeatureEffects(own.effects, w.trait.buffId, traitSupport).forEach(
      (x, i) => {
        if (!x.watch) return;
        const id = featureInfoKey(arm, x.key);
        const e = own.effects[i];
        features[id] = x.mode;
        watch.push({
          id,
          attr: e.attr,
          sources: featureSources(e),
          ...shotTag(e),
        });
        const st = statusOfBucket(e.bucket);
        if (st) statusGate[id] = st;
      },
    );
  }

  const input: SimInput = {
    base: numbers.input,
    totals: numbers.totals,
    keywordStatus: kw?.spec.status ?? 0,
    keywordBuffId: kw?.buffId ?? 0,
    trigger: treeTrigger ? "tree" : "chance",
    program,
    roots,
    track: track.slice(0, 6),
    weaponType: w.weaponType,
    weaponNo: itemNoOf(w, b.tier),
    equipTime: w.equipTime,
    target: {
      enemyClass: b.target?.enemyClass ?? "any",
      species: b.target?.species ?? "any",
    },
    muted: [...muted],
    watch,
    ...(staticCaps.length ? { limits: staticCaps } : {}),
    ...(devResult?.skills.length ? { skills: devResult.skills } : {}),
    ...(devDebuffs.length ? { devDebuffs } : {}),
    // the combat deviation of the build is out (Deviation Master: "while a Deviation is present")
    ...(devView ? { summons: [DEVIATION_SUMMON] } : {}),
    scenario: {
      playerHp: sc.playerHp,
      distance: sc.distance,
      ...(sc.targetClass !== undefined ? { targetClass: sc.targetClass } : {}),
      airborne: sc.airborne,
    },
    ...(foe ? { enemy: foe } : {}),
  };
  const boundRoots = candidates
    .filter((x) => x.bound && roots.includes(x.root))
    .map((x) => x.root);
  const buffNames: Record<string, string> = {};
  if (!c.lean)
    for (const k in program.buffs) {
      const def = program.buffs[k];
      const row = names[`(${def.id}, 1)`];
      if (row?.buff_name)
        buffNames[def.id] = gameText(row.buff_name as never, tr);
    }
  // buffs that a kill can cast: the name of the effect whose tree casts them
  const killInfo: Record<string, KillBuffInfo> = {};
  if (kills.length)
    for (const cand of candidates)
      if (roots.includes(cand.root))
        addKillInfo(
          killInfo,
          program,
          cand.root,
          // a trait: the name of its buff (Wilderness Hunter; the trait record names the weapon)
          (cand.source === "trait" && buffNames[cand.root.buffId]) || cand.name,
          kills,
        );
  return {
    input,
    effects,
    trackNames,
    modes,
    shares,
    scenarioStacks,
    statusGate,
    boundRoots,
    buffNames,
    armNames: {},
    killInfo,
    features,
  };
}

/** The changes of a buff's entry flow (NodeChangeAttr behind NodeBuffNone only). */
function entryChanges(
  program: SimProgram,
  key: string,
): { bucket: string; value: number }[] {
  const tree = program.buffs[key]?.tree;
  if (!tree) return [];
  const out: { bucket: string; value: number }[] = [];
  const seen = new Set<number>();
  const visit = (id: number) => {
    const n = tree.nodes[String(id)];
    if (!n || seen.has(id)) return;
    seen.add(id);
    if (n.type === "NodeChangeAttr") {
      const items = Array.isArray(n.params.change_attr)
        ? n.params.change_attr
        : [];
      for (const x of items) {
        const c = (x ?? {}) as Record<string, unknown>;
        const attr = String(c.attribute ?? "");
        const v = Number(c.value) || 0;
        const pct = Number(c.value_type ?? 1) === 2;
        const base = bucketOfBase(attr);
        const bucket = pct && base !== "other" ? base : bucketOf(attr);
        if (bucket === "other" || !v) continue;
        out.push({
          bucket,
          value: changeFraction({
            attr,
            flat: pct ? 0 : v,
            pct: pct ? v : 0,
          }),
        });
      }
      return;
    }
    if (n.type !== "NodeBuffNone") return;
    for (const port in n.out) for (const x of n.out[port]) visit(x);
  };
  visit(tree.entry);
  return out;
}

/**
 * The buffs that the tree of a root can cast, with the name of the root's effect (the result shows
 * only the ones that a kill really cast, SimResult.killBuffs).
 */
function addKillInfo(
  info: Record<string, KillBuffInfo>,
  program: SimProgram,
  root: SimRoot,
  name: string,
  kills: AttackInfo[],
) {
  const key = buffKey(root.buffId, root.level);
  for (const k of analyzeBuff(program, key, { switching: true, kills }).buffs) {
    const def = program.buffs[k];
    if (!def || def.keyword || k === key || String(def.id) in info) continue;
    info[def.id] = { name, effects: entryChanges(program, k) };
  }
}

/**
 * Buffs of the active effects of a build (mods, armor parts, set bonuses, hides, cradle) that
 * have a NodeLimitAttr on their entry flow. An effect that the user switched off sets no cap.
 */
async function limitRootsOf(
  getTable: GetTable,
  c: SimContext,
  b: BuildData,
  views: (SlotView | null)[],
  armor: { view: ArmorView; result: ArmorResult } | null,
  cradle: { view: CradleView; result: CradleResult } | null,
): Promise<SimRoot[]> {
  const roots: SimRoot[] = [];
  const add = (buffId: number, level: number, on: boolean) => {
    if (buffId && on) roots.push({ buffId, level: level || 1 });
  };
  if (c.mods) {
    for (const v of views) {
      if (!v) continue;
      const s = b.mods.find((x) => x.slot === v.slot);
      const mod = c.mods.byCode.get(v.code);
      if (!s || !mod) continue;
      const d = modDetails(c.mods.data, mod, s.level, v.shiny);
      for (const [key, e] of [
        ["core", d.core],
        ...d.subs.map((e, i) => [`sub${i}`, e] as [string, typeof d.core]),
        ["shiny", d.shiny],
      ] as [string, typeof d.core][]) {
        if (!e?.buffId || e.attrs.length) continue;
        const ev = v.entries.find((x) => x.key === key);
        add(
          e.buffId,
          e.level,
          !!ev && ev.effects.some((x) => s.effects[x.key]?.on !== false),
        );
      }
    }
  }
  if (armor) {
    const [suits, skills] = (await Promise.all(
      ["data/suit_data", "data/passive_skill_data"].map((n) =>
        getTable(n).catch(() => ({})),
      ),
    )) as Rows[];
    const anyOn = (list: { setting: { on: boolean } }[]) =>
      list.some((x) => x.setting.on);
    for (const set of armor.view.sets) {
      const s = suits[String(set.id)];
      const need = (s?.affix_need_num_list as number[] | undefined) ?? [];
      const buffs = (s?.buff_info_list as number[][] | undefined) ?? [];
      for (const bonus of set.bonuses) {
        if (!bonus.active) continue;
        const i = need.findIndex(
          (p, j) => p === bonus.pieces && (buffs[j]?.[0] ?? 0) > 0,
        );
        if (i >= 0) add(buffs[i][0], buffs[i][1] ?? 1, anyOn(bonus.effects));
      }
    }
    for (const p of armor.view.parts) {
      if (p?.skill)
        add(await partSkill(getTable, p.id, skills), 1, anyOn(p.skill.effects));
      if (p?.hide?.buffId) add(p.hide.buffId, 1, anyOn(p.hide.effects));
    }
    for (const h of armor.view.hideSets)
      if (h.active && h.buffId) add(h.buffId, 1, anyOn(h.effects));
  }
  if (cradle) {
    for (const s of cradle.view.slots) {
      if (s && !s.duplicate && s.buffId)
        add(
          s.buffId,
          1,
          s.effects.some((x) => x.setting.on && !x.otherWeapon),
        );
    }
  }
  const seen = new Set<string>();
  return roots.filter(
    (r) =>
      !seen.has(`${r.buffId}:${r.level}`) &&
      !!seen.add(`${r.buffId}:${r.level}`),
  );
}

/** passive_skill_data buff of a legendary armor part (by its item). */
async function partSkill(
  getTable: GetTable,
  partId: string,
  skills: Rows,
): Promise<number> {
  const [bpAttr] = (await Promise.all(
    ["data/equip_blueprint_attr_data"].map((n) =>
      getTable(n).catch(() => ({})),
    ),
  )) as Rows[];
  const equip = (await getTable("data/equip_data").catch(() => ({}))) as Rows;
  const bp = String(equip[partId]?.blueprint_no ?? "");
  const row = bpAttr[`(${bp}, 1)`];
  const code = row?.fixed_skill_code;
  const buff = typeof code === "string" ? skills[code]?.buff_id : undefined;
  return typeof buff === "number" ? buff : 0;
}

/** The result of a simulation for display (plain data, serializable). */
export interface SimView extends SimResult {
  effects: SimEffect[];
  trackNames: Record<string, string>;
  /** Names of the buffs that a weapon switch ended (by id). */
  buffNames: Record<string, string>;
  /** Names of the weapons of the loadout. */
  armNames: Partial<Record<ArmKey, string>>;
  /** Mode and activity of every effect of the calculator (keys: see SimPlan.modes). */
  effectInfo: Record<string, EffectInfo>;
  /** Mode and activity of the followed effects of the weapon features (keys: SimPlan.features). */
  featureInfo: Record<string, FeatureInfo>;
  /** The buffs that the kills cast (SimResult.killBuffs): effect name and changes. */
  killInfo: Record<string, KillBuffInfo>;
}

/** A build of the comparison with its simulation (null: not simulated). */
export type BuildEvalSim = BuildEval & { sim: SimView | null };

/**
 * Runs the simulation of a plan. The calculation worker passes its own `run`, which pauses
 * between plans and runs (progress, stop); the default runs it at once.
 */
export type SimRunner = (input: SimInput, s: SimSettings) => Promise<SimResult>;

const runAtOnce: SimRunner = (input, s) => Promise.resolve(simulate(input, s));

/** Run a plan (see SimRunner). */
export async function runPlan(
  plan: SimPlan,
  settings: SimSettings,
  run: SimRunner = runAtOnce,
): Promise<SimView> {
  const r = await run(plan.input, settings);
  const effectInfo: Record<string, EffectInfo> = {};
  for (const key in plan.modes)
    effectInfo[key] =
      plan.modes[key] === "scenario"
        ? {
            mode: "scenario",
            active: plan.shares?.[key] ?? 0,
            ...(plan.scenarioStacks?.[key] !== undefined
              ? { stacks: plan.scenarioStacks[key] }
              : {}),
          }
        : { mode: plan.modes[key], ...r.effectStats?.[key] };
  // effects against a status of the target: active while the target has it (the fight decides;
  // without a source of the status never); one that only waits for the status is simulated
  for (const key in plan.statusGate ?? {}) {
    const st = plan.statusGate![key];
    const share =
      st === "all"
        ? anyStatusShare(r.statusShare)
        : (r.statusShare[st as TargetStatus] ?? 0);
    const info = effectInfo[key];
    if (!info) continue;
    if (info.mode === "simulated")
      effectInfo[key] = gateEvents(
        { ...info, active: (info.active ?? 1) * share },
        share,
      );
    else if (info.mode === "scenario" && (info.active ?? 0) > 0)
      effectInfo[key] = {
        mode: "simulated",
        active: (info.active ?? 1) * share,
      };
  }
  // the effects of the weapon features: their activity (against a status: while the target has it)
  const featureInfo: Record<string, FeatureInfo> = {};
  for (const key in plan.features ?? {}) {
    const st = plan.statusGate?.[key];
    const share = !st
      ? 1
      : st === "all"
        ? anyStatusShare(r.statusShare)
        : (r.statusShare[st as TargetStatus] ?? 0);
    const x = r.effectStats?.[key];
    featureInfo[key] = {
      mode: plan.features![key],
      ...(x ? gateEvents(x, share) : {}),
      ...(x ? { active: x.active * share } : {}),
    };
  }
  // names only of the buffs that a switch ended (the view stays small)
  const buffNames: Record<string, string> = {};
  for (const sw of r.swaps)
    for (const x of sw.reset)
      if (plan.buffNames[x.id]) buffNames[x.id] = plan.buffNames[x.id];
  // the buffs that the kills cast; a kill buff outside the closures keeps the game's buff name
  const killInfo: Record<string, KillBuffInfo> = {};
  for (const x of r.killBuffs ?? [])
    killInfo[x.id] = plan.killInfo?.[x.id] ?? {
      name: plan.buffNames[x.id] ?? String(x.id),
      effects: [],
    };
  return {
    ...r,
    effects: plan.effects,
    trackNames: plan.trackNames,
    effectInfo,
    featureInfo,
    buffNames,
    armNames: plan.armNames,
    killInfo,
  };
}

/** What the loadout of a build needs besides the plan of the main weapon. */
export interface LoadoutContext {
  weapons: Map<string, Weapon>;
  melee: Map<string, MeleeWeapon>;
  /** The cradle of the build for a weapon type (its effects check the weapon type). */
  cradleFor?: (
    weaponType: number,
  ) => { view: CradleView; result: CradleResult } | null;
  /** The armor of the build for a weapon in hand (its effects check the weapon's trait buffs). */
  armorFor?: (w: Weapon) => { view: ArmorView; result: ArmorResult } | null;
  /** Translated weapon names by id (guns and melee weapons). */
  names?: Map<string, string>;
  /** Translated trait names by weapon id (missing: the weapon names). */
  traitNames?: Map<string, string>;
}

/** The secondary and the melee weapon that a build uses (null: switched off or unknown). */
export function loadoutWeapons(
  b: BuildData,
  lc: LoadoutContext | null | undefined,
): { secondary: Weapon | null; melee: MeleeWeapon | null } {
  const l = b.loadout;
  const sec =
    lc && l?.secondary.use && l.secondary.weaponId
      ? (lc.weapons.get(l.secondary.weaponId) ?? null)
      : null;
  const mel =
    lc && l?.melee.use && l.melee.weaponId
      ? (lc.melee.get(l.melee.weaponId) ?? null)
      : null;
  return { secondary: sec, melee: mel };
}

/** The plan of the build as the simulation takes it. */
export function swapPlanOf(b: BuildData): SimLoadout["plan"] {
  const p = b.loadout.plan;
  if (p.mode === "auto") return { mode: "auto" };
  const n = (x: string, d: number) => {
    const v = typedNumber(x);
    return x.trim() && Number.isFinite(v) ? v : d;
  };
  return {
    mode: "manual",
    plan: cleanPlan({
      meleeHeavies: n(p.meleeHeavies, 1),
      openShots: n(p.openShots, 0),
      untilStatus: p.untilStatus,
      refreshBelow: p.refreshBelow.trim() ? n(p.refreshBelow, 0) : null,
      refreshShots: n(p.refreshShots, 1),
      onEmpty: p.onEmpty,
      preKills: n(p.preKills ?? "", 0),
      killHeavy: !!p.killHeavy,
      killCycle: p.killCycle,
      killEvery: n(p.killEvery ?? "", 10),
    }),
  };
}

const mergePrograms = (a: SimProgram, b: SimProgram): SimProgram =>
  // the shared program of the optimizer (SimContext.program) holds both already
  a === b
    ? a
    : {
        buffs: { ...a.buffs, ...b.buffs },
        attrInit: { ...a.attrInit, ...b.attrInit },
      };

/**
 * The simulation plan of a build with its secondary and melee weapon (see docs/research.md,
 * "Weapon swap"): the main weapon's plan, a plan of the same build with the secondary weapon
 * and its weapon mod in the weapon slot (its static values, trait and mod roots), and the melee
 * weapon's trait and keyword. Without them: simPlan (the fight of older versions).
 */
export async function loadoutPlan(
  c: SimContext,
  w: Weapon,
  b: BuildData,
  tv: TraitView | null,
  views: (SlotView | null)[],
  armor: { view: ArmorView; result: ArmorResult } | null,
  cradle: { view: CradleView; result: CradleResult } | null,
  lc: LoadoutContext | null | undefined,
  deviation: SimDeviation = null,
  food: SimFood = null,
): Promise<SimPlan> {
  const { secondary: sec, melee: mel } = loadoutWeapons(b, lc);
  if (!sec && !mel)
    return simPlan(c, w, b, tv, views, armor, cradle, { deviation, food });
  const getTable = c.getTable ?? tableByKey;
  const names = lc?.names ?? new Map<string, string>();
  // the melee kill switch: the fight has kills of an object (light and heavy hits of the melee weapon)
  const kills: AttackInfo[] =
    mel && b.loadout.melee.kill ? [killOf(false), killOf(true)] : [];
  const main = await simPlan(c, w, b, tv, views, armor, cradle, {
    switching: true,
    deviation,
    food,
    kills,
  });
  let program = main.input.program;
  const effects = [...main.effects];
  const modes = { ...main.modes };
  const shares = { ...main.shares };
  const scenarioStacks = { ...main.scenarioStacks };
  const statusGate = { ...main.statusGate };
  const watch = [...(main.input.watch ?? [])];
  const muted = new Set(main.input.muted ?? []);
  const buffNames = { ...main.buffNames };
  const trackNames = { ...main.trackNames };
  const killInfo = { ...main.killInfo };
  const features = { ...main.features };
  const track = [...main.input.track];
  const armNames: Partial<Record<ArmKey, string>> = {
    main: names.get(w.id) ?? w.id,
  };
  let secondary: SimArm | null = null;
  if (sec) {
    const sb = b.loadout.secondary;
    const smod = sb.mods[0] ?? secondaryModSlot()[0];
    const b2: BuildData = {
      ...b,
      weaponId: sec.id,
      tier: sb.tier,
      star: sb.star,
      mods: b.mods.map((m) => (m.slot === "weapon" ? smod : m)),
    };
    const tv2 = await traitViewOf(
      sec,
      c.keywords,
      lc?.traitNames?.get(sec.id) ?? names.get(sec.id) ?? "",
      getTable,
    );
    const v2 = c.mods ? await slotView(c.mods, smod) : null;
    const views2 = b.mods.map((m, i) =>
      m.slot === "weapon" ? v2 : (views[i] ?? null),
    );
    const cr2 = lc?.cradleFor ? lc.cradleFor(sec.weaponType) : cradle;
    const armor2 = lc?.armorFor ? lc.armorFor(sec) : armor;
    const p2 = await simPlan(c, sec, b2, tv2, views2, armor2, cr2, {
      switching: true,
      modPrefix: SECONDARY_MODS,
      deviation,
      food,
      kills,
    });
    for (const id in p2.killInfo) killInfo[id] ??= p2.killInfo[id];
    program = mergePrograms(program, p2.input.program);
    secondary = {
      base: p2.input.base,
      totals: p2.input.totals,
      keywordStatus: p2.input.keywordStatus,
      keywordBuffId: p2.input.keywordBuffId,
      trigger: p2.input.trigger,
      roots: p2.boundRoots,
      weaponType: sec.weaponType,
      weaponNo: p2.input.weaponNo,
      equipTime: sec.equipTime,
      unequipTime: sec.unequipTime,
      recovery: sec.recovery,
    };
    armNames.secondary = names.get(sec.id) ?? sec.id;
    const own = (k: string) => k.startsWith(`${SECONDARY_MODS}:`);
    for (const k in p2.modes) if (own(k)) modes[k] = p2.modes[k];
    for (const k in p2.shares) if (own(k)) shares[k] = p2.shares[k];
    for (const k in p2.scenarioStacks)
      if (own(k)) scenarioStacks[k] = p2.scenarioStacks[k];
    for (const k in p2.statusGate)
      if (own(k)) statusGate[k] = p2.statusGate![k];
    watch.push(...(p2.input.watch ?? []).filter((x) => own(x.id)));
    // the weapon features of the secondary weapon (its trait's effects)
    for (const k in p2.features) {
      features[k] = p2.features[k];
      if (p2.statusGate?.[k]) statusGate[k] = p2.statusGate[k];
    }
    watch.push(...(p2.input.watch ?? []).filter((x) => !!p2.features?.[x.id]));
    for (const m of p2.input.muted ?? []) muted.add(m);
    Object.assign(buffNames, p2.buffNames);
    for (const e of p2.effects)
      if (e.bound || e.source === "keyword")
        effects.push({ ...e, arm: "secondary" });
    for (const x of p2.input.track)
      if (
        x.key !== "kw" &&
        track.length < 6 &&
        !track.some((y) => y.key === x.key)
      ) {
        track.push(x);
        trackNames[x.key] = p2.trackNames[x.key] ?? x.key;
      }
  }
  let melee: SimMeleeArm | null = null;
  if (mel) {
    const mb = b.loadout.melee;
    const tvM = await traitViewOf(
      mel,
      c.keywords,
      lc?.traitNames?.get(mel.id) ?? names.get(mel.id) ?? "",
      getTable,
    );
    const kwData = c.keywords.data;
    const kw = tvM?.keyword ? (kwData.byId.get(tvM.keyword) ?? null) : null;
    const mainStar = w.stars.find((x) => x.star === b.star) ?? w.stars[0];
    const mi = main.input.base;
    const base: DamageInput = {
      // the build's crit bonuses on the melee weapon's own values; Weapon DMG is for guns
      ...meleeInput(mel, mb, mi, mainStar, mel.heavyRate),
      rpm: 60 / MELEE_HEAVY_INTERVAL,
      keyword: kw
        ? {
            params: { ...kw.params },
            bonuses: keywordBonusesOf(main.input.totals, kw.spec.id),
            chance: 0,
            usesChanceBonus: false,
          }
        : null,
    };
    const heavyDamage = computeDamage({
      ...base,
      keyword: null,
      weakspotHitRate: 0,
    }).averageShot;
    const roots: SimRoot[] = [];
    if (mel.trait?.buffId) {
      const keywordBuffs = new Map<number, string>(
        kwData.list.map((k) => [k.buffId, k.spec.id]),
      );
      const root = { buffId: mel.trait.buffId, level: 1 };
      const pm = c.program
        ? await c.program([root], keywordBuffs)
        : await programOf(c.keywords.ev, [root], keywordBuffs, getTable);
      program = mergePrograms(program, pm);
      if (pm.buffs[buffKey(root.buffId, 1)]?.tree) {
        roots.push(root);
        const sup = analyzeBuff(pm, buffKey(root.buffId, 1), {
          switching: true,
          kills,
        });
        // the area of the melee keyword (Fortress Warfare) is a proc here (trapKeyword)
        const unsupported = blockedOf(sup).filter(
          (x) => !(x === "NodeBuffCreateTrap" && kw?.params.kind === "buff"),
        );
        effects.push({
          source: "trait",
          name: tvM?.traitName || mel.trait.code,
          status: unsupported.length ? "partial" : "simulated",
          notes: [...unsupported, ...sup.never],
          bound: true,
          arm: "melee",
        });
        // the weapon features of the melee weapon (its trait's effects)
        if (!c.lean) {
          const own = await c.keywords.ev.evaluate(mel.trait.buffId, 1);
          classifyFeatureEffects(own.effects, mel.trait.buffId, sup).forEach(
            (x, i) => {
              if (!x.watch) return;
              const id = featureInfoKey("melee", x.key);
              const e = own.effects[i];
              features[id] = x.mode;
              watch.push({
                id,
                attr: e.attr,
                sources: featureSources(e),
                ...shotTag(e),
              });
              const st = statusOfBucket(e.bucket);
              if (st) statusGate[id] = st;
            },
          );
        }
      }
      const nm = (await getTable("data/buff_level_data").catch(
        () => ({}),
      )) as Rows;
      if (!c.lean)
        for (const k in pm.buffs) {
          const row = nm[`(${pm.buffs[k].id}, 1)`];
          if (row?.buff_name)
            buffNames[pm.buffs[k].id] = gameText(
              row.buff_name as never,
              c.keywords.tr,
            );
        }
      // the buffs of the kills: the name of the trait's buff (Wilderness Hunter; the trait record
      // of the Kukri names the weapon)
      if (kills.length && roots.length)
        addKillInfo(
          killInfo,
          pm,
          root,
          buffNames[root.buffId] || tvM?.traitName || mel.trait.code,
          kills,
        );
    }
    melee = {
      base,
      totals: main.input.totals,
      keywordStatus: kw?.spec.status ?? 0,
      keywordBuffId: kw?.buffId ?? 0,
      trigger: "tree",
      roots,
      weaponType: mel.weaponType,
      weaponNo: itemNoOf(mel, mb.tier),
      equipTime: mel.equipTime,
      unequipTime: mel.unequipTime,
      recovery: 0,
      heavyDamage,
      kill: kills.length
        ? simKillOf(killCheck(mel, mb, mi, mainStar), mb)
        : null,
    };
    armNames.melee = names.get(mel.id) ?? mel.id;
  }
  const input: SimInput = {
    ...main.input,
    program,
    track,
    muted: [...muted],
    watch,
    loadout: {
      mainRoots: main.boundRoots,
      mainEquipTime: w.equipTime,
      mainUnequipTime: w.unequipTime,
      mainRecovery: w.recovery,
      secondary,
      melee,
      plan: swapPlanOf(b),
    },
  };
  return {
    input,
    effects,
    trackNames,
    modes,
    shares,
    scenarioStacks,
    statusGate,
    boundRoots: main.boundRoots,
    buffNames,
    armNames,
    killInfo,
    features,
  };
}

/** The simulation of a build on screen (the views are already there). */
export async function simulateView(
  c: SimContext,
  w: Weapon,
  b: BuildData,
  tv: TraitView | null,
  views: (SlotView | null)[],
  armor: { view: ArmorView; result: ArmorResult } | null,
  cradle: { view: CradleView; result: CradleResult } | null = null,
  lc: LoadoutContext | null = null,
  run: SimRunner = runAtOnce,
  deviation: SimDeviation = null,
  food: SimFood = null,
): Promise<SimView> {
  const plan = await loadoutPlan(
    c,
    w,
    b,
    tv,
    views,
    armor,
    cradle,
    lc,
    deviation,
    food,
  );
  return runPlan(plan, simSettingsOf(b), run);
}

/** The simulation of a stored build (null without a weapon or without keyword data). */
export async function simOfBuild(
  g: GameContext,
  build: BuildData,
  run: SimRunner = runAtOnce,
): Promise<SimView | null> {
  // the build's ammunition in its guns (lib/ammo.ts)
  g = withAmmo(g, build);
  // the scenario's distance and max stamina (empty ones: the automatic values of the build)
  const b = resolveScenario(g, build);
  const w0 = b.weaponId ? g.weapons.get(b.weaponId) : undefined;
  if (!w0 || !g.keywords) return null;
  // the calibration of each gun counts only for it (lib/calibration.ts)
  const calib = g.calibration?.data;
  const w = calibratedWeapon(w0, calib, b.calib, scenarioOf(b.scenario));
  const getTable = g.getTable ?? tableByKey;
  const tv = await traitViewOf(
    w,
    g.keywords,
    g.traitNames.get(w.id) ?? "",
    getTable,
  );
  const mods = g.mods;
  const views = mods
    ? await Promise.all(b.mods.map((s) => slotView(mods, s)))
    : [];
  // the main weapon in hand (its trait decides checks of weapon trait buffs)
  const sc = scenarioOf(
    b.scenario,
    undefined,
    traitBuffsOf(w),
    undefined,
    b.target?.enemyClass,
  );
  const armorCtx = g.armor;
  const armor = armorCtx ? computeArmor(armorCtx, b.armor, sc) : null;
  const cradleCtx = g.cradle;
  const cradle = cradleCtx
    ? computeCradle(cradleCtx, b.cradle, w.weaponType, sc)
    : null;
  const secId = b.loadout?.secondary.weaponId;
  const sec0 = secId ? g.weapons.get(secId) : undefined;
  const lc: LoadoutContext = {
    weapons:
      sec0 && calib && b.loadout.secondary.calib?.print
        ? new Map(g.weapons).set(
            sec0.id,
            calibratedWeapon(
              sec0,
              calib,
              b.loadout.secondary.calib,
              scenarioOf(b.scenario),
            ),
          )
        : g.weapons,
    melee: g.melee ?? new Map(),
    cradleFor: cradleCtx
      ? (wt) => computeCradle(cradleCtx, b.cradle, wt, sc)
      : undefined,
    armorFor: armorCtx
      ? (wp) =>
          computeArmor(
            armorCtx,
            b.armor,
            scenarioOf(
              b.scenario,
              undefined,
              traitBuffsOf(wp),
              undefined,
              b.target?.enemyClass,
            ),
          )
      : undefined,
    names: new Map([...g.weaponNames, ...(g.meleeNames ?? new Map())]),
    traitNames: g.traitNames,
  };
  const devCtx = g.deviation;
  const deviation = devCtx ? computeDeviation(devCtx, b.deviation, sc) : null;
  const food = g.food ? computeFood(g.food, b.food, sc) : null;
  return simulateView(
    {
      keywords: g.keywords,
      mods: g.mods,
      getTable,
      enemies: g.enemies ?? null,
      deviationTraitBuff: devCtx
        ? (id) => devCtx.data.traitById.get(id)?.buffId ?? 0
        : undefined,
    },
    w,
    b,
    tv,
    views,
    armor,
    cradle,
    lc,
    run,
    deviation,
    food,
  );
}
