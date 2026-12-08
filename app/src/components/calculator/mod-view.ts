/**
 * Mods in the calculator: slot settings (kept in localStorage), view models with the
 * game texts and evaluated effects, and the bonuses that go into the damage model.
 * No Qwik code here, so the logic can be tested.
 */
import {
  type AttrEffect,
  type BuffEvaluator,
  type EffectSetting,
  defaultSetting,
  effectValue,
  entryEffect,
} from "../../lib/buff-effects";
import { gameText, localize, type Translate } from "../../lib/data";
import { modHost, type KeywordData } from "../../lib/keywords";
import {
  type BucketValue,
  type EntryLevel,
  type KeywordId,
  MOD_SLOTS,
  type ModelBucket,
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

export const defaultSlots = (): ModSlotState[] =>
  MOD_SLOTS.map((slot) => ({
    slot,
    code: null,
    level: 17,
    shiny: false,
    effects: {},
    custom: [],
  }));

/** Restore slot settings from localStorage data (unknown or broken entries are dropped). */
export function restoreSlots(raw: unknown): ModSlotState[] {
  const out = defaultSlots();
  if (!Array.isArray(raw)) return out;
  for (const r of raw as Partial<ModSlotState>[]) {
    const s = out.find((x) => x.slot === r?.slot);
    if (!s) continue;
    s.code = typeof r.code === "string" ? r.code : null;
    s.level =
      typeof r.level === "number"
        ? Math.min(17, Math.max(1, Math.round(r.level)))
        : 17;
    s.shiny = !!r.shiny;
    s.effects = r.effects && typeof r.effects === "object" ? r.effects : {};
    s.custom = Array.isArray(r.custom)
      ? r.custom.filter((c) => c && typeof c.value === "string")
      : [];
  }
  return out;
}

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
  kind: "auto" | "text";
  unresolved: boolean;
  effects: EffectView[];
  locked: boolean;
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
    kind: r.kind,
    unresolved: r.unresolved,
    effects: r.effects.map((x, i) => ({
      ...x,
      key: `${key}:${i}`,
      attrName: gameText(ctx.data.attrName(x.attr), ctx.tr),
    })),
    locked: false,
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
  // weapon mod core effects: also the branches of the keyword tree (by mod family)
  const host =
    mod.slot === "weapon" && ctx.keywords
      ? modHost(ctx.keywords, mod.genre)
      : null;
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

/** Bucket values of all slots with their effect settings and custom bonuses. */
export function slotBonuses(
  views: (SlotView | null)[],
  slots: ModSlotState[],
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
          value: effectValue(x, set),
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

/** Sum of all mod bonuses per bucket (fractions). */
export function modTotals(views: (SlotView | null)[], slots: ModSlotState[]) {
  return sumBuckets(slotBonuses(views, slots));
}
