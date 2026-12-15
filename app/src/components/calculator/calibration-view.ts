/**
 * Calibrations in the calculator: the blueprints of a weapon type with their texts, the view of
 * a weapon's calibration and its names for the comparison. The data is in lib/calibration.ts,
 * the state in lib/builds.ts (`calib` of the main and the secondary weapon).
 * No Qwik code here, so the logic can be tested.
 */
import type { Scenario } from "../../lib/scenario";
import {
  calibResult,
  printsFor,
  type CalibEffectInstance,
  type CalibrationData,
  type CalibState,
  type CalibSub,
} from "../../lib/calibration";
import { gameText, type Translate } from "../../lib/data";
import type { KeywordData } from "../../lib/keywords";
import {
  richLookup,
  richView,
  type RichLookup,
  type RichView,
} from "./rich-view";

/** Everything the panel needs from the game data (not serializable). */
export interface CalibContext {
  data: CalibrationData;
  tr: Translate | null;
  rich: RichLookup;
}

export function calibContext(
  data: CalibrationData,
  tr: Translate | null,
  keywords: KeywordData | null = null,
): CalibContext {
  return { data, tr, rich: richLookup(keywords, tr) };
}

/** A blueprint in the list of a weapon type. */
export interface CalibOption {
  id: string;
  /** Style name ("Rapid Shot Style"). */
  style: string;
  styleId: number;
  /** Blueprint name ("Calibration Blueprint - P22"). */
  name: string;
  quality: number;
  seasonal: boolean;
  icon: string;
}

/** The blueprints that fit a weapon type: general styles first, by style and quality. */
export function calibOptions(
  ctx: CalibContext,
  weaponType: number,
): CalibOption[] {
  return printsFor(ctx.data, weaponType)
    .map((p) => ({
      id: p.id,
      style: gameText(p.style, ctx.tr),
      styleId: p.styleId,
      name: gameText(p.name, ctx.tr),
      quality: p.quality,
      seasonal: p.group !== 101,
      icon: p.icon,
    }))
    .sort(
      (a, b) =>
        Number(a.seasonal) - Number(b.seasonal) ||
        a.style.localeCompare(b.style) ||
        a.quality - b.quality,
    );
}

/** A sub-attribute option of the blueprint. */
export interface CalibSubView {
  id: string;
  /** Kind for the label: critRate, critDmg, weakspotDmg, elementalDmg, statusDmg. */
  kind: string;
  name: string;
  min: number;
  max: number;
  /** Share in the pool (weight / sum of the weights). */
  share: number;
}

export interface CalibEffectView extends CalibEffectInstance {
  attrName: string;
}

/** The calibration of a weapon for display (plain data). */
export interface CalibView {
  id: string;
  style: string;
  name: string;
  quality: number;
  seasonal: boolean;
  icons: string[];
  rich: RichView;
  /** The blueprint is for another weapon type: nothing counts. */
  otherWeapon: boolean;
  attack: { min: number; max: number; value: number } | null;
  subs: CalibSubView[];
  sub: string;
  subValue: number;
  effects: CalibEffectView[];
  kind: "auto" | "text";
}

const subView = (
  ctx: CalibContext,
  s: CalibSub,
  total: number,
): CalibSubView => ({
  id: s.id,
  kind: s.kind,
  name: gameText(s.name, ctx.tr),
  min: s.min,
  max: s.max,
  share: total > 0 ? s.weight / total : 0,
});

/** The calibration of a weapon (null: none or an unknown blueprint). */
export function calibView(
  ctx: CalibContext,
  state: CalibState | undefined,
  weaponType = 0,
  /** The combat scenario (the hit rate decides "after a miss"); missing: none. */
  scenario: Scenario | null = null,
): CalibView | null {
  const r = calibResult(ctx.data, state, weaponType, scenario);
  const p = r.print;
  if (!p || !state) return null;
  const total = p.subs.reduce((a, s) => a + s.weight, 0);
  const attack = p.attack
    ? {
        min: p.attack.min,
        max: p.attack.max,
        value: r.otherWeapon ? (state.attack ?? p.attack.max) : r.attack,
      }
    : null;
  const sub = p.subs.find((s) => s.id === state.sub);
  return {
    id: p.id,
    style: gameText(p.style, ctx.tr),
    name: gameText(p.name, ctx.tr),
    quality: p.quality,
    seasonal: p.group !== 101,
    icons: p.icon ? [p.icon] : [],
    rich: richView(ctx.rich, p.text, p.descValues, ctx.tr),
    otherWeapon: r.otherWeapon,
    attack,
    subs: p.subs.map((s) => subView(ctx, s, total)),
    sub: sub?.id ?? "",
    subValue: sub
      ? r.otherWeapon
        ? (state.subValue ?? sub.max)
        : r.subValue
      : 0,
    effects: r.effects.map((e) => ({
      ...e,
      setting: { ...e.setting },
      attrName: gameText(ctx.data.attrName(e.effect.attr), ctx.tr),
    })),
    kind: p.effect.kind,
  };
}

/** Name of a calibration for the comparison and the inventory ("" = none). */
export function calibName(
  ctx: CalibContext | null | undefined,
  state: Partial<CalibState> | undefined,
): string {
  const p = state?.print && ctx ? ctx.data.byId.get(state.print) : undefined;
  return p ? gameText(p.style, ctx!.tr) : "";
}
