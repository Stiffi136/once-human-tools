/**
 * Table access for tests that need the game data: the Python reference JSON
 * (gamefiles/json) and the logic trees from gamefiles/scripts_out, decoded with the
 * TypeScript bindict reader. Tests must skip themselves when haveGameData is false.
 */
import fs from "node:fs";
import path from "node:path";
import { decode, type Value } from "../src/lib/bindict";
import {
  FALLBACK_LANG,
  textLookup,
  type TextLookup,
} from "../src/lib/game-texts";
import { bindictBlob } from "../src/lib/marshal";
import { buildEnemyCatalog, ENEMY_CATALOG_KEY } from "../src/lib/enemies";

const GF = path.resolve(__dirname, "../../gamefiles");
const JSON_DIR = path.join(GF, "json");
const DATA_PYC = path.join(GF, "scripts_out/game_common/data");
const TREE_DIR = path.join(DATA_PYC, "logic_tree");

/** Cache keys of the logic trees whose name starts with a prefix ("behavior_sco_me"), like the browser cache. */
export function treeKeys(prefix: string): string[] {
  if (!fs.existsSync(TREE_DIR)) return [];
  return fs
    .readdirSync(TREE_DIR)
    .filter((f) => f.startsWith(prefix) && f.endsWith(".pyc"))
    .map((f) => "tree/" + f.slice(0, -4))
    .sort();
}

export const haveGameData =
  fs.existsSync(
    path.join(JSON_DIR, "game_common/data/new_mod_property_data.json"),
  ) &&
  fs.existsSync(path.join(JSON_DIR, "game_common/data/buff/buff_data.json")) &&
  fs.existsSync(TREE_DIR);

const cache = new Map<string, Promise<Value>>();

/** Same keys as the browser cache: "data/x", "client/x", "buff/x", "tree/x", "translate/x", "module/x". */
export function getTable(key: string): Promise<Value> {
  let t = cache.get(key);
  if (!t) {
    t = (async () => {
      // the enemy catalog that the extraction makes (lib/enemies.ts), made from these tables
      if (key === ENEMY_CATALOG_KEY) {
        const c = await buildEnemyCatalog((k) => getTable(k).catch(() => null));
        return JSON.parse(JSON.stringify(c)) as Value;
      }
      const i = key.indexOf("/");
      const kind = key.slice(0, i);
      const name = key.slice(i + 1);
      // tables in a sub folder of game_common/data (unit_data/base_npc_data): no reference JSON
      if (kind === "data" && name.includes("/")) {
        const file = path.join(DATA_PYC, name + ".pyc");
        if (!fs.existsSync(file)) throw new Error(`no table ${key}`);
        const blob = bindictBlob(new Uint8Array(fs.readFileSync(file)));
        if (!blob) throw new Error(`no bindict in ${name}`);
        return decode(blob);
      }
      if (kind === "behavior") {
        const file = path.join(DATA_PYC, "behavior", name + ".pyc");
        if (!fs.existsSync(file)) throw new Error(`no behavior ${name}`);
        const blob = bindictBlob(new Uint8Array(fs.readFileSync(file)));
        if (!blob) throw new Error(`no bindict in ${name}`);
        return decode(blob, { compact: true });
      }
      if (kind === "tree") {
        const file = path.join(TREE_DIR, name + ".pyc");
        if (!fs.existsSync(file)) throw new Error(`no tree ${name}`);
        const blob = bindictBlob(new Uint8Array(fs.readFileSync(file)));
        if (!blob) throw new Error(`no bindict in ${name}`);
        return decode(blob);
      }
      const dir = {
        data: "game_common/data",
        buff: "game_common/data/buff",
        client: "client_data",
        translate: "translate",
        module: "modules", // Python data modules (tools/dump_json.py)
      }[kind];
      if (!dir) throw new Error(`unknown key ${key}`);
      const file = path.join(JSON_DIR, dir, name + ".json");
      if (!fs.existsSync(file)) throw new Error(`no table ${key}`);
      return JSON.parse(fs.readFileSync(file, "utf8")) as Value;
    })();
    cache.set(key, t);
  }
  return t;
}

/** English game text (lan_translate call -> text) from the reference JSON. */
export function englishTranslator(): (v: Value) => string {
  const map = new Map<string, string>();
  for (const f of ["", "_v1", "_v2", "_v3", "_v4"]) {
    const file = path.join(JSON_DIR, "translate", `translate_data_en${f}.json`);
    if (!fs.existsSync(file)) continue;
    const d = JSON.parse(fs.readFileSync(file, "utf8")) as Record<
      string,
      string
    >;
    for (const k in d) map.set(k, d[k]);
  }
  return (v: Value) => {
    if (
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      (v as Record<string, Value>).__call__ === "lan_translate"
    ) {
      const s = String(
        ((v as Record<string, Value[][]>).args?.[0] ?? [])[0] ?? "",
      );
      return map.get(s) ?? map.get(s.split("_$S@")[0]) ?? s.split("_$S@")[0];
    }
    return typeof v === "string" ? v : "";
  };
}

/** The merged texts of a language (translate_data_<lang>, then _v1 …). */
function languageTexts(lang: string): Map<string, string> {
  const map = new Map<string, string>();
  // the base file, then translate_data_<lang>_vN by N (as translationKeys of game-texts.ts)
  const dir = path.join(JSON_DIR, "translate");
  const re = new RegExp(`^translate_data_${lang}(?:_v(\\d+))?\\.json$`);
  const version = (f: string) => Number(re.exec(f)?.[1] ?? 0);
  const files = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => re.test(f))
        .sort((a, b) => version(a) - version(b))
    : [];
  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Record<
      string,
      string
    >;
    for (const k in d) map.set(k, d[k]);
  }
  return map;
}

/**
 * Game text translator for a language ("en", "de"), like translator() in src/lib/data.ts: a text
 * that the language does not have comes from the English texts.
 */
export function languageTranslator(lang: string): TextLookup {
  return textLookup(
    languageTexts(lang),
    lang === FALLBACK_LANG ? null : languageTexts(FALLBACK_LANG),
  );
}
