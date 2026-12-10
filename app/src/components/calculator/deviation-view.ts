/**
 * The combat deviation in the calculator: view models with the game texts (numbers of the chosen
 * Skill Rating), the evaluated effects and the bonuses that go into the damage model: buckets on
 * the player, changes of the target's numbers, and the deviation's own hits. The deviation state
 * is in lib/builds.ts. No Qwik code here, so the logic can be tested.
 */
import type { AttrEffect } from "../../lib/buff-effects";
import type { DeviationState } from "../../lib/builds";
import { gameText, localize, type Translate } from "../../lib/data";
import {
  DEVIATION_SOURCE,
  deviationBonuses,
  formulaValue,
  inheritFactor,
  inModel,
  MAX_TRAITS,
  OWN_KEY,
  OWN_ATTACK_TYPES,
  skillAttrEffect,
  skillKey,
  traitSourceKey,
  validTraits,
  type CombatDeviation,
  type DeviationData,
  type DeviationEffectInstance,
  type DeviationOwnDamage,
  type DeviationRole,
  type TargetDelta,
} from "../../lib/deviations";
import type { KeywordData } from "../../lib/keywords";
import { sumBuckets, type BucketValue } from "../../lib/mods";
import { richPlain } from "../../lib/rich-text";
import { customValue } from "./mod-view";
import {
  richLookup,
  richView,
  type RichLookup,
  type RichView,
} from "./rich-view";

export {
  defaultDeviationState,
  restoreDeviationState,
  type DeviationState,
} from "../../lib/builds";

/** A deviation of the picker. */
export interface DeviationItem {
  id: string;
  name: string;
  icons: string[];
  roles: DeviationRole[];
  /** The calculator reads an effect of it (skill effect or own damage). */
  kind: "auto" | "text";
  /** Name of the automatic attack and its text at the highest rating (plain, for the search and the list). */
  skillName: string;
  text: string;
  search: string;
}

/** A trait of the picker. */
export interface DeviationTraitItem {
  id: string;
  name: string;
  typeName: string;
  type: number;
  group: number;
  quality: number;
  only: string | null;
  text: string;
  rich: RichView;
  kind: "auto" | "text";
}

/** Everything the panel needs from the game data (not serializable). */
export interface DeviationContext {
  data: DeviationData;
  tr: Translate | null;
  items: DeviationItem[];
  byId: Map<string, DeviationItem>;
  traits: DeviationTraitItem[];
  traitById: Map<string, DeviationTraitItem>;
  rich: RichLookup;
}

/** A number of the text: up to 2 decimals. */
const shown = (x: number) =>
  Number.isFinite(x) ? String(Math.round(x * 100) / 100) : "?";

/**
 * The text of the automatic attack with the numbers of a rating: "{0}" … are the formulas of
 * normal_skill_val_desc, marked as numbers (#[k=b4]…#l) for the display.
 */
export function skillText(
  d: CombatDeviation,
  rating: number,
  tr: Translate | null,
): string {
  return filledText(d.normal.text, d.normal.values, rating, tr);
}

/** A text with "{0}" … filled with the formulas at a rating (numbers marked for the display). */
export function filledText(
  text: CombatDeviation["normal"]["text"],
  values: string[],
  rating: number,
  tr: Translate | null,
): string {
  const raw = String(localize(text, tr));
  return raw.replace(/\{(\d+)\}/g, (_, i: string) => {
    const f = values[Number(i)];
    return f === undefined ? "?" : `#[k=b4]${shown(formulaValue(f, rating))}#l`;
  });
}

export function deviationContext(
  data: DeviationData,
  tr: Translate | null,
  keywords: KeywordData | null = null,
): DeviationContext {
  const rich = richLookup(keywords, tr);
  const items: DeviationItem[] = data.list.map((d) => {
    const name = gameText(d.name, tr);
    const skillName = gameText(d.normal.name, tr);
    const text = richPlain(
      richView(rich, skillText(d, 5, tr), [], tr).paragraphs,
    ).replace(/\s+/g, " ");
    const auto =
      d.skill.some((s, i) => inModel(skillAttrEffect(s, 5, i))) ||
      (d.inherit.length > 0 &&
        d.attacks.some(
          (a) => a.multiplier > 0 && OWN_ATTACK_TYPES.includes(a.attackType),
        ));
    return {
      id: d.id,
      name,
      icons: d.icons,
      roles: d.roles,
      kind: auto ? "auto" : "text",
      skillName,
      text,
      search: `${name} ${skillName} ${text}`.toLowerCase(),
    };
  });
  items.sort(
    (a, b) => a.name.localeCompare(b.name) || Number(a.id) - Number(b.id),
  );
  const traits: DeviationTraitItem[] = data.traits.map((t) => {
    const view = richView(rich, t.text, [], tr);
    return {
      id: t.id,
      name: gameText(t.name, tr),
      typeName: gameText(t.typeName, tr),
      type: t.type,
      group: t.group,
      quality: t.quality,
      only: t.only,
      text: richPlain(view.paragraphs).replace(/\s+/g, " "),
      rich: view,
      kind: t.effect.kind,
    };
  });
  return {
    data,
    tr,
    items,
    byId: new Map(items.map((x) => [x.id, x])),
    traits,
    traitById: new Map(traits.map((x) => [x.id, x])),
    rich,
  };
}

/** Whether the deviation of a build counts (switch on and a deviation chosen). */
export const deviationOn = (state: DeviationState | undefined): boolean =>
  !!state?.on && !!state.id;

/** Traits that the picker offers for a deviation: the general ones and its own. */
export function traitsFor(
  ctx: DeviationContext,
  id: string | null,
): DeviationTraitItem[] {
  return ctx.traits.filter((t) => !t.only || t.only === id);
}

/**
 * Choose a deviation: switch on. Another deviation is another creature of the game: its traits,
 * settings and own bonuses start empty (the inventory brings its own traits).
 */
export function chooseDeviation(
  ctx: DeviationContext | null,
  state: DeviationState,
  id: string,
): void {
  if (state.id !== id) {
    state.effects = {};
    state.custom = {};
    state.traits = [];
  }
  state.id = id;
  state.on = true;
  if (ctx) state.traits = validTraits(ctx.data, id, state.traits);
}

/** Take the deviation out of the build (with its settings, traits and own bonuses). */
export function clearDeviation(state: DeviationState): void {
  state.id = null;
  state.on = false;
  state.traits = [];
  state.effects = {};
  state.custom = {};
}

/**
 * Click on a trait: add it (a trait of the same mutex group is replaced), or take it off.
 * "full": MAX_TRAITS are chosen (nothing changes).
 */
export function toggleTrait(
  ctx: DeviationContext,
  state: DeviationState,
  id: string,
): "added" | "removed" | "full" {
  const prefix = traitSourceKey(id);
  if (state.traits.includes(id)) {
    state.traits = state.traits.filter((x) => x !== id);
    for (const k of Object.keys(state.effects))
      if (k.startsWith(prefix + ":")) delete state.effects[k];
    delete state.custom[prefix];
    return "removed";
  }
  const t = ctx.data.traitById.get(id);
  if (!t) return "full";
  const same = state.traits.find(
    (x) => ctx.data.traitById.get(x)?.group === t.group,
  );
  const rest = state.traits.filter((x) => x !== same);
  if (rest.length >= MAX_TRAITS) return "full";
  state.traits = [...rest, id];
  return "added";
}

/** An effect of the deviation for display. */
export interface DeviationEffectView extends DeviationEffectInstance {
  attrName: string;
}

/** A chosen trait for display. */
export interface DeviationTraitView {
  id: string;
  name: string;
  typeName: string;
  rich: RichView;
  kind: "auto" | "text";
  effects: DeviationEffectView[];
  /** Key of the source ("deviation:trait:300010"): own bonuses. */
  source: string;
}

/** The chosen deviation for display (plain data). */
export interface DeviationView {
  id: string;
  name: string;
  icons: string[];
  roles: DeviationRole[];
  rating: number;
  level: number;
  /** The automatic attack: name, text with the numbers of the rating. */
  skillName: string;
  skillRich: RichView;
  /** The command skill (text only). */
  controlName: string;
  controlRich: RichView;
  /** The player's battle skill and ultimate with this deviation (text only, numbers of the rating). */
  playerSkills: { kind: "battle" | "ultimate"; name: string; rich: RichView }[];
  /** Effects of the automatic attack. */
  effects: DeviationEffectView[];
  /** The text has rated values that the calculator cannot assign to an attribute. */
  textOnly: boolean;
  traits: DeviationTraitView[];
  /** The own hits with their setting (null: off, or the calculator cannot read them). */
  own: DeviationOwnDamage | null;
  /** The own hits without the setting (null: the calculator cannot read them). */
  ownFull: DeviationOwnDamage | null;
  /** Attack per Psi Intensity of the level (0: unknown) and the attack factor of the hit. */
  inherit: number;
  /** The deviation has own hits that the calculator cannot read. */
  attacksUnread: boolean;
  /** Key of the source of the skill's own bonuses ("deviation:skill"). */
  source: string;
}

export interface DeviationResult {
  /** Bucket values on the player (effects and own bonuses): give them to sumBuckets. */
  bonuses: BucketValue[];
  totals: ReturnType<typeof sumBuckets>;
  /** Changes of the target's numbers. */
  target: TargetDelta;
  /** The deviation's own hits (null: none or not readable). */
  own: DeviationOwnDamage | null;
}

export const emptyDeviationResult = (): DeviationResult => ({
  bonuses: [],
  totals: sumBuckets([]),
  target: {},
  own: null,
});

/** Source key of the skill's own bonuses. */
export const SKILL_SOURCE = `${DEVIATION_SOURCE}:skill`;

/** View model of the chosen deviation (null: none, or unknown). */
export function deviationView(
  ctx: DeviationContext,
  state: DeviationState,
): DeviationView | null {
  const d = state.id ? ctx.data.byId.get(state.id) : undefined;
  if (!d) return null;
  const calc = deviationBonuses(ctx.data, state);
  const withName = (e: DeviationEffectInstance): DeviationEffectView => ({
    ...e,
    setting: { ...e.setting },
    attrName: gameText(ctx.data.attrName(e.effect.attr), ctx.tr),
  });
  const rating = Math.min(5, Math.max(1, Math.round(state.rating) || 5));
  const rest = { ...state.effects };
  delete rest[OWN_KEY];
  const ownFull = deviationBonuses(ctx.data, { ...state, effects: rest }).own;
  return {
    id: d.id,
    name: gameText(d.name, ctx.tr),
    icons: d.icons,
    roles: d.roles,
    rating,
    level: state.level,
    skillName: gameText(d.normal.name, ctx.tr),
    skillRich: richView(ctx.rich, skillText(d, rating, ctx.tr), [], ctx.tr),
    controlName: gameText(d.control.name, ctx.tr),
    controlRich: richView(ctx.rich, d.control.text, [], ctx.tr),
    playerSkills: d.skills.map((x) => ({
      kind: x.kind,
      name: gameText(x.name, ctx.tr),
      rich: richView(
        ctx.rich,
        filledText(x.text, x.values, rating, ctx.tr),
        [],
        ctx.tr,
      ),
    })),
    effects: calc.effects.filter((e) => e.owner === "skill").map(withName),
    textOnly: d.textOnly,
    traits: calc.traits.map((id) => {
      const t = ctx.traitById.get(id);
      return {
        id,
        name: t?.name ?? id,
        typeName: t?.typeName ?? "",
        rich: t?.rich ?? { paragraphs: [], tips: {} },
        kind: t?.kind ?? "text",
        effects: calc.effects.filter((e) => e.owner === id).map(withName),
        source: traitSourceKey(id),
      };
    }),
    own: calc.own,
    ownFull,
    inherit: inheritFactor(d, state.level),
    attacksUnread: d.attacks.length > 0 && !ownFull,
    source: SKILL_SOURCE,
  };
}

/**
 * The deviation for the calculation: view and result of a state. Off or none: no bonus, no
 * change of the target and no own hits (the result, the simulation and the comparison all read
 * the deviation from here).
 */
export function computeDeviation(
  ctx: DeviationContext,
  state: DeviationState | undefined,
): { view: DeviationView | null; result: DeviationResult } {
  if (!state || !deviationOn(state))
    return { view: null, result: emptyDeviationResult() };
  const view = deviationView(ctx, state);
  if (!view) return { view: null, result: emptyDeviationResult() };
  const calc = deviationBonuses(ctx.data, state);
  const bonuses = [...calc.bonuses];
  const sources = new Set([SKILL_SOURCE, ...view.traits.map((t) => t.source)]);
  for (const key in state.custom) {
    if (!sources.has(key)) continue;
    for (const c of state.custom[key])
      bonuses.push({ bucket: c.bucket, attr: "custom", value: customValue(c) });
  }
  return {
    view,
    result: {
      bonuses,
      totals: sumBuckets(bonuses),
      target: calc.target,
      own: calc.own,
    },
  };
}

/** Name of the deviation of a build (also when it is off), "" for none. */
export function deviationName(
  ctx: DeviationContext,
  state: DeviationState | undefined,
): string {
  return (state?.id && ctx.byId.get(state.id)?.name) || "";
}

/** The effects of a view: skill and traits (for the simulation's modes). */
export const allEffects = (v: DeviationView | null): DeviationEffectView[] =>
  v ? [...v.effects, ...v.traits.flatMap((t) => t.effects)] : [];

/** An effect is conditional (uptime control): a condition, a duration, stacks or a course. */
export const isConditional = (e: AttrEffect): boolean =>
  e.conditions.length > 0 ||
  e.duration > 0 ||
  e.perStack !== 0 ||
  !!e.course?.length;

export { OWN_KEY, skillKey };
