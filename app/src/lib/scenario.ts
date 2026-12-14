/**
 * The combat scenario of a build: one value per quantity that effects of the game depend on and
 * that the simulation cannot know by itself (the player's HP and shield, time in the air, the height
 * above the target, hits from behind). The calculator and the build optimizer use the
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
}

/**
 * The default: what the simulation assumed before the scenario existed (full HP, on the ground, the
 * same height as the target, hits from the front).
 */
export const DEFAULT_SCENARIO: Scenario = {
  playerHp: 100,
  airborne: 0,
  height: 0,
  behind: 0,
  shield: 0,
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
}

export const SCENARIO_FIELDS: (keyof ScenarioState)[] = ["playerHp", "airborne", "height", "behind", "shield"];

export const DEFAULT_SCENARIO_STATE: ScenarioState = {
  playerHp: "100",
  airborne: "0",
  height: "0",
  behind: "0",
  shield: "0",
};

export const defaultScenarioState = (): ScenarioState => ({ ...DEFAULT_SCENARIO_STATE });

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** Restore the scenario (missing in builds of older versions: the default). */
export function restoreScenarioState(raw: unknown): ScenarioState {
  const out = defaultScenarioState();
  if (!isObject(raw)) return out;
  for (const k of SCENARIO_FIELDS) {
    const v = raw[k];
    if (typeof v === "string") out[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = String(v);
  }
  return out;
}

/** Highest height that counts (char_property_data max_val of max_dam_add_height). */
export const MAX_HEIGHT = 30;
/** Highest shield in % of the max HP that the scenario takes. */
export const MAX_SHIELD = 200;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The numbers of the inputs (empty or broken fields: the default). */
export function scenarioOf(s: ScenarioState | undefined | null): Scenario {
  if (!s) return { ...DEFAULT_SCENARIO };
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
  };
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
export type ScenarioAxis = "playerHp" | "airborne" | "height" | "behind" | "shield";

export function scenarioAxis(c: Condition): ScenarioAxis | null {
  switch (c.id) {
    case "hp":
      return c.op !== undefined && c.value !== undefined ? "playerHp" : null;
    case "hpLow":
      return c.step !== undefined && c.value ? "playerHp" : null;
    case "state":
      return c.value !== undefined && AIR_STATES.has(c.value) ? "airborne" : null;
    case "height":
      return "height";
    case "behind":
      return "behind";
    case "shield":
      return c.op !== undefined && c.value !== undefined ? "shield" : null;
    case "shieldStacks":
      return c.value ? "shield" : null;
    default:
      return null;
  }
}

/**
 * How a condition holds in the scenario: `share` 0..1 (the share of the fight, or of the value for
 * a condition that scales it), `decided` whether the scenario decides it alone (a jump event or an
 * HP change event is not decided: it stays an assumption, but cannot hold with a share of 0).
 */
export function conditionRule(
  c: Condition,
  sc: Scenario,
  e?: Pick<AttrEffect, "value">,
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
      // "after a jump" (enter): no jump without time in the air; else an assumption
      if (c.enter) return { share: sc.airborne > 0 ? 1 : 0, decided: false };
      return { share: sc.airborne, decided: true };
    case "height": {
      const cap = c.value && c.value > 0 ? c.value : MAX_HEIGHT;
      return { share: clamp(sc.height, 0, cap) / cap, decided: true };
    }
    case "behind":
      return { share: sc.behind, decided: true };
    default:
      return null;
  }
}

/** Conditions that do not make an effect an assumption (the calculator decides them with the weapon). */
const NEUTRAL = new Set(["weaponType"]);

/**
 * The rule of the scenario for an effect, null if it has no condition of the scenario. `share`:
 * the product of the shares (the airborne states of one check count once); `decided`: every other
 * condition is neutral (weapon type), so the scenario alone decides the effect.
 */
export function scenarioRule(
  e: Pick<AttrEffect, "conditions" | "value">,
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
