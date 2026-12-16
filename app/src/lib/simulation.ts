/**
 * Combat simulation: a fight shot by shot over a time span (e.g. 60 s), with the logic trees
 * of the weapon trait, the mods and the armor (sim-tree.ts) and the damage model of
 * damage.ts. Effects that depend on the course of the fight (stacks, durations, the last
 * bullet of the magazine, "until the next reload", "every n-th hit", cooldowns, extra
 * triggers) come from the trees.
 *
 * Course of a shot (see docs/research.md, section "Simulation"):
 *   1. the magazine loses a bullet: event "cur_clip_left changed", then "shot fired";
 *   2. hit or miss (hit rate), weakspot (weakspot rate), crit (crit rate);
 *   3. weapon damage with the values of this moment (damage.ts), then the event "hit"
 *      (keyword procs and other effects of the trees happen here);
 *   4. with an empty magazine: reload (interval + reload time), event "reload".
 * Keyword procs (a tree casts the keyword buff) deal the keyword damage of damage.ts at once
 * (Shrapnel, Bounce, Power Surge, Unstable Bomber) or start stacks / traps with their own
 * duration that tick (Burn, Frost Vortex). Buff keywords (mark, Fortress Warfare, Fast
 * Gunner) are on while their duration runs.
 *
 * Modes: "expected" (default) uses evenly spread outcomes for chances (a Weyl sequence per
 * random source: reproducible, the same share as the chance) and the expected crit and
 * weakspot share for the damage of a hit; "random" draws every outcome with a seeded
 * generator (Monte Carlo, several runs).
 *
 * No framework code here; the input is plain JSON (it can go to a web worker).
 */
import type { Value } from "./bindict";
import {
  computeDamage,
  keywordHit,
  type DamageInput,
  type DamageResult,
  type KeywordBuffValues,
} from "./damage";
import { FAST_GUNNER_ATTACK_PER_STACK, KEYWORD_SPECS, type Element, type KeywordId, type KeywordParams } from "./keywords";
import {
  bucketOf,
  bucketOfBase,
  isAbsoluteBucket,
  KEYWORD_STATS,
  keywordBucket,
  parseKeywordBucket,
  parseStatusStatBucket,
  statusStatsOf,
  type BucketTotals,
  type ModelBucket,
} from "./mods";
import {
  buffKey,
  killOf,
  limitOf,
  TreeRuntime,
  type AttrLimit,
  type BuffInst,
  KEYWORD_AREA_STATE,
  KEYWORD_HIT_EVENTS,
  RELOAD_STATE,
  SHOOT_STATE,
  WEAPON_SWITCH_STATE,
  type AttrChange,
  type OwnHit,
  type RuntimeHost,
  type SimProgram,
  type Unit,
} from "./sim-tree";
import {
  ANY_TARGET,
  countsAgainst,
  DUMMY_TARGET,
  STATUS_OF_KEYWORD,
  TARGET_STATUSES,
  targetAttr,
  type TargetKind,
  type TargetStatus,
} from "./target";
import { targetWith, type TargetDelta } from "./deviations";
import { LogSink, type LogBuffState, type SimLog } from "./sim-log";

/** element_type of the hits of a keyword (element_type_data; physics 0: Shrapnel, Bounce). */
const ELEMENT_TYPE: Record<Element, number> = { blaze: 1, frost: 2, shock: 3, blast: 6 };
const elementOf = (kwp: KeywordParams | null): number => (kwp?.element ? ELEMENT_TYPE[kwp.element] : 0);

export type SimMode = "expected" | "random";

export interface SimSettings {
  /** Seconds. */
  duration: number;
  /** Share of shots that hit, 0..1. */
  hitRate: number;
  /** Share of hits on a weakspot, 0..1. */
  weakspotRate: number;
  mode: SimMode;
  /** Runs in the random mode. */
  runs: number;
  seed: number;
  /**
   * Burst: the fight ends when the first magazine of the main weapon is empty, and only the damage
   * up to that moment counts (`total`; `dps` = total / the time of the last shot; see BurstSettings).
   * Missing: the fight over `duration` with reloads (sustained).
   */
  burst?: BurstSettings | null;
}

/**
 * The burst of one magazine (the build optimizer, see docs/research.md "Build optimizer").
 * `prep` true: what the simulation can do before the fight runs (heavy attacks and kills with the
 * melee weapon, the opening shots of the secondary weapon, the deviation skills; the plan and the
 * timings are searched for the most burst damage). False: a cold start: only the main weapon, no
 * deviation skills. The damage of the secondary weapon never counts (it prepares, e.g. the mark).
 */
export interface BurstSettings {
  prep: boolean;
  /**
   * Seconds after the last shot in which the damage over time of the main weapon's keyword that is
   * on the target (Burn stacks, Frost Vortex traps) still counts, until it ends. No new shots, no
   * new procs, no other damage. Missing or 0: the burst ends with the last shot.
   */
  tail?: number;
}

export const DEFAULT_SIM_SETTINGS: SimSettings = {
  duration: 60,
  hitRate: 1,
  weakspotRate: 0,
  mode: "expected",
  runs: 50,
  seed: 1,
};

/** A buff that runs from the start (weapon trait, mod effect, armor effect). */
export interface SimRoot {
  buffId: number;
  level: number;
}

/** A buff whose stacks the result follows over time. */
export interface SimTrack {
  /** Buff key ("id:level") or "kw" for the stacks / traps of the keyword. */
  key: string;
  id: number;
}

export interface SimInput {
  /** The damage model input with the static values (effects that the trees run are left out). */
  base: DamageInput;
  /** Static bucket totals of the build (for the attributes that the trees read). */
  totals: BucketTotals;
  /** keyword_status_id of the weapon's keyword (0 = none). */
  keywordStatus: number;
  /** The keyword buff (110100000 Shrapnel, ...), 0 = none. */
  keywordBuffId: number;
  /**
   * "tree": keyword procs come from the trees (a cast of the keyword buff); "chance": a proc
   * with the chance per shot of the average model (the tree cannot be run, or the user set
   * the chance).
   */
  trigger: "tree" | "chance";
  program: SimProgram;
  roots: SimRoot[];
  track: SimTrack[];
  weaponType: number;
  /** Item number of the weapon (its tier) for the item checks of the trees (missing: not known). */
  weaponNo?: number;
  /**
   * Class and species of the target: attribute changes of the trees against another class
   * or species do not count (default: not set, every change counts as in older versions).
   */
  target?: TargetKind;
  /**
   * Attribute changes ("buff:node|attribute") of the trees that do not count: effects the user
   * switched off, and assumptions that the static input counts with their uptime (see sim-calc.ts).
   */
  muted?: string[];
  /** Effects whose activity the result reports (SimResult.effectStats). */
  watch?: SimWatch[];
  /**
   * Caps on attributes that effects of the build set for as long as they exist (NodeLimitAttr on
   * the entry flow of a static effect, e.g. the Gas-tight Helmet: at most 1 Shrapnel hit part).
   * The caps of the trees that run come on top (`TreeRuntime.attrLimits`).
   */
  limits?: AttrLimit[];
  /**
   * Weapon switches (see docs/research.md, "Weapon swap"). Without a secondary and a melee
   * weapon the fight is the one of older versions (one weapon, one weapon switch at the start).
   */
  loadout?: SimLoadout;
  /** The skills of the combat deviation that the player casts (missing: none). */
  skills?: SimSkill[];
  /**
   * Seconds to draw the main weapon (equip_gun_time, without speed bonuses) when no loadout gives it: the
   * draw after a skill that hides the weapon (SimSkill.redraw). Missing: 0.5.
   */
  equipTime?: number;
  /**
   * Debuffs of the combat deviation's own hits ("marks the weakspot upon hit … for 5 s"): each hit
   * puts the change of the target's numbers on for `duration` s. `key`: the effect (its activity in
   * the result). Missing: none.
   */
  devDebuffs?: { key: string; target: TargetDelta; duration: number }[];
  /** The player's summons in the fight (summer_checker; 4: the combat deviation); missing: none. */
  summons?: number[];
  /**
   * The character of the combat scenario (see lib/scenario.ts): the player's HP in % for the HP
   * checks of the trees (missing: full HP, as in older versions); the distance to the target in m
   * for the distance checks of the trees (Precision Load; missing: such checks do not run).
   */
  scenario?: { playerHp: number; distance?: number; targetClass?: number; airborne?: number };
  /**
   * The enemy of the game data (lib/enemies.ts): its HP as a pool, its immunity phases and the end
   * of the fight at the kill. Missing: the training dummy of older versions (it does not die).
   */
  enemy?: SimEnemy;
}

/**
 * An immunity phase of the enemy: when its HP falls to `at` (share of the max), "lock" keeps the HP
 * at `lock` until `seconds` after that moment (NodeLockHp, the lock exists from the start), and
 * "invincible" takes no damage for `seconds` (NodeSwitchInvincible). `full`: the hits are not
 * processed at all (FULL invincibility: no hit events for the trees); else the hits deal 0 and their
 * triggers run (LOW invincibility, an HP lock). `skill`: a phase of the enemy's skills that the user
 * set (an assumption).
 */
export interface SimPhase {
  kind: "lock" | "invincible";
  at: number;
  lock: number;
  seconds: number;
  full?: boolean;
  skill?: boolean;
}

/** Seconds that a fight until the kill runs at most (SimEnemy.endOnKill). */
export const KILL_LIMIT = 600;

/** The enemy of a fight (see SimInput.enemy). */
export interface SimEnemy {
  /** Max HP. */
  hp: number;
  phases: SimPhase[];
  /** The HP never falls below this share (a lock without an end: the enemy dies only by a script). */
  floor?: number;
  /** The fight ends with the kill (else it runs its duration; damage after the kill does not count). */
  endOnKill: boolean;
}

/** A phase of a fight: from, to, kind, a skill phase of the user. */
export interface SimFoePhase {
  from: number;
  to: number;
  kind: SimPhase["kind"];
  skill?: boolean;
}

/** The enemy's side of a fight (SimResult.kill). */
export interface SimFoe {
  hp: number;
  /** Second of the kill (mean of the runs that killed); null: not killed. */
  at: number | null;
  /** The kill ended the fight (SimEnemy.endOnKill): `settings.duration` of the result is its time. */
  ends: boolean;
  /** Runs that killed (random mode), of all runs. */
  killed: number;
  /** HP left at the end of the fight (share of the max, mean). */
  left: number;
  /** Damage of the hits that the phases took (0 damage), and the seconds of the phases. */
  lost: number;
  immune: number;
  /** The phases of the first run: from, to, kind, skill. */
  phases: SimFoePhase[];
  /** HP share at the end of each second (first run). */
  course: number[];
}

/**
 * When the simulation casts a skill of the combat deviation: as soon as it is ready, before the last
 * bullet of the magazine (it is fired with the skill's buffs; Finale: its last-bullet bonus), or at
 * the start of a reload (the hands are busy anyway).
 */
export type SkillTiming = "ready" | "lastBullet" | "reload";
export const SKILL_TIMINGS: SkillTiming[] = ["ready", "lastBullet", "reload"];

/**
 * A skill of the combat deviation that the player casts (battle skill, ultimate; see
 * deviations.ts DeviationActive). Plain data.
 */
export interface SimSkill {
  kind: "battle" | "ultimate";
  /** Cooldown in s with the Activity Rating (0: none). */
  cd: number;
  /** Uses before the cooldown; a used one comes back after `cd` (one at a time). */
  charges: number;
  /** Deviant Power: ready when it is full; the cast uses it all; it refills by perSecond (from `start`). */
  energy: { max: number; start: number; perSecond: number } | null;
  /** Seconds after the cast in which the player cannot shoot. */
  busy: number;
  /**
   * Seconds after the cast at which the player draws the weapon again with the take-out behaviour (a hold
   * change, StateAction.HOLD_CHANGE 45): the trees see the weapon switch state (enter, then leave after the
   * weapon's draw time), no switch event (the weapon stays the same item); the hands stay busy until the
   * weapon is drawn. Missing: the skill does not hide the weapon that way. See docs/research.md, "The cast
   * and the weapon switch state".
   */
  redraw?: number;
  /** Buffs that the skill's window puts on the player (for SimSkillHits.debuffs `ifBuff`). */
  buffs?: number[];
  /**
   * Keyword events of the skill's trees (NodeTriggerKeywordEvent, e.g. 2001010 "me01_skill01"): sent to the
   * trees at the start of the skill's tree (traits that react to a skill cast).
   */
  keywordEvents?: { id: number; at: number }[];
  /** Hits on the target (see SimSkillHits); null: none. */
  hits: SimSkillHits | null;
  /** More groups of hits of the same cast (a summon's arrival and its later attacks). */
  more?: SimSkillHits[];
  /** Share of the magazine that the cast adds (1 = full). */
  refill: number;
  /**
   * The buff of the skill: seconds, bucket changes on the player, changes of the target's numbers
   * (`targetDuration` s after the end of the buff), share of hits made weakspot hits.
   */
  window: {
    duration: number;
    buckets: Partial<Record<ModelBucket, number>>;
    target: TargetDelta;
    targetDuration: number;
    weakspot: number;
  } | null;
  /** "auto": the simulation tries the timings and keeps the best. */
  timing: SkillTiming | "auto";
}

/**
 * A group of hits of a skill cast: count, attack value per point of Psi Intensity, attack type, element; first
 * hit and spacing (s). `flight`: the missiles fly to the target (m/s, m/s²): the first hit comes `delay` + the
 * flight time over the distance of the combat scenario (SKILL_FLIGHT_DISTANCE without one). `range`: the skill
 * finds no target beyond these metres (no hits).
 */
export interface SimSkillHits {
  count: number;
  attackPerPsi: number;
  attackType: number;
  element: number;
  /**
   * Keyword procs that the hits of one cast on the target can cause at most, counted for the hits that are
   * not weakspot hits (all `count` hits deal damage and are events; the first ones whose trigger succeeds
   * count). Missing: no limit (observed rule of a behaviour, see OBSERVED_SKILL_PROCS in deviations.ts).
   */
  procs?: number;
  delay: number;
  spacing: number;
  flight?: { speed: number; acc: number };
  range?: number;
  /**
   * The `count` hits come again: `ticks` times, every `every` s (a field that checks its area again, the
   * loop of a summon). Missing: once.
   */
  every?: number;
  ticks?: number;
  /**
   * The field moves away from the player along the ground: its centre starts `from` m ahead and moves
   * `speed` m/s; a check hits the target when it is within `half` m of the centre (the target stands at the
   * distance of the combat scenario).
   */
  zone?: { from: number; speed: number; half: number };
  /**
   * Debuffs that each hit puts on the target for `duration` s (a hit again renews them); `ifBuff`: only while
   * the player has this buff (the window of another skill of the deviation).
   */
  debuffs?: { target: TargetDelta; duration: number; ifBuff?: number }[];
}

/** Metres to the target for the flight of a skill's missiles when the combat scenario has no distance. */
export const SKILL_FLIGHT_DISTANCE = 20;

/** Seconds of a missile's flight over `distance` m: speed × t + acc × t² / 2 = distance (none: 0). */
export function flightTime(flight: { speed: number; acc: number } | undefined, distance: number): number {
  if (!flight || !(distance > 0)) return 0;
  const { speed, acc } = flight;
  if (acc > 0) return (-Math.max(0, speed) + Math.sqrt(Math.max(0, speed) ** 2 + 2 * acc * distance)) / acc;
  return speed > 0 ? distance / speed : 0;
}

/** A cast of a deviation skill in the fight. */
export interface SimCast {
  at: number;
  kind: SimSkill["kind"];
  /** End of its buff (= at without one). */
  until: number;
}

/** A weapon of the loadout besides the main weapon (the main weapon is SimInput itself). */
export interface SimArm {
  base: DamageInput;
  totals: BucketTotals;
  keywordStatus: number;
  keywordBuffId: number;
  trigger: "tree" | "chance";
  /** Roots bound to this weapon (trait, weapon mod): they run while it is in hand. */
  roots: SimRoot[];
  weaponType: number;
  /** Item number of the weapon (its tier), see SimInput.weaponNo. */
  weaponNo?: number;
  /** Seconds to draw and to put away the weapon in a switch (without speed bonuses). */
  equipTime: number;
  unequipTime: number;
  /** Seconds after a shot before a switch can start (shoot_back_swing_time; at most the shot interval). */
  recovery: number;
}

/** The melee weapon: heavy attacks before the fight (see SwapPlan.meleeHeavies). */
export interface SimMeleeArm extends SimArm {
  /** Damage of one heavy attack (rough: Attack × heavy factor with crit; see sim-calc.ts). */
  heavyDamage: number;
  /**
   * Kills of an object (an ice cube of the Sticky Ice Crystal) with this weapon: they trigger the
   * kill effects of the trees (null: switched off; the kills of a plan do nothing).
   */
  kill?: SimKill | null;
}

/**
 * The kill of an object with the melee weapon (see docs/research.md, "Melee kill trigger"): the
 * object is not the target, so its hits deal no damage to the target.
 */
export interface SimKill {
  /** Seconds of one swing until it hits (from the draw or the hit before; assumption of the user). */
  lightTime: number;
  heavyTime: number;
  /** Hits until the object breaks (its HP / the damage of a hit, rounded up; at least 1). */
  lightSwings: number;
  heavySwings: number;
  /** Damage of one hit on the object (for the events of the trees). */
  lightHit: number;
  heavyHit: number;
}

/** Kills in the fight: none, every `killEvery` s, or at each empty magazine of the main weapon (before its reload). */
export type KillCycle = "off" | "every" | "reload";
export const KILL_CYCLES: KillCycle[] = ["off", "every", "reload"];

export interface SimLoadout {
  /** Roots of SimInput.roots that belong to the main weapon (trait, weapon mod). */
  mainRoots: SimRoot[];
  mainEquipTime: number;
  mainUnequipTime: number;
  mainRecovery: number;
  secondary: SimArm | null;
  melee: SimMeleeArm | null;
  /** "auto": the simulation searches the best plan (SimResult.plan); "manual": this plan. */
  plan: { mode: "auto" } | { mode: "manual"; plan: SwapPlan };
}

/**
 * When the simulation switches weapons. One plan for all fights: the optimizer tries a small set
 * of these (see searchPlans).
 */
export interface SwapPlan {
  /** Heavy attacks of the melee weapon before the fight (0 = no melee). */
  meleeHeavies: number;
  /** Shots of the secondary weapon at the start of the fight (0 = start with the main weapon). */
  openShots: number;
  /** A phase with the secondary ends as soon as the status of its keyword is on the target. */
  untilStatus: boolean;
  /**
   * Take the secondary again when the status of its keyword on the target ends in less than this
   * many seconds (or is not there); null = never.
   */
  refreshBelow: number | null;
  /** Shots of the secondary in such a phase (with untilStatus: at most). */
  refreshShots: number;
  /** With an empty main magazine: fire the secondary's magazine first, then reload the main weapon. */
  onEmpty: boolean;
  /** Kills of an object with the melee weapon before the fight (0–3; after the heavy attacks). Needs SimMeleeArm.kill. */
  preKills: number;
  /** The kills with a heavy attack (else a light one). */
  killHeavy: boolean;
  /** Kills in the fight (see KillCycle). */
  killCycle: KillCycle;
  /** Seconds from one kill to the next with the cycle "every". */
  killEvery: number;
}

/** Only the main weapon. */
export const MAIN_ONLY: SwapPlan = {
  meleeHeavies: 0,
  openShots: 0,
  untilStatus: true,
  refreshBelow: null,
  refreshShots: 1,
  onEmpty: false,
  preKills: 0,
  killHeavy: false,
  killCycle: "off",
  killEvery: 10,
};

/** Seconds between two heavy attacks before the fight (no data: assumption). */
export const MELEE_HEAVY_INTERVAL = 1.5;
/** Seconds from drawing the melee weapon to the first heavy hit (assumption). */
export const MELEE_WINDUP = 1;
/** Seconds without a new refresh after a phase that did not put the status on the target. */
export const REFRESH_RETRY = 3;

/**
 * Seconds without a hit until the player is out of combat (char_property_data out_of_fight_time,
 * init 6; CompBattleInfoServer.start_exit_fight_status), the default when the program has none.
 */
export const OUT_OF_FIGHT_TIME = 6;
/** Run speed in m/s (char_property_data run_speed, init 3.75): the speed in the air, the default. */
export const RUN_SPEED = 3.75;

export type ArmKey = "main" | "secondary" | "melee";

/** A weapon switch in the fight. */
export interface SimSwap {
  /** Start of the switch (s; negative: before the fight). */
  at: number;
  /** Seconds until the next weapon is in hand. */
  time: number;
  from: ArmKey;
  to: ArmKey;
  /** Buffs on the player that the switch ended or reduced (id, stacks before and after). */
  reset: { id: number; before: number; after: number }[];
}

/** Which weapon is in hand from `from` to `to` (s); "switch": between two weapons. */
export interface SimSegment {
  from: number;
  to: number;
  arm: ArmKey | "switch";
}

/** A status on the target or a buff keyword on the player, from `from` to `to` (s). */
export interface SimWindow {
  /** "deviation": the buff of a deviation skill on the player; "kill": a buff that a kill cast (`buff`). */
  kind: TargetStatus | "fortress" | "deviation" | "kill";
  from: number;
  to: number;
  /** The buff of a "kill" window. */
  buff?: number;
}

/** A kill of the melee kill cycle (s; negative: before the fight). */
export interface SimKillEvent {
  at: number;
  heavy: boolean;
}

/** The plan of a fight with weapon switches. */
export interface SimPlanResult {
  mode: "auto" | "manual";
  plan: SwapPlan;
  /** DPS with only the main weapon (same mode and settings). */
  baselineDps: number;
  /** Plans the optimizer tried (auto). */
  tried: number;
  /** Milliseconds of the search (auto). */
  searchMs: number;
}

/** An effect of the calculator that the simulation follows: its changes of one attribute. */
export interface SimWatch {
  id: string;
  attr: string;
  /** "buff:node" of the changes (all steps of a course). */
  sources: string[];
  /** The effect is tagged "on a shot" (it holds for one shot): shown by its events (see isEventBound). */
  shot?: boolean;
}

/** Events of a followed effect in one run (the sums behind EffectStat). */
interface EffectEvents {
  starts: number;
  stacks: number;
  value: number;
  onLast: number;
  consumed: number;
  /** Consumed while a shot was running. */
  byShot: number;
  /** Seconds of the finished activations. */
  life: number;
  /** Records of the activation that are live (empty: the effect is off) and when it started. */
  live: Set<unknown>;
  since: number;
  /**
   * The last record went away at `at`: the activation ends if no record starts at the same
   * moment (a stacked effect is replaced by a new record when its stacks change).
   */
  ended: { at: number; consumed: boolean; byShot: boolean } | null;
}

/** An activation that ended is counted: its life, and whether a shot or hit used it up. */
function settleEvents(e: EffectEvents): void {
  if (!e.ended) return;
  e.life += e.ended.at - e.since;
  if (e.ended.consumed) e.consumed++;
  if (e.ended.byShot) e.byShot++;
  e.ended = null;
}

/** Activity of a followed effect in the fight. */
export interface EffectStat {
  /** Share of the fight with the effect active (0..1). */
  active: number;
  /** Mean stacks while active (the level of the change, or the buff's stacks). */
  stacks: number;
  /** Mean value over the fight (fraction as in AttrEffect.value, e.g. 0.1 = +10 %). */
  value: number;
  /** Activations in the fight (the effect goes from off to on; more stacks of a live effect do not count). */
  activations: number;
  /** Mean stacks of an activation when it starts. */
  startStacks: number;
  /** Mean value of an activation when it starts (fraction; a flat count like extra triggers as is). */
  startValue: number;
  /** Activations that started on the last bullet of a magazine, on the shot before it (that arms the last bullet) or up to 0.5 s after one of them. */
  onLastBullet: number;
  /** Last bullets in the fight (of the weapon the effect belongs to): the "y" of "x of y last bullets". */
  lastBullets: number;
  /** Activations that a shot or hit used up (the tree removed them, or their weapon hits ran out). */
  consumed: number;
  /** Mean seconds an activation lasted (an open one counts to the end of the fight). */
  lifetime: number;
  /**
   * The effect is bound to a shot or hit, not to time: "% active" misleads, so show the events
   * (see eventBound). Else it is a lasting buff and "Ø stacks · % active" is the figure.
   */
  eventBound: boolean;
}

/**
 * The rule that decides which figure an effect gets. An effect is event-bound when its tags say so
 * (`tagged`: the condition "on a shot", SimWatch.shot), or when its activations are shorter than `EVENT_LIFE` s on average (the 0.1 s sampling of the uptime cannot
 * tell them), or when half of its activations or more are used up by a shot or hit ("until the
 * next hit", "for the next shots") and its stacks do not grow after the start (a buff that builds
 * up stacks over time, like Reverb, is a lasting buff). Everything else is a lasting buff with
 * "Ø stacks · % active": one that only the clock (expiry), a weapon switch, a reload or the end
 * of the fight ends stays one.
 */
export const EVENT_LIFE = 0.5;
/** Seconds after a shot in which an activation still counts for that shot (a tree's delay). */
const SHOT_LINGER = 0.5;
export function isEventBound(a: {
  tagged: boolean;
  activations: number;
  lifetime: number;
  consumedByShot: number;
  grows: boolean;
}): boolean {
  if (a.tagged) return true;
  if (a.activations <= 0) return false;
  return a.lifetime < EVENT_LIFE || (!a.grows && a.consumedByShot >= a.activations / 2);
}

/** Damage by source. */
export interface SourceSplit {
  weapon: number;
  /** Keyword hits of the normal procs (one proc = the base count of hits). */
  keyword: number;
  /** Ticks of Burn / Frost Vortex. */
  dot: number;
  /** Extra keyword hits from the trees (more triggers or parts than the base). */
  extra: number;
  /** Own hits of the combat deviation. */
  deviation: number;
  /** Hits of the deviation skills that the player casts (battle skill, ultimate). */
  skill: number;
  /** Own hits of the trees (NodeAttack: a trait's explosion, lightning or area hit). */
  tree: number;
}

/** Hits of one proc of a hit keyword: `hits` = `count` triggers × `parts` hit parts per trigger. */
export interface ProcHits {
  /** Hits of a proc without bonuses (the base count of the keyword). */
  base: number;
  hits: number;
  count: number;
  parts: number;
  /** The hit parts per trigger that the attribute gives without a cap, and the cap (0: none). */
  uncapped: number;
  cap: number;
  /** Procs with more than the base hits, of all procs. */
  boosted: number;
  procs: number;
  /** Second of the fight of the biggest proc. */
  at: number;
}

export interface SimResult {
  settings: SimSettings;
  /** Damage in the fight by weapon (weapon hits and the keyword damage of its keyword). */
  byWeapon: Record<ArmKey, number>;
  /** Damage of the melee attacks before the fight (not in total and DPS). */
  preFight: number;
  /** Weapon switches, weapons in hand and windows of statuses / Fortress Warfare (first run). */
  swaps: SimSwap[];
  segments: SimSegment[];
  windows: SimWindow[];
  /** Kills of the melee kill cycle (first run; also before the fight). */
  kills: SimKillEvent[];
  /** Buffs on the player that the kills cast, with their share of the fight (mean of the runs). */
  killBuffs: { id: number; uptime: number }[];
  /** The plan of a loadout (null: one weapon). */
  plan: SimPlanResult | null;
  /** Mean over the runs. */
  total: number;
  dps: number;
  split: SourceSplit;
  /** Damage per second, per second of the fight (index = second). */
  timeline: SourceSplit[];
  /** Mean stacks per second of the tracked buffs. */
  stacks: { key: string; id: number; values: number[]; max: number }[];
  shots: number;
  hits: number;
  reloads: number;
  /** Mean seconds of a finished reload (with the Reload Efficiency of its start); 0 without reloads. */
  reloadSeconds: number;
  procs: number;
  /** Extra keyword hits (beyond the base count per proc). */
  extraHits: number;
  /**
   * Keyword hits while a tree sets the keyword's crit rate (Blast Shrapnel of Explosive Shrapnel: every
   * 20th Shrapnel trigger, +300 % base and a crit) and their damage (in the keyword and extra hits).
   */
  blastHits: number;
  blastDamage: number;
  /** Own hits of the combat deviation in the fight. */
  deviationHits: number;
  /** Own hits of the trees in the fight (NodeAttack, see SourceSplit.tree). */
  treeHits: number;
  /** Casts of the deviation skills (first run). */
  casts: SimCast[];
  /** The timing of each skill of SimInput.skills that the fight used (the best one for "auto"), null without skills. */
  skillPlan: { kinds: SimSkill["kind"][]; timings: SkillTiming[]; tried: number } | null;
  /**
   * The largest single proc of a "hit" keyword (Shrapnel, Bounce): hits = triggers × parts. null:
   * no such keyword. Mean: the hits of a proc without bonuses (the base count).
   */
  procHits: ProcHits | null;
  /** Random mode: spread of the DPS over the runs (0 in the expected mode). */
  runs: number;
  dpsStd: number;
  dpsMin: number;
  dpsMax: number;
  /** Node types and checkers that the trees reached but the interpreter did not run. */
  missing: string[];
  /** Share of the fight in which the target has a status (fixed by the target or from the keyword). */
  statusShare: Partial<Record<TargetStatus, number>>;
  /** Activity of the followed effects by SimWatch id. */
  effectStats: Record<string, EffectStat>;
  /** Burst (SimSettings.burst): seconds from the start to the last shot of the first magazine. */
  burst?: { seconds: number };
  /** The enemy's HP, the kill and the immunity phases (SimInput.enemy; missing: a training dummy). */
  kill?: SimFoe;
  /** Milliseconds of computing time. */
  ms: number;
}

// ---------------------------------------------------------------- random streams

const PHI = 0.6180339887498949;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/** mulberry32: small seeded generator. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Random numbers per source. Expected mode: u_n = frac(offset + n·φ) per stream (a
 * low-discrepancy sequence: the share of hits equals the chance, evenly spread, the same in
 * every run). Random mode: a seeded generator.
 */
class Streams {
  private counters = new Map<string, number>();
  private rng: (() => number) | null;
  constructor(mode: SimMode, seed: number) {
    this.rng = mode === "random" ? seededRandom(seed) : null;
  }
  next(stream: string): number {
    if (this.rng) return this.rng();
    const n = (this.counters.get(stream) ?? 0) + 1;
    this.counters.set(stream, n);
    const x = hash(stream) + n * PHI;
    return x - Math.floor(x);
  }
  chance(stream: string, p: number): boolean {
    if (p >= 1) return true;
    if (p <= 0) return false;
    return this.next(stream) < p;
  }
  pick(stream: string, weights: number[]): number {
    const sum = weights.reduce((a, b) => a + Math.max(0, b), 0);
    if (sum <= 0) return 0;
    let u = this.next(stream) * sum;
    for (let i = 0; i < weights.length; i++) {
      u -= Math.max(0, weights[i]);
      if (u < 0) return i;
    }
    return weights.length - 1;
  }
}

// ---------------------------------------------------------------- timers

/** Timers in time order (equal times in the order they were added). */
class Timers {
  private items: { at: number; seq: number; fn: () => void }[] = [];
  private seq = 0;
  add(at: number, fn: () => void) {
    const item = { at, seq: this.seq++, fn };
    // binary insert: the list stays sorted
    let lo = 0;
    let hi = this.items.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const m = this.items[mid];
      if (m.at < at || (m.at === at && m.seq < item.seq)) lo = mid + 1;
      else hi = mid;
    }
    this.items.splice(lo, 0, item);
  }
  peek(): number {
    return this.items.length ? this.items[0].at : Infinity;
  }
  pop(): { at: number; fn: () => void } | undefined {
    return this.items.shift();
  }
}

// ---------------------------------------------------------------- one run

const KEYWORD_EVENT_BASE = 110000000;

/** Keyword event id of the game for a proc of a keyword buff (110100000 -> 1001000). */
export const keywordEventId = (keywordBuffId: number): number =>
  1000000 + Math.round((keywordBuffId - KEYWORD_EVENT_BASE) / 100000) * 1000;

const emptySplit = (): SourceSplit => ({ weapon: 0, keyword: 0, dot: 0, extra: 0, deviation: 0, skill: 0, tree: 0 });

interface RunOut {
  total: number;
  split: SourceSplit;
  timeline: SourceSplit[];
  stacks: number[][];
  shots: number;
  hits: number;
  reloads: number;
  /** Seconds of the finished reloads. */
  reloadTime: number;
  procs: number;
  extraHits: number;
  blastHits: number;
  blastDamage: number;
  deviationHits: number;
  treeHits: number;
  casts: SimCast[];
  procHits: ProcHits | null;
  missing: Set<string>;
  /** Seconds with each status on the target. */
  statusTime: Partial<Record<TargetStatus, number>>;
  /** Followed effects: seconds active, integral of the stacks (while active) and of the value. */
  effectTime: Record<string, { active: number; stacks: number; value: number }>;
  /** Followed effects: their activations (see EffectStat). */
  effectEvents: Record<string, EffectEvents>;
  /** Last bullets of a magazine shot per weapon. */
  lastBullets: Record<ArmKey, number>;
  byWeapon: Record<ArmKey, number>;
  preFight: number;
  swaps: SimSwap[];
  segments: SimSegment[];
  windows: SimWindow[];
  kills: SimKillEvent[];
  /** Seconds in the fight with each buff that a kill cast. */
  killTime: Map<number, number>;
  /** Burst: seconds to the end of the first magazine (its last shot and the interval after it). */
  burstSeconds: number;
  /** The enemy: HP left, the kill, the phases (only with SimInput.enemy). */
  enemy?: {
    hp: number;
    killAt: number | null;
    lost: number;
    immune: number;
    phases: SimFoePhase[];
    course: number[];
  };
  /** The event log of the run (only on request: simulateLog). */
  log?: SimLog;
}

/** Value of a change as a fraction of its bucket (as AttrEffect.value: percent units / 100). */
export function changeFraction(c: AttrChange): number {
  let v = c.pct / 100;
  if (c.flat) {
    const b = bucketOf(c.attr);
    v += b !== "other" && !isAbsoluteBucket(b) && Math.abs(c.flat) >= 10 ? c.flat / 100 : c.flat;
  }
  return v;
}

/** Bucket changes from the live attribute changes of the trees. */
function bucketDeltas(
  rt: TreeRuntime,
  init: Record<string, number>,
  weaponHit: boolean,
  target: TargetKind = ANY_TARGET,
): Partial<Record<ModelBucket, number>> {
  const d: Partial<Record<ModelBucket, number>> = {};
  const add = (b: ModelBucket, v: number) => (d[b] = (d[b] ?? 0) + v);
  // DMG against a class or species with the target's class or species not set: the highest one
  // counts, not their sum (as sumBuckets; Deviation Master: +50 % against bosses, elites and leaders)
  const anyOf = new Map<string, number>();
  for (const c of rt.attrChanges("self", weaponHit)) {
    // DMG against another enemy class or species than the target's
    if (!countsAgainst(c.attr, target)) continue;
    const ta = targetAttr(c.attr);
    if (
      ta &&
      c.flat &&
      ((ta.family === "class" && target.enemyClass === "any") || (ta.family === "species" && target.species === "any"))
    ) {
      anyOf.set(ta.key, (anyOf.get(ta.key) ?? 0) + c.flat);
      continue;
    }
    if (c.flat) {
      const b = bucketOf(c.attr);
      if (b !== "other") {
        // a few rates are stored in percent units (as in buff-effects.ts)
        add(b, !isAbsoluteBucket(b) && Math.abs(c.flat) >= 10 ? c.flat / 100 : c.flat);
      }
    }
    if (c.pct) {
      const base = bucketOfBase(c.attr);
      if (base !== "other") add(base, c.pct / 100);
      else {
        const b = bucketOf(c.attr);
        // percent of a base multiplier (Kumawink: Bounce base +75 %)
        if (parseKeywordBucket(b)?.stat === "base") add(b as ModelBucket, ((init[c.attr] ?? 0) * c.pct) / 100);
        else if (b !== "other") add(b, c.pct / 100);
      }
    }
  }
  if (anyOf.size) add("enemyDmg", Math.max(...anyOf.values()));
  // a vulnerability debuff on the target
  for (const c of rt.attrChanges("enemy", weaponHit)) {
    if (c.attr === "hurt_deepen_rate" && c.flat) add("vulnerability", Math.abs(c.flat) >= 10 ? c.flat / 100 : c.flat);
  }
  return d;
}

/**
 * The damage input with bucket changes, the state of a buff keyword and the statuses that the
 * fight puts on the target at this moment (0 or 1).
 */
function inputWith(
  base: DamageInput,
  d: Partial<Record<ModelBucket, number>>,
  buff: KeywordBuffValues | null,
  statusUptime?: Partial<Record<TargetStatus, number>>,
  limits: readonly AttrLimit[] = [],
): DamageInput {
  const g = (b: ModelBucket) => d[b] ?? 0;
  const kw = base.keyword;
  let keyword = kw;
  if (kw) {
    const bonuses = { ...kw.bonuses };
    for (const stat of KEYWORD_STATS)
      bonuses[stat] += g(keywordBucket(kw.params.id, stat)) + g(keywordBucket("all", stat));
    // NodeLimitAttr on the keyword's crit rate bonus SETS it (the editor docs: "attribute set-value
    // modification"; the highest priority wins): Explosive Shrapnel's counter sets
    // keyword_proc_crit_rate_add_rate_shrap to 1 for the 20th Shrapnel hit, a guaranteed crit
    const critAttrs = new Set(
      limits.filter((l) => {
        const k = parseKeywordBucket(bucketOf(l.attr));
        return !!k && k.id === kw.params.id && k.stat === "critRate";
      }).map((l) => l.attr),
    );
    for (const a of critAttrs) {
      const v = limitOf(limits, a);
      if (v !== undefined) bonuses.critRate = v;
    }
    keyword = { ...kw, bonuses };
  }
  const el = base.elementalDmg ?? {};
  return {
    ...base,
    weaponDmg: base.weaponDmg + g("weaponDmg"),
    critRate: base.critRate + g("critRate"),
    critDmg: base.critDmg + g("critDmg"),
    weakspotDmg: base.weakspotDmg + g("weakspotDmg"),
    enemyDmg: base.enemyDmg + g("enemyDmg"),
    vulnerability: base.vulnerability + g("vulnerability"),
    attackPct: (base.attackPct ?? 0) + g("attackPct"),
    fireRate: (base.fireRate ?? 0) + g("fireRate"),
    magazinePct: (base.magazinePct ?? 0) + g("magazinePct"),
    reloadEff: (base.reloadEff ?? 0) + g("reloadEff"),
    plugSpeed: (base.plugSpeed ?? 0) + g("plugSpeed"),
    postFireReduce: (base.postFireReduce ?? 0) + g("postFireReduce"),
    psiIntensity: (base.psiIntensity ?? 0) + g("psiIntensity"),
    psiPct: (base.psiPct ?? 0) + g("psiPct"),
    statusDmg: (base.statusDmg ?? 0) + g("statusDmg"),
    elementalDmg: {
      blaze: (el.blaze ?? 0) + g("blazeDmg"),
      frost: (el.frost ?? 0) + g("frostDmg"),
      shock: (el.shock ?? 0) + g("shockDmg"),
      blast: (el.blast ?? 0) + g("blastDmg"),
    },
    keyword,
    keywordBuff: buff,
    finalDmg: (base.finalDmg ?? 0) + g("finalDmg"),
    vsStatus: Object.fromEntries(
      [...TARGET_STATUSES, "all" as const].map((x) => [x, (base.vsStatus?.[x] ?? 0) + g(`vs.${x}`)]),
    ),
    vsStatusStats: statusStatsOf((x) => {
      const p = parseStatusStatBucket(x)!;
      return (base.vsStatusStats?.[p.status]?.[p.stat] ?? 0) + g(x);
    }),
    ...(statusUptime ? { statusUptime } : {}),
  };
}

/** Attribute of the player for the trees: init value + build (of the weapon in hand) + changes of the trees. */
function attrValue(
  program: SimProgram,
  totals: BucketTotals,
  rt: TreeRuntime,
  unit: Unit,
  attr: string,
  fixed: readonly AttrLimit[] = [],
): number {
  const init = program.attrInit[attr] ?? 0;
  let stat = 0;
  if (unit === "self") {
    const b = bucketOf(attr);
    if (b !== "other" && b !== "enemyDmg") {
      stat = totals[b] ?? 0;
      const k = parseKeywordBucket(b);
      if (k && k.id !== "all") stat += totals[keywordBucket("all", k.stat)] ?? 0;
    }
  }
  const d = rt.attrDelta(unit, attr);
  const v = (init + stat + d.flat) * (1 + d.pct / 100);
  // caps: the effects of the build, then the trees that run (the higher priority wins)
  const cap = unit === "self" ? limitOf([...fixed, ...rt.attrLimits(unit)], attr) : rt.attrLimit(unit, attr);
  return cap === undefined ? v : Math.min(v, cap);
}

/**
 * The attribute of a hit keyword's crit rate bonus (keyword_proc_crit_rate_add_rate_<kw>): a tree that
 * sets it (NodeLimitAttr) makes the next keyword hits special hits (a Blast Shrapnel).
 */
const KEYWORD_CRIT_RATE_ATTR: Partial<Record<KeywordId, string>> = Object.fromEntries(
  KEYWORD_SPECS.filter((k) => k.kind === "hit").map((k) => [
    k.id,
    "keyword_proc_crit_rate_add_rate_" + k.countAttr.slice("keyword_proc_time_".length),
  ]),
);

/** A weapon in the fight with its own magazine, reload and keyword state. */
interface Arm extends SimArm {
  key: ArmKey;
  melee: boolean;
  heavyDamage: number;
  kwp: KeywordParams | null;
  kwStatus: TargetStatus | undefined;
  clip: number;
  magazine: number;
  /** Token of the reload in progress (0: none); a switch cancels it. */
  reload: number;
  /** Shots since the last bolt pull or reload (mod shots per bolt pull). */
  plugShots: number;
  /** End of the bolt pull in progress (-Infinity: none). */
  plugUntil: number;
  /** A switch broke the bolt pull: it starts again in full when the weapon is drawn. */
  plugBroken: boolean;
  /** Stacks / traps (expiry times), buff keyword expiry, next DoT tick. */
  kwStacks: number[];
  kwBuffUntil: number;
  kwTickNext: number;
  insts: BuffInst[];
  cache: {
    key: string;
    weapon: DamageResult;
    other: DamageResult;
    critRate: number;
    count: number;
    skillHits: (DamageResult["deviation"] | null)[][];
    /** The damage input of the other hits (keyword, skills, own hits of the trees). */
    input: DamageInput;
    /** Own hits of the trees by attack type, element and attack value (see ownHit). */
    ownHits: Map<string, DamageResult["deviation"]>;
  } | null;
}

/** A phase with the secondary weapon. */
interface Phase {
  kind: "open" | "refresh" | "empty";
  shots: number;
  untilStatus: boolean;
  start: number;
}

const keyOf = (r: SimRoot) => buffKey(r.buffId, r.level);

function runOnce(
  input: SimInput,
  s: SimSettings,
  seed: number,
  plan: SwapPlan | null,
  log: LogSink | null = null,
): RunOut {
  const duration = Math.max(1, s.duration);
  const bins = Math.ceil(duration);
  const timeline = Array.from({ length: bins }, emptySplit);
  const split = emptySplit();
  const streams = new Streams(s.mode, seed);
  const timers = new Timers();
  let now = 0;
  const lo = input.loadout ?? null;
  // with a loadout the fight has weapon switches; without one it is the fight of older versions
  const multi = !!lo && !!plan;
  const out: RunOut = {
    total: 0,
    split,
    timeline,
    stacks: input.track.map(() => new Array<number>(bins).fill(0)),
    shots: 0,
    hits: 0,
    reloads: 0,
    reloadTime: 0,
    procs: 0,
    extraHits: 0,
    blastHits: 0,
    blastDamage: 0,
    deviationHits: 0,
    treeHits: 0,
    casts: [],
    procHits: null,
    missing: new Set(),
    statusTime: {},
    effectTime: {},
    effectEvents: {},
    lastBullets: { main: 0, secondary: 0, melee: 0 },
    byWeapon: { main: 0, secondary: 0, melee: 0 },
    preFight: 0,
    swaps: [],
    segments: [],
    windows: [],
    kills: [],
    killTime: new Map(),
    burstSeconds: duration,
  };
  // burst: the fight ends with the last shot of the main weapon's first magazine (SimSettings.burst)
  const burst = !!s.burst;
  let burstEnd = Infinity;
  const tail = Math.max(0, s.burst?.tail ?? 0);
  // followed effects by source
  const watchBySource = new Map<string, SimWatch[]>();
  for (const w of input.watch ?? []) {
    out.effectTime[w.id] = { active: 0, stacks: 0, value: 0 };
    out.effectEvents[w.id] = { starts: 0, stacks: 0, value: 0, onLast: 0, consumed: 0, byShot: 0, life: 0, live: new Set(), since: 0, ended: null };
    for (const src of w.sources) watchBySource.set(src, [...(watchBySource.get(src) ?? []), w]);
  }
  for (const d of input.devDebuffs ?? []) out.effectTime[d.key] = { active: 0, stacks: 0, value: 0 };
  const target = input.target ?? ANY_TARGET;

  // ---- the enemy (SimInput.enemy): HP as a pool, immunity phases, the kill
  const foe = input.enemy && input.enemy.hp > 0 ? input.enemy : null;
  const foeMax = foe?.hp ?? 0;
  let foeHp = foeMax;
  /** End of the fight: the duration, or the kill (SimEnemy.endOnKill). */
  let fightEnd = duration;
  // phases: when each one started (null: not yet), the floor of the HP lock while it lasts
  const phaseStart: (number | null)[] = (foe?.phases ?? []).map(() => null);
  if (foe) out.enemy = { hp: foeMax, killAt: null, lost: 0, immune: 0, phases: [], course: [] };
  /** The HP cannot fall below this now (HP locks that have not ended, the floor). */
  const foeFloor = () => {
    let f = (foe?.floor ?? 0) * foeMax;
    foe?.phases.forEach((p, i) => {
      if (p.kind !== "lock") return;
      const st = phaseStart[i];
      if (st === null || now < st + p.seconds - 1e-9) f = Math.max(f, p.lock * foeMax);
    });
    return f;
  };
  /** An invincibility runs now (full: also no hit events). */
  const invincible = (full: boolean) =>
    !!foe?.phases.some((p, i) => {
      const st = phaseStart[i];
      return p.kind === "invincible" && st !== null && now >= st - 1e-9 && now < st + p.seconds - 1e-9 && (!full || !!p.full);
    });
  /** The hits of this moment are not processed (FULL invincibility): no hit events for the trees. */
  const noHits = () => invincible(true);
  /** Start the phases whose HP threshold the HP reached. */
  const startPhases = () => {
    foe?.phases.forEach((p, i) => {
      if (phaseStart[i] !== null || foeHp > p.at * foeMax + 1e-6) return;
      phaseStart[i] = now;
      const ph = { from: Math.max(0, now), to: Math.min(fightEnd, now + p.seconds), kind: p.kind, ...(p.skill ? { skill: true } : {}) };
      out.enemy!.phases.push(ph);
    });
  };
  /** The part of a hit that the enemy's HP loses (0 in a phase, the rest above an HP lock). */
  const hurt = (dmg: number): number => {
    if (!foe) return dmg;
    if (out.enemy!.killAt !== null) return 0;
    if (invincible(false)) {
      out.enemy!.lost += dmg;
      return 0;
    }
    const floor = foeFloor();
    const eff = Math.max(0, Math.min(dmg, foeHp - floor));
    out.enemy!.lost += dmg - eff;
    foeHp -= eff;
    if (foeHp <= 1e-6 && floor <= 0) {
      foeHp = 0;
      out.enemy!.killAt = now;
      if (foe.endOnKill) fightEnd = Math.max(0, Math.min(fightEnd, now));
    } else startPhases();
    return eff;
  };

  // ---- the weapons
  const mkArm = (key: ArmKey, a: SimArm, heavyDamage = 0): Arm => {
    const kwp = a.base.keyword?.params ?? null;
    return {
      ...a,
      key,
      melee: key === "melee",
      heavyDamage,
      kwp,
      kwStatus: kwp ? STATUS_OF_KEYWORD[kwp.id] : undefined,
      clip: 0,
      magazine: 1,
      reload: 0,
      plugShots: 0,
      plugUntil: -Infinity,
      plugBroken: false,
      kwStacks: [],
      kwBuffUntil: -Infinity,
      kwTickNext: Infinity,
      insts: [],
      cache: null,
    };
  };
  const mainRootKeys = new Set((lo?.mainRoots ?? []).map(keyOf));
  const main = mkArm("main", {
    base: input.base,
    totals: input.totals,
    keywordStatus: input.keywordStatus,
    keywordBuffId: input.keywordBuffId,
    trigger: input.trigger,
    roots: multi ? input.roots.filter((r) => mainRootKeys.has(keyOf(r))) : input.roots,
    weaponType: input.weaponType,
    weaponNo: input.weaponNo,
    equipTime: lo?.mainEquipTime ?? input.equipTime ?? 0.5,
    unequipTime: lo?.mainUnequipTime ?? 0.2,
    recovery: lo?.mainRecovery ?? 0,
  });
  const commonRoots = multi ? input.roots.filter((r) => !mainRootKeys.has(keyOf(r))) : [];
  const sec = multi && lo!.secondary ? mkArm("secondary", lo!.secondary) : null;
  // kills of an object with the melee weapon (only with SimMeleeArm.kill: the user's switch)
  const killCfg = multi && lo!.melee?.kill ? lo!.melee.kill : null;
  const killsOn = !!killCfg && (plan!.preKills > 0 || plan!.killCycle !== "off");
  const melee =
    multi && lo!.melee && (plan!.meleeHeavies > 0 || killsOn)
      ? mkArm("melee", lo!.melee, lo!.melee.heavyDamage)
      : null;
  const arms = [main, sec, melee].filter((x): x is Arm => !!x);
  let held: Arm | null = main;
  const anyBuffKeyword = arms.some((a) => a.kwp?.kind === "buff");

  // ---- statuses on the target: until when each one lasts, when it was last put on
  const statusUntil = new Map<TargetStatus, number>();
  const lastApplied = new Map<TargetStatus, number>();
  // the keyword buffs of the statuses: a tree that puts one on the target (a mod, a calibration
  // style, the mask's EMP) gives the status as long as the buff is there
  const statusBuffs = KEYWORD_SPECS.flatMap((k) => (STATUS_OF_KEYWORD[k.id] ? [[STATUS_OF_KEYWORD[k.id]!, k.buffId] as const] : []));
  const treeStatuses = statusBuffs.filter(([, b]) => !!input.program.buffs[buffKey(b, 1)]).map(([st]) => st);
  const kwStatuses = [
    ...new Set([...arms.map((a) => a.kwStatus).filter((x): x is TargetStatus => !!x), ...treeStatuses]),
  ];
  const statusOn = (st: TargetStatus) =>
    (statusUntil.get(st) ?? -Infinity) > now || statusBuffs.some(([x, b]) => x === st && !!rt && rt.stacks("enemy", b) > 0);
  const fixed = new Set(input.base.target?.statuses ?? []);
  let kwVersion = 0;

  /**
   * Damage of a source; `arm`: the weapon it belongs to (null: the combat deviation). `crit`, `weak`
   * and `parts` (equal parts of the damage: pellets) only describe the hit for the log of the replay.
   */
  /** Deal a hit; the damage that counts (0: none). `blast`: a Blast Shrapnel (its own hit in the log). */
  const deal = (
    source: keyof SourceSplit,
    raw: number,
    arm: Arm | null,
    crit = false,
    weak = false,
    parts = 1,
    blast = false,
  ): number => {
    if (!(raw > 0) || now >= fightEnd) return 0;
    // the enemy is dead (a fight that runs its duration): the hits count no more
    if (foe && out.enemy!.killAt !== null) return 0;
    // FULL invincibility: the hit is not processed (no combat; the replay shows a 0)
    if (foe && noHits()) {
      out.enemy!.lost += raw;
      log?.hit(now, source, arm?.key ?? null, 0, crit, weak, parts, now >= 0, blast);
      return 0;
    }
    fought();
    // burst: only the damage up to the end of the first magazine, not the secondary weapon's
    if (now >= 0 && burst && (now > burstEnd + 1e-9 || arm?.key === "secondary")) {
      // the tail: the damage over time that the magazine started (BurstSettings.tail)
      if (!(source === "dot" && arm?.key === "main" && now <= burstEnd + tail + 1e-9)) return 0;
      out.burstSeconds = Math.max(out.burstSeconds, now);
    }
    // the enemy's HP: a phase or the kill takes the damage (the number shows 0)
    const dmg = hurt(raw);
    if (!(dmg > 0)) {
      log?.hit(now, source, arm?.key ?? null, 0, crit, weak, parts, now >= 0, blast);
      return 0;
    }
    if (now < 0) {
      out.preFight += dmg;
      log?.hit(now, source, arm?.key ?? null, dmg, crit, weak, parts, false, blast);
      return 0;
    }
    split[source] += dmg;
    timeline[Math.min(bins - 1, Math.floor(now))][source] += dmg;
    out.total += dmg;
    if (arm) out.byWeapon[arm.key] += dmg;
    log?.hit(now, source, arm?.key ?? null, dmg, crit, weak, parts, true, blast);
    return dmg;
  };

  const handArm = () => held ?? main;
  /**
   * The runtime follows the weapon switch state (enter, leave, state_checker): in a fight with switches, and
   * when a deviation skill draws the weapon again (SimSkill.redraw: a hold change of the same weapon).
   */
  const followSwitch = multi || (input.skills ?? []).some((x) => x.redraw !== undefined);
  let rt: TreeRuntime;
  /** A hit event on the target for the trees; none in a FULL invincibility (the hit is not processed). */
  const attackEvent = (ev: Parameters<TreeRuntime["emit"]>[0]) => {
    if (!foe || !noHits()) rt.emit(ev);
  };
  // ---- combat (CompBattleInfoServer): a hit starts it, out_of_fight_time (6 s) without one ends it
  const outOfFight = input.program.attrInit.out_of_fight_time || OUT_OF_FIGHT_TIME;
  let lastHit = -Infinity;
  const inFight = () => now - lastHit < outOfFight - 1e-9;
  const fought = () => {
    const was = inFight();
    lastHit = now;
    if (!was) rt.emit({ kind: "fight" });
    const at = now + outOfFight;
    timers.add(at, () => {
      if (lastHit + outOfFight <= at + 1e-9) rt.emit({ kind: "fight" });
    });
  };
  const host: RuntimeHost = {
    ...(input.scenario ? { playerHp: input.scenario.playerHp } : {}),
    ...(input.summons ? { summons: input.summons } : {}),
    ...(input.scenario?.distance !== undefined ? { distance: input.scenario.distance } : {}),
    ...(input.scenario?.targetClass !== undefined ? { targetClass: input.scenario.targetClass } : {}),
    // metres in the air per second: the time in the air × the run speed (char_property_data run_speed)
    airSpeed: (input.scenario?.airborne ?? 0) * (input.program.attrInit.run_speed || RUN_SPEED),
    inFight,
    now: () => now,
    chance: (stream, p) => streams.chance(stream, p),
    pick: (stream, w) => streams.pick(stream, w),
    // the enemy's HP (an enemy of the game data): the pool of the fight
    attr: (unit, attr) =>
      foe && unit === "enemy" && (attr === "hp" || attr === "max_hp")
        ? attr === "hp"
          ? foeHp
          : foeMax
        : unit === "self" && (attr === "skill_power" || attr === "attack")
          ? playerStat(attr)
          : attrValue(input.program, handArm().totals, rt, unit, attr, input.limits),
    ...(foe ? { targetHp: () => (foeHp / foeMax) * 100 } : {}),
    property: (name) =>
      name === "cur_clip_left"
        ? handArm().clip
        : name === "weapon_magazine_size" || name === "magazine"
          ? handArm().magazine
          : undefined,
    addAmmo: (value, ignoreLimit) => {
      const a = handArm();
      const before = a.clip;
      // whole rounds: a value from a calculation (Renegade Set: magazine × 0.6 × weakspot share) is cut
      // off (int(); an assumption, the code of NodeAddAmmunition is not in the scripts)
      const n = Math.trunc(value);
      a.clip = Math.max(0, ignoreLimit ? a.clip + n : Math.min(a.magazine, a.clip + n));
      if (a.clip !== before) rt.emit({ kind: "property", name: "cur_clip_left" });
    },
    keywordProc: (kw, holder) => {
      if (!multi) {
        if (input.trigger === "tree") proc(main, holder);
        return;
      }
      // the keyword of the weapon in hand, else the weapon with this keyword
      const a = held?.kwp?.id === kw ? held : arms.find((x) => x.kwp?.id === kw);
      if (a && a.trigger === "tree") proc(a, holder);
    },
    // the area of a keyword (Fortress Warfare): a proc of the weapon in hand, else of the weapon with
    // this keyword (the melee weapon's area before the fight: Long Axe); a gun's only when its trait's
    // tree triggers the keyword. Assumption: the player stays in the area for the keyword's duration
    ownHit: (h) => ownHit(h),
    // Deviant Power from the trees (a trait of the deviation): into the bar of the skills that need it
    deviationPower: (v) => addPower(v),
    trapKeyword: (kw) => {
      const a = [handArm(), ...arms].find((x) => x.kwp?.id === kw && (x.melee || x.trigger === "tree"));
      if (!a) return;
      proc(a, "enemy");
      // the state of the area on the player (KEYWORD_AREA_STATE) for as long as the keyword lasts
      const state = KEYWORD_AREA_STATE[kw] ? rt.def(KEYWORD_AREA_STATE[kw]!) : null;
      if (state && a.kwBuffUntil > now) rt.addBuff(state, "self", "self", 1, a.kwBuffUntil - now);
    },
    schedule: (at, fn) => timers.add(at, fn),
    get holdsMelee() {
      return handArm().melee;
    },
    get weaponType() {
      return handArm().weaponType;
    },
    switching: followSwitch,
  };
  rt = new TreeRuntime(input.program, host, new Set(input.muted ?? []));
  // the activations of the followed effects (statistics only)
  /**
   * The shot that runs now (null: none): "last" is the last bullet of the magazine and "arming" the
   * one before it (a tree that checks the magazine after the shot sets the bonus of the last bullet there).
   */
  let shotKind: "last" | "arming" | "shot" | null = null;
  /** The latest shot (also after it ran): a tree starts a change a moment after its shot (a delay). */
  let lastShot = { at: -Infinity, kind: "shot" as "last" | "arming" | "shot" };
  if (watchBySource.size)
    rt.onAttr = (r, ev) => {
      if (now >= fightEnd) return;
      for (const w of watchBySource.get(r.source) ?? []) {
        const ch = r.changes.filter((c) => c.attr === w.attr);
        if (!ch.length) continue;
        const value = ch.reduce((a, c) => a + changeFraction(c), 0);
        if (Math.abs(value) < 1e-9) continue;
        const e = out.effectEvents[w.id];
        if (ev === "start") {
          // a record that starts at the moment the last one went away: the activation goes on
          const goesOn = !!e.ended && e.ended.at === now;
          if (goesOn) e.ended = null;
          else settleEvents(e);
          if (!goesOn && !e.live.size) {
            e.starts++;
            e.stacks += r.stacks;
            e.value += value;
            e.since = now;
            const kind = shotKind ?? (now - lastShot.at <= SHOT_LINGER ? lastShot.kind : null);
            if (kind === "last" || kind === "arming") e.onLast++;
          }
          e.live.add(r);
        } else if (e.live.delete(r) && !e.live.size) {
          const used = ev === "removed" || ev === "used";
          e.ended = { at: now, consumed: used, byShot: used && !!shotKind };
        }
      }
    };

  /** Values of the buff keywords at this moment for the hits of a weapon (null: no buff keyword). */
  const buffValues = (arm: Arm): KeywordBuffValues | null => {
    if (!anyBuffKeyword) return null;
    const v = { weaponDmg: 0, vulnerability: 0, fireRate: 0, attackPct: 0 };
    for (const x of arms) {
      const p = x.kwp;
      if (!p || p.kind !== "buff") continue;
      const base = Math.max(0, p.base + x.base.keyword!.bonuses.base);
      if (p.id === "fastGunner") {
        // stacks on the weapon that made them
        if (x !== arm) continue;
        const n = x.kwStacks.filter((t) => t > now).length;
        v.fireRate = base * n;
        v.attackPct = FAST_GUNNER_ATTACK_PER_STACK * n;
      } else if (x.kwBuffUntil > now) {
        // the mark is on the target, Fortress Warfare on the player: every weapon gets it
        if (p.id === "bullseye") v.vulnerability = Math.max(v.vulnerability, base);
        else if (p.id === "fortress") v.weaponDmg = Math.max(v.weaponDmg, base);
      }
    }
    return v;
  };

  // ---- deviation skills: the buffs that run now (bucket changes, target changes, weakspot share)
  const skills = input.skills ?? [];
  const skillUntil = skills.map(() => -Infinity);
  const skillTargetUntil = skills.map(() => -Infinity);
  /** The groups of hits of each skill (SimSkill.hits and .more). */
  const hitGroups = skills.map((x) => [...(x.hits ? [x.hits] : []), ...(x.more ?? [])]);
  /** Until when the debuffs of the skill hits last on the target, by "skill/group/debuff". */
  const hitDebuffUntil = new Map<string, number>();
  // the debuffs of the deviation's own hits: until when each one lasts
  const devDebuffs = input.devDebuffs ?? [];
  const devDebuffUntil = devDebuffs.map(() => -Infinity);
  const withTarget = skills.length > 0 || devDebuffs.length > 0;
  let skillVersion = 0;
  const skillState = () => {
    const buckets: Partial<Record<ModelBucket, number>> = {};
    const tgt: TargetDelta = {};
    let weak = 0;
    skills.forEach((sk, i) => {
      const w = sk.window;
      if (!w) return;
      if (skillUntil[i] > now) {
        for (const b in w.buckets) buckets[b as ModelBucket] = (buckets[b as ModelBucket] ?? 0) + (w.buckets[b as ModelBucket] ?? 0);
        weak = Math.max(weak, w.weakspot);
      }
      if (skillTargetUntil[i] > now)
        for (const k in w.target) tgt[k as keyof TargetDelta] = (tgt[k as keyof TargetDelta] ?? 0) + (w.target[k as keyof TargetDelta] ?? 0);
    });
    hitGroups.forEach((gs, i) =>
      gs.forEach((g, j) =>
        g.debuffs?.forEach((d, k) => {
          if ((hitDebuffUntil.get(`${i}/${j}/${k}`) ?? -Infinity) <= now) return;
          for (const key in d.target)
            tgt[key as keyof TargetDelta] = (tgt[key as keyof TargetDelta] ?? 0) + (d.target[key as keyof TargetDelta] ?? 0);
        }),
      ),
    );
    devDebuffs.forEach((d, i) => {
      if (devDebuffUntil[i] > now)
        for (const k in d.target) tgt[k as keyof TargetDelta] = (tgt[k as keyof TargetDelta] ?? 0) + (d.target[k as keyof TargetDelta] ?? 0);
    });
    return { buckets, target: tgt, weak };
  };
  /** Weakspot share of the hits at this moment (a skill can make every hit a weakspot hit). */
  let weakNow = s.weakspotRate;
  /** While a hit of a skill cast that is no weakspot hit sends its event: the procs left that the cast may cause (OBSERVED_SKILL_PROCS). */
  let skillProcCap: { left: number } | null = null;

  // damage values: recomputed when the trees, the keywords, the statuses or the skill buffs change something
  const valueMemo = new Map<string, NonNullable<Arm["cache"]>>();
  const values = (arm: Arm) => {
    const flags = kwStatuses.map((st) => (statusOn(st) ? 1 : 0)).join("");
    const key = `${rt.version}/${kwVersion}/${flags}/${skillVersion}`;
    if (arm.cache?.key === key) return arm.cache;
    const buff = buffValues(arm);
    const st = kwStatuses.length
      ? (Object.fromEntries(kwStatuses.map((x) => [x, statusOn(x) ? 1 : 0])) as Partial<Record<TargetStatus, number>>)
      : undefined;
    const sk = skillState();
    weakNow = arm.base.target?.weakspot === false ? 0 : Math.max(s.weakspotRate, sk.weak);
    const withSkills = (d: Partial<Record<ModelBucket, number>>) => {
      if (!skills.length) return d;
      const out = { ...d };
      for (const b in sk.buckets) out[b as ModelBucket] = (out[b as ModelBucket] ?? 0) + (sk.buckets[b as ModelBucket] ?? 0);
      return out;
    };
    const base: DamageInput = withTarget
      ? {
          ...arm.base,
          weakspotHitRate: weakNow,
          target: targetWith(arm.base.target ?? DUMMY_TARGET, sk.target),
        }
      : arm.base;
    const dw = withSkills(bucketDeltas(rt, input.program.attrInit, true, target));
    const caps = [...(input.limits ?? []), ...rt.attrLimits("self")];
    const hasWeaponOnly = rt.attrChanges("self", true).length !== rt.attrChanges("self", false).length;
    const dOther = hasWeaponOnly ? withSkills(bucketDeltas(rt, input.program.attrInit, false, target)) : null;
    // the same values again (stacks that come and go): the damage of the last time
    const memoKey = JSON.stringify([arm.key, dw, dOther, buff, st, caps, withTarget ? sk : 0, weakNow]);
    const memo = valueMemo.get(memoKey);
    if (memo) {
      arm.cache = { ...memo, key };
      return arm.cache;
    }
    const wIn = inputWith(base, dw, buff, st, caps);
    const weapon = computeDamage(wIn);
    const oIn = dOther ? inputWith(base, dOther, buff, st, caps) : wIn;
    const other = dOther ? computeDamage(oIn) : weapon;
    const count = oIn.keyword ? Math.max(1, Math.round(oIn.keyword.params.count + oIn.keyword.bonuses.count)) : 1;
    // hits of the deviation skills with the values of this moment (the player's bonuses)
    const skillHits = hitGroups.map((gs) =>
      gs.map(
        (g) =>
          computeDamage({
            ...oIn,
            keyword: null,
            deviation: {
              attackPerPsi: g.attackPerPsi,
              attackType: g.attackType,
              element: g.element,
              interval: 1,
              weakspot: weakNow,
            },
          }).deviation,
      ),
    );
    arm.cache = {
      key,
      weapon,
      other,
      critRate: Math.min(1, Math.max(0, wIn.critRate)),
      count,
      skillHits,
      input: oIn,
      ownHits: new Map(),
    };
    if (valueMemo.size >= 1024) valueMemo.clear();
    valueMemo.set(memoKey, arm.cache);
    return arm.cache;
  };

  /** One proc of a weapon's keyword (a cast of the keyword buff, or the chance of the average model). */
  const proc = (arm: Arm, holder: Unit) => {
    const kwp = arm.kwp;
    if (!kwp) return;
    // procs of the hits of one skill cast: at most the observed number
    if (skillProcCap) {
      if (skillProcCap.left < 1) return;
      skillProcCap.left--;
    }
    // the tail of a burst: no new procs
    if (burst && now > burstEnd + 1e-9) return;
    out.procs++;
    const v = values(arm);
    const k = v.other.keyword!;
    const b = v.other;
    const baseCount = Math.max(1, Math.round(kwp.count + arm.base.keyword!.bonuses.count));
    const count = v.count;
    // the keyword buff on its holder (for checks of the trees: buff exists, target status)
    const def = rt.def(arm.keywordBuffId);
    if (def) rt.addBuff(def, holder, "self", 1, k.duration > 0 ? k.duration : def.life);
    // the keyword's branches behind checks of the build's buffs (weapon mods): each proc runs them
    const linked = def?.linked ? input.program.buffs[def.linked] : undefined;
    // (on the player: the branches check the player's buffs on their holder, as Cryo Blast in the
    // Frost Vortex tree)
    const copy = linked ? rt.addBuff(linked, "self", "self", 1, linked.life) : undefined;
    // the hit event of the keyword for its buff (the explosion of Unstable Bomber, a Frost Vortex, the
    // Shrapnel of this proc; Bounce: each of its hits, below), for the copy of this proc (emitHit). A hit
    // keyword: the event may start the rounds of its triggers (NodeCreateHitInfoEx of Shrapnel, below)
    const hitEvent = KEYWORD_HIT_EVENTS[kwp.id];
    if (kwp.kind === "hit") rt.beginRounds();
    if (linked && hitEvent && kwp.id !== "bounce") rt.emitHit(hitEvent, copy);
    // the status on the target (Burn, Power Surge, Frost Vortex, mark) lasts as the keyword buff
    if (arm.kwStatus) {
      const life = k.duration > 0 ? k.duration : (kwp.statusLife ?? def?.life ?? 0);
      statusUntil.set(arm.kwStatus, Math.max(statusUntil.get(arm.kwStatus) ?? -Infinity, now + life));
      lastApplied.set(arm.kwStatus, now);
    }
    rt.emit({ kind: "keyword", id: keywordEventId(arm.keywordBuffId), unit: "self" });
    if (kwp.kind === "hit" || kwp.kind === "burst") {
      // Shrapnel: hit parts (NodeCreateHitInfoEx select_count) × repeats (keyword_proc_time)
      const partsAttr = "tag_bullet_body_type_num_shrap";
      const parts =
        kwp.id === "shrapnel"
          ? Math.max(1, Math.floor(attrValue(input.program, arm.totals, rt, "self", partsAttr, input.limits)))
          : 1;
      const hits = count * parts;
      const ph = out.procHits ?? (out.procHits = { base: baseCount, hits: 0, count: 0, parts: 0, uncapped: 0, cap: 0, boosted: 0, procs: 0, at: 0 });
      ph.procs++;
      if (hits > baseCount) ph.boosted++;
      if (hits > ph.hits) {
        const cap = kwp.id === "shrapnel" ? limitOf([...(input.limits ?? []), ...rt.attrLimits("self")], partsAttr) : undefined;
        const raw = kwp.id === "shrapnel" ? attrValue(input.program, arm.totals, rt, "self", partsAttr) : 1;
        Object.assign(ph, { hits, count, parts, uncapped: Math.max(1, Math.floor(raw)), cap: cap ?? 0, at: now });
      }
      const baseHits = Math.min(hits, baseCount);
      log?.proc(now, arm.key, hits, count, parts);
      const critAttr = KEYWORD_CRIT_RATE_ATTR[kwp.id];
      for (let i = 0; i < hits; i++) {
        // a new trigger: the round of the linked branches before its hits (Explosive Shrapnel counts
        // the triggers; at the 20th its counter buff sets the next Shrapnel hit's crit rate and base)
        if (i % parts === 0) rt.hitRound();
        // a hit while a tree sets the keyword's crit rate (NodeLimitAttr): a Blast Shrapnel with the
        // values of this moment; the other hits keep the values of the proc's start
        const blast =
          !!critAttr && limitOf([...(input.limits ?? []), ...rt.attrLimits("self")], critAttr) !== undefined;
        const kh = blast ? values(arm).other.keyword! : k;
        const crit = kh.hit.critRate > 0 && streams.chance("kwcrit", kh.hit.critRate);
        const weak = kwp.kind === "hit" && streams.chance("kwweak", weakNow);
        const dmg = s.mode === "random" ? keywordHit(kh.hit, crit, weak) : kh.perTick;
        const dealt = deal(i < baseHits ? "keyword" : "extra", dmg, arm, crit, weak, 1, blast);
        if (blast && now < fightEnd) {
          out.blastHits++;
          out.blastDamage += dealt;
        }
        if (linked && hitEvent && kwp.id === "bounce") rt.emitHit(hitEvent, copy);
        attackEvent({
          kind: "attack",
          attacker: "self",
          victim: "enemy",
          weak,
          crit,
          keyword: arm.keywordStatus,
          source: "keyword",
          formula: kwp.kind === "hit" ? 2 : 4,
          element: elementOf(kwp),
          damage: dmg,
          falloff: b.falloffFactor,
          weaponNo: arm.weaponNo,
        });
      }
      rt.endRounds();
      if (hits > baseHits) out.extraHits += hits - baseHits;
    } else if (kwp.kind === "dot") {
      log?.proc(now, arm.key, count, count, 1);
      // stacks / traps with their own duration; at the limit the oldest one is replaced
      for (let i = 0; i < count; i++) {
        arm.kwStacks = arm.kwStacks.filter((t) => t > now);
        if (arm.kwStacks.length >= k.maxStacks) arm.kwStacks.shift();
        arm.kwStacks.push(now + k.duration);
      }
      if (arm.kwTickNext === Infinity && k.tick > 0) {
        arm.kwTickNext = now + k.tick;
        timers.add(arm.kwTickNext, () => dotTick(arm));
      }
    } else {
      log?.proc(now, arm.key, count, count, 1);
      if (kwp.id === "fastGunner") {
        for (let i = 0; i < count; i++) {
          arm.kwStacks = arm.kwStacks.filter((t) => t > now);
          if (arm.kwStacks.length >= k.maxStacks) arm.kwStacks.shift();
          arm.kwStacks.push(now + k.duration);
        }
        timers.add(now + k.duration, () => kwVersion++);
      } else {
        arm.kwBuffUntil = now + k.duration;
        const until = arm.kwBuffUntil;
        timers.add(until, () => {
          if (arm.kwBuffUntil === until) kwVersion++;
        });
      }
      kwVersion++;
    }
  };

  const dotTick = (arm: Arm) => {
    const k = values(arm).other.keyword!;
    arm.kwStacks = arm.kwStacks.filter((t) => t > now + 1e-9);
    if (!arm.kwStacks.length) {
      arm.kwTickNext = Infinity;
      return;
    }
    let dmg = 0;
    const parts: { dmg: number; crit: boolean }[] = [];
    for (let i = 0; i < arm.kwStacks.length; i++) {
      const crit = s.mode === "random" && k.hit.critRate > 0 && streams.chance("dotcrit", k.hit.critRate);
      const d = s.mode === "random" ? keywordHit(k.hit, crit, false) : k.perTick;
      dmg += d;
      parts.push({ dmg: d, crit });
    }
    deal("dot", dmg, arm);
    // the tick is a hit of status damage with the keyword's element: one hit of Burn (its stacks
    // add to one coefficient), one per Frost Vortex trap. It matches only checks that ask for an
    // element, status damage or the keyword (AttackInfo.tick)
    if (dmg > 0 && now < duration) {
      const hits = arm.kwp?.id === "burn" ? [{ dmg, crit: parts.some((x) => x.crit) }] : parts;
      for (const h of hits)
        attackEvent({
          kind: "attack",
          attacker: "self",
          victim: "enemy",
          weak: false,
          crit: h.crit,
          keyword: arm.keywordStatus,
          formula: 4,
          element: elementOf(arm.kwp),
          tick: true,
          source: "status",
          damage: h.dmg,
          falloff: 1,
        });
    }
    arm.kwTickNext = now + k.tick;
    timers.add(arm.kwTickNext, () => dotTick(arm));
  };

  // ---- samples every 0.1 s: stacks, statuses, followed effects, windows (first run)
  const sampleStep = 0.1;
  const perBin = Math.round(1 / sampleStep);
  const windowKinds: SimWindow["kind"][] = multi
    ? [...kwStatuses, ...(arms.some((a) => a.kwp?.id === "fortress") ? (["fortress"] as const) : [])]
    : [];
  const openWindow = new Map<SimWindow["kind"], SimWindow>();
  const killBuffIds = new Set<number>();
  const killWindow = new Map<number, SimWindow>();
  const sample = () => {
    const bin = Math.min(bins - 1, Math.floor(now + 1e-9));
    // the enemy: HP at the end of each second, seconds without HP loss in a phase (or at the floor)
    if (foe && now < fightEnd) {
      const e = out.enemy!;
      e.course[bin] = foeHp / foeMax;
      const fl = foeFloor();
      if (e.killAt === null && (invincible(false) || (fl > 0 && foeHp <= fl + 1e-6))) e.immune += sampleStep;
    }
    input.track.forEach((tr, i) => {
      let v = 0;
      if (tr.key === "kw") {
        v =
          main.kwp?.kind === "dot" || main.kwp?.id === "fastGunner"
            ? main.kwStacks.filter((t) => t > now).length
            : main.kwBuffUntil > now
              ? 1
              : 0;
      } else v = rt.stacks("self", tr.id) || rt.stacks("enemy", tr.id);
      out.stacks[i][bin] += v / perBin;
    });
    if (now < duration)
      for (const st of TARGET_STATUSES)
        if (fixed.has(st) || (kwStatuses.includes(st) && statusOn(st)))
          out.statusTime[st] = (out.statusTime[st] ?? 0) + sampleStep;
    // buffs that the kills cast: windows and the time in the fight
    for (const id of killBuffIds) {
      const on = rt.stacks("self", id) > 0;
      if (on && now < duration) out.killTime.set(id, (out.killTime.get(id) ?? 0) + sampleStep);
      const w = killWindow.get(id);
      if (on && !w) {
        const nw: SimWindow = { kind: "kill", buff: id, from: Math.max(0, now - sampleStep / 2), to: duration };
        out.windows.push(nw);
        killWindow.set(id, nw);
      } else if (!on && w) {
        w.to = Math.max(w.from, now - sampleStep / 2);
        killWindow.delete(id);
      }
    }
    for (const kind of windowKinds) {
      const on =
        kind === "fortress"
          ? arms.some((a) => a.kwp?.id === "fortress" && a.kwBuffUntil > now)
          : kind === "deviation" || kind === "kill"
            ? false
            : statusOn(kind);
      const w = openWindow.get(kind);
      if (on && !w) {
        const nw = { kind, from: Math.max(0, now - sampleStep / 2), to: duration };
        out.windows.push(nw);
        openWindow.set(kind, nw);
      } else if (!on && w) {
        w.to = Math.max(w.from, now - sampleStep / 2);
        openWindow.delete(kind);
      }
    }
    // the debuffs of the deviation's own hits: active while their window runs
    if (now < duration)
      devDebuffs.forEach((d, i) => {
        if (devDebuffUntil[i] > now) out.effectTime[d.key].active += sampleStep;
      });
    if (watchBySource.size && now < duration) {
      const seen = new Map<string, { stacks: number; value: number; bySource: Map<string, number> }>();
      for (const unit of ["self", "enemy"] as const)
        for (const r of rt.records(unit)) {
          for (const w of watchBySource.get(r.source) ?? []) {
            const ch = r.changes.filter((c) => c.attr === w.attr);
            if (!ch.length) continue;
            const cur = seen.get(w.id) ?? { stacks: 0, value: 0, bySource: new Map() };
            // copies of a buff (multi_buff_limit: Resonance) change through the same node: their
            // stacks add up; different nodes of one effect (steps of a course) take the largest
            const sum = (cur.bySource.get(r.source) ?? 0) + r.stacks;
            cur.bySource.set(r.source, sum);
            cur.stacks = Math.max(cur.stacks, sum);
            for (const c of ch) cur.value += changeFraction(c);
            seen.set(w.id, cur);
          }
        }
      for (const [id, v] of seen) {
        const e = out.effectTime[id];
        // a course (start value and later steps) is active while its sum is not 0
        if (Math.abs(v.value) < 1e-9) continue;
        e.active += sampleStep;
        e.stacks += v.stacks * sampleStep;
        e.value += v.value * sampleStep;
      }
    }
  };
  for (let i = 0; i < bins * perBin; i++) timers.add(i * sampleStep + sampleStep / 2, sample);

  // ---- the combat deviation: one hit every `interval` s, the first after half an interval (so a
  // fight has duration / interval hits), with the player's values of this moment (the hit takes the
  // owner's snapshot); no hit events for the trees
  const dev = input.base.deviation;
  if (dev && dev.interval > 0) {
    const devHit = () => {
      const r = values(handArm()).other.deviation;
      if (r) {
        out.deviationHits++;
        const crit = s.mode === "random" && r.hit.critRate > 0 && streams.chance("devcrit", r.hit.critRate);
        deal("deviation", s.mode === "random" ? keywordHit(r.hit, crit, false) : r.average, null, crit);
        // its debuffs on the target, from this hit on (a hit before them deals the old damage)
        devDebuffs.forEach((d, i) => {
          const until = now + d.duration;
          devDebuffUntil[i] = until;
          skillVersion++;
          timers.add(until, () => {
            if (devDebuffUntil[i] === until) skillVersion++;
          });
        });
      }
      if (now + dev.interval < duration) timers.add(now + dev.interval, devHit);
    };
    timers.add(dev.interval / 2, devHit);
  }

  // ---- deviation skills that the player casts: charges and cooldowns, Deviant Power, busy hands,
  // hits (attack events of the player, source "deviation", the weapon in hand), refill, buff windows
  const timings: SkillTiming[] = skills.map((x) => (x.timing === "auto" ? "ready" : x.timing));
  const charges = skills.map((x) => Math.max(1, x.charges));
  const recharging = skills.map(() => false);
  const power = skills.map((x) => (x.energy ? Math.min(x.energy.max, Math.max(0, x.energy.start)) : 0));
  const powerAt = skills.map(() => 0);
  let busyUntil = -Infinity;
  const powerNow = (i: number) => {
    const e = skills[i].energy!;
    power[i] = Math.min(e.max, power[i] + Math.max(0, now - powerAt[i]) * Math.max(0, e.perSecond));
    powerAt[i] = now;
    return power[i];
  };
  /** Deviant Power from a tree (NodeBuffDeviationContainment): the bars of the skills that need it, 0 … max. */
  function addPower(v: number) {
    skills.forEach((x, i) => {
      if (!x.energy || !Number.isFinite(v)) return;
      powerNow(i);
      power[i] = Math.min(x.energy.max, Math.max(0, power[i] + v));
    });
  }
  const skillReady = (i: number) =>
    now >= busyUntil && (skills[i].energy ? powerNow(i) >= skills[i].energy!.max - 1e-9 : charges[i] > 0);
  const recharge = (i: number) => {
    const sk = skills[i];
    if (recharging[i] || charges[i] >= Math.max(1, sk.charges) || !(sk.cd > 0)) {
      if (!(sk.cd > 0)) charges[i] = Math.max(1, sk.charges);
      return;
    }
    recharging[i] = true;
    timers.add(now + sk.cd, () => {
      recharging[i] = false;
      charges[i]++;
      recharge(i);
    });
  };
  const cast = (i: number) => {
    const sk = skills[i];
    if (sk.energy) {
      powerNow(i);
      power[i] = 0;
    } else {
      charges[i]--;
      recharge(i);
    }
    const arm = handArm();
    busyUntil = now + Math.max(0, sk.busy);
    if (sk.redraw !== undefined) {
      // the weapon comes back with the take-out behaviour: the weapon switch state for the trees (Reverb of
      // SN700 - Finale ends there), no switch event; the hands are busy until it is drawn
      const at = now + Math.max(0, sk.redraw);
      const draw = arm.equipTime / (1 + speed(arm, "weapon_draw_speed_add_rate"));
      busyUntil = Math.max(busyUntil, at + draw);
      timers.add(at, () => {
        rt.emit({ kind: "state", state: WEAPON_SWITCH_STATE, unit: "self" });
        timers.add(now + draw, () => rt.emit({ kind: "state", state: WEAPON_SWITCH_STATE, unit: "self", enter: false }));
      });
    }
    nextShot = Math.max(nextShot, busyUntil);
    for (const e of sk.keywordEvents ?? [])
      timers.add(now + Math.max(0, e.at), () => rt.emit({ kind: "keyword", id: e.id, unit: "self" }));
    const w = sk.window;
    out.casts.push({ at: now, kind: sk.kind, until: w ? now + w.duration : now });
    if (w) {
      skillUntil[i] = now + w.duration;
      skillTargetUntil[i] = now + w.duration + w.targetDuration;
      if (w.duration > 0) out.windows.push({ kind: "deviation", from: Math.max(0, now), to: Math.min(duration, now + w.duration) });
      skillVersion++;
      timers.add(skillUntil[i], () => skillVersion++);
      if (skillTargetUntil[i] > skillUntil[i]) timers.add(skillTargetUntil[i], () => skillVersion++);
    }
    if (sk.refill > 0 && !arm.melee) {
      const before = arm.clip;
      arm.clip = Math.min(arm.magazine, arm.clip + Math.ceil(sk.refill * arm.magazine));
      if (arm.clip > before) {
        // a full magazine ends a reload in progress
        if (arm.reload && arm.clip >= arm.magazine) {
          if (reloadState === arm.reload) leaveReload();
          arm.reload = 0;
        }
        rt.emit({ kind: "property", name: "cur_clip_left" });
      }
    }
    const dist = input.scenario?.distance ?? SKILL_FLIGHT_DISTANCE;
    hitGroups[i].forEach((h, g) => {
      if (h.range && dist > h.range) return;
      const first = h.delay + flightTime(h.flight, dist);
      // the procs that the hits of this cast can cause (one target)
      const cap = { left: h.procs ?? Infinity };
      const ticks = Math.max(1, Math.round(h.ticks ?? 1));
      const every = h.every ?? 0;
      for (let tick = 0; tick < ticks; tick++) {
        const at = now + first + tick * every;
        if (at > duration) break;
        // a field that moves along the ground: this check finds the target only near its centre
        if (h.zone && Math.abs(h.zone.from + h.zone.speed * tick * every - dist) > h.zone.half + 1e-9) continue;
        for (let k = 0; k < h.count; k++) {
          timers.add(at + k * h.spacing, () => {
            const v = values(handArm());
            const r = v.skillHits[i]?.[g];
            if (!r) return;
            const weak = streams.chance("skillweak", weakNow);
            const crit = r.hit.critRate > 0 && streams.chance("skillcrit", r.hit.critRate);
            const dmg = s.mode === "random" ? keywordHit(r.hit, crit, weak) : r.average;
            deal("skill", dmg, null, crit, weak);
            // the debuffs of the hit on the target (a hit again renews them)
            h.debuffs?.forEach((d, dk) => {
              if (d.ifBuff !== undefined && !skills.some((x, j) => skillUntil[j] > now && x.buffs?.includes(d.ifBuff!))) return;
              const key = `${i}/${g}/${dk}`;
              const until = now + d.duration;
              if (until <= (hitDebuffUntil.get(key) ?? -Infinity)) return;
              hitDebuffUntil.set(key, until);
              skillVersion++;
              timers.add(until, () => skillVersion++);
            });
            // the procs of a hit that is not a weakspot hit count for the cast's limit (observed: Butterfly
            // Swarm, 0: only its weakspot hits trigger the Finale); a weakspot hit has none
            skillProcCap = weak ? null : cap;
            attackEvent({
              kind: "attack",
              attacker: "self",
              victim: "enemy",
              weak,
              crit,
              keyword: 0,
              formula: h.attackType,
              source: "deviation",
              damage: dmg,
              falloff: 1,
              // a hit of the skill's behaviour (NodeAttack): not a bullet; its Weapon DMG counts as a hit
              // of the weapon in hand (observed in the game; the scripts give such hits no item)
              weaponNo: h.attackType === 2 ? handArm().weaponNo : null,
            });
            skillProcCap = null;
          });
        }
      }
    });
  };
  /**
   * An own hit of a tree on the target (NodeAttack: Outer Space's lightning, the explosion of Boom!
   * Boom!, the AoE of Holographic Resonance): its attack value from the tree, the damage formula of its
   * attack type and element with the values of this moment (the build and the trees), as the hits of
   * a deviation skill; no weakspot; a crit only where the formula allows one (the crit rate of the
   * attack type). The damage counts as "tree"; the hit event has the source "tree": only the checks
   * that ask for its element, status damage or keyword see it (matchAttack).
   */
  function ownHit(h: OwnHit) {
    const arm = handArm();
    const v = values(arm);
    const kw = h.keywordDamage && h.keyword ? h.keyword : undefined;
    const key = `${h.formula}/${h.element}/${kw ?? 0}/${h.attack}`;
    let r = v.ownHits.get(key);
    if (r === undefined) {
      r = computeDamage({
        ...v.input,
        deviation: {
          attackPerPsi: 0,
          attack: h.attack,
          attackType: h.formula,
          element: h.element,
          interval: 1,
          weakspot: 0,
          ...(kw ? { keyword: kw } : {}),
        },
      }).deviation;
      v.ownHits.set(key, r);
    }
    if (!r) return;
    const crit = r.hit.critRate > 0 && streams.chance("treecrit", r.hit.critRate);
    const dmg = s.mode === "random" ? keywordHit(r.hit, crit, false) : r.average;
    out.treeHits++;
    deal("tree", dmg, arm, crit, false);
    attackEvent({
      kind: "attack",
      attacker: "self",
      victim: "enemy",
      weak: false,
      crit,
      keyword: h.keyword,
      formula: h.formula,
      element: h.element,
      source: "tree",
      damage: dmg,
      falloff: 1,
      // no weapon item: the item check and the bullet source check fail (as a deviation skill's hit)
      weaponNo: null,
    });
  }
  /** Psi Intensity and Attack of the player at this moment (the values of the hits: own hits of the trees). */
  function playerStat(attr: "skill_power" | "attack"): number {
    const i = values(handArm()).input;
    return attr === "skill_power"
      ? Math.max(0, (i.psiIntensity ?? 0) * (1 + (i.psiPct ?? 0)))
      : Math.max(0, i.attack * (1 + (i.attackPct ?? 0)));
  }

  /** Cast the skills whose moment has come ("ready", "lastBullet", "reload"). */
  const trySkills = (moment: "shot" | "reload", arm: Arm) => {
    for (let i = 0; i < skills.length; i++) {
      const tm = timings[i];
      const fits =
        tm === "ready" ||
        (tm === "lastBullet" && moment === "shot" && arm.clip === 1) ||
        (tm === "reload" && moment === "reload");
      if (fits && skillReady(i)) cast(i);
    }
  };

  // ---- ammunition and reloads
  let nextShot = 0;
  let reloadSeq = 0;
  /** The player is in the shoot state (SHOOT_STATE): from the first shot of a gun until a reload or a switch. */
  let shootState = false;
  const leaveShoot = () => {
    if (!shootState) return;
    shootState = false;
    rt.emit({ kind: "state", state: SHOOT_STATE, unit: "self", enter: false });
  };
  /** The player is in the reload state (RELOAD_STATE) with this token (0: not). */
  let reloadState = 0;
  /** Leave the reload state (the reload is done, a switch or a refill ended it). */
  const leaveReload = () => {
    if (!reloadState) return;
    reloadState = 0;
    rt.emit({ kind: "state", state: RELOAD_STATE, unit: "self", enter: false });
  };
  const startReload = (arm: Arm, delay: number) => {
    if (skills.length && !arm.melee) {
      now += delay; // the moment the reload begins
      trySkills("reload", arm);
      now -= delay;
      // a skill refilled the magazine: no reload
      if (arm.clip >= arm.magazine) {
        nextShot = Math.max(now + delay, busyUntil);
        return;
      }
    }
    const token = ++reloadSeq;
    arm.reload = token;
    // the reload time counts with the Reload Efficiency of the moment the reload begins (after
    // the interval of the last shot): a buff that ends before it does not count, one that starts
    // during the reload does not shorten it
    const begin = () => {
      if (arm.reload !== token) return; // a switch cancelled the reload
      const seconds = values(arm).weapon.reloadSeconds;
      const done = now + seconds;
      nextShot = done;
      log?.reload(now, arm.key, done);
      leaveShoot();
      reloadState = token;
      rt.emit({ kind: "state", state: RELOAD_STATE, unit: "self" });
      timers.add(done, () => {
        if (arm.reload !== token) return; // a switch cancelled the reload
        arm.reload = 0;
        out.reloads++;
        out.reloadTime += seconds;
        arm.magazine = values(arm).weapon.magazine;
        arm.clip = arm.magazine;
        // the reload resets the shots to the next bolt pull (update_runtime_data_when_reload_finish)
        arm.plugShots = 0;
        rt.emit({ kind: "reload" });
        rt.emit({ kind: "property", name: "cur_clip_left" });
        // the state ends with the full magazine (Abnormal Increase checks it on leaving)
        if (reloadState === token) leaveReload();
      });
    };
    if (delay > 0) {
      // until it begins: the time with the values of now (a refill that ends the reload early uses it)
      nextShot = now + delay + values(arm).weapon.reloadSeconds;
      timers.add(now + delay, begin);
    } else begin();
  };

  // ---- weapon switches
  let phase: Phase | null = null;
  let pendingSwitch: Arm | null = null;
  let refreshBlockedUntil = -Infinity;
  const secStatus = sec?.kwStatus;
  let segment: SimSegment | null = null;
  const startSegment = (arm: SimSegment["arm"]) => {
    if (segment) segment.to = now;
    segment = { from: now, to: duration, arm };
    out.segments.push(segment);
  };
  /** Draw a weapon: its bound roots start, the switch state ends. */
  const draw = (arm: Arm, first: boolean) => {
    held = arm;
    startSegment(arm.key);
    for (const r of arm.roots) {
      const def = rt.def(r.buffId, r.level);
      if (def) arm.insts.push(rt.addBuff(def, "self", "self", 1, def.life));
    }
    if (first) rt.emit({ kind: "state", state: WEAPON_SWITCH_STATE, unit: "self" });
    rt.emit({ kind: "state", state: WEAPON_SWITCH_STATE, unit: "self", enter: false });
    rt.emit({ kind: "property", name: "cur_clip_left" });
    kwVersion++;
    nextShot = now;
    if (arm.plugBroken) {
      // the bolt pull that the switch broke starts again in full (the state stays with the item)
      arm.plugBroken = false;
      const p = values(arm).weapon.shot.plug;
      arm.plugUntil = now + p;
      nextShot = now + p;
      log?.plug(now, arm.key, now + p);
    }
    // a kill phase: swings at the object until it breaks, then back to the main weapon
    if (arm.melee && killPending) {
      for (let i = 0; i < killSwings; i++) {
        const last = i === killSwings - 1;
        timers.add(now + (i + 1) * swingTime, () => {
          swing(last);
          if (!last) return;
          killPending = false;
          switchTo(main);
        });
      }
    }
  };
  const speed = (from: Arm, attr: string) =>
    Math.max(-0.9, attrValue(input.program, from.totals, rt, "self", attr, input.limits));
  /** Start a switch: the old weapon's buffs end (and what the data ends on a switch). */
  const switchTo = (to: Arm) => {
    const from = held ?? main;
    const time =
      from.unequipTime / (1 + speed(from, "weapon_holster_speed_add_rate")) +
      to.equipTime / (1 + speed(from, "weapon_draw_speed_add_rate"));
    const rootIds = new Set(from.roots.map((r) => r.buffId));
    const before = new Map<number, number>();
    for (const b of rt.buffsOn("self")) if (!rootIds.has(b.id)) before.set(b.id, (before.get(b.id) ?? 0) + b.stacks);
    leaveShoot();
    if (from.reload && reloadState === from.reload) leaveReload();
    from.reload = 0; // a switch cancels the reload; the magazine keeps its bullets
    // a bolt pull in progress breaks off (CompShootPlayerClient._break_relate_state_plugging)
    if (from.plugUntil > now + 1e-9) {
      from.plugBroken = true;
      from.plugUntil = -Infinity;
      log?.plugCut(now);
    }
    held = null;
    startSegment("switch");
    rt.emit({ kind: "state", state: WEAPON_SWITCH_STATE, unit: "self" });
    rt.emit({ kind: "switch" });
    rt.endOnSwitch();
    for (const inst of from.insts) rt.removeBuff(inst);
    from.insts = [];
    const after = new Map<number, number>();
    for (const b of rt.buffsOn("self")) after.set(b.id, (after.get(b.id) ?? 0) + b.stacks);
    const reset: SimSwap["reset"] = [];
    for (const [id, n] of before) if ((after.get(id) ?? 0) < n) reset.push({ id, before: n, after: after.get(id) ?? 0 });
    out.swaps.push({ at: now, time, from: from.key, to: to.key, reset });
    timers.add(now + time, () => draw(to, false));
  };
  const statusApplied = (p: Phase) =>
    !!secStatus && p.untilStatus && (lastApplied.get(secStatus) ?? -Infinity) >= p.start;
  const phaseDone = (p: Phase) => p.shots <= 0 || statusApplied(p) || (p.kind === "empty" && sec!.clip <= 0);
  const endPhase = () => {
    if (phase && phase.kind === "refresh" && phase.untilStatus && !statusApplied(phase))
      refreshBlockedUntil = now + REFRESH_RETRY;
    phase = null;
  };

  // ---- kills of an object with the melee weapon (see SimKill): no damage on the target
  let killPending = false;
  let lastKill = -Infinity;
  /** The empty magazine of the main weapon had its kill (cycle "reload"); bullets in it clear this. */
  let emptyKillDone = false;
  const killSwings = killCfg
    ? Math.max(1, Math.round(plan!.killHeavy ? killCfg.heavySwings : killCfg.lightSwings))
    : 1;
  const swingTime = killCfg ? Math.max(0.05, plan!.killHeavy ? killCfg.heavyTime : killCfg.lightTime) : 0;
  /** One swing at the object; the last one breaks it (event "kill"). */
  const swing = (last: boolean) => {
    const heavy = plan!.killHeavy;
    const ev = killOf(heavy, heavy ? killCfg!.heavyHit : killCfg!.lightHit);
    rt.emit({ kind: "attack", ...ev });
    // the heavy attack behaviour sends it whatever it hits (Long Axe: Fortress Warfare)
    if (heavy) rt.emit({ kind: "custom", name: "axe_field", unit: "self", data: null });
    if (!last) return;
    out.kills.push({ at: now, heavy });
    lastKill = now;
    const before = new Map(rt.casts);
    rt.emit({ kind: "kill", ...ev });
    // the buffs that the kill cast (the result follows them)
    for (const [id, n] of rt.casts) if (n > (before.get(id) ?? 0) && !rt.def(id)?.keyword) killBuffIds.add(id);
  };
  /** Seconds from the start of a kill phase to the kill (switch to the melee weapon, swings). */
  const killLead = () => main.unequipTime + (melee?.equipTime ?? 0) + killSwings * swingTime;
  /** A kill phase starts now (the main weapon is in hand and ready). */
  const killDue = (arm: Arm) => {
    if (!killsOn || !melee || arm !== main || now + killLead() >= duration) return false;
    if (plan!.killCycle === "every") return now + killLead() >= lastKill + plan!.killEvery - 1e-9;
    if (plan!.killCycle === "reload") return arm.clip <= 0 && !emptyKillDone;
    return false;
  };

  // ---- shots
  const shoot = (arm: Arm) => {
    const v = values(arm);
    const w = v.weapon;
    out.shots++;
    arm.clip = Math.max(0, arm.clip - 1);
    if (!shootState && !arm.melee) {
      shootState = true;
      rt.emit({ kind: "state", state: SHOOT_STATE, unit: "self" });
    }
    rt.emit({ kind: "property", name: "cur_clip_left" });
    rt.emit({ kind: "shoot" });
    const hit = streams.chance("hit", s.hitRate);
    log?.shot(now, arm.key, arm.clip, arm.magazine, hit);
    if (hit) {
      out.hits++;
      const cur = values(arm).weapon; // the shot events may have changed values
      const weak = streams.chance("weak", weakNow);
      const critRate = values(arm).critRate;
      let crit = false;
      let dmg = 0;
      const pellets = Math.max(1, arm.base.pellets);
      if (s.mode === "random") {
        for (let i = 0; i < pellets; i++) {
          const c = streams.chance("crit", critRate);
          crit ||= c;
          dmg += c ? (weak ? cur.critWeakspot : cur.crit) : weak ? cur.weakspot : cur.normal;
        }
      } else {
        crit = streams.chance("crit", critRate);
        dmg = cur.averageShot;
      }
      deal("weapon", dmg, arm, crit, weak, pellets);
      attackEvent({
        kind: "attack",
        attacker: "self",
        victim: "enemy",
        weak,
        crit,
        keyword: 0,
        formula: 2,
        damage: dmg,
        falloff: cur.falloffFactor,
        weaponNo: arm.weaponNo,
      });
      rt.consumeWeaponEffects();
      if (arm.trigger === "chance" && arm.kwp) {
        const k = values(arm).other.keyword;
        if (k && streams.chance("kw", k.chancePerShot)) proc(arm, "enemy");
      }
    } else rt.emit({ kind: "miss" });
    // the shot cycle (damage.ts shotCycle): a bolt pull after every n-th shot with rounds left
    // (none after the last one), else the interval I; the values of this moment
    const cyc = values(arm).weapon.shot;
    let interval = cyc.interval > 0 ? cyc.interval : 60 / Math.max(1, w.rpm);
    if (cyc.shotsPerPlug > 0) {
      arm.plugShots = (arm.plugShots + 1) % cyc.shotsPerPlug;
      if (arm.plugShots === 0 && arm.clip > 0) {
        interval = cyc.plugged;
        arm.plugUntil = now + cyc.fire + cyc.plug;
        log?.plug(now + cyc.fire, arm.key, arm.plugUntil);
      }
    }
    if (burst && arm === main && arm.clip <= 0 && burstEnd === Infinity) {
      burstEnd = now;
      out.burstSeconds = Math.min(duration, now + interval);
    }
    if (!multi) {
      if (arm.clip <= 0) startReload(arm, interval);
      else nextShot = now + interval;
      return;
    }
    const soon = now + Math.min(interval, Math.max(0, arm.recovery));
    if (arm === sec && phase) {
      phase.shots--;
      if (phaseDone(phase)) {
        endPhase();
        pendingSwitch = main;
        nextShot = soon;
        return;
      }
    } else if (arm === main && arm.clip <= 0 && plan!.onEmpty && sec && sec.clip > 0) {
      phase = { kind: "empty", shots: sec.clip, untilStatus: false, start: now };
      pendingSwitch = sec;
      nextShot = soon;
      return;
    } else if (arm === main && arm.clip <= 0 && plan!.killCycle === "reload" && killDue(arm)) {
      // the kill first (act at `soon`), the reload after it
      nextShot = soon;
      return;
    }
    if (arm.clip <= 0) startReload(arm, interval);
    else nextShot = now + interval;
  };

  /** The weapon in hand is ready: switch (plan) or shoot. */
  const act = () => {
    const arm = held!;
    if (multi) {
      if (pendingSwitch) {
        const to = pendingSwitch;
        pendingSwitch = null;
        switchTo(to);
        return;
      }
      if (
        arm === main &&
        sec &&
        secStatus &&
        plan!.refreshBelow !== null &&
        now >= refreshBlockedUntil &&
        (statusUntil.get(secStatus) ?? -Infinity) - now < plan!.refreshBelow
      ) {
        phase = { kind: "refresh", shots: Math.max(1, plan!.refreshShots), untilStatus: plan!.untilStatus, start: now };
        switchTo(sec);
        return;
      }
      if (arm === main && arm.clip > 0) emptyKillDone = false;
      if (killDue(arm)) {
        if (plan!.killCycle === "reload") emptyKillDone = true;
        killPending = true;
        switchTo(melee!);
        return;
      }
    }
    if (skills.length && !arm.melee) {
      trySkills("shot", arm);
      // the cast keeps the hands busy: shoot afterwards
      if (nextShot > now + 1e-9) return;
    }
    if (arm.clip > 0) {
      if (!arm.melee) out.lastBullets[arm.key] += arm.clip === 1 ? 1 : 0;
      shotKind = arm.clip === 1 ? "last" : arm.clip === 2 ? "arming" : "shot";
      lastShot = { at: now, kind: shotKind };
      try {
        shoot(arm);
      } finally {
        shotKind = null;
      }
    }
    // empty magazine without a reload (ammunition taken by a tree, or back from a switch): reload now
    else startReload(arm, 0);
  };

  // ---- the log of the replay (only on request): the state after each step of the fight
  let fightStart = 0;
  const rootIds = log ? new Set([...input.roots, ...arms.flatMap((a) => a.roots)].map((r) => r.buffId)) : null;
  const logStep = (sink: LogSink) => {
    const buffs: LogBuffState[] = [];
    for (const unit of ["self", "enemy"] as const) {
      // one entry per buff (copies of it: the stacks add up, the longest duration)
      const byId = new Map<number, LogBuffState>();
      for (const b of rt.buffsOf(unit)) {
        // not the keyword buffs (the keyword entries below show them) and not the buffs that only
        // carry the effects of an item (permanent, no stacks)
        if (b.def.keyword || b.def.keywordSub) continue;
        if (rootIds!.has(b.def.id) && b.expires === Infinity && b.def.maxStack <= 1) continue;
        const e = byId.get(b.def.id);
        if (e) {
          e.stacks += b.stacks;
          e.until = Math.max(e.until, b.expires);
        } else
          byId.set(b.def.id, {
            key: `b:${unit}:${b.def.id}`,
            unit,
            kind: "buff",
            id: b.def.id,
            stacks: b.stacks,
            until: b.expires,
          });
      }
      buffs.push(...byId.values());
    }
    // the keywords of the weapons: stacks and traps, the mark, Fortress Warfare
    const shown = new Set<TargetStatus>();
    for (const a of arms) {
      const p = a.kwp;
      if (!p) continue;
      let stacks = 0;
      let until = -Infinity;
      if (p.kind === "dot" || p.id === "fastGunner") {
        for (const x of a.kwStacks)
          if (x > now) {
            stacks++;
            until = Math.max(until, x);
          }
      } else if (p.kind === "buff" && a.kwBuffUntil > now) {
        stacks = 1;
        until = a.kwBuffUntil;
      }
      if (!stacks) continue;
      const unit = p.id === "fastGunner" || p.id === "fortress" ? "self" : "enemy";
      buffs.push({ key: `kw:${a.key}`, unit, kind: "keyword", arm: a.key, keyword: p.id, stacks, until });
      if (a.kwStatus) shown.add(a.kwStatus);
    }
    // the other statuses of the target (Power Surge, a status of the target section or of a tree)
    for (const st of TARGET_STATUSES) {
      if (shown.has(st)) continue;
      const until = statusUntil.get(st) ?? -Infinity;
      if (fixed.has(st)) buffs.push({ key: `st:${st}`, unit: "enemy", kind: "status", status: st, stacks: 1, until: Infinity });
      else if (kwStatuses.includes(st) && statusOn(st))
        buffs.push({ key: `st:${st}`, unit: "enemy", kind: "status", status: st, stacks: 1, until: until > now ? until : Infinity });
    }
    skills.forEach((sk, i) => {
      if (sk.window && skillUntil[i] > now)
        buffs.push({ key: `skill:${i}`, unit: "self", kind: "skill", skill: i, stacks: 1, until: skillUntil[i] });
    });
    const a = held;
    sink.step(now, {
      hand: a ? a.key : "switch",
      clip: a ? a.clip : 0,
      mag: a && !a.melee ? a.magazine : 0,
      reloading: !!a && a.reload !== 0,
      buffs,
      version: `${rt.version}/${skillVersion}`,
      // what the effects of the trees and the skill buffs add to the buckets of the damage model
      bonuses: () => {
        const d: Record<string, number> = { ...bucketDeltas(rt, input.program.attrInit, true, target) };
        const sk = skillState().buckets;
        for (const b in sk) d[b] = (d[b] ?? 0) + (sk[b as ModelBucket] ?? 0);
        return d;
      },
    });
  };

  // ---- start
  for (const a of arms) {
    if (a.melee) continue;
    a.magazine = values(a).weapon.magazine;
    a.clip = a.magazine;
  }
  if (!multi) {
    // the magazine is full, the root buffs run on the player; the player draws the weapon: one
    // weapon switch at the start (Weapon Symphony; assumption)
    for (const r of input.roots) {
      const def = rt.def(r.buffId, r.level);
      if (def) rt.addBuff(def, "self", "self", 1, def.life);
    }
    rt.emit({ kind: "state", state: WEAPON_SWITCH_STATE, unit: "self" });
    // a skill that draws the weapon again: the runtime follows the state, so the first draw ends too
    if (followSwitch) rt.emit({ kind: "state", state: WEAPON_SWITCH_STATE, unit: "self", enter: false });
  } else {
    const first = plan!.openShots > 0 && sec ? sec : main;
    if (first === sec) phase = { kind: "open", shots: plan!.openShots, untilStatus: plan!.untilStatus, start: 0 };
    const heavies = Math.max(0, Math.round(plan!.meleeHeavies));
    const preKills = killsOn ? Math.max(0, Math.round(plan!.preKills)) : 0;
    if (melee && heavies + preKills > 0) {
      // before the fight: heavy attacks on the target, then the kills of objects; the switch to the
      // first gun ends at about t = 0. Times of the hits from the draw:
      const hits: { at: number; heavy: boolean; last: boolean }[] = [];
      let t = 0;
      for (let i = 0; i < heavies; i++) {
        t += i === 0 ? MELEE_WINDUP : MELEE_HEAVY_INTERVAL;
        hits.push({ at: t, heavy: true, last: false });
      }
      for (let k = 0; k < preKills; k++)
        for (let i = 0; i < killSwings; i++) {
          t += swingTime;
          hits.push({ at: t, heavy: false, last: i === killSwings - 1 });
        }
      const sw = melee.unequipTime + first.equipTime;
      const lastHit = -sw;
      const start = lastHit - t;
      now = start;
      fightStart = start;
      for (const r of commonRoots) {
        const def = rt.def(r.buffId, r.level);
        if (def) rt.addBuff(def, "self", "self", 1, def.life);
      }
      draw(melee, true);
      held = melee;
      for (const h of hits) {
        if (!h.heavy) {
          timers.add(start + h.at, () => swing(h.last));
          continue;
        }
        timers.add(start + h.at, () => {
          const dmg = melee.heavyDamage;
          deal("weapon", dmg, melee);
          rt.emit({ kind: "custom", name: "axe_field", unit: "self", data: null });
          attackEvent({
            kind: "attack",
            attacker: "self",
            victim: "enemy",
            weak: false,
            crit: false,
            keyword: 0,
            formula: 1,
            damage: dmg,
            falloff: 1,
            melee: 2,
            weaponNo: melee.weaponNo,
          });
        });
      }
      timers.add(lastHit, () => switchTo(first));
    } else {
      for (const r of commonRoots) {
        const def = rt.def(r.buffId, r.level);
        if (def) rt.addBuff(def, "self", "self", 1, def.life);
      }
      draw(first, true);
    }
  }

  if (log) logStep(log);
  for (let guard = 0; guard < 2_000_000; guard++) {
    const tTimer = timers.peek();
    // the tail of a burst: no new shots (nor switches); it ends with the damage over time of the main weapon
    const tailNow = tail > 0 && burstEnd < Infinity;
    const tShot = held && !held.melee && held.reload === 0 && !tailNow ? nextShot : Infinity;
    const t = Math.min(tTimer, tShot);
    // a small margin: sums of intervals have rounding errors (the kill can end the fight earlier)
    if (!(t < fightEnd - 1e-9) || t > burstEnd + tail + 1e-9) break;
    if (tailNow && t > burstEnd + 1e-9 && main.kwTickNext === Infinity) break;
    now = t;
    if (tTimer <= tShot) timers.pop()!.fn();
    else act();
    if (log) logStep(log);
  }
  now = fightEnd;
  // activations still open at the end of the fight last until then
  for (const id in out.effectEvents) {
    const e = out.effectEvents[id];
    settleEvents(e);
    if (e.live.size) e.life += fightEnd - e.since;
  }
  if (segment) (segment as SimSegment).to = fightEnd;
  for (const m of rt.missing) out.missing.add(m);
  if (out.enemy) {
    for (const p of out.enemy.phases) p.to = Math.min(p.to, fightEnd);
    for (const w of out.windows) w.to = Math.min(w.to, fightEnd);
    out.enemy.hp = foeHp;
  }
  if (log)
    out.log = log.finish({
      start: fightStart,
      end: burst ? Math.min(duration, out.burstSeconds) : fightEnd,
      ...(out.enemy
        ? { enemy: { hp: foeMax, killAt: out.enemy.killAt, phases: out.enemy.phases.map((p) => ({ ...p })) } }
        : {}),
      swaps: out.swaps,
      casts: out.casts,
      kills: out.kills,
      summary: {
        total: out.total,
        split: out.split,
        byWeapon: out.byWeapon,
        preFight: out.preFight,
        shots: out.shots,
        hits: out.hits,
        reloads: out.reloads,
        procs: out.procs,
        extraHits: out.extraHits,
      },
    });
  return out;
}

// ---------------------------------------------------------------- runs

/** At most this many plans per search (deterministic: no time limit). */
export const PLAN_SEARCH_LIMIT = 80;

/** A plan with valid numbers. */
export function cleanPlan(p: Partial<SwapPlan>): SwapPlan {
  const int = (x: unknown, min: number, max: number, d: number) =>
    typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x))) : d;
  const below = p.refreshBelow;
  return {
    meleeHeavies: int(p.meleeHeavies, 0, 3, 0),
    openShots: int(p.openShots, 0, 50, 0),
    untilStatus: p.untilStatus !== false,
    refreshBelow:
      typeof below === "number" && Number.isFinite(below) ? Math.min(60, Math.max(0, below)) : null,
    refreshShots: int(p.refreshShots, 1, 50, 1),
    onEmpty: !!p.onEmpty,
    preKills: int(p.preKills, 0, 3, 0),
    killHeavy: !!p.killHeavy,
    killCycle: KILL_CYCLES.includes(p.killCycle as KillCycle) ? (p.killCycle as KillCycle) : "off",
    killEvery:
      typeof p.killEvery === "number" && Number.isFinite(p.killEvery)
        ? Math.min(120, Math.max(1, p.killEvery))
        : MAIN_ONLY.killEvery,
  };
}

const planKey = (p: SwapPlan) => JSON.stringify(p);

/**
 * The same plan without settings that do nothing (the interval of another kill cycle, a heavy kill
 * without kills, kills without the melee weapon's kill), so the search runs it once.
 */
export function plainPlan(p: SwapPlan, kills: boolean): SwapPlan {
  if (!kills) return { ...p, preKills: 0, killHeavy: false, killCycle: "off", killEvery: MAIN_ONLY.killEvery };
  const any = p.preKills > 0 || p.killCycle !== "off";
  return {
    ...p,
    killHeavy: any && p.killHeavy,
    killEvery: p.killCycle === "every" ? p.killEvery : MAIN_ONLY.killEvery,
  };
}

/** Intervals of the kill cycle that the search tries (s). */
export const KILL_EVERY_VALUES = [6, 8, 10, 12, 15, 20, 30];

/**
 * Progress of a simulation: plans of the search ("plans") or runs ("runs"); `total` of the plans
 * is an estimate (the search ends when nothing improves) that grows if the search goes on.
 */
export interface SimProgress {
  phase: "plans" | "runs";
  done: number;
  total: number;
}

/** The steps of a simulation: it yields its progress after each plan and each run. */
export type SimSteps<T> = Generator<SimProgress, T, void>;

/** Run the steps of a simulation to the end at once. */
export function runSteps<T>(steps: SimSteps<T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * Search the plan with the most damage (expected values, one run each): a few starting plans,
 * then one setting after the other (coordinate search) until nothing improves. A plan must beat
 * the best one so far by more than 0.01 % (ties keep the simpler, earlier plan).
 */
export function searchPlans(input: SimInput, s: SimSettings): { plan: SwapPlan; total: number; tried: number } {
  return runSteps(searchPlanSteps(input, s));
}

/** searchPlans step by step: yields after each new plan (see SimSteps). */
export function* searchPlanSteps(
  input: SimInput,
  s: SimSettings,
): SimSteps<{ plan: SwapPlan; total: number; tried: number }> {
  const lo = input.loadout!;
  const exp: SimSettings = { ...s, mode: "expected", runs: 1 };
  const memo = new Map<string, number>();
  const kills = !!lo.melee?.kill;
  let estimate = 0;
  function* score(p: SwapPlan): SimSteps<number> {
    const k = planKey(plainPlan(p, kills));
    let v = memo.get(k);
    if (v === undefined) {
      v = memo.size < PLAN_SEARCH_LIMIT ? scoreOf(runOnce(input, exp, exp.seed, p), exp) : -Infinity;
      memo.set(k, v);
      if (v > -Infinity) {
        const done = [...memo.values()].filter((x) => x > -Infinity).length;
        yield { phase: "plans", done, total: Math.max(done, estimate) };
      }
    }
    return v;
  }
  const secKw = lo.secondary?.base.keyword?.params;
  const secStatus = !!secKw && !!STATUS_OF_KEYWORD[secKw.id];
  const dims: { key: keyof SwapPlan; values: (number | boolean | string | null)[] }[] = [];
  if (lo.melee) dims.push({ key: "meleeHeavies", values: [0, 1, 2, 3] });
  if (kills) {
    dims.push({ key: "preKills", values: [0, 1, 2, 3] });
    dims.push({ key: "killCycle", values: [...KILL_CYCLES] });
    dims.push({ key: "killEvery", values: KILL_EVERY_VALUES });
    dims.push({ key: "killHeavy", values: [false, true] });
  }
  if (lo.secondary) {
    dims.push({ key: "openShots", values: [0, 1, 2, 3] });
    if (secStatus) {
      dims.push({ key: "refreshBelow", values: [null, 0, 1, 2, 4] });
      dims.push({ key: "refreshShots", values: [1, 2, 3] });
      dims.push({ key: "untilStatus", values: [true, false] });
    }
    dims.push({ key: "onEmpty", values: [false, true] });
  }
  const seeds: SwapPlan[] = [MAIN_ONLY];
  const mark = { ...MAIN_ONLY, openShots: 1, untilStatus: true, refreshBelow: 1, refreshShots: 3 };
  if (lo.secondary && secStatus) seeds.push(mark);
  if (lo.melee) {
    seeds.push({ ...MAIN_ONLY, meleeHeavies: 1 });
    if (lo.secondary && secStatus) seeds.push({ ...mark, meleeHeavies: 1 });
  }
  if (kills) {
    // a kill before the fight and one every 10 s (the length of a typical kill buff)
    const kill = { ...MAIN_ONLY, preKills: 1, killCycle: "every" as const, killEvery: 10 };
    seeds.push(kill);
    if (lo.secondary && secStatus) seeds.push({ ...mark, preKills: 1, killCycle: "every", killEvery: 10 });
  }
  // the starting plans and one pass over each setting (a value per setting is the plan of
  // the pass before): a rough upper end for the progress
  estimate = Math.min(PLAN_SEARCH_LIMIT, seeds.length + dims.reduce((a, d) => a + d.values.length - 1, 0));
  let best = seeds[0];
  let bestV = yield* score(best);
  const better = (v: number) => v > bestV + Math.abs(bestV) * 1e-4;
  for (const p of seeds.slice(1)) {
    const v = yield* score(p);
    if (better(v)) {
      best = p;
      bestV = v;
    }
  }
  for (let pass = 0; pass < 4; pass++) {
    let improved = false;
    for (const d of dims) {
      for (const x of d.values) {
        const p = plainPlan({ ...best, [d.key]: x } as SwapPlan, kills);
        const v = yield* score(p);
        if (better(v)) {
          best = p;
          bestV = v;
          improved = true;
        }
      }
    }
    if (!improved || memo.size >= PLAN_SEARCH_LIMIT) break;
  }
  return { plan: best, total: bestV, tried: [...memo.values()].filter((v) => v > -Infinity).length };
}

/**
 * The score of a run for the searches (plan of the switches, skill timings): its damage; with an enemy
 * whose kill ends the fight, the damage per second up to the kill (a faster kill is better; the damage
 * of every killing run is the enemy's HP).
 */
function scoreOf(o: RunOut, s: SimSettings): number {
  if (o.enemy && o.enemy.killAt !== null) return o.total / Math.max(1e-6, o.enemy.killAt);
  return o.enemy ? o.total / Math.max(1, s.duration) : o.total;
}

/** Runs of a plan (one run in the expected mode, `runs` runs in the random mode); yields after each run. */
function* runsOf(
  inp: SimInput,
  s: SimSettings,
  plan: SwapPlan | null,
  progress: { done: number; total: number },
): SimSteps<RunOut[]> {
  const outs: RunOut[] = [];
  for (let i = 0; i < s.runs; i++) {
    outs.push(runOnce(inp, s, s.seed + i * 7919, plan));
    progress.done++;
    yield { phase: "runs", done: progress.done, total: progress.total };
  }
  return outs;
}

/** Run the simulation (one run in the expected mode, `runs` runs in the random mode). */
export function simulate(input: SimInput, settings: SimSettings): SimResult {
  return runSteps(simulateSteps(input, settings));
}

/**
 * The simulation step by step: it yields its progress after each plan of the search and each run,
 * so a caller (the calculation worker) can pause, report the progress or stop (see SimSteps).
 */
export function* simulateSteps(input: SimInput, settings: SimSettings): SimSteps<SimResult> {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const { s, inp } = prepare(input, settings);
  return yield* preparedSteps(input, s, inp, t0);
}

/**
 * One run of the fight with its event log, for the replay (see sim-log.ts). The plan of the weapon
 * switches and the timings of the deviation skills are those of a result (`of`); nothing is searched.
 * Expected mode: the run of the result (the same numbers). Random mode: its first run.
 */
export function simulateLog(
  input: SimInput,
  settings: SimSettings,
  of: Pick<SimResult, "plan" | "skillPlan">,
  limit?: number,
): SimLog {
  const { s, inp } = prepare(input, settings);
  if (inp.skills?.length)
    inp.skills = inp.skills.map((x, i) => ({
      ...x,
      timing: of.skillPlan?.timings[i] ?? (x.timing === "auto" ? "ready" : x.timing),
    }));
  const l = inp.loadout;
  const plan = l ? (of.plan?.plan ?? (l.plan.mode === "manual" ? cleanPlan(l.plan.plan) : MAIN_ONLY)) : null;
  return runOnce(inp, s, s.seed, plan, new LogSink(s.mode, limit)).log!;
}

/** The settings within their limits, and the input with the weakspot rate of the settings (a cold burst: one weapon). */
function prepare(input: SimInput, settings: SimSettings): { s: SimSettings; inp: SimInput } {
  const s: SimSettings = {
    ...settings,
    // an enemy whose kill ends the fight: the fight runs until the kill, at most KILL_LIMIT s
    duration: input.enemy?.endOnKill && !settings.burst ? KILL_LIMIT : Math.min(600, Math.max(1, settings.duration)),
    hitRate: Math.min(1, Math.max(0, settings.hitRate)),
    // a target without a weak part (an enemy of the game data): no weakspot hits
    weakspotRate: input.base.target?.weakspot === false ? 0 : Math.min(1, Math.max(0, settings.weakspotRate)),
    runs: settings.mode === "random" ? Math.min(1000, Math.max(1, Math.round(settings.runs))) : 1,
  };
  // burst without preparation: a cold start (only the main weapon, no deviation skills)
  const cold = !!s.burst && !s.burst.prep;
  // the weakspot rate of the simulation is also the share in the expected damage of a hit
  const ws = (b: DamageInput): DamageInput => ({ ...b, weakspotHitRate: s.weakspotRate });
  const lo = input.loadout;
  const inp: SimInput = {
    ...input,
    base: ws(input.base),
    ...(lo
      ? {
          loadout: {
            ...lo,
            secondary: lo.secondary ? { ...lo.secondary, base: ws(lo.secondary.base) } : null,
            melee: lo.melee ? { ...lo.melee, base: ws(lo.melee.base) } : null,
            ...(cold ? { plan: { mode: "manual" as const, plan: MAIN_ONLY } } : {}),
          },
        }
      : {}),
    ...(cold ? { skills: undefined } : {}),
  };
  return { s, inp };
}

/** simulateSteps after `prepare`. */
function* preparedSteps(input: SimInput, s: SimSettings, inp: SimInput, t0: number): SimSteps<SimResult> {
  let plan: SwapPlan | null = null;
  let planResult: SimPlanResult | null = null;
  // the deviation skills: try the timings of the "auto" ones (expected values, one run each) with the
  // user's plan of the switches (or only the main weapon) and keep the best; then the plan search
  let skillPlan: SimResult["skillPlan"] = null;
  if (inp.skills?.length) {
    const auto = inp.skills.map((x, i) => (x.timing === "auto" ? i : -1)).filter((i) => i >= 0);
    const fixed = inp.skills.map((x) => (x.timing === "auto" ? "ready" : x.timing));
    let best = fixed;
    let tried = 0;
    if (auto.length) {
      const exp: SimSettings = { ...s, mode: "expected", runs: 1 };
      const trialPlan = inp.loadout
        ? inp.loadout.plan.mode === "manual"
          ? cleanPlan(inp.loadout.plan.plan)
          : MAIN_ONLY
        : null;
      let bestTotal = -Infinity;
      const combos: SkillTiming[][] = [];
      const walk = (k: number, cur: SkillTiming[]) => {
        if (k === auto.length) return void combos.push([...cur]);
        for (const tm of SKILL_TIMINGS) {
          cur[auto[k]] = tm;
          walk(k + 1, cur);
        }
      };
      walk(0, [...fixed]);
      for (const c of combos) {
        const trial: SimInput = { ...inp, skills: inp.skills.map((x, i) => ({ ...x, timing: c[i] })) };
        const total = scoreOf(runOnce(trial, exp, exp.seed, trialPlan), exp);
        tried++;
        // a timing must be better by 0.01 % (ties keep the earlier, simpler one: "ready")
        if (total > bestTotal * 1.0001 || bestTotal === -Infinity) {
          bestTotal = total;
          best = c;
        }
        yield { phase: "plans", done: tried, total: combos.length };
      }
    }
    inp.skills = inp.skills.map((x, i) => ({ ...x, timing: best[i] }));
    skillPlan = { kinds: inp.skills.map((x) => x.kind), timings: best, tried };
  }
  const runProgress = { done: 0, total: s.runs * (inp.loadout ? 2 : 1) };
  // the time of the DPS: the fight, the first magazine (burst), or the time to the kill (an enemy
  // whose kill ends the fight)
  const killEnds = !s.burst && !!inp.enemy?.endOnKill;
  const secondsOf = (o: RunOut) =>
    s.burst
      ? Math.max(1e-6, o.burstSeconds)
      : killEnds && o.enemy?.killAt != null
        ? Math.max(1e-6, o.enemy.killAt)
        : s.duration;
  if (inp.loadout) {
    const ts = typeof performance !== "undefined" ? performance.now() : Date.now();
    const l = inp.loadout;
    let tried = 0;
    if (l.plan.mode === "auto") {
      const r = yield* searchPlanSteps(inp, s);
      plan = r.plan;
      tried = r.tried;
    } else plan = cleanPlan(l.plan.plan);
    const te = typeof performance !== "undefined" ? performance.now() : Date.now();
    const base = yield* runsOf(inp, s, MAIN_ONLY, runProgress);
    planResult = {
      mode: l.plan.mode,
      plan,
      baselineDps: base.reduce((a, o) => a + o.total, 0) / base.reduce((a, o) => a + secondsOf(o), 0),
      tried,
      searchMs: l.plan.mode === "auto" ? te - ts : 0,
    };
  }
  const outs = yield* runsOf(inp, s, plan, runProgress);
  const n = outs.length;
  const mean = (f: (o: RunOut) => number) => outs.reduce((a, o) => a + f(o), 0) / n;
  // the seconds of the fight (shares of time): the kill can end it earlier
  const span = killEnds ? Math.max(...outs.map(secondsOf)) : s.duration;
  const bins = killEnds ? Math.max(1, Math.min(outs[0].timeline.length, Math.ceil(span - 1e-9))) : outs[0].timeline.length;
  const dpsList = outs.map((o) => o.total / secondsOf(o));
  const dps = mean((o) => o.total) / mean(secondsOf);
  const variance = n > 1 ? dpsList.reduce((a, x) => a + (x - dps) ** 2, 0) / (n - 1) : 0;
  const split = emptySplit();
  const timeline = Array.from({ length: bins }, emptySplit);
  for (const o of outs) {
    for (const k of Object.keys(split) as (keyof SourceSplit)[]) {
      split[k] += o.split[k] / n;
      o.timeline.forEach((b, i) => {
        if (i < bins) timeline[i][k] += b[k] / n;
      });
    }
  }
  // the last bin can be shorter than a second
  const lastLen = span - (bins - 1);
  if (lastLen > 0 && lastLen < 1)
    for (const k of Object.keys(split) as (keyof SourceSplit)[]) timeline[bins - 1][k] /= lastLen;
  const missing = new Set<string>();
  for (const o of outs) for (const m of o.missing) missing.add(m);
  const statusShare: Partial<Record<TargetStatus, number>> = {};
  for (const st of TARGET_STATUSES) {
    const tm = outs.reduce((a, o) => a + (o.statusTime[st] ?? 0), 0) / n;
    if (tm > 0) statusShare[st] = Math.min(1, tm / span);
  }
  const effectStats: Record<string, EffectStat> = {};
  for (const w of [...(input.watch ?? []), ...(input.devDebuffs ?? []).map((d) => ({ id: d.key }))]) {
    const active = outs.reduce((a, o) => a + (o.effectTime[w.id]?.active ?? 0), 0) / n;
    const stacks = outs.reduce((a, o) => a + (o.effectTime[w.id]?.stacks ?? 0), 0) / n;
    const value = outs.reduce((a, o) => a + (o.effectTime[w.id]?.value ?? 0), 0) / n;
    const ev = (f: (e: EffectEvents) => number) => outs.reduce((a, o) => a + (o.effectEvents[w.id] ? f(o.effectEvents[w.id]) : 0), 0) / n;
    const starts = ev((e) => e.starts);
    const lastKey: ArmKey = w.id.startsWith("feat:secondary") || w.id.startsWith("mod2:") ? "secondary" : "main";
    const lifetime = starts > 0 ? ev((e) => e.life) / starts : 0;
    const startStacks = starts > 0 ? ev((e) => e.stacks) / starts : 0;
    effectStats[w.id] = {
      active: Math.min(1, active / span),
      stacks: active > 0 ? stacks / active : 0,
      value: value / span,
      activations: starts,
      startStacks,
      startValue: starts > 0 ? ev((e) => e.value) / starts : 0,
      onLastBullet: ev((e) => e.onLast),
      lastBullets: outs.reduce((a, o) => a + o.lastBullets[lastKey], 0) / n,
      consumed: ev((e) => e.consumed),
      lifetime,
      eventBound: isEventBound({
        tagged: "shot" in w && !!w.shot,
        activations: starts,
        lifetime,
        consumedByShot: ev((e) => e.byShot),
        grows: active > 0 && stacks / active > startStacks + 0.1,
      }),
    };
  }
  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const byWeapon: Record<ArmKey, number> = { main: 0, secondary: 0, melee: 0 };
  for (const o of outs) for (const k of Object.keys(byWeapon) as ArmKey[]) byWeapon[k] += o.byWeapon[k] / n;
  return {
    // the fight until the kill: its seconds (the shares of the result are of this time)
    settings: killEnds ? { ...s, duration: span } : s,
    byWeapon,
    preFight: mean((o) => o.preFight),
    swaps: outs[0].swaps,
    segments: outs[0].segments,
    windows: outs[0].windows,
    kills: outs[0].kills,
    killBuffs: [...new Set(outs.flatMap((o) => [...o.killTime.keys()]))].map((id) => ({
      id,
      uptime: Math.min(1, outs.reduce((a, o) => a + (o.killTime.get(id) ?? 0), 0) / n / span),
    })),
    plan: planResult,
    total: mean((o) => o.total),
    dps,
    split,
    timeline,
    stacks: input.track.map((tr, i) => {
      const values = Array.from({ length: bins }, (_, b) => outs.reduce((a, o) => a + o.stacks[i][b], 0) / n);
      return { key: tr.key, id: tr.id, values, max: Math.max(0, ...values) };
    }),
    shots: mean((o) => o.shots),
    hits: mean((o) => o.hits),
    reloads: mean((o) => o.reloads),
    reloadSeconds: mean((o) => (o.reloads ? o.reloadTime / o.reloads : 0)),
    procs: mean((o) => o.procs),
    extraHits: mean((o) => o.extraHits),
    blastHits: mean((o) => o.blastHits),
    blastDamage: mean((o) => o.blastDamage),
    deviationHits: mean((o) => o.deviationHits),
    treeHits: mean((o) => o.treeHits),
    casts: outs[0].casts,
    skillPlan,
    procHits: mergeProcHits(outs.map((o) => o.procHits)),
    runs: n,
    dpsStd: Math.sqrt(variance),
    dpsMin: Math.min(...dpsList),
    dpsMax: Math.max(...dpsList),
    missing: [...missing].sort(),
    statusShare,
    effectStats,
    ...(s.burst ? { burst: { seconds: mean(secondsOf) } } : {}),
    ...(inp.enemy && outs[0].enemy ? { kill: foeOf(inp.enemy, outs, bins) } : {}),
    ms: t1 - t0,
  };
}

/** The enemy's side of the runs (SimResult.kill). */
function foeOf(foe: SimEnemy, outs: RunOut[], bins: number): SimFoe {
  const runs = outs.filter((o) => o.enemy);
  const killed = runs.filter((o) => o.enemy!.killAt !== null);
  const mean = (list: RunOut[], f: (o: RunOut) => number) => (list.length ? list.reduce((a, o) => a + f(o), 0) / list.length : 0);
  const first = runs[0].enemy!;
  // the HP of each second: the last value of the second before carries on (the samples)
  const course: number[] = [];
  let last = 1;
  for (let i = 0; i < bins; i++) {
    const v = first.course[i];
    if (v !== undefined) last = v;
    course.push(Math.round(last * 1e4) / 1e4);
  }
  return {
    hp: foe.hp,
    ends: foe.endOnKill,
    at: killed.length ? mean(killed, (o) => o.enemy!.killAt!) : null,
    killed: killed.length,
    left: mean(runs, (o) => o.enemy!.hp / Math.max(1, foe.hp)),
    lost: mean(runs, (o) => o.enemy!.lost),
    immune: mean(runs, (o) => o.enemy!.immune),
    phases: first.phases,
    course,
  };
}

/** The ProcHits of several runs: the biggest proc, the mean share of boosted procs. */
function mergeProcHits(list: (ProcHits | null)[]): ProcHits | null {
  const runs = list.filter((x): x is ProcHits => !!x);
  if (!runs.length) return null;
  const best = runs.reduce((a, b) => (b.hits > a.hits ? b : a));
  return {
    ...best,
    boosted: runs.reduce((a, r) => a + r.boosted, 0) / runs.length,
    procs: runs.reduce((a, r) => a + r.procs, 0) / runs.length,
  };
}

/** Keyword buff ids of the keywords (the casts that are keyword procs). */
export function keywordBuffMap(list: { buffId: number; id: KeywordId }[]): Map<number, string> {
  return new Map(list.map((k) => [k.buffId, k.id]));
}

/** Buff keys of a list of roots (for tests and the effect list). */
export const rootKeys = (roots: SimRoot[]): string[] => roots.map((r) => buffKey(r.buffId, r.level));

export type { Value };
