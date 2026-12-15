/**
 * How the calculator counts each effect of a weapon's mechanics (its trait and its keyword), see
 * docs/research.md, "Weapon features in the calculator". Shared by the simulation plan (it follows
 * the trait's effects in the fight) and the weapon features panel (feature-view.ts). No Qwik code.
 */
import type { AttrEffect } from "../../lib/buff-effects";
import type { TreeSupport } from "../../lib/sim-tree";

/**
 * Where an effect of the trait buff's evaluation comes from: the trait's own trees, the keyword's
 * buffs (families 1100xxxxx–1119xxxxx), or a branch for another item (a weapon mod, an armor part,
 * another weapon's trait) in the keyword tree: it counts with that item.
 */
export type FeatureOrigin = "trait" | "keyword" | "item";

/**
 * "simulated": the trait's tree runs it (trigger, stacks, duration come from the fight);
 * "calculated": always on (a static value of the trait, a value of the keyword formula);
 * "undecided": the tree runs, but the branch is behind a check that the simulation cannot decide
 * (a kill, a state, a character value, a node it cannot run): it is no assumption with an uptime,
 * the run shows whether it fires (mostly never: not counted);
 * "text": not in the damage model (`reason`).
 */
export type FeatureMode = "simulated" | "calculated" | "undecided" | "text";

/** Why an effect is text only. */
export type FeatureReason =
  /** The attribute is outside the damage model (recoil, movement speed, temperature …). */
  | "notInModel"
  /** A change on the target that the damage model does not have (its DMG dealt). */
  | "onTarget"
  /** It needs an event buff (Overclock …). */
  | "event"
  /** It needs a buff that no item gives. */
  | "noItem"
  /** Conditional, and the trait has no logic tree that the simulation runs. */
  | "noTree";

export interface FeatureEffectClass {
  /** Key of the effect within the mechanic ("<buff:node>|<attr>", "#2" for a repeat). */
  key: string;
  origin: FeatureOrigin;
  mode: FeatureMode;
  reason?: FeatureReason;
  /** The simulation follows it (SimWatch): simulated and undecided effects of a tree that runs. */
  watch: boolean;
}

/**
 * Attributes outside the buckets that the simulation reads (hit parts of Shrapnel, the magazine,
 * draw and holster speed): a change of them in a tree that runs is simulated, not text.
 */
export const SIM_ATTRS = new Set([
  "tag_bullet_body_type_num_shrap",
  "weapon_magazine_size",
  "weapon_draw_speed_add_rate",
  "weapon_holster_speed_add_rate",
]);

/** Buffs of the keywords and their states (1101xxxxx … 1109xxxxx; melee Blunt DMG and Tearer 1110–1111). */
export const isKeywordFamily = (id: number): boolean =>
  id >= 110000000 && id < 112000000;

/** "buff:node" of the changes of an effect. */
export const featureSources = (e: AttrEffect): string[] =>
  e.sources ?? (e.source ? [e.source] : []);

const sourceBuff = (source: string): number =>
  Number(source.split(":")[0]) || 0;

/** An effect with a condition, a duration, stacks or a course (else: always on). */
export const isConditional = (e: AttrEffect): boolean =>
  e.conditions.length > 0 ||
  e.duration > 0 ||
  e.perStack !== 0 ||
  !!e.course?.length;

/** Keys of the effects of one evaluation, in order (equal source and attribute: "#2", "#3"). */
export function featureKeys(effects: AttrEffect[]): string[] {
  const seen = new Map<string, number>();
  return effects.map((e) => {
    const base = `${featureSources(e)[0] ?? "?"}|${e.attr}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

/** Key of a feature effect in SimView.featureInfo ("feat:main:352401000:19|keyword_proc_dam_add_rate_shrap"). */
export const featureInfoKey = (arm: string, key: string): string =>
  `feat:${arm}:${key}`;

/**
 * The class of every effect of a trait buff's evaluation (`effects`: BuffEvaluator.evaluate of the
 * trait buff, which also walks the keyword tree and its branches for other items).
 * `support`: the analysis of the trait's tree (null: the trait has no tree that the simulation runs).
 */
export function classifyFeatureEffects(
  effects: AttrEffect[],
  traitBuff: number,
  support: TreeSupport | null,
): FeatureEffectClass[] {
  const closure = new Set<number>(
    support ? support.buffs.map((k) => Number(k.split(":")[0])) : [traitBuff],
  );
  closure.add(traitBuff);
  const assumed = new Set(support?.assumed ?? []);
  const keys = featureKeys(effects);
  return effects.map((e, i) => {
    const key = keys[i];
    const srcs = featureSources(e);
    const keywordOwn =
      srcs.length > 0 && srcs.every((s) => isKeywordFamily(sourceBuff(s)));
    const ownOrigin: FeatureOrigin = keywordOwn ? "keyword" : "trait";
    // a branch for another item: a check of a buff that neither this trait nor the keyword gives,
    // or of another weapon's trait
    const foreign = e.conditions.some(
      (c) =>
        (c.id === "buff" &&
          !c.negate &&
          !!c.buffs?.length &&
          c.buffs.every((b) => !closure.has(b) && !isKeywordFamily(b))) ||
        (c.id === "weaponTrait" && !c.negate && !c.traits?.includes(traitBuff)),
    );
    // a branch for an event buff or a buff of no item: text only (a branch of the keyword tree
    // when it checks a buff of its own)
    if (e.unavailable)
      return {
        key,
        origin: foreign ? "keyword" : ownOrigin,
        mode: "text",
        reason: e.unavailable.event ? "event" : "noItem",
        watch: false,
      };
    if (foreign) return { key, origin: "item", mode: "text", watch: false };
    const inModel =
      (e.bucket !== "other" && (e.target === "self" || keywordOwn)) ||
      (SIM_ATTRS.has(e.attr) && e.target === "self");
    if (!inModel)
      return {
        key,
        origin: ownOrigin,
        mode: "text",
        reason:
          e.target === "enemy" && e.bucket !== "other"
            ? "onTarget"
            : "notInModel",
        watch: false,
      };
    // the keyword's own buffs: their values are part of the keyword formula of the calculator
    if (keywordOwn)
      return { key, origin: "keyword", mode: "calculated", watch: false };
    if (!support)
      return isConditional(e)
        ? { key, origin: "trait", mode: "text", reason: "noTree", watch: false }
        : { key, origin: "trait", mode: "calculated", watch: false };
    const decided =
      srcs.length > 0 &&
      srcs.every((s) => closure.has(sourceBuff(s)) && !assumed.has(s));
    if (!decided)
      return { key, origin: "trait", mode: "undecided", watch: true };
    return isConditional(e)
      ? { key, origin: "trait", mode: "simulated", watch: true }
      : { key, origin: "trait", mode: "calculated", watch: false };
  });
}
