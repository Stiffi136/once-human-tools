/**
 * Armor in the calculator: view models with the game texts and evaluated effects, and the
 * bonuses that go into the damage model. The armor state is in lib/builds.ts.
 * No Qwik code here, so the logic can be tested.
 */
import {
  type ArmorData,
  type ArmorEffectInstance,
  type ArmorPart,
  type ArmorSet,
  type ArmorSlot,
  PSI_INTENSITY,
  armorBonuses,
  describe,
  partStats,
  sourceKey,
} from "../../lib/armor";
import type { ArmorSlotState, ArmorState } from "../../lib/builds";
import { gameText, localize, type Translate } from "../../lib/data";
import { type BucketValue, sumBuckets } from "../../lib/mods";
import { customValue } from "./mod-view";
import {
  richLookup,
  richView,
  type RichLookup,
  type RichView,
} from "./rich-view";
import type { KeywordData } from "../../lib/keywords";

// the armor state is part of a build: see lib/builds.ts
export {
  defaultArmorState,
  restoreArmorState,
  type ArmorSlotState,
  type ArmorState,
} from "../../lib/builds";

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
  /** Keyword names and explanations for the texts. */
  rich: RichLookup;
}

export function armorContext(
  data: ArmorData,
  tr: Translate | null,
  keywords: KeywordData | null = null,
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
  return { data, tr, items, setNames, rich: richLookup(keywords, tr) };
}

/** Effects of a source for display: the instances with the name of the attribute. */
export interface EffectView extends ArmorEffectInstance {
  attrName: string;
}

export interface BonusView {
  pieces: number;
  active: boolean;
  text: string;
  rich: RichView;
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
    rich: RichView;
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
            rich: richView(
              ctx.rich,
              part.skill.text,
              part.skill.descValues,
              ctx.tr,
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
          rich: richView(ctx.rich, b.text, b.descValues, ctx.tr),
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
      bonuses.push({ bucket: c.bucket, attr: "custom", value: customValue(c) });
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
