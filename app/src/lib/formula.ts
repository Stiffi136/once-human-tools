/**
 * The damage formula of the game, evaluated from the game data.
 *
 * game_common/data/formula_data/damage_formula.pyc is a plain Python module (no bindict)
 * with a formula graph (cache key "module/formula_data/damage_formula", see data.ts):
 *
 *   Leaves          (name, expr id, dependent ids): the inputs. Names without a prefix are
 *                   attacker values, "BB.<name>" values that the game binds per target
 *                   (e.g. BB.bound_attack_type_dam_add_rate = attack_type_dam_add_rate_<type>
 *                   of the attacker, BB.hurt_deepen_rate = vulnerability of the target).
 *   Exprs           (id, dependent ids, expression, initial value); an expression is
 *                   ("NumberExpr", n), ("NameExpr", name, source id or -1 for a leaf),
 *                   ("BinopListExpr", a, op, b, op, c …) or ("FunctionExpr", fn, args …).
 *                   Operands and arguments are expr ids. Ids only refer to lower ids.
 *   Targets         (name, expr id): the named results, e.g. final_attack (damage of a hit).
 *   AttackerLeaves / TargetLeaves: leaf names by side. version: the formula version.
 *
 * evaluate() runs the graph. The calculator feeds it the values of a hit (hitLeaves) and
 * reads final_attack; crit and weakspot are fixed per evaluation (is_crit, is_weak) and the
 * average weights the four outcomes. Without the game data (or with a graph that does not
 * fit) the built-in copy of the same formula (version 14) is used: builtinHit.
 *
 * The formula, its buckets and the mapping of the leaves: docs/research.md,
 * "Damage formula (game data)".
 */

/** One expression of the graph. */
export type FormulaExpr =
  | { t: "num"; v: number }
  | { t: "leaf"; name: string; init: number }
  | { t: "name"; name: string; src: number }
  | { t: "op"; args: number[]; ops: string[] }
  | { t: "fn"; fn: string; args: number[] };

/** The parsed formula graph (plain data: it can go to a web worker). */
export interface FormulaGraph {
  version: number;
  exprs: FormulaExpr[];
  /** Named nodes (leaves and named intermediate values) -> expr id. */
  names: Record<string, number>;
  /** Named results -> expr id. */
  targets: Record<string, number>;
  attackerLeaves: string[];
  targetLeaves: string[];
}

/** Cache key of the module (data.ts moduleByKey). */
export const DAMAGE_FORMULA_MODULE = "module/formula_data/damage_formula";

/** The formula version that the built-in copy follows. */
export const BUILTIN_FORMULA_VERSION = 14;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Parse the globals of the module (tuples as arrays). Null if the module has no usable
 * graph (no final_attack, unknown expression types or forward references).
 */
export function parseFormula(mod: Record<string, unknown> | null | undefined): FormulaGraph | null {
  if (!mod) return null;
  const rows = list(mod.Exprs);
  if (!rows.length) return null;
  const exprs: FormulaExpr[] = [];
  const names: Record<string, number> = {};
  for (let i = 0; i < rows.length; i++) {
    const r = list(rows[i]);
    const e = list(r[2]);
    if (r[0] !== i) return null; // ids are positions
    const init = isNum(r[3]) ? r[3] : typeof r[3] === "boolean" ? Number(r[3]) : 0;
    const ref = (x: unknown) => (isNum(x) && Number.isInteger(x) && x >= 0 && x < i ? x : -1);
    switch (e[0]) {
      case "NumberExpr":
        if (!isNum(e[1])) return null;
        exprs.push({ t: "num", v: e[1] });
        break;
      case "NameExpr": {
        const name = String(e[1]);
        if (e[2] === -1) exprs.push({ t: "leaf", name, init });
        else {
          const src = ref(e[2]);
          if (src < 0) return null;
          exprs.push({ t: "name", name, src });
        }
        names[name] = i;
        break;
      }
      case "BinopListExpr": {
        const args: number[] = [];
        const ops: string[] = [];
        for (let k = 1; k < e.length; k++) {
          if (k % 2) {
            const a = ref(e[k]);
            if (a < 0) return null;
            args.push(a);
          } else {
            if (!(String(e[k]) in BINOPS)) return null;
            ops.push(String(e[k]));
          }
        }
        if (args.length !== ops.length + 1) return null;
        exprs.push({ t: "op", args, ops });
        break;
      }
      case "FunctionExpr": {
        const fn = String(e[1]);
        if (!(fn in FUNCTIONS)) return null;
        const args = e.slice(2).map(ref);
        if (args.some((a) => a < 0)) return null;
        exprs.push({ t: "fn", fn, args });
        break;
      }
      default:
        return null;
    }
  }
  const targets: Record<string, number> = {};
  for (const t of list(mod.Targets)) {
    const [name, id] = list(t);
    if (typeof name === "string" && isNum(id) && id >= 0 && id < exprs.length) targets[name] = id;
  }
  if (targets.final_attack === undefined) return null;
  return {
    version: isNum(mod.version) ? mod.version : 0,
    exprs,
    names,
    targets,
    attackerLeaves: list(mod.AttackerLeaves).map(String),
    targetLeaves: list(mod.TargetLeaves).map(String),
  };
}

// ---------------------------------------------------------------- evaluation

const BINOPS: Record<string, { prec: number; f: (a: number, b: number) => number }> = {
  "*": { prec: 3, f: (a, b) => a * b },
  "/": { prec: 3, f: (a, b) => (b === 0 ? 0 : a / b) },
  "+": { prec: 2, f: (a, b) => a + b },
  "-": { prec: 2, f: (a, b) => a - b },
  "<": { prec: 1, f: (a, b) => Number(a < b) },
  "<=": { prec: 1, f: (a, b) => Number(a <= b) },
  ">": { prec: 1, f: (a, b) => Number(a > b) },
  ">=": { prec: 1, f: (a, b) => Number(a >= b) },
  "==": { prec: 1, f: (a, b) => Number(a === b) },
  "!=": { prec: 1, f: (a, b) => Number(a !== b) },
};

/**
 * The functions of the graph (FormulaData.FUNC_MAP of the game). Their bytecode is not
 * decoded; the versions here are what the calculator needs:
 * - random(lo, hi, _RANDOM): the game draws a number; here lo + (hi − lo) × _RANDOM.
 * - get_expect_rate(rate, dis_count, speed_factor): the game's pseudo-random correction
 *   (crits after a run without crits get likelier); on average it is the rate itself.
 * - get_final_is_crit(defined_fixed_crit, is_crit): a fixed crit (> 0 yes, < 0 no) wins.
 */
const FUNCTIONS: Record<string, (a: number[]) => number> = {
  max: (a) => Math.max(...a),
  min: (a) => Math.min(...a),
  clamp: (a) => Math.min(a[2], Math.max(a[1], a[0])),
  random: (a) => a[0] + (a[1] - a[0]) * (a[2] ?? 0),
  get_expect_rate: (a) => a[0],
  get_final_is_crit: (a) => (a[0] > 0 ? 1 : a[0] < 0 ? 0 : a[1]),
};

/** Value of a binary operator list with Python precedence (comparisons bind weakest). */
function binopList(vals: number[], ops: string[]): number {
  // shunting yard over at most a dozen operands
  const out: number[] = [vals[0]];
  const stack: string[] = [];
  const reduce = () => {
    const op = stack.pop()!;
    const b = out.pop()!;
    const a = out.pop()!;
    out.push(BINOPS[op].f(a, b));
  };
  for (let i = 0; i < ops.length; i++) {
    const p = BINOPS[ops[i]].prec;
    while (stack.length && BINOPS[stack[stack.length - 1]].prec >= p) reduce();
    stack.push(ops[i]);
    out.push(vals[i + 1]);
  }
  while (stack.length) reduce();
  return out[0];
}

/** Leaf values by name (missing leaves keep their initial value). */
export type Leaves = Record<string, number>;

/**
 * Values of all nodes. `overrides` replaces named nodes (leaves or intermediate values,
 * e.g. is_crit) with fixed values.
 */
export function evaluate(g: FormulaGraph, leaves: Leaves, overrides: Leaves = {}): Float64Array {
  const v = new Float64Array(g.exprs.length);
  const fixed = new Map<number, number>();
  for (const k in overrides) {
    const id = g.names[k];
    if (id !== undefined) fixed.set(id, overrides[k]);
  }
  for (let i = 0; i < g.exprs.length; i++) {
    const f = fixed.get(i);
    if (f !== undefined) {
      v[i] = f;
      continue;
    }
    const e = g.exprs[i];
    switch (e.t) {
      case "num":
        v[i] = e.v;
        break;
      case "leaf": {
        const x = leaves[e.name];
        v[i] = x === undefined ? e.init : x;
        break;
      }
      case "name":
        v[i] = v[e.src];
        break;
      case "op":
        v[i] = binopList(
          e.args.map((a) => v[a]),
          e.ops,
        );
        break;
      case "fn":
        v[i] = FUNCTIONS[e.fn](e.args.map((a) => v[a]));
        break;
    }
  }
  return v;
}

/**
 * The hit of a graph as evaluate() with the override is_crit, compiled once: only the nodes that
 * final_attack, final_crit_rate and use_crit need, the operator lists as postfix programs (the same
 * operations in the same order as binopList), one array for the values. The simulation runs it for
 * every change of the values of a fight: the plain evaluate() was most of its time.
 */
export function compileHits(g: FormulaGraph): (leaves: Leaves, crit: number) => FormulaHit {
  const t = g.targets;
  const critId = g.names.is_crit ?? -1;
  const n = g.exprs.length;
  const need = new Uint8Array(n);
  const todo = [t.final_attack, t.final_crit_rate, t.use_crit].filter((x) => x !== undefined);
  while (todo.length) {
    const i = todo.pop()!;
    if (need[i]) continue;
    need[i] = 1;
    if (i === critId) continue;
    const e = g.exprs[i];
    if (e.t === "name") todo.push(e.src);
    else if (e.t === "op" || e.t === "fn") todo.push(...e.args);
  }
  const opList = Object.keys(BINOPS);
  const opFns = opList.map((k) => BINOPS[k].f);
  type Step =
    | { i: number; k: 0; v: number }
    | { i: number; k: 1; name: string; init: number }
    | { i: number; k: 2; src: number }
    | { i: number; k: 3; prog: Int32Array }
    | { i: number; k: 4; fn: (a: number[]) => number; args: number[] }
    | { i: number; k: 5 };
  const steps: Step[] = [];
  let depth = 1;
  for (let i = 0; i < n; i++) {
    if (!need[i]) continue;
    if (i === critId) {
      steps.push({ i, k: 5 });
      continue;
    }
    const e = g.exprs[i];
    if (e.t === "num") steps.push({ i, k: 0, v: e.v });
    else if (e.t === "leaf") steps.push({ i, k: 1, name: e.name, init: e.init });
    else if (e.t === "name") steps.push({ i, k: 2, src: e.src });
    else if (e.t === "fn") steps.push({ i, k: 4, fn: FUNCTIONS[e.fn], args: e.args });
    else {
      // postfix: an operand is its id (>= 0), an operator -1 - its index in opList
      const prog: number[] = [e.args[0]];
      const stack: string[] = [];
      for (let k = 0; k < e.ops.length; k++) {
        const p = BINOPS[e.ops[k]].prec;
        while (stack.length && BINOPS[stack[stack.length - 1]].prec >= p) prog.push(-1 - opList.indexOf(stack.pop()!));
        stack.push(e.ops[k]);
        prog.push(e.args[k + 1]);
      }
      while (stack.length) prog.push(-1 - opList.indexOf(stack.pop()!));
      depth = Math.max(depth, e.args.length);
      steps.push({ i, k: 3, prog: Int32Array.from(prog) });
    }
  }
  const v = new Float64Array(n);
  const st = new Float64Array(depth + 1);
  return (leaves, crit) => {
    for (let s = 0; s < steps.length; s++) {
      const x = steps[s];
      switch (x.k) {
        case 0:
          v[x.i] = x.v;
          break;
        case 1: {
          const l = leaves[x.name];
          v[x.i] = l === undefined ? x.init : l;
          break;
        }
        case 2:
          v[x.i] = v[x.src];
          break;
        case 3: {
          let sp = 0;
          const p = x.prog;
          for (let k = 0; k < p.length; k++) {
            const c = p[k];
            if (c >= 0) st[sp++] = v[c];
            else {
              const b = st[--sp];
              st[sp - 1] = opFns[-1 - c](st[sp - 1], b);
            }
          }
          v[x.i] = st[0];
          break;
        }
        case 4:
          v[x.i] = x.fn(x.args.map((a) => v[a]));
          break;
        case 5:
          v[x.i] = crit;
          break;
      }
    }
    return { damage: v[t.final_attack], critRate: v[t.final_crit_rate], canCrit: v[t.use_crit] > 0 };
  };
}

/** Value of a named node (target, leaf or named intermediate) after evaluate(). */
export function valueOf(g: FormulaGraph, values: Float64Array, name: string): number | undefined {
  const id = g.targets[name] ?? g.names[name];
  return id === undefined ? undefined : values[id];
}

// ---------------------------------------------------------------- hits

/** Result of one hit with crit fixed. */
export interface FormulaHit {
  /** final_attack: the damage. */
  damage: number;
  /** final_crit_rate (before the cap at 100 %). */
  critRate: number;
  /** use_crit: this hit can crit. */
  canCrit: boolean;
}

/** A damage formula: the game's graph or the built-in copy. */
export interface DamageFormula {
  source: "game" | "builtin";
  version: number;
  /** One hit with the leaf values and crit forced on (1) or off (0). */
  hit(leaves: Leaves, crit: number): FormulaHit;
}

/** Leaves that hitLeaves sets; a graph without one of them cannot be used. */
export const FED_LEAVES = [
  "attack",
  "formula_attack_type",
  "element_type",
  "keyword_type",
  "dis_dam_rate",
  "use_final_dam_add_rate",
  "use_final_ignore_dam_rate",
  "unit_part_weak_dam_rate",
  "attack_type_crit_enable",
  "crit_rate",
  "weak_dam_rate",
  "is_weak",
  "final_dam_add_rate",
  "BB.bound_attack_type_dam_add_rate",
  "BB.bound_element_type_dam_add_rate",
  "BB.bound_crit_dam_rate",
  "BB.keyword_proc_dam_add_rate",
  "BB.keyword_proc_crit_enable",
  "BB.keyword_proc_crit_rate_add_rate",
  "BB.keyword_proc_crit_dam_add_rate",
  "BB.keyword_proc_weak_dam_add_rate",
  "BB.unit_prototype_dam_add_rate",
  "BB.hurt_deepen_rate",
  "BB.ignore_dam_rate",
  "BB.element_type_ignore_dam_rate",
  "BB.attack_type_ignore_dam_rate",
  "BB.ignore_crit_dam_rate",
  "BB.ignore_weak_dam_rate",
  "BB.debuff_type",
  "BB.debuff_type_dam_add_rate",
  "debuff_type_dam_add_rate_all",
  "BB.pvp_adjust_factor",
];

/** Leaves of FED_LEAVES (or the result nodes) that the graph does not have. */
export function missingLeaves(g: FormulaGraph): string[] {
  const out = FED_LEAVES.filter((n) => g.exprs[g.names[n]]?.t !== "leaf");
  for (const n of ["final_attack", "final_crit_rate", "use_crit"]) if (g.targets[n] === undefined) out.push(n);
  if (g.names.is_crit === undefined) out.push("is_crit");
  return out;
}

const compiled = new WeakMap<FormulaGraph, DamageFormula>();

let active: FormulaGraph | null = null;

/** The graph of the game data that loadKeywords found (null: none, the built-in copy is used). */
export function activeFormula(): FormulaGraph | null {
  return active;
}

export function setActiveFormula(g: FormulaGraph | null): void {
  active = g;
}

/**
 * The formula of a graph (cached per graph object), or the built-in copy when there is
 * no graph or it lacks a leaf that the calculator sets.
 */
export function damageFormula(g?: FormulaGraph | null): DamageFormula {
  if (!g) return BUILTIN;
  let f = compiled.get(g);
  if (!f) {
    if (missingLeaves(g).length) f = BUILTIN;
    else {
      f = { source: "game", version: g.version, hit: compileHits(g) };
    }
    compiled.set(g, f);
  }
  return f;
}

// ---------------------------------------------------------------- built-in copy

const L = (l: Leaves, name: string, d = 0) => l[name] ?? d;

/**
 * The game formula (version 14) for the leaves that the calculator sets (FED_LEAVES); the
 * other leaves stay at 0 (no melee, no special bullets, no shield, no field, no crit or
 * weakspot bonus against a status: those are in the crit and weakspot buckets).
 * Tests check it against the graph of the game data.
 */
export function builtinHit(l: Leaves, crit: number): FormulaHit {
  const type = L(l, "formula_attack_type");
  const isItem = Number(type === 6);
  const isBuff = Number(type === 4); // status damage (Dot)
  const isKw = Number(L(l, "keyword_type") !== 0);
  const typeCrit = L(l, "attack_type_crit_enable");
  const kwCrit = isKw * L(l, "BB.keyword_proc_crit_enable");
  // use_crit = not an item × (status damage only as a keyword) × crit enable of the type
  //            × crit enable of the keyword
  const useCrit = (1 - isItem) * (isBuff * isKw + (1 - isBuff)) * typeCrit * (isKw ? kwCrit : 1);
  const critRate = Math.max(0, L(l, "crit_rate") + kwCrit * L(l, "BB.keyword_proc_crit_rate_add_rate"));
  const isCrit = Math.min(1, Math.max(0, useCrit * crit));
  const critDmg = Math.max(0, L(l, "BB.bound_crit_dam_rate") + kwCrit * L(l, "BB.keyword_proc_crit_dam_add_rate"));
  // weakspot: status damage only with BB.attack_buff_use_weak (0)
  const useWeak = Math.min(1, Math.max(0, 1 - isBuff));
  const isWeak = useWeak * L(l, "is_weak");
  const weakDmg = Math.max(0, L(l, "weak_dam_rate") + isKw * L(l, "BB.keyword_proc_weak_dam_add_rate"));
  // DMG against the target: status of the target + class / species (one sum, other_dam_rate)
  const inBuff = Number(L(l, "BB.debuff_type") !== 0);
  const otherDmg =
    inBuff * (L(l, "BB.debuff_type_dam_add_rate") + L(l, "debuff_type_dam_add_rate_all")) +
    L(l, "BB.unit_prototype_dam_add_rate");
  const additional =
    (1 + L(l, "BB.bound_attack_type_dam_add_rate")) *
    (1 + isKw * L(l, "BB.keyword_proc_dam_add_rate")) *
    L(l, "unit_part_weak_dam_rate") *
    (1 + isCrit * critDmg + isWeak * weakDmg) *
    Math.max(1 + L(l, "BB.bound_element_type_dam_add_rate"), 0) *
    (1 + otherDmg) *
    L(l, "dis_dam_rate") *
    (1 + L(l, "final_dam_add_rate"));
  const useAdd = L(l, "use_final_dam_add_rate");
  const ignore =
    (1 + L(l, "BB.hurt_deepen_rate") - Math.max(L(l, "BB.ignore_dam_rate"), 0)) *
    (1 - L(l, "BB.element_type_ignore_dam_rate")) *
    (1 - L(l, "BB.attack_type_ignore_dam_rate")) *
    (1 - isCrit * L(l, "BB.ignore_crit_dam_rate")) *
    (1 - isWeak * L(l, "BB.ignore_weak_dam_rate"));
  const useIgnore = L(l, "use_final_ignore_dam_rate");
  const damage =
    L(l, "attack") *
    (useAdd * additional + 1 - useAdd) *
    (useIgnore * ignore + 1 - useIgnore) *
    L(l, "BB.pvp_adjust_factor");
  return { damage: Math.max(0, damage), critRate, canCrit: useCrit > 0 };
}

const BUILTIN: DamageFormula = { source: "builtin", version: BUILTIN_FORMULA_VERSION, hit: builtinHit };

// ---------------------------------------------------------------- the calculator's hits

/** formula_attack_type (dcs_extend/const/formula_const FormulaAttackType). */
export const ATTACK_TYPE = { melee: 1, remote: 2, bomb: 3, dot: 4, skill: 5, item: 6, facility: 7 } as const;

/** element_type (element_type_data, suffix_element_name of the attributes). */
export const ELEMENT_TYPE = { physics: 0, blaze: 1, frost: 2, shock: 3, blast: 6 } as const;

/**
 * Values of the target for one hit (the resistances of the hit's element and attack type).
 * The default is a training dummy (no damage reduction, no resistance, body part ×1); the
 * calculator's target section sets them (target.ts).
 */
export interface TargetValues {
  /** hurt_deepen_rate (G13), 0..1. */
  vulnerability: number;
  /** ignore_dam_rate (G11): damage reduction, −1..0.9. */
  damageReduction: number;
  /** element_type_ignore_dam_rate_<element> (G41–G45): elemental resistance of the hit's element. */
  elementResist: number;
  /** attack_type_ignore_dam_rate_<type> (G51–G55): reduction of the hit's attack type (remote, dot). */
  attackTypeResist?: number;
  /** ignore_crit_dam_rate (E05): less damage of crits. */
  critDmgReduction?: number;
  /** ignore_weak_dam_rate (E06): less damage of weakspot hits. */
  weakspotDmgReduction?: number;
  /** dam_rate of the hit body part (unit_part_weak_dam_rate). */
  partRate: number;
  /** dam_rate of the part of a weakspot hit (an enemy's weak part); missing: partRate. */
  weakPartRate?: number;
  /** The target takes no damage of this hit (an immunity of an enemy). */
  immune?: boolean;
}

/** The default target: a training dummy. */
export const TRAINING_DUMMY: TargetValues = {
  vulnerability: 0,
  damageReduction: 0,
  elementResist: 0,
  attackTypeResist: 0,
  critDmgReduction: 0,
  weakspotDmgReduction: 0,
  partRate: 1,
};

/** One hit of the calculator (weapon bullet, keyword hit or status tick). All rates are fractions. */
export interface HitSpec {
  /** The attack value of the hit: bullet damage, Attack × base or Psi Intensity × base. */
  attack: number;
  attackType: number;
  element: number;
  /** keyword_status_id of a keyword hit (301 Burn … 312 Shrapnel), 0 = none. */
  keyword: number;
  falloff: number;
  /** attack_type_dam_add_rate_<type>: Weapon DMG (remote) or Status DMG (dot). */
  typeDmg: number;
  /** element_type_dam_add_rate_<element>. */
  elementDmg: number;
  critRate: number;
  critDmg: number;
  weakspotDmg: number;
  /** DMG against the target (enemy class, species): one sum with the status bonus. */
  enemyDmg: number;
  /**
   * DMG against a target with a status (BB.debuff_type_dam_add_rate: the bonuses of the
   * statuses that the target has, weighted with their share of time) and against any status
   * (debuff_type_dam_add_rate_all, weighted with the share of time with at least one status).
   */
  statusDmg?: number;
  statusAllDmg?: number;
  /** final_dam_add_rate (E98). */
  finalDmg: number;
  /** Bonuses of the keyword (keyword_proc_*_<kw>); used for keyword hits only. */
  keywordDmg: number;
  keywordCritEnable: boolean;
  keywordCritRate: number;
  keywordCritDmg: number;
  keywordWeakspotDmg: number;
  target: TargetValues;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * Leaf values of a hit. The rates are clamped to the limits of their attributes
 * (char_property_data min_val / max_val), e.g. vulnerability at most 100 %.
 */
export function hitLeaves(h: HitSpec): Leaves {
  return {
    attack: Math.max(0, h.attack),
    formula_attack_type: h.attackType,
    element_type: h.element,
    keyword_type: h.keyword,
    dis_dam_rate: h.falloff,
    use_final_dam_add_rate: 1,
    use_final_ignore_dam_rate: 1,
    unit_part_weak_dam_rate: h.target.partRate,
    attack_type_crit_enable: 1, // attack_type_crit_enable_remote / _dot: init 1
    crit_rate: clamp(h.critRate, 0, 1),
    weak_dam_rate: clamp(h.weakspotDmg, 0, 5),
    final_dam_add_rate: clamp(h.finalDmg, -0.9, 10),
    "BB.bound_attack_type_dam_add_rate": clamp(h.typeDmg, -0.9, 10),
    "BB.bound_element_type_dam_add_rate": clamp(h.elementDmg, -0.9, 10),
    "BB.bound_crit_dam_rate": clamp(h.critDmg, 0, 5),
    "BB.keyword_proc_dam_add_rate": clamp(h.keywordDmg, -0.9, 10),
    "BB.keyword_proc_crit_enable": h.keywordCritEnable ? 1 : 0,
    "BB.keyword_proc_crit_rate_add_rate": clamp(h.keywordCritRate, -1, 10),
    "BB.keyword_proc_crit_dam_add_rate": clamp(h.keywordCritDmg, -1, 10),
    "BB.keyword_proc_weak_dam_add_rate": clamp(h.keywordWeakspotDmg, -1, 10),
    "BB.unit_prototype_dam_add_rate": clamp(h.enemyDmg, -0.9, 10),
    // the status bonuses are weighted already: "target in a status" is on when one is there
    "BB.debuff_type": (h.statusDmg ?? 0) || (h.statusAllDmg ?? 0) ? 1 : 0,
    "BB.debuff_type_dam_add_rate": clamp(h.statusDmg ?? 0, 0, 10),
    debuff_type_dam_add_rate_all: clamp(h.statusAllDmg ?? 0, 0, 10),
    "BB.hurt_deepen_rate": clamp(h.target.vulnerability, 0, 1),
    "BB.ignore_dam_rate": clamp(h.target.damageReduction, -1, 0.9),
    "BB.element_type_ignore_dam_rate": clamp(h.target.elementResist, -1, 0.9),
    "BB.attack_type_ignore_dam_rate": clamp(h.target.attackTypeResist ?? 0, -1, 0.9),
    "BB.ignore_crit_dam_rate": clamp(h.target.critDmgReduction ?? 0, -1, 0.9),
    "BB.ignore_weak_dam_rate": clamp(h.target.weakspotDmgReduction ?? 0, -1, 0.9),
    "BB.pvp_adjust_factor": 1,
    is_weak: 0,
  };
}

/** Damage of a hit in its four outcomes and the chance of a crit. */
export interface HitOutcomes {
  normal: number;
  crit: number;
  weakspot: number;
  critWeakspot: number;
  /** Chance of a crit (0 if the hit cannot crit), capped at 100 %. */
  critRate: number;
}

/** The four outcomes of a hit (crit and weakspot on / off) through a formula. */
export function hitOutcomes(f: DamageFormula, h: HitSpec): HitOutcomes {
  if (h.target.immune) return { normal: 0, crit: 0, weakspot: 0, critWeakspot: 0, critRate: 0 };
  const l = hitLeaves(h);
  // a weakspot hit hits the weak part (its own dam_rate), the other hits the body part
  const wr = h.target.weakPartRate;
  const weak = { ...l, is_weak: 1, ...(wr !== undefined ? { unit_part_weak_dam_rate: wr } : {}) };
  const n = f.hit(l, 0);
  const c = f.hit(l, 1);
  return {
    normal: n.damage,
    crit: c.damage,
    weakspot: f.hit(weak, 0).damage,
    critWeakspot: f.hit(weak, 1).damage,
    critRate: n.canCrit ? clamp(n.critRate, 0, 1) : 0,
  };
}

/** Expected damage of a hit with a weakspot share (0..1). */
export function averageOf(o: HitOutcomes, weakspotShare: number): number {
  const c = o.critRate;
  const w = clamp(weakspotShare, 0, 1);
  return (1 - c) * (1 - w) * o.normal + c * (1 - w) * o.crit + (1 - c) * w * o.weakspot + c * w * o.critWeakspot;
}
