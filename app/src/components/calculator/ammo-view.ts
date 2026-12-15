/**
 * Ammunition in the calculator: the bullets of a gun's caliber, the view of the chosen bullet and
 * its name for the comparison. The data is in lib/ammo.ts, the state in lib/builds.ts (`ammo` of
 * the main and the secondary weapon).
 * No Qwik code here, so the logic can be tested.
 */
import {
  ammoResult,
  type AmmoData,
  type AmmoEffectInstance,
  type AmmoItem,
  type AmmoState,
} from "../../lib/ammo";
import { gameText, type Translate } from "../../lib/data";
import type { KeywordData } from "../../lib/keywords";
import type { Weapon } from "../../lib/weapons";
import {
  EMPTY_RICH,
  richLookup,
  richView,
  type RichLookup,
  type RichView,
} from "./rich-view";

/** Everything the panel needs from the game data (not serializable). */
export interface AmmoContext {
  data: AmmoData;
  tr: Translate | null;
  rich: RichLookup;
}

export function ammoContext(
  data: AmmoData,
  tr: Translate | null,
  keywords: KeywordData | null = null,
): AmmoContext {
  return { data, tr, rich: richLookup(keywords, tr) };
}

/** A bullet in the list of a caliber. */
export interface AmmoOption {
  id: string;
  name: string;
  quality: number;
  /** The best bullet of the caliber (the default). */
  best: boolean;
}

/** An affix of the bullet in the model (Attack %, Psi Intensity %). */
export interface AmmoAffixView {
  affix: string;
  /** Bucket of the damage model. */
  bucket: string;
  /** Name of the affix ("Attack Bonus"). */
  name: string;
  value: number;
}

export interface AmmoEffectView extends AmmoEffectInstance {
  attrName: string;
}

/** The ammunition of a gun for display (plain data). */
export interface AmmoView {
  id: string;
  name: string;
  quality: number;
  icons: string[];
  /** The item's short text ("For Rifles, Light Machine Guns, and SMGs. …"). */
  desc: string;
  /** The text of the passive buff (EMPTY_RICH without one). */
  rich: RichView;
  best: boolean;
  /** "" = the default (the best bullet). */
  chosen: string;
  options: AmmoOption[];
  /** Affixes in the model, and the ones outside it (structure attack, bullet speed …). */
  affixes: AmmoAffixView[];
  otherAffixes: AmmoAffixView[];
  effects: AmmoEffectView[];
  kind: "auto" | "text";
}

const optionOf = (
  ctx: AmmoContext,
  a: AmmoItem,
  best: boolean,
): AmmoOption => ({
  id: a.id,
  name: gameText(a.name, ctx.tr),
  quality: a.quality,
  best,
});

/** The bullets of a gun's caliber, best first (empty: the weapon has no ammunition). */
export function ammoOptions(
  ctx: AmmoContext,
  w: Pick<Weapon, "gunNo"> | null | undefined,
): AmmoOption[] {
  return ammoResult(ctx.data, undefined, w).options.map((a, i) =>
    optionOf(ctx, a, i === 0),
  );
}

/** The ammunition of a gun (null: the weapon has no ammo slot or no weapon). */
export function ammoView(
  ctx: AmmoContext,
  state: AmmoState | undefined,
  w: Pick<Weapon, "gunNo"> | null | undefined,
): AmmoView | null {
  const r = ammoResult(ctx.data, state, w);
  const a = r.item;
  if (!a) return null;
  const affix = (x: AmmoItem["affixes"][number]): AmmoAffixView => ({
    affix: x.affix,
    bucket: x.bucket,
    name: gameText(x.name, ctx.tr),
    value: x.value,
  });
  const hasText = a.buffId && a.buffText;
  return {
    id: a.id,
    name: gameText(a.name, ctx.tr),
    quality: a.quality,
    icons: a.icon ? [a.icon] : [],
    desc: gameText(a.desc, ctx.tr),
    rich: hasText
      ? richView(ctx.rich, a.buffText, a.descValues, ctx.tr)
      : EMPTY_RICH,
    best: r.best,
    chosen:
      state?.item && r.options.some((x) => x.id === state.item)
        ? state.item
        : "",
    options: r.options.map((x, i) => optionOf(ctx, x, i === 0)),
    affixes: a.affixes.filter((x) => x.bucket !== "other").map(affix),
    otherAffixes: a.affixes.filter((x) => x.bucket === "other").map(affix),
    effects: r.effects.map((e) => ({
      ...e,
      attrName: gameText(ctx.data.attrName(e.effect.attr), ctx.tr),
    })),
    kind: r.bonuses.length ? "auto" : "text",
  };
}

/** Name of the ammunition of a gun for the comparison ("" = none). */
export function ammoName(
  ctx: AmmoContext | null | undefined,
  state: AmmoState | undefined,
  w: Pick<Weapon, "gunNo"> | null | undefined,
): string {
  if (!ctx) return "";
  const a = ammoResult(ctx.data, state, w).item;
  return a ? gameText(a.name, ctx.tr) : "";
}
