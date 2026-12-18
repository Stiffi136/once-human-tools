/**
 * Validation of freshly extracted game data, before it is stored.
 *
 * A game update can change the data so that the extraction still "succeeds" but the app cannot
 * use the result: a table has a new bindict tag, a column moved, a table is gone. The tables are
 * decoded only when the calculator uses them, so nothing would notice. This module does what the
 * calculator does, once, on the data in memory:
 *
 *  1. decodes every bindict blob (a format change throws here),
 *  2. reads the Python data modules,
 *  3. runs the loaders of the calculator (weapons, mods, armor with hides, cradle, combat deviations,
 *     keywords) and reads the enemy catalog (enemies.ts) with a
 *     `getTable` that points to the new data, and
 *  4. compares the counts with loose minimums (see LIMITS).
 *
 * The result is a report: "critical" problems mean that the calculator cannot work with this data,
 * "warnings" are single tables, modules or icons that are missing. Runs in the extraction worker
 * and in Node (tests); needs no DOM.
 */
import { decode, isCompactKey, type Value } from "./bindict";
import { BuffEvaluator } from "./buff-effects";
import { loadArmor } from "./armor";
import { loadCradle } from "./cradle";
import { BEHAVIOR_PREFIX, loadDeviations } from "./deviations";
import { RES_ARCHIVE } from "./icons";
import { loadKeywords } from "./keywords";
import { loadMods } from "./mods";
import { readModule, resolveOpcodes } from "./pymodule";
import { decodeCatalog, ENEMY_CATALOG_KEY } from "./enemies";
import type { Issue, ValidationReport } from "./versions";
import { loadWeapons, rawText, type GetTable } from "./weapons";

/**
 * Loose minimums. The game has about 100 weapons, 1,000 mods and 300 armor parts: the limits are
 * far below, so that normal game updates (removed items) pass, and a loader that silently returns
 * almost nothing does not.
 */
export const LIMITS = {
  weapons: 80,
  mods: 500,
  armorParts: 100,
  /** Fraction of weapons that must be complete (tiers, stars, fire rate, magazine). */
  completeWeapons: 0.9,
  /** M82A1 has five tiers; fewer than this means the tier tables are broken. */
  m82a1Tiers: 3,
  /** More tables than this share that cannot be decoded: the format changed. */
  unreadableShare: 0.05,
  /** Tables of the new version compared with the active one. */
  tableShare: 0.5,
  iconShare: 0.5,
  /** The enemy catalog (775 enemies in svn 2464723): fewer than this is a warning. */
  enemies: 300,
} as const;

/** Tables without which the calculator cannot work: a failure here is critical. */
export const CORE_TABLES = [
  "data/gun_blueprint_data",
  "data/gun_blueprint_attr_data",
  "data/gun_base_params_data",
  "data/equip_data",
  "data/equip_origin_data",
  "data/item_data",
  "data/passive_skill_data",
  "data/new_mod_property_data",
  "data/new_mod_level_data",
  "data/equip_blueprint_data",
  "data/equip_blueprint_attr_data",
  "data/buff_level_data",
  "data/char_property_data",
  "buff/buff_data",
  "translate/translate_data_en",
];

/**
 * Tables that the current game data holds but this reader cannot decode (the Python reference tools
 * cannot decode them either). The app does not use them: no warning, so that a warning always
 * means something new.
 */
export const KNOWN_UNDECODABLE = [
  "data/build_part_mode_data",
  "data/build_part_data",
  "data/build_outward_data",
  "data/build_repair_material_data",
  "client/gamepad_custom_key_binding_data",
  "data/build_wallpaper_data",
  "data/pollution_area_collect_replace_data",
  "data/private_settings_custom_box_data",
];

const MODULE_PREFIX = "module/";
const DAMAGE_FORMULA = "module/formula_data/damage_formula";
const isBindict = (key: string) => !/^(module|pyref|texts|derived)\//.test(key);
/** The merged game texts of a language (JSON), as the snapshot and an unchanged incremental reading store them. */
const TEXTS_PREFIX = "texts/";
const seconds = (t0: number) => Math.round((Date.now() - t0)) / 1000;
const msg = (e: unknown) => String((e as Error)?.message || e);

export interface ValidateInput {
  /** Extracted blobs by cache key (extract.ts). */
  items: [string, Uint8Array][];
  /** `ExtractMeta.failed`: files that the extraction could not read. */
  failed?: [string, string][];
  /** Icons that the tables reference and that were found; both 0 or `resArchives` 0 when no icons were read. */
  iconsWanted?: number;
  icons?: number;
  resArchives?: number;
  /** Table count of the active version: a new version with far fewer tables is critical. */
  baselineTables?: number;
  /**
   * Tables of the new game files for that check, when not all of them are stored (the incremental
   * reading keeps only what the app reads): `ExtractMeta.gameTables`.
   */
  gameTables?: number;
  /** Replace the loaders (tests of the checks themselves). */
  loaders?: Partial<Loaders>;
}

export interface Loaders {
  weapons(getTable: GetTable): Promise<{ id: string; name: Value; tiers: unknown[]; stars: unknown[]; rpm: number; magazine: number }[]>;
  mods(getTable: GetTable): Promise<{ mods: unknown[]; levels: unknown[] }>;
  armor(getTable: GetTable, ev: BuffEvaluator): Promise<{ parts: unknown[]; sets: unknown[]; hides?: { hides: unknown[]; bonusAssumed?: boolean } }>;
  cradle(getTable: GetTable, ev: BuffEvaluator): Promise<{ overrides: unknown[] }>;
  /** `treeKeys`: cache keys of the deviations' behaviour trees in the new data. */
  deviations(
    getTable: GetTable,
    ev: BuffEvaluator,
    treeKeys: string[],
  ): Promise<{ list: { skill: unknown[]; attacks: unknown[]; skills: { hits: unknown; effects: unknown[][] }[] }[]; traits: unknown[] }>;
  keywords(getTable: GetTable): Promise<{ list: unknown[]; glossary: Map<unknown, unknown> }>;
}

const REAL_LOADERS: Loaders = {
  weapons: loadWeapons,
  mods: loadMods,
  armor: loadArmor,
  cradle: loadCradle,
  deviations: loadDeviations,
  keywords: loadKeywords,
};

export async function validateExtract(input: ValidateInput): Promise<ValidationReport> {
  const t0 = Date.now();
  const critical: Issue[] = [];
  const warnings: Issue[] = [];
  const counts: Record<string, number> = {};
  const phases: Record<string, number> = {};
  const loaders = { ...REAL_LOADERS, ...input.loaders };
  const blobs = new Map(input.items);

  // a table that the extraction could not read, or that does not decode, is critical when the
  // calculator needs it, a warning otherwise
  const bad = (key: string, code: string, message: string) => {
    (CORE_TABLES.includes(key) ? critical : warnings).push({ code, target: key, message });
  };

  // 1. every bindict blob must decode
  let tp = Date.now();
  let decoded = 0;
  let unreadable = 0;
  for (const [key, blob] of blobs) {
    if (!isBindict(key)) continue;
    try {
      decode(blob, { compact: isCompactKey(key) });
      decoded++;
    } catch (e) {
      if (KNOWN_UNDECODABLE.includes(key) && !CORE_TABLES.includes(key)) counts.knownUndecodable = (counts.knownUndecodable ?? 0) + 1;
      else {
        unreadable++;
        bad(key, "table-unreadable", `cannot be decoded: ${msg(e)}`);
      }
    }
  }
  for (const [key, err] of input.failed ?? []) {
    if (key === "opcode-map") {
      warnings.push({ code: "opcode-map", target: key, message: err });
    } else if (key.startsWith("icon/") || RES_ARCHIVE.test(key)) {
      // single icons: counted below
    } else if (key.startsWith(MODULE_PREFIX)) {
      warnings.push({ code: "module-unreadable", target: key, message: err });
    } else {
      bad(key, "table-failed", `extraction failed: ${err}`);
    }
  }
  for (const key of CORE_TABLES) {
    // the merged texts replace the English translation tables
    if (key === "translate/translate_data_en" && blobs.has(TEXTS_PREFIX + "en")) continue;
    if (!blobs.has(key) && !(input.failed ?? []).some(([k]) => k === key)) {
      critical.push({ code: "table-missing", target: key, message: "not in the game files" });
    }
  }
  counts.tables = [...blobs.keys()].filter(isBindict).length;
  counts.decoded = decoded;
  if (unreadable > counts.tables * LIMITS.unreadableShare) {
    critical.push({
      code: "format-changed",
      message: `${unreadable} of ${counts.tables} tables cannot be decoded: the data format probably changed`,
    });
  }
  const gameTables = input.gameTables ?? counts.tables;
  if (input.baselineTables && gameTables < input.baselineTables * LIMITS.tableShare) {
    critical.push({
      code: "tables-few",
      message: `only ${gameTables} tables, the current version has ${input.baselineTables}`,
    });
  }
  phases.decode = seconds(tp);

  // 2. the Python data modules with the opcode mapping that the app derives from the game
  tp = Date.now();
  const refs = new Map(
    input.items.filter(([k]) => k.startsWith("pyref/")).map(([k, v]) => [k.slice(6), v] as [string, Uint8Array]),
  );
  const opcodes = resolveOpcodes(refs);
  if (opcodes.status.problem && !(input.failed ?? []).some(([k]) => k === "opcode-map")) {
    warnings.push({ code: "opcode-map", target: "opcode-map", message: opcodes.status.problem });
  }
  let modules = 0;
  for (const [key, pyc] of blobs) {
    if (!key.startsWith(MODULE_PREFIX)) continue;
    try {
      readModule(pyc, opcodes.names);
      modules++;
    } catch (e) {
      if (!(input.failed ?? []).some(([k]) => k === key)) {
        warnings.push({ code: "module-unreadable", target: key, message: msg(e) });
      }
    }
  }
  counts.modules = modules;
  if (!blobs.has(DAMAGE_FORMULA)) {
    warnings.push({ code: "formula-missing", target: DAMAGE_FORMULA, message: "not found: the built-in damage formula is used" });
  }
  phases.modules = seconds(tp);

  // 3. the loaders of the calculator, with a getTable on the new data
  tp = Date.now();
  const cache = new Map<string, Promise<Value>>();
  const getTable: GetTable = (key) => {
    let t = cache.get(key);
    if (!t) {
      t = (async () => {
        const blob = blobs.get(key);
        if (!blob) throw new Error(`table ${key} is not in the new data`);
        if (key.startsWith(MODULE_PREFIX)) return readModule(blob, opcodes.names) as Value;
        if (key.startsWith("derived/")) return JSON.parse(new TextDecoder().decode(blob)) as Value;
        return decode(blob, { compact: isCompactKey(key) });
      })();
      cache.set(key, t);
    }
    return t;
  };
  const run = async <T>(name: string, severity: "critical" | "warning", fn: () => Promise<T>): Promise<T | null> => {
    const t = Date.now();
    try {
      return await fn();
    } catch (e) {
      (severity === "critical" ? critical : warnings).push({
        code: "loader-failed",
        target: name,
        message: `the ${name} loader failed: ${msg(e)}`,
      });
      return null;
    } finally {
      phases[name] = seconds(t);
    }
  };
  const few = (name: string, n: number, min: number) => {
    counts[name] = n;
    if (n < min) critical.push({ code: `${name}-few`, target: name, message: `${n} found, at least ${min} expected` });
  };

  const weapons = await run("weapons", "critical", () => loaders.weapons(getTable));
  if (weapons) {
    few("weapons", weapons.length, LIMITS.weapons);
    const complete = weapons.filter((w) => w.tiers.length > 0 && w.stars.length > 0 && w.rpm > 0 && w.magazine > 0).length;
    if (weapons.length > 0 && complete < weapons.length * LIMITS.completeWeapons) {
      critical.push({
        code: "weapons-incomplete",
        target: "weapons",
        message: `only ${complete} of ${weapons.length} weapons have tiers, stars, fire rate and magazine`,
      });
    }
    const m82 = weapons.find((w) => rawText(w.name) === "M82A1");
    if (!m82) {
      warnings.push({ code: "m82a1-missing", target: "weapons", message: "the weapon M82A1 was not found" });
    } else if (m82.tiers.length < LIMITS.m82a1Tiers) {
      critical.push({
        code: "m82a1-tiers",
        target: "weapons",
        message: `M82A1 has ${m82.tiers.length} tiers, 5 expected`,
      });
    }
  }
  const ev = new BuffEvaluator(getTable);
  const mods = await run("mods", "critical", () => loaders.mods(getTable));
  if (mods) {
    few("mods", mods.mods.length, LIMITS.mods);
    if (mods.levels.length === 0) critical.push({ code: "mod-levels", target: "mods", message: "no mod levels found" });
  }
  const armor = await run("armor", "critical", () => loaders.armor(getTable, ev));
  if (armor) {
    few("armorParts", armor.parts.length, LIMITS.armorParts);
    counts.armorSets = armor.sets.length;
    counts.hides = armor.hides?.hides.length ?? 0;
    if (armor.parts.length > 0 && armor.sets.length === 0) {
      warnings.push({ code: "armor-sets", target: "armor", message: "no armor sets found" });
    }
    if (counts.hides === 0) warnings.push({ code: "hides-none", target: "hides", message: "no hides found" });
    else if (armor.hides?.bonusAssumed)
      warnings.push({
        code: "hides-bonus-assumed",
        target: "global_params_data",
        message: "the global parameters (hide bonus per quality) were not found: the assumed bonus is used",
      });
  }
  const cradle = await run("cradle", "warning", () => loaders.cradle(getTable, ev));
  if (cradle) {
    counts.cradle = cradle.overrides.length;
    if (cradle.overrides.length === 0) warnings.push({ code: "cradle-none", target: "cradle", message: "no cradle overrides found" });
  }
  const treeKeys = [...blobs.keys()].filter((k) => k.startsWith(BEHAVIOR_PREFIX));
  const deviations = await run("deviations", "warning", () => loaders.deviations(getTable, ev, treeKeys));
  if (deviations) {
    counts.deviations = deviations.list.length;
    counts.deviationTrees = treeKeys.length;
    counts.deviationTraits = deviations.traits.length;
    if (deviations.list.length === 0)
      warnings.push({ code: "deviations-none", target: "deviations", message: "no combat deviations found" });
    else if (!deviations.list.some((d) => d.skill.length || d.attacks.length))
      warnings.push({
        code: "deviation-trees",
        target: "deviations",
        message: `the behaviour trees of the deviations were not found (${treeKeys.length} trees)`,
      });
    const actives = deviations.list.flatMap((d) => d.skills);
    counts.deviationSkills = actives.length;
    if (deviations.list.length && !actives.some((x) => x.hits || x.effects.some((e) => e.length)))
      warnings.push({
        code: "deviation-skills",
        target: "deviations",
        message: `the battle skills and ultimates have no hits or buffs (${actives.length} skills): behaviour files or their logic trees missing`,
      });
  }
  const keywords = await run("keywords", "warning", () => loaders.keywords(getTable));
  if (keywords) {
    counts.keywords = keywords.list.length;
    counts.glossary = keywords.glossary.size;
    if (keywords.glossary.size === 0) {
      warnings.push({ code: "glossary-none", target: "keywords", message: "no keyword glossary found" });
    }
  }
  // the enemy catalog (enemies.ts): the target's enemies; without it the target is the training dummy
  const enemyBlob = blobs.get(ENEMY_CATALOG_KEY);
  if (enemyBlob) {
    const c = decodeCatalog(enemyBlob);
    if (!c) warnings.push({ code: "enemies-unreadable", target: ENEMY_CATALOG_KEY, message: "the enemy catalog cannot be read" });
    else {
      counts.enemies = c.enemies.length;
      counts.enemyIcons = c.enemies.filter((e) => e.icon).length;
      counts.enemyPhases = c.enemies.filter((e) => e.phases?.length).length;
      if (c.enemies.length < LIMITS.enemies)
        warnings.push({
          code: "enemies-few",
          target: ENEMY_CATALOG_KEY,
          message: `${c.enemies.length} enemies found, at least ${LIMITS.enemies} expected`,
        });
    }
  } else if (blobs.has("data/combat_prototype_data") && !(input.failed ?? []).some(([k]) => k === ENEMY_CATALOG_KEY))
    warnings.push({ code: "enemies-missing", target: ENEMY_CATALOG_KEY, message: "the enemy catalog was not made" });

  // the translations: English is the fallback language of the app
  const en = await run("translation", "critical", async () => {
    const merged = blobs.get(TEXTS_PREFIX + "en");
    if (merged) return Object.keys(JSON.parse(new TextDecoder().decode(merged)) as Record<string, string>).length;
    const t = (await getTable("translate/translate_data_en")) as Record<string, string>;
    return Object.keys(t).length;
  });
  if (en !== null) {
    counts.textsEn = en;
    if (en < 1000) critical.push({ code: "texts-few", target: "translate/translate_data_en", message: `${en} English texts found` });
  }
  if (
    !blobs.has("translate/translate_data_de") &&
    !blobs.has(TEXTS_PREFIX + "de") &&
    !(input.failed ?? []).some(([k]) => k.startsWith("translate/translate_data_de"))
  ) {
    warnings.push({ code: "de-missing", target: "translate/translate_data_de", message: "German texts not found" });
  }
  phases.loaders = seconds(tp);

  // 4. icons
  if ((input.resArchives ?? 0) > 0 && (input.iconsWanted ?? 0) > 0) {
    counts.icons = input.icons ?? 0;
    counts.iconsWanted = input.iconsWanted ?? 0;
    if ((input.icons ?? 0) < (input.iconsWanted ?? 0) * LIMITS.iconShare) {
      warnings.push({
        code: "icons-few",
        target: "icons",
        message: `${input.icons ?? 0} of ${input.iconsWanted} icons found`,
      });
    }
  }
  return { critical, warnings, counts, seconds: seconds(t0), phases };
}
