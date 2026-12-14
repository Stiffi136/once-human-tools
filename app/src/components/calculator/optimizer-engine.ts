/**
 * The build optimizer with the game data (see lib/optimizer.ts for the search and
 * docs/research.md, "Build optimizer"): the options of the 13 slots (mods and armor parts, from the
 * inventory or the best version of every item), the prefilter, a build from a genome, its rating at
 * each level, and the details of a result. It runs in the optimizer workers (opt.worker.ts); the
 * tests run it in Node. No Qwik code here.
 */
import {
  defaultSetting,
  targetHpShare,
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
import { calibratedWeapon } from "../../lib/calibration";
import { modDetails, MOD_SLOTS, type ModSlot } from "../../lib/mods";
import { ARMOR_SLOTS, type ArmorSlot } from "../../lib/armor";
import type {
  OptGene,
  OptLevel,
  OptScorer,
  OptSettings,
  OptSpace,
  Genome,
} from "../../lib/optimizer";
import {
  type SimSettings,
  type SourceSplit,
  type SwapPlan,
} from "../../lib/simulation";
import type { Weapon } from "../../lib/weapons";
import { computeArmor } from "./armor-view";
import {
  computeBuild,
  buildMaxStamina,
  resolveScenario,
  traitViewOf,
  type EffectiveValues,
  type GameContext,
  type TraitView,
} from "./build-calc";
import { computeCradle } from "./cradle-view";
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

/** A mod option: the mod at a level (null code: an empty slot). */
export interface OptModOption {
  code: string | null;
  level: number;
  shiny: boolean;
  /** Inventory item id (source "inventory"). */
  item?: string;
}

/** An armor option: the part with tier, star and hide (null id: an empty slot). */
export interface OptArmorOption {
  id: string | null;
  tier: number;
  star: number;
  hide: string | null;
  /** Set (suit id), 0 = none. */
  set: number;
  item?: string;
}

/** The space of a search with the options of every gene (plain data, for the page). */
export interface OptSpaceInfo extends OptSpace {
  mods: OptModOption[][];
  armor: OptArmorOption[][];
  /** Options before the prefilter, per gene. */
  before: number[];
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
  /** Seconds of the burst (first magazine) or of the fight. */
  seconds: number;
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
  private w!: Weapon;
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
  /**
   * The max stamina of the scenario is automatic: each genome gets its own (the hides follow the
   * parts in the inventory mode), see buildMaxStamina.
   */
  private autoMaxStamina = false;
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
    // the scenario's distance for every rating (an empty one: the automatic distance of the guns)
    // and its max stamina (an empty one: the build's, again for each genome in buildOf)
    const e = new OptEngine(g, resolveScenario(g, base), settings);
    e.scenarioState = { ...base.scenario };
    e.autoMaxStamina = isAutoMaxStamina(base.scenario);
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
    this.w = calibratedWeapon(w0, calib, b.calib);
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
    };
    const secId = b.loadout?.secondary.weaponId;
    const sec0 = secId ? g.weapons.get(secId) : undefined;
    this.lc = {
      weapons:
        sec0 && calib && b.loadout.secondary.calib?.print
          ? new Map(g.weapons).set(
              sec0.id,
              calibratedWeapon(sec0, calib, b.loadout.secondary.calib),
            )
          : g.weapons,
      melee: g.melee ?? new Map(),
      names: new Map([...g.weaponNames, ...(g.meleeNames ?? new Map())]),
      traitNames: g.traitNames,
    };
    // the rules on the parts that the optimizer does not change
    const s = this.settings;
    const fixed = cloneBuild(b);
    const sc = this.scenarioOf(b);
    fixed.cradle.on = fixed.cradle.on && s.cradle;
    if (g.cradle && fixed.cradle.on)
      for (const wt of new Set([
        this.w.weaponType,
        sec0?.weaponType ?? this.w.weaponType,
      ])) {
        const v = computeCradle(g.cradle, fixed.cradle, wt, sc).view;
        for (const slot of v.slots)
          if (slot) applyAssumptions(slot.effects, fixed.cradle.effects, s);
      }
    if (g.food)
      applyAssumptions(
        computeFood(g.food, fixed.food, sc).view.slots.flatMap(
          (x) => x.effects,
        ),
        fixed.food.effects,
        s,
      );
    if (devCtx)
      applyAssumptions(
        allEffects(computeDeviation(devCtx, fixed.deviation, sc).view),
        fixed.deviation.effects,
        s,
      );
    this.free = fixed;
    this.fixed = fixed;
    this.space = await this.buildSpace(inventory);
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
    const modOpts: OptModOption[][] = [];
    const armorOpts: OptArmorOption[][] = [];
    const start: number[] = [];
    const before: number[] = [];
    const inv = s.source === "inventory";
    for (const slot of MOD_SLOTS) {
      const cur = b.mods.find((m) => m.slot === slot)!;
      let list: OptModOption[];
      const pinned = s.pins.mods.includes(slot);
      if (pinned)
        list = [{ code: cur.code, level: cur.level, shiny: cur.shiny }];
      else if (inv) {
        list = inventory
          .filter(
            (x): x is Extract<InventoryItem, { kind: "mod" }> =>
              x.kind === "mod",
          )
          .filter((x) => mods.byCode.get(x.code)?.slot === slot)
          .map((x) => ({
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
            code: m.code,
            level,
            shiny: s.caps.shiny && !!m.shinyCode,
          }));
      }
      before.push(list.length);
      if (!pinned) list = await this.prefilterMods(slot, list);
      if (!list.length)
        list = [{ code: null, level: MAX_MOD_LEVEL, shiny: false }];
      genes.push({ key: `mod:${slot}`, kind: "mod", slot, size: list.length });
      modOpts.push(list);
      // the current item stays a start unless only inventory items may be used
      start.push(pinned ? 0 : inv ? this.indexOfMod(list, cur) : -1);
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
            id: cur.id,
            tier: cur.tier,
            star: cur.star,
            hide: cur.hide,
            set: setOf(cur.id),
          },
        ];
      else if (inv) {
        list = inventory
          .filter(
            (x): x is Extract<InventoryItem, { kind: "armor" }> =>
              x.kind === "armor",
          )
          .filter((x) => armor.partById.get(x.partId)?.slot === slot)
          .map((x) => ({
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
              id: p.id,
              tier: tiers.length ? Math.max(...tiers) : p.tiers[0].tier,
              star: stars.length ? Math.max(...stars) : p.stars[0].star,
              // the hide of the slot stays (it is crafted into the part; see docs/research.md)
              hide: cur.hide,
              set: p.suit,
            };
          });
      }
      before.push(list.length);
      if (!pinned) list = this.prefilterArmor(list);
      const keyOf = (id: string | null) =>
        !!id && !!armor.partById.get(id)?.key;
      // only Key Gear for this slot (a small inventory): an empty slot, so that one piece can stay
      if (!list.length || (!pinned && list.every((x) => keyOf(x.id))))
        list = [...list, { id: null, tier: 5, star: 1, hide: null, set: 0 }];
      genes.push({
        key: `armor:${slot}`,
        kind: "armor",
        slot,
        size: list.length,
        sets: list.map((x) => x.set),
        currentSet: setOf(cur.id),
        // Key Gear: one piece at a time (a hard rule, see lib/optimizer.ts meetsSetRule)
        keys: list.map((x) => keyOf(x.id)),
        currentKey: keyOf(cur.id),
      });
      armorOpts.push(list);
      start.push(
        pinned
          ? 0
          : inv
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
      );
    }
    return { genes, start, mods: modOpts, armor: armorOpts, before };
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
    this.space.genes.forEach((gene, i) => {
      const k = genome[i];
      if (k < 0) return;
      if (gene.kind === "mod") {
        const o = this.space.mods[i][k];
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
      } else {
        const o = this.space.armor[i - MOD_SLOTS.length][k];
        const x = b.armor.slots.find(
          (y) => y.slot === gene.slot,
        )! as ArmorSlotState;
        if (x.id !== o.id) dropKeys(b.armor, `part:${x.slot}`);
        if (x.hide !== o.hide) dropKeys(b.armor, `hide:${x.slot}`);
        x.id = o.id;
        x.tier = o.tier;
        x.star = o.star;
        x.hide = o.hide;
      }
    });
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

  private async simulateBuild(b: BuildData, level: OptLevel): Promise<SimView> {
    const g = this.g;
    const views = await this.modsOf(b, true);
    const armor = this.armorOf(b, true);
    const sc = this.scenarioOf(b);
    const cradleCtx = g.cradle;
    const cradle = cradleCtx
      ? computeCradle(cradleCtx, b.cradle, this.w.weaponType, sc)
      : null;
    const lc: LoadoutContext = {
      ...this.lc,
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
      this.w,
      b,
      this.tv,
      views,
      armor,
      cradle,
      lc,
      deviation,
      food,
    );
    return runPlan(plan, this.settingsOf(b, level));
  }

  private settingsOf(b: BuildData, level: OptLevel): SimSettings {
    const s = simSettingsOf(b);
    // expected values at every level (reproducible); the random mode of the build is not used
    s.mode = "expected";
    s.runs = 1;
    if (this.settings.mode === "burst") {
      s.burst = { prep: this.settings.prep };
      s.duration = 600; // the fight ends with the first magazine
    } else if (level === "short") s.duration = shortDuration(s.duration);
    return s;
  }

  /** The average model of a build (no simulation): burst damage of a magazine or sustained DPS. */
  private async fastOf(b: BuildData) {
    const g = this.g;
    const views = await this.modsOf(b, true);
    const armor = this.armorOf(b, true).result;
    const sc = this.scenarioOf(b);
    const cradle = g.cradle
      ? computeCradle(g.cradle, b.cradle, this.w.weaponType, sc)
      : null;
    const dev = g.deviation
      ? computeDeviation(g.deviation, b.deviation, sc)
      : null;
    const food = g.food ? computeFood(g.food, b.food, sc) : null;
    const ws = simSettingsOf(b).weakspotRate;
    const numbers = computeBuild(
      this.w,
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
      seconds: r.burst?.seconds ?? r.settings.duration,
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
    return b;
  }
}

function dropKeys(armor: BuildData["armor"], prefix: string) {
  for (const k of Object.keys(armor.effects))
    if (k.startsWith(prefix + ":")) delete armor.effects[k];
  delete armor.custom[prefix];
}

export type { ArmorSlot, ModSlot };
