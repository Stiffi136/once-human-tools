/**
 * The enemies of the target section: names, the list of the picker, the view of a chosen enemy
 * (plain data for the panel). No Qwik code here.
 */
import { gameText, type Translate } from "../../lib/data";
import type { EnemyState } from "../../lib/builds";
import {
  gradesOf,
  levelsOf,
  partsOf,
  simPhases,
  skillPhaseSeconds,
  stageFactor,
  type BodyPart,
  type EnemyEntry,
  type EnemyPhase,
} from "../../lib/enemies";
import {
  enemyChoiceOf,
  enemyClassOf,
  hpOfState,
  speciesOf,
  type EnemyData,
} from "../../lib/enemy-target";
import type { EnemyClass, Species } from "../../lib/target";

/** The enemies with their translated names. */
export interface EnemyContext extends EnemyData {
  names: Map<string, string>;
}

export function enemyContext(d: EnemyData, tr: Translate | null): EnemyContext {
  const names = new Map<string, string>();
  for (const e of d.catalog.enemies)
    names.set(e.id, gameText(e.name, tr) || e.id);
  return { ...d, names };
}

/** One row of the picker. */
export interface EnemyRow {
  id: string;
  name: string;
  cls: EnemyClass;
  species: Species;
  icon: string;
  /** The modes the enemy has ("01" …). */
  modes: string[];
  /** Has immunity phases or a lock in the data. */
  phases: boolean;
}

const CLASS_ORDER: Record<string, number> = {
  boss: 0,
  leader: 1,
  elite: 2,
  normal: 3,
  any: 4,
};

/** The rows of the picker: bosses first, then by name. */
export function enemyRows(c: EnemyContext): EnemyRow[] {
  return c.catalog.enemies
    .map((e) => ({
      id: e.id,
      name: c.names.get(e.id) ?? e.id,
      cls: enemyClassOf(e.cls),
      species: speciesOf(e.species),
      icon: e.icon ?? "",
      modes: e.modes.map((m) => String(m[0])),
      phases: !!e.phases?.length || e.floor !== undefined,
    }))
    .sort(
      (a, b) =>
        CLASS_ORDER[a.cls] - CLASS_ORDER[b.cls] ||
        a.name.localeCompare(b.name) ||
        Number(a.id) - Number(b.id),
    );
}

/** Rows that match a search (name or id; every word). */
export function filterEnemies(rows: EnemyRow[], query: string): EnemyRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => {
    const hay = `${r.name} ${r.id}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The view of the chosen enemy (plain data). */
export interface EnemyView {
  id: string;
  name: string;
  icon: string;
  cls: EnemyClass;
  species: Species;
  modes: string[];
  mode: string;
  levels: number[];
  level: number;
  grades: number[];
  stages: { id: number; range: number; factor: number }[];
  hp: {
    base: number;
    grade: number;
    players: number;
    adjust: number;
    stage: number;
    buffs: number;
    total: number;
    manual: number | null;
  };
  parts: BodyPart[];
  /** Phases that the simulation runs, the others (only text), the floor, skill phase durations of the data. */
  simPhases: EnemyPhase[];
  otherPhases: EnemyPhase[];
  floor: number | null;
  skillSeconds: number[];
  conditional: [string, number][];
}

export function enemyView(c: EnemyContext, s: EnemyState): EnemyView | null {
  const e: EnemyEntry | undefined = c.byId.get(s.id);
  if (!e) return null;
  const ch = enemyChoiceOf(c.catalog, e, s);
  const run = simPhases(e);
  return {
    id: e.id,
    name: c.names.get(e.id) ?? e.id,
    icon: e.icon ?? "",
    cls: enemyClassOf(e.cls),
    species: speciesOf(e.species),
    modes: e.modes.map((m) => String(m[0])),
    mode: ch.mode,
    levels: levelsOf(c.catalog, e, ch.mode),
    level: ch.level,
    grades: gradesOf(c.catalog, e),
    stages: c.catalog.stages.map((x) => ({
      id: x.id,
      range: x.range,
      factor: stageFactor(c.catalog, x.id, e.cls, ch.level),
    })),
    hp: hpOfState(c.catalog, e, s),
    parts: partsOf(e),
    simPhases: run,
    otherPhases: (e.phases ?? []).filter((p) => !run.includes(p)),
    floor: e.floor ?? null,
    skillSeconds: skillPhaseSeconds(e),
    conditional: e.conditional ?? [],
  };
}
