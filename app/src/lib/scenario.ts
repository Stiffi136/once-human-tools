/**
 * The combat scenario of a build: one value per quantity that effects of the game depend on and
 * that the simulation cannot know by itself (the player's HP, shield and stamina, time in the air, the
 * height above the target, hits from behind, the distance to the target). The calculator and the build optimizer use the
 * same scenario, so an effect for "HP below 30 %" and one for "HP above 90 %" never count at the
 * same time. See docs/research.md, "Combat scenario".
 *
 * An effect whose conditions the scenario decides completely is "determined by the scenario": it
 * counts on, off or with a share of the time, without an uptime setting of its own. An effect that
 * also has other conditions (a kill, a trigger with a duration) stays an assumption with the user's
 * uptime, multiplied by the share of the scenario (0: it cannot hold, so it is off).
 *
 * No framework code here.
 */
import type { AttrEffect, Condition, EffectSetting } from "./buff-effects";
import { CLASS_PROTOTYPE, type EnemyClass } from "./target";
import type { Falloff } from "./weapons";

/** Default reaction time of animation canceling in s (an assumption; damage.ts CANCEL_DELAY). */
export const DEFAULT_CANCEL_DELAY = 0.1;
/** Highest reaction time that the scenario takes (s). */
export const MAX_CANCEL_DELAY = 1;

/** The scenario as numbers. */
export interface Scenario {
  /** HP of the player in % of the maximum, the same for the whole fight (0..100). */
  playerHp: number;
  /** Share of the fight in the air (0..1). */
  airborne: number;
  /** Height above the target in m (Downstar: more DMG against enemies standing lower). */
  height: number;
  /** Share of the hits from behind the target (0..1). */
  behind: number;
  /** The player's shield in % of the max HP, the same for the whole fight (0: no shield). */
  shield: number;
  /**
   * Distance to the target in m, the same for the whole fight: the falloff of the guns, the
   * distance effects (Wild, Distant Strike), "enemies within n m" (the target is the enemy).
   */
  distance: number;
  /** The player's stamina in % of the maximum, the same for the whole fight (0..100). */
  stamina: number;
  /**
   * Share of the shots that hit (0..1): a miss deals no damage, fires no "on hit" effect and fires
   * the "after a miss" effects (Frugal Style). The weakspot share is a share of the hits.
   */
  hitRate: number;
  /**
   * Animation canceling (a community technique, no official value): after a shot with a bolt pull
   * the player cancels the rest of the fire step (a short move or a roll), the bolt pull starts at
   * once. The reaction time δ in s; null: off. Only weapons with a bolt pull (damage.ts shotCycle).
   */
  cancelDelay?: number | null;
  /**
   * The player's max stamina (points): the absolute stamina checks of the data ("Stamina at least
   * 120") compare stamina / 100 × maxStamina. Automatic: 100 + the build's Max Stamina bonuses.
   */
  maxStamina: number;
  /**
   * The class of the target (unit prototype: 1 normal, 2 elite, 3 boss, 5 leader) from the target
   * section; missing: not set (the training dummy). Checks of a unit's class (unit_prototype_checker)
   * compare it.
   */
  targetClass?: number;
  /**
   * The buffs of the trait of the weapon in hand (passive_skill_data.buff_id; see traitBuffsOf). A
   * check of a weapon trait's buff holds only with that weapon (Glide Pants: the bow traits).
   * Missing: the weapon is not known, such checks stay assumptions.
   */
  traits?: number[];
  /**
   * The game scenario (season_script_data.script_mark, e.g. 1000 Manibus, 1007 Deviation: Survive,
   * Capture, Preserve): it decides how a combat deviation fights (lib/deviations.ts
   * deviationModeOf). Missing: the default (DEFAULT_GAME_SCENARIO, Manibus).
   */
  game?: number;
}

/**
 * The buffs of the trait of a weapon, for Scenario.traits: its trait buff (buff_id) and its
 * keyword buff (keyword_buff_id: 110500000 The Bull's Eye …), which gives the keyword's states.
 */
export function traitBuffsOf(
  w: { trait?: { buffId: number; keywordBuffId?: number } | null } | null | undefined,
): number[] {
  return [w?.trait?.buffId ?? 0, w?.trait?.keywordBuffId ?? 0].filter((x) => x > 0);
}

/**
 * The keyword family of a buff (1101 … 1109: the keyword buffs 110x00000 and their states and
 * sub-buffs, e.g. 110600100 Fortress Warfare, 110900100 Fast Gunner), null for other buffs.
 */
export function keywordFamily(id: number): number | null {
  const f = Math.floor(id / 100000);
  return f >= 1101 && f <= 1109 ? f : null;
}

/**
 * Distance when the build sets none and no gun has falloff data (a melee build): a value inside
 * every full-damage range of the data (the shortest is 7 m, shotguns), so no falloff counts.
 */
export const FALLBACK_DISTANCE = 7;
/** Highest distance that the scenario takes (beyond the minimum-damage range of every gun). */
export const MAX_DISTANCE = 150;

/** Max stamina of a character without bonuses (char_property_data max_sp init_val). */
export const BASE_MAX_STAMINA = 100;
/** Highest max stamina (char_property_data max_sp max_val). */
export const MAX_MAX_STAMINA = 300;

/**
 * The default: what the simulation assumed before the scenario existed (full HP and stamina, on the
 * ground, the same height as the target, hits from the front).
 */
export const DEFAULT_SCENARIO: Scenario = {
  playerHp: 100,
  airborne: 0,
  height: 0,
  behind: 0,
  shield: 0,
  distance: FALLBACK_DISTANCE,
  stamina: 100,
  maxStamina: BASE_MAX_STAMINA,
  hitRate: 1,
  cancelDelay: null,
};

/** The inputs of the scenario (strings as typed, like the other inputs of a build). */
export interface ScenarioState {
  /** Player HP in %. */
  playerHp: string;
  /** Share of the fight in the air in %. */
  airborne: string;
  /** Height above the target in m. */
  height: string;
  /** Share of the hits from behind in %. */
  behind: string;
  /** Shield in % of the max HP. */
  shield: string;
  /** Distance to the target in m; empty: automatic (see autoDistance). */
  distance: string;
  /** Stamina in % of the max stamina. Added later: older builds get the default (full). */
  stamina: string;
  /** Max stamina in points; empty: automatic (100 + the build's bonuses, see buildMaxStamina). */
  maxStamina: string;
  /** Hit rate in % of the shots. Added later: older builds get their simulation's hit rate (sim.hitRate). */
  hitRate: string;
  /** Animation canceling: "1" on, else off. Added later: older builds get off. */
  cancel: string;
  /** Reaction time of animation canceling in s; empty: the default (0.1 s). */
  cancelDelay: string;
  /**
   * The game scenario: its script mark as typed ("1000" Manibus); empty: the default (Manibus). Added
   * later: older builds get the default.
   */
  game: string;
}

export const SCENARIO_FIELDS: (keyof ScenarioState)[] = [
  "playerHp",
  "airborne",
  "height",
  "behind",
  "shield",
  "distance",
  "stamina",
  "maxStamina",
  "hitRate",
  "cancel",
  "cancelDelay",
  "game",
];

export const DEFAULT_SCENARIO_STATE: ScenarioState = {
  playerHp: "100",
  airborne: "0",
  height: "0",
  behind: "0",
  shield: "0",
  distance: "",
  stamina: "100",
  maxStamina: "",
  hitRate: "100",
  cancel: "",
  cancelDelay: String(DEFAULT_CANCEL_DELAY),
  game: "",
};

export const defaultScenarioState = (): ScenarioState => ({ ...DEFAULT_SCENARIO_STATE });

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/**
 * Restore the scenario (missing in builds of older versions: the default). `legacyDistance`: the
 * distance of the falloff that older builds kept among the bonuses (`bonuses.distance`); it is the
 * scenario's distance when the scenario has none.
 */
export function restoreScenarioState(raw: unknown, legacyDistance?: unknown, legacyHitRate?: unknown): ScenarioState {
  const out = defaultScenarioState();
  const old = typeof legacyDistance === "number" && Number.isFinite(legacyDistance) ? String(legacyDistance) : legacyDistance;
  if (typeof old === "string") out.distance = old.trim();
  // the hit rate was a setting of the simulation (sim.hitRate) before it moved into the scenario
  const oldHit = typeof legacyHitRate === "number" && Number.isFinite(legacyHitRate) ? String(legacyHitRate) : legacyHitRate;
  if (typeof oldHit === "string" && oldHit.trim()) out.hitRate = oldHit.trim();
  if (!isObject(raw)) return out;
  for (const k of SCENARIO_FIELDS) {
    const v = raw[k];
    if (typeof v === "string") out[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = String(v);
  }
  return out;
}

/**
 * The automatic distance (the scenario's distance is empty): the farthest distance at which every
 * gun of the build deals full damage (the shortest `fullRange` of their falloff, after the
 * calibration). Older builds without a distance had no falloff: at this distance they keep it, and
 * the distance effects get a distance that fits the weapon (sniper 55 m, rifle 25 m, shotgun 7 m).
 */
export function autoDistance(falloffs: readonly (Falloff | null | undefined)[]): number {
  let d = Infinity;
  for (const f of falloffs) if (f && Number.isFinite(f.fullRange) && f.fullRange > 0) d = Math.min(d, f.fullRange);
  return Number.isFinite(d) ? Math.min(d, MAX_DISTANCE) : FALLBACK_DISTANCE;
}

/** Highest height that counts (char_property_data max_val of max_dam_add_height). */
export const MAX_HEIGHT = 30;
/** Highest shield in % of the max HP that the scenario takes. */
export const MAX_SHIELD = 200;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * The numbers of the inputs (empty or broken fields: the default). `auto`: the distance for an
 * empty distance field (autoDistance of the build's guns; FALLBACK_DISTANCE without them).
 */
export function scenarioOf(
  s: ScenarioState | undefined | null,
  auto: number = FALLBACK_DISTANCE,
  /** The trait buffs of the weapon in hand (traitBuffsOf; missing: not known). */
  traits?: number[],
  /** The max stamina for an empty max stamina field (buildMaxStamina; default: the base, 100). */
  autoMaxStamina: number = BASE_MAX_STAMINA,
  /** The class of the target section ("any" or missing: not set). */
  targetClass?: EnemyClass | null,
): Scenario {
  const autoDist = clamp(Number.isFinite(auto) ? auto : FALLBACK_DISTANCE, 0, MAX_DISTANCE);
  const autoMax = clamp(Number.isFinite(autoMaxStamina) ? autoMaxStamina : BASE_MAX_STAMINA, 1, MAX_MAX_STAMINA);
  const own = {
    ...(traits ? { traits } : {}),
    ...(targetClass && targetClass !== "any" ? { targetClass: CLASS_PROTOTYPE[targetClass] } : {}),
  };
  if (!s) return { ...DEFAULT_SCENARIO, distance: autoDist, maxStamina: autoMax, ...own };
  const n = (x: string | undefined, d: number) => {
    const v = Number.parseFloat(String(x ?? "").replace(",", "."));
    return String(x ?? "").trim() && Number.isFinite(v) ? v : d;
  };
  return {
    playerHp: clamp(n(s.playerHp, DEFAULT_SCENARIO.playerHp), 0, 100),
    airborne: clamp(n(s.airborne, 0) / 100, 0, 1),
    height: clamp(n(s.height, 0), 0, MAX_HEIGHT),
    behind: clamp(n(s.behind, 0) / 100, 0, 1),
    shield: clamp(n(s.shield, 0), 0, MAX_SHIELD),
    distance: clamp(n(s.distance, autoDist), 0, MAX_DISTANCE),
    stamina: clamp(n(s.stamina, DEFAULT_SCENARIO.stamina), 0, 100),
    maxStamina: clamp(n(s.maxStamina, autoMax), 1, MAX_MAX_STAMINA),
    hitRate: clamp(n(s.hitRate, 100) / 100, 0, 1),
    cancelDelay: isCancelOn(s) ? clamp(n(s.cancelDelay, DEFAULT_CANCEL_DELAY), 0, MAX_CANCEL_DELAY) : null,
    ...(gameOf(s) ? { game: gameOf(s)! } : {}),
    ...own,
  };
}

/** The game scenario of the inputs (a positive integer), null: the default. */
export function gameOf(s: ScenarioState | undefined | null): number | null {
  const v = Number.parseInt(String(s?.game ?? "").trim(), 10);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Is animation canceling on? */
export function isCancelOn(s: ScenarioState | undefined | null): boolean {
  return String(s?.cancel ?? "").trim() === "1";
}

/** Is the max stamina automatic (the field is empty or broken)? */
export function isAutoMaxStamina(s: ScenarioState | undefined | null): boolean {
  const x = String(s?.maxStamina ?? "").trim();
  return !x || !Number.isFinite(Number.parseFloat(x.replace(",", ".")));
}

/**
 * Max stamina of a list of effects (the build's hides, food, deviation traits): the base plus every
 * Max Stamina change without a condition. A value below 1 is a share of the base (value_type 2:
 * Stardust Mushroom Soup "+30 %"), a larger one points (hides "+20"). Conditional bonuses (in the
 * Dream Zone, while fishing, HP below 30 %) do not count: an assumption, the field can override it.
 */
export function maxStaminaOf(effects: Iterable<Pick<AttrEffect, "attr" | "value" | "conditions">>): number {
  let flat = 0;
  let pct = 0;
  for (const e of effects) {
    if (e.attr !== "max_sp" || e.conditions.length) continue;
    if (Math.abs(e.value) < 1) pct += e.value;
    else flat += e.value;
  }
  return clamp(BASE_MAX_STAMINA * (1 + pct) + flat, 1, MAX_MAX_STAMINA);
}

/** Is the distance automatic (the field is empty or broken)? */
export function isAutoDistance(s: ScenarioState | undefined | null): boolean {
  const x = String(s?.distance ?? "").trim();
  return !x || !Number.isFinite(Number.parseFloat(x.replace(",", ".")));
}

/**
 * States of the character in the airborne checks of the trees (StateAction of
 * dcs_extend/const/state_const): 2 jump, 29 fly, 40 fall, 83 glide, 95 updraft, 110 and 111.
 */
export const AIR_STATES = new Set([2, 29, 40, 83, 95, 110, 111]);

/** Max HP for absolute HP checks (attr_value_checker on hp): large, as the simulation's full bar. */
export const ABSOLUTE_MAX_HP = 1e9;

/** OpType of the game: GE 0, LE 1, GREATER 2, LESS 3, EQUAL 4, NE 5. */
export function compareOp(op: number, a: number, b: number): boolean {
  switch (op) {
    case 0:
      return a >= b - 1e-9;
    case 1:
      return a <= b + 1e-9;
    case 2:
      return a > b + 1e-9;
    case 3:
      return a < b - 1e-9;
    case 4:
      return Math.abs(a - b) < 1e-9;
    case 5:
      return Math.abs(a - b) >= 1e-9;
    default:
      return false;
  }
}

/**
 * The quantity of the scenario that a condition depends on (null: none). The target's HP is no
 * quantity of the scenario: no effect of the damage model depends on it (Break Bounce, the only mod
 * with "an enemy above 50 % HP", changes a blackboard value of the Bounce tree, which the
 * calculator cannot read); "targetHp" conditions stay assumptions.
 */
export type ScenarioAxis =
  | "playerHp"
  | "airborne"
  | "height"
  | "behind"
  | "shield"
  | "distance"
  | "weapon"
  | "stamina"
  | "target"
  | "status"
  | "keyword"
  | "combat"
  | "hit"
  | "selfStatus";

export function scenarioAxis(c: Condition): ScenarioAxis | null {
  switch (c.id) {
    case "hp":
      return c.op !== undefined && c.value !== undefined ? "playerHp" : null;
    case "hpLow":
      return c.step !== undefined && c.value ? "playerHp" : null;
    case "state":
      return c.value !== undefined && AIR_STATES.has(c.value) ? "airborne" : null;
    case "on_air_dist_trigger":
      // every few metres moved in the air (Gravity Tide Set): only with time in the air
      return "airborne";
    case "combat":
      return c.value === 1 || c.value === 2 ? "combat" : null;
    case "miss":
      return "hit";
    case "height":
      return "height";
    case "behind":
      return "behind";
    case "shield":
      return c.op !== undefined && c.value !== undefined ? "shield" : null;
    case "shieldStacks":
      return c.value ? "shield" : null;
    case "stamina":
      return c.op !== undefined && c.value !== undefined ? "stamina" : null;
    case "staminaLost":
      return c.value ? "stamina" : null;
    case "distance":
      return c.value !== undefined ? "distance" : null;
    case "weaponTrait":
      return c.traits?.length ? "weapon" : null;
    case "enemyClass":
      return c.classes?.length ? "target" : null;
    case "targetStatus":
      return c.status ? "status" : null;
    case "selfStatus":
      return c.traits ? "selfStatus" : null;
    case "buff":
      // a keyword's buff (the target's mark or Burn, the player's Fortress Warfare …)
      return c.buffs?.length && c.buffs.every((b) => keywordFamily(b) !== null) ? "keyword" : null;
    case "nearby":
      // enemy units around the player (camp_type 8): the target is one; other units (sentries,
      // any unit with a filter: Snow Panther, Burning Wrath, Fire Rune Boots) stay assumptions
      return c.value !== undefined && c.value > 0 && c.camp === ENEMY_CAMP ? "distance" : null;
    default:
      return null;
  }
}

/**
 * The value of a distance effect (NodeDistanceDamage) at a distance, as a share of its value at
 * `max_distance` (the effect's value): `base` + `step` per whole `interval` m beyond `from`, up to
 * `value` (max_distance); 0 while the threshold `op` of `from` does not hold (Wild: beyond 5 m
 * −0.8 % per metre, at most at 15 m; Distant Strike: from 20 m +20 % and +1 % per metre up to 40 m).
 * Whole steps: an assumption (the game's rounding is not known).
 */
export function distanceShare(c: Condition, d: number): number {
  const from = c.from ?? 0;
  const to = c.value ?? from;
  const interval = c.interval && c.interval > 0 ? c.interval : 0;
  const base = c.base ?? 0;
  const step = c.step ?? 0;
  const at = (x: number) => {
    if (c.op !== undefined && !compareOp(c.op, x, from)) return 0;
    const steps = interval ? Math.floor((Math.min(x, to) - from) / interval + 1e-9) : 0;
    return base + step * Math.max(0, steps);
  };
  const full = at(Math.max(to, from));
  if (Math.abs(full) < 1e-12) return 0;
  return clamp(at(d) / full, 0, 1);
}

/** Unit prototype of a player (unit_const). */
export const PLAYER_PROTOTYPE = 0;
/** Unit prototypes of the enemy classes (normal, elite, boss, leader). */
export const ENEMY_PROTOTYPES = Object.values(CLASS_PROTOTYPE);

/** camp_type of NodeGetAoiEntity for enemy units. */
export const ENEMY_CAMP = 8;

/** What a check of "enemies within n m" asks: at least one ("any"), none ("none"), or null (a count). */
export function nearbyKind(c: Condition): "any" | "none" | null {
  if (c.op === undefined || c.count === undefined) return null;
  const at = (n: number) => compareOp(c.op!, n, c.count!) !== !!c.negate;
  if (at(1) && !at(0)) return "any";
  if (at(0) && !at(1)) return "none";
  return null;
}

/**
 * "Enemies within n m" (NodeGetAoiEntity) in the scenario: the target is the one enemy of the
 * fight, so the count is 1 when the distance is at most n m, else 0. A check of the count (count op
 * `count`, on the "False" branch negated: Secluded Strike "no enemy within 7 m") is decided by it;
 * a count used as stacks or as a list (Burning Wrath: per enemy with Burn) stays an assumption,
 * but cannot hold beyond n m.
 */
export function nearbyRule(c: Condition, d: number): { share: number; decided: boolean } {
  const n = d <= (c.value ?? 0) + 1e-9 ? 1 : 0;
  if (c.op === undefined || c.count === undefined) return { share: n, decided: false };
  const holds = compareOp(c.op, n, c.count) !== !!c.negate;
  return { share: holds ? 1 : 0, decided: true };
}

/**
 * How a condition holds in the scenario: `share` 0..1 (the share of the fight, or of the value for
 * a condition that scales it), `decided` whether the scenario decides it alone (a jump event or an
 * HP change event is not decided: it stays an assumption, but cannot hold with a share of 0).
 */
export function conditionRule(
  c: Condition,
  sc: Scenario,
  e?: Pick<AttrEffect, "value"> & { maxStacks?: number },
): { share: number; decided: boolean; stacks?: number } | null {
  switch (scenarioAxis(c)) {
    case "shield": {
      // a level per `value` % of max HP as shield (the effect's stacks)
      if (c.id === "shieldStacks") return { share: 1, decided: true, stacks: Math.floor(sc.shield / c.value! + 1e-9) };
      // an absolute value: any shield is far above the small thresholds of the data (0, 1000)
      const x = c.abs ? (sc.shield > 0 ? (sc.shield / 100) * ABSOLUTE_MAX_HP : 0) : sc.shield;
      return { share: compareOp(c.op!, x, c.value!) ? 1 : 0, decided: true };
    }
    case "playerHp":
      if (c.id === "hpLow") {
        // "the lower your HP, the more …": `step` per `value` % of lost HP, up to the effect's value
        const steps = Math.floor((100 - sc.playerHp) / (c.value ?? 10) + 1e-9);
        const max = Math.abs(e?.value ?? 0);
        const got = Math.max(0, steps) * Math.abs(c.step ?? 0);
        return { share: max > 0 ? clamp(got / max, 0, 1) : 0, decided: true };
      }
      return {
        share: compareOp(c.op!, c.abs ? (sc.playerHp / 100) * ABSOLUTE_MAX_HP : sc.playerHp, c.value!) ? 1 : 0,
        decided: true,
      };
    case "airborne":
      // "after a jump" (enter), metres in the air: none without time in the air; else an
      // assumption (the simulation runs the trees of the metres in the air: Gravity Tide Set)
      // metres in the air with their tree's numbers (Gravity Tide Set): the mean stacks of a fight
      if (c.id === "on_air_dist_trigger" && c.value)
        return { share: sc.airborne > 0 ? 1 : 0, decided: false, stacks: airDistStacks(sc.airborne, c.value, c.interval ?? 0, e?.maxStacks ?? 0) };
      if (c.enter || c.id === "on_air_dist_trigger") return { share: sc.airborne > 0 ? 1 : 0, decided: false };
      // stacks that the time in the air builds and the ground takes (cradle Tactical Leap: +3 per
      // second in the air, −1 on the ground): they last (1 + linger) × the time in the air
      if (c.linger) return { share: Math.min(1, sc.airborne * (1 + c.linger)), decided: true };
      return { share: sc.airborne, decided: true };
    case "stamina": {
      // a level per `value` % of lost stamina (Power of Striving: +2 % per 10 %, the effect's stacks)
      if (c.id === "staminaLost")
        return { share: 1, decided: true, stacks: Math.max(0, Math.floor((100 - sc.stamina) / c.value! + 1e-9)) };
      // a threshold in % of the max stamina, or in points ("Stamina at least 120": of the max stamina)
      const x = c.abs ? (sc.stamina / 100) * sc.maxStamina : sc.stamina;
      return { share: compareOp(c.op!, x, c.value!) ? 1 : 0, decided: true };
    }
    case "height": {
      const cap = c.value && c.value > 0 ? c.value : MAX_HEIGHT;
      return { share: clamp(sc.height, 0, cap) / cap, decided: true };
    }
    case "behind":
      return { share: sc.behind, decided: true };
    case "distance":
      if (c.id === "nearby") return nearbyRule(c, sc.distance);
      return { share: distanceShare(c, sc.distance), decided: true };
    case "hit":
      // "after a miss, the next hit …" (Frugal Style): the share of the hits after a miss is the
      // share of the misses (the simulation runs the tree: the next hit, the round back)
      return { share: 1 - sc.hitRate, decided: true };
    case "combat":
      // the fight is one long combat: a hit starts it, 6 s without one end it (the simulation
      // follows it: only the hits before the first one are out of combat); the static values and
      // the average model count "in combat" always and "out of combat" never
      return { share: c.value === 1 ? 1 : 0, decided: true };
    case "keyword": {
      // the keyword of the weapon in hand gives its buffs (the simulation runs them); without it no
      // item of the build gives them (a limit: a calibration style or a mod that casts a keyword
      // buff of another keyword): the check fails. Weapon not known: an assumption as before
      if (!sc.traits) return null;
      const have = new Set(sc.traits.map(keywordFamily).filter((x) => x !== null));
      if (c.buffs!.some((b) => have.has(keywordFamily(b)))) return null;
      return { share: c.negate ? 1 : 0, decided: true };
    }
    case "status":
      // an attribute against a status of the target (debuff_type_*_<status>): its bucket counts
      // only while the target has the status (the simulation at each hit, the average model with
      // the status's share; no source: never), so the effect needs no uptime of its own
      return { share: 1, decided: true };
    case "target": {
      // the class of a unit: the player (0) or the target of the target section; not set (the
      // training dummy): decided only when every enemy class gives the same answer ("not a
      // player"), else an assumption as before
      const ok = (p: number) => c.classes!.includes(p) !== !!c.negate;
      if (c.self) return { share: ok(PLAYER_PROTOTYPE) ? 1 : 0, decided: true };
      if (sc.targetClass !== undefined) return { share: ok(sc.targetClass) ? 1 : 0, decided: true };
      const all = ENEMY_PROTOTYPES.every(ok);
      if (all || !ENEMY_PROTOTYPES.some(ok)) return { share: all ? 1 : 0, decided: true };
      return null;
    }
    case "selfStatus": {
      // a status on the player (Burn: Drifter Gauntlets): only the weapon traits that put it on the
      // player give it (Dual Fury). With such a weapon in hand the simulation runs it (the static
      // values: an assumption); without one nothing in the build gives it: off. Unknown weapon: null
      if (!sc.traits) return null;
      if ((c.traits ?? []).some((b) => sc.traits!.includes(b))) return null;
      return { share: 0, decided: true };
    }
    case "weapon": {
      // the buff of a weapon trait: only the weapon with that trait gives it (unknown weapon: null,
      // the check stays an assumption)
      if (!sc.traits) return null;
      const held = (c.traits ?? []).some((b) => sc.traits!.includes(b));
      return { share: held !== !!c.negate ? 1 : 0, decided: true };
    }
    default:
      return null;
  }
}

/** Conditions that do not make an effect an assumption (the calculator decides them with the weapon). */
const NEUTRAL = new Set(["weaponType"]);

/** Run speed in m/s (char_property_data run_speed, init 3.75): the speed in the air (see simulation.ts). */
const RUN_SPEED = 3.75;
/** Seconds of the fight for the mean stacks of the average model (the default fight). */
const AIR_FIGHT_SECONDS = 60;

/**
 * Mean stacks over a fight of AIR_FIGHT_SECONDS from 0 that the metres in the air build (Gravity
 * Tide Set (3): a stack every `metres` m at the time in the air × the run speed, one lost every
 * `lossEvery` s, at most `cap`), as the simulation runs them: a gain above the loss grows the stacks
 * in a line up to the cap; a gain below it keeps a stack for a share of the time.
 */
export function airDistStacks(airborne: number, metres: number, lossEvery: number, cap: number): number {
  if (!(airborne > 0) || !(metres > 0)) return 0;
  const gain = (airborne * RUN_SPEED) / metres;
  const loss = lossEvery > 0 ? 1 / lossEvery : 0;
  const net = gain - loss;
  const max = cap > 0 ? cap : Infinity;
  const T = AIR_FIGHT_SECONDS;
  if (net <= 0) return Math.min(max, 1, gain * (lossEvery || T));
  const full = max / net;
  if (full >= T) return (net * T) / 2;
  return (max * full) / 2 / T + (max * (T - full)) / T;
}

/**
 * The rule of the scenario for an effect, null if it has no condition of the scenario. `share`:
 * the product of the shares (the airborne states of one check count once); `decided`: every other
 * condition is neutral (weapon type), so the scenario alone decides the effect.
 */
export function scenarioRule(
  e: Pick<AttrEffect, "conditions" | "value"> & { maxStacks?: number },
  sc: Scenario,
): { share: number; decided: boolean; stacks?: number } | null {
  let share = 1;
  let decided = true;
  let any = false;
  let air = false;
  let stacks: number | undefined;
  for (const c of e.conditions) {
    const r = conditionRule(c, sc, e);
    if (!r) {
      if (!NEUTRAL.has(c.id)) decided = false;
      continue;
    }
    any = true;
    if (!r.decided) decided = false;
    if (r.stacks !== undefined) stacks = Math.min(stacks ?? Infinity, r.stacks);
    if (scenarioAxis(c) === "airborne" && !c.enter) {
      if (air) continue;
      air = true;
    }
    share *= r.share;
  }
  if (!any) return null;
  return stacks === undefined ? { share, decided } : { share, decided, stacks };
}

/**
 * The setting of an effect in the scenario: an effect that the scenario decides gets its share as
 * the uptime (the user's uptime does not count); an assumption with a condition of the scenario
 * gets the user's uptime times the share. Others keep the setting.
 */
export function scenarioSetting(e: Pick<AttrEffect, "conditions" | "value">, s: EffectSetting, sc: Scenario | null | undefined): EffectSetting {
  if (!sc) return s;
  const r = scenarioRule(e, sc);
  if (!r) return s;
  return {
    ...s,
    uptime: r.decided ? r.share : Math.max(0, Math.min(1, s.uptime)) * r.share,
    // stacks that the scenario decides (Crescent: a level per 4 % shield); effectValue caps them
    ...(r.stacks !== undefined ? { stacks: r.stacks } : {}),
  };
}

/**
 * Is the effect determined by the scenario (no uptime of its own)? Also when the share is 0: an
 * effect that cannot hold in the scenario is off, whatever its uptime.
 */
export function scenarioDecides(e: Pick<AttrEffect, "conditions" | "value">, sc: Scenario): boolean {
  const r = scenarioRule(e, sc);
  return !!r && (r.decided || r.share === 0);
}
