/**
 * Armor in the calculator: slot settings (kept in localStorage), view models with the game
 * texts and evaluated effects, and the bonuses that go into the damage model.
 * No Qwik code here, so the logic can be tested.
 */
import {
  ARMOR_SLOTS,
  type ArmorData,
  type ArmorEffectInstance,
  type ArmorPart,
  type ArmorSet,
  type ArmorSlot,
  PSI_INTENSITY,
  armorBonuses,
  armorText,
  describe,
  partStats,
  sourceKey,
} from "../../lib/armor";
import type { EffectSetting } from "../../lib/buff-effects";
import { localize, type Translate } from "../../lib/data";
import { type BucketValue, sumBuckets } from "../../lib/mods";
import { type GameText } from "../../lib/weapons";
import type { CustomBonus } from "./mod-view";

/** localStorage key of the armor state (ArmorState as JSON; the panel reads and writes it). */
export const ARMOR_STORAGE_KEY = "oh-armor-v1";

export interface ArmorSlotState {
  slot: ArmorSlot;
  /** ArmorPart.id (item number of tier 1), null = empty. */
  id: string | null;
  tier: number;
  star: number;
}

export interface ArmorState {
  slots: ArmorSlotState[];
  /** Settings per effect key ("set:1007:3:0", "part:top:0"). Missing = default (on, all stacks, always). */
  effects: Record<string, EffectSetting>;
  /** Own bonuses for effects the calculator cannot read, per source key ("set:1007:4", "part:top"). */
  custom: Record<string, CustomBonus[]>;
}

export const defaultArmorState = (): ArmorState => ({
  slots: ARMOR_SLOTS.map((slot) => ({ slot, id: null, tier: 5, star: 1 })),
  effects: {},
  custom: {},
});

/** Restore the state from localStorage data (unknown or broken entries are dropped). */
export function restoreArmorState(raw: unknown): ArmorState {
  const out = defaultArmorState();
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Partial<ArmorState>;
  if (Array.isArray(r.slots)) {
    for (const x of r.slots as Partial<ArmorSlotState>[]) {
      const s = out.slots.find((y) => y.slot === x?.slot);
      if (!s) continue;
      s.id = typeof x.id === "string" ? x.id : null;
      s.tier =
        typeof x.tier === "number"
          ? Math.min(9, Math.max(1, Math.round(x.tier)))
          : 5;
      s.star =
        typeof x.star === "number"
          ? Math.min(9, Math.max(1, Math.round(x.star)))
          : 1;
    }
  }
  if (r.effects && typeof r.effects === "object") out.effects = r.effects;
  if (r.custom && typeof r.custom === "object") {
    for (const k in r.custom) {
      const l = r.custom[k];
      if (Array.isArray(l))
        out.custom[k] = l.filter((c) => c && typeof c.value === "string");
    }
  }
  return out;
}

/** An armor part in the picker. */
export interface ArmorItem {
  id: string;
  slot: ArmorSlot;
  name: string;
  setName: string;
  quality: number;
  icons: string[];
  search: string;
}

/** Everything the panel needs from the game data (not serializable). */
export interface ArmorContext {
  data: ArmorData;
  tr: Translate | null;
  items: ArmorItem[];
  setNames: Map<number, string>;
}

/** Game text -> plain display text. */
export const gameText = (v: GameText, tr: Translate | null): string =>
  armorText(String(localize(v, tr)));

export function armorContext(
  data: ArmorData,
  tr: Translate | null,
): ArmorContext {
  const setNames = new Map<number, string>(
    data.sets.map((s) => [s.id, gameText(s.name, tr)]),
  );
  const items: ArmorItem[] = data.parts.map((p) => {
    const name = gameText(p.name, tr);
    const setName = setNames.get(p.suit) ?? "";
    return {
      id: p.id,
      slot: p.slot,
      name,
      setName,
      quality: p.quality,
      icons: p.icons,
      search: `${name} ${setName}`.toLowerCase(),
    };
  });
  items.sort((a, b) => a.name.localeCompare(b.name));
  return { data, tr, items, setNames };
}

/** Effects of a source for display: the instances with the name of the attribute. */
export interface EffectView extends ArmorEffectInstance {
  attrName: string;
}

export interface BonusView {
  pieces: number;
  active: boolean;
  text: string;
  /** "auto": the calculator reads at least one effect; "text": nothing is calculated. */
  kind: "auto" | "text";
  /** Instances of the effects (empty while the bonus is not active). */
  effects: EffectView[];
  /** Key of the source ("set:1007:3"): for own bonuses. */
  source: string;
}

export interface SetView {
  id: number;
  name: string;
  /** Pieces worn / pieces the set has. */
  count: number;
  total: number;
  bonuses: BonusView[];
}

export interface PartView {
  slot: ArmorSlot;
  id: string;
  name: string;
  setName: string;
  quality: number;
  icons: string[];
  tier: number;
  star: number;
  tiers: number[];
  stars: number[];
  stats: { affix: string; name: string; value: number }[];
  skill: {
    name: string;
    text: string;
    kind: "auto" | "text";
    effects: EffectView[];
    source: string;
  } | null;
}

export interface ArmorView {
  parts: (PartView | null)[];
  sets: SetView[];
  /** Bucket values of all effects (without own bonuses) and the base stats of the worn parts. */
  bonuses: BucketValue[];
  stats: Record<string, number>;
}

/** Part and its clamped tier and star for a slot state. */
function selection(
  ctx: ArmorContext,
  s: ArmorSlotState,
): { part: ArmorPart; tier: number; star: number } | null {
  const part = s.id ? ctx.data.partById.get(s.id) : undefined;
  if (!part || part.slot !== s.slot) return null;
  const tier =
    part.tiers.find((t) => t.tier === s.tier)?.tier ??
    part.tiers[part.tiers.length - 1].tier;
  const star =
    part.stars.find((t) => t.star === s.star)?.star ?? part.stars[0].star;
  return { part, tier, star };
}

/** View model of the whole armor: parts, sets with the active bonuses, and the calculation. */
export function armorView(ctx: ArmorContext, state: ArmorState): ArmorView {
  const sel = state.slots.map((s) => selection(ctx, s));
  const calc = armorBonuses(
    sel.map((x) => x && { id: x.part.id, tier: x.tier, star: x.star }),
    ctx.data,
    state.effects,
  );
  const effectViews = (prefix: string): EffectView[] =>
    calc.effects
      .filter(
        (e) =>
          e.key.startsWith(prefix + ":") &&
          e.key.slice(prefix.length + 1).indexOf(":") < 0,
      )
      .map((e) => ({
        ...e,
        setting: { ...e.setting }, // a copy: the view must not hold the store's proxy
        attrName: gameText(ctx.data.attrName(e.effect.attr), ctx.tr),
      }));

  const parts = sel.map((x): PartView | null => {
    if (!x) return null;
    const { part } = x;
    const source = sourceKey({
      type: "part",
      slot: part.slot,
      partId: part.id,
    });
    return {
      slot: part.slot,
      id: part.id,
      name: gameText(part.name, ctx.tr),
      setName: ctx.setNames.get(part.suit) ?? "",
      quality: part.quality,
      icons: part.icons,
      tier: x.tier,
      star: x.star,
      tiers: part.tiers.map((t) => t.tier),
      stars: part.stars.map((t) => t.star),
      stats: partStats(part, x.tier, x.star).map((s) => ({
        affix: s.affix,
        name: gameText(ctx.data.affixName(s.affix), ctx.tr),
        value: s.value,
      })),
      skill: part.skill
        ? {
            name: gameText(part.skill.name, ctx.tr),
            text: describe(
              String(localize(part.skill.text, ctx.tr)),
              part.skill.descValues,
            ),
            kind: part.skill.effect.kind,
            effects: effectViews(source),
            source,
          }
        : null,
    };
  });

  const sets: SetView[] = [];
  for (const [id, count] of calc.setPieces) {
    const set: ArmorSet | undefined = ctx.data.setById.get(id);
    if (!set) continue;
    sets.push({
      id,
      name: ctx.setNames.get(id) ?? String(id),
      count,
      total: Object.keys(set.parts).length,
      bonuses: set.bonuses.map((b) => {
        const source = sourceKey({ type: "set", setId: id, pieces: b.pieces });
        const active = b.pieces <= count;
        return {
          pieces: b.pieces,
          active,
          text: describe(String(localize(b.text, ctx.tr)), b.descValues),
          kind: b.effect.kind,
          effects: active ? effectViews(source) : [],
          source,
        };
      }),
    });
  }
  sets.sort((a, b) => b.count - a.count || a.id - b.id);
  return { parts, sets, bonuses: calc.bonuses, stats: calc.stats };
}

const pct = (s: string) => (Number.parseFloat(s.replace(",", ".")) || 0) / 100;

/** Result of the armor for the damage calculation. */
export interface ArmorResult {
  /** Bucket values (fractions) of all effects, the own bonuses included: give them to sumBuckets. */
  bonuses: BucketValue[];
  /** Sum per model bucket (fractions, see sumBuckets). */
  totals: ReturnType<typeof sumBuckets>;
  /** Psi Intensity of the worn parts (base of status damage). */
  psiIntensity: number;
  /** Base stats by affix ("A0200" HP, "R3600" pollution resistance, "D4100" Psi Intensity …). */
  stats: Record<string, number>;
}

export const emptyArmorResult = (): ArmorResult => ({
  bonuses: [],
  totals: sumBuckets([]),
  psiIntensity: 0,
  stats: {},
});

/** Bonuses of the effects, plus the own bonuses of active sources. */
export function armorResult(view: ArmorView, state: ArmorState): ArmorResult {
  const bonuses = [...view.bonuses];
  const active = new Set<string>();
  for (const p of view.parts) if (p?.skill) active.add(p.skill.source);
  for (const s of view.sets)
    for (const b of s.bonuses) if (b.active) active.add(b.source);
  for (const key in state.custom) {
    if (!active.has(key)) continue;
    for (const c of state.custom[key])
      bonuses.push({ bucket: c.bucket, attr: "custom", value: pct(c.value) });
  }
  return {
    bonuses,
    totals: sumBuckets(bonuses),
    psiIntensity: view.stats[PSI_INTENSITY] ?? 0,
    stats: view.stats,
  };
}

/** Convenience: view and result of a state. */
export function computeArmor(
  ctx: ArmorContext,
  state: ArmorState,
): { view: ArmorView; result: ArmorResult } {
  const view = armorView(ctx, state);
  return { view, result: armorResult(view, state) };
}
