/**
 * Cradle overrides: up to 8 effects the player chooses in the cradle. Each override is a buff;
 * the calculator reads its effects like the mod and armor effects. See docs/research.md,
 * section "Cradle".
 *
 * Table chain:
 *   cradle_override_config_new_data[cfg]  -> season_no (scenario), override_unlock_lst (5 stages of
 *                                            override numbers), init_unlock_slot_num (1) +
 *                                            slot_unlock_conditions (7 more slots = 8)
 *   cradle_override_entry_data[no]        -> name, buff_id, style_no, key_word_no, icon_path, desc +
 *                                            desc_replace (text with the real numbers, older entries)
 *   client/cradle_override_style_data     -> override_type ("ordinary", "season", "core"), label
 *   buff_level_data["(buff, 1)"]          -> buff_desc + desc_value (text of the newer entries)
 *   buff/buff_data, logic trees           -> effects (BuffEvaluator)
 *
 * Only overrides that a config offers are listed (87 of 170 entries in svn 2464723; the rest
 * are old or test entries).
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

export interface CradleData {
  overrides: CradleOverride[];
  byId: Map<string, CradleOverride>;
  /** Display name of a character attribute (char_property_data attr_chs_name). */
  attrName(attr: string): GameText;
}

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));

/** Length of a game text without translating it (0 = empty). */
function rawLength(v: Value | undefined): number {
  if (typeof v === "string") return v.length;
  const s = v && typeof v === "object" && !Array.isArray(v) ? (v as Row).args : undefined;
  const t = Array.isArray(s) ? (s[0] as Value[] | undefined)?.[0] : undefined;
  return typeof t === "string" ? t.split("_$S@")[0].length : 0;
}

export async function loadCradle(getTable: GetTable, ev: BuffEvaluator = new BuffEvaluator(getTable)): Promise<CradleData> {
  const [configs, entries, styles, buffLevels, charProps] = (await Promise.all(
    [
      "data/cradle_override_config_new_data",
      "data/cradle_override_entry_data",
      "client/cradle_override_style_data",
      "data/buff_level_data",
      "data/char_property_data",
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
    if (rawLength(e.desc) > 0) {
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
  return {
    overrides,
    byId: new Map(overrides.map((o) => [o.id, o])),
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
        value: inModel && !otherWeapon ? effectValue(effect, setting) : 0,
      });
    });
  }
  const bonuses = effects
    .filter((x) => x.inModel && !x.otherWeapon)
    .map((x) => ({ bucket: x.effect.bucket, attr: x.effect.attr, value: x.value }));
  return { bonuses, effects, active };
}
