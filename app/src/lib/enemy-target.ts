/**
 * An enemy of the game data as the target of a build (see lib/enemies.ts and docs/research.md,
 * "Enemies"): what choosing it sets in the target section, its HP with the choices of the build,
 * and the enemy of the simulation (HP, immunity phases, the end of the fight at the kill). No
 * framework code.
 */
import type { EnemyState, TargetImmunity, TargetNumber, TargetState } from "./builds";
import {
  defaultParts,
  enemyHp,
  enemyIndex,
  ENEMY_CATALOG_KEY,
  levelsOf,
  partsOf,
  simPhases,
  type EnemyCatalog,
  type EnemyChoice,
  type EnemyEntry,
  type EnemyHp,
} from "./enemies";
import type { SimEnemy, SimPhase } from "./simulation";
import { CLASS_PROTOTYPE, SPECIES_TYPE, type EnemyClass, type Species } from "./target";
import type { GetTable } from "./weapons";

/** The enemy catalog with a lookup by id. */
export interface EnemyData {
  catalog: EnemyCatalog;
  byId: Map<string, EnemyEntry>;
}

/** The catalog of the data in use (null: not there, e.g. a snapshot of an older app). */
export async function loadEnemies(getTable: GetTable): Promise<EnemyData | null> {
  let raw: unknown;
  try {
    raw = await getTable(ENEMY_CATALOG_KEY);
  } catch {
    return null;
  }
  const c = raw as EnemyCatalog | null;
  if (!c || typeof c !== "object" || c.version !== 1 || !Array.isArray(c.enemies)) return null;
  return { catalog: c, byId: enemyIndex(c) };
}

/** The class of the target section of an enemy class number (unit_prototype). */
export function enemyClassOf(cls: number): EnemyClass {
  const hit = (Object.keys(CLASS_PROTOTYPE) as Exclude<EnemyClass, "any">[]).find((k) => CLASS_PROTOTYPE[k] === cls);
  return hit ?? "any";
}

/** The species of the target section of a UnitSpeciesType. */
export function speciesOf(type: number): Species {
  const hit = (Object.keys(SPECIES_TYPE) as Exclude<Species, "any">[]).find((k) => SPECIES_TYPE[k] === type);
  return hit ?? "none";
}

const typed = (s: string, d: number): number => {
  const v = Number.parseFloat(String(s).replace(",", "."));
  return String(s).trim() && Number.isFinite(v) ? v : d;
};

/** The choice of a stored enemy as numbers (the mode and level within the data of the enemy). */
export function enemyChoiceOf(c: EnemyCatalog, e: EnemyEntry, s: EnemyState): EnemyChoice {
  const mode = e.modes.some((m) => m[0] === s.mode) ? s.mode : (e.modes.find((m) => m[0] === "01") ?? e.modes[0])[0];
  const levels = levelsOf(c, e, mode);
  const want = Math.round(typed(s.level, 50));
  const level = levels.length ? levels.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)) : want;
  return {
    id: e.id,
    mode,
    level,
    grade: Math.max(0, Math.round(typed(s.grade, 0))),
    players: Math.max(1, Math.min(4, Math.round(typed(s.players, 1)))),
    stage: Math.max(0, Math.round(typed(s.stage, 0))),
  };
}

/** The HP of a stored enemy with its factors; `manual`: the user's HP (null: from the game data). */
export function hpOfState(c: EnemyCatalog, e: EnemyEntry, s: EnemyState): EnemyHp & { manual: number | null } {
  const h = enemyHp(c, e, enemyChoiceOf(c, e, s));
  const manual = s.hp.trim() ? Math.max(0, Math.round(typed(s.hp, 0))) : null;
  return { ...h, manual, total: manual ?? h.total };
}

/** The phases of the enemy's skills that the user set (count × seconds, at evenly spaced HP shares). */
export function skillPhasesOf(s: EnemyState): SimPhase[] {
  const n = Math.max(0, Math.min(10, Math.round(typed(s.skillPhases, 0))));
  const sec = Math.max(0, Math.min(120, typed(s.skillSeconds, 0)));
  if (!n || !(sec > 0)) return [];
  return Array.from({ length: n }, (_, i) => ({
    kind: "invincible" as const,
    at: Math.round((1 - (i + 1) / (n + 1)) * 1e4) / 1e4,
    lock: 1,
    seconds: sec,
    skill: true,
    ...(s.skillFull ? { full: true } : {}),
  }));
}

/** The enemy of the simulation (null: no enemy, or one that the data in use does not have). */
export function simEnemyOf(d: EnemyData | null | undefined, t: TargetState | undefined): SimEnemy | null {
  const s = t?.enemy;
  if (!d || !s) return null;
  const e = d.byId.get(s.id);
  if (!e) return null;
  const hp = hpOfState(d.catalog, e, s).total;
  if (!(hp > 0)) return null;
  const phases: SimPhase[] = s.phases
    ? simPhases(e).map((p) => ({
        kind: p.kind,
        at: p.at!,
        lock: p.lock,
        seconds: p.seconds!,
        ...(p.full ? { full: true } : {}),
      }))
    : [];
  phases.push(...skillPhasesOf(s));
  return {
    hp,
    phases,
    ...(s.phases && e.floor !== undefined ? { floor: e.floor } : {}),
    endOnKill: s.untilKill,
  };
}

const pctText = (x: number) => String(Math.round(x * 10000) / 100);

/**
 * The target of a build with an enemy chosen: its class and species, the reduction, resistances,
 * vulnerability and immunities of its init buffs, and the body parts of the hits (the weak part with
 * the highest factor for the weakspot hits). The other fields and the statuses stay.
 */
export function applyEnemy(t: TargetState, d: EnemyData, s: EnemyState): void {
  const e = d.byId.get(s.id);
  if (!e) return;
  const def = e.defense ?? {};
  t.enemyClass = enemyClassOf(e.cls);
  t.species = speciesOf(e.species);
  const set = (k: TargetNumber, v: number | undefined) => (t[k] = pctText(v ?? 0));
  set("damageReduction", def.damageReduction);
  set("vulnerability", def.vulnerability);
  set("physicsResist", def.resist?.physics);
  set("blazeResist", def.resist?.blaze);
  set("frostResist", def.resist?.frost);
  set("shockResist", def.resist?.shock);
  set("blastResist", def.resist?.blast);
  set("weaponResist", def.weaponResist);
  set("statusResist", def.statusResist);
  set("critDmgReduction", def.critDmgReduction);
  set("weakspotDmgReduction", def.weakspotDmgReduction);
  const immune: TargetImmunity[] = [];
  if (def.immuneAll) immune.push("all");
  if (def.immuneWeapon) immune.push("weapon");
  if (def.immuneStatus) immune.push("status");
  immune.push(...(def.immuneElements ?? []));
  t.immune = immune;
  const parts = defaultParts(e);
  s.part = parts.body;
  s.weakPart = parts.weak ?? "";
  applyParts(t, e, s);
  t.enemy = s;
}

/** The body part fields of the target from the parts of the enemy choice. */
export function applyParts(t: TargetState, e: EnemyEntry, s: EnemyState): void {
  const parts = partsOf(e);
  const body = parts.find((p) => p[0] === s.part) ?? parts[0];
  const weak = parts.find((p) => p[0] === s.weakPart && p[1] === 1);
  t.partRate = pctText(body[2]);
  t.weakPartRate = weak ? pctText(weak[2]) : "";
}
