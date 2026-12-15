/**
 * Builds, saved builds and the inventory: the data, how it is kept in localStorage, the
 * migration of older settings, and the export / import as JSON.
 *
 * A build is everything the calculator needs: the weapon (tier, stars), the mods of the 7
 * slots, the 6 armor parts (with their hides), the cradle overrides, the combat deviation, the
 * effect settings, the manual bonuses and the target. It is plain JSON. Fields added later (hides,
 * cradle, simulation, target, loadout, deviation, scenario, wildcards) are optional in stored data: older builds get the
 * defaults (the default target is the training dummy of older versions, the secondary and melee
 * weapon are off and there is no deviation, so their numbers stay the same).
 * Removed fields are ignored (sim.view: the result always shows the simulation now).
 *
 * localStorage keys (the number is the format version of that key):
 *   oh-current-v2    the build in the calculator, the saved build it belongs to, the comparison
 *   oh-builds-v1     the saved builds
 *   oh-inventory-v1  the player's own items (weapons, mods, armor parts, combat deviations)
 * Older keys, read once when oh-current-v2 does not exist yet (they are not changed):
 *   oh-calculator-v1 weapon, tier, stars, bonuses, mod slots
 *   oh-armor-v1      armor slots, effect settings, own bonuses
 *
 * No framework code here. The functions take the storage as a parameter (tests use a Map).
 */
import { ARMOR_SLOTS, type ArmorSlot } from "./armor";
import type { EffectSetting } from "./buff-effects";
import { MOD_SLOTS, type ModelBucket, type ModSlot } from "./mods";
import { calibItemOf, calibKey, defaultCalibState, restoreCalibState, type CalibState } from "./calibration";
import { defaultFoodState, restoreFoodState, type FoodState } from "./food";
import { defaultAmmoState, restoreAmmoState, type AmmoState } from "./ammo";
import { defaultScenarioState, restoreScenarioState, type ScenarioState } from "./scenario";
import { restoreWildcards, type Wildcards } from "./wildcards";
import {
  ENEMY_CLASSES,
  RESIST_ELEMENTS,
  SPECIES,
  TARGET_STATUSES,
  type EnemyClass,
  type ResistElement,
  type Species,
  type TargetStatus,
} from "./target";

// ---------------------------------------------------------------- build data

/** A bonus the user assigns to a text effect (percent as typed). */
export interface CustomBonus {
  bucket: ModelBucket;
  value: string;
}

export interface ModSlotState {
  slot: ModSlot;
  code: string | null;
  level: number;
  shiny: boolean;
  /** Per effect key ("core:0", "sub2:1", "shiny:0"). Missing = default (on, all stacks). */
  effects: Record<string, EffectSetting>;
  custom: CustomBonus[];
}

export const MAX_MOD_LEVEL = 17;

export const defaultSlots = (): ModSlotState[] =>
  MOD_SLOTS.map((slot) => ({ slot, code: null, level: MAX_MOD_LEVEL, shiny: false, effects: {}, custom: [] }));

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

const clampInt = (x: unknown, min: number, max: number, fallback: number): number =>
  typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x))) : fallback;

function restoreCustom(raw: unknown): CustomBonus[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Partial<CustomBonus>[])
    .filter((c) => c && typeof c.value === "string" && typeof c.bucket === "string")
    .map((c) => ({ bucket: c.bucket as ModelBucket, value: c.value as string }));
}

function restoreEffects(raw: unknown): Record<string, EffectSetting> {
  const out: Record<string, EffectSetting> = {};
  if (!isObject(raw)) return out;
  for (const k in raw) {
    const e = raw[k];
    if (!isObject(e) || typeof e.stacks !== "number" || !Number.isFinite(e.stacks)) continue;
    out[k] = {
      on: e.on !== false,
      stacks: e.stacks,
      uptime: typeof e.uptime === "number" && Number.isFinite(e.uptime) ? Math.min(1, Math.max(0, e.uptime)) : 1,
    };
  }
  return out;
}

/** Restore mod slot settings from stored data (unknown or broken entries are dropped). */
export function restoreSlots(raw: unknown): ModSlotState[] {
  const out = defaultSlots();
  if (!Array.isArray(raw)) return out;
  for (const r of raw as Partial<ModSlotState>[]) {
    const s = out.find((x) => x.slot === r?.slot);
    if (!s) continue;
    s.code = typeof r.code === "string" ? r.code : null;
    s.level = clampInt(r.level, 1, MAX_MOD_LEVEL, MAX_MOD_LEVEL);
    s.shiny = !!r.shiny;
    s.effects = restoreEffects(r.effects);
    s.custom = restoreCustom(r.custom);
  }
  return out;
}

export interface ArmorSlotState {
  slot: ArmorSlot;
  /** ArmorPart.id (item number of tier 1), null = empty. */
  id: string | null;
  tier: number;
  star: number;
  /** Hide in the part (item id, see lib/hides.ts), null = none. Added later: missing in older builds. */
  hide: string | null;
}

export interface ArmorState {
  slots: ArmorSlotState[];
  /** Settings per effect key ("set:1007:3:0", "part:top:0", "hide:mask:0"). Missing = default (on, all stacks, always). */
  effects: Record<string, EffectSetting>;
  /** Own bonuses for effects the calculator cannot read, per source key ("set:1007:4", "part:top", "hide:mask"). */
  custom: Record<string, CustomBonus[]>;
}

export const defaultArmorState = (): ArmorState => ({
  slots: ARMOR_SLOTS.map((slot) => ({ slot, id: null, tier: 5, star: 1, hide: null })),
  effects: {},
  custom: {},
});

/** Restore the armor state from stored data (unknown or broken entries are dropped). */
export function restoreArmorState(raw: unknown): ArmorState {
  const out = defaultArmorState();
  if (!isObject(raw)) return out;
  if (Array.isArray(raw.slots)) {
    for (const x of raw.slots as Partial<ArmorSlotState>[]) {
      const s = out.slots.find((y) => y.slot === x?.slot);
      if (!s) continue;
      s.id = typeof x.id === "string" ? x.id : null;
      s.tier = clampInt(x.tier, 1, 9, 5);
      s.star = clampInt(x.star, 1, 9, 1);
      s.hide = typeof x.hide === "string" && x.hide ? x.hide : null;
    }
  }
  out.effects = restoreEffects(raw.effects);
  out.custom = restoreCustomMap(raw.custom);
  return out;
}

/** Own bonuses per source key (empty lists are dropped). */
function restoreCustomMap(raw: unknown): Record<string, CustomBonus[]> {
  const out: Record<string, CustomBonus[]> = {};
  if (!isObject(raw)) return out;
  for (const k in raw) {
    const l = restoreCustom(raw[k]);
    if (l.length) out[k] = l;
  }
  return out;
}

/** Number of cradle override slots (the game unlocks them one by one up to 8). */
export const CRADLE_SLOTS = 8;

export interface CradleState {
  /**
   * The cradle counts (added later: missing = on). Off: the overrides stay chosen, but give no
   * bonus in the result, the simulation and the comparison (a scenario without the cradle).
   */
  on: boolean;
  /** Override per slot (cradle_override_entry_data key, see lib/cradle.ts), null = empty. */
  slots: (string | null)[];
  /** Settings per effect key ("cradle:5014:0"). Missing = default (on, all stacks, always). */
  effects: Record<string, EffectSetting>;
  /** Own bonuses for effects the calculator cannot read, per source key ("cradle:5014"). */
  custom: Record<string, CustomBonus[]>;
}

export const defaultCradleState = (): CradleState => ({
  on: true,
  slots: Array.from({ length: CRADLE_SLOTS }, () => null),
  effects: {},
  custom: {},
});

/** Restore the cradle state (missing in builds of older versions: empty and on). An override is kept once. */
export function restoreCradleState(raw: unknown): CradleState {
  const out = defaultCradleState();
  if (!isObject(raw)) return out;
  out.on = raw.on !== false;
  if (Array.isArray(raw.slots)) {
    const seen = new Set<string>();
    (raw.slots as unknown[]).slice(0, CRADLE_SLOTS).forEach((x, i) => {
      if (typeof x !== "string" || !x || seen.has(x)) return;
      seen.add(x);
      out.slots[i] = x;
    });
  }
  out.effects = restoreEffects(raw.effects);
  out.custom = restoreCustomMap(raw.custom);
  return out;
}

/** Skill Rating of a deviation (deviation_degree, 1–5) and the highest level of the attack table. */
export const MAX_DEVIATION_RATING = 5;
export const MAX_DEVIATION_LEVEL = 60;
/** Traits of a deviation that a build keeps at most (see lib/deviations.ts MAX_TRAITS). */
export const DEVIATION_TRAITS = 3;

/** When the simulation casts a deviation skill (see lib/simulation.ts SkillTiming); "auto": the best. */
export type DeviationSkillTiming = "auto" | "ready" | "lastBullet" | "reload";
export const DEVIATION_SKILL_TIMINGS: DeviationSkillTiming[] = ["auto", "ready", "lastBullet", "reload"];

/** A skill of the deviation that the player casts (battle skill, ultimate). */
export interface DeviationSkillState {
  use: boolean;
  timing: DeviationSkillTiming;
}

/**
 * The combat deviation of a build (one at a time, as in the game). Added later: older builds get
 * none and the switch off, so their numbers stay the same.
 */
export interface DeviationState {
  /** The deviation counts. Off: it stays chosen, but gives no bonus and no damage. */
  on: boolean;
  /** deviation_combat_config_data key (see lib/deviations.ts), null = none. */
  id: string | null;
  /** Skill Rating 1–5 (deviation_degree): the values of its automatic attack. */
  rating: number;
  /** Level of the attack table (combat_inherit_property_data: 1 … 60): its own damage. */
  level: number;
  /** Traits (deviation_quality_data keys). */
  traits: string[];
  /** Seconds between two hits of its own attack, as typed ("" = the default, an assumption). */
  interval: string;
  /** Activity Rating 1–5 (balance_degree): the cooldowns of the skills. Added later: 5. */
  activity: number;
  /** The battle skill and the ultimate in the simulation. Added later: not used (older builds stay the same). */
  skills: { battle: DeviationSkillState; ultimate: DeviationSkillState };
  /** Deviant Power per second, as typed ("" = the deviation's value, an assumption). */
  power: string;
  /** The fight starts with full Deviant Power (the ultimate is ready at once). */
  powerFull: boolean;
  /** Settings per effect key ("deviation:skill:0", "deviation:trait:300010:0"). Missing = on, always. */
  effects: Record<string, EffectSetting>;
  /** Own bonuses per source key ("deviation:skill", "deviation:trait:300010"). */
  custom: Record<string, CustomBonus[]>;
}

export const defaultDeviationState = (): DeviationState => ({
  on: false,
  id: null,
  rating: MAX_DEVIATION_RATING,
  level: MAX_DEVIATION_LEVEL,
  traits: [],
  interval: "",
  activity: MAX_DEVIATION_RATING,
  skills: { battle: { use: false, timing: "auto" }, ultimate: { use: false, timing: "auto" } },
  power: "",
  powerFull: true,
  effects: {},
  custom: {},
});

/** Restore the deviation of a build (missing in builds of older versions: none, off). */
export function restoreDeviationState(raw: unknown): DeviationState {
  const out = defaultDeviationState();
  if (!isObject(raw)) return out;
  out.id = typeof raw.id === "string" && raw.id ? raw.id : null;
  out.on = raw.on === true && !!out.id;
  out.rating = clampInt(raw.rating, 1, MAX_DEVIATION_RATING, MAX_DEVIATION_RATING);
  out.level = clampInt(raw.level, 1, 99, MAX_DEVIATION_LEVEL);
  if (Array.isArray(raw.traits))
    out.traits = [...new Set((raw.traits as unknown[]).filter((x): x is string => typeof x === "string" && !!x))].slice(
      0,
      DEVIATION_TRAITS,
    );
  if (typeof raw.interval === "string") out.interval = raw.interval;
  else if (typeof raw.interval === "number" && Number.isFinite(raw.interval)) out.interval = String(raw.interval);
  out.activity = clampInt(raw.activity, 1, MAX_DEVIATION_RATING, MAX_DEVIATION_RATING);
  const sk = isObject(raw.skills) ? raw.skills : {};
  for (const k of ["battle", "ultimate"] as const) {
    const v = sk[k];
    const x: Record<string, unknown> = isObject(v) ? v : {};
    out.skills[k] = {
      use: x.use === true,
      timing: DEVIATION_SKILL_TIMINGS.includes(x.timing as DeviationSkillTiming) ? (x.timing as DeviationSkillTiming) : "auto",
    };
  }
  if (typeof raw.power === "string") out.power = raw.power;
  else if (typeof raw.power === "number" && Number.isFinite(raw.power)) out.power = String(raw.power);
  out.powerFull = raw.powerFull !== false;
  out.effects = restoreEffects(raw.effects);
  out.custom = restoreCustomMap(raw.custom);
  return out;
}

/** Manual bonus inputs of the calculator (strings, as typed; percent, metres or plain numbers). */
export interface Bonuses {
  weaponDmg: string;
  critRate: string;
  critDmg: string;
  weakspotDmg: string;
  enemyDmg: string;
  vulnerability: string;
  weakspotHitRate: string;
  /** More Psi Intensity (flat) besides armor and mods: weapon, character, buffs. */
  psi: string;
  statusDmg: string;
  /** Elemental DMG of the keyword's element. */
  elementalDmg: string;
  /** DMG bonus of the weapon's keyword (Burn DMG, Shrapnel DMG, ...). */
  keywordDmg: string;
  /** Trigger chance per shot in %, empty = from the game data. */
  trigger: string;
}

export const DEFAULT_BONUSES: Bonuses = {
  weaponDmg: "0",
  critRate: "0",
  critDmg: "0",
  weakspotDmg: "0",
  enemyDmg: "0",
  vulnerability: "0",
  weakspotHitRate: "0",
  psi: "0",
  statusDmg: "0",
  elementalDmg: "0",
  keywordDmg: "0",
  trigger: "",
};

export function restoreBonuses(raw: unknown): Bonuses {
  const out = { ...DEFAULT_BONUSES };
  if (!isObject(raw)) return out;
  for (const k of Object.keys(out) as (keyof Bonuses)[]) {
    const v = raw[k];
    if (typeof v === "string") out[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = String(v);
  }
  return out;
}

/**
 * Settings of the combat simulation of a build (numbers as typed; see lib/simulation.ts).
 * The result always shows the simulation; older builds had a field "view" ("average" or
 * "sim"): it is dropped, and "hitRate", which is the combat scenario's now (ScenarioState.hitRate).
 */
export interface SimSettingsState {
  /** Seconds. */
  duration: string;
  /** Weakspot rate in %, empty = the build's "weakspot hit rate". */
  weakspotRate: string;
  /** expected: evenly spread outcomes (one run, reproducible); random: Monte Carlo. */
  mode: "expected" | "random";
  /** Runs in the random mode. */
  runs: string;
}

export const DEFAULT_SIM: SimSettingsState = {
  duration: "60",
  weakspotRate: "",
  mode: "expected",
  runs: "50",
};

/** Restore the simulation settings (missing in builds of older versions: defaults). */
export function restoreSim(raw: unknown): SimSettingsState {
  const out = { ...DEFAULT_SIM };
  if (!isObject(raw)) return out;
  if (raw.mode === "random" || raw.mode === "expected") out.mode = raw.mode;
  // the hit rate moved into the combat scenario (restoreBuild takes an older build's along)
  for (const k of ["duration", "weakspotRate", "runs"] as const) {
    const v = raw[k];
    if (typeof v === "string") out[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = String(v);
  }
  return out;
}

/**
 * Number inputs of the target (percent as typed; partRate: damage of the hit body part in %;
 * weakPartRate: of the part that weakspot hits hit, empty: the same as partRate; vulnerability: the
 * target's own, e.g. of an enemy's buff).
 */
export type TargetNumber =
  | "damageReduction"
  | "vulnerability"
  | "physicsResist"
  | "blazeResist"
  | "frostResist"
  | "shockResist"
  | "blastResist"
  | "weaponResist"
  | "statusResist"
  | "critDmgReduction"
  | "weakspotDmgReduction"
  | "partRate"
  | "weakPartRate";

export const TARGET_NUMBERS: TargetNumber[] = [
  "damageReduction",
  "vulnerability",
  "physicsResist",
  "blazeResist",
  "frostResist",
  "shockResist",
  "blastResist",
  "weaponResist",
  "statusResist",
  "critDmgReduction",
  "weakspotDmgReduction",
  "partRate",
  "weakPartRate",
];

/** No damage of a kind (an enemy's buff: attack_type_ignore_dam_remote = 1, …). */
export type TargetImmunity = "all" | "weapon" | "status" | ResistElement;
export const TARGET_IMMUNITIES: TargetImmunity[] = ["all", "weapon", "status", ...RESIST_ELEMENTS];

/**
 * An enemy of the game data as the target (lib/enemies.ts): strings as typed. Choosing one sets the
 * class, species, reduction, resistances, immunities and body parts of the target (the user can
 * change them); its HP and immunity phases come from the game data at each calculation.
 */
export interface EnemyState {
  /** Prototype (combat_prototype_data). */
  id: string;
  /** "00" novice, "01" solo, "02" squad, "03" base raid. */
  mode: string;
  level: string;
  /** Dungeon grade "1"…"9", "99"; "0": none. */
  grade: string;
  /** Players in the open world, "1"…"4". */
  players: string;
  /** Scenario difficulty (difficulty_no), "" none. */
  stage: string;
  /** Body part of the normal hits and of the weakspot hits ("": none). */
  part: string;
  weakPart: string;
  /** HP as typed ("": from the game data). */
  hp: string;
  /** The immunity phases of the game data (HP threshold and duration). */
  phases: boolean;
  /** Phases of the enemy's skills (an assumption): count and seconds each, full immunity. */
  skillPhases: string;
  skillSeconds: string;
  skillFull: boolean;
  /** The fight ends with the kill (at most 600 s); off: the fight runs its duration. */
  untilKill: boolean;
}

export const defaultEnemyState = (id: string): EnemyState => ({
  id,
  mode: "01",
  level: "50",
  grade: "0",
  players: "1",
  stage: "",
  part: "",
  weakPart: "",
  hp: "",
  phases: true,
  skillPhases: "0",
  skillSeconds: "",
  skillFull: false,
  untilKill: true,
});

/** Restore an enemy choice (missing or broken: none). */
export function restoreEnemy(raw: unknown): EnemyState | null {
  if (!isObject(raw) || typeof raw.id !== "string" || !raw.id) return null;
  const out = defaultEnemyState(raw.id);
  for (const k of ["mode", "level", "grade", "players", "stage", "part", "weakPart", "hp", "skillPhases", "skillSeconds"] as const) {
    const v = raw[k];
    if (typeof v === "string") out[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = String(v);
  }
  for (const k of ["phases", "skillFull", "untilKill"] as const) if (typeof raw[k] === "boolean") out[k] = raw[k] as boolean;
  return out;
}

/** The target of a build (see lib/target.ts). */
export type TargetState = Record<TargetNumber, string> & {
  /** Enemy class; "any": not set, the highest enemy-type bonus counts (as in older versions). */
  enemyClass: EnemyClass;
  species: Species;
  /** Statuses that the target always has. */
  statuses: TargetStatus[];
  /** Kinds of damage that do not hurt the target (added later: none). */
  immune: TargetImmunity[];
  /** An enemy of the game data (added later: none, the training dummy of older versions). */
  enemy: EnemyState | null;
};

/** The training dummy: class and species not set, no reduction, no resistance, body part 100 %. */
export const DEFAULT_TARGET: TargetState = {
  enemyClass: "any",
  species: "any",
  damageReduction: "0",
  physicsResist: "0",
  blazeResist: "0",
  frostResist: "0",
  shockResist: "0",
  blastResist: "0",
  weaponResist: "0",
  statusResist: "0",
  critDmgReduction: "0",
  weakspotDmgReduction: "0",
  partRate: "100",
  weakPartRate: "",
  vulnerability: "0",
  statuses: [],
  immune: [],
  enemy: null,
};

export const defaultTarget = (): TargetState => ({ ...DEFAULT_TARGET, statuses: [], immune: [] });

/** Restore the target (missing in builds of older versions: the training dummy). */
export function restoreTarget(raw: unknown): TargetState {
  const out = defaultTarget();
  if (!isObject(raw)) return out;
  if (ENEMY_CLASSES.includes(raw.enemyClass as EnemyClass)) out.enemyClass = raw.enemyClass as EnemyClass;
  if (SPECIES.includes(raw.species as Species)) out.species = raw.species as Species;
  for (const k of TARGET_NUMBERS) {
    const v = raw[k];
    if (typeof v === "string") out[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = String(v);
  }
  if (Array.isArray(raw.statuses))
    out.statuses = TARGET_STATUSES.filter((s) => (raw.statuses as unknown[]).includes(s));
  if (Array.isArray(raw.immune)) out.immune = TARGET_IMMUNITIES.filter((s) => (raw.immune as unknown[]).includes(s));
  out.enemy = restoreEnemy(raw.enemy);
  return out;
}

/**
 * The plan of the weapon switches (see lib/simulation.ts SwapPlan): "auto" lets the simulation
 * search the best plan; "manual" uses the numbers below (strings as typed).
 */
export interface SwapPlanState {
  mode: "auto" | "manual";
  /** Heavy attacks of the melee weapon before the fight. */
  meleeHeavies: string;
  /** Shots of the secondary weapon at the start (0: start with the main weapon). */
  openShots: string;
  /** A phase with the secondary ends when its keyword's status is on the target. */
  untilStatus: boolean;
  /** Again with the secondary when the status ends in less than x s; empty = never. */
  refreshBelow: string;
  /** Shots per phase (with untilStatus: at most). */
  refreshShots: string;
  /** With an empty main magazine: the secondary's magazine first, then reload. */
  onEmpty: boolean;
  /** Kills of an object before the fight (melee kill switch; added later). */
  preKills: string;
  /** The kills with a heavy attack (else a light one). */
  killHeavy: boolean;
  /** Kills in the fight: none, every `killEvery` s, at each empty magazine (see lib/simulation.ts KillCycle). */
  killCycle: "off" | "every" | "reload";
  killEvery: string;
}

export const DEFAULT_SWAP_PLAN: SwapPlanState = {
  mode: "auto",
  meleeHeavies: "1",
  openShots: "1",
  untilStatus: true,
  refreshBelow: "1",
  refreshShots: "3",
  onEmpty: false,
  preKills: "1",
  killHeavy: false,
  killCycle: "every",
  killEvery: "10",
};

/** A second ranged weapon with its own weapon mod (one mod slot "weapon"). */
export interface SecondaryState {
  use: boolean;
  weaponId: string | null;
  tier: number;
  star: number;
  mods: ModSlotState[];
  /** Calibration of the secondary weapon (added later: none). */
  calib: CalibState;
  /** Ammunition of the secondary weapon (added later: the best one of its caliber). */
  ammo: AmmoState;
}

export interface MeleeState {
  use: boolean;
  /** MeleeWeapon.id (blueprint number), null = none. */
  weaponId: string | null;
  tier: number;
  star: number;
  /**
   * Trigger the kill effects of the build with this weapon: the player breaks objects (ice cubes of
   * the Sticky Ice Crystal) for a kill (an assumption; added later: off).
   */
  kill: boolean;
  /** Seconds of a light and of a heavy swing until it hits (strings as typed; empty: the default). */
  lightTime: string;
  heavyTime: string;
}

/** Seconds of a light and a heavy swing until it hits (assumption; the animations are not in the tables). */
export const DEFAULT_SWING_TIMES = { light: 0.5, heavy: 1 };

/**
 * Secondary and melee weapon of a build and the plan of the switches. Added later: older builds
 * get both switched off (their numbers stay the same).
 */
export interface LoadoutState {
  secondary: SecondaryState;
  melee: MeleeState;
  plan: SwapPlanState;
}

export const secondaryModSlot = (): ModSlotState[] => [
  { slot: "weapon", code: null, level: MAX_MOD_LEVEL, shiny: false, effects: {}, custom: [] },
];

export const defaultLoadout = (): LoadoutState => ({
  secondary: { use: false, weaponId: null, tier: 5, star: 1, mods: secondaryModSlot(), calib: defaultCalibState(), ammo: defaultAmmoState() },
  melee: { use: false, weaponId: null, tier: 5, star: 1, kill: false, lightTime: "", heavyTime: "" },
  plan: { ...DEFAULT_SWAP_PLAN },
});

/** Restore the loadout (missing in builds of older versions: no secondary, no melee). */
export function restoreLoadout(raw: unknown): LoadoutState {
  const out = defaultLoadout();
  if (!isObject(raw)) return out;
  const sec = isObject(raw.secondary) ? raw.secondary : {};
  out.secondary.use = sec.use === true;
  out.secondary.weaponId = typeof sec.weaponId === "string" && sec.weaponId ? sec.weaponId : null;
  out.secondary.tier = clampInt(sec.tier, 1, 9, 5);
  out.secondary.star = clampInt(sec.star, 1, 9, 1);
  out.secondary.mods = restoreSlots(sec.mods).filter((x) => x.slot === "weapon");
  out.secondary.calib = restoreCalibState(sec.calib);
  out.secondary.ammo = restoreAmmoState(sec.ammo);
  const mel = isObject(raw.melee) ? raw.melee : {};
  out.melee.use = mel.use === true;
  out.melee.weaponId = typeof mel.weaponId === "string" && mel.weaponId ? mel.weaponId : null;
  out.melee.tier = clampInt(mel.tier, 1, 9, 5);
  out.melee.star = clampInt(mel.star, 1, 9, 1);
  out.melee.kill = mel.kill === true;
  for (const k of ["lightTime", "heavyTime"] as const) {
    const v = mel[k];
    if (typeof v === "string") out.melee[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out.melee[k] = String(v);
  }
  const p = isObject(raw.plan) ? raw.plan : {};
  if (p.mode === "manual" || p.mode === "auto") out.plan.mode = p.mode;
  for (const k of ["meleeHeavies", "openShots", "refreshBelow", "refreshShots", "preKills", "killEvery"] as const) {
    const v = p[k];
    if (typeof v === "string") out.plan[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out.plan[k] = String(v);
  }
  if (typeof p.untilStatus === "boolean") out.plan.untilStatus = p.untilStatus;
  if (typeof p.onEmpty === "boolean") out.plan.onEmpty = p.onEmpty;
  if (typeof p.killHeavy === "boolean") out.plan.killHeavy = p.killHeavy;
  if (p.killCycle === "off" || p.killCycle === "every" || p.killCycle === "reload") out.plan.killCycle = p.killCycle;
  return out;
}

/** Everything of one build. Plain JSON. */
export interface BuildData {
  /** Weapon blueprint number, null = no weapon. */
  weaponId: string | null;
  tier: number;
  star: number;
  bonuses: Bonuses;
  /** The 7 mod slots (weapon + armor). */
  mods: ModSlotState[];
  armor: ArmorState;
  /** Cradle overrides (added later: older builds get an empty cradle). */
  cradle: CradleState;
  /** Combat simulation (added later: older builds get the defaults). */
  sim: SimSettingsState;
  /** The target (added later: older builds get the training dummy). */
  target: TargetState;
  /** Secondary and melee weapon, plan of the switches (added later: older builds get both off). */
  loadout: LoadoutState;
  /** The combat deviation (added later: older builds get none). */
  deviation: DeviationState;
  /** Calibration of the main weapon (added later: older builds get none). */
  calib: CalibState;
  /** Ammunition of the main weapon (added later: older builds get the best one of its caliber). */
  ammo: AmmoState;
  /** Food and drinks (added later: older builds get none). */
  food: FoodState;
  /**
   * The combat scenario (player HP and shield, time in the air, height, hits from behind, distance to
   * the target; see lib/scenario.ts). Added later: older builds get the default, the character that
   * the simulation assumed before (full HP, on the ground), and their falloff distance
   * (`bonuses.distance`) as the distance.
   */
  scenario: ScenarioState;
  /**
   * Places that make no damage difference ("Any", set by the build optimizer; see lib/wildcards.ts).
   * Added later: older builds have none. A mark ends when the user sets another item there.
   */
  wildcards: Wildcards;
}

export const defaultBuild = (): BuildData => ({
  weaponId: null,
  tier: 5,
  star: 1,
  bonuses: { ...DEFAULT_BONUSES },
  mods: defaultSlots(),
  armor: defaultArmorState(),
  cradle: defaultCradleState(),
  sim: { ...DEFAULT_SIM },
  target: defaultTarget(),
  loadout: defaultLoadout(),
  deviation: defaultDeviationState(),
  calib: defaultCalibState(),
  ammo: defaultAmmoState(),
  food: defaultFoodState(),
  scenario: defaultScenarioState(),
  wildcards: {},
});

/** A complete, independent build from stored or imported data (broken parts get defaults). */
export function restoreBuild(raw: unknown): BuildData {
  const out = defaultBuild();
  if (!isObject(raw)) return out;
  out.weaponId = typeof raw.weaponId === "string" ? raw.weaponId : null;
  out.tier = clampInt(raw.tier, 1, 9, 5);
  out.star = clampInt(raw.star, 1, 9, 1);
  out.bonuses = restoreBonuses(raw.bonuses);
  out.mods = restoreSlots(raw.mods);
  out.armor = restoreArmorState(raw.armor);
  out.cradle = restoreCradleState(raw.cradle);
  out.sim = restoreSim(raw.sim);
  out.target = restoreTarget(raw.target);
  out.loadout = restoreLoadout(raw.loadout);
  out.deviation = restoreDeviationState(raw.deviation);
  out.calib = restoreCalibState(raw.calib);
  out.ammo = restoreAmmoState(raw.ammo);
  out.food = restoreFoodState(raw.food);
  // older builds kept the distance of the falloff among the bonuses: now the scenario's distance
  out.scenario = restoreScenarioState(
    raw.scenario,
    isObject(raw.bonuses) ? raw.bonuses.distance : undefined,
    isObject(raw.sim) ? raw.sim.hitRate : undefined,
  );
  // only the marks whose place still has their item
  out.wildcards = restoreWildcards(raw.wildcards, out);
  return out;
}

/** A deep copy without references to the source (also of a reactive store). */
export const cloneBuild = (b: BuildData): BuildData => restoreBuild(JSON.parse(JSON.stringify(b)));

/** Whether two builds are the same in every setting. */
export const sameBuild = (a: BuildData, b: BuildData): boolean =>
  JSON.stringify(cloneBuild(a)) === JSON.stringify(cloneBuild(b));

/** Whether a build has no weapon, no mod, no armor part, no cradle override and no deviation (bonuses do not count). */
export const isEmptyBuild = (b: BuildData): boolean =>
  !b.weaponId &&
  !b.loadout.secondary.weaponId &&
  !b.loadout.melee.weaponId &&
  b.mods.every((m) => !m.code) &&
  b.armor.slots.every((s) => !s.id) &&
  b.cradle.slots.every((s) => !s) &&
  !b.deviation.id &&
  !b.food.items.length;

// ---------------------------------------------------------------- saved builds

export interface SavedBuild {
  id: string;
  name: string;
  /** Time of the last save (ms since 1970). */
  updatedAt: number;
  build: BuildData;
}

export type IdSource = () => string;

/** A random id (not a secret: it only has to be unique in the lists). */
export const newId: IdSource = () => {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID(); // secure contexts only
  if (typeof c?.getRandomValues === "function") {
    // getRandomValues also works without a secure context
    const b = c.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

/** An id from the source that no entry of the list has. */
function freshId(id: IdSource, list: { id: string }[]): string {
  for (;;) {
    const x = id();
    if (!list.some((e) => e.id === x)) return x;
  }
}

/** "Name", or "Name (2)", "Name (3)" … if the name is taken. */
export function uniqueName(name: string, taken: string[]): string {
  const base = name.trim() || "Build";
  if (!taken.includes(base)) return base;
  const stem = base.replace(/ \(\d+\)$/, "");
  for (let i = 2; ; i++) {
    const n = `${stem} (${i})`;
    if (!taken.includes(n)) return n;
  }
}

function restoreSaved(raw: unknown, id: IdSource = newId): SavedBuild[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedBuild[] = [];
  const ids = new Set<string>();
  for (const r of raw as unknown[]) {
    if (!isObject(r) || !isObject(r.build)) continue;
    let bid = typeof r.id === "string" && r.id ? r.id : id();
    if (ids.has(bid)) bid = id();
    ids.add(bid);
    out.push({
      id: bid,
      name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : "Build",
      updatedAt: typeof r.updatedAt === "number" && Number.isFinite(r.updatedAt) ? r.updatedAt : 0,
      build: restoreBuild(r.build),
    });
  }
  return out;
}

/** Save a build as a new entry (the name is made unique). Returns the new list and the id. */
export function addBuild(
  list: SavedBuild[],
  name: string,
  build: BuildData,
  now = Date.now(),
  id: IdSource = newId,
): { list: SavedBuild[]; id: string } {
  const entry: SavedBuild = {
    id: freshId(id, list),
    name: uniqueName(
      name,
      list.map((b) => b.name),
    ),
    updatedAt: now,
    build: cloneBuild(build),
  };
  return { list: [...list, entry], id: entry.id };
}

/** Overwrite a saved build (and its name, if given). An unknown id changes nothing. */
export function updateBuild(
  list: SavedBuild[],
  id: string,
  build: BuildData,
  name?: string,
  now = Date.now(),
): SavedBuild[] {
  return list.map((b) => {
    if (b.id !== id) return b;
    const others = list.filter((x) => x.id !== id).map((x) => x.name);
    return {
      id,
      name: name !== undefined && name.trim() ? uniqueName(name, others) : b.name,
      updatedAt: now,
      build: cloneBuild(build),
    };
  });
}

export function renameBuild(list: SavedBuild[], id: string, name: string): SavedBuild[] {
  if (!name.trim()) return list;
  const others = list.filter((x) => x.id !== id).map((x) => x.name);
  return list.map((b) => (b.id === id ? { ...b, name: uniqueName(name, others) } : b));
}

/** Copy a saved build; the copy comes right after the original. */
export function duplicateBuild(
  list: SavedBuild[],
  id: string,
  now = Date.now(),
  newIdOf: IdSource = newId,
): { list: SavedBuild[]; id: string | null } {
  const i = list.findIndex((b) => b.id === id);
  if (i < 0) return { list, id: null };
  const copy: SavedBuild = {
    id: freshId(newIdOf, list),
    name: uniqueName(
      list[i].name,
      list.map((b) => b.name),
    ),
    updatedAt: now,
    build: cloneBuild(list[i].build),
  };
  return { list: [...list.slice(0, i + 1), copy, ...list.slice(i + 1)], id: copy.id };
}

export const removeBuild = (list: SavedBuild[], id: string): SavedBuild[] => list.filter((b) => b.id !== id);

// ---------------------------------------------------------------- inventory

interface InventoryBase {
  id: string;
  /** The player's own name or note for the item ("crit roll", "for boss build"). */
  note: string;
}

export interface WeaponItem extends InventoryBase {
  kind: "weapon";
  weaponId: string;
  tier: number;
  star: number;
  /** Calibration of the weapon (lib/calibration.ts), missing = none. */
  calib?: Omit<CalibState, "effects">;
}

/** A melee weapon (MeleeWeapon.id). */
export interface MeleeItem extends InventoryBase {
  kind: "melee";
  weaponId: string;
  tier: number;
  star: number;
}

export interface ModItem extends InventoryBase {
  kind: "mod";
  code: string;
  level: number;
  shiny: boolean;
}

export interface ArmorItem extends InventoryBase {
  kind: "armor";
  /** ArmorPart.id. */
  partId: string;
  tier: number;
  star: number;
  /** Hide crafted into the part (item id), missing = none. */
  hide?: string;
}

/** A combat deviation with its Skill Rating and traits (see DeviationState). */
export interface DeviationItem extends InventoryBase {
  kind: "deviation";
  /** deviation_combat_config_data key. */
  deviationId: string;
  rating: number;
  /** Activity Rating (missing in older items: 5). */
  activity?: number;
  /** Trait ids, sorted. */
  traits: string[];
}

export type InventoryItem = WeaponItem | MeleeItem | ModItem | ArmorItem | DeviationItem;

/** An item without id and note: what is added to the inventory. */
export type NewInventoryItem =
  | Omit<WeaponItem, "id" | "note">
  | Omit<MeleeItem, "id" | "note">
  | Omit<ModItem, "id" | "note">
  | Omit<ArmorItem, "id" | "note">
  | Omit<DeviationItem, "id" | "note">;

/** Key of the game item with its upgrade state: two inventory entries with the same key are the same item. */
export function inventoryKey(i: NewInventoryItem): string {
  switch (i.kind) {
    case "weapon":
      return `weapon:${i.weaponId}:${i.tier}:${i.star}${i.calib?.print ? `:${calibKey(i.calib)}` : ""}`;
    case "melee":
      return `melee:${i.weaponId}:${i.tier}:${i.star}`;
    case "mod":
      return `mod:${i.code}:${i.level}:${i.shiny ? 1 : 0}`;
    case "armor":
      return `armor:${i.partId}:${i.tier}:${i.star}${i.hide ? `:${i.hide}` : ""}`;
    case "deviation":
      return `deviation:${i.deviationId}:${i.rating}:${i.activity ?? MAX_DEVIATION_RATING}:${[...i.traits].sort().join(",")}`;
  }
}

function restoreItem(r: unknown, id: IdSource): InventoryItem | null {
  if (!isObject(r)) return null;
  const base = { id: typeof r.id === "string" && r.id ? r.id : id(), note: typeof r.note === "string" ? r.note : "" };
  if (r.kind === "weapon" && typeof r.weaponId === "string") {
    const calib = calibItemOf(restoreCalibState(r.calib));
    return {
      ...base,
      kind: "weapon",
      weaponId: r.weaponId,
      tier: clampInt(r.tier, 1, 9, 5),
      star: clampInt(r.star, 1, 9, 1),
      ...(calib ? { calib } : {}),
    };
  }
  if (r.kind === "melee" && typeof r.weaponId === "string")
    return {
      ...base,
      kind: "melee",
      weaponId: r.weaponId,
      tier: clampInt(r.tier, 1, 9, 5),
      star: clampInt(r.star, 1, 9, 1),
    };
  if (r.kind === "mod" && typeof r.code === "string")
    return {
      ...base,
      kind: "mod",
      code: r.code,
      level: clampInt(r.level, 1, MAX_MOD_LEVEL, MAX_MOD_LEVEL),
      shiny: !!r.shiny,
    };
  if (r.kind === "armor" && typeof r.partId === "string")
    return {
      ...base,
      kind: "armor",
      partId: r.partId,
      tier: clampInt(r.tier, 1, 9, 5),
      star: clampInt(r.star, 1, 9, 1),
      ...(typeof r.hide === "string" && r.hide ? { hide: r.hide } : {}),
    };
  if (r.kind === "deviation" && typeof r.deviationId === "string" && r.deviationId)
    return {
      ...base,
      kind: "deviation",
      deviationId: r.deviationId,
      rating: clampInt(r.rating, 1, MAX_DEVIATION_RATING, MAX_DEVIATION_RATING),
      activity: clampInt(r.activity, 1, MAX_DEVIATION_RATING, MAX_DEVIATION_RATING),
      traits: Array.isArray(r.traits)
        ? [...new Set((r.traits as unknown[]).filter((x): x is string => typeof x === "string" && !!x))]
            .slice(0, DEVIATION_TRAITS)
            .sort()
        : [],
    };
  return null;
}

function restoreInventory(raw: unknown, id: IdSource = newId): InventoryItem[] {
  if (!Array.isArray(raw)) return [];
  const out: InventoryItem[] = [];
  const ids = new Set<string>();
  for (const r of raw as unknown[]) {
    const item = restoreItem(r, id);
    if (!item) continue;
    if (ids.has(item.id)) item.id = id();
    ids.add(item.id);
    out.push(item);
  }
  return out;
}

/** Whether the inventory has this item in this upgrade state. */
export const inInventory = (list: InventoryItem[], item: NewInventoryItem): boolean => {
  const key = inventoryKey(item);
  return list.some((x) => inventoryKey(x) === key);
};

/** Add an item unless the same item (same upgrade state) is already there. */
export function addInventoryItem(
  list: InventoryItem[],
  item: NewInventoryItem,
  id: IdSource = newId,
): { list: InventoryItem[]; added: boolean } {
  if (inInventory(list, item)) return { list, added: false };
  return { list: [...list, { ...item, id: freshId(id, list), note: "" } as InventoryItem], added: true };
}

/** The deviation of a build as an inventory item (null: none). */
export function deviationItem(d: DeviationState | undefined): Omit<DeviationItem, "id" | "note"> | null {
  return d?.id
    ? { kind: "deviation", deviationId: d.id, rating: d.rating, activity: d.activity, traits: [...d.traits].sort() }
    : null;
}

/** A gun with its calibration as an inventory item. */
export function weaponItem(weaponId: string, tier: number, star: number, calib?: CalibState): Omit<WeaponItem, "id" | "note"> {
  const c = calibItemOf(calib);
  return { kind: "weapon", weaponId, tier, star, ...(c ? { calib: c } : {}) };
}

/**
 * The weapons (main, secondary, melee), the mods, the armor parts (with their hides) and the
 * deviation of a build as inventory items.
 */
export function buildItems(b: BuildData): NewInventoryItem[] {
  const out: NewInventoryItem[] = [];
  if (b.weaponId) out.push(weaponItem(b.weaponId, b.tier, b.star, b.calib));
  const sec = b.loadout.secondary;
  if (sec.weaponId) out.push(weaponItem(sec.weaponId, sec.tier, sec.star, sec.calib));
  const mel = b.loadout.melee;
  if (mel.weaponId) out.push({ kind: "melee", weaponId: mel.weaponId, tier: mel.tier, star: mel.star });
  for (const m of [...b.mods, ...sec.mods])
    if (m.code) out.push({ kind: "mod", code: m.code, level: m.level, shiny: m.shiny });
  for (const s of b.armor.slots)
    if (s.id)
      out.push({ kind: "armor", partId: s.id, tier: s.tier, star: s.star, ...(s.hide ? { hide: s.hide } : {}) });
  const dev = deviationItem(b.deviation);
  if (dev) out.push(dev);
  return out;
}

/** Add every item of a build that is not in the inventory yet. Returns the number of new items. */
export function addBuildItems(
  list: InventoryItem[],
  b: BuildData,
  id: IdSource = newId,
): { list: InventoryItem[]; added: number } {
  let added = 0;
  for (const item of buildItems(b)) {
    const r = addInventoryItem(list, item, id);
    list = r.list;
    if (r.added) added++;
  }
  return { list, added };
}

export const removeInventoryItem = (list: InventoryItem[], id: string): InventoryItem[] =>
  list.filter((x) => x.id !== id);

// ---------------------------------------------------------------- storage

/** What the functions need of localStorage. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const STORAGE_KEYS = {
  current: "oh-current-v2",
  builds: "oh-builds-v1",
  inventory: "oh-inventory-v1",
  /** Older formats: read for the migration, never written. */
  legacyCalculator: "oh-calculator-v1",
  legacyArmor: "oh-armor-v1",
} as const;

/** B of the comparison is this copy of a build ("snapshot") … */
export const COMPARE_SNAPSHOT = "snapshot";

export interface CurrentState {
  /** The build in the calculator. */
  build: BuildData;
  /** The name in the name field (of the saved build, or typed for the next save). */
  name: string;
  /** The saved build that it was loaded from or saved to, null = not saved yet. */
  activeId: string | null;
  /** B of the comparison: COMPARE_SNAPSHOT, the id of a saved build, or null = no comparison. */
  compare: string | null;
  /** A copy of a build to compare with ("take the current build as B, change one thing"). */
  snapshot: { name: string; build: BuildData } | null;
}

export const defaultCurrent = (): CurrentState => ({
  build: defaultBuild(),
  name: "",
  activeId: null,
  compare: null,
  snapshot: null,
});

function parse(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * The build from the older keys (oh-calculator-v1: weapon, bonuses, mods; oh-armor-v1: armor),
 * or null if neither has usable data.
 */
export function migrateLegacy(calculator: string | null, armor: string | null): BuildData | null {
  const c = parse(calculator);
  const a = parse(armor);
  if (!isObject(c) && !isObject(a)) return null;
  return restoreBuild({ ...(isObject(c) ? c : {}), armor: isObject(a) ? a : undefined });
}

/** The calculator state. Without oh-current-v2 the older settings are taken over. */
export function loadCurrent(store: KeyValueStore): CurrentState {
  const out = defaultCurrent();
  const raw = parse(store.getItem(STORAGE_KEYS.current));
  if (isObject(raw)) {
    out.build = restoreBuild(raw.build);
    out.name = typeof raw.name === "string" ? raw.name : "";
    out.activeId = typeof raw.activeId === "string" ? raw.activeId : null;
    out.compare = typeof raw.compare === "string" ? raw.compare : null;
    if (isObject(raw.snapshot) && isObject(raw.snapshot.build))
      out.snapshot = {
        name: typeof raw.snapshot.name === "string" ? raw.snapshot.name : "",
        build: restoreBuild(raw.snapshot.build),
      };
    if (out.compare === COMPARE_SNAPSHOT && !out.snapshot) out.compare = null;
    return out;
  }
  const old = migrateLegacy(store.getItem(STORAGE_KEYS.legacyCalculator), store.getItem(STORAGE_KEYS.legacyArmor));
  if (old) out.build = old;
  return out;
}

export function saveCurrent(store: KeyValueStore, state: CurrentState): void {
  store.setItem(STORAGE_KEYS.current, JSON.stringify(state));
}

export const loadBuilds = (store: KeyValueStore): SavedBuild[] => restoreSaved(parse(store.getItem(STORAGE_KEYS.builds)));

export function saveBuilds(store: KeyValueStore, list: SavedBuild[]): void {
  store.setItem(STORAGE_KEYS.builds, JSON.stringify(list));
}

export const loadInventory = (store: KeyValueStore): InventoryItem[] =>
  restoreInventory(parse(store.getItem(STORAGE_KEYS.inventory)));

export function saveInventory(store: KeyValueStore, list: InventoryItem[]): void {
  store.setItem(STORAGE_KEYS.inventory, JSON.stringify(list));
}

// ---------------------------------------------------------------- export / import

export const EXPORT_FORMAT = "once-human-tools";
export const EXPORT_VERSION = 1;

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  builds: SavedBuild[];
  inventory: InventoryItem[];
}

/** Builds and inventory as the text of a JSON file (to share with friends or as a backup). */
export function exportJson(builds: SavedBuild[], inventory: InventoryItem[], now = new Date()): string {
  const file: ExportFile = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    builds,
    inventory,
  };
  return JSON.stringify(file, null, 1);
}

export class ImportError extends Error {
  constructor(public code: "not-json" | "wrong-format" | "newer-version") {
    super(code);
  }
}

/** Read the text of an export file. Throws ImportError if it is not one. */
export function parseImport(text: string): { builds: SavedBuild[]; inventory: InventoryItem[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ImportError("not-json");
  }
  if (!isObject(raw) || raw.format !== EXPORT_FORMAT) throw new ImportError("wrong-format");
  if (typeof raw.version !== "number" || raw.version > EXPORT_VERSION) throw new ImportError("newer-version");
  return { builds: restoreSaved(raw.builds), inventory: restoreInventory(raw.inventory) };
}

/**
 * Add imported builds and items to the own lists. Nothing is overwritten: an imported build
 * always becomes a new entry (new id, unique name) unless the same build with the same name
 * exists; an item is added unless the inventory has it.
 */
export function mergeImport(
  builds: SavedBuild[],
  inventory: InventoryItem[],
  imported: { builds: SavedBuild[]; inventory: InventoryItem[] },
  id: IdSource = newId,
): { builds: SavedBuild[]; inventory: InventoryItem[]; addedBuilds: number; addedItems: number } {
  let addedBuilds = 0;
  let addedItems = 0;
  let outBuilds = builds;
  for (const b of imported.builds) {
    if (outBuilds.some((x) => x.name === b.name && sameBuild(x.build, b.build))) continue;
    const entry: SavedBuild = {
      id: freshId(id, outBuilds),
      name: uniqueName(
        b.name,
        outBuilds.map((x) => x.name),
      ),
      updatedAt: b.updatedAt,
      build: cloneBuild(b.build),
    };
    outBuilds = [...outBuilds, entry];
    addedBuilds++;
  }
  let outInventory = inventory;
  for (const item of imported.inventory) {
    if (inInventory(outInventory, item)) continue;
    outInventory = [...outInventory, { ...item, id: freshId(id, outInventory) }];
    addedItems++;
  }
  return { builds: outBuilds, inventory: outInventory, addedBuilds, addedItems };
}
