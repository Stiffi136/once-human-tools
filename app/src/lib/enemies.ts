/**
 * The enemies of the game for the target of the calculator: a compact catalog that the extraction
 * makes from the enemy tables (key ENEMY_CATALOG_KEY, JSON), and the numbers of an enemy that the
 * calculator and the simulation use (HP, class, species, DMG reduction and resistances, body parts,
 * immunity phases). No framework code; runs in the extraction worker, the calculation worker, the
 * page and Node (tests). See docs/research.md, section "Enemies".
 *
 * Table chain (svn 2464723):
 *   combat_prototype_data[proto]          name, unit_prototype (class 1 normal, 2 elite, 3 boss,
 *                                         5 leader), unit_species, init_buff_dict, unit_trigger_file
 *   combat unit no = proto (6) · level (3) · mode (2): 00 novice, 01 solo, 02 squad, 03 base raid
 *   combat_property_data[no]              `no`: the row whose attributes a missing one takes
 *                                         (CombatPropertyDataHelper.get_prop_val)
 *   combat_property_inner_<shard>[no]     max_hp (the catalog keeps only this column, as HP curves)
 *   combat_difficulty_prototype_data      proto + grade (01–09, 99): max_hp factor of the grade
 *   combat_unit_property_auto_adjust_data (class, players): max_hp factor in the open world
 *   season_monster_difficulty_adjustment_data (difficulty_no, index): max_hp factor per class and
 *                                         level range of a scenario difficulty
 *   unit_triggers/<unit_trigger_file>     body_params.body_list: body parts (type 0 normal, 1 weak,
 *                                         2 hard) with their damage factor dam_rate
 *   init_buff_dict → buff trees           DMG reduction, resistances, vulnerability, immunity
 *                                         (BuffEvaluator), HP locks and invincibility (phases)
 *   book_collect_model_unit_2_no_data     icon_path of the codex (boss_icon_*.png) by unit id;
 *                                         unit_data/base_npc_data gives the unit's prototype
 *
 * HP (CompPropertyAutoAdjust, CompPropertyDifficultyGrade, read from the bytecode; the sum of A and
 * S is an assumption):
 *   A  = round(grade factor × players factor, 3)
 *   HP = base(proto, level, mode) × (1 + (A − 1) + (S − 1) + Σ max_hp % of the init buffs)
 */
import { decode, isCall, type Value } from "./bindict";
import { BuffEvaluator } from "./buff-effects";
import type { GetTable } from "./weapons";
import type { ResistElement } from "./target";

/** Cache key of the catalog in the extracted data and in the snapshot (JSON, not a bindict). */
export const ENEMY_CATALOG_KEY = "derived/enemies";
/** Version of the catalog's layout (a reader of another version ignores the catalog). */
export const ENEMY_CATALOG_VERSION = 1;

/** The tables the catalog is made of (and the prefixes of the trees and body part files it reads). */
export const ENEMY_TABLES = [
  "data/combat_prototype_data",
  "data/combat_property_data",
  "data/combat_difficulty_prototype_data",
  "data/combat_unit_property_auto_adjust_data",
  "data/season_monster_difficulty_adjustment_data",
  "data/book_collect_model_unit_2_no_data",
  "data/unit_data/base_npc_data",
  "buff/buff_data",
] as const;
/** Key prefixes whose entries the catalog reads too (body parts, the shards of the HP rows). */
export const ENEMY_PREFIXES = ["data/unit_triggers/", "data/combat_property_inner_"] as const;

/** Enemy classes of the catalog (unit_prototype). */
export type EnemyClassNo = 1 | 2 | 3 | 5;
export const ENEMY_CLASS_NOS: EnemyClassNo[] = [1, 2, 3, 5];

/** Modes of a combat unit (the last two digits of its number). */
export const ENEMY_MODES = ["00", "01", "02", "03"] as const;
export type EnemyMode = (typeof ENEMY_MODES)[number];

/** A body part: name, type (0 normal, 1 weak, 2 hard), damage factor (dam_rate). */
export type BodyPart = [name: string, type: 0 | 1 | 2, rate: number];

/** Static changes of the enemy's init buffs (fractions; flags: immune to that damage). */
export interface EnemyDefense {
  /** ignore_dam_rate. */
  damageReduction?: number;
  /** hurt_deepen_rate (the enemy takes more damage). */
  vulnerability?: number;
  /** element_type_ignore_dam_rate_<element>. */
  resist?: Partial<Record<ResistElement, number>>;
  /** attack_type_ignore_dam_rate_remote / _dot. */
  weaponResist?: number;
  statusResist?: number;
  /** ignore_crit_dam_rate, ignore_weak_dam_rate. */
  critDmgReduction?: number;
  weakspotDmgReduction?: number;
  /** attack_type_ignore_dam_remote / _dot = 1: no damage of that attack type. */
  immuneWeapon?: boolean;
  immuneStatus?: boolean;
  /** element_type_ignore_dam_<element> = 1. */
  immuneElements?: ResistElement[];
  /** max_hp in % of the init buffs (value_type 2): HP + x %. */
  maxHpPct?: number;
  /** ignore_dam_rate ≥ 1 (with an invincibility): no damage at all. */
  immuneAll?: boolean;
}

/** A max_hp change of at most this size is a share (value_type 2); a larger one is absolute. */
const MAX_HP_SHARE = 5;

/**
 * An immunity phase of an init buff. `kind` "lock": NodeLockHp keeps the HP at `lock` (share of the
 * max HP) until `seconds` after the HP fell to `at` (a checker hp / max_hp ≤ at, trigger_once, then
 * a delay and a dispel). "invincible": NodeSwitchInvincible from `at` for `seconds`. `seconds` null:
 * the end is not in the client data (a mechanic, an AI event). `at` null: the trigger is not in the
 * data (a skill casts the buff): only `seconds` (the life time) is known, a value for the manual
 * skill phases.
 */
export interface EnemyPhase {
  kind: "lock" | "invincible";
  at: number | null;
  lock: number;
  seconds: number | null;
  /** FULL invincibility (invincible_state 2): hits are not processed at all (no hit effects). */
  full?: boolean;
  buff: string;
}

/** One enemy prototype. */
export interface EnemyEntry {
  id: string;
  /** Game text of the name (a lan_translate call). */
  name: Value;
  cls: EnemyClassNo;
  species: number;
  /** Per mode: [mode, first level, curve index]; the curve gives max_hp per level from the first. */
  modes: [EnemyMode | string, number, number][];
  /** Index into EnemyCatalog.grades; missing: the grade does not change the HP. */
  grade?: number;
  icon?: string;
  /** Body parts; missing: one part with factor 1 (the default of the unit trigger). */
  parts?: BodyPart[];
  defense?: EnemyDefense;
  /** Effects of the init buffs that need a condition (not applied): attribute, value. */
  conditional?: [string, number][];
  /**
   * Every change of the defense attributes by the init buffs: attribute, value (a fraction; absolute
   * for an absolute max_hp), the buff whose tree changes it, 1 when it needs a condition.
   */
  effects?: [string, number, string, 0 | 1][];
  /** The init buffs (combat_prototype_data init_buff_dict). */
  init?: string[];
  /** The codex entry (text_no of book_collect_model_unit_2_no_data: a row of client/book_collect_model_data). */
  codex?: string;
  /** The unit trigger file (the body parts). */
  trigger?: string;
  phases?: EnemyPhase[];
  /** The HP never falls below this share (a NodeLockHp without an end: dies only by a script). */
  floor?: number;
}

export interface EnemyCatalog {
  version: number;
  /** Keys that the extraction read for the catalog (the incremental reading compares them). */
  inputs: string[];
  /** Grade factors of max_hp: [grade, factor][] lists. */
  grades: [number, number][][];
  /** max_hp factor per class and player count (1–4): open world (combat_unit_property_auto_adjust_data). */
  players: Record<string, number[]>;
  /** Scenario difficulties: id (difficulty_no), effect_range (1 everywhere, 2 outside dungeons, 3 dungeons), rows [class, from, to, factor]. */
  stages: { id: number; range: number; rows: [number, number, number, number][] }[];
  /** HP curves, delta coded (the first value absolute; 0: no row at that level). */
  curves: number[][];
  enemies: EnemyEntry[];
}

type Obj = Record<string, Value>;
const num = (v: Value | undefined, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const obj = (v: Value | undefined): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

/** Delta coding of a curve (integers): a run of equal steps compresses well. */
export function deltaCode(values: number[]): number[] {
  return values.map((v, i) => (i ? v - values[i - 1] : v));
}
export function deltaDecode(values: number[]): number[] {
  const out: number[] = [];
  let x = 0;
  for (const d of values) out.push((x += d));
  return out;
}

const ATTR_RESIST: Record<string, ResistElement> = {
  physics: "physics",
  fire: "blaze",
  ice: "frost",
  lightning: "shock",
  explode: "blast",
};

/** The defense of a list of static changes (attribute, value as a fraction or a flag). */
function defenseOf(changes: [string, number][]): EnemyDefense {
  const d: EnemyDefense = {};
  const add = (k: "damageReduction" | "vulnerability" | "weaponResist" | "statusResist" | "critDmgReduction" | "weakspotDmgReduction" | "maxHpPct", v: number) =>
    (d[k] = round((d[k] ?? 0) + v, 4));
  for (const [attr, v] of changes) {
    let m: RegExpExecArray | null;
    if (attr === "ignore_dam_rate") {
      add("damageReduction", v);
      if ((d.damageReduction ?? 0) >= 1) d.immuneAll = true;
    }
    else if (attr === "hurt_deepen_rate") add("vulnerability", v);
    else if (attr === "attack_type_ignore_dam_rate_remote") add("weaponResist", v);
    else if (attr === "attack_type_ignore_dam_rate_dot") add("statusResist", v);
    else if (attr === "ignore_crit_dam_rate") add("critDmgReduction", v);
    else if (attr === "ignore_weak_dam_rate") add("weakspotDmgReduction", v);
    // max_hp in % (a fraction); an absolute value (441010902: 100,000 … 130,000 in alternative
    // branches) is left out (see buildEnemyCatalog: it goes to the conditional effects)
    else if (attr === "max_hp" && Math.abs(v) < MAX_HP_SHARE) add("maxHpPct", v * 100);
    else if ((m = /^element_type_ignore_dam_rate_(\w+)$/.exec(attr)) && ATTR_RESIST[m[1]]) {
      const e = ATTR_RESIST[m[1]];
      d.resist = { ...d.resist, [e]: round((d.resist?.[e] ?? 0) + v, 4) };
    } else if (attr === "attack_type_ignore_dam_remote" && v >= 1) d.immuneWeapon = true;
    else if (attr === "attack_type_ignore_dam_dot" && v >= 1) d.immuneStatus = true;
    else if ((m = /^element_type_ignore_dam_(\w+)$/.exec(attr)) && ATTR_RESIST[m[1]] && v >= 1)
      d.immuneElements = [...new Set([...(d.immuneElements ?? []), ATTR_RESIST[m[1]]])];
  }
  return d;
}

/** Attributes of the init buffs that change the damage the enemy takes or its HP. */
const DEFENSE_ATTR =
  /^(ignore_dam_rate|hurt_deepen_rate|max_hp|ignore_crit_dam_rate|ignore_weak_dam_rate|attack_type_ignore_dam(_rate)?_(remote|dot)|element_type_ignore_dam(_rate)?_(physics|fire|ice|lightning|explode))$/;

// ---------------------------------------------------------------- phases of the init buffs

interface TreeNode {
  effect_params?: { type?: string; params?: Obj };
  event_action?: Record<string, Value>;
  in_data_pin?: Record<string, Value>;
}

/** The node list of a tree (a tree with a base tree: the base's nodes with the dynamic ones). */
async function treeNodes(read: (key: string) => Promise<Value | null>, name: string): Promise<Record<string, TreeNode> | null> {
  const raw = obj((await read("tree/" + name)) ?? undefined);
  if (!raw.node_list && !raw.base_tree_name) return null;
  let nodes = obj(raw.node_list) as Record<string, TreeNode>;
  if (raw.base_tree_name) {
    const base = obj((await read("tree/" + String(raw.base_tree_name))) ?? undefined);
    nodes = { ...(obj(base.node_list) as Record<string, TreeNode>), ...(obj(raw.dynamic_node_list) as Record<string, TreeNode>) };
  }
  return nodes;
}

const outsOf = (n: TreeNode | undefined): number[] =>
  Object.values(n?.event_action ?? {}).flatMap((v) => (Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []));

/** The hp / max_hp ≤ x checker of a NodeChecker (in %), or null. */
function hpBelow(n: TreeNode): number | null {
  const p = n.effect_params?.params ?? {};
  for (const c of Array.isArray(p.trigger_checker) ? p.trigger_checker : []) {
    const co = obj(c);
    const cp = obj(co.params);
    if (co.type !== "attr_percent_comp_checker" || cp.attribute_l !== "hp" || !/^(real_)?max_hp$/.test(String(cp.attribute_r))) continue;
    if (num(cp.op) === 1 || num(cp.op) === 3) return num(cp.value);
  }
  return null;
}

/** Seconds of the delay before a dispel or removal that a node starts (null: none found). */
function delayToEnd(nodes: Record<string, TreeNode>, start: number): number | null {
  const walk = (id: number, t: number, depth: number): number | null => {
    const n = nodes[String(id)];
    if (!n || depth > 12) return null;
    const type = n.effect_params?.type ?? "";
    if (/^Node(DispelBuff|RemoveBuff|RemoveSelfBuff|BuffRemove|RemoveBuffByTag|EndBuff)/.test(type)) return t;
    const add = type === "NodeBuffDelayTask" ? num(n.effect_params?.params?.delay_time) : 0;
    for (const o of outsOf(n)) {
      const r = walk(o, t + add, depth + 1);
      if (r !== null) return r;
    }
    return null;
  };
  const n = nodes[String(start)];
  for (const o of outsOf(n)) {
    const r = walk(o, 0, 0);
    if (r !== null) return r;
  }
  return null;
}

/**
 * The phases of a buff and of the buffs its trees cast (depth ≤ 4): NodeLockHp and
 * NodeSwitchInvincible with the HP checker, the delay and the end that the tree has.
 */
async function phasesOf(
  read: (key: string) => Promise<Value | null>,
  buffData: Record<string, Obj>,
  buffId: number,
  seen: Set<number>,
  depth = 0,
): Promise<{ phases: EnemyPhase[]; floor: number | null }> {
  const out: EnemyPhase[] = [];
  let floor: number | null = null;
  if (seen.has(buffId) || depth > 4) return { phases: out, floor };
  seen.add(buffId);
  const info = buffData[`(${buffId}, 1)`];
  if (!info) return { phases: out, floor };
  const life = num(obj(info.buff_params).life_time, -1);
  for (const name of Array.isArray(info.logic_tree_data) ? info.logic_tree_data : []) {
    const nodes = await treeNodes(read, String(name));
    if (!nodes) continue;
    const list = Object.entries(nodes);
    const locks = list.filter(([, n]) => n.effect_params?.type === "NodeLockHp" && num(n.effect_params.params?.value_type) === 2);
    const invs = list.filter(([, n]) => n.effect_params?.type === "NodeSwitchInvincible" && num(n.effect_params.params?.invincible_state) >= 1);
    const checkers = list
      .map(([id, n]) => ({ id: Number(id), at: n.effect_params?.type === "NodeChecker" ? hpBelow(n) : null }))
      .filter((c): c is { id: number; at: number } => c.at !== null);
    const lockValue = locks.length ? Math.max(...locks.map(([, n]) => num(n.effect_params!.params!.value))) : null;
    const hasInv = invs.length > 0;
    const full = invs.some(([, n]) => num(n.effect_params!.params!.invincible_state) >= 2);
    const kind: EnemyPhase["kind"] | null = lockValue !== null ? "lock" : hasInv ? "invincible" : null;
    if (kind) {
      const lock = lockValue !== null ? round(lockValue / 100, 4) : 1;
      if (checkers.length) {
        for (const c of checkers) {
          const end = delayToEnd(nodes, c.id);
          out.push({ kind, at: round(c.at / 100, 4), lock, seconds: end, buff: String(buffId), ...(full ? { full } : {}) });
        }
      } else if (life > 0) {
        // the buff ends with its life time; what casts it is not in the data (a skill)
        out.push({ kind, at: null, lock, seconds: life, buff: String(buffId), ...(full ? { full } : {}) });
      } else if (kind === "lock") floor = Math.max(floor ?? 0, lock);
      else out.push({ kind, at: null, lock, seconds: null, buff: String(buffId), ...(full ? { full } : {}) });
    }
    // the buffs the tree casts on its holder
    for (const [, n] of list) {
      const t = n.effect_params?.type;
      if (t !== "NodeCastBuffToTarget" && t !== "NodeBuffSummon") continue;
      const id = num(n.effect_params?.params?.buff_id);
      if (id <= 0) continue;
      const sub = await phasesOf(read, buffData, id, seen, depth + 1);
      out.push(...sub.phases);
      if (sub.floor !== null) floor = Math.max(floor ?? 0, sub.floor);
    }
  }
  return { phases: out, floor };
}

// ---------------------------------------------------------------- the catalog

/** Make the catalog from the tables. `read(key)`: the decoded table or tree, null when it is missing. */
export async function buildEnemyCatalog(readRaw: (key: string) => Promise<Value | null>): Promise<EnemyCatalog> {
  const inputs = new Set<string>();
  const cache = new Map<string, Promise<Value | null>>();
  const read = (key: string): Promise<Value | null> => {
    let p = cache.get(key);
    if (!p) {
      inputs.add(key);
      p = readRaw(key).catch(() => null);
      cache.set(key, p);
    }
    return p;
  };
  const table = async (key: string) => obj((await read(key)) ?? undefined) as Record<string, Obj>;
  const [protos, props, difficulty, adjust, seasonal, book, npcs, buffData] = await Promise.all(ENEMY_TABLES.map(table));
  if (!Object.keys(protos).length || !Object.keys(props).length) throw new Error("the enemy tables are missing");

  // the HP rows: every shard of combat_property_data (extra_info.shards)
  const shardNames = (Array.isArray(obj(props.extra_info).shards) ? (obj(props.extra_info).shards as Value[]) : []).map(String);
  const shards = await Promise.all(shardNames.map((s) => table("data/" + s)));
  const inner = new Map<string, Obj>();
  for (const s of shards) for (const k in s) inner.set(k, s[k]);
  const hpOf = (no: string): number => {
    const own = inner.get(no);
    if (own && typeof own.max_hp === "number") return own.max_hp;
    const link = props[no]?.no;
    const base = link !== undefined ? inner.get(String(link)) : undefined;
    return num(base?.max_hp);
  };
  const rows = new Map<string, Map<number, number>>(); // proto|mode -> level -> hp
  for (const no in props) {
    if (!/^\d{11}$/.test(no)) continue;
    const hp = hpOf(no);
    if (!(hp > 0)) continue;
    const key = `${no.slice(0, 6)}|${no.slice(9)}`;
    let m = rows.get(key);
    if (!m) rows.set(key, (m = new Map()));
    m.set(Number(no.slice(6, 9)), hp);
  }

  // grades: one list per distinct curve
  const gradeRows = new Map<string, [number, number][]>();
  for (const k in difficulty) {
    if (!/^\d{8}$/.test(k)) continue;
    const list = gradeRows.get(k.slice(0, 6)) ?? [];
    list.push([Number(k.slice(6)), num(difficulty[k].max_hp, 1)]);
    gradeRows.set(k.slice(0, 6), list);
  }
  const grades: [number, number][][] = [];
  const gradeIndex = new Map<string, number>();
  const gradeOf = (proto: string): number | undefined => {
    const list = gradeRows.get(proto);
    if (!list) return undefined;
    list.sort((a, b) => a[0] - b[0]);
    const sig = JSON.stringify(list);
    let i = gradeIndex.get(sig);
    if (i === undefined) {
      i = grades.length;
      grades.push(list);
      gradeIndex.set(sig, i);
    }
    return i;
  };

  // players (open world)
  const players: Record<string, number[]> = {};
  for (const k in adjust) {
    const m = /^\((-?\d+), (\d+)\)$/.exec(k);
    if (!m) continue;
    const list = players[m[1]] ?? [1, 1, 1, 1];
    const n = Number(m[2]);
    if (n >= 1 && n <= 4) list[n - 1] = num(adjust[k].max_hp, 1);
    players[m[1]] = list;
  }

  // scenario difficulties
  const stageMap = new Map<number, { id: number; range: number; rows: [number, number, number, number][] }>();
  for (const k in seasonal) {
    const r = seasonal[k];
    if (!r || typeof r !== "object" || r.difficulty_no === undefined) continue;
    const id = num(r.difficulty_no);
    const s = stageMap.get(id) ?? { id, range: num(r.effect_range, 1), rows: [] };
    const lv = Array.isArray(r.level_info) ? r.level_info : [];
    s.rows.push([num(r.type), num(lv[0]), num(lv[1], 999), num(r.max_hp, 1)]);
    stageMap.set(id, s);
  }
  const stages = [...stageMap.values()].sort((a, b) => a.id - b.id);
  for (const s of stages) s.rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  // codex icons and entries by prototype (unit id -> base_npc_data -> combat_prototype_no)
  const icons = new Map<string, string>();
  const codex = new Map<string, string>();
  for (const unit of Object.keys(book).sort()) {
    const icon = book[unit]?.icon_path;
    const proto = npcs[unit]?.combat_prototype_no;
    if (proto === undefined || proto === null) continue;
    if (typeof icon === "string" && icon && !icons.has(String(proto))) icons.set(String(proto), icon);
    const text = book[unit]?.text_no;
    if (text !== undefined && text !== null && text !== "" && !codex.has(String(proto))) codex.set(String(proto), String(text));
  }

  // the effects of the init buffs (an evaluator on the same reads)
  const getTable: GetTable = async (key) => {
    const v = await read(key);
    if (v === null) throw new Error(`table ${key} is not in the cache`);
    return v;
  };
  const ev = new BuffEvaluator(getTable);

  const curves: number[][] = [];
  const curveIndex = new Map<string, number>();
  const enemies: EnemyEntry[] = [];
  const ids = Object.keys(protos)
    .filter((k) => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b));
  for (const id of ids) {
    const p = protos[id];
    const cls = num(p.unit_prototype) as EnemyClassNo;
    if (!ENEMY_CLASS_NOS.includes(cls) || !isCall(p.name)) continue;
    const modes: EnemyEntry["modes"] = [];
    for (const mode of ENEMY_MODES) {
      const m = rows.get(`${id}|${mode}`);
      if (!m) continue;
      const levels = [...m.keys()].sort((a, b) => a - b);
      const from = levels[0];
      const values: number[] = [];
      for (let l = from; l <= levels[levels.length - 1]; l++) values.push(m.get(l) ?? 0);
      const coded = deltaCode(values);
      const sig = coded.join(",");
      let ci = curveIndex.get(sig);
      if (ci === undefined) {
        ci = curves.length;
        curves.push(coded);
        curveIndex.set(sig, ci);
      }
      modes.push([mode, from, ci]);
    }
    if (!modes.length) continue;
    const e: EnemyEntry = { id, name: p.name, cls, species: num(p.unit_species), modes };
    const g = gradeOf(id);
    if (g !== undefined) e.grade = g;
    const icon = icons.get(id);
    if (icon) e.icon = icon;
    const cx = codex.get(id);
    if (cx) e.codex = cx;
    // body parts
    const trig = typeof p.unit_trigger_file === "string" ? p.unit_trigger_file : "";
    if (trig) e.trigger = trig;
    if (trig) {
      const t = obj((await read("data/unit_triggers/" + trig)) ?? undefined);
      const bp = obj(t.body_params);
      const list = Array.isArray(bp.body_list) ? bp.body_list : [];
      const parts: BodyPart[] = [];
      for (const b of list) {
        const o = obj(b);
        const type = num(o.body_part_type);
        parts.push([String(o.body_name ?? ""), (type === 1 || type === 2 ? type : 0) as 0 | 1 | 2, round(num(o.dam_rate, 1), 4)]);
      }
      if (!parts.length && Object.keys(bp).length) {
        const type = num(bp.default_body_part_type);
        const rate = round(num(bp.default_dam_rate, 1), 4);
        if (type !== 0 || rate !== 1) parts.push(["body", (type === 1 || type === 2 ? type : 0) as 0 | 1 | 2, rate]);
      }
      if (parts.length) e.parts = parts;
    }
    // init buffs: static changes, conditional ones, phases
    const init = (Array.isArray(p.init_buff_dict) ? p.init_buff_dict : []).map((x) => num(x)).filter((x) => x > 0);
    const statics: [string, number][] = [];
    const conditional: [string, number][] = [];
    const effects: [string, number, string, 0 | 1][] = [];
    const phases: EnemyPhase[] = [];
    let floor: number | null = null;
    const seen = new Set<number>();
    for (const b of init) {
      try {
        const r = await ev.evaluate(b, 1);
        for (const x of r.effects) {
          if (x.target !== "self" || !DEFENSE_ATTR.test(x.attr)) continue;
          const v = round(x.value + x.perStack * x.maxStacks, 4);
          const absolute = x.attr === "max_hp" && Math.abs(v) >= MAX_HP_SHARE;
          const cond = !!x.conditions.length || !!x.duration || absolute;
          if (!cond) statics.push([x.attr, v]);
          else if (!conditional.some(([a, y]) => a === x.attr && y === v)) conditional.push([x.attr, v]);
          const buff = String(x.source ?? b).split(":")[0] || String(b);
          if (!effects.some(([a, y, f]) => a === x.attr && y === v && f === buff)) effects.push([x.attr, v, buff, cond ? 1 : 0]);
        }
      } catch {
        // a buff the evaluator cannot read: no defense from it
      }
      const ph = await phasesOf(read, buffData, b, seen);
      phases.push(...ph.phases);
      if (ph.floor !== null) floor = Math.max(floor ?? 0, ph.floor);
    }
    const defense = defenseOf(statics);
    if (Object.keys(defense).length) e.defense = defense;
    if (conditional.length) e.conditional = conditional;
    if (effects.length) e.effects = effects;
    if (init.length) e.init = init.map(String);
    if (phases.length) e.phases = phases;
    if (floor !== null) e.floor = floor;
    enemies.push(e);
  }
  return {
    version: ENEMY_CATALOG_VERSION,
    inputs: [...inputs].sort(),
    grades,
    players,
    stages,
    curves,
    enemies,
  };
}

const utf8 = new TextEncoder();

/** The catalog as the blob of the extraction (JSON). */
export const encodeCatalog = (c: EnemyCatalog): Uint8Array => utf8.encode(JSON.stringify(c));

/** The catalog of a blob; null for another version or broken data. */
export function decodeCatalog(blob: Uint8Array): EnemyCatalog | null {
  try {
    const c = JSON.parse(new TextDecoder().decode(blob)) as EnemyCatalog;
    return c && c.version === ENEMY_CATALOG_VERSION && Array.isArray(c.enemies) ? c : null;
  } catch {
    return null;
  }
}

/**
 * Make the catalog item of an extraction from its blobs (the tables are decoded on demand). Null
 * when the enemy tables are not there (an older game, a test archive).
 */
export async function catalogItem(get: (key: string) => Uint8Array | undefined): Promise<[string, Uint8Array] | null> {
  if (!get("data/combat_prototype_data") || !get("data/combat_property_data")) return null;
  const c = await buildEnemyCatalog(async (key) => {
    const b = get(key);
    return b ? decode(b) : null;
  });
  return [ENEMY_CATALOG_KEY, encodeCatalog(c)];
}

// ---------------------------------------------------------------- numbers of an enemy

/** The HP curve of an enemy in a mode: levels and max_hp. */
export function curveOf(c: EnemyCatalog, e: EnemyEntry, mode: string): { from: number; hp: number[] } | null {
  const m = e.modes.find((x) => x[0] === mode);
  if (!m) return null;
  return { from: m[1], hp: deltaDecode(c.curves[m[2]] ?? []) };
}

/** The levels of an enemy in a mode that have an HP row. */
export function levelsOf(c: EnemyCatalog, e: EnemyEntry, mode: string): number[] {
  const cv = curveOf(c, e, mode);
  if (!cv) return [];
  return cv.hp.map((hp, i) => (hp > 0 ? cv.from + i : -1)).filter((l) => l >= 0);
}

/** The base max_hp of a level (the nearest level with a row). */
export function baseHp(c: EnemyCatalog, e: EnemyEntry, mode: string, level: number): number {
  const cv = curveOf(c, e, mode);
  if (!cv || !cv.hp.length) return 0;
  const i = Math.max(0, Math.min(cv.hp.length - 1, Math.round(level) - cv.from));
  for (let d = 0; d < cv.hp.length; d++) {
    if (cv.hp[i - d] > 0) return cv.hp[i - d];
    if (cv.hp[i + d] > 0) return cv.hp[i + d];
  }
  return 0;
}

/** The grade factor of max_hp (grade 0: none). */
export function gradeFactor(c: EnemyCatalog, e: EnemyEntry, grade: number): number {
  if (!grade || e.grade === undefined) return 1;
  return c.grades[e.grade]?.find(([g]) => g === grade)?.[1] ?? 1;
}

/** The grades an enemy has (empty: the grade does not change its HP). */
export function gradesOf(c: EnemyCatalog, e: EnemyEntry): number[] {
  return e.grade === undefined ? [] : (c.grades[e.grade] ?? []).map(([g]) => g);
}

/** The players factor of max_hp in the open world (1–4 players; class -1: the default row). */
export function playersFactor(c: EnemyCatalog, cls: number, players: number): number {
  const n = Math.max(1, Math.min(4, Math.round(players)));
  return (c.players[String(cls)] ?? c.players["-1"] ?? [1, 1, 1, 1])[n - 1] ?? 1;
}

/** The scenario factor of max_hp: the row of the class whose level range holds the level (none: 1). */
export function stageFactor(c: EnemyCatalog, stage: number, cls: number, level: number): number {
  const s = c.stages.find((x) => x.id === stage);
  if (!s) return 1;
  const row = s.rows.find(([t, lo, hi]) => t === cls && level >= lo && level <= hi);
  return row ? row[3] : 1;
}

/** The choice of an enemy in the target section (numbers; see builds.ts EnemyState for the stored form). */
export interface EnemyChoice {
  id: string;
  mode: string;
  level: number;
  /** 0: no grade. */
  grade: number;
  /** 1–4 players in the open world. */
  players: number;
  /** difficulty_no of the scenario, 0: none. */
  stage: number;
}

/** The HP of an enemy and the factors (the formula of the header). */
export interface EnemyHp {
  base: number;
  grade: number;
  players: number;
  /** A = round(grade × players, 3). */
  adjust: number;
  stage: number;
  /** max_hp % of the init buffs (fraction). */
  buffs: number;
  total: number;
}

export function enemyHp(c: EnemyCatalog, e: EnemyEntry, ch: EnemyChoice): EnemyHp {
  const base = baseHp(c, e, ch.mode, ch.level);
  const grade = gradeFactor(c, e, ch.grade);
  const players = playersFactor(c, e.cls, ch.players);
  const adjust = Math.max(0.001, round(grade * players, 3));
  const stage = ch.stage ? stageFactor(c, ch.stage, e.cls, ch.level) : 1;
  const buffs = (e.defense?.maxHpPct ?? 0) / 100;
  const total = Math.round(base * (1 + (adjust - 1) + (stage - 1) + buffs));
  return { base, grade, players, adjust, stage, buffs, total: Math.max(0, total) };
}

/** Body parts of an enemy (none in the data: one part "body" with factor 1). */
export const partsOf = (e: EnemyEntry): BodyPart[] => (e.parts?.length ? e.parts : [["body", 0, 1]]);

/**
 * The default parts of the hits: the weak part with the highest factor for the weakspot hits, the
 * normal part with the highest factor (a hard part only when there is no normal one) for the others.
 */
export function defaultParts(e: EnemyEntry): { body: string; weak: string | null } {
  const parts = partsOf(e);
  const best = (list: BodyPart[]) => list.reduce<BodyPart | null>((a, b) => (!a || b[2] > a[2] ? b : a), null);
  const weak = best(parts.filter((p) => p[1] === 1));
  const body = best(parts.filter((p) => p[1] === 0)) ?? best(parts.filter((p) => p[1] === 2)) ?? weak;
  return { body: body?.[0] ?? "body", weak: weak?.[0] ?? null };
}

/** The phases that the simulation runs: an HP threshold and a known duration. */
export const simPhases = (e: EnemyEntry): EnemyPhase[] =>
  (e.phases ?? []).filter((p) => p.at !== null && p.seconds !== null && p.seconds > 0);

/** Durations of phases whose trigger is not in the data (a skill): suggestions for the manual skill phases. */
export const skillPhaseSeconds = (e: EnemyEntry): number[] =>
  (e.phases ?? []).filter((p) => p.at === null && p.seconds !== null && p.seconds > 0).map((p) => p.seconds!);

/** Lookup of the enemies by id. */
export function enemyIndex(c: EnemyCatalog | null): Map<string, EnemyEntry> {
  return new Map((c?.enemies ?? []).map((e) => [e.id, e]));
}
