/**
 * The combat deviation in the calculator: view models with the game texts (numbers of the chosen
 * Skill Rating), the evaluated effects and the bonuses that go into the damage model: buckets on
 * the player, changes of the target's numbers, and the deviation's own hits. The deviation state
 * is in lib/builds.ts. No Qwik code here, so the logic can be tested.
 */
import type { Scenario } from "../../lib/scenario";
import {
  defaultSetting,
  effectValue,
  type AttrEffect,
} from "../../lib/buff-effects";
import type { DeviationState } from "../../lib/builds";
import { gameText, localize, type Translate } from "../../lib/data";
import {
  DEVIATION_SOURCE,
  deviationBonuses,
  formulaValue,
  inheritFactor,
  cooldownFactor,
  deviationModeOf,
  gameScenarioOf,
  inModel,
  MAX_TRAITS,
  targetKeyOf,
  OWN_KEY,
  OWN_ATTACK_TYPES,
  skillAttrEffect,
  skillKey,
  traitSourceKey,
  validTraits,
  type CombatDeviation,
  type DeviationData,
  type DeviationEffectInstance,
  type DeviationMode,
  type DeviationOwnDamage,
  type DeviationRole,
  type TargetDelta,
  type TargetDeltaKey,
} from "../../lib/deviations";
import type { KeywordData } from "../../lib/keywords";
import { sumBuckets, type BucketValue } from "../../lib/mods";
import type { SimSkill } from "../../lib/simulation";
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
  /** The calculator reads an effect of it (battle skill and ultimate; without them: skill effect or own damage). */
  kind: "auto" | "text";
  /**
   * Names of the battle skill and the ultimate and their texts at the highest rating (plain, for the
   * search and the list); a deviation without them: its automatic attack.
   */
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
  /** Its tree gives or takes Deviant Power (the simulation runs it with an ultimate). */
  power: boolean;
}

/** A game scenario for the select of the combat scenario (plain data). */
export interface GameScenarioOption {
  /** Script mark (the value of ScenarioState.game). */
  id: number;
  name: string;
  /** The player casts the deviation's skills (else it fights on its own). */
  skills: boolean;
}

/** Everything the panel needs from the game data (not serializable). */
export interface DeviationContext {
  data: DeviationData;
  /** The game scenarios (by script mark), for the combat scenario. */
  games: GameScenarioOption[];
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
  const plain = (raw: string) =>
    richPlain(richView(rich, raw, [], tr).paragraphs).replace(/\s+/g, " ");
  const items: DeviationItem[] = data.list.map((d) => {
    const name = gameText(d.name, tr);
    // the list shows what the player uses in the current game: battle skill and ultimate
    const skills = d.skills.length > 0;
    const skillName = skills
      ? d.skills.map((x) => gameText(x.name, tr)).join(" · ")
      : gameText(d.normal.name, tr);
    const text = skills
      ? d.skills
          .map((x) => plain(filledText(x.text, x.values, 5, tr)))
          .join(" ")
      : plain(skillText(d, 5, tr));
    const auto = skills
      ? d.skillRoles.some((r) => r !== "support")
      : d.skill.some((s, i) => inModel(skillAttrEffect(s, 5, i))) ||
        (d.inherit.length > 0 &&
          d.attacks.some(
            (a) => a.multiplier > 0 && OWN_ATTACK_TYPES.includes(a.attackType),
          ));
    return {
      id: d.id,
      name,
      icons: d.icons,
      roles: skills ? d.skillRoles : d.roles,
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
      power: !!t.power,
    };
  });
  return {
    data,
    games: (data.scenarios ?? []).map((x) => ({
      id: x.id,
      name: gameText(x.name, tr),
      skills: x.skills,
    })),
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
    // a new deviation: its battle skill and ultimate are used (older builds keep them off)
    state.skills = {
      battle: { use: true, timing: state.skills?.battle.timing ?? "auto" },
      ultimate: { use: true, timing: state.skills?.ultimate.timing ?? "auto" },
    };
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

/** A battle skill or ultimate for display (plain data). */
export interface DeviationSkillView {
  kind: "battle" | "ultimate";
  name: string;
  /** Name of the kind in the game's key settings and its default key ("" if unknown). */
  label: string;
  defaultKey: string;
  rich: RichView;
  use: boolean;
  timing: string;
  /** Cooldown at Activity 5 and with the build's Activity Rating (0: none); uses before the cooldown. */
  cd: number;
  cdUsed: number;
  charges: number;
  /** Needs a full Deviant Power bar. */
  energy: boolean;
  /** Seconds without shooting, buff duration, hits and attack per point of Psi Intensity at the rating. */
  busy: number;
  duration: number;
  hits: number;
  perPsi: number;
  attackType: number;
  refill: number;
  /** The simulation counts parts of it: a list of the effects on the player and the target. */
  effects: DeviationEffectView[];
  /** Parts the calculator cannot read (summons, areas, other nodes). */
  partial: boolean;
  /** How the simulation counts it ("sim", "assumed", "text") and the keys of its assumptions or reasons. */
  status: "sim" | "assumed" | "text";
  notes: string[];
  /** Seconds after the cast at which the weapon is drawn again (the weapon switch state); null: never. */
  redraw: number | null;
  /** The groups of hits at the rating (the first one is `hits` / `perPsi` above). */
  groups: DeviationHitGroupView[];
}

/** A group of hits of a skill for display (at the build's rating). */
export interface DeviationHitGroupView {
  count: number;
  perPsi: number;
  attackType: number;
  /** Seconds between repeats and their number (0: once). */
  every: number;
  ticks: number;
  /** Metres around the player (0: any). */
  range: number;
  /** From a summon of the skill. */
  summon: boolean;
  /** A field that moves away from the player. */
  zone: boolean;
  /** Debuffs on the target: the number of the target, the change (negative: more damage), seconds. */
  debuffs: {
    key: TargetDeltaKey;
    value: number;
    duration: number;
    conditional: boolean;
  }[];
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
  /** Its tree gives or takes Deviant Power. */
  power: boolean;
}

/** The chosen deviation for display (plain data). */
export interface DeviationView {
  id: string;
  name: string;
  icons: string[];
  roles: DeviationRole[];
  rating: number;
  level: number;
  /**
   * How it fights in the build's game scenario: "skills" (battle skill and ultimate; no automatic
   * attack, own hits or command skill) or "summon" (at the player's side on its own; no skills).
   */
  mode: DeviationMode;
  /** Name of the game scenario ("" without scenario data) and whether it is RaidZone with other skills. */
  gameName: string;
  raidZoneOther: boolean;
  /** The automatic attack: name, text with the numbers of the rating. */
  skillName: string;
  skillRich: RichView;
  /** The command skill (text only). */
  controlName: string;
  controlRich: RichView;
  /** Activity Rating (balance_degree 1–5): the cooldowns. */
  activity: number;
  /** The player's battle skill and ultimate with this deviation (numbers of the rating and activity). */
  playerSkills: DeviationSkillView[];
  /** Deviant Power per second (the deviation's value) and the value in use. */
  powerRegen: number;
  powerUsed: number;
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
  /** The skills that the player casts in the simulation (see lib/simulation.ts SimSkill). */
  skills: SimSkill[];
  /** Bucket values on the player (effects and own bonuses): give them to sumBuckets. */
  bonuses: BucketValue[];
  totals: ReturnType<typeof sumBuckets>;
  /** Changes of the target's numbers. */
  target: TargetDelta;
  /** The deviation's own hits (null: none or not readable). */
  own: DeviationOwnDamage | null;
}

export const emptyDeviationResult = (): DeviationResult => ({
  skills: [],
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
  scenario: Scenario | null = null,
): DeviationView | null {
  const d = state.id ? ctx.data.byId.get(state.id) : undefined;
  if (!d) return null;
  const calc = deviationBonuses(ctx.data, state, scenario);
  const withName = (e: DeviationEffectInstance): DeviationEffectView => ({
    ...e,
    setting: { ...e.setting },
    attrName: gameText(ctx.data.attrName(e.effect.attr), ctx.tr),
  });
  const rating = Math.min(5, Math.max(1, Math.round(state.rating) || 5));
  const rest = { ...state.effects };
  delete rest[OWN_KEY];
  const ownFull = deviationBonuses(
    ctx.data,
    { ...state, effects: rest },
    scenario,
  ).own;
  const mode = deviationModeOf(ctx.data, d, scenario?.game);
  const game = gameScenarioOf(ctx.data, scenario?.game);
  const skills = mode === "skills" ? d.skills : [];
  return {
    id: d.id,
    name: gameText(d.name, ctx.tr),
    icons: d.icons,
    roles: mode === "skills" ? d.skillRoles : d.roles,
    rating,
    level: state.level,
    mode,
    gameName: game ? gameText(game.name, ctx.tr) : "",
    raidZoneOther: mode === "skills" && !!game?.raidZone && d.raidZoneSkills,
    skillName: gameText(d.normal.name, ctx.tr),
    skillRich: richView(ctx.rich, skillText(d, rating, ctx.tr), [], ctx.tr),
    controlName: gameText(d.control.name, ctx.tr),
    controlRich: richView(ctx.rich, d.control.text, [], ctx.tr),
    activity: Math.min(5, Math.max(1, Math.round(state.activity ?? 5) || 5)),
    playerSkills: skills.map((x): DeviationSkillView => {
      const set = state.skills?.[x.kind];
      const effects = (x.effects[rating - 1] ?? []).map(
        (effect, i): DeviationEffectView => {
          const tk =
            effect.target === "enemy" ? targetKeyOf(effect.attr) : null;
          const model =
            effect.attr === "non_weak_convert_to_weak_rate" || inModel(effect);
          return {
            key: `${DEVIATION_SOURCE}:${x.kind}:${i}`,
            owner: x.kind,
            effect,
            setting: { on: true, stacks: effect.maxStacks, uptime: 1 },
            inModel: model,
            targetKey: tk,
            value: effectValue(effect, defaultSetting(effect)),
            attrName: gameText(ctx.data.attrName(effect.attr), ctx.tr),
          };
        },
      );
      return {
        kind: x.kind,
        name: gameText(x.name, ctx.tr),
        label: gameText(x.label, ctx.tr),
        defaultKey: x.defaultKey,
        rich: richView(
          ctx.rich,
          filledText(x.text, x.values, rating, ctx.tr),
          [],
          ctx.tr,
        ),
        use: !!set?.use,
        timing: set?.timing ?? "auto",
        cd: x.energy ? 0 : x.cd,
        cdUsed: x.energy ? 0 : x.cd / cooldownFactor(state.activity ?? 5),
        charges: x.charges,
        energy: x.energy,
        busy: x.busy,
        duration: x.duration,
        hits: x.hits?.count ?? 0,
        perPsi: x.hits?.perPsi[rating - 1] ?? 0,
        attackType: x.hits?.attackType ?? 0,
        refill: x.refill,
        effects,
        partial: x.partial,
        status: x.status ?? "sim",
        notes: [...(x.notes ?? [])],
        redraw: x.redraw ?? null,
        groups: [...(x.hits ? [x.hits] : []), ...(x.moreHits ?? [])].map(
          (h): DeviationHitGroupView => ({
            count: h.count,
            perPsi: h.perPsi[rating - 1] ?? 0,
            attackType: h.attackType,
            every: h.every && (h.ticks ?? 1) > 1 ? h.every : 0,
            ticks: h.every && (h.ticks ?? 1) > 1 ? (h.ticks ?? 1) : 0,
            range: h.range ?? 0,
            summon: !!h.summon,
            zone: !!h.zone,
            debuffs: (h.debuffs ?? []).flatMap((d) =>
              (d.effects[rating - 1] ?? []).flatMap((e) => {
                const key = targetKeyOf(e.attr);
                return key
                  ? [
                      {
                        key,
                        value: e.value,
                        duration: d.duration,
                        conditional: !!d.ifPlayerBuff,
                      },
                    ]
                  : [];
              }),
            ),
          }),
        ),
      };
    }),
    powerRegen: d.powerRegen,
    powerUsed: (() => {
      const typed = Number.parseFloat((state.power ?? "").replace(",", "."));
      return Number.isFinite(typed) && typed >= 0 ? typed : d.powerRegen;
    })(),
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
        power: !!t?.power,
      };
    }),
    own: calc.own,
    ownFull,
    inherit: inheritFactor(d, state.level),
    attacksUnread: mode === "summon" && d.attacks.length > 0 && !ownFull,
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
  scenario: Scenario | null = null,
): { view: DeviationView | null; result: DeviationResult } {
  if (!state || !deviationOn(state))
    return { view: null, result: emptyDeviationResult() };
  const view = deviationView(ctx, state, scenario);
  if (!view) return { view: null, result: emptyDeviationResult() };
  const calc = deviationBonuses(ctx.data, state, scenario);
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
      skills: calc.skills,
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
