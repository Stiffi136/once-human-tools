/**
 * Cradle overrides: up to 8 effects the player chooses in the cradle. Each override is a buff;
 * the calculator reads its effects like the mod and armor effects. See docs/research.md,
 * section "Cradle".
 *
 * Table chain:
 *   cradle_override_config_new_data[cfg]  -> season_no (the override key of the scenarios),
 *                                            override_unlock_lst (5 unlock stages, each with the
 *                                            override numbers in the order of the game),
 *                                            override_unlock_text (heading of each stage),
 *                                            unlock_params (level of each stage),
 *                                            init_unlock_slot_num (1) + slot_unlock_conditions
 *                                            (7 more slots = 8), pre_unlock_text
 *   client/season_template_data[template] -> override_key = season_no of the config
 *   season_script_data[template]          -> script_name (name of the scenario)
 *   cradle_override_entry_data[no]        -> name, buff_id, style_no, key_word_no, icon_path, desc +
 *                                            desc_replace (text with the real numbers, older entries)
 *   client/cradle_override_style_data     -> override_type ("ordinary", "season", "core"), label
 *   buff_level_data["(buff, 1)"]          -> buff_desc + desc_value (text of the newer entries)
 *   buff/buff_data, logic trees           -> effects (BuffEvaluator)
 *
 * Only overrides that a config offers are listed (87 of 170 entries in svn 2464723; the rest
 * are old or test entries). A scenario offers 20 or 25 of them: configs with the same stages are
 * one list (`CradleData.lists`, 7 lists from 14 configs in svn 2464723).
 */
import type { Value } from "./bindict";
import {
  type AttrEffect,
  type BuffEffect,
  BuffEvaluator,
  type EffectSetting,
  dedupeAlternatives,
  defaultSetting,
  effectValue,
  weaponTypeOk,
} from "./buff-effects";
import type { Scenario } from "./scenario";
import type { BucketValue } from "./mods";
import type { GameText, GetTable } from "./weapons";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

/** Slots of the cradle (1 at the start, 7 unlocked in the game). */
export const CRADLE_SLOT_COUNT = 8;

export interface CradleOverride {
  /** cradle_override_entry_data key. */
  id: string;
  name: GameText;
  buffId: number;
  /** style_no and its kind (cradle_override_style_data.override_type: ordinary, season, core). */
  style: number;
  styleType: string;
  /** Label of the style in the game ("Season", a faction), may be empty. */
  styleLabel: GameText;
  /** Keyword of a core override (key_word_no, e.g. 301 Burn), 0 = none. */
  keyword: number;
  icons: string[];
  /** Text template and its values (desc + desc_replace, else the buff description). */
  text: GameText;
  descValues: string[];
  effect: BuffEffect;
  /** Scenarios (season_no of the configs) that offer the override. */
  seasons: number[];
}

/** One unlock stage of a list: a row of the game's override page. */
export interface CradleStage {
  /** Heading of the stage in the game ("Unlock when your character reaches Lv. 15 or …"). */
  text: GameText;
  /** Character level that unlocks the stage (unlock_params, 0 = from the start). */
  level: number;
  /** Override ids in the order of the game. */
  overrides: string[];
}

/** A scenario of a list with the number of its season templates. */
export interface CradleScenario {
  name: GameText;
  templates: number;
}

/**
 * The overrides that a scenario offers, as the game shows them: stages from top to bottom, the
 * overrides of a stage from left to right. Configs with the same stages are one list.
 */
export interface CradleList {
  /** Key of the first config of the list ("13"). */
  id: string;
  /** Config keys and their override keys (season_no), ascending. */
  configs: string[];
  seasons: number[];
  stages: CradleStage[];
  /** Slots that the game unlocks (init_unlock_slot_num + slot_unlock_conditions). */
  slots: number;
  /** Scenarios whose season templates use the list, most templates first (empty: no scenario uses it). */
  scenarios: CradleScenario[];
  /** Number of season templates that use the list. */
  templates: number;
  /** How the cradle is unlocked in these scenarios (pre_unlock_text of the configs in use). */
  unlock: GameText[];
}

export interface CradleData {
  overrides: CradleOverride[];
  byId: Map<string, CradleOverride>;
  /** The lists of the scenarios; the first is the default (used by the most season templates). */
  lists: CradleList[];
  /** Display name of a character attribute (char_property_data attr_chs_name). */
  attrName(attr: string): GameText;
}

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));

/** The untranslated text of a game text (the key of a lan_translate call without its id). */
function rawText(v: Value | undefined): string {
  if (typeof v === "string") return v;
  const s = v && typeof v === "object" && !Array.isArray(v) ? (v as Row).args : undefined;
  const t = Array.isArray(s) ? (s[0] as Value[] | undefined)?.[0] : undefined;
  return typeof t === "string" ? t.split("_$S@")[0] : "";
}

/**
 * The lists of the scenarios. Configs with the same stages (numbers and levels) are one list.
 * The scenario names come from the season templates: season_template_data.override_key is the
 * season_no of a config, season_script_data has the name of the template's scenario.
 * Order: the list that the most season templates use first, lists without a scenario last.
 */
export function cradleLists(configs: Table, templates: Table, scripts: Table, known: (id: string) => boolean): CradleList[] {
  // scenario names per override key
  const scenariosOf = new Map<number, Map<string, CradleScenario>>();
  for (const k in templates) {
    const key = num(templates[k]?.override_key);
    const name = scripts[k]?.script_name as GameText | undefined;
    if (!key || name === undefined) continue;
    const raw = rawText(name as Value);
    if (!raw) continue;
    let m = scenariosOf.get(key);
    if (!m) scenariosOf.set(key, (m = new Map()));
    const s = m.get(raw);
    if (s) s.templates++;
    else m.set(raw, { name, templates: 1 });
  }

  const bySignature = new Map<string, CradleList>();
  const keys = Object.keys(configs)
    .filter((k) => Array.isArray(configs[k]?.override_unlock_lst))
    .sort((a, b) => Number(a) - Number(b));
  for (const k of keys) {
    const c = configs[k];
    const texts = Array.isArray(c.override_unlock_text) ? (c.override_unlock_text as Value[]) : [];
    const levels = Array.isArray(c.unlock_params) ? (c.unlock_params as Value[]) : [];
    const stages: CradleStage[] = (c.override_unlock_lst as Value[][]).map((l, i) => ({
      text: (texts[i] as GameText | undefined) ?? "",
      level: num(levels[i]),
      overrides: (Array.isArray(l) ? l : []).map(str).filter(known),
    }));
    const signature = JSON.stringify(stages.map((s) => [s.level, s.overrides]));
    let list = bySignature.get(signature);
    if (!list) {
      const more = c.slot_unlock_conditions;
      list = {
        id: k,
        configs: [],
        seasons: [],
        stages,
        slots:
          num(c.init_unlock_slot_num, 1) +
          (more && typeof more === "object" && !Array.isArray(more) ? Object.keys(more).length : 0),
        scenarios: [],
        templates: 0,
        unlock: [],
      };
      bySignature.set(signature, list);
    }
    list.configs.push(k);
    const season = num(c.season_no);
    list.seasons.push(season);
    const used = scenariosOf.get(season);
    if (!used) continue;
    // only the configs that a scenario uses say how the cradle is unlocked there
    const unlock = c.pre_unlock_text as GameText | undefined;
    if (unlock !== undefined && rawText(unlock as Value) && !list.unlock.some((u) => rawText(u as Value) === rawText(unlock as Value)))
      list.unlock.push(unlock);
    for (const [raw, s] of used) {
      const old = list.scenarios.find((x) => rawText(x.name as Value) === raw);
      if (old) old.templates += s.templates;
      else list.scenarios.push({ ...s });
      list.templates += s.templates;
    }
  }
  const lists = [...bySignature.values()];
  for (const l of lists) {
    l.seasons.sort((a, b) => a - b);
    l.scenarios.sort((a, b) => b.templates - a.templates);
  }
  // newest key first among equals: the game adds a new key for a changed list
  const newest = (l: CradleList) => Math.max(0, ...l.seasons);
  return lists.sort((a, b) => b.templates - a.templates || newest(b) - newest(a));
}

/** Whether an override does something with a weapon type: false if all its effects need another type (0 = no weapon: fits). */
export function fitsWeapon(o: CradleOverride, weaponType: number): boolean {
  const effects = o.effect.effects;
  return !weaponType || !effects.length || effects.some((e) => weaponTypeOk(e, weaponType));
}

export async function loadCradle(getTable: GetTable, ev: BuffEvaluator = new BuffEvaluator(getTable)): Promise<CradleData> {
  const [configs, entries, styles, buffLevels, charProps, templates, scripts] = (await Promise.all(
    [
      "data/cradle_override_config_new_data",
      "data/cradle_override_entry_data",
      "client/cradle_override_style_data",
      "data/buff_level_data",
      "data/char_property_data",
      "client/season_template_data",
      "data/season_script_data",
    ].map((n) => getTable(n).catch(() => ({}))),
  )) as Table[];

  // overrides offered by a config, with the scenarios
  const seasonsOf = new Map<string, Set<number>>();
  for (const k in configs) {
    const c = configs[k];
    const lists = c?.override_unlock_lst;
    if (!Array.isArray(lists)) continue; // "extra_info"
    for (const l of lists as Value[][])
      for (const no of Array.isArray(l) ? l : []) {
        const id = str(no);
        let s = seasonsOf.get(id);
        if (!s) seasonsOf.set(id, (s = new Set()));
        s.add(num(c.season_no));
      }
  }

  const overrides: CradleOverride[] = [];
  const pending: Promise<void>[] = [];
  for (const [id, seasons] of seasonsOf) {
    const e = entries[id];
    if (!e) continue;
    const buffId = num(e.buff_id);
    const style = styles[str(e.style_no)];
    // the entry's own text has the real numbers (desc_replace); newer entries use the buff text
    let text: GameText = "";
    let descValues: string[] = [];
    if (rawText(e.desc).length > 0) {
      text = e.desc as GameText;
      descValues = Array.isArray(e.desc_replace) ? (e.desc_replace as Value[]).map(str) : [];
    } else {
      const r = buffLevels[`(${buffId}, 1)`];
      text = r?.buff_desc ?? "";
      descValues = Array.isArray(r?.desc_value) ? (r.desc_value as Value[]).map(str) : [];
    }
    const o: CradleOverride = {
      id,
      name: e.name ?? id,
      buffId,
      style: num(e.style_no),
      styleType: str(style?.override_type) || "ordinary",
      styleLabel: style?.label ?? "",
      keyword: num(e.key_word_no),
      icons: [str(e.icon_path), str(e.selected_icon_path)].filter(Boolean),
      text,
      descValues,
      effect: { kind: "text", effects: [], unresolved: false },
      seasons: [...seasons].sort((a, b) => a - b),
    };
    overrides.push(o);
    if (buffId)
      pending.push(
        ev.evaluate(buffId, 1).then((r) => {
          const effects = dedupeAlternatives(r.effects);
          const auto = effects.some((x) => x.bucket !== "other" && x.target === "self");
          o.effect = { kind: auto ? "auto" : "text", effects, unresolved: r.unresolved };
        }),
      );
  }
  await Promise.all(pending);
  overrides.sort((a, b) => Number(a.id) - Number(b.id));
  const byId = new Map(overrides.map((o) => [o.id, o]));
  return {
    overrides,
    byId,
    lists: cradleLists(configs, templates, scripts, (id) => byId.has(id)),
    attrName: (attr: string) => charProps[attr]?.attr_chs_name ?? attr,
  };
}


// ---------------------------------------------------------------- calculation

/** Key prefix of the effects of an override ("cradle:5014"). */
export const cradleSourceKey = (id: string): string => `cradle:${id}`;

/** An effect of a chosen override. */
export interface CradleEffectInstance {
  /** Key of the setting: "cradle:5014:0" (override, effect index). */
  key: string;
  /** Override id. */
  overrideId: string;
  effect: AttrEffect;
  setting: EffectSetting;
  /** The damage model uses it (model bucket, on the player). */
  inModel: boolean;
  /** The effect needs another weapon type than the build's weapon: it counts 0. */
  otherWeapon: boolean;
  /** Average value with the setting (fraction); 0 if not in the model or for another weapon. */
  value: number;
}

export interface CradleBonuses {
  bonuses: BucketValue[];
  effects: CradleEffectInstance[];
  /** Overrides that count (known, first of each buff). */
  active: string[];
}

/**
 * Bonuses of the chosen overrides. `settings`: switches by effect key (missing = on, all stacks,
 * always). `weaponType`: weapon_type of the build's weapon (0 = none): effects for other weapon
 * types count 0. The same buff counts once (two entries can share a buff).
 */
export function cradleBonuses(
  slots: (string | null)[],
  data: CradleData,
  settings: Record<string, EffectSetting> = {},
  weaponType = 0,
  /** The combat scenario (an effect it decides counts with its share, see scenario.ts). */
  scenario: Scenario | null = null,
): CradleBonuses {
  const effects: CradleEffectInstance[] = [];
  const active: string[] = [];
  const buffs = new Set<number>();
  for (const id of slots) {
    const o = id ? data.byId.get(id) : undefined;
    if (!o || active.includes(o.id) || (o.buffId && buffs.has(o.buffId))) continue;
    active.push(o.id);
    if (o.buffId) buffs.add(o.buffId);
    o.effect.effects.forEach((effect, i) => {
      const key = `${cradleSourceKey(o.id)}:${i}`;
      const setting = settings[key] ?? defaultSetting(effect);
      const inModel = effect.bucket !== "other" && effect.target === "self";
      const otherWeapon = !weaponTypeOk(effect, weaponType);
      effects.push({
        key,
        overrideId: o.id,
        effect,
        setting,
        inModel,
        otherWeapon,
        value: inModel && !otherWeapon ? effectValue(effect, setting, scenario) : 0,
      });
    });
  }
  const bonuses = effects
    .filter((x) => x.inModel && !x.otherWeapon)
    .map((x) => ({ bucket: x.effect.bucket, attr: x.effect.attr, value: x.value }));
  return { bonuses, effects, active };
}
