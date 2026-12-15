/**
 * Mods in the calculator: view models with the game texts and evaluated effects, and the
 * bonuses that go into the damage model. The slot settings are in lib/builds.ts.
 * No Qwik code here, so the logic can be tested.
 */
import {
  type AttrCap,
  type AttrEffect,
  type BuffEvaluator,
  defaultSetting,
  effectValue,
  entryEffect,
} from "../../lib/buff-effects";
import type { Scenario } from "../../lib/scenario";
import type { CustomBonus, ModSlotState } from "../../lib/builds";
import { gameText, localize, type Translate } from "../../lib/data";
import { modHost, type KeywordData } from "../../lib/keywords";
import {
  type BucketValue,
  type EntryLevel,
  type KeywordId,
  type Mod,
  type ModData,
  type ModSlot,
  coreLevelOf,
  formatDesc,
  isAbsoluteBucket,
  modDetails,
  splitModName,
  sumBuckets,
} from "../../lib/mods";
import {
  EMPTY_RICH,
  richLookup,
  richView,
  type RichLookup,
  type RichView,
} from "./rich-view";

// the slot settings are part of a build: see lib/builds.ts
export {
  defaultSlots,
  restoreSlots,
  type CustomBonus,
  type ModSlotState,
} from "../../lib/builds";

/** Everything the panel needs from the game data (not serializable). */
export interface ModContext {
  data: ModData;
  ev: BuffEvaluator;
  tr: Translate | null;
  /** Mod list entries for the picker. */
  items: ModItem[];
  byCode: Map<string, Mod>;
  /** Keywords: hosts of the weapon mod effects and keyword names (null if not loaded). */
  keywords: KeywordData | null;
  /** Translated keyword names, e.g. "Burn" / "Verbrennung". */
  keywordNames: Partial<Record<KeywordId, string>>;
  /** Keyword names and explanations for the texts. */
  rich: RichLookup;
}

export interface ModItem {
  code: string;
  slot: ModSlot;
  name: string;
  variant: string;
  icon: string;
  shiny: boolean;
  search: string;
}

export interface EffectView extends AttrEffect {
  key: string;
  /** Game name of the attribute (for "other"). */
  attrName: string;
}

export interface EntryView {
  key: string; // "sub0".."sub3", "core", "shiny"
  title: string;
  text: string;
  /** The text with structure (numbers, keywords with explanations). */
  rich: RichView;
  kind: "auto" | "text";
  unresolved: boolean;
  effects: EffectView[];
  locked: boolean;
  /** Caps of the entry's buff (Fortune's Favor: Weakspot DMG at most 0), see capsOf in lib/damage.ts. */
  limits?: AttrCap[];
}

export interface SlotView {
  slot: ModSlot;
  code: string;
  name: string;
  variant: string;
  frameName: string;
  icon: string;
  level: number;
  quality: number;
  coreLevel: number;
  shiny: boolean;
  hasShiny: boolean;
  entries: EntryView[];
  /** Weapon mod family (genre_lib: the keyword status, 301 Burn … 312 Shrapnel), 0 for most armor mods. */
  genre?: number;
}

export function modContext(
  data: ModData,
  ev: BuffEvaluator,
  tr: Translate | null,
  keywords: KeywordData | null = null,
): ModContext {
  const items: ModItem[] = data.mods.map((m) => {
    const { name, variant: suffix } = splitModName(gameText(m.name, tr));
    // the frame name is translated more consistently than the suffix of the mod name
    const variant = gameText(m.frameName, tr) || suffix;
    return {
      code: m.code,
      slot: m.slot,
      name,
      variant,
      icon: m.icon,
      shiny: !!m.shinyCode,
      search: `${name} ${variant}`.toLowerCase(),
    };
  });
  items.sort(
    (a, b) =>
      a.name.localeCompare(b.name) || a.variant.localeCompare(b.variant),
  );
  const keywordNames: Partial<Record<KeywordId, string>> = {};
  for (const k of keywords?.list ?? [])
    keywordNames[k.spec.id] = gameText(k.name, tr);
  return {
    data,
    ev,
    tr,
    items,
    byCode: new Map(data.mods.map((m) => [m.code, m])),
    keywords,
    keywordNames,
    rich: richLookup(keywords, tr),
  };
}

async function entryView(
  ctx: ModContext,
  key: string,
  e: EntryLevel | null,
  host: { buffId: number; holder: "self" | "enemy" } | null = null,
): Promise<EntryView> {
  if (!e)
    return {
      key,
      title: "",
      text: "",
      rich: EMPTY_RICH,
      kind: "text",
      unresolved: false,
      effects: [],
      locked: true,
    };
  const r = await entryEffect(ctx.ev, e, host);
  const desc = formatDesc(String(localize(e.desc, ctx.tr)), e.descValues);
  return {
    key,
    title: gameText(e.name, ctx.tr),
    text: desc,
    rich: richView(ctx.rich, e.desc, e.descValues, ctx.tr),
    kind: r.kind,
    unresolved: r.unresolved,
    effects: r.effects.map((x, i) => ({
      ...x,
      key: `${key}:${i}`,
      attrName: gameText(ctx.data.attrName(x.attr), ctx.tr),
    })),
    locked: false,
    ...(r.limits?.length ? { limits: r.limits.map((l) => ({ ...l })) } : {}),
  };
}

/** View model of a slot with a mod (null without a mod or with an unknown code). */
export async function slotView(
  ctx: ModContext,
  s: ModSlotState,
): Promise<SlotView | null> {
  const mod = s.code ? ctx.byCode.get(s.code) : undefined;
  if (!mod) return null;
  const shiny = s.shiny && !!mod.shinyCode;
  const d = modDetails(ctx.data, mod, s.level, shiny);
  // core effects of a mod with a keyword family (weapon mods and the keyword mask mods, genre_lib):
  // also the branches of the keyword tree (Explosive Shrapnel's counter lives in the Shrapnel tree)
  const host =
    mod.genre && ctx.keywords ? modHost(ctx.keywords, mod.genre) : null;
  const entries = await Promise.all([
    entryView(ctx, "core", d.core, host),
    ...d.subs.map((e, i) => entryView(ctx, `sub${i}`, e)),
    ...(d.shiny ? [entryView(ctx, "shiny", d.shiny)] : []),
  ]);
  const { name, variant: suffix } = splitModName(gameText(mod.name, ctx.tr));
  const frameName = gameText(mod.frameName, ctx.tr);
  return {
    slot: mod.slot,
    code: mod.code,
    name,
    variant: frameName || suffix,
    frameName,
    icon: mod.icon,
    level: d.level,
    quality: d.quality,
    coreLevel: coreLevelOf(ctx.data, d.level),
    shiny,
    hasShiny: !!mod.shinyCode,
    entries,
    genre: mod.genre,
  };
}

/** Effects of a view that the damage model uses (model bucket, on the player). */
export const isModelEffect = (e: AttrEffect): boolean =>
  e.bucket !== "other" && e.target === "self";

/**
 * Value of an own bonus as typed: percent for most buckets (10 -> 0.1), a plain number for
 * absolute ones (Psi Intensity, stacks).
 */
export function customValue(c: CustomBonus): number {
  const n = Number.parseFloat(c.value.replace(",", ".")) || 0;
  return isAbsoluteBucket(c.bucket) ? n : n / 100;
}

/**
 * Bucket values of all slots with their effect settings and custom bonuses; `scenario`: the combat
 * scenario of the build (an effect it decides counts with its share, see lib/scenario.ts).
 */
export function slotBonuses(
  views: (SlotView | null)[],
  slots: ModSlotState[],
  scenario: Scenario | null = null,
): BucketValue[] {
  const out: BucketValue[] = [];
  for (const v of views) {
    if (!v) continue;
    const s = slots.find((x) => x.slot === v.slot);
    for (const e of v.entries) {
      for (const x of e.effects) {
        if (!isModelEffect(x)) continue;
        const set = s?.effects[x.key] ?? defaultSetting(x);
        out.push({
          bucket: x.bucket,
          attr: x.attr,
          value: effectValue(x, set, scenario),
        });
      }
    }
  }
  for (const s of slots) {
    if (!s.code) continue;
    for (const c of s.custom)
      out.push({ bucket: c.bucket, attr: "custom", value: customValue(c) });
  }
  return out;
}

/**
 * Caps of the mods of a build (NodeLimitAttr of their entries): a mod whose effects are all
 * switched off does not count.
 */
export function slotCaps(
  views: (SlotView | null)[],
  slots: ModSlotState[],
): AttrCap[] {
  const out: AttrCap[] = [];
  for (const v of views) {
    if (!v) continue;
    const s = slots.find((x) => x.slot === v.slot);
    for (const e of v.entries) {
      if (!e.limits?.length) continue;
      if (
        e.effects.length &&
        e.effects.every((x) => s?.effects[x.key]?.on === false)
      )
        continue;
      out.push(...e.limits);
    }
  }
  return out;
}

/** Sum of all mod bonuses per bucket (fractions). */
/** Sums of all slots (`scenario`: the combat scenario of the build, as in the result). */
export function modTotals(
  views: (SlotView | null)[],
  slots: ModSlotState[],
  scenario: Scenario | null = null,
) {
  return sumBuckets(slotBonuses(views, slots, scenario));
}
