/**
 * Cradle overrides in the calculator: view models with the game texts and evaluated effects,
 * and the bonuses that go into the damage model. The cradle state is in lib/builds.ts.
 * No Qwik code here, so the logic can be tested.
 */
import type { Scenario } from "../../lib/scenario";
import type { CradleState } from "../../lib/builds";
import {
  type CradleData,
  type CradleEffectInstance,
  type CradleList,
  cradleBonuses,
  cradleSourceKey,
  fitsWeapon,
} from "../../lib/cradle";
import { gameText, type Translate } from "../../lib/data";
import type { KeywordData } from "../../lib/keywords";
import { richPlain } from "../../lib/rich-text";
import { type BucketValue, sumBuckets } from "../../lib/mods";
import { customValue } from "./mod-view";
import {
  richLookup,
  richView,
  type RichLookup,
  type RichView,
} from "./rich-view";

export {
  defaultCradleState,
  restoreCradleState,
  type CradleState,
} from "../../lib/builds";

/** An override of the lists. */
export interface CradleItem {
  id: string;
  name: string;
  /** "ordinary", "season" or "core" (cradle_override_style_data.override_type). */
  styleType: string;
  /** Label of the game ("Season", a faction), may be empty. */
  styleLabel: string;
  icons: string[];
  /** The text without markup (for the search). */
  text: string;
  /** The text for display: numbers and keywords marked. */
  rich: RichView;
  kind: "auto" | "text";
  /** Two letters of the name, shown when the icon is missing ("BH" for Bounty Hunter): see uniqueInitials. */
  initials: string;
  search: string;
}

/** One unlock stage of a list: a row of icons under its heading. */
export interface CradleStageView {
  /** Heading of the game ("Unlock when your character reaches Lv. 15 or …"). */
  title: string;
  /** Character level of the stage (0 = from the start: the game shows no heading). */
  level: number;
  /** Override ids from left to right. */
  ids: string[];
}

/** The overrides of a scenario as the game lists them. */
export interface CradleListView {
  id: string;
  /** Override keys of the scenarios (season_no of the configs). */
  seasons: number[];
  /** Names of the scenarios, the most used first; variants are merged ("Manibus (Gravity Abyss)"). */
  scenarios: string[];
  /** Every scenario is also in a list that more season templates use: an earlier version. */
  earlier: boolean;
  /** How the cradle is unlocked in these scenarios (may say that it is not available). */
  unlock: string[];
  /** Slots that the game unlocks. */
  slots: number;
  stages: CradleStageView[];
  /** All override ids of the list. */
  ids: Set<string>;
}

/** Everything the panel needs from the game data (not serializable). */
export interface CradleContext {
  data: CradleData;
  tr: Translate | null;
  items: CradleItem[];
  byId: Map<string, CradleItem>;
  /** The lists of the scenarios, the default first. */
  lists: CradleListView[];
  rich: RichLookup;
}

const wordsOf = (name: string) =>
  name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => [...w]);

const isUpper = (w: string[]) => w[0] !== w[0].toLowerCase();

/**
 * Two letters for an override without an icon: the first letter of the name and the first
 * letter of the next word with a capital ("Meisterschaft mit leichten Waffen": "MW"), else of
 * the second word; a single word gives its first two letters.
 */
export function initials(name: string): string {
  const words = wordsOf(name);
  if (!words.length) return "?";
  const first = words[0];
  if (words.length === 1)
    return first[0].toUpperCase() + (first[1] ?? "").toLowerCase();
  const second = words.slice(1).find(isUpper) ?? words[1];
  return (first[0] + second[0]).toUpperCase();
}

/**
 * Letters for a list of names, different where the names allow it: "Meisterschaft mit
 * leichten Waffen" and "Meisterschaft mit schweren Waffen" get "MW" and "MS", not twice "MW".
 * The second letter comes from a later word (words with a capital first, then the longer ones),
 * for a single word from its later letters. The first name keeps the plain `initials`.
 */
export function uniqueInitials(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    const plain = initials(name);
    const words = wordsOf(name);
    const options = [plain];
    if (words.length > 1) {
      const rest = words
        .slice(1)
        .map((w, i) => ({ w, i }))
        .sort(
          (x, y) =>
            Number(isUpper(y.w)) - Number(isUpper(x.w)) ||
            y.w.length - x.w.length ||
            x.i - y.i,
        );
      for (const r of rest) options.push((words[0][0] + r.w[0]).toUpperCase());
    }
    for (const c of (words[0] ?? []).slice(1, 6))
      options.push((words[0][0] ?? "").toUpperCase() + c.toLowerCase());
    const pick = options.find((o) => !taken.has(o)) ?? plain;
    taken.add(pick);
    return pick;
  });
}

/** A name without its last bracket: "Manibus (Gravity Abyss)" -> "Manibus". */
const withoutVariant = (name: string) =>
  name.replace(/\s*[(（][^()（）]*[)）]\s*$/, "");

/** Scenario names of a list: variants count for their scenario, the most used first. */
function scenarioNames(list: CradleList, tr: Translate | null): string[] {
  const byKey = new Map<string, { name: string; n: number }>();
  for (const s of list.scenarios) {
    const name = gameText(s.name, tr).trim();
    if (!name) continue;
    const k = name.toLowerCase();
    const old = byKey.get(k);
    if (old) old.n += s.templates;
    else byKey.set(k, { name, n: s.templates });
  }
  for (const [k, v] of [...byKey]) {
    const base = byKey.get(withoutVariant(v.name).toLowerCase());
    if (!base || base === v) continue;
    base.n += v.n;
    byKey.delete(k);
  }
  return [...byKey.values()].sort((a, b) => b.n - a.n).map((x) => x.name);
}

export function cradleContext(
  data: CradleData,
  tr: Translate | null,
  keywords: KeywordData | null = null,
): CradleContext {
  const rich = richLookup(keywords, tr);
  const items: CradleItem[] = data.overrides.map((o) => {
    const name = gameText(o.name, tr);
    const view = richView(rich, o.text, o.descValues, tr);
    const text = richPlain(view.paragraphs).replace(/\s+/g, " ");
    return {
      id: o.id,
      name,
      styleType: o.styleType,
      styleLabel: gameText(o.styleLabel, tr),
      icons: o.icons,
      text,
      rich: view,
      kind: o.effect.kind,
      initials: initials(name),
      search: `${name} ${text}`.toLowerCase(),
    };
  });
  // letters of the placeholders: different for the overrides of a list (the default list first)
  const order = [
    ...new Set([
      ...data.lists.flatMap((l) => l.stages.flatMap((s) => s.overrides)),
      ...items.map((x) => x.id),
    ]),
  ];
  const itemOf = new Map(items.map((x) => [x.id, x]));
  const listed = order
    .map((id) => itemOf.get(id))
    .filter((x): x is CradleItem => !!x);
  uniqueInitials(listed.map((x) => x.name)).forEach(
    (letters, i) => (listed[i].initials = letters),
  );
  items.sort(
    (a, b) => a.name.localeCompare(b.name) || Number(a.id) - Number(b.id),
  );
  const seen = new Set<string>();
  const lists = data.lists.map((l): CradleListView => {
    const scenarios = scenarioNames(l, tr);
    const keys = scenarios.map((x) => x.toLowerCase());
    const earlier = keys.length > 0 && keys.every((k) => seen.has(k));
    for (const k of keys) seen.add(k);
    return {
      id: l.id,
      seasons: l.seasons,
      scenarios,
      earlier,
      unlock: l.unlock.map((u) => gameText(u, tr)).filter(Boolean),
      slots: l.slots,
      stages: l.stages.map((s) => ({
        title: gameText(s.text, tr),
        level: s.level,
        ids: s.overrides,
      })),
      ids: new Set(l.stages.flatMap((s) => s.overrides)),
    };
  });
  return {
    data,
    tr,
    items,
    byId: new Map(items.map((x) => [x.id, x])),
    lists,
    rich,
  };
}

/**
 * The list to show: the chosen one, else the list that has the most of the build's overrides
 * (the default list for an empty cradle or a tie).
 */
export function cradleListOf(
  ctx: CradleContext,
  slots: (string | null)[],
  chosen = "",
): CradleListView | null {
  const picked = chosen && ctx.lists.find((l) => l.id === chosen);
  if (picked) return picked;
  let best: CradleListView | null = null;
  let most = -1;
  for (const l of ctx.lists) {
    const n = slots.filter((id) => id && l.ids.has(id)).length;
    if (n > most) {
      best = l;
      most = n;
    }
  }
  return best;
}

/** Whether the cradle of a build counts (the switch of the panel; older builds: on). */
export const cradleOn = (state: CradleState): boolean => state.on !== false;

/** Slots that can be filled: the slots of the build, at most those the game unlocks. */
export const cradleLimit = (state: CradleState, slots = 0): number =>
  slots > 0 ? Math.min(slots, state.slots.length) : state.slots.length;

/** Take an override out of the cradle; its settings and own bonuses are dropped. */
export function unequipOverride(state: CradleState, id: string): void {
  state.slots.forEach((x, i) => {
    if (x === id) state.slots[i] = null;
  });
  const prefix = cradleSourceKey(id);
  for (const k of Object.keys(state.effects))
    if (k.startsWith(prefix + ":")) delete state.effects[k];
  delete state.custom[prefix];
}

/**
 * Click on an override: equip it in the first free slot, or unequip it. "full": no slot is
 * free (nothing changes).
 */
export function toggleOverride(
  state: CradleState,
  id: string,
  limit = state.slots.length,
): "equipped" | "unequipped" | "full" {
  if (state.slots.includes(id)) {
    unequipOverride(state, id);
    return "unequipped";
  }
  const free = state.slots.findIndex((x, i) => !x && i < limit);
  if (free < 0) return "full";
  state.slots[free] = id;
  return "equipped";
}

/** Empty all slots (with the settings and own bonuses of the overrides). */
export function clearCradle(state: CradleState): void {
  for (const id of state.slots) if (id) unequipOverride(state, id);
}

/** Whether an override does something with the build's weapon type (0 = no weapon: yes). */
export const overrideFits = (
  ctx: CradleContext,
  id: string,
  weaponType: number,
): boolean => {
  const o = ctx.data.byId.get(id);
  return !o || fitsWeapon(o, weaponType);
};

/** An effect of an override for display, with the name of the attribute. */
export interface CradleEffectView extends CradleEffectInstance {
  attrName: string;
}

export interface CradleSlotView {
  /** Slot index 0..7. */
  index: number;
  id: string;
  /** Buff of the override (for the simulation). */
  buffId: number;
  name: string;
  styleType: string;
  styleLabel: string;
  icons: string[];
  rich: RichView;
  kind: "auto" | "text";
  /** Instances of the effects (empty for a second override with the same buff). */
  effects: CradleEffectView[];
  /** Key of the source ("cradle:5014"): settings and own bonuses. */
  source: string;
  /** The same override or buff is in an earlier slot: this one does not count. */
  duplicate: boolean;
}

export interface CradleView {
  slots: (CradleSlotView | null)[];
  /** Bucket values of the effects (without own bonuses). */
  bonuses: BucketValue[];
}

/** View model of the cradle. `weaponType`: weapon_type of the build's weapon (0 = none). */
export function cradleView(
  ctx: CradleContext,
  state: CradleState,
  weaponType = 0,
  scenario: Scenario | null = null,
): CradleView {
  const calc = cradleBonuses(
    state.slots,
    ctx.data,
    state.effects,
    weaponType,
    scenario,
  );
  const slots = state.slots.map((id, index): CradleSlotView | null => {
    const o = id ? ctx.data.byId.get(id) : undefined;
    if (!o) return null;
    // the first slot with this override counts
    const first = state.slots.findIndex((x) => x === id) === index;
    const counts = first && calc.active.includes(o.id);
    return {
      index,
      id: o.id,
      buffId: o.buffId,
      name: gameText(o.name, ctx.tr),
      styleType: o.styleType,
      styleLabel: gameText(o.styleLabel, ctx.tr),
      icons: o.icons,
      rich: richView(ctx.rich, o.text, o.descValues, ctx.tr),
      kind: o.effect.kind,
      effects: counts
        ? calc.effects
            .filter((e) => e.overrideId === o.id)
            .map((e) => ({
              ...e,
              setting: { ...e.setting },
              attrName: gameText(ctx.data.attrName(e.effect.attr), ctx.tr),
            }))
        : [],
      source: cradleSourceKey(o.id),
      duplicate: !counts,
    };
  });
  return { slots, bonuses: calc.bonuses };
}

/** Result of the cradle for the damage calculation. */
export interface CradleResult {
  /** Bucket values (fractions) of all effects, the own bonuses included: give them to sumBuckets. */
  bonuses: BucketValue[];
  totals: ReturnType<typeof sumBuckets>;
}

export const emptyCradleResult = (): CradleResult => ({
  bonuses: [],
  totals: sumBuckets([]),
});

/** Bonuses of the effects, plus the own bonuses of the chosen overrides. Cradle off: none. */
export function cradleResult(
  view: CradleView,
  state: CradleState,
): CradleResult {
  if (!cradleOn(state)) return emptyCradleResult();
  const bonuses = [...view.bonuses];
  const active = new Set(
    view.slots.filter((s) => s && !s.duplicate).map((s) => s!.source),
  );
  for (const key in state.custom) {
    if (!active.has(key)) continue;
    for (const c of state.custom[key])
      bonuses.push({ bucket: c.bucket, attr: "custom", value: customValue(c) });
  }
  return { bonuses, totals: sumBuckets(bonuses) };
}

/**
 * The cradle for the calculation: view and result of a state. Cradle off: no override and no
 * bonus (the result, the simulation and the comparison all read the cradle from here).
 */
export function computeCradle(
  ctx: CradleContext,
  state: CradleState,
  weaponType = 0,
  scenario: Scenario | null = null,
): { view: CradleView; result: CradleResult } {
  if (!cradleOn(state))
    return {
      view: { slots: state.slots.map(() => null), bonuses: [] },
      result: emptyCradleResult(),
    };
  const view = cradleView(ctx, state, weaponType, scenario);
  return { view, result: cradleResult(view, state) };
}

/** Names of the chosen overrides (for the comparison). */
export const cradleNames = (view: CradleView): string[] =>
  view.slots
    .filter((s): s is CradleSlotView => !!s && !s.duplicate)
    .map((s) => s.name);
