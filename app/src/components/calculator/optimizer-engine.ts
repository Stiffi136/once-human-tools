/**
 * The build optimizer with the game data (see lib/optimizer.ts for the search and
 * docs/research.md, "Build optimizer"): the options of the 13 slots (mods and armor parts, from the
 * inventory or the best version of every item) and of the phase 2 axes (hides, cradle overrides,
 * calibrations, food, the secondary weapon's mod), the prefilter, a build from a genome, its rating
 * at each level, and the details of a result. It runs in the optimizer workers (opt.worker.ts); the
 * tests run it in Node. No Qwik code here.
 */
import {
  defaultSetting,
  targetHpShare,
  weaponTypeOk,
  type AttrEffect,
  type EffectSetting,
} from "../../lib/buff-effects";
import {
  cloneBuild,
  MAX_MOD_LEVEL,
  type ArmorSlotState,
  type BuildData,
  type InventoryItem,
  type ModSlotState,
  type SwapPlanState,
} from "../../lib/builds";
import { activeFormula } from "../../lib/formula";
import {
  calibKey,
  calibratedWeapon,
  calibResult,
  printsFor,
  type CalibState,
} from "../../lib/calibration";
import { cradleBonuses } from "../../lib/cradle";
import { withAmmo } from "../../lib/ammo";
import { foodBonuses, foodLimit, type FoodKind } from "../../lib/food";
import { foodPlaces, stripWildcards } from "./optimizer-axes";
import { modDetails, MOD_SLOTS, type ModSlot } from "../../lib/mods";
import { ARMOR_SLOTS, type ArmorSlot } from "../../lib/armor";
import { calibFromInventory, type OptCategory } from "../../lib/optimizer";
import type {
  OptGene,
  OptLevel,
  OptScorer,
  OptSettings,
  OptSpace,
  Genome,
} from "../../lib/optimizer";
import { isAutoDistance } from "../../lib/scenario";
import {
  type SimSettings,
  type SourceSplit,
  type SwapPlan,
} from "../../lib/simulation";
import type { Weapon } from "../../lib/weapons";
import { computeArmor } from "./armor-view";
import {
  computeBuild,
  buildAutoDistance,
  buildMaxStamina,
  resolveScenario,
  traitViewOf,
  type EffectiveValues,
  type GameContext,
  type TraitView,
} from "./build-calc";
import { computeCradle, cradleListOf } from "./cradle-view";
import { allEffects, computeDeviation } from "./deviation-view";
import { computeFood } from "./food-view";
import {
  isModelEffect,
  slotBonuses,
  slotCaps,
  slotView,
  type SlotView,
} from "./mod-view";
import {
  isAutoMaxStamina,
  scenarioOf,
  traitBuffsOf,
  type ScenarioState,
} from "../../lib/scenario";
import {
  loadoutPlan,
  runPlan,
  sharedPrograms,
  simSettingsOf,
  type LoadoutContext,
  type ProgramSource,
  type SimContext,
  type SimView,
} from "./sim-calc";

/** A mod option: the mod at a level (null code: an empty slot); also the secondary weapon's mod. */
export interface OptModOption {
  kind: "mod";
  code: string | null;
  level: number;
  shiny: boolean;
  /** Inventory item id (source "inventory"). */
  item?: string;
}

/** An armor option: the part with tier, star and hide (null id: an empty slot). */
export interface OptArmorOption {
  kind: "armor";
  id: string | null;
  tier: number;
  star: number;
  hide: string | null;
  /** Set (suit id), 0 = none. */
  set: number;
  item?: string;
}

/** A hide of an armor part (best items: the part is crafted with it). */
export interface OptHideOption {
  kind: "hide";
  hide: string | null;
}

/** A cradle override (null: an empty slot). */
export interface OptCradleOption {
  kind: "cradle";
  id: string | null;
}

/** A calibration of a gun (inventory: the gun of the inventory with its tier and stars). */
export interface OptCalibOption {
  kind: "calib";
  calib: Omit<CalibState, "effects">;
  /** Inventory: the gun's tier and stars (best: those of the build). */
  tier?: number;
  star?: number;
  item?: string;
}

/** A dish or a drink (null: none in this place). */
export interface OptFoodOption {
  kind: "food";
  id: string | null;
}

export type OptOption =
  | OptModOption
  | OptArmorOption
  | OptHideOption
  | OptCradleOption
  | OptCalibOption
  | OptFoodOption;

/** The space of a search with the options of every gene (plain data, for the page). */
export interface OptSpaceInfo extends OptSpace {
  /** The options of every gene (in the order of the genes). */
  options: OptOption[][];
  /** Options before the prefilter, per gene. */
  before: number[];
}

/** Effects of the damage model (a bucket, on the player). */
const inModel = (e: AttrEffect): boolean =>
  e.bucket !== "other" && e.target === "self";

/**
 * The effects of an item for the prefilter: the conditional ones with their numbers in the key (they
 * belong to their buff), the static ones as values by attribute.
 */
function signature(effects: AttrEffect[]): {
  key: string;
  attrs: Map<string, number>;
} {
  const attrs = new Map<string, number>();
  const keys: string[] = [];
  for (const x of effects) {
    const k = `${x.attr}|${x.target}`;
    if (!conditional(x)) attrs.set(k, (attrs.get(k) ?? 0) + x.value);
    else
      keys.push(
        `c:${x.attr}:${x.bucket}:${x.value}:${x.perStack}:${x.maxStacks}:${x.duration}:${x.conditions.map((c) => `${c.id}=${c.value ?? ""}`).join("+")}`,
      );
  }
  return { key: keys.sort().join("|"), attrs };
}

/**
 * Dominance: of two rows with the same key, one whose every value is at most the other's leaves
 * (more of an attribute never lowers the damage: an assumption, see docs/research.md); of equal
 * ones the first stays.
 */
function dominanceFilter<T extends { key: string; attrs: Map<string, number> }>(
  rows: T[],
): T[] {
  const dominated = (a: T, b: T) => {
    if (a.key !== b.key) return false;
    for (const [k, v] of a.attrs)
      if ((b.attrs.get(k) ?? 0) < v - 1e-12) return false;
    return true;
  };
  return rows.filter(
    (a, i) =>
      !rows.some(
        (b, j) => j !== i && dominated(a, b) && (!dominated(b, a) || j < i),
      ),
  );
}

/**
 * A conditional effect: a condition, a duration, stacks or a course (an uptime control in the
 * calculator). A condition on the weapon type is no assumption: the calculator decides it with the
 * weapon (the cradle's "for shotguns"; an effect for another weapon counts 0 there).
 */
const conditional = (e: AttrEffect): boolean =>
  e.conditions.some((c) => c.id !== "weaponType") ||
  e.duration > 0 ||
  e.perStack !== 0 ||
  !!e.course?.length;

/** The setting of a conditional effect under the rules of the optimizer (see OptSettings.assumptions). */
function assumedSetting(
  e: AttrEffect,
  set: EffectSetting | undefined,
  s: OptSettings,
): EffectSetting {
  const d = set ?? defaultSetting(e);
  // off: only what the simulation decides counts (an assumption gets 0; a simulated effect ignores the uptime)
  if (!s.assumptions) return { ...d, uptime: 0 };
  // on: the user's uptime; without an own setting the optimizer's (never a silent 100 %), or the
  // share of the target's HP for a threshold of it (targetHpShare: "below 30 %" 30 %)
  return set
    ? { ...set }
    : { ...d, uptime: targetHpShare(e) ?? s.assumedUptime };
}

/** Apply the rules to the settings of a list of effects (in place). */
function applyAssumptions(
  effects: { key: string; effect: AttrEffect }[],
  settings: Record<string, EffectSetting>,
  s: OptSettings,
) {
  for (const x of effects)
    if (conditional(x.effect))
      settings[x.key] = assumedSetting(x.effect, settings[x.key], s);
}

const toPlanState = (p: SwapPlan): SwapPlanState => ({
  mode: "manual",
  meleeHeavies: String(p.meleeHeavies),
  openShots: String(p.openShots),
  untilStatus: p.untilStatus,
  refreshBelow: p.refreshBelow === null ? "" : String(p.refreshBelow),
  refreshShots: String(p.refreshShots),
  onEmpty: p.onEmpty,
  preKills: String(p.preKills),
  killHeavy: p.killHeavy,
  killCycle: p.killCycle,
  killEvery: String(p.killEvery),
});

/** Seconds of the short simulation (a third of the fight, at least 10 s). */
export const shortDuration = (duration: number): number =>
  Math.min(duration, Math.max(10, Math.round(duration / 3)));

/** What a rating of a build gives (the details of a result). */
export interface OptDetail {
  /** The build to take over: the current build with the mods and armor parts of the result. */
  build: BuildData;
  /** Score at the final level: burst damage or DPS. */
  score: number;
  dps: number;
  total: number;
  /** Seconds of the burst (first magazine, with the damage over time after it), to the kill, or of the fight. */
  seconds: number;
  /** Rating "kill": the second of the kill (null: not killed within the limit). */
  killAt?: number | null;
  /** Burst: the damage over time after the last shot that counts (null: not counted). */
  tail: number | null;
  split: SourceSplit;
  /** Values of the damage model (static effects; the rules of the assumptions applied). */
  eff: EffectiveValues;
  /** Assumptions that count with an uptime above 0. */
  assumed: number;
  /** Score at the final level without the assumptions (only when they count). */
  scoreNoAssumptions: number | null;
}

/** Statistics of the prefilter per gene. */
export interface PrefilterInfo {
  before: number;
  after: number;
}

/**
 * The optimizer of one build with one set of settings: options, ratings and details.
 * Create it with OptEngine.create (it rates the current build once for the plan of the switches).
 */
export class OptEngine implements OptScorer {
  space!: OptSpaceInfo;
  /** The main weapon without and with the build's calibration. */
  private w0!: Weapon;
  private w!: Weapon;
  /** Calibrated guns by calibration (a calibration gene changes them). */
  private calibrated = new Map<string, Weapon>();
  private loadouts = new Map<string, LoadoutContext>();
  /** Views of the secondary weapon's mod options (the rules on their settings in buildOf). */
  private secViews = new Map<string, SlotView | null>();
  private tv: TraitView | null = null;
  private views = new Map<string, Promise<SlotView | null>>();
  private program: ProgramSource;
  private sim!: SimContext;
  private lc!: LoadoutContext;
  /** The current build with the rules (cradle, assumptions of cradle, food, deviation) and the fixed plan. */
  private fixed!: BuildData;
  /** The same with the user's plan (the final level). */
  private free!: BuildData;
  private base: BuildData;
  private inventory: InventoryItem[] = [];
  /** The same optimizer without the assumptions (details: does a lead depend on them?). */
  private off: Promise<OptEngine> | null = null;
  /** The scenario of the build as given (results keep it; the ratings use the resolved distance). */
  private scenarioState: ScenarioState | null = null;
  /** The enemy of the build as the user set it (the rating "kill" ends each fight at the kill). */
  private enemyState: BuildData["target"]["enemy"] = null;
  /**
   * The max stamina of the scenario is automatic: each genome gets its own (the hides follow the
   * parts in the inventory mode), see buildMaxStamina.
   */
  private autoMaxStamina = false;
  /** The distance of the scenario is automatic: a calibration (range) changes it per genome. */
  private autoDistance = false;
  readonly settings: OptSettings;

  private constructor(
    private readonly g: GameContext,
    base: BuildData,
    settings: OptSettings,
  ) {
    this.base = cloneBuild(base);
    this.settings = settings;
    this.program = sharedPrograms(g.keywords!.ev, g.getTable!);
  }

  static async create(
    g: GameContext,
    base: BuildData,
    settings: OptSettings,
    inventory: InventoryItem[] = [],
  ): Promise<OptEngine> {
    if (!g.keywords || !g.mods || !g.armor)
      throw new Error("the game data has no keywords, mods or armor");
    // a place marked "any" (a wildcard of an earlier search) counts as empty and free
    base = stripWildcards(base, g.food?.data);
    // the scenario's distance for every rating (an empty one: the automatic distance of the guns)
    // and its max stamina (an empty one: the build's, again for each genome in buildOf)
    // the rating "kill": every fight ends with the kill of the build's enemy
    const b0 =
      settings.mode === "kill" && base.target.enemy
        ? {
            ...base,
            target: {
              ...base.target,
              enemy: { ...base.target.enemy, untilKill: true },
            },
          }
        : base;
    // the build's ammunition is fixed: its guns carry it (lib/ammo.ts)
    const ga = withAmmo(g, b0);
    const e = new OptEngine(ga, resolveScenario(ga, b0), settings);
    e.scenarioState = { ...base.scenario };
    e.enemyState = base.target.enemy ? { ...base.target.enemy } : null;
    e.autoMaxStamina = isAutoMaxStamina(base.scenario);
    e.autoDistance = isAutoDistance(base.scenario);
    e.inventory = inventory;
    await e.setup(inventory);
    return e;
  }

  // ---------------------------------------------------------------- setup

  private async setup(inventory: InventoryItem[]) {
    const g = this.g;
    const b = this.base;
    const w0 = b.weaponId ? g.weapons.get(b.weaponId) : undefined;
    if (!w0) throw new Error("no-weapon");
    const calib = g.calibration?.data;
    this.w0 = w0;
    // the scenario of the search is fixed: its hit rate decides "after a miss" (Frugal Style)
    this.w = calibratedWeapon(w0, calib, b.calib, scenarioOf(b.scenario));
    const getTable = g.getTable!;
    this.tv = await traitViewOf(
      this.w,
      g.keywords!,
      g.traitNames.get(this.w.id) ?? "",
      getTable,
    );
    const devCtx = g.deviation;
    this.sim = {
      keywords: g.keywords!,
      mods: g.mods,
      getTable,
      deviationTraitBuff: devCtx
        ? (id) => devCtx.data.traitById.get(id)?.buffId ?? 0
        : undefined,
      program: this.program,
      lean: true,
      enemies: g.enemies ?? null,
    };
    const secId = b.loadout?.secondary.weaponId;
    const sec0 = secId ? g.weapons.get(secId) : undefined;
    this.lc = {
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
      names: new Map([...g.weaponNames, ...(g.meleeNames ?? new Map())]),
      traitNames: g.traitNames,
    };
    // the rules on the parts of the build (cradle, food, deviation, calibrations)
    const s = this.settings;
    const fixed = cloneBuild(b);
    const sc = this.scenarioOf(b);
    fixed.cradle.on = fixed.cradle.on && s.cradle;
    this.rulesOf(fixed, { cradle: true, food: true, calib: true });
    if (devCtx)
      applyAssumptions(
        allEffects(computeDeviation(devCtx, fixed.deviation, sc).view),
        fixed.deviation.effects,
        s,
      );
    this.free = fixed;
    this.fixed = fixed;
    this.space = await this.buildSpace(inventory);
    // the secondary weapon's mod: the rules on its settings (as modsOf for the build's mods)
    const sm = fixed.loadout.secondary.mods[0];
    if (sm?.code) this.secModRules(sm, await this.viewOf(sm));
    // the plan of the switches and the timings of the deviation skills of the current build: fixed
    // for the levels below "final" (each rating would search them again)
    const r = await this.simulateBuild(
      this.buildOf(this.currentGenome(), "final"),
      "final",
    );
    const f = cloneBuild(fixed);
    if (r.plan && f.loadout.plan.mode === "auto")
      f.loadout.plan = toPlanState(r.plan.plan);
    if (r.skillPlan)
      r.skillPlan.kinds.forEach((k, i) => {
        if (f.deviation.skills[k].timing === "auto")
          f.deviation.skills[k].timing = r.skillPlan!.timings[i];
      });
    this.fixed = f;
  }

  /** The genome of the current build (every gene: its item). */
  currentGenome(): Genome {
    return this.space.genes.map(() => -1);
  }

  /** The weapon types of the guns of a build (the cradle and the calibrations are checked with each). */
  private gunTypes(b: BuildData): number[] {
    const sec = b.loadout?.secondary;
    const s0 = sec?.weaponId ? this.g.weapons.get(sec.weaponId) : undefined;
    return [
      ...new Set([this.w0.weaponType, s0?.weaponType ?? this.w0.weaponType]),
    ];
  }

  /**
   * The rules of the assumptions (OptSettings.assumptions) on the settings of the cradle, the food
   * and the calibrations of a build (in place; their effect objects must be the build's own).
   */
  private rulesOf(
    b: BuildData,
    parts: { cradle?: boolean; food?: boolean; calib?: boolean },
  ) {
    const g = this.g;
    const s = this.settings;
    const sc = this.scenarioOf(b);
    if (parts.cradle && g.cradle && b.cradle.on !== false)
      for (const wt of this.gunTypes(b))
        applyAssumptions(
          cradleBonuses(b.cradle.slots, g.cradle.data, b.cradle.effects, wt, sc)
            .effects,
          b.cradle.effects,
          s,
        );
    if (parts.food && g.food)
      applyAssumptions(
        foodBonuses(b.food, g.food.data, sc).effects,
        b.food.effects,
        s,
      );
    const calib = g.calibration?.data;
    if (parts.calib && calib) {
      applyAssumptions(
        calibResult(calib, b.calib, this.w0.weaponType).effects,
        b.calib.effects,
        s,
      );
      const sec = b.loadout?.secondary;
      const s0 = sec?.weaponId ? g.weapons.get(sec.weaponId) : undefined;
      if (sec && s0)
        applyAssumptions(
          calibResult(calib, sec.calib, s0.weaponType).effects,
          sec.calib.effects,
          s,
        );
    }
  }

  /** The rules of the assumptions on the settings of the secondary weapon's mod (in place). */
  private secModRules(m: ModSlotState, v: SlotView | null) {
    if (v)
      applyAssumptions(
        v.entries.flatMap((e) =>
          e.effects
            .filter(isModelEffect)
            .map((x) => ({ key: x.key, effect: x })),
        ),
        m.effects,
        this.settings,
      );
  }

  /** The main weapon with the calibration of a build. */
  private weaponOf(b: BuildData): Weapon {
    const k = JSON.stringify(b.calib);
    let w = this.calibrated.get(k);
    if (!w) {
      w = calibratedWeapon(
        this.w0,
        this.g.calibration?.data,
        b.calib,
        scenarioOf(b.scenario),
      );
      this.calibrated.set(k, w);
    }
    return w;
  }

  /** The guns of the loadout with the secondary weapon's calibration of a build. */
  private loadoutOf(b: BuildData): LoadoutContext {
    const sec = b.loadout.secondary;
    const s0 = sec.weaponId ? this.g.weapons.get(sec.weaponId) : undefined;
    const calib = this.g.calibration?.data;
    if (!s0 || !calib || !sec.calib?.print)
      return { ...this.lc, weapons: this.g.weapons };
    const k = `${s0.id}|${JSON.stringify(sec.calib)}`;
    let lc = this.loadouts.get(k);
    if (!lc) {
      lc = {
        ...this.lc,
        weapons: new Map(this.g.weapons).set(
          s0.id,
          calibratedWeapon(s0, calib, sec.calib, scenarioOf(b.scenario)),
        ),
      };
      this.loadouts.set(k, lc);
    }
    return lc;
  }

  private viewOf(
    s: Pick<ModSlotState, "slot" | "code" | "level" | "shiny">,
  ): Promise<SlotView | null> {
    const k = `${s.slot}|${s.code}|${s.level}|${s.shiny}`;
    let v = this.views.get(k);
    if (!v) {
      v = slotView(this.g.mods!, { ...s, effects: {}, custom: [] });
      this.views.set(k, v);
    }
    return v;
  }

  /** Options per gene: the inventory or the best items, pins, the prefilter. */
  private async buildSpace(inventory: InventoryItem[]): Promise<OptSpaceInfo> {
    const g = this.g;
    const s = this.settings;
    const b = this.base;
    const mods = g.mods!;
    const armor = g.armor!.data;
    const genes: OptGene[] = [];
    const options: OptOption[][] = [];
    const start: number[] = [];
    const before: number[] = [];
    // the source of every category on its own (the deviation will be one more, see OptCategory)
    const invOf = (c: OptCategory) => s.itemSource[c] === "inventory";
    const invMods = invOf("mods");
    const invArmor = invOf("armor");
    // the calibrations: the copies of the gun only in the mode "inventory only" (every category)
    const invCalib = calibFromInventory(s.itemSource);
    const add = (gene: OptGene, list: OptOption[], st: number, n: number) => {
      genes.push(gene);
      options.push(list);
      start.push(st);
      before.push(n);
    };
    const modOptions = async (
      slot: ModSlot,
      pinned: boolean,
      cur: ModSlotState,
    ): Promise<{ list: OptModOption[]; n: number }> => {
      let list: OptModOption[];
      if (pinned)
        list = [
          { kind: "mod", code: cur.code, level: cur.level, shiny: cur.shiny },
        ];
      else if (invMods) {
        list = inventory
          .filter(
            (x): x is Extract<InventoryItem, { kind: "mod" }> =>
              x.kind === "mod",
          )
          .filter((x) => mods.byCode.get(x.code)?.slot === slot)
          .map((x) => ({
            kind: "mod" as const,
            code: x.code,
            level: x.level,
            shiny: x.shiny,
            item: x.id,
          }))
          .sort(
            (p, q) =>
              q.level - p.level ||
              Number(q.shiny) - Number(p.shiny) ||
              Number(p.code) - Number(q.code),
          );
      } else {
        const level = Math.min(s.caps.modLevel, MAX_MOD_LEVEL);
        list = mods.data.mods
          .filter((m) => m.slot === slot)
          .map((m) => ({
            kind: "mod" as const,
            code: m.code,
            level,
            shiny: s.caps.shiny && !!m.shinyCode,
          }));
      }
      const n = list.length;
      if (!pinned) list = await this.prefilterMods(slot, list);
      if (!list.length)
        list = [
          { kind: "mod", code: null, level: MAX_MOD_LEVEL, shiny: false },
        ];
      return { list, n };
    };
    for (const slot of MOD_SLOTS) {
      const cur = b.mods.find((m) => m.slot === slot)!;
      const pinned = s.pins.mods.includes(slot);
      const { list, n } = await modOptions(slot, pinned, cur);
      // the current item stays a start unless only inventory items may be used
      add(
        {
          key: `mod:${slot}`,
          kind: "mod",
          slot,
          size: list.length,
          ...(pinned ? { pinned } : {}),
        },
        list,
        pinned ? 0 : invMods ? this.indexOfMod(list, cur) : -1,
        n,
      );
    }
    for (const slot of ARMOR_SLOTS) {
      const cur = b.armor.slots.find((x) => x.slot === slot)!;
      let list: OptArmorOption[];
      const setOf = (id: string | null) =>
        id ? (armor.partById.get(id)?.suit ?? 0) : 0;
      const pinned = s.pins.armor.includes(slot);
      if (pinned)
        list = [
          {
            kind: "armor",
            id: cur.id,
            tier: cur.tier,
            star: cur.star,
            hide: cur.hide,
            set: setOf(cur.id),
          },
        ];
      else if (invArmor) {
        list = inventory
          .filter(
            (x): x is Extract<InventoryItem, { kind: "armor" }> =>
              x.kind === "armor",
          )
          .filter((x) => armor.partById.get(x.partId)?.slot === slot)
          .map((x) => ({
            kind: "armor" as const,
            id: x.partId,
            tier: x.tier,
            star: x.star,
            hide: x.hide ?? null,
            set: setOf(x.partId),
            item: x.id,
          }))
          .sort(
            (p, q) =>
              q.tier - p.tier || q.star - p.star || Number(p.id) - Number(q.id),
          );
      } else {
        list = armor.parts
          .filter((p) => p.slot === slot)
          .map((p) => {
            const tiers = p.tiers
              .map((t) => t.tier)
              .filter((t) => t <= s.caps.armorTier);
            const stars = p.stars
              .map((t) => t.star)
              .filter((t) => t <= s.caps.armorStar);
            return {
              kind: "armor" as const,
              id: p.id,
              tier: tiers.length ? Math.max(...tiers) : p.tiers[0].tier,
              star: stars.length ? Math.max(...stars) : p.stars[0].star,
              // the hide of the slot stays (it is crafted into the part); the hide genes change it
              hide: cur.hide,
              set: p.suit,
            };
          });
      }
      const n = list.length;
      if (!pinned) list = this.prefilterArmor(list);
      const keyOf = (id: string | null) =>
        !!id && !!armor.partById.get(id)?.key;
      // only Key Gear for this slot (a small inventory): an empty slot, so that one piece can stay
      if (!list.length || (!pinned && list.every((x) => keyOf(x.id))))
        list = [
          ...list,
          { kind: "armor", id: null, tier: 5, star: 1, hide: null, set: 0 },
        ];
      add(
        {
          key: `armor:${slot}`,
          kind: "armor",
          slot,
          size: list.length,
          sets: list.map((x) => x.set),
          currentSet: setOf(cur.id),
          // Key Gear: one piece at a time (a hard rule, see lib/optimizer.ts meetsSetRule)
          keys: list.map((x) => keyOf(x.id)),
          currentKey: keyOf(cur.id),
          ...(pinned ? { pinned } : {}),
          // the option that is the build's part itself (the wildcard check: no other choice)
          ...(() => {
            const at = list.findIndex(
              (x) =>
                !!cur.id &&
                x.id === cur.id &&
                x.tier === cur.tier &&
                x.star === cur.star &&
                x.hide === cur.hide,
            );
            return at >= 0 ? { currentOption: at } : {};
          })(),
        },
        list,
        pinned
          ? 0
          : invArmor
            ? Math.max(
                0,
                list.findIndex(
                  (x) =>
                    x.id === cur.id &&
                    x.tier === cur.tier &&
                    x.star === cur.star &&
                    x.hide === cur.hide,
                ),
              )
            : -1,
        n,
      );
    }

    // ---- phase 2: hides (armor "best" only: in the inventory a hide belongs to its part)
    const hides = armor.hides;
    if (s.axes.hides && !invArmor && hides?.hides.length) {
      const useful = new Map(
        (hides.sets ?? [])
          .filter((x) => x.effect.effects.some(inModel))
          .map((x) => [x.tag, x.need]),
      );
      for (const slot of ARMOR_SLOTS) {
        if (s.pins.armor.includes(slot)) continue;
        const cur = b.armor.slots.find((x) => x.slot === slot)!;
        const all = hides.hides
          .filter((h) => h.effects[slot])
          .sort((p, q) => q.quality - p.quality || Number(p.id) - Number(q.id));
        const familyOf = (id: string | null) => {
          const tag = id ? (hides.byId.get(id)?.effects[slot]?.tag ?? 0) : 0;
          return useful.has(tag) ? tag : 0;
        };
        const rows = all.map((h) => {
          const fx = h.effects[slot]!.effect.effects.filter(inModel);
          const sig = signature(fx);
          // the part's HP and Psi Intensity grow with the hide (Psi Intensity: status damage)
          sig.attrs.set("hide:stat", h.statBonus);
          return {
            o: { kind: "hide" as const, hide: h.id },
            key: `${familyOf(h.id)}|${sig.key}`,
            attrs: sig.attrs,
            inert: false,
          };
        });
        const list = dominanceFilter(rows).map((r) => r.o);
        if (list.length < 2) continue;
        const families = list.map((x) => familyOf(x.hide));
        add(
          {
            key: `hide:${slot}`,
            kind: "hide",
            slot,
            size: list.length,
            families,
            currentFamily: familyOf(cur.hide),
            familyNeed: Math.max(4, ...[...useful.values()]),
          },
          list,
          -1,
          all.length,
        );
      }
    }

    // ---- the cradle: the overrides of the scenario's list with an effect for the guns
    const cradle = g.cradle;
    if (s.axes.cradle && s.cradle && cradle && b.cradle.on !== false) {
      const listView = cradleListOf(cradle, b.cradle.slots);
      const ids = listView ? listView.stages.flatMap((st) => st.ids) : [];
      const types = this.gunTypes(b);
      const buffs = new Set<number>();
      const kept: string[] = [];
      for (const id of ids) {
        const o = cradle.data.byId.get(id);
        if (!o || (o.buffId && buffs.has(o.buffId))) continue;
        // without an effect of the damage model for one of the guns it changes nothing
        const counts = o.effect.effects.some(
          (e) => inModel(e) && types.some((wt) => weaponTypeOk(e, wt)),
        );
        if (!counts) continue;
        if (o.buffId) buffs.add(o.buffId);
        kept.push(id);
      }
      const exclOf = (id: string | null) => {
        const o = id ? cradle.data.byId.get(id) : undefined;
        return o ? String(o.buffId || o.id) : id;
      };
      const list: OptCradleOption[] = [
        { kind: "cradle", id: null },
        ...kept.map((id) => ({ kind: "cradle" as const, id })),
      ];
      const slots = Math.min(
        b.cradle.slots.length,
        listView?.slots || b.cradle.slots.length,
      );
      const seen = new Set<string>();
      if (kept.length)
        for (let i = 0; i < slots; i++) {
          const cur = b.cradle.slots[i] ?? null;
          let ce = exclOf(cur);
          // an override (or its buff) twice in the build counts once: the second one is no key
          if (ce !== null && seen.has(ce)) ce = null;
          if (ce !== null) seen.add(ce);
          add(
            {
              key: `cradle:${i}`,
              kind: "cradle",
              slot: String(i),
              size: list.length,
              group: "cradle",
              excl: list.map((x) => exclOf(x.id)),
              currentExcl: ce,
              empty: 0,
            },
            list,
            -1,
            ids.length + 1,
          );
        }
    }

    // ---- calibrations of the guns
    const calib = g.calibration?.data;
    const sec = b.loadout?.secondary;
    const guns: {
      slot: "main" | "secondary";
      id: string;
      type: number;
      state: CalibState;
      tier: number;
      star: number;
    }[] = [
      {
        slot: "main",
        id: this.w0.id,
        type: this.w0.weaponType,
        state: b.calib,
        tier: b.tier,
        star: b.star,
      },
    ];
    const s0 =
      sec?.use && sec.weaponId ? g.weapons.get(sec.weaponId) : undefined;
    if (sec && s0)
      guns.push({
        slot: "secondary",
        id: s0.id,
        type: s0.weaponType,
        state: sec.calib,
        tier: sec.tier,
        star: sec.star,
      });
    if (s.axes.calib && calib) {
      const roll = (r: { min: number; max: number }) =>
        s.caps.calibRoll >= 1
          ? null
          : Math.round((r.min + s.caps.calibRoll * (r.max - r.min)) * 1000) /
            1000;
      for (const gun of guns) {
        let list: OptCalibOption[];
        const none = { print: "", attack: null, sub: "", subValue: null };
        if (invCalib)
          list = inventory
            .filter(
              (x): x is Extract<InventoryItem, { kind: "weapon" }> =>
                x.kind === "weapon" && x.weaponId === gun.id,
            )
            .map((x) => ({
              kind: "calib" as const,
              calib: x.calib ? { ...x.calib } : { ...none },
              tier: x.tier,
              star: x.star,
              item: x.id,
            }));
        else
          list = [
            { kind: "calib", calib: { ...none } },
            ...printsFor(calib, gun.type).flatMap((p) =>
              (p.subs.length ? p.subs : [null]).map((sub) => ({
                kind: "calib" as const,
                calib: {
                  print: p.id,
                  attack: p.attack ? roll(p.attack) : null,
                  sub: sub?.id ?? "",
                  subValue: sub ? roll(sub) : null,
                },
              })),
            ),
          ];
        if (list.length < (invCalib ? 1 : 2)) continue;
        const curKey = calibKey(gun.state);
        const at = list.findIndex(
          (x) =>
            calibKey(x.calib) === curKey &&
            (x.tier ?? gun.tier) === gun.tier &&
            (x.star ?? gun.star) === gun.star,
        );
        add(
          {
            key: `calib:${gun.slot}`,
            kind: "calib",
            slot: gun.slot,
            size: list.length,
            ...(invCalib
              ? {
                  group: "weaponItem",
                  excl: list.map((x) => x.item ?? null),
                  currentExcl: null,
                }
              : {}),
          },
          list,
          invCalib ? Math.max(0, at) : -1,
          list.length,
        );
      }
    }

    // ---- food: one food and one drink (the Chef: two of each), only items of the damage model
    const food = g.food;
    if (s.axes.food && food && b.food.on !== false) {
      const limit = foodLimit(b.food.chef);
      const places = foodPlaces(b, food.data);
      const buffOf = (id: string | null) => {
        const f = id ? food.data.byId.get(id) : undefined;
        return f ? String(f.buffId) : id;
      };
      for (const kind of ["food", "drink"] as const) {
        const items = food.data.items.filter((f) => f.kind === kind);
        const rows = items
          .map((f) => {
            const fx = f.effect.effects.filter(inModel);
            const sig = signature(fx);
            return {
              o: { kind: "food" as const, id: f.id },
              key: sig.key,
              attrs: sig.attrs,
              inert: !fx.length,
            };
          })
          .filter((r) => !r.inert);
        const list: OptFoodOption[] = [
          { kind: "food", id: null },
          ...dominanceFilter(rows).map((r) => r.o),
        ];
        if (list.length < 2) continue;
        for (let p = 0; p < limit; p++)
          add(
            {
              key: `food:${kind}:${p}`,
              kind: "food",
              slot: `${kind}:${p}`,
              size: list.length,
              group: "food",
              excl: list.map((x) => buffOf(x.id)),
              currentExcl: buffOf(places[kind][p] ?? null),
            },
            list,
            -1,
            items.length + 1,
          );
      }
    }

    // ---- the secondary weapon's mod (it counts only when the plan uses the weapon; a cold burst never does)
    const cold = s.mode === "burst" && !s.prep;
    if (s.axes.secMod && sec && s0 && !cold) {
      const cur = sec.mods[0];
      const found = await modOptions("weapon", false, cur);
      // an empty slot is an option too: a mod can change the secondary weapon's keyword for the worse
      const list: OptModOption[] = [
        {
          kind: "mod",
          code: null,
          level: cur?.level ?? MAX_MOD_LEVEL,
          shiny: false,
        },
        ...found.list.filter((x) => x.code),
      ];
      const n = found.n + 1;
      for (const o of list)
        if (o.code) {
          const k = {
            slot: "weapon" as const,
            code: o.code,
            level: o.level,
            shiny: o.shiny,
          };
          this.secViews.set(
            `${o.code}|${o.level}|${o.shiny}`,
            await this.viewOf(k),
          );
        }
      add(
        {
          key: "secMod:weapon",
          kind: "secMod",
          slot: "weapon",
          size: list.length,
        },
        list,
        invMods ? this.indexOfMod(list, cur) : -1,
        n,
      );
      // the inventory: one mod item is in one weapon only
      if (invMods) {
        const main = genes.findIndex((x) => x.key === "mod:weapon");
        const si = genes.length - 1;
        for (const i of [main, si]) {
          genes[i].group = "weaponMod";
          genes[i].excl = (options[i] as OptModOption[]).map(
            (x) => x.item ?? null,
          );
          genes[i].currentExcl = null;
        }
        if (
          start[si] >= 0 &&
          start[si] === start[main] &&
          genes[si].excl![start[si]]
        ) {
          const free = genes[si].excl!.findIndex(
            (x, k) => k !== start[main] && x !== genes[main].excl![start[main]],
          );
          start[si] = Math.max(0, free);
        }
      }
    }
    // the inventory: one gun item for one gun
    if (invCalib) {
      const cg = genes
        .map((x, i) => (x.group === "weaponItem" ? i : -1))
        .filter((i) => i >= 0);
      if (cg.length === 2) {
        const [a, c] = cg;
        const ka = genes[a].excl![start[a]];
        if (ka && genes[c].excl![start[c]] === ka) {
          const free = genes[c].excl!.findIndex((x) => x !== ka);
          if (free >= 0) start[c] = free;
          else {
            // one item of the gun: the secondary keeps the build's calibration (no gene)
            genes.splice(c, 1);
            options.splice(c, 1);
            start.splice(c, 1);
            before.splice(c, 1);
          }
        }
      }
    }
    return { genes, start, options, before };
  }

  private indexOfMod(list: OptModOption[], cur: ModSlotState): number {
    const i = list.findIndex(
      (x) =>
        x.code === cur.code && x.level === cur.level && x.shiny === cur.shiny,
    );
    return Math.max(0, i);
  }

  /**
   * Mods that cannot change the damage, and mods that another one dominates, leave the list:
   *  - a mod without an effect in the damage model and without a buff (only HP, resistances, …) is
   *    the same as any other such mod: the first one stays;
   *  - mods with the same buffs (core effect, buff sub-attributes, shiny effect) and static values:
   *    one whose every attribute is at most another's leaves (more of an attribute never lowers the
   *    damage: an assumption, see docs/research.md). Everything with a buff stays as it is: its
   *    tree can work through triggers.
   */
  private async prefilterMods(
    slot: ModSlot,
    list: OptModOption[],
  ): Promise<OptModOption[]> {
    const rows = await Promise.all(
      list.map(async (o) => {
        const v = o.code
          ? await this.viewOf({
              slot,
              code: o.code,
              level: o.level,
              shiny: o.shiny,
            })
          : null;
        const mod = o.code ? this.g.mods!.byCode.get(o.code) : undefined;
        const d = mod
          ? modDetails(this.g.mods!.data, mod, o.level, o.shiny)
          : null;
        const buffs = d
          ? [d.core, ...d.subs, d.shiny]
              .map((e, i) =>
                e?.buffId && !e.attrs.length
                  ? `${i}:${e.buffId}:${e.level}`
                  : "",
              )
              .filter(Boolean)
          : [];
        const attrs = new Map<string, number>();
        let model = false;
        for (const e of v?.entries ?? [])
          for (const x of e.effects) {
            if (isModelEffect(x)) model = true;
            // effects with a condition belong to their buff (in the key); the rest are static values
            if (!conditional(x))
              attrs.set(
                `${x.attr}|${x.target}`,
                (attrs.get(`${x.attr}|${x.target}`) ?? 0) + x.value,
              );
            else
              buffs.push(
                `c:${e.key}:${x.attr}:${x.value}:${x.perStack}:${x.maxStacks}:${x.duration}`,
              );
          }
        const inert = !model && !buffs.length;
        return { o, key: buffs.sort().join("|"), attrs, inert };
      }),
    );
    const out: typeof rows = [];
    let inertKept = false;
    for (const r of rows) {
      if (r.inert) {
        if (inertKept) continue;
        inertKept = true;
        out.push(r);
        continue;
      }
      out.push(r);
    }
    const dominated = (a: (typeof rows)[number], b: (typeof rows)[number]) => {
      // a is dominated by b: the same buffs, every attribute of a at most b's
      if (a.key !== b.key) return false;
      for (const [k, v] of a.attrs)
        if ((b.attrs.get(k) ?? 0) < v - 1e-12) return false;
      return true;
    };
    const kept = out.filter(
      (a, i) =>
        // equal ones: the first stays
        !out.some(
          (b, j) => j !== i && dominated(a, b) && (!dominated(b, a) || j < i),
        ),
    );
    return kept.map((r) => r.o);
  }

  /** Parts of the same set with the same own effect and hide: one whose base stats are all lower leaves. */
  private prefilterArmor(list: OptArmorOption[]): OptArmorOption[] {
    const data = this.g.armor!.data;
    const rows = list.map((o) => {
      const p = o.id ? data.partById.get(o.id) : undefined;
      const tier =
        p?.tiers.find((t) => t.tier === o.tier) ?? p?.tiers[p.tiers.length - 1];
      const star = p?.stars.find((t) => t.star === o.star) ?? p?.stars[0];
      const stats = new Map<string, number>();
      for (const st of tier?.stats ?? [])
        stats.set(st.affix, st.value * (star?.ratios[st.affix] ?? 1));
      return {
        o,
        key: `${o.set}|${p?.skill?.code ?? ""}|${o.hide ?? ""}|${o.set ? "" : (o.id ?? "")}`,
        stats,
      };
    });
    const dominated = (a: (typeof rows)[number], b: (typeof rows)[number]) => {
      if (a.key !== b.key) return false;
      for (const [k, v] of a.stats)
        if ((b.stats.get(k) ?? 0) < v - 1e-9) return false;
      return true;
    };
    return rows
      .filter(
        (a, i) =>
          !rows.some(
            (b, j) => j !== i && dominated(a, b) && (!dominated(b, a) || j < i),
          ),
      )
      .map((r) => r.o);
  }

  // ---------------------------------------------------------------- builds

  /**
   * The build of a genome: the current build with the mods and parts of the genome (a changed slot
   * starts with default settings, as in the calculator). `level` "final": the user's plan of the
   * switches; else the plan of the current build. Rules applied (cradle, assumptions).
   */
  buildOf(genome: Genome, level: OptLevel, rules = true): BuildData {
    const src = rules
      ? level === "final"
        ? this.free
        : this.fixed
      : this.base;
    const b: BuildData = {
      ...src,
      mods: src.mods.map((m) => ({
        ...m,
        effects: { ...m.effects },
        custom: [...m.custom],
      })),
      armor: {
        slots: src.armor.slots.map((x) => ({ ...x })),
        effects: { ...src.armor.effects },
        custom: { ...src.armor.custom },
      },
    };
    const opts = this.space.options;
    let cradleChanged = false;
    let foodChanged = false;
    let calibChanged = false;
    let places: Record<FoodKind, (string | null)[]> | null = null;
    this.space.genes.forEach((gene, i) => {
      const k = genome[i];
      if (k === -1) return;
      // EMPTY_GENE: the place emptied (the wildcard check)
      const o = k >= 0 ? opts[i][k] : emptyOption(gene, b);
      if (o.kind === "mod" && gene.kind === "mod") {
        const m = b.mods.find((x) => x.slot === gene.slot)!;
        if (m.code === o.code && m.level === o.level && m.shiny === o.shiny)
          return;
        if (m.code !== o.code) {
          m.effects = {};
          m.custom = [];
        }
        m.code = o.code;
        m.level = o.level;
        m.shiny = o.shiny;
      } else if (o.kind === "armor") {
        const x = b.armor.slots.find(
          (y) => y.slot === gene.slot,
        )! as ArmorSlotState;
        if (x.id !== o.id) dropKeys(b.armor, `part:${x.slot}`);
        if (x.hide !== o.hide) dropKeys(b.armor, `hide:${x.slot}`);
        x.id = o.id;
        x.tier = o.tier;
        x.star = o.star;
        x.hide = o.hide;
      } else if (o.kind === "hide") {
        const x = b.armor.slots.find((y) => y.slot === gene.slot)!;
        if (x.hide === o.hide) return;
        dropKeys(b.armor, `hide:${x.slot}`);
        x.hide = o.hide;
      } else if (o.kind === "cradle") {
        const at = Number(gene.slot);
        if ((b.cradle.slots[at] ?? null) === o.id) return;
        if (!cradleChanged)
          b.cradle = {
            ...b.cradle,
            slots: [...b.cradle.slots],
            effects: { ...b.cradle.effects },
          };
        cradleChanged = true;
        b.cradle.slots[at] = o.id;
      } else if (o.kind === "food") {
        places ??= foodPlaces(b, this.g.food!.data);
        const [kind, p] = gene.slot.split(":") as [FoodKind, string];
        const list = places[kind];
        if ((list[Number(p)] ?? null) === o.id) return;
        while (list.length <= Number(p)) list.push(null);
        list[Number(p)] = o.id;
        foodChanged = true;
      } else if (o.kind === "calib") {
        const main = gene.slot === "main";
        const cur = main ? b.calib : b.loadout.secondary.calib;
        const tier = o.tier ?? (main ? b.tier : b.loadout.secondary.tier);
        const star = o.star ?? (main ? b.star : b.loadout.secondary.star);
        const same =
          calibKey(cur) === calibKey(o.calib) &&
          tier === (main ? b.tier : b.loadout.secondary.tier) &&
          star === (main ? b.star : b.loadout.secondary.star);
        if (same) return;
        const next: CalibState = {
          ...o.calib,
          // the settings of the style's effects stay with the same blueprint
          effects: cur.print === o.calib.print ? { ...cur.effects } : {},
        };
        calibChanged = true;
        if (main) {
          b.calib = next;
          b.tier = tier;
          b.star = star;
        } else
          b.loadout = {
            ...b.loadout,
            secondary: { ...b.loadout.secondary, calib: next, tier, star },
          };
      } else if (o.kind === "mod" && gene.kind === "secMod") {
        const m = b.loadout.secondary.mods[0];
        if (
          m &&
          m.code === o.code &&
          m.level === o.level &&
          m.shiny === o.shiny
        )
          return;
        const keep = !!m && m.code === o.code;
        const next: ModSlotState = {
          slot: "weapon",
          code: o.code,
          level: o.level,
          shiny: o.shiny,
          effects: keep ? { ...m.effects } : {},
          custom: keep ? [...m.custom] : [],
        };
        b.loadout = {
          ...b.loadout,
          secondary: { ...b.loadout.secondary, mods: [next] },
        };
        if (rules)
          this.secModRules(
            next,
            this.secViews.get(`${o.code}|${o.level}|${o.shiny}`) ?? null,
          );
      }
    });
    if (foodChanged && places) {
      const p = places as Record<FoodKind, (string | null)[]>;
      b.food = {
        ...b.food,
        items: [...p.food, ...p.drink].filter((x): x is string => !!x),
        effects: { ...b.food.effects },
      };
    }
    if (calibChanged) {
      b.calib = { ...b.calib, effects: { ...b.calib.effects } };
      const sec = b.loadout.secondary;
      b.loadout = {
        ...b.loadout,
        secondary: {
          ...sec,
          calib: { ...sec.calib, effects: { ...sec.calib.effects } },
        },
      };
    }
    if (rules && (cradleChanged || foodChanged || calibChanged))
      this.rulesOf(b, {
        cradle: cradleChanged,
        food: foodChanged,
        calib: calibChanged,
      });
    if (calibChanged && this.autoDistance)
      b.scenario = {
        ...b.scenario,
        distance: String(buildAutoDistance(this.g, b)),
      };
    if (this.autoMaxStamina)
      b.scenario = {
        ...b.scenario,
        maxStamina: String(buildMaxStamina(this.g, b)),
      };
    return b;
  }

  /** The views of the mods of a build and the rules on their settings (in place). */
  private async modsOf(
    b: BuildData,
    rules: boolean,
  ): Promise<(SlotView | null)[]> {
    const views = await Promise.all(
      b.mods.map((m) => (m.code ? this.viewOf(m) : Promise.resolve(null))),
    );
    if (rules)
      views.forEach((v, i) => {
        if (v)
          applyAssumptions(
            v.entries.flatMap((e) =>
              e.effects
                .filter(isModelEffect)
                .map((x) => ({ key: x.key, effect: x })),
            ),
            b.mods[i].effects,
            this.settings,
          );
      });
    return views;
  }

  /** The scenario of a build with the weapon in hand (its trait decides checks of weapon trait buffs). */
  private scenarioOf(b: BuildData, w: Weapon = this.w) {
    return scenarioOf(
      b.scenario,
      undefined,
      traitBuffsOf(w),
      undefined,
      b.target?.enemyClass,
    );
  }

  private armorOf(b: BuildData, rules: boolean, w: Weapon = this.w) {
    const ctx = this.g.armor!;
    const sc = this.scenarioOf(b, w);
    const first = computeArmor(ctx, b.armor, sc);
    if (!rules) return first;
    const v = first.view;
    const list = [
      ...v.parts.flatMap((p) => [
        ...(p?.skill?.effects ?? []),
        ...(p?.hide?.effects ?? []),
      ]),
      ...v.sets.flatMap((x) => x.bonuses.flatMap((y) => y.effects)),
      ...v.hideSets.flatMap((x) => x.effects),
    ];
    if (!list.some((x) => conditional(x.effect))) return first;
    applyAssumptions(list, b.armor.effects, this.settings);
    return computeArmor(ctx, b.armor, sc);
  }

  private async simulateBuild(
    b: BuildData,
    level: OptLevel,
    tail?: number,
  ): Promise<SimView> {
    const g = this.g;
    const views = await this.modsOf(b, true);
    // the guns with the calibrations of this build
    const w = this.weaponOf(b);
    const armor = this.armorOf(b, true, w);
    const sc = this.scenarioOf(b);
    const cradleCtx = g.cradle;
    const cradle = cradleCtx
      ? computeCradle(cradleCtx, b.cradle, w.weaponType, sc)
      : null;
    const lc: LoadoutContext = {
      ...this.loadoutOf(b),
      cradleFor: cradleCtx
        ? (wt) => computeCradle(cradleCtx, b.cradle, wt, sc)
        : undefined,
      armorFor: (wp) => this.armorOf(b, true, wp),
    };
    const deviation = g.deviation
      ? computeDeviation(g.deviation, b.deviation, sc)
      : null;
    const food = g.food ? computeFood(g.food, b.food, sc) : null;
    const plan = await loadoutPlan(
      this.sim,
      w,
      b,
      this.tv,
      views,
      armor,
      cradle,
      lc,
      deviation,
      food,
    );
    return runPlan(plan, this.settingsOf(b, level, tail));
  }

  private settingsOf(
    b: BuildData,
    level: OptLevel,
    tail = this.settings.burstTail,
  ): SimSettings {
    const s = simSettingsOf(b);
    // expected values at every level (reproducible); the random mode of the build is not used
    s.mode = "expected";
    s.runs = 1;
    if (this.settings.mode === "burst") {
      // the damage over time that the magazine started counts up to `tail` s after the last shot
      s.burst = { prep: this.settings.prep, ...(tail > 0 ? { tail } : {}) };
      s.duration = 600; // the fight ends with the first magazine
    } else if (level === "short") s.duration = shortDuration(s.duration);
    return s;
  }

  /** The average model of a build (no simulation): burst damage of a magazine or sustained DPS. */
  private async fastOf(b: BuildData) {
    const g = this.g;
    const views = await this.modsOf(b, true);
    const w = this.weaponOf(b);
    const armor = this.armorOf(b, true, w).result;
    const sc = this.scenarioOf(b);
    const cradle = g.cradle
      ? computeCradle(g.cradle, b.cradle, w.weaponType, sc)
      : null;
    const dev = g.deviation
      ? computeDeviation(g.deviation, b.deviation, sc)
      : null;
    const food = g.food ? computeFood(g.food, b.food, sc) : null;
    const ws = simSettingsOf(b).weakspotRate;
    const numbers = computeBuild(
      w,
      { ...b, bonuses: { ...b.bonuses, weakspotHitRate: String(ws * 100) } },
      this.tv,
      [
        ...slotBonuses(views, b.mods, sc),
        ...(cradle?.result.bonuses ?? []),
        ...(dev?.result.bonuses ?? []),
        ...(food?.result.bonuses ?? []),
      ],
      armor,
      g.keywords ? g.keywords.data.formula : activeFormula(),
      dev?.result ?? null,
      slotCaps(views, b.mods),
    );
    const r = numbers.r;
    return {
      numbers,
      score:
        this.settings.mode === "burst"
          ? r.totalBurstDps * r.magazineTime
          : r.totalSustainedDps,
    };
  }

  private async scoreOne(genome: Genome, level: OptLevel): Promise<number> {
    const b = this.buildOf(genome, level);
    if (level === "fast") return (await this.fastOf(b)).score;
    const r = await this.simulateBuild(b, level);
    return this.settings.mode === "burst" ? r.total : r.dps;
  }

  async score(list: Genome[], level: OptLevel): Promise<number[]> {
    const out: number[] = [];
    for (const g of list) out.push(await this.scoreOne(g, level));
    return out;
  }

  /** The details of a genome at the final level (and without assumptions, if they count). */
  async detail(genome: Genome): Promise<OptDetail> {
    const b = this.buildOf(genome, "final");
    const r = await this.simulateBuild(b, "final");
    const fast = await this.fastOf(this.buildOf(genome, "final"));
    let assumed = 0;
    for (const k in r.effectInfo)
      if (r.effectInfo[k].mode === "assumed") assumed++;
    // burst: the damage over time after the last shot (the same fight without the tail)
    let tail: number | null = null;
    if (this.settings.mode === "burst" && this.settings.burstTail > 0)
      tail =
        r.total -
        (await this.simulateBuild(this.buildOf(genome, "final"), "final", 0))
          .total;
    let scoreNoAssumptions: number | null = null;
    if (this.settings.assumptions) {
      // the same options (the prefilter does not depend on the assumptions): the same genome
      this.off ??= OptEngine.create(
        this.g,
        this.base,
        { ...this.settings, assumptions: false },
        this.inventory,
      );
      scoreNoAssumptions = (await (await this.off).score([genome], "final"))[0];
    }
    return {
      build: this.cleanBuild(genome),
      score: this.settings.mode === "burst" ? r.total : r.dps,
      dps: r.dps,
      total: r.total,
      seconds: r.burst?.seconds ?? r.kill?.at ?? r.settings.duration,
      ...(this.settings.mode === "kill" ? { killAt: r.kill?.at ?? null } : {}),
      tail,
      split: r.split,
      eff: fast.numbers.eff,
      assumed,
      scoreNoAssumptions,
    };
  }

  /**
   * The current build with the mods and armor parts of a genome (to take over, compare or save),
   * with the scenario as given (an automatic distance stays automatic).
   */
  cleanBuild(genome: Genome): BuildData {
    const b = cloneBuild(this.buildOf(genome, "final", false));
    if (this.scenarioState) b.scenario = { ...this.scenarioState };
    if (this.enemyState) b.target.enemy = { ...this.enemyState };
    // the order of the cradle slots has no effect: the overrides that stay keep their slots
    const before = this.base.cradle.slots;
    const after = b.cradle.slots;
    const kept = after.map((id) => (id && before.includes(id) ? id : null));
    const added = after.filter((id) => id && !before.includes(id));
    b.cradle.slots = before.map((id) => (id && kept.includes(id) ? id : null));
    for (let i = 0; i < b.cradle.slots.length && added.length; i++)
      if (!b.cradle.slots[i]) b.cradle.slots[i] = added.shift()!;
    return b;
  }
}

/** The option of an empty place of a gene (the value EMPTY_GENE, see lib/optimizer.ts). */
function emptyOption(gene: OptGene, b: BuildData): OptOption {
  switch (gene.kind) {
    case "mod":
    case "secMod": {
      const m =
        gene.kind === "mod"
          ? b.mods.find((x) => x.slot === gene.slot)
          : b.loadout.secondary.mods[0];
      return {
        kind: "mod",
        code: null,
        level: m?.level ?? MAX_MOD_LEVEL,
        shiny: false,
      };
    }
    case "armor":
      return { kind: "armor", id: null, tier: 5, star: 1, hide: null, set: 0 };
    case "hide":
      return { kind: "hide", hide: null };
    case "cradle":
      return { kind: "cradle", id: null };
    case "calib":
      return {
        kind: "calib",
        calib: { print: "", attack: null, sub: "", subValue: null },
      };
    case "food":
      return { kind: "food", id: null };
  }
}

function dropKeys(armor: BuildData["armor"], prefix: string) {
  for (const k of Object.keys(armor.effects))
    if (k.startsWith(prefix + ":")) delete armor.effects[k];
  delete armor.custom[prefix];
}

export type { ArmorSlot, ModSlot };
