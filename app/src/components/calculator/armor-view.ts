/**
 * Armor in the calculator: view models with the game texts and evaluated effects, and the
 * bonuses that go into the damage model. The armor state is in lib/builds.ts.
 * No Qwik code here, so the logic can be tested.
 */
import type { Scenario } from "../../lib/scenario";
import {
  type ArmorData,
  type ArmorEffectInstance,
  type ArmorPart,
  type ArmorSet,
  type ArmorSlot,
  HP_AFFIX,
  PSI_INTENSITY,
  armorBonuses,
  describe,
  partStatsWithHide,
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
  /** Key Gear (one piece at a time). */
  key: boolean;
  quality: number;
  icons: string[];
  search: string;
}

/** A hide in the picker of a slot: its effect for this slot. */
export interface HideItem {
  id: string;
  slot: ArmorSlot;
  name: string;
  quality: number;
  icons: string[];
  /** Effect name and short label ("Weapon DMG", "DMG ↑"), effect text with the numbers. */
  title: string;
  label: string;
  text: string;
  kind: "auto" | "text";
  search: string;
  /** Hide family of the hide in this slot (0 = none) with its set bonus; empty without a family. */
  tag: number;
  family: string;
  /** Hides of the family the set bonus needs, its name and its text with the numbers. */
  need: number;
  setName: string;
  setText: string;
}

/** Everything the panel needs from the game data (not serializable). */
export interface ArmorContext {
  data: ArmorData;
  tr: Translate | null;
  items: ArmorItem[];
  /** Hides for the picker (one entry per hide and slot). */
  hideItems: HideItem[];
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
      key: !!p.key,
      quality: p.quality,
      icons: p.icons,
      search: `${name} ${setName}`.toLowerCase(),
    };
  });
  items.sort((a, b) => a.name.localeCompare(b.name));
  const hideItems: HideItem[] = [];
  const familySets = new Map((data.hides?.sets ?? []).map((x) => [x.tag, x]));
  for (const h of data.hides?.hides ?? []) {
    const name = gameText(h.name, tr);
    for (const slot of Object.keys(h.effects) as ArmorSlot[]) {
      const e = h.effects[slot]!;
      const title = gameText(e.title, tr);
      const text = gameText(e.text, tr);
      const fam = e.tag ? familySets.get(e.tag) : undefined;
      hideItems.push({
        tag: fam ? fam.tag : 0,
        family: fam ? gameText(fam.family, tr) : "",
        need: fam ? fam.need : 0,
        setName: fam ? gameText(fam.name, tr) : "",
        setText: fam ? gameText(fam.text, tr) : "",
        id: h.id,
        slot,
        name,
        quality: h.quality,
        icons: h.icons,
        title,
        label: gameText(e.label, tr),
        text,
        kind: e.effect.kind,
        search:
          `${name} ${title} ${text} ${fam ? gameText(fam.family, tr) : ""}`.toLowerCase(),
      });
    }
  }
  // the damage effects first, then by quality and name
  hideItems.sort(
    (a, b) =>
      (a.kind === "auto" ? 0 : 1) - (b.kind === "auto" ? 0 : 1) ||
      b.quality - a.quality ||
      a.name.localeCompare(b.name),
  );
  return {
    data,
    tr,
    items,
    hideItems,
    setNames,
    rich: richLookup(keywords, tr),
  };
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

/** The set bonus of a hide family (see lib/hides.ts): shown for the families with a hide in a part. */
export interface HideSetView {
  tag: number;
  /** Name of the family ("Rabbit Selectable Material") and of the bonus ("Soaring Leap"). */
  family: string;
  name: string;
  /** Hides of the family worn / hides the bonus needs. */
  count: number;
  need: number;
  active: boolean;
  rich: RichView;
  kind: "auto" | "text";
  /** Buff of the bonus, for the simulation. */
  buffId: number;
  effects: EffectView[];
  /** Key of the source ("hideset:203:4"): for own bonuses. */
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
  /** Base stats with the hide bonus; `hide` = the part from the hide (0 without). */
  stats: { affix: string; name: string; value: number; hide: number }[];
  skill: {
    name: string;
    text: string;
    rich: RichView;
    kind: "auto" | "text";
    effects: EffectView[];
    source: string;
  } | null;
  /** Key Gear (the game lets you wear one piece at a time). */
  key: boolean;
  /** Key Gear beyond the first: its key effect does not count (only one key effect is active). */
  keyInactive: boolean;
  /** The hide in the part and its effect for this slot (null = no hide). */
  hide: {
    id: string;
    /** Buff of the effect (0: none), for the simulation. */
    buffId: number;
    name: string;
    quality: number;
    icons: string[];
    title: string;
    rich: RichView;
    kind: "auto" | "text";
    effects: EffectView[];
    source: string;
    /** Bonus on the base HP and Psi Intensity of the part (fraction, from the game data; see hides.ts). */
    statBonus: number;
    /** The bonus is the fallback (global parameters missing in the cache), not from the game data. */
    statBonusAssumed: boolean;
  } | null;
}

export interface ArmorView {
  parts: (PartView | null)[];
  sets: SetView[];
  /** Set bonuses of the hide families that have a hide in a part. */
  hideSets: HideSetView[];
  /** Bucket values of all effects (without own bonuses) and the base stats of the worn parts. */
  bonuses: BucketValue[];
  stats: Record<string, number>;
  /** The part of the stats that comes from the hides, by affix. */
  hideStats: Record<string, number>;
  /** Key Gear beyond the first (part ids): their key effects do not count. */
  inactiveKeys: string[];
}

/** Part and its clamped tier and star for a slot state. */
function selection(
  ctx: ArmorContext,
  s: ArmorSlotState,
): { part: ArmorPart; tier: number; star: number; hide: string | null } | null {
  const part = s.id ? ctx.data.partById.get(s.id) : undefined;
  if (!part || part.slot !== s.slot) return null;
  const tier =
    part.tiers.find((t) => t.tier === s.tier)?.tier ??
    part.tiers[part.tiers.length - 1].tier;
  const star =
    part.stars.find((t) => t.star === s.star)?.star ?? part.stars[0].star;
  // a hide only counts if it has an effect for this slot
  const hide =
    s.hide && ctx.data.hides?.byId.get(s.hide)?.effects[part.slot]
      ? s.hide
      : null;
  return { part, tier, star, hide };
}

/** View model of the whole armor: parts, sets with the active bonuses, and the calculation. */
export function armorView(
  ctx: ArmorContext,
  state: ArmorState,
  scenario: Scenario | null = null,
): ArmorView {
  const sel = state.slots.map((s) => selection(ctx, s));
  const calc = armorBonuses(
    sel.map(
      (x) => x && { id: x.part.id, tier: x.tier, star: x.star, hide: x.hide },
    ),
    ctx.data,
    state.effects,
    scenario,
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
      key: !!part.key,
      keyInactive: calc.inactiveKeys.includes(part.id),
      stats: partStatsWithHide(
        part,
        x.tier,
        x.star,
        (x.hide && ctx.data.hides?.byId.get(x.hide)?.statBonus) || 0,
      ).map((s) => ({
        affix: s.affix,
        name: gameText(ctx.data.affixName(s.affix), ctx.tr),
        value: s.value,
        hide: s.hide,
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
      hide: hideView(x.hide),
    };
    function hideView(id: string | null): PartView["hide"] {
      const h = id ? ctx.data.hides?.byId.get(id) : undefined;
      const e = h?.effects[part.slot];
      if (!h || !e) return null;
      const hs = sourceKey({ type: "hide", slot: part.slot, hideId: h.id });
      return {
        id: h.id,
        buffId: e.buffId,
        name: gameText(h.name, ctx.tr),
        quality: h.quality,
        icons: h.icons,
        title: gameText(e.title, ctx.tr),
        rich: richView(ctx.rich, e.text, [], ctx.tr),
        kind: e.effect.kind,
        effects: effectViews(hs),
        source: hs,
        statBonus: h.statBonus,
        statBonusAssumed: !!ctx.data.hides?.bonusAssumed,
      };
    }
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
  const hideSets: HideSetView[] = [];
  for (const h of ctx.data.hides?.sets ?? []) {
    const count = calc.hideFamilies.get(h.tag) ?? 0;
    if (!count) continue;
    const source = sourceKey({ type: "hideSet", tag: h.tag, need: h.need });
    const active = count >= h.need;
    hideSets.push({
      tag: h.tag,
      family: gameText(h.family, ctx.tr),
      name: gameText(h.name, ctx.tr),
      count,
      need: h.need,
      active,
      rich: richView(ctx.rich, h.text, [], ctx.tr),
      kind: h.effect.kind,
      buffId: h.buffId,
      effects: active ? effectViews(source) : [],
      source,
    });
  }
  hideSets.sort(
    (a, b) =>
      Number(b.active) - Number(a.active) || b.count - a.count || a.tag - b.tag,
  );
  return {
    parts,
    sets,
    hideSets,
    bonuses: calc.bonuses,
    stats: calc.stats,
    hideStats: calc.hideStats,
    inactiveKeys: [...calc.inactiveKeys],
  };
}

/** Result of the armor for the damage calculation. */
export interface ArmorResult {
  /** Bucket values (fractions) of all effects, the own bonuses included: give them to sumBuckets. */
  bonuses: BucketValue[];
  /** Sum per model bucket (fractions, see sumBuckets). */
  totals: ReturnType<typeof sumBuckets>;
  /** Psi Intensity of the worn parts with the hide bonus (base of status damage). */
  psiIntensity: number;
  /** HP of the worn parts with the hide bonus (shown; for HP conditions later). */
  hp?: number;
  /** Base stats by affix ("A0200" HP, "R3600" pollution resistance, "D4100" Psi Intensity …). */
  stats: Record<string, number>;
  /** The part of the stats that comes from the hides, by affix. */
  hideStats?: Record<string, number>;
}

export const emptyArmorResult = (): ArmorResult => ({
  bonuses: [],
  totals: sumBuckets([]),
  psiIntensity: 0,
  hp: 0,
  stats: {},
  hideStats: {},
});

/** Bonuses of the effects, plus the own bonuses of active sources. */
export function armorResult(view: ArmorView, state: ArmorState): ArmorResult {
  const bonuses = [...view.bonuses];
  const active = new Set<string>();
  for (const p of view.parts) {
    if (p?.skill) active.add(p.skill.source);
    if (p?.hide) active.add(p.hide.source);
  }
  for (const s of view.sets)
    for (const b of s.bonuses) if (b.active) active.add(b.source);
  for (const h of view.hideSets) if (h.active) active.add(h.source);
  for (const key in state.custom) {
    if (!active.has(key)) continue;
    for (const c of state.custom[key])
      bonuses.push({ bucket: c.bucket, attr: "custom", value: customValue(c) });
  }
  return {
    bonuses,
    totals: sumBuckets(bonuses),
    psiIntensity: view.stats[PSI_INTENSITY] ?? 0,
    hp: view.stats[HP_AFFIX] ?? 0,
    stats: view.stats,
    hideStats: view.hideStats,
  };
}

/** Convenience: view and result of a state. */
export function computeArmor(
  ctx: ArmorContext,
  state: ArmorState,
  scenario: Scenario | null = null,
): { view: ArmorView; result: ArmorResult } {
  const view = armorView(ctx, state, scenario);
  return { view, result: armorResult(view, state) };
}
