/**
 * Weapon and mod icons from the game's resource archives (`res_normal_pack_N.npk`,
 * `res_global-normal_pack_N.npk`). See docs/data-format.md, section "Icons".
 *
 * Steps (all without DOM access, so they run in the worker and in Node):
 *   1. collectIconNames: which icon names do the weapon and mod tables reference?
 *   2. locateIcons:      read only the archive indexes, find the matching `.pvr` entries
 *   3. unpackIcons:      read the entry, zstd, PVR3/DXT5 -> RGBA, crop the border, encode PNG
 */
import type { Value } from "./bindict";
import type { Element } from "./keywords";
import { readIndex, type NpkEntry } from "./npk";
import type { Zstd } from "./zstd";
import { ammoSlotOf, caliberItems, type AmmoChainTables } from "./ammo-chain";
import { ICON_THUMB_PX, type IconVariant } from "./snapshot-format";

/** The part of File/Blob that is needed (same as `InputFile` in extract.ts). */
export interface ArchiveFile {
  size: number;
  slice(start: number, end: number): Blob;
}

/** Resource archives that can hold icons (the shader, material, video and unwpk archives cannot). */
export const RES_ARCHIVE = /^res_(?:global-)?normal_pack_\d+\.npk$/;

const ROOT = "ui/dynamic_texpack/";
/** Icon folders, best first (a name that exists in several folders is taken from the first). */
export const ICON_FOLDERS = [
  "all_icon_res/weapon_icon_v3/",
  "all_icon_res/weapon_icon_v2/",
  "all_icon_res/weapon_icon/",
  "hud_main_ui/hud_firearms_silhouette_icon/",
  "all_icon_res/item_icon_new/",
  "all_icon_res/mods_icon_cbt2/", // with sub folders
  "gun_skin/gun_skin/",
  // armor parts (item_data icon, forge_icon): male first, the fashion folders cover the rest
  "all_icon_res/armor_icon/male/",
  "all_icon_res/armor_icon/female/",
  "all_icon_res/fashion_icon/male/",
  "all_icon_res/fashion_icon/female/",
  // cradle overrides (icon_path; 128/ has only some of the selected and equipped variants)
  "all_icon_res/cradle_override/80/",
  // hides and other crafting materials of armor parts that are not in item_icon_new
  "all_icon_res/item_icon_rubbish_new/",
  "all_icon_res/item_icon_sea/",
  "all_icon_res/item_icon/",
  // combat deviations (deviation_base_data pal_icon)
  "contain_system_ui/containment_icon/",
  // calibration blueprints (item_data icon of gun_correct_print_data; food and drinks: item_icon_new,
  // item_icon_sea, item_icon, item_icon_rubbish_new above)
  "all_icon_res/drawing_icon/",
  // buffs (buff_level_data icon_path, checked with the index collection: all 206 names, each in one
  // folder only): the HUD buff column first, then the other buff and skill folders
  "hud_main_ui/buff_hud_icon/",
  "hud_main_ui/buff_cizhui_hud_icon/",
  "hud_main_ui/buff_ui/",
  "all_icon_res/sub_icon/",
  "all_icon_res/mods_icon/",
  "all_icon_res/skill_icon/", // with sub folders
  "all_icon_res/abnormal_skill_icon/",
  "hive_ui_v3/tactics_squad_skill/",
  "hud_main_ui/buff_tower_sky/", // with sub folders
  "hud_main_ui/node_hud_island_ui/",
  "hud_main_ui/lifestage_hud_area_res/",
  // keywords (client_data effect_keyword_tab_config_data icon_path)
  "control_library_v2/",
  // the element icons of the damage numbers (ELEMENT_ICONS)
  "card_new_ui_v2/",
  // the enemies of the codex (book_collect_model_unit_2_no_data icon_path: boss_icon_*.png)
  "book_ui/boss_head/",
  // the other codex entries: deviations of the containment (icon_containments_cbt2_sco_me*.png, the
  // older ones are in containment_icon/ above) and NPCs (npc_icon_*.png)
  "contain_system_ui/containment_icon_2/",
  "book_ui/npc_head/",
  // ammunition (item_data icon of the bullets; most are in item_icon_new, the arrow in bullet_icon)
  "all_icon_res/bullet_icon/",
].map((f) => ROOT + f);

/**
 * Icons of the elements next to a damage number of status damage (the number prefab of the game,
 * `ui_auto/ui_ui_3d_pc_hurt_font_ui_dm_hurt_font`: states fire, ice, electric, explosion). The names
 * are in that script, not in a table.
 */
export const ELEMENT_ICONS: Record<Element, string> = {
  blaze: "common_v4_icon_fire_1.png",
  frost: "common_v4_icon_ice_1.png",
  shock: "common_v4_icon_radiation_1.png",
  blast: "common_v4_icon_explosion_1.png",
};

type Row = Record<string, Value>;
type Table = Record<string, Row>;

/**
 * The size of icon file that a box needs: the small copy (ICON_THUMB_PX on the longest side) when
 * the box shows at most that many device pixels, else the full size. `zoom`: the picture is shown
 * larger than the box (the tinted mod icons). An empty box (not laid out yet) gets the full size.
 */
export function iconVariantFor(width: number, height: number, ratio: number, zoom = 1): IconVariant {
  const need = Math.max(width, height) * ratio * zoom;
  return need > 0 && need <= ICON_THUMB_PX ? "thumb" : "full";
}

/** Cache key of an icon name: "icon_source_sniper_m82.png" -> "icon/icon_source_sniper_m82". */
export function iconKey(name: string): string {
  const base = name.slice(name.lastIndexOf("/") + 1).toLowerCase();
  return "icon/" + base.replace(/\.(png|pvr|dds|tga)$/, "");
}

/** Icon file names of a weapon: `icon` (picture), `equip` (HUD silhouette), `forge` (forge list). */
export interface WeaponIconNames {
  icon?: string;
  equip?: string;
  forge?: string;
}

/** Icon names per blueprint number (= `Weapon.id`), from gun_blueprint_data and item_data. */
export function weaponIconNames(blueprints: Table, items: Table): Record<string, WeaponIconNames> {
  const out: Record<string, WeaponIconNames> = {};
  for (const bp in blueprints) {
    const item = items[String(blueprints[bp]?.gun_item_no ?? "")];
    if (!item) continue;
    const s = (f: string) => (typeof item[f] === "string" && item[f] ? (item[f] as string) : undefined);
    out[bp] = { icon: s("icon"), equip: s("icon_equip"), forge: s("forge_icon") };
  }
  return out;
}

/** Icon file name per mod code (`new_mod_property_data`). The pictures are white silhouettes with alpha. */
export function modIconNames(mods: Table): Record<string, string> {
  const out: Record<string, string> = {};
  for (const code in mods) {
    const p = mods[code]?.icon_path;
    if (typeof p === "string" && p) out[code] = p;
  }
  return out;
}

/**
 * Big icon per main entry (core effect) of the mods: `mod_entry_data["(entry, level)"].icon_path`,
 * the picture of a group in the mod collection (the game reads the row of level 5; the levels of
 * an entry have the same icon). 91 names for 102 core effects, in the sub folders `mod_jingxiu/`
 * and `chaokong_linshi/` of the mod icon folder.
 */
export function modEntryIconNames(mods: Table, entries: Table): Record<string, string> {
  const out: Record<string, string> = {};
  for (const code in mods) {
    const entry = mods[code]?.main_entry_no;
    if (entry === undefined || entry === null || out[String(entry)]) continue;
    for (let level = 5; level >= 1; level--) {
      const p = entries[`(${entry}, ${level})`]?.icon_path;
      if (typeof p === "string" && p) {
        out[String(entry)] = p;
        break;
      }
    }
  }
  return out;
}

/**
 * Backgrounds of a mod tile by rarity state (1 common … 5 legendary, 6 red, 7 shiny), from the
 * tile prefab of the mod collection (`ui_auto/…equipment_mods_pack_node_mods_list_item_new`, states
 * `rarity_N`: the sprite of the node `bg_armor_mod_icon`; folder `mods_icon_cbt2/mod_rarity_bg/`).
 * The names are in that script, not in a table. Wanted together with the group icons; the app
 * draws the tiles with CSS and does not use them yet (the resource archives were not at hand to
 * look at them).
 */
export const MOD_RARITY_BACKGROUNDS: Record<number, string> = {
  1: "memo_cbt2_module_bg_black.png",
  2: "memo_cbt2_module_bg_green.png",
  3: "memo_cbt2_module_bg_blue.png",
  4: "memo_cbt2_module_bg_purple.png",
  5: "memo_cbt2_module_bg_yellow.png",
  6: "memo_cbt2_module_bg_red.png",
  7: "module_img_bg_grade_twinkle.png",
};

/** Icon file names of the armor parts (equip_blueprint_data -> item_data: icon, forge_icon). */
export function armorIconNames(armorBlueprints: Table, items: Table): string[] {
  const out: string[] = [];
  for (const bp in armorBlueprints) {
    const item = items[String(armorBlueprints[bp]?.equip_item_no ?? "")];
    if (!item) continue;
    for (const f of ["icon", "forge_icon"]) if (typeof item[f] === "string" && item[f]) out.push(item[f] as string);
  }
  return out;
}

/** Icon file names of the cradle overrides (cradle_override_entry_data icon_path). */
export function cradleIconNames(entries: Table): string[] {
  const out = new Set<string>();
  for (const k in entries) {
    const p = entries[k]?.icon_path;
    if (typeof p === "string" && p) out.add(p);
  }
  return [...out];
}

/**
 * Icon file names of the hides and other materials that give an armor part an effect
 * (forge_choice_material_data rows of the choice groups 8000..8999 with an effect -> item_data).
 */
export function hideIconNames(choices: Table, items: Table): string[] {
  const out = new Set<string>();
  for (const k in choices) {
    const r = choices[k];
    const types = r?.effect_type_list;
    const group = Number(r?.identity);
    if (!Array.isArray(types) || !types.length || !(group >= 8000 && group < 9000)) continue;
    const item = items[String(r.item_id ?? "")];
    for (const f of ["icon", "forge_icon"]) if (typeof item?.[f] === "string" && item[f]) out.add(item[f] as string);
  }
  return [...out];
}

/** Icon file names of the combat deviations (deviation_base_data pal_icon of the rows with a combat config). */
export function deviationIconNames(bases: Table, configs?: Table): string[] {
  const out = new Set<string>();
  for (const k in bases) {
    if (configs && !configs[k]) continue;
    const p = bases[k]?.pal_icon;
    if (typeof p === "string" && p) out.add(p);
  }
  return [...out];
}

/** Icon file names of the calibration blueprints (gun_correct_print_data rows with is_valid -> item_data icon). */
export function calibIconNames(prints: Table, items: Table): string[] {
  const out = new Set<string>();
  for (const k in prints) {
    if (prints[k]?.is_valid !== 1) continue;
    const icon = items[k]?.icon;
    if (typeof icon === "string" && icon) out.add(icon);
  }
  return [...out];
}

/** Icon file names of the food and drinks with a buff (item_use_para_data related_func "food" -> item_data icon). */
export function foodIconNames(use: Table, items: Table): string[] {
  const out = new Set<string>();
  for (const k in use) {
    const u = use[k];
    if (u?.related_func !== "food" || !Array.isArray(u.buff_effect_list) || !u.buff_effect_list.length) continue;
    const icon = items[k]?.icon;
    if (typeof icon === "string" && icon) out.add(icon);
  }
  return [...out];
}

/**
 * Icon file names of the bullets that the guns of the calculator can load: the normal blueprints
 * (gun_blueprint_data, template 10) -> equip_data gun_no -> the ammo slot's caliber (ammo-chain.ts)
 * -> item_data icon of its bullets.
 */
export function ammoIconNames(blueprints: Table, equip: Table, items: Table, chain: AmmoChainTables): string[] {
  const out = new Set<string>();
  const calibers = new Set<string>();
  for (const bp in blueprints) {
    const b = blueprints[bp];
    if (Number(b?.blueprint_template_no) !== 10) continue;
    const gunNo = equip[String(b.gun_item_no ?? "")]?.gun_no;
    const slot = gunNo === undefined || gunNo === null ? null : ammoSlotOf(chain, String(gunNo));
    if (slot) calibers.add(slot.caliber);
  }
  for (const c of calibers)
    for (const item of caliberItems(chain, c)) {
      const icon = items[item]?.icon;
      if (typeof icon === "string" && icon) out.add(icon);
    }
  return [...out];
}

/** Icon file names of the buffs (buff_level_data icon_path of every level). */
export function buffIconNames(levels: Table): string[] {
  const out = new Set<string>();
  for (const k in levels) {
    const p = levels[k]?.icon_path;
    if (typeof p === "string" && p) out.add(p);
  }
  return [...out];
}

/**
 * Icon file per keyword status (buff tag 301 Burn … 312 Shrapnel = `KeywordSpec.status`), from
 * client_data effect_keyword_tab_config_data (`icon_path` is a full path,
 * "ui/dynamic_texpack/control_library_v2/meme_cbt2_tab_icon_burn.png").
 */
export function keywordIconNames(tabs: Table): Record<number, string> {
  const out: Record<number, string> = {};
  for (const k in tabs) {
    const r = tabs[k];
    const tag = Number(r?.buff_tag_id);
    if (tag && typeof r.icon_path === "string" && r.icon_path) out[tag] = r.icon_path;
  }
  return out;
}

/** Icon file names of the enemies of the codex (book_collect_model_unit_2_no_data icon_path). */
export function enemyIconNames(book: Table): string[] {
  const out = new Set<string>();
  for (const k in book) {
    const p = book[k]?.icon_path;
    if (typeof p === "string" && p) out.add(p);
  }
  return [...out];
}

/**
 * All icon names (cache keys, "icon/<name>") that the weapon, mod (also the group icons and tile
 * backgrounds of the mod collection), armor, hide, cradle, deviation,
 * calibration, food, buff and keyword tables use, and the element icons of the damage numbers.
 */
export function collectIconNames(tables: {
  blueprints?: Table;
  items?: Table;
  mods?: Table;
  /** mod_entry_data (the group icons and tile backgrounds of the mod collection). */
  modEntries?: Table;
  armorBlueprints?: Table;
  /** forge_choice_material_data (hides). */
  hideChoices?: Table;
  /** cradle_override_entry_data. */
  cradle?: Table;
  /** deviation_base_data and deviation_combat_config_data (only deviations with a combat config). */
  deviations?: Table;
  deviationConfigs?: Table;
  /** gun_correct_print_data (calibration blueprints). */
  calibPrints?: Table;
  /** item_use_para_data (food and drinks). */
  itemUse?: Table;
  /** buff_level_data (the buffs). */
  buffLevels?: Table;
  /** client_data effect_keyword_tab_config_data (the keywords). */
  keywordTabs?: Table;
  /** book_collect_model_unit_2_no_data (the enemies of the codex). */
  enemyBook?: Table;
  /** equip_data and the tables of the ammo slot (ammunition: ammo-chain.ts). */
  equip?: Table;
  weaponAccessories?: Table;
  accessorySlots?: Table;
  bulletParams?: Table;
  bulletMap?: Table;
}): Set<string> {
  const keys = new Set<string>();
  for (const w of Object.values(weaponIconNames(tables.blueprints ?? {}, tables.items ?? {}))) {
    for (const n of [w.icon, w.equip, w.forge]) if (n) keys.add(iconKey(n));
  }
  for (const n of Object.values(modIconNames(tables.mods ?? {}))) keys.add(iconKey(n));
  if (tables.mods && tables.modEntries) {
    for (const n of Object.values(modEntryIconNames(tables.mods, tables.modEntries))) keys.add(iconKey(n));
    for (const n of Object.values(MOD_RARITY_BACKGROUNDS)) keys.add(iconKey(n));
  }
  for (const n of armorIconNames(tables.armorBlueprints ?? {}, tables.items ?? {})) keys.add(iconKey(n));
  for (const n of hideIconNames(tables.hideChoices ?? {}, tables.items ?? {})) keys.add(iconKey(n));
  for (const n of cradleIconNames(tables.cradle ?? {})) keys.add(iconKey(n));
  if (tables.deviations)
    for (const n of deviationIconNames(tables.deviations, tables.deviationConfigs)) keys.add(iconKey(n));
  for (const n of calibIconNames(tables.calibPrints ?? {}, tables.items ?? {})) keys.add(iconKey(n));
  for (const n of foodIconNames(tables.itemUse ?? {}, tables.items ?? {})) keys.add(iconKey(n));
  for (const n of buffIconNames(tables.buffLevels ?? {})) keys.add(iconKey(n));
  for (const n of Object.values(keywordIconNames(tables.keywordTabs ?? {}))) keys.add(iconKey(n));
  for (const n of Object.values(ELEMENT_ICONS)) keys.add(iconKey(n));
  for (const n of enemyIconNames(tables.enemyBook ?? {})) keys.add(iconKey(n));
  if (tables.bulletMap)
    for (const n of ammoIconNames(tables.blueprints ?? {}, tables.equip ?? {}, tables.items ?? {}, tables)) keys.add(iconKey(n));
  return keys;
}

// ---- 2. find the entries ----

export interface IconSource {
  file: ArchiveFile;
  entry: NpkEntry;
  archive: number; // position in the archive list
}
export interface IconLocation {
  pvr: IconSource;
  meta?: IconSource; // the .pvr.meta file (XML) with the border size
  rank: number; // index in ICON_FOLDERS
}

/** Folder rank, icon key and kind of an archive path, or null if it is no wanted icon file. */
function classify(path: string): { rank: number; key: string; meta: boolean } | null {
  if (!path.startsWith(ROOT)) return null;
  const p = path.toLowerCase();
  const meta = p.endsWith(".pvr.meta");
  if (!meta && !p.endsWith(".pvr")) return null;
  const rank = ICON_FOLDERS.findIndex((f) => p.startsWith(f));
  if (rank < 0) return null;
  const base = p.slice(p.lastIndexOf("/") + 1, meta ? -9 : -4);
  return { rank, key: "icon/" + base, meta };
}

const readerOf = (f: ArchiveFile) => async (off: number, len: number) =>
  new Uint8Array(await f.slice(off, off + len).arrayBuffer());

/**
 * Find the icons with the given keys in the resource archives. Reads only the indexes.
 * Archives are processed a few at a time; if a name exists in several archives of the same
 * folder, the later archive (in the order of `archives`) wins.
 */
export async function locateIcons(
  archives: [string, ArchiveFile][],
  wanted: Set<string>,
  onProgress?: (done: number) => void,
  failed?: [string, string][],
): Promise<Map<string, IconLocation>> {
  const perArchive: { e: NpkEntry; c: NonNullable<ReturnType<typeof classify>> }[][] = [];
  let next = 0;
  let finished = 0;
  const worker = async () => {
    for (let i = next++; i < archives.length; i = next++) {
      const [name, file] = archives[i];
      const hits: (typeof perArchive)[number] = [];
      try {
        const entries = await readIndex(readerOf(file), file.size, (p) => {
          const c = classify(p);
          return !!c && wanted.has(c.key);
        });
        for (const e of entries) hits.push({ e, c: classify(e.path)! });
      } catch (err) {
        failed?.push([name, String((err as Error).message || err)]);
      }
      perArchive[i] = hits;
      onProgress?.(++finished / archives.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, archives.length) }, worker));

  const found = new Map<string, IconLocation>();
  const metas = new Map<string, IconSource>(); // key at rank -> .pvr.meta
  archives.forEach(([, file], archive) => {
    for (const { e, c } of perArchive[archive] ?? []) {
      const src: IconSource = { file, entry: e, archive };
      if (c.meta) {
        metas.set(`${c.key}@${c.rank}`, src);
        continue;
      }
      const cur = found.get(c.key);
      if (!cur || c.rank <= cur.rank) found.set(c.key, { pvr: src, rank: c.rank });
    }
  });
  for (const [key, loc] of found) loc.meta = metas.get(`${key}@${loc.rank}`);
  return found;
}

// ---- 3. PVR3 / DXT5 ----

export interface Image {
  w: number;
  h: number;
  rgba: Uint8Array; // w * h * 4, straight alpha
}

const PVR3 = 0x03525650;
const PVR_DXT5 = 11; // BC3

/**
 * Decode a PVR v3 file with DXT5 (BC3) data to RGBA. Header: 52 bytes
 * (version, flags, u64 pixel format, colour space, channel type, height, width, depth,
 * surfaces, faces, mipmaps, metadata size). Only the first mipmap is read.
 */
export function decodePvrDxt5(buf: Uint8Array): Image {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 52 || dv.getUint32(0, true) !== PVR3) throw new Error("not a PVR3 file");
  if (dv.getUint32(12, true) !== 0 || dv.getUint32(8, true) !== PVR_DXT5) {
    throw new Error(`unsupported PVR pixel format ${dv.getUint32(8, true)}`);
  }
  const h = dv.getUint32(24, true);
  const w = dv.getUint32(28, true);
  let p = 52 + dv.getUint32(48, true);
  const blocks = Math.ceil(w / 4) * Math.ceil(h / 4);
  if (!w || !h || w * h > 1 << 24 || buf.length < p + blocks * 16) throw new Error("truncated PVR data");

  const rgba = new Uint8Array(w * h * 4);
  const col = new Uint8Array(12);
  const al = new Uint8Array(8);
  const e5 = (v: number) => ((v * 255 + 15) / 31) | 0;
  const e6 = (v: number) => ((v * 255 + 31) / 63) | 0;
  for (let by = 0; by < h; by += 4) {
    for (let bx = 0; bx < w; bx += 4, p += 16) {
      const a0 = buf[p];
      const a1 = buf[p + 1];
      al[0] = a0;
      al[1] = a1;
      if (a0 > a1) {
        for (let i = 1; i < 7; i++) al[i + 1] = (((7 - i) * a0 + i * a1) / 7) | 0;
      } else {
        for (let i = 1; i < 5; i++) al[i + 1] = (((5 - i) * a0 + i * a1) / 5) | 0;
        al[6] = 0;
        al[7] = 255;
      }
      const c0 = dv.getUint16(p + 8, true);
      const c1 = dv.getUint16(p + 10, true);
      const r0 = e5(c0 >> 11);
      const g0 = e6((c0 >> 5) & 63);
      const b0 = e5(c0 & 31);
      const r1 = e5(c1 >> 11);
      const g1 = e6((c1 >> 5) & 63);
      const b1 = e5(c1 & 31);
      col.set([
        r0,
        g0,
        b0,
        r1,
        g1,
        b1,
        ((2 * r0 + r1) / 3) | 0,
        ((2 * g0 + g1) / 3) | 0,
        ((2 * b0 + b1) / 3) | 0,
        ((r0 + 2 * r1) / 3) | 0,
        ((g0 + 2 * g1) / 3) | 0,
        ((b0 + 2 * b1) / 3) | 0,
      ]);
      const cb = dv.getUint32(p + 12, true);
      // 48 alpha bits = two 24-bit halves of 8 pixels
      const lo = buf[p + 2] | (buf[p + 3] << 8) | (buf[p + 4] << 16);
      const hi = buf[p + 5] | (buf[p + 6] << 8) | (buf[p + 7] << 16);
      for (let i = 0; i < 16; i++) {
        const x = bx + (i & 3);
        const y = by + (i >> 2);
        if (x >= w || y >= h) continue;
        const ci = ((cb >>> (2 * i)) & 3) * 3;
        const ai = i < 8 ? (lo >> (3 * i)) & 7 : (hi >> (3 * (i - 8))) & 7;
        const o = (y * w + x) * 4;
        rgba[o] = col[ci];
        rgba[o + 1] = col[ci + 1];
        rgba[o + 2] = col[ci + 2];
        rgba[o + 3] = al[ai];
      }
    }
  }
  return { w, h, rgba };
}

/**
 * The texture is cooked with a border (e.g. 520x220 for an image of 518x216). The
 * `.pvr.meta` XML has the real size (`Origin`) and the border (`Cook`). Returns the
 * crop rectangle, or null if the meta data is missing or does not fit.
 */
export function cropFromMeta(xml: string, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  const num = (tag: string, attr: string) => {
    const m = new RegExp(`<${tag}\\b[^>]*\\b${attr}="(\\d+)"`).exec(xml);
    return m ? Number(m[1]) : null;
  };
  const ow = num("Origin", "Width");
  const oh = num("Origin", "Height");
  const x = num("Cook", "BorderHLeft") ?? 0;
  const y = num("Cook", "BorderVUp") ?? 0;
  if (!ow || !oh || (x === 0 && y === 0 && ow === w && oh === h)) return null;
  if (x + ow > w || y + oh > h) return null;
  return { x, y, w: ow, h: oh };
}

export function crop(img: Image, r: { x: number; y: number; w: number; h: number }): Image {
  const rgba = new Uint8Array(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) {
    const from = ((r.y + y) * img.w + r.x) * 4;
    rgba.set(img.rgba.subarray(from, from + r.w * 4), y * r.w * 4);
  }
  return { w: r.w, h: r.h, rgba };
}

// ---- PNG ----

let crcTable: Uint32Array | null = null;
/** CRC-32 of PNG chunks (and zip, gzip): the same as zlib's crc32. */
export function crc32(parts: Uint8Array[]): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const part of parts) for (let i = 0; i < part.length; i++) c = crcTable[(c ^ part[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function zlib(data: Uint8Array): Promise<Uint8Array> {
  const cs = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(cs).arrayBuffer());
}

/**
 * Encode RGBA as an 8-bit PNG without a DOM canvas (works in workers and in Node).
 * Every row gets the PNG filter with the smallest sum of absolute values. The colour of
 * fully transparent pixels is set to 0 (smaller files).
 */
export async function encodePng(img: Image): Promise<Uint8Array> {
  const { w, h } = img;
  const stride = w * 4;
  const src = new Uint8Array(img.rgba);
  for (let i = 3; i < src.length; i += 4) if (src[i] === 0) src[i - 1] = src[i - 2] = src[i - 3] = 0;

  const raw = new Uint8Array(h * (stride + 1));
  const cand = [0, 1, 2, 4].map(() => new Uint8Array(stride));
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < h; y++) {
    const row = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = src[row + i];
      const a = i >= 4 ? src[row + i - 4] : 0;
      const b = y ? src[row - stride + i] : 0;
      const c = y && i >= 4 ? src[row - stride + i - 4] : 0;
      cand[0][i] = x;
      cand[1][i] = (x - a) & 255;
      cand[2][i] = (x - b) & 255;
      cand[3][i] = (x - paeth(a, b, c)) & 255;
    }
    let best = 0;
    let bestSum = Infinity;
    for (let f = 0; f < 4; f++) {
      let sum = 0;
      for (let i = 0; i < stride; i++) sum += cand[f][i] < 128 ? cand[f][i] : 256 - cand[f][i];
      if (sum < bestSum) [best, bestSum] = [f, sum];
    }
    raw[y * (stride + 1)] = [0, 1, 2, 4][best];
    raw.set(cand[best], y * (stride + 1) + 1);
  }

  const idat = await zlib(raw);
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, w);
  hv.setUint32(4, h);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8 bit, RGBA, deflate, filter method 0, no interlace
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    const t = new TextEncoder().encode(type);
    out.set(t, 4);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32([t, data]));
    return out;
  };
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    png.set(p, o);
    o += p.length;
  }
  return png;
}

// ---- unpack ----

async function readEntry(src: IconSource, zstd: Zstd): Promise<Uint8Array> {
  const { file, entry: e } = src;
  const raw = await readerOf(file)(e.offset, e.zsize);
  if (e.flags === 0) return raw;
  if (e.flags === 3) return zstd.decompress(raw, e.size); // zstd without a dictionary
  throw new Error(`unsupported compression ${e.flags}`);
}

/** Unpack one icon to PNG: zstd, DXT5, crop to the real size. */
export async function unpackIcon(loc: IconLocation, zstd: Zstd): Promise<Uint8Array> {
  let img = decodePvrDxt5(await readEntry(loc.pvr, zstd));
  if (loc.meta) {
    const xml = new TextDecoder().decode(await readEntry(loc.meta, zstd));
    const r = cropFromMeta(xml, img.w, img.h);
    if (r) img = crop(img, r);
  }
  return encodePng(img);
}

/** Unpack all located icons. `failed` gets [key, message] for the ones that cannot be decoded. */
export async function unpackIcons(
  found: Map<string, IconLocation>,
  zstd: Zstd,
  onProgress?: (done: number) => void,
  failed: [string, string][] = [],
): Promise<[string, Uint8Array][]> {
  // in archive order: sequential reads
  const jobs = [...found.entries()].sort(
    (a, b) => a[1].pvr.archive - b[1].pvr.archive || a[1].pvr.entry.offset - b[1].pvr.entry.offset,
  );
  const out: [string, Uint8Array][] = [];
  let i = 0;
  for (const [key, loc] of jobs) {
    try {
      out.push([key, await unpackIcon(loc, zstd)]);
    } catch (err) {
      failed.push([key, String((err as Error).message || err)]);
    }
    onProgress?.(++i / jobs.length);
  }
  return out;
}
