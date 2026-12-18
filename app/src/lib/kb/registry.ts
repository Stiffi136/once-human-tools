/**
 * Knowledge base registry: for each kind (weapon, mod, armor, buff …) the loader of its records,
 * its fields (typed, with a number format), its game texts, its tables and its sources.
 *
 * The automatic pages, the MDX components (<V>, <Quote>, <StatTable> …) and `npm run kb:check`
 * read the game data only through this registry, so a value looks the same everywhere.
 * The loaders are the ones of the calculator (weapons.ts, mods.ts, armor.ts …).
 */
import { loadArmor, partStats, type ArmorData, type ArmorPart, type ArmorSet } from "../armor";
import type { Value } from "../bindict";
import { isCall } from "../bindict";
import { loadCalibrations, type CalibPrint } from "../calibration";
import { BEHAVIOR_PREFIX, formulaValue, loadDeviations, type CombatDeviation } from "../deviations";
import { foodCategories, loadFood, type FoodItem } from "../food";
import { ammoFor, loadAmmo, type AmmoItem } from "../ammo";
import type { Hide } from "../hides";
import { coreLevelOf, loadMods, modDetails, type Mod, type ModData } from "../mods";
import { ARMOR_SLOTS } from "../armor";
import { loadSummonedUnits, THROW_TREE_PREFIX, type SummonedUnit } from "../units";
import {
  loadMeleeWeapons,
  loadWeapons,
  type GameText,
  type MeleeWeapon,
  type Weapon,
  type WeaponStar,
} from "../weapons";
import {
  baseHp,
  defaultParts,
  enemyHp,
  gradeFactor,
  gradesOf,
  levelsOf,
  partsOf,
  playersFactor,
  simPhases,
  stageFactor,
  type EnemyCatalog,
  type EnemyEntry,
} from "../enemies";
import { loadEnemies } from "../enemy-target";
import { GLOBAL_PARAMS_TABLE, loadGlobalParams } from "../global-params";
import { facetOptionOf } from "./format";
import { CRATE_KINDS, loadItemExtra, type CrateKind, type ItemExtra } from "./item-extra";
import type {
  AnyKindDef,
  KbFacetGet,
  KbFacetOption,
  KbFieldDef,
  KbGridCell,
  KbGridDef,
  KbKind,
  KbKindDef,
  KbLoadContext,
  KbRef,
  KbSource,
  KbTextValue,
  KbVariant,
} from "./types";

type Row = Record<string, Value>;
type Table = Record<string, Row>;

const num = (v: Value | undefined, d = 0): number => (typeof v === "number" ? v : Number(v ?? d) || d);
const str = (v: Value | undefined): string => (v === null || v === undefined ? "" : String(v));
const strings = (v: Value | undefined): string[] => (Array.isArray(v) ? v.map((x) => str(x)) : []);
const game = (v: GameText | undefined | null) => (v === undefined || v === null || v === "" ? null : { game: v });
const isGameText = (v: Value | undefined): boolean => isCall(v) && (v as { __call__?: string }).__call__ === "lan_translate";

/** A table, or an empty one if it is missing (the loaders of the calculator do the same). */
const tableOf = (ctx: KbLoadContext, key: string): Promise<Table> =>
  ctx.getTable(key).then((t) => (t && typeof t === "object" ? (t as Table) : {}), () => ({}) as Table);

/** One promise per load context: kinds that share a loader (armor, sets, hides) read it once. */
function shared<T>(load: (ctx: KbLoadContext) => Promise<T>): (ctx: KbLoadContext) => Promise<T> {
  const cache = new WeakMap<KbLoadContext, Promise<T>>();
  return (ctx) => {
    let p = cache.get(ctx);
    if (!p) cache.set(ctx, (p = load(ctx)));
    return p;
  };
}

const one = (v: Required<KbVariant>, k: keyof KbVariant): number => v[k];

// ---------------------------------------------------------------- helpers of the list filters

/** The option "yes" or "no" of a filter. */
const yesNo = (yes: boolean): KbFacetOption => ({ key: yes ? "yes" : "no", label: yes ? "enum:yes" : "enum:no", order: yes ? 0 : 1 });

/** The game's order of the slots (mods: the weapon first). */
const SLOT_ORDER = ["weapon", ...ARMOR_SLOTS] as string[];
const slotOrder = (slot: string): number => SLOT_ORDER.indexOf(slot);

/** The names of the keywords (Burn, Shrapnel …) by status id (buff_tag_data = the genre of the weapon mods). */
const keywordNames = shared(async (ctx): Promise<Map<number, GameText>> => {
  const tags = await tableOf(ctx, "data/buff_tag_data");
  const out = new Map<number, GameText>();
  for (const k in tags) if (isGameText(tags[k].chs_name)) out.set(Number(k), tags[k].chs_name);
  return out;
});

/** The option of a game text (null: no text). */
const textOption = (v: GameText | undefined | null): KbFacetOption | null => facetOptionOf(game(v));

/** The option of a keyword status id (null: no keyword). */
const keywordOption = (names: Map<number, GameText>, status: number | undefined): KbFacetOption | null => {
  const name = status ? names.get(status) : undefined;
  return name ? { key: String(status), label: { game: name } } : null;
};

// ---------------------------------------------------------------- weapons

/** A weapon of the knowledge base: a gun or a melee weapon (same blueprint tables). */
export interface KbWeapon {
  id: string;
  gun: Weapon | null;
  melee: MeleeWeapon | null;
  name: GameText;
  kind: GameText;
  quality: number;
  icons: string[];
  /** First item of the blueprint (item_data row of tier 1 or the lowest tier). */
  itemId: string;
  flavor: GameText;
  /** Name of the trait: the name of its buff ("Wilderness Hunter"), else of the trait record. */
  traitName: GameText;
  traitText: KbTextValue | null;
  /** The fire cycle of a gun (gun_base_params_data), null for melee weapons. */
  cycle: FireCycle | null;
  /** Changes of the Rapid Shot Style of the weapon type by buff level (1 rare, 2 epic, 3 legendary). */
  rapid: Record<number, CycleChange>;
}

/**
 * The time between two shots (dcs_extend shoot scripts): the fire step lasts the interval of the fire
 * mode / (1 + Fire Rate); a gun with a bolt (pump) pulls it after every n-th shot, unless the magazine is
 * empty, for plug_time × (1 − Bolt-pulling Speed); while a pull is due, the fire step is × (1 − Post-Fire
 * Delay reduction). No shot during the pull or before the interval has passed.
 */
export interface FireCycle {
  /** Interval of the default fire mode (s): single, burst (bullets × burst interval + single) or auto. */
  interval: number;
  /** Seconds of a bolt pull; 0 = no bolt. */
  bolt: number;
  /** A bolt pull after every n-th shot; 0 = no bolt. */
  shotsPerBolt: number;
}

/** Changes of the cycle (fractions): Fire Rate, Bolt-pulling Speed, Post-Fire Delay reduction. */
export interface CycleChange {
  fireRate: number;
  boltSpeed: number;
  postFire: number;
}

/**
 * Seconds of a shot that pulls the bolt and the mean seconds per shot (over n shots).
 * `cancel`: the rest of the fire step is skipped (the pull starts right after the shot; the
 * interval still holds): the lower limit of an animation cancel.
 */
export function fireCycleTime(c: FireCycle, ch: Partial<CycleChange> = {}, cancel = false): { boltShot: number; mean: number } {
  const i = c.interval / (1 + Math.min(5, Math.max(-0.9, ch.fireRate ?? 0)));
  if (!c.bolt || !c.shotsPerBolt) return { boltShot: i, mean: i };
  const p = c.bolt * (1 - Math.min(0.999, Math.max(-10, ch.boltSpeed ?? 0)));
  const pf = Math.min(0.8, Math.max(0, ch.postFire ?? 0));
  const boltShot = Math.max(i, (cancel ? 0 : i * (1 - pf)) + p);
  return { boltShot, mean: (boltShot + (c.shotsPerBolt - 1) * i) / c.shotsPerBolt };
}

function cycleOf(g: Row | undefined): FireCycle | null {
  if (!g) return null;
  const mode = num(g.default_shoot_mode);
  const single = num(g.single_time_interval);
  const interval =
    mode === 3 ? num(g.auto_time_interval) : mode === 2 ? num(g.burst_bullet_interval) * num(g.burst_bullet_num) + single : single;
  if (!(interval > 0)) return null;
  const n = num(g.shoot_time_to_trigger_plug);
  const bolt = n > 0 ? num(g.plug_time) : 0;
  return { interval, bolt, shotsPerBolt: bolt > 0 ? n : 0 };
}

/** The style changes of the Rapid Shot blueprints (style 2) per weapon type and buff level. */
function rapidByType(prints: CalibPrint[]): Map<number, Record<number, CycleChange>> {
  const out = new Map<number, Record<number, CycleChange>>();
  for (const p of prints) {
    if (p.styleId !== 2 || p.seasonal) continue;
    const sum = (attr: string) => p.effect.effects.filter((e) => e.attr === attr).reduce((s, e) => s + e.value, 0);
    const ch: CycleChange = {
      fireRate: sum("weapon_rpm_add_rate"),
      boltSpeed: sum("weapon_plug_speed_add_rate"),
      postFire: sum("weapon_shootbackswing_plug_time_reduce"),
    };
    for (const t of p.weaponTypes) {
      const m = out.get(t) ?? {};
      m[p.level] = ch;
      out.set(t, m);
    }
  }
  return out;
}

const starOf = (w: KbWeapon, star: number): WeaponStar | undefined =>
  (w.gun ?? w.melee)!.stars.find((s) => s.star === star);
const tiersOf = (w: KbWeapon) => (w.gun ?? w.melee)!.tiers;

const loadKbWeapons = shared(async (ctx): Promise<KbWeapon[]> => {
  const [guns, melee, blueprints, items, levels, gunBase, calibs] = await Promise.all([
    loadWeapons(ctx.getTable),
    loadMeleeWeapons(ctx.getTable).catch(() => [] as MeleeWeapon[]),
    tableOf(ctx, "data/gun_blueprint_data"),
    tableOf(ctx, "data/item_data"),
    tableOf(ctx, "data/buff_level_data"),
    tableOf(ctx, "data/gun_base_params_data"),
    loadCalibrations(ctx.getTable, ctx.ev).catch(() => null),
  ]);
  const rapid = rapidByType(calibs?.prints ?? []);
  const out: KbWeapon[] = [];
  const add = (gun: Weapon | null, m: MeleeWeapon | null) => {
    const w = (gun ?? m)!;
    const itemId = w.tiers[0]?.itemId ?? str(blueprints[w.id]?.gun_item_no);
    const item = items[str(blueprints[w.id]?.gun_item_no)] ?? items[itemId] ?? {};
    const icons = [str(item.icon), str(item.forge_icon), str(item.icon_equip)].filter(Boolean);
    const buff = w.trait?.buffId ? levels[`(${w.trait.buffId}, 1)`] : undefined;
    out.push({
      id: w.id,
      gun,
      melee: m,
      name: w.name,
      kind: w.kind,
      quality: w.quality,
      icons,
      itemId,
      flavor: item.short_desc ?? "",
      traitName: buff?.buff_name ?? w.trait?.name ?? "",
      traitText: buff ? { text: buff.buff_desc ?? "", values: strings(buff.desc_value) } : null,
      cycle: gun ? cycleOf(gunBase[gun.gunNo]) : null,
      rapid: gun ? (rapid.get(gun.weaponType) ?? {}) : {},
    });
  };
  for (const g of guns) add(g, null);
  for (const m of melee) add(null, m);
  return out;
});

const gunField = (
  get: (g: Weapon) => number | null,
  format: KbFieldDef<KbWeapon>["format"],
  column?: string,
): KbFieldDef<KbWeapon> => ({
  format,
  get: (w) => (w.gun ? get(w.gun) : null),
  source: (w) => ({ table: "gun_base_params_data", row: w.gun?.gunNo, column }),
});

const cycleSource = (column: string) => (w: KbWeapon) => ({ table: "gun_base_params_data", row: w.gun?.gunNo, column });

/** Seconds or shots per minute of the cycle, with the Rapid Shot Style of the level (0: without). */
const cycleField = (
  what: "time" | "rpm",
  rapid: boolean,
  cancel: boolean,
): KbFieldDef<KbWeapon> => ({
  format: what === "time" ? "s" : "number",
  variants: rapid ? ["level"] : undefined,
  get: (w, v) => {
    if (!w.cycle) return null;
    if (cancel && !w.cycle.bolt) return null;
    const ch = rapid ? w.rapid[v.level] : undefined;
    if (rapid && !ch) return null;
    const t = fireCycleTime(w.cycle, ch, cancel);
    const s = cancel ? t.boltShot : t.mean;
    return what === "time" ? Math.round(s * 1000) / 1000 : Math.round((600 / s)) / 10;
  },
  source: cycleSource("plug_time"),
});

const weaponKind: KbKindDef<KbWeapon> = {
  kind: "weapon",
  load: loadKbWeapons,
  id: (w) => w.id,
  name: (w) => w.name,
  type: (w) => game(w.kind),
  icons: (w) => w.icons,
  iconStyle: "weapon",
  quality: (w) => w.quality,
  qualityScale: "item",
  defaults: (w) => ({ tier: Math.max(...tiersOf(w).map((t) => t.tier)), star: 1, level: 1 }),
  ranges: (w) => ({ tier: tiersOf(w).map((t) => t.tier), star: (w.gun ?? w.melee)!.stars.map((s) => s.star) }),
  fields: {
    attack: {
      format: "number",
      variants: ["tier", "star"],
      get: (w, v) => {
        const t = tiersOf(w).find((x) => x.tier === v.tier);
        if (!t) return null;
        return Math.round(t.attack * (starOf(w, v.star)?.attackRatio ?? 1));
      },
      source: (w, v) => ({
        table: "equip_origin_data",
        row: tiersOf(w).find((x) => x.tier === v.tier)?.itemId,
        column: "gun_preset_attack",
      }),
    },
    attackRatio: {
      format: "x",
      variants: ["star"],
      get: (w, v) => starOf(w, v.star)?.attackRatio ?? null,
      source: (w, v) => ({ table: "gun_blueprint_attr_data", row: `(${w.id}, ${v.star})`, column: "preset_attack_radio" }),
    },
    critRate: { format: "pct", variants: ["star"], get: (w, v) => starOf(w, v.star)?.critRate ?? null },
    critDmg: { format: "pct", variants: ["star"], get: (w, v) => starOf(w, v.star)?.critDmg ?? null },
    weakspotDmg: { format: "pct", variants: ["star"], get: (w, v) => starOf(w, v.star)?.weakspotDmg ?? null },
    calibrationSlots: {
      format: "number",
      variants: ["star"],
      get: (w, v) => (w.gun ? (starOf(w, v.star)?.calibrationSlots ?? null) : null),
    },
    rpm: gunField((g) => g.rpm, "number", "weapon_rpm_affix_value"),
    magazine: gunField((g) => g.magazine, "number", "weapon_magazine_size_affix_value"),
    // the reload time as the game times it (weapons.ts reloadSpecOf: the template of the reload speed)
    reload: gunField((g) => g.reloadSeconds, "s", "reload_loop_affix_value"),
    range: gunField((g) => g.range, "m", "weapon_range_affix_value"),
    pellets: gunField((g) => g.pellets, "number"),
    falloffFull: gunField((g) => g.falloff?.fullRange ?? null, "m", "dis_damage_value1"),
    falloffMin: gunField((g) => g.falloff?.minRange ?? null, "m", "dis_damage_value2"),
    falloffFactor: gunField((g) => g.falloff?.minFactor ?? null, "pct", "dis_damage_value2"),
    shotInterval: {
      format: "s",
      get: (w) => w.cycle?.interval ?? null,
      source: cycleSource("single_time_interval"),
    },
    boltTime: {
      format: "s",
      get: (w) => (w.cycle?.bolt ? w.cycle.bolt : null),
      source: cycleSource("plug_time"),
    },
    shotsPerBolt: {
      format: "number",
      get: (w) => (w.cycle?.shotsPerBolt ? w.cycle.shotsPerBolt : null),
      source: cycleSource("shoot_time_to_trigger_plug"),
    },
    shotCycle: cycleField("time", false, false),
    cycleRpm: cycleField("rpm", false, false),
    rapidCycle: cycleField("time", true, false),
    rapidRpm: cycleField("rpm", true, false),
    cancelRpm: cycleField("rpm", false, true),
    rapidCancelRpm: cycleField("rpm", true, true),
    heavyRate: { format: "x", get: (w) => w.melee?.heavyRate ?? null },
    comboRates: {
      format: "text",
      get: (w) => (w.melee ? w.melee.comboRates.map((r) => `×${Math.round(r * 100) / 100}`).join(" / ") : null),
    },
    speed: { format: "text", get: (w) => (w.melee ? game(w.melee.speed) : null) },
    reach: { format: "text", get: (w) => (w.melee ? game(w.melee.reach) : null) },
    equipTime: { format: "s", get: (w) => (w.gun ?? w.melee)!.equipTime },
    unequipTime: { format: "s", get: (w) => (w.gun ?? w.melee)!.unequipTime },
    trait: { format: "text", get: (w) => game(w.traitName) },
    type: { format: "text", get: (w) => game(w.kind) },
  },
  facets: ["type", "rarity", "keyword", "ammo"],
  filters: {
    // the keyword of the trait (keyword_status_id), with the game's name
    keyword: {
      load: async (ctx) => {
        const names = await keywordNames(ctx);
        return (w) => keywordOption(names, (w.gun ?? w.melee)!.trait?.keywordStatus);
      },
    },
    // the caliber of a gun, named by its plain bullet (the last of its list: the lowest quality)
    ammo: {
      load: async (ctx) => {
        const data = await loadAmmo(ctx.getTable, ctx.ev);
        return (w) => {
          const plain = w.gun ? ammoFor(data, w.gun).at(-1) : undefined;
          return plain ? { key: plain.id, label: { game: plain.name } } : null;
        };
      },
    },
  },
  texts: {
    trait: {
      get: (w) => w.traitText,
      source: (w) => ({ table: "buff_level_data", row: `(${w.gun?.trait?.buffId ?? w.melee?.trait?.buffId}, 1)`, column: "buff_desc" }),
    },
    flavor: {
      get: (w) => (w.flavor ? { text: w.flavor, values: [] } : null),
      source: (w) => ({ table: "item_data", row: w.itemId, column: "short_desc" }),
    },
  },
  tables: {
    tiers: { rows: "tier", columns: ["attack"], values: (w) => tiersOf(w).map((t) => t.tier) },
    stars: {
      rows: "star",
      columns: ["attackRatio", "critRate", "critDmg", "weakspotDmg"],
      values: (w) => (w.gun ?? w.melee)!.stars.map((s) => s.star),
    },
  },
  main: [
    "attack",
    "critRate",
    "critDmg",
    "weakspotDmg",
    "rpm",
    "magazine",
    "reload",
    "range",
    "pellets",
    "falloffFull",
    "falloffMin",
    "falloffFactor",
    "shotInterval",
    "boltTime",
    "shotsPerBolt",
    "heavyRate",
    "comboRates",
    "speed",
    "reach",
    "equipTime",
    "unequipTime",
  ],
  list: ["type", "attack", "rpm", "magazine", "critRate", "critDmg", "weakspotDmg"],
  related: (w) => {
    const t = w.gun?.trait ?? w.melee?.trait;
    return t?.buffId ? [{ kind: "buff", id: String(t.buffId) }] : [];
  },
  sources: (w) => {
    const t = w.gun?.trait ?? w.melee?.trait;
    const out: KbSource[] = [
      { table: "gun_blueprint_data", row: w.id },
      { table: "item_data", row: w.itemId },
      { table: "equip_data", row: w.itemId },
    ];
    if (w.gun) out.push({ table: "gun_base_params_data", row: w.gun.gunNo });
    if (t) out.push({ table: "passive_skill_data", row: t.code });
    if (t?.buffId) out.push({ table: "buff_level_data", row: `(${t.buffId}, 1)` });
    return out;
  },
};

// ---------------------------------------------------------------- mods

export interface KbMod {
  mod: Mod;
  data: ModData;
}

const loadKbMods = shared(async (ctx): Promise<KbMod[]> => {
  const data = await loadMods(ctx.getTable);
  return data.mods.map((mod) => ({ mod, data }));
});

const subText = (i: number) => ({
  variants: ["level" as const],
  get: (m: KbMod, v: Required<KbVariant>): KbTextValue | null => {
    const e = modDetails(m.data, m.mod, v.level, false).subs[i];
    return e ? { text: e.desc, values: e.descValues } : null;
  },
  source: (m: KbMod) => ({ table: "mod_entry_data", row: String(m.data.frames.get(m.mod.frame)?.subEntries[i] ?? "") }),
});

const modKind: KbKindDef<KbMod> = {
  kind: "mod",
  load: loadKbMods,
  id: (m) => m.mod.code,
  name: (m) => m.mod.name,
  type: (m) => `enum:slot.${m.mod.slot}`,
  icons: (m) => (m.mod.icon ? [m.mod.icon] : []),
  iconStyle: "mod",
  defaults: (m) => ({ tier: 1, star: 1, level: m.data.maxLevel }),
  ranges: (m) => ({ level: m.data.levels.map((l) => l.level) }),
  fields: {
    slot: { format: "text", get: (m) => `enum:slot.${m.mod.slot}`, sort: (m) => slotOrder(m.mod.slot) },
    frame: { format: "text", get: (m) => game(m.mod.frameName) },
    core: {
      format: "text",
      get: (m) => game(m.data.entry(m.mod.mainEntry, 1)?.name),
      source: (m) => ({ table: "mod_entry_data", row: `(${m.mod.mainEntry}, 1)`, column: "name" }),
    },
    coreLevel: { format: "number", variants: ["level"], get: (m, v) => coreLevelOf(m.data, v.level) },
    maxLevel: { format: "number", get: (m) => m.data.maxLevel },
    item: { format: "id", get: (m) => (m.mod.itemNo ? String(m.mod.itemNo) : null) },
  },
  texts: {
    core: {
      variants: ["level"],
      get: (m, v) => {
        const e = modDetails(m.data, m.mod, v.level, false).core;
        return e ? { text: e.desc, values: e.descValues } : null;
      },
      source: (m, v) => ({ table: "mod_entry_data", row: `(${m.mod.mainEntry}, ${coreLevelOf(m.data, v.level)})`, column: "desc" }),
    },
    shiny: {
      get: (m) => {
        const e = m.mod.shinyBuffId ? m.data.buff(m.mod.shinyBuffId, 1) : null;
        return e ? { text: e.desc, values: e.descValues } : null;
      },
      source: (m) => ({ table: "buff_level_data", row: `(${m.mod.shinyBuffId}, 1)`, column: "buff_desc" }),
    },
    sub1: subText(0),
    sub2: subText(1),
    sub3: subText(2),
    sub4: subText(3),
  },
  facets: ["slot", "frame", "keyword", "core"],
  filters: {
    // the keyword of a weapon mod (genre_lib = keyword status id)
    keyword: {
      load: async (ctx) => {
        const names = await keywordNames(ctx);
        return (m) => keywordOption(names, m.mod.genre);
      },
    },
  },
  main: ["slot", "frame", "maxLevel"],
  list: ["slot", "core", "frame"],
  related: (m) => {
    const out: KbRef[] = [];
    const core = m.data.entry(m.mod.mainEntry, 1);
    if (core?.buffId) out.push({ kind: "buff", id: String(core.buffId) });
    if (m.mod.shinyBuffId) out.push({ kind: "buff", id: String(m.mod.shinyBuffId) });
    return out;
  },
  sources: (m) => [
    { table: "new_mod_property_data", row: m.mod.code },
    { table: "mod_entry_data", row: `(${m.mod.mainEntry}, 1)` },
    { table: "new_mod_frame_lib_data", row: String(m.mod.frame) },
  ],
};

// ---------------------------------------------------------------- armor, sets, hides

const loadArmorData = shared((ctx): Promise<ArmorData> => loadArmor(ctx.getTable, ctx.ev));

export interface KbArmor {
  part: ArmorPart;
  data: ArmorData;
}
export interface KbSet {
  set: ArmorSet;
  data: ArmorData;
}

const statField = (affix: string): KbFieldDef<KbArmor> => ({
  format: "number",
  variants: ["tier", "star"],
  get: (a, v) => {
    const s = partStats(a.part, v.tier, v.star).find((x) => x.affix === affix);
    return s ? Math.round(s.value) : null;
  },
  source: (a, v) => ({
    table: "equip_origin_data",
    row: a.part.tiers.find((t) => t.tier === v.tier)?.itemId,
    column: "base_attr_val_list",
  }),
});

const armorKind: KbKindDef<KbArmor> = {
  kind: "armor",
  load: async (ctx) => {
    const data = await loadArmorData(ctx);
    return data.parts.map((part) => ({ part, data }));
  },
  id: (a) => a.part.id,
  name: (a) => a.part.name,
  type: (a) => `enum:slot.${a.part.slot}`,
  icons: (a) => a.part.icons,
  iconStyle: "plain",
  quality: (a) => a.part.quality,
  qualityScale: "item",
  defaults: (a) => ({ tier: Math.max(...a.part.tiers.map((t) => t.tier)), star: 1, level: 1 }),
  ranges: (a) => ({ tier: a.part.tiers.map((t) => t.tier), star: a.part.stars.map((s) => s.star) }),
  fields: {
    slot: { format: "text", get: (a) => `enum:slot.${a.part.slot}`, sort: (a) => slotOrder(a.part.slot) },
    keyGear: {
      format: "text",
      get: (a) => (a.part.key ? "enum:yes" : "enum:no"),
      sort: (a) => (a.part.key ? 0 : 1),
      source: (a) => ({ table: "equip_origin_data", row: a.part.id, column: "suit_type" }),
    },
    set: {
      format: "text",
      get: (a) => {
        const s = a.data.setById.get(a.part.suit);
        return s ? game(s.name) : null;
      },
    },
    hp: statField("A0200"),
    psi: statField("D4100"),
    skill: { format: "text", get: (a) => (a.part.skill ? game(a.part.skill.name) : null) },
  },
  texts: {
    skill: {
      get: (a) => (a.part.skill ? { text: a.part.skill.text, values: a.part.skill.descValues } : null),
      source: (a) => ({ table: "passive_skill_data", row: a.part.skill?.code }),
    },
  },
  tables: { tiers: { rows: "tier", columns: ["hp", "psi"], values: (a) => a.part.tiers.map((t) => t.tier) } },
  facets: ["slot", "rarity", "set", "keyGear"],
  main: ["slot", "set", "hp", "psi"],
  list: ["slot", "set", "hp", "psi"],
  related: (a) => (a.part.suit && a.data.setById.has(a.part.suit) ? [{ kind: "set", id: String(a.part.suit) }] : []),
  sources: (a) => [
    { table: "equip_blueprint_data", row: a.part.blueprint },
    { table: "item_data", row: a.part.id },
    ...(a.part.suit ? [{ table: "suit_data", row: String(a.part.suit) }] : []),
  ],
};

const setBonus = (pieces: number) => ({
  get: (s: KbSet): KbTextValue | null => {
    const b = s.set.bonuses.find((x) => x.pieces === pieces);
    return b ? { text: b.text, values: b.descValues } : null;
  },
  source: (s: KbSet) => ({ table: "suit_data", row: String(s.set.id), column: "affix_suit_value_list" }),
});

const setKind: KbKindDef<KbSet> = {
  kind: "set",
  load: async (ctx) => {
    const data = await loadArmorData(ctx);
    return data.sets.map((set) => ({ set, data }));
  },
  id: (s) => String(s.set.id),
  name: (s) => s.set.name,
  icons: (s) => (s.set.icon ? [s.set.icon] : []),
  iconStyle: "plain",
  quality: (s) => s.set.quality,
  qualityScale: "item",
  fields: {
    pieces: { format: "number", get: (s) => Object.keys(s.set.parts).length },
  },
  texts: { bonus1: setBonus(1), bonus2: setBonus(2), bonus3: setBonus(3), bonus4: setBonus(4) },
  facets: ["rarity", "pieces"],
  main: ["pieces"],
  list: ["pieces"],
  related: (s) =>
    ARMOR_SLOTS.filter((slot) => s.set.parts[slot]).map((slot) => ({ kind: "armor" as const, id: s.set.parts[slot]! })),
  sources: (s) => [{ table: "suit_data", row: String(s.set.id) }],
};

export interface KbHide {
  hide: Hide;
}

const hideSlotText = (slot: (typeof ARMOR_SLOTS)[number]) => ({
  get: (h: KbHide): KbTextValue | null => {
    const e = h.hide.effects[slot];
    return e ? { text: e.text, values: [] } : null;
  },
  source: () => ({ table: "forge_choice_material_data", column: "describe" }),
});

const hideKind: KbKindDef<KbHide> = {
  kind: "hide",
  load: async (ctx) => {
    const data = await loadArmorData(ctx);
    return (data.hides?.hides ?? []).map((hide) => ({ hide }));
  },
  id: (h) => h.hide.id,
  name: (h) => h.hide.name,
  icons: (h) => h.hide.icons,
  iconStyle: "plain",
  quality: (h) => h.hide.quality,
  qualityScale: "item",
  fields: {
    statBonus: { format: "pct", get: (h) => h.hide.statBonus },
  },
  texts: Object.fromEntries(ARMOR_SLOTS.map((s) => [s, hideSlotText(s)])),
  main: ["statBonus"],
  list: ["statBonus"],
  sources: (h) => [
    { table: "item_data", row: h.hide.id },
    { table: "forge_choice_material_data", column: "item_id" },
  ],
};

// ---------------------------------------------------------------- buffs

export interface KbBuff {
  id: string;
  levels: number[];
  rows: Map<number, Row>;
  info: Row | null;
}

const loadKbBuffs = shared(async (ctx): Promise<KbBuff[]> => {
  const [levels, main] = await Promise.all([tableOf(ctx, "data/buff_level_data"), tableOf(ctx, "buff/buff_data")]);
  let data = main;
  if (!Object.keys(data).length) {
    // older caches: the shards buff_data_0 … (see buff-effects.ts)
    data = {};
    for (let i = 0; i < 16; i++) {
      const t = await tableOf(ctx, `buff/buff_data_${i}`);
      if (!Object.keys(t).length) break;
      Object.assign(data, t);
    }
  }
  const byId = new Map<string, KbBuff>();
  for (const key in levels) {
    const m = /^\((\d+), (\d+)\)$/.exec(key);
    if (!m) continue;
    let b = byId.get(m[1]);
    if (!b) byId.set(m[1], (b = { id: m[1], levels: [], rows: new Map(), info: null }));
    const l = Number(m[2]);
    b.levels.push(l);
    b.rows.set(l, levels[key]);
  }
  const out: KbBuff[] = [];
  for (const b of byId.values()) {
    b.levels.sort((x, y) => x - y);
    const r = b.rows.get(b.levels[0]);
    if (!r || !isGameText(r.buff_name)) continue;
    b.info = (data[`(${b.id}, 1)`]?.buff_params as Row | undefined) ?? null;
    out.push(b);
  }
  return out.sort((a, b) => Number(a.id) - Number(b.id));
});

/** The kinds that can give a buff, in the order of the filter. */
const BUFF_SOURCES = ["weapon", "mod", "set", "ammo", "food"] as const;

/**
 * What gives a buff: the trait of a weapon, the core or shiny effect of a mod, a set bonus, a bullet,
 * a food. Read once per list from the loaders of these kinds; a buff that none of them names has no
 * source. (The buffs of the calibration styles and of the enemies have no name: they are not in the list.)
 */
async function buffSources(ctx: KbLoadContext): Promise<KbFacetGet<KbBuff>> {
  const by = new Map<string, Set<string>>();
  const add = (id: number | string | undefined | null, source: (typeof BUFF_SOURCES)[number]) => {
    if (!id || id === "0") return;
    const key = String(id);
    let set = by.get(key);
    if (!set) by.set(key, (set = new Set()));
    set.add(source);
  };
  // one loader after the other, with a pause between them: the page stays responsive while they run
  const pause = () => new Promise<void>((next) => setTimeout(next, 0));
  const weapons = await loadKbWeapons(ctx).catch(() => [] as KbWeapon[]);
  await pause();
  const mods = await loadKbMods(ctx).catch(() => [] as KbMod[]);
  await pause();
  const armor = await loadArmorData(ctx).catch(() => null);
  await pause();
  const ammo = await loadAmmo(ctx.getTable, ctx.ev).catch(() => null);
  await pause();
  const food = await loadFood(ctx.getTable, ctx.ev).catch(() => null);
  for (const w of weapons) add((w.gun ?? w.melee)!.trait?.buffId, "weapon");
  for (const m of mods) {
    add(m.data.entry(m.mod.mainEntry, 1)?.buffId, "mod");
    add(m.mod.shinyBuffId, "mod");
  }
  for (const s of armor?.sets ?? []) for (const b of s.bonuses) add(b.buffId, "set");
  for (const a of ammo?.byId.values() ?? []) add(a.buffId, "ammo");
  for (const f of food?.items ?? []) add(f.buffId, "food");
  return (b) =>
    [...(by.get(b.id) ?? [])].map((s) => ({ key: s, label: `enum:source.${s}`, order: BUFF_SOURCES.indexOf(s as (typeof BUFF_SOURCES)[number]) }));
}

const buffRow = (b: KbBuff, level: number): Row =>
  b.rows.get(level) ?? b.rows.get(b.levels.filter((l) => l <= level).pop() ?? b.levels[0]) ?? {};

const buffKind: KbKindDef<KbBuff> = {
  kind: "buff",
  load: loadKbBuffs,
  id: (b) => b.id,
  name: (b) => buffRow(b, 1).buff_name ?? b.id,
  type: (b) => game(buffRow(b, 1).buff_type),
  // the icon of level 1, then the ones of the other levels (3 buffs change it per level)
  icons: (b) => [
    ...new Set([buffRow(b, 1), ...b.levels.map((l) => buffRow(b, l))].map((r) => str(r.icon_path)).filter(Boolean)),
  ],
  iconStyle: "plain",
  defaults: (b) => ({ tier: 1, star: 1, level: b.levels[0] }),
  ranges: (b) => ({ level: b.levels }),
  fields: {
    duration: {
      format: "s",
      get: (b) => {
        const t = num(b.info?.life_time, 0);
        return t > 0 ? t : b.info ? "enum:permanent" : null;
      },
      // "permanent" after every duration
      sort: (b) => (b.info && !(num(b.info.life_time, 0) > 0) ? Number.MAX_VALUE : null),
      source: (b) => ({ table: "buff/buff_data", row: `(${b.id}, 1)`, column: "life_time" }),
    },
    maxStacks: {
      format: "number",
      get: (b) => {
        if (!b.info) return null;
        const n = num(b.info.buff_max_stack, -1);
        return n > 0 ? n : 1;
      },
      source: (b) => ({ table: "buff/buff_data", row: `(${b.id}, 1)`, column: "buff_max_stack" }),
    },
    levels: { format: "number", get: (b) => b.levels.length },
    type: { format: "text", get: (b) => game(buffRow(b, 1).buff_type) },
    value1: valueField(0),
    value2: valueField(1),
    value3: valueField(2),
    value4: valueField(3),
    value5: valueField(4),
  },
  texts: {
    desc: {
      variants: ["level"],
      get: (b, v) => {
        const r = buffRow(b, v.level);
        return r.buff_desc ? { text: r.buff_desc, values: strings(r.desc_value) } : null;
      },
      source: (b, v) => ({ table: "buff_level_data", row: `(${b.id}, ${v.level})`, column: "buff_desc" }),
    },
  },
  facets: ["type", "source", "lasting", "icon"],
  filters: {
    // what gives the buff: the kinds whose records name it (a trait, a core or shiny effect, a set bonus …)
    source: { load: (ctx) => buffSources(ctx), deferred: true },
    lasting: {
      get: (b) =>
        !b.info ? null : num(b.info.life_time, 0) > 0 ? { key: "timed", label: "enum:lasting.timed", order: 0 } : { key: "permanent", label: "enum:permanent", order: 1 },
    },
    icon: { get: (b) => yesNo(b.levels.some((l) => !!str(buffRow(b, l).icon_path))) },
  },
  main: ["type", "duration", "maxStacks", "levels"],
  list: ["type", "duration", "maxStacks", "levels"],
  sources: (b) => [
    { table: "buff_level_data", row: `(${b.id}, ${b.levels[0]})` },
    { table: "buff/buff_data", row: `(${b.id}, 1)` },
  ],
};

/** The n-th display value of the description ("{1}" … of buff_desc), as a number. */
function valueField(i: number): KbFieldDef<KbBuff> {
  return {
    format: "number",
    variants: ["level"],
    get: (b, v) => {
      const s = strings(buffRow(b, v.level).desc_value)[i];
      if (s === undefined || s === "") return null;
      const n = Number(s);
      return Number.isFinite(n) ? n : s;
    },
    source: (b, v) => ({ table: "buff_level_data", row: `(${b.id}, ${v.level})`, column: `desc_value[${i}]` }),
  };
}

// ---------------------------------------------------------------- food, calibrations, deviations

const foodKind: KbKindDef<FoodItem> = {
  kind: "food",
  load: async (ctx) => (await loadFood(ctx.getTable, ctx.ev)).items,
  id: (f) => f.id,
  name: (f) => f.name,
  type: (f) => `enum:food.${f.kind}`,
  icons: (f) => (f.icon ? [f.icon] : []),
  iconStyle: "plain",
  quality: (f) => f.quality,
  qualityScale: "item",
  fields: {
    kind: { format: "text", get: (f) => `enum:food.${f.kind}` },
    duration: { format: "s", get: (f) => (f.duration > 0 ? f.duration : null) },
    effect: { format: "text", get: (f) => game(f.buffName) },
  },
  texts: {
    effect: {
      get: (f) => ({ text: f.text, values: f.descValues }),
      source: (f) => ({ table: "buff_level_data", row: `(${f.buffId}, 1)`, column: "buff_desc" }),
    },
  },
  facets: ["kind", "rarity", "category"],
  filters: {
    // what the effect changes (food.ts foodCategories: by its attribute changes)
    category: {
      get: (f) => foodCategories(f).map((c, i) => ({ key: c, label: `enum:foodCategory.${c}`, order: c === "other" ? 99 : i })),
    },
  },
  main: ["kind", "effect", "duration"],
  list: ["kind", "effect", "duration"],
  related: (f) => [{ kind: "buff", id: String(f.buffId) }],
  sources: (f) => [
    { table: "item_data", row: f.id },
    { table: "item_use_para_data", row: f.id },
  ],
};

/** A bullet that guns of the game load, with those guns (weapon ids). */
interface KbAmmo {
  item: AmmoItem;
  guns: string[];
}

/** The sum of a bullet's affixes of one bucket (null if none). */
const ammoAffix = (bucket: string): KbFieldDef<KbAmmo> => ({
  format: "pct",
  get: (a) => {
    const xs = a.item.affixes.filter((x) => x.bucket === bucket);
    return xs.length ? Math.round(xs.reduce((s, x) => s + x.value, 0) * 10000) / 10000 : null;
  },
  source: (a) => ({ table: "gun_accessory_attr_data", row: a.item.kind, column: "affix_list" }),
});

const ammoKind: KbKindDef<KbAmmo> = {
  kind: "ammo",
  // the bullets of the guns' calibers (not the turrets' or another mode's)
  load: async (ctx) => {
    const [data, guns] = await Promise.all([loadAmmo(ctx.getTable, ctx.ev), loadWeapons(ctx.getTable)]);
    const byId = new Map<string, KbAmmo>();
    for (const w of guns)
      for (const item of ammoFor(data, w)) {
        const a = byId.get(item.id) ?? { item, guns: [] };
        a.guns.push(w.id);
        byId.set(item.id, a);
      }
    return [...byId.values()].sort((a, b) => Number(a.item.id) - Number(b.item.id));
  },
  id: (a) => a.item.id,
  name: (a) => a.item.name,
  icons: (a) => (a.item.icon ? [a.item.icon] : []),
  iconStyle: "plain",
  quality: (a) => a.item.quality,
  qualityScale: "item",
  fields: {
    attackBonus: ammoAffix("attackPct"),
    psiBonus: ammoAffix("psiPct"),
    guns: { format: "number", get: (a) => a.guns.length },
  },
  texts: {
    desc: {
      get: (a) => (isGameText(a.item.desc) ? { text: a.item.desc, values: [] } : null),
      source: (a) => ({ table: "item_data", row: a.item.id, column: "short_desc" }),
    },
    effect: {
      get: (a) => (a.item.buffId && isGameText(a.item.buffText) ? { text: a.item.buffText, values: a.item.descValues } : null),
      source: (a) => ({ table: "buff_level_data", row: `(${a.item.buffId}, 1)`, column: "buff_desc" }),
    },
  },
  facets: ["rarity", "weaponType"],
  filters: {
    // the types of the guns that load the bullet
    weaponType: {
      load: async (ctx) => {
        const kinds = new Map((await loadKbWeapons(ctx)).map((w) => [w.id, w.kind]));
        return (a) => {
          const out: KbFacetOption[] = [];
          for (const id of a.guns) {
            const o = textOption(kinds.get(id));
            if (o && !out.some((x) => x.key === o.key)) out.push(o);
          }
          return out;
        };
      },
    },
  },
  main: ["attackBonus", "psiBonus", "guns"],
  list: ["attackBonus", "psiBonus", "guns"],
  related: (a) => [
    ...(a.item.buffId ? [{ kind: "buff" as const, id: String(a.item.buffId) }] : []),
    { kind: "item" as const, id: a.item.id },
    ...a.guns.map((id) => ({ kind: "weapon" as const, id })),
  ],
  sources: (a) => [
    { table: "item_data", row: a.item.id },
    { table: "gun_accessory_bullet_map_data" },
    { table: "gun_accessory_item_to_accessory_map_data", row: a.item.id },
    { table: "gun_accessory_attr_data", row: a.item.kind },
  ],
};

/** A change of the style buff (its own logic tree): the sum of the changes of one attribute, null if none. */
const styleField = (attr: string): KbFieldDef<CalibPrint> => ({
  format: "pct",
  get: (c) => {
    const xs = c.effect.effects.filter((e) => e.attr === attr);
    return xs.length ? Math.round(xs.reduce((s, e) => s + e.value, 0) * 10000) / 10000 : null;
  },
  source: (c) => ({ table: "buff_level_data", row: `(${c.buffId}, ${c.level})`, column: "params" }),
});

const calibrationKind: KbKindDef<CalibPrint> = {
  kind: "calibration",
  load: async (ctx) => (await loadCalibrations(ctx.getTable, ctx.ev)).prints,
  id: (c) => c.id,
  name: (c) => c.name,
  type: (c) => game(c.style),
  icons: (c) => (c.icon ? [c.icon] : []),
  iconStyle: "plain",
  quality: (c) => c.quality,
  qualityScale: "item",
  fields: {
    style: { format: "text", get: (c) => game(c.style) },
    attackMin: { format: "pct", get: (c) => c.attack?.min ?? null },
    attackMax: { format: "pct", get: (c) => c.attack?.max ?? null },
    subs: { format: "number", get: (c) => c.subs.length },
    seasonal: { format: "text", get: (c) => (c.seasonal ? "enum:yes" : "enum:no") },
    fireRate: styleField("weapon_rpm_add_rate"),
    boltSpeed: styleField("weapon_plug_speed_add_rate"),
    postFireDelay: styleField("weapon_shootbackswing_plug_time_reduce"),
    reloadEff: styleField("weapon_reload_time_reduce"),
    styleAttack: styleField("attack"),
  },
  texts: {
    style: {
      get: (c) => ({ text: c.text, values: c.descValues }),
      source: (c) => ({ table: "buff_level_data", row: `(${c.buffId}, ${c.level})`, column: "buff_desc" }),
    },
  },
  facets: ["style", "rarity", "seasonal"],
  main: ["style", "attackMin", "attackMax", "subs", "seasonal"],
  list: ["style", "attackMin", "attackMax", "subs", "seasonal"],
  related: (c) => (c.buffId ? [{ kind: "buff", id: String(c.buffId) }] : []),
  sources: (c) => [
    { table: "gun_correct_print_data", row: c.id },
    { table: "item_data", row: c.id },
  ],
};

/** A text of a deviation: "{0}" … are formulas of the Skill Rating (deviation_degree). */
const ratedText = (text: GameText, formulas: string[], rating: number): KbTextValue => ({
  text,
  values: formulas.map((f) => {
    const n = formulaValue(f, rating);
    return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : f;
  }),
  zeroBased: true,
});

const deviationSkill = (kind: "battle" | "ultimate") => ({
  variants: ["level" as const],
  get: (d: CombatDeviation, v: Required<KbVariant>): KbTextValue | null => {
    const s = d.skills.find((x) => x.kind === kind);
    return s ? ratedText(s.text, s.values, v.level) : null;
  },
  source: (d: CombatDeviation) => ({ table: "deviation_combat_config_data", row: d.id }),
});

/** Name of a deviation's battle skill or ultimate (null: none). */
const skillName = (d: CombatDeviation, kind: "battle" | "ultimate") => {
  const s = d.skills.find((x) => x.kind === kind);
  return s ? game(s.name) : null;
};

const deviationKind: KbKindDef<CombatDeviation> = {
  kind: "deviation",
  facets: ["role"],
  // the roles of the deviation (deviations.ts: damage, buff, support)
  filters: { role: { get: (d) => d.roles.map((r, i) => ({ key: r, label: `enum:role.${r}`, order: i })) } },
  load: async (ctx) => (await loadDeviations(ctx.getTable, ctx.ev, await ctx.keys(BEHAVIOR_PREFIX))).list,
  id: (d) => d.id,
  name: (d) => d.name,
  icons: (d) => d.icons,
  iconStyle: "plain",
  defaults: () => ({ tier: 1, star: 1, level: 5 }),
  ranges: () => ({ level: [1, 2, 3, 4, 5] }),
  // the battle skill and the ultimate first: the player casts them in every scenario since December
  // 2025; the automatic attack and the command skill exist only in "Deviation: Survive, Capture,
  // Preserve" (research.md "Combat deviations", "Game scenarios")
  fields: {
    battle: { format: "text", get: (d) => skillName(d, "battle") },
    ultimate: { format: "text", get: (d) => skillName(d, "ultimate") },
    skill: { format: "text", get: (d) => game(d.normal.name) },
    control: { format: "text", get: (d) => game(d.control.name) },
    powerRegen: { format: "number", get: (d) => d.powerRegen || null },
  },
  texts: {
    battle: deviationSkill("battle"),
    ultimate: deviationSkill("ultimate"),
    skill: {
      variants: ["level"],
      get: (d, v) => ratedText(d.normal.text, d.normal.values, v.level),
      source: (d) => ({ table: "deviation_combat_config_data", row: d.id, column: "normal_skill_desc" }),
    },
    control: {
      get: (d) => ({ text: d.control.text, values: [] }),
      source: (d) => ({ table: "deviation_combat_config_data", row: d.id, column: "control_skill_desc" }),
    },
  },
  main: ["battle", "ultimate"],
  list: ["battle", "ultimate"],
  sources: (d) => [
    { table: "deviation_combat_config_data", row: d.id },
    { table: "deviation_base_data", row: d.id },
  ],
};

// ---------------------------------------------------------------- items

export interface KbItem {
  id: string;
  row: Row;
  /** Recipe, shops and rewards of this item (only with the detail of its page). */
  x?: ItemExtra | null;
}

const CRATE_ENUM = (k: CrateKind | null) => (k ? `enum:crate.${k}` : null);

/** Rows of a grid of the possible items of one crate kind (the base list of the reward gift). */
const lootGrid = (kind: CrateKind): KbGridDef<KbItem> => ({
  columns: ["item", "amount"],
  rows: (i) => {
    const r = i.x?.reward;
    const gift = r?.gifts.find((g) => g.kind === kind);
    return (r && gift ? (r.loot[gift.id] ?? []) : []).map((l) => [
      { value: l.item, ref: { kind: "item" as const, id: l.item } },
      { value: l.amount, format: "number" as const, source: { table: "client/gift_input_data_client", row: `(${gift?.id}, 2000)`, column: "common_items" } },
    ]);
  },
});

const rewardSource = (i: KbItem): KbSource => ({ table: `tree/buff_${i.x?.reward?.buff ?? ""}_1` });
const tierBelow = (i: KbItem, n: number): number | null => i.x?.reward?.tiers[n]?.below ?? null;

const itemKind: KbKindDef<KbItem> = {
  kind: "item",
  load: async (ctx) => {
    const items = await tableOf(ctx, "data/item_data");
    const out: KbItem[] = [];
    for (const id in items) {
      const row = items[id];
      if (!isGameText(row.name)) continue;
      out.push({ id, row });
    }
    return out.sort((a, b) => Number(a.id) - Number(b.id));
  },
  id: (i) => i.id,
  name: (i) => i.row.name ?? i.id,
  type: (i) => game(i.row.item_type_name),
  icons: (i) => [str(i.row.icon), str(i.row.forge_icon)].filter(Boolean),
  iconStyle: "plain",
  quality: (i) => num(i.row.quality),
  qualityScale: "item",
  fields: {
    type: { format: "text", get: (i) => game(i.row.item_type_name) },
    weight: { format: "number", get: (i) => (typeof i.row.weight === "number" ? i.row.weight : null) },
    stack: { format: "number", get: (i) => (typeof i.row.stack_num === "number" ? i.row.stack_num : null) },
    durability: { format: "number", get: (i) => (typeof i.row.durability === "number" ? i.row.durability : null) },
    // a dish whose recipe adds a random reward (the counter of the crates it gave lately)
    crateTierLow: { format: "number", get: (i) => tierBelow(i, 0), source: rewardSource },
    crateTierHigh: { format: "number", get: (i) => tierBelow(i, 1), source: rewardSource },
    crateStackMax: {
      format: "number",
      get: (i) => i.x?.reward?.counterMax ?? null,
      source: (i) => ({ table: "buff/buff_data", row: `(${i.x?.reward?.counterBuff ?? ""}, 1)`, column: "buff_params" }),
    },
    crateDecay: {
      format: "s",
      get: (i) => i.x?.reward?.counterDecay ?? null,
      source: (i) => ({ table: `tree/buff_${i.x?.reward?.counterBuff ?? ""}_1`, column: "NodeBuffLoopTask.loop_time" }),
    },
    crateLists: {
      format: "number",
      get: (i) => i.x?.reward?.lists ?? null,
      source: () => ({ table: "client/gift_input_data_client" }),
    },
  },
  detail: async (i, ctx) => ({ ...i, x: await loadItemExtra(ctx.getTable, i.id) }),
  grids: {
    recipe: {
      columns: ["slot", "ingredient", "amount"],
      rows: (i) =>
        (i.x?.recipe ?? []).map((c) => [
          { value: c.slot, format: "number" },
          { value: c.item, ref: { kind: "item", id: c.item } },
          { value: c.amount, format: "number", source: { table: "forge_choice_material_data", column: "item_num" } },
        ]),
    },
    crateOdds: {
      columns: ["crate", "chanceTier1", "chanceTier2", "chanceTier3"],
      rows: (i) => {
        const r = i.x?.reward;
        return (r?.gifts ?? []).map((g) => [
          { value: CRATE_ENUM(g.kind) ?? g.id, format: "text" },
          ...[0, 1, 2].map((n) => ({
            value: r?.tiers[n]?.chances.get(g.id) ?? 0,
            format: "pct" as const,
            source: { table: `tree/buff_${r?.buff ?? ""}_1`, column: "NodeBuffRandomTask.probability_dict" },
          })),
        ]);
      },
    },
    shops: {
      columns: ["place", "currency", "price", "limit"],
      rows: (i) =>
        (i.x?.shops ?? []).map((o) => [
          o.place ? { value: { game: o.place } } : { value: null },
          { value: o.currency, ref: { kind: "item", id: o.currency } },
          { value: o.price, format: "number", source: { table: "npc_store_data", row: o.offer, column: "coin_num" } },
          { value: o.limit, format: "number", source: { table: "npc_store_data", row: o.offer, column: "limit_buy_num" } },
        ]),
    },
    found: {
      columns: ["foundIn", "tier", "chance"],
      rows: (i) =>
        (i.x?.found ?? []).map((f) => [
          { value: `enum:found.${f.kind}`, format: "text" },
          { value: f.tier, format: "number" },
          { value: f.chance, format: "pct", source: { table: "client/gift_drop_normal_data_client", row: f.pool, column: "weight_lst" } },
        ]),
    },
    ...Object.fromEntries(CRATE_KINDS.map((k) => [`loot${k[0].toUpperCase()}${k.slice(1)}`, lootGrid(k)])),
  },
  related: (i) => {
    const x = i.x;
    const out: KbRef[] = [];
    for (const id of [x?.recipeItem, x?.dish, ...(x?.shops ?? []).map((o) => o.currency)])
      if (id && !out.some((r) => r.id === id)) out.push({ kind: "item", id });
    return out;
  },
  texts: {
    desc: {
      get: (i) => (i.row.short_desc ? { text: i.row.short_desc, values: [] } : null),
      source: (i) => ({ table: "item_data", row: i.id, column: "short_desc" }),
    },
    source: {
      get: (i) => (i.row.gain_path ? { text: i.row.gain_path, values: [] } : null),
      source: (i) => ({ table: "item_data", row: i.id, column: "gain_path" }),
    },
  },
  facets: ["type", "rarity"],
  main: ["type", "weight", "stack", "durability"],
  list: ["type", "weight", "stack", "durability"],
  sources: (i) => [{ table: "item_data", row: i.id }],
};

// ---------------------------------------------------------------- units

const unitKind: KbKindDef<SummonedUnit> = {
  kind: "unit",
  load: async (ctx) => loadSummonedUnits(ctx.getTable, await ctx.keys(THROW_TREE_PREFIX)),
  id: (u) => u.id,
  name: (u) => u.name,
  type: (u) => game(u.itemName),
  icons: (u) => (u.icon ? [u.icon] : []),
  iconStyle: "plain",
  fields: {
    hpPsiFactor: {
      format: "number",
      get: (u) => u.hpPsiFactor,
      source: (u) => ({ table: "combat_inherit_property_data", row: u.unitNo, column: "max_hp" }),
    },
    lifetime: {
      format: "s",
      get: (u) => (u.lifetime > 0 ? u.lifetime : null),
      source: (u) => ({ table: `tree/${u.tree}`, column: "summon_data.duration" }),
    },
    maxCount: {
      format: "number",
      get: (u) => u.maxCount,
      source: (u) => ({ table: `tree/${u.tree}`, column: "summon_data.max_summon" }),
    },
    createdBy: {
      format: "text",
      get: (u) => game(u.itemName),
      source: (u) => ({ table: "item_data", row: u.itemId, column: "name" }),
    },
  },
  main: ["createdBy", "hpPsiFactor", "lifetime", "maxCount"],
  list: ["createdBy", "hpPsiFactor", "lifetime", "maxCount"],
  related: (u) => [{ kind: "item", id: u.itemId }],
  sources: (u) => [
    { table: "combat_prototype_data", row: u.id },
    { table: "combat_inherit_property_data", row: u.unitNo },
    { table: "item_behavior_data", row: u.itemId },
    { table: `tree/${u.tree}` },
  ],
};

// ---------------------------------------------------------------- enemies

/** An enemy of the game data (the catalog of lib/enemies.ts, the loader of the calculator). */
export interface KbEnemy {
  e: EnemyEntry;
  /** The whole catalog (a function: the record of a page stays small for the diff of the data page). */
  cat: () => EnemyCatalog;
  /** Levels with HP in any mode, ascending. */
  levels: number[];
  /** The codex row (client/book_collect_model_data), null without one. */
  codex: Row | null;
  /** What the buffs of the boss skills do to the boss itself (ENEMY_SKILL_BUFFS), empty for most enemies. */
  skills: EnemySkill[];
}

/** One effect of a skill buff on its caster: the phase, the attribute, the value, the life time (null: none). */
export interface EnemySkill {
  phase: string;
  buff: string;
  attr: string;
  value: number;
  seconds: number | null;
}

/**
 * Buffs that boss skills cast on the boss itself: prototype → [phase, buff]. Neither the AI tree that
 * picks the skill nor the behaviour file that casts the buff is read by the app, so the ids are listed
 * here; the effects (attribute, value, life time) are read from the logic tree of the buff.
 * fork: the tuning fork phases (green and blue); wings: the wing volley; dissonance: the
 * Dissonance Variation shield; window: the vulnerability after it.
 */
const ENEMY_SKILL_BUFFS: Record<string, [phase: string, buff: number][]> = {
  "421111": [
    ["fork", 970110306],
    ["wings", 970110338],
    ["dissonance", 970110338],
    ["window", 970110262],
  ],
};
const SKILL_ATTRS = new Set(["ignore_dam_rate", "hurt_deepen_rate"]);

const ENEMY_MODE_FIELDS: Record<string, string> = { hpNovice: "00", hpSolo: "01", hpSquad: "02", hpRaid: "03" };
const SPECIES_KEYS = ["none", "metas", "deviants", "rosetta", "vultures", "animals", "machines", "greatOnes", "deviations"];
const CLASS_KEYS: Record<number, string> = { 1: "normal", 2: "elite", 3: "boss", 5: "leader" };
/** The classes from weak to strong (the order of lists and filters). */
const CLASS_ORDER = ["normal", "elite", "leader", "boss"];

const loadKbEnemies = shared(async (ctx): Promise<KbEnemy[]> => {
  const [d, codex] = await Promise.all([loadEnemies(ctx.getTable), tableOf(ctx, "client/book_collect_model_data")]);
  if (!d) return [];
  const list: KbEnemy[] = d.catalog.enemies.map((e) => {
    const levels = new Set<number>();
    for (const [mode] of e.modes) for (const l of levelsOf(d.catalog, e, String(mode))) levels.add(l);
    return {
      e,
      cat: () => d.catalog,
      levels: [...levels].sort((a, b) => a - b),
      codex: (e.codex && codex[e.codex]) || null,
      skills: [],
    };
  });
  for (const x of list) {
    for (const [phase, buff] of ENEMY_SKILL_BUFFS[x.e.id] ?? []) {
      try {
        const r = await ctx.ev.evaluate(buff, 1);
        for (const f of r.effects) {
          if (f.target !== "self" || !SKILL_ATTRS.has(f.attr)) continue;
          x.skills.push({ phase, buff: String(buff), attr: f.attr, value: f.value, seconds: f.duration > 0 ? f.duration : null });
        }
      } catch {
        // the tree is not in the data: no skill rows
      }
    }
  }
  return list;
});

/** The default level: 50, else the nearest level with HP. */
const enemyLevel = (x: KbEnemy): number =>
  x.levels.length ? x.levels.reduce((a, b) => (Math.abs(b - 50) < Math.abs(a - 50) ? b : a)) : 1;

/** The unit no of a prototype, level and mode (11 digits). */
const unitNo = (id: string, level: number, mode: string) => `${id}${String(level).padStart(3, "0")}${mode}`;

const hpField = (mode: string): KbFieldDef<KbEnemy> => ({
  format: "number",
  variants: ["level"],
  get: (x, v) => (levelsOf(x.cat(), x.e, mode).includes(v.level) ? baseHp(x.cat(), x.e, mode, v.level) : null),
  source: (x, v) => ({ table: "combat_property_data", row: unitNo(x.e.id, v.level, mode), column: "max_hp" }),
});

/** The HP levels of the table: the first, every tenth, the last. */
const hpLevels = (x: KbEnemy): number[] => {
  const out = x.levels.filter((l, i) => i === 0 || i === x.levels.length - 1 || l % 10 === 0);
  return [...new Set(out)];
};

const firstPhase = (x: KbEnemy) => simPhases(x.e)[0] ?? null;

/** Defense attributes with a name of the UI (components/kb/labels.ts, "enemy.attr.<attr>"). */
const ENEMY_ATTRS = new Set([
  "ignore_dam_rate",
  "hurt_deepen_rate",
  "max_hp",
  "ignore_crit_dam_rate",
  "ignore_weak_dam_rate",
  "attack_type_ignore_dam_rate_remote",
  "attack_type_ignore_dam_rate_dot",
  "attack_type_ignore_dam_remote",
  "attack_type_ignore_dam_dot",
  "attack_type_ignore_dam_melee",
  ...["physics", "fire", "ice", "lightning", "explode"].flatMap((e) => [
    `element_type_ignore_dam_rate_${e}`,
    `element_type_ignore_dam_${e}`,
  ]),
]);
const enemyEnum = (s: string) => `enum:enemy.${s}`;

/**
 * HP in a squad of n players (2–4): the squad HP of the level × the players factor of the class (the
 * table that also adjusts the units of a dungeon with a team; no grade, no scenario factor).
 */
const hpTeamField = (n: number): KbFieldDef<KbEnemy> => ({
  format: "number",
  variants: ["level"],
  get: (x, v) =>
    levelsOf(x.cat(), x.e, "02").includes(v.level)
      ? enemyHp(x.cat(), x.e, { id: x.e.id, mode: "02", level: v.level, grade: 0, players: n, stage: 0 }).total
      : null,
  source: (x, v) => ({ table: "combat_property_data", row: unitNo(x.e.id, v.level, "02"), column: "max_hp" }),
});

const skillSource = (x: KbEnemy, attr: string): KbSource => ({
  table: "buff/buff_data",
  row: `(${x.skills.find((k) => k.attr === attr)?.buff ?? ""}, 1)`,
  column: "logic_tree_data",
});

/** The value of an attribute that the skill buffs of the boss give it (the largest one), null without one. */
const skillField = (attr: string): KbFieldDef<KbEnemy> => ({
  format: "pct",
  get: (x) => {
    const v = x.skills.filter((k) => k.attr === attr).map((k) => k.value);
    return v.length ? Math.max(...v) : null;
  },
  source: (x) => skillSource(x, attr),
});
const buffCell = (id: string): KbGridCell => ({ value: id, format: "id", ref: { kind: "buff", id } });

const enemyKind: KbKindDef<KbEnemy> = {
  kind: "enemy",
  load: loadKbEnemies,
  id: (x) => x.e.id,
  name: (x) => x.e.name as GameText,
  type: (x) => enemyEnum(`class.${CLASS_KEYS[x.e.cls] ?? "normal"}`),
  icons: (x) => (x.e.icon ? [x.e.icon] : []),
  iconStyle: "plain",
  defaults: (x) => ({ tier: 1, star: 1, level: enemyLevel(x) }),
  ranges: (x) => ({ level: x.levels }),
  fields: {
    class: {
      format: "text",
      get: (x) => enemyEnum(`class.${CLASS_KEYS[x.e.cls] ?? "normal"}`),
      sort: (x) => CLASS_ORDER.indexOf(CLASS_KEYS[x.e.cls] ?? "normal"),
      source: (x) => ({ table: "combat_prototype_data", row: x.e.id, column: "unit_prototype" }),
    },
    species: {
      format: "text",
      get: (x) => enemyEnum(`species.${SPECIES_KEYS[x.e.species] ?? "none"}`),
      source: (x) => ({ table: "combat_prototype_data", row: x.e.id, column: "unit_species" }),
    },
    ...Object.fromEntries(Object.entries(ENEMY_MODE_FIELDS).map(([f, m]) => [f, hpField(m)])),
    ...Object.fromEntries([2, 3, 4].map((n) => [`hpTeam${n}`, hpTeamField(n)])),
    levelMin: { format: "number", get: (x) => x.levels[0] ?? null },
    levelMax: { format: "number", get: (x) => x.levels[x.levels.length - 1] ?? null },
    gradeMax: {
      format: "x",
      get: (x) => {
        const g = gradesOf(x.cat(), x.e).filter((n) => n < 99);
        return g.length ? Math.max(...g.map((n) => gradeFactor(x.cat(), x.e, n))) : null;
      },
      source: (x) => ({ table: "combat_difficulty_prototype_data", row: `${x.e.id}09`, column: "max_hp" }),
    },
    grade99: {
      format: "x",
      get: (x) => (gradesOf(x.cat(), x.e).includes(99) ? gradeFactor(x.cat(), x.e, 99) : null),
      source: (x) => ({ table: "combat_difficulty_prototype_data", row: `${x.e.id}99`, column: "max_hp" }),
    },
    players4: {
      format: "x",
      get: (x) => playersFactor(x.cat(), x.e.cls, 4),
      source: (x) => ({ table: "combat_unit_property_auto_adjust_data", row: `(${x.e.cls}, 4)`, column: "max_hp" }),
    },
    weakRate: {
      format: "x",
      get: (x) => {
        const w = partsOf(x.e).filter((p) => p[1] === 1);
        return w.length ? Math.max(...w.map((p) => p[2])) : null;
      },
      source: (x) => ({ table: `unit_triggers/${x.e.trigger ?? ""}`, column: "body_params.body_list.dam_rate" }),
    },
    bodyRate: {
      format: "x",
      get: (x) => {
        const b = defaultParts(x.e).body;
        return partsOf(x.e).find((p) => p[0] === b)?.[2] ?? null;
      },
      source: (x) => ({ table: `unit_triggers/${x.e.trigger ?? ""}`, column: "body_params.body_list.dam_rate" }),
    },
    damageReduction: {
      format: "pct",
      get: (x) => x.e.defense?.damageReduction ?? null,
      source: (x) => ({ table: "combat_prototype_data", row: x.e.id, column: "init_buff_dict" }),
    },
    vulnerability: {
      format: "pct",
      get: (x) => x.e.defense?.vulnerability ?? null,
      source: (x) => ({ table: "combat_prototype_data", row: x.e.id, column: "init_buff_dict" }),
    },
    phases: { format: "number", get: (x) => (x.e.phases?.length ? x.e.phases.length : null) },
    phaseAt: {
      format: "pct",
      get: (x) => firstPhase(x)?.at ?? null,
      source: (x) => ({ table: "buff/buff_data", row: `(${firstPhase(x)?.buff ?? ""}, 1)`, column: "logic_tree_data" }),
    },
    phaseLock: {
      format: "pct",
      get: (x) => {
        const p = firstPhase(x);
        return p && p.kind === "lock" ? p.lock : null;
      },
      source: (x) => ({ table: "buff/buff_data", row: `(${firstPhase(x)?.buff ?? ""}, 1)`, column: "logic_tree_data" }),
    },
    phaseSeconds: {
      format: "s",
      get: (x) => firstPhase(x)?.seconds ?? null,
      source: (x) => ({ table: "buff/buff_data", row: `(${firstPhase(x)?.buff ?? ""}, 1)`, column: "logic_tree_data" }),
    },
    floor: {
      format: "pct",
      get: (x) => x.e.floor ?? null,
      source: (x) => ({ table: "combat_prototype_data", row: x.e.id, column: "init_buff_dict" }),
    },
    skillReduction: skillField("ignore_dam_rate"),
    skillVulnerability: skillField("hurt_deepen_rate"),
    skillVulnerabilitySeconds: {
      format: "s",
      get: (x) => x.skills.find((k) => k.attr === "hurt_deepen_rate")?.seconds ?? null,
      source: (x) => skillSource(x, "hurt_deepen_rate"),
    },
  },
  texts: {
    codex: {
      get: (x) => (x.codex && isGameText(x.codex.content1) ? { text: x.codex.content1 as GameText, values: [] } : null),
      source: (x) => ({ table: "client/book_collect_model_data", row: x.e.codex, column: "content1" }),
    },
  },
  tables: {
    hp: { rows: "level", columns: ["hpNovice", "hpSolo", "hpSquad", "hpRaid"], values: hpLevels },
  },
  grids: {
    parts: {
      columns: ["part", "partType", "partRate"],
      rows: (x) =>
        partsOf(x.e).map((p) => {
          const source = { table: `unit_triggers/${x.e.trigger ?? ""}`, row: p[0], column: "dam_rate" };
          return [
            // the identifier of the game data: the page shows a readable name (lib/enemy-parts.ts)
            { value: `enum:part:${p[0]}`, format: "text" },
            { value: enemyEnum(`part.${p[1]}`), format: "text" },
            { value: p[2], format: "x", source },
          ];
        }),
    },
    defense: {
      columns: ["attribute", "value", "buff", "condition"],
      rows: (x) =>
        (x.e.effects ?? []).map(([attr, v, buff, cond]) => [
          // the game's name when the attribute has a page, else the name of the UI
          { value: ENEMY_ATTRS.has(attr) ? enemyEnum(`attr.${attr}`) : attr, format: "text", ref: { kind: "attr", id: attr } },
          {
            value: v,
            format: attr === "max_hp" && Math.abs(v) >= 5 ? "number" : /ignore_dam_(remote|dot|melee|fire|ice|lightning|explode|physics)$/.test(attr) ? "number" : "pct",
            source: { table: "buff/buff_data", row: `(${buff}, 1)`, column: "logic_tree_data" },
          },
          buffCell(buff),
          { value: enemyEnum(cond ? "cond.conditional" : "cond.static"), format: "text" },
        ]),
    },
    phases: {
      columns: ["phaseKind", "phaseAt", "phaseLock", "phaseSeconds", "buff"],
      rows: (x) =>
        (x.e.phases ?? []).map((p) => {
          const source = { table: "buff/buff_data", row: `(${p.buff}, 1)`, column: "logic_tree_data" };
          return [
            { value: enemyEnum(`phase.${p.full ? "full" : p.kind}`), format: "text" },
            p.at === null ? { value: enemyEnum("at.skill"), format: "text" } : { value: p.at, format: "pct", source },
            p.kind === "lock" ? { value: p.lock, format: "pct", source } : { value: null },
            p.seconds === null ? { value: enemyEnum("until.mechanic"), format: "text" } : { value: p.seconds, format: "s", source },
            buffCell(p.buff),
          ];
        }),
    },
    skills: {
      columns: ["skillPhase", "attribute", "value", "phaseSeconds"],
      rows: (x) =>
        x.skills.map((k) => {
          const source = { table: "buff/buff_data", row: `(${k.buff}, 1)`, column: "logic_tree_data" };
          return [
            { value: enemyEnum(`skill.${k.phase}`), format: "text" },
            { value: enemyEnum(`attr.${k.attr}`), format: "text", ref: { kind: "attr", id: k.attr } },
            { value: k.value, format: "pct", source },
            k.seconds === null ? { value: enemyEnum("until.mechanic"), format: "text" } : { value: k.seconds, format: "s", source },
          ];
        }),
    },
    grades: {
      columns: ["grade", "factor"],
      rows: (x) =>
        gradesOf(x.cat(), x.e).map((n) => [
          { value: n, format: "number" },
          {
            value: gradeFactor(x.cat(), x.e, n),
            format: "x",
            source: { table: "combat_difficulty_prototype_data", row: `${x.e.id}${String(n).padStart(2, "0")}`, column: "max_hp" },
          },
        ]),
    },
    players: {
      columns: ["players", "factor"],
      rows: (x) =>
        [1, 2, 3, 4].map((n) => [
          { value: n, format: "number" },
          {
            value: playersFactor(x.cat(), x.e.cls, n),
            format: "x",
            source: { table: "combat_unit_property_auto_adjust_data", row: `(${x.e.cls}, ${n})`, column: "max_hp" },
          },
        ]),
    },
    stages: {
      columns: ["stage", "stageRange", "factor"],
      rows: (x) => {
        const level = enemyLevel(x);
        return x.cat().stages.map((s) => [
          { value: s.id, format: "id" },
          { value: enemyEnum(`range.${s.range}`), format: "text" },
          {
            value: stageFactor(x.cat(), s.id, x.e.cls, level),
            format: "x",
            source: { table: "season_monster_difficulty_adjustment_data", row: String(s.id), column: "max_hp" },
          },
        ]);
      },
    },
  },
  main: ["class", "species", "levelMin", "levelMax", "hpSolo", "hpSquad", "gradeMax", "players4", "weakRate", "phases", "floor"],
  list: ["class", "species", "hpSolo", "hpSquad", "levelMin", "levelMax", "weakRate", "phases", "skillReduction"],
  facets: ["class", "species", "phase", "weak", "skillPhase"],
  filters: {
    phase: { get: (x) => yesNo(!!x.e.phases?.length) },
    // a boss skill changes the boss (shield or vulnerability of a skill phase: the grid `skills`)
    skillPhase: { get: (x) => yesNo(x.skills.length > 0) },
    weak: { get: (x) => yesNo(partsOf(x.e).some((p) => p[1] === 1)) },
  },
  related: (x) => {
    const ids = new Set<string>([...(x.e.init ?? []), ...(x.e.phases ?? []).map((p) => p.buff)]);
    return [...ids].slice(0, 12).map((id) => ({ kind: "buff" as const, id }));
  },
  sources: (x) => {
    const lv = enemyLevel(x);
    const out: KbSource[] = [{ table: "combat_prototype_data", row: x.e.id }];
    for (const [mode] of x.e.modes) out.push({ table: "combat_property_data", row: unitNo(x.e.id, lv, String(mode)), column: "max_hp" });
    if (x.e.grade !== undefined) out.push({ table: "combat_difficulty_prototype_data", row: `${x.e.id}01` });
    out.push({ table: "combat_unit_property_auto_adjust_data", row: `(${x.e.cls}, 1)` });
    if (x.e.trigger) out.push({ table: `unit_triggers/${x.e.trigger}` });
    if (x.e.codex) out.push({ table: "client/book_collect_model_data", row: x.e.codex });
    return out;
  },
};

// ---------------------------------------------------------------- dungeons

/** A dungeon or instance of the game data (dungeon_config_data): its name, difficulty, level and size. */
export interface KbDungeon {
  id: string;
  row: Row;
}

const dungeonKind: KbKindDef<KbDungeon> = {
  kind: "dungeon",
  load: async (ctx) => {
    const rows = await tableOf(ctx, "data/dungeon_config_data");
    return Object.keys(rows)
      .filter((id) => /^\d+$/.test(id) && isGameText(rows[id].dungeon_name))
      .sort((a, b) => Number(a) - Number(b))
      .map((id) => ({ id, row: rows[id] }));
  },
  id: (d) => d.id,
  name: (d) => d.row.dungeon_name as GameText,
  type: (d) => game(d.row.difficulty_text as GameText),
  fields: {
    difficulty: {
      format: "text",
      get: (d) => game(d.row.difficulty_text as GameText),
      // the game's order of the difficulties (Normal, Hard, Pro, Nightmare)
      sort: (d) => num(d.row.difficulty_val) || null,
      source: (d) => ({ table: "dungeon_config_data", row: d.id, column: "difficulty_text" }),
    },
    level: {
      format: "number",
      get: (d) => num(d.row.monster_level) || null,
      source: (d) => ({ table: "dungeon_config_data", row: d.id, column: "monster_level" }),
    },
    recommendedLevel: {
      format: "number",
      get: (d) => num(d.row.recommand_level) || null,
      source: (d) => ({ table: "dungeon_config_data", row: d.id, column: "recommand_level" }),
    },
    players: {
      format: "number",
      get: (d) => num(d.row.recommend_num) || null,
      source: (d) => ({ table: "dungeon_config_data", row: d.id, column: "recommend_num" }),
    },
  },
  texts: {
    description: {
      get: (d) => (isGameText(d.row.dungeon_description) ? { text: d.row.dungeon_description as GameText, values: [] } : null),
      source: (d) => ({ table: "dungeon_config_data", row: d.id, column: "dungeon_description" }),
    },
  },
  facets: ["difficulty", "players", "recommendedLevel", "level"],
  main: ["difficulty", "level", "recommendedLevel", "players"],
  list: ["difficulty", "recommendedLevel", "players", "level"],
  sources: (d) => [{ table: "dungeon_config_data", row: d.id }],
};

// ---------------------------------------------------------------- game rules

export interface KbAttr {
  id: string;
  row: Row;
}

/** Character attributes with val_type 2 are rates (fractions). */
const attrFormat = (a: KbAttr) => (num(a.row.val_type) === 2 ? "pct" : "number");

const attrKind: KbKindDef<KbAttr> = {
  kind: "attr",
  load: async (ctx) => {
    const rows = await tableOf(ctx, "data/char_property_data");
    return Object.keys(rows)
      .sort()
      .map((id) => ({ id, row: rows[id] }));
  },
  id: (a) => a.id,
  name: (a) => a.row.attr_chs_name ?? a.id,
  type: (a) => str(a.row.attr_id) || null,
  fields: {
    min: { format: "pct", formatOf: attrFormat, get: (a) => num(a.row.min_val), source: (a) => ({ table: "char_property_data", row: a.id, column: "min_val" }) },
    max: { format: "pct", formatOf: attrFormat, get: (a) => num(a.row.max_val), source: (a) => ({ table: "char_property_data", row: a.id, column: "max_val" }) },
    init: { format: "pct", formatOf: attrFormat, get: (a) => num(a.row.init_val), source: (a) => ({ table: "char_property_data", row: a.id, column: "init_val" }) },
    attrId: { format: "id", get: (a) => str(a.row.attr_id) || null },
    key: { format: "id", get: (a) => a.id },
  },
  facets: ["valueKind"],
  filters: {
    // val_type 2: a rate (shown in percent), else a plain number
    valueKind: { get: (a) => (num(a.row.val_type) === 2 ? { key: "rate", label: "enum:valueKind.rate", order: 0 } : { key: "number", label: "enum:valueKind.number", order: 1 }) },
  },
  main: ["key", "attrId", "min", "max", "init"],
  list: ["attrId", "min", "max", "init"],
  sources: (a) => [{ table: "char_property_data", row: a.id }],
};

export interface KbFormula {
  id: string;
  module: string;
  data: Record<string, unknown>;
}

const FORMULA_MODULES: Record<string, string> = {
  damage: "module/formula_data/damage_formula",
};
const count = (v: unknown) => (Array.isArray(v) ? v.length : null);

const formulaKind: KbKindDef<KbFormula> = {
  kind: "formula",
  load: async (ctx) => {
    const out: KbFormula[] = [];
    for (const id in FORMULA_MODULES) {
      const data = await ctx.getTable(FORMULA_MODULES[id]).catch(() => null);
      if (data && typeof data === "object") out.push({ id, module: FORMULA_MODULES[id], data: data as Record<string, unknown> });
    }
    return out;
  },
  id: (f) => f.id,
  name: (f) => f.module.slice("module/".length),
  fields: {
    version: { format: "id", get: (f) => (typeof f.data.version === "number" ? f.data.version : null) },
    leaves: { format: "number", get: (f) => count(f.data.Leaves) },
    attackerLeaves: { format: "number", get: (f) => count(f.data.AttackerLeaves) },
    targetLeaves: { format: "number", get: (f) => count(f.data.TargetLeaves) },
    exprs: { format: "number", get: (f) => count(f.data.Exprs) },
    targets: { format: "number", get: (f) => count(f.data.Targets) },
  },
  main: ["version", "leaves", "attackerLeaves", "targetLeaves", "exprs", "targets"],
  list: ["version", "leaves", "exprs", "targets"],
  sources: (f) => [{ table: f.module }],
};

export interface KbParam {
  id: string;
  value: Value;
  /** The cache key of the parameters (lib/global-params.ts: the table or, before 2491297, the module). */
  table: string;
}

const paramKind: KbKindDef<KbParam> = {
  kind: "param",
  load: async (ctx) => {
    const params = await loadGlobalParams(ctx.getTable);
    const data = (params?.rows ?? {}) as Record<string, Row | undefined>;
    const table = params?.key ?? GLOBAL_PARAMS_TABLE;
    return Object.keys(data)
      .sort()
      .map((id) => ({ id, value: data[id]?.value ?? null, table }));
  },
  id: (p) => p.id,
  name: (p) => p.id,
  fields: {
    value: {
      format: "number",
      get: (p) => {
        const v = p.value;
        if (typeof v === "number") return v;
        if (typeof v === "string") return v;
        if (isGameText(v)) return { game: v };
        return v === null || v === undefined ? null : JSON.stringify(v);
      },
      source: (p) => ({ table: p.table, row: p.id, column: "value" }),
    },
  },
  facets: ["valueKind"],
  filters: {
    valueKind: {
      get: (p) => {
        const k = typeof p.value === "number" ? "number" : typeof p.value === "string" || isGameText(p.value) ? "text" : p.value === null || p.value === undefined ? null : "list";
        return k && { key: k, label: `enum:valueKind.${k}`, order: ["number", "text", "list"].indexOf(k) };
      },
    },
  },
  main: ["value"],
  list: ["value"],
  sources: (p) => [{ table: p.table, row: p.id }],
};

// ---------------------------------------------------------------- the registry

export const KB_REGISTRY: Record<KbKind, AnyKindDef> = {
  weapon: weaponKind,
  mod: modKind,
  armor: armorKind,
  set: setKind,
  calibration: calibrationKind,
  ammo: ammoKind,
  buff: buffKind,
  food: foodKind,
  hide: hideKind,
  deviation: deviationKind,
  item: itemKind,
  unit: unitKind,
  enemy: enemyKind,
  dungeon: dungeonKind,
  attr: attrKind,
  formula: formulaKind,
  param: paramKind,
};

export const kindDef = (kind: KbKind): AnyKindDef => KB_REGISTRY[kind];
