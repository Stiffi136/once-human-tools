/**
 * The target of the calculator: enemy class, species, damage reduction, resistances, body
 * part and status. No framework code here.
 *
 * Game data (see docs/research.md, section "Target"):
 *   combat_prototype_data[unit].unit_prototype  1 normal ("creeps"), 2 elite, 3 boss, 5 leader
 *       (dcs_extend/const/unit_const: MONSTER_S 1, MONSTER_M 2, MONSTER_BOSS 3, MONSTER_LEADER 5;
 *       UNIT_PROTOTYPE_INDEX_TYPE_NAME {1: creeps, 2: elite, 3: boss, 5: leader})
 *   combat_prototype_data[unit].unit_species    UnitSpeciesType: 0 default, 1 ascender (Metas),
 *       2 alters (Deviants), 3 rosetta, 4 vulcher (Vultures), 5 creatures (Animals),
 *       6 machina (Machines), 7 master (Great Ones), 8 deviation (Deviations)
 *   The attacker's bonus is unit_prototype_dam_add_rate_<class> (E99 elite, E100 boss,
 *   E101 creeps, E102 leader) and species_dam_add_rate_<species> (E54–E61); the formula adds
 *   both to "DMG vs the target" (other_dam_rate). The game's English text calls E100 and
 *   E102 both "DMG Bonus to Boss Enemies"; E102 is the leader class (首领, the "chief elite"
 *   enemies of combat_property_inner_chief_elite, between elite and boss).
 *   species_type_crit_rate_add_rate_<species> (E80–E87) and species_type_crit_dam_add_rate_<species>
 *   (E88–E95): crit rate and crit DMG against a species.
 *   debuff_type_dam_add_rate_<status> (F71–F76) and _all (F11): DMG against a target with a status.
 *
 * The enemy tables (combat_property_inner_boss, _chief_elite, _elite, _mob) have no damage
 * reduction or resistances: single enemies get them from their own buffs (init_buff_dict),
 * not per class. The presets therefore only set the class; reduction and resistances are 0.
 */

/** Enemy class; "any" = not set: the highest enemy-type bonus of the build counts (the rule of older versions). */
export type EnemyClass = "any" | "normal" | "elite" | "leader" | "boss";
export const ENEMY_CLASSES: EnemyClass[] = ["any", "normal", "elite", "leader", "boss"];

/** Attribute suffix of a class (unit_prototype_dam_add_rate_<suffix>). */
export const CLASS_SUFFIX: Record<Exclude<EnemyClass, "any">, string> = {
  normal: "creeps",
  elite: "elite",
  leader: "leader",
  boss: "boss",
};

/** unit_prototype of the game per class. */
export const CLASS_PROTOTYPE: Record<Exclude<EnemyClass, "any">, number> = { normal: 1, elite: 2, boss: 3, leader: 5 };

/** Species; "any": not set (highest species bonus counts), "none": no species (UnitSpeciesType.Default). */
export type Species =
  | "any"
  | "none"
  | "metas"
  | "deviants"
  | "rosetta"
  | "vultures"
  | "animals"
  | "machines"
  | "greatOnes"
  | "deviations";
export const SPECIES: Species[] = [
  "any",
  "none",
  "deviants",
  "metas",
  "rosetta",
  "vultures",
  "animals",
  "machines",
  "greatOnes",
  "deviations",
];

/** Attribute suffix of a species (species_dam_add_rate_<suffix>). */
export const SPECIES_SUFFIX: Record<Exclude<Species, "any" | "none">, string> = {
  metas: "ascender",
  deviants: "alters",
  rosetta: "rosetta",
  vultures: "vulcher",
  animals: "creatures",
  machines: "machina",
  greatOnes: "master",
  deviations: "deviation",
};

/** UnitSpeciesType of the game per species. */
export const SPECIES_TYPE: Record<Exclude<Species, "any">, number> = {
  none: 0,
  metas: 1,
  deviants: 2,
  rosetta: 3,
  vultures: 4,
  animals: 5,
  machines: 6,
  greatOnes: 7,
  deviations: 8,
};

/**
 * Status of the target (debuff_type_*_<suffix>): Burn (scorch), Power Surge, Frost Vortex,
 * The Bull's Eye (mark), frozen, Tearer (bleeding).
 */
export type TargetStatus = "burn" | "surge" | "vortex" | "mark" | "frozen" | "tearer";
export const TARGET_STATUSES: TargetStatus[] = ["burn", "surge", "vortex", "mark", "frozen", "tearer"];

/** Attribute suffix of a status (debuff_type_dam_add_rate_<suffix>). */
export const STATUS_SUFFIX: Record<TargetStatus, string> = {
  burn: "scorch",
  surge: "surge",
  vortex: "vortex",
  mark: "mark",
  frozen: "frozen",
  tearer: "bleeding",
};

/** The weapon keyword that puts a status on the target (keywords.ts KeywordId). */
export const STATUS_OF_KEYWORD: Record<string, TargetStatus> = {
  burn: "burn",
  surge: "surge",
  vortex: "vortex",
  bullseye: "mark",
};

/** Elements of the resistances (element_type_ignore_dam_rate_<physics|fire|ice|lightning|explode>, G41–G45). */
export type ResistElement = "physics" | "blaze" | "frost" | "shock" | "blast";
export const RESIST_ELEMENTS: ResistElement[] = ["physics", "blaze", "frost", "shock", "blast"];

/** Who the target is (the part that decides which bonuses count). */
export interface TargetKind {
  enemyClass: EnemyClass;
  species: Species;
}

export const ANY_TARGET: TargetKind = { enemyClass: "any", species: "any" };

/** Target values for the damage model (fractions; partRate a factor). */
export interface TargetSpec extends TargetKind {
  /** ignore_dam_rate (G11), −1..0.9. */
  damageReduction: number;
  /** element_type_ignore_dam_rate_<element> (G41–G45). */
  resist: Record<ResistElement, number>;
  /** attack_type_ignore_dam_rate_remote (G52): weapon DMG reduction (bullets, Shrapnel, Bounce). */
  weaponResist: number;
  /** attack_type_ignore_dam_rate_dot (G53): status DMG reduction. */
  statusResist: number;
  /** ignore_crit_dam_rate (E05). */
  critDmgReduction: number;
  /** ignore_weak_dam_rate (E06). */
  weakspotDmgReduction: number;
  /** unit_part_weak_dam_rate: damage factor of the body part that is hit. */
  partRate: number;
  /** The factor of the part that weakspot hits hit (an enemy's weak part); missing: partRate. */
  weakPartRate?: number;
  /** false: the target has no weak part (an enemy of the game data): no hit is a weakspot hit. */
  weakspot?: boolean;
  /** hurt_deepen_rate of the target itself (an enemy's buff), added to the build's vulnerability. */
  vulnerability?: number;
  /** No damage of these kinds (an enemy's buff: "all", weapon or status damage, an element). */
  immune?: ("all" | "weapon" | "status" | ResistElement)[];
  /** Statuses the target always has (e.g. a team mate keeps it burning). */
  statuses: TargetStatus[];
}

/** The training dummy: no reduction, no resistance, body part ×1, no status, class not set. */
export const DUMMY_TARGET: TargetSpec = {
  enemyClass: "any",
  species: "any",
  damageReduction: 0,
  resist: { physics: 0, blaze: 0, frost: 0, shock: 0, blast: 0 },
  weaponResist: 0,
  statusResist: 0,
  critDmgReduction: 0,
  weakspotDmgReduction: 0,
  partRate: 1,
  statuses: [],
};

/** Presets of the target section. */
export type TargetPreset = "dummy" | "normal" | "elite" | "leader" | "boss";
export const TARGET_PRESETS: TargetPreset[] = ["dummy", "normal", "elite", "leader", "boss"];

/**
 * Enemy class of a preset. The game data has no reduction or resistance per class (see
 * the header), so a preset sets the class and resets the numbers to 0.
 */
export const PRESET_CLASS: Record<TargetPreset, EnemyClass> = {
  dummy: "any",
  normal: "normal",
  elite: "elite",
  leader: "leader",
  boss: "boss",
};

/** The target-related part of an attribute: which family and which key, null for other attributes. */
export function targetAttr(
  attr: string,
): { family: "class" | "species" | "speciesCrit" | "status"; key: string } | null {
  let m = /^unit_prototype_dam_add_rate_(\w+)$/.exec(attr);
  if (m) return { family: "class", key: m[1] };
  m = /^species_dam_add_rate_(\w+)$/.exec(attr);
  if (m) return { family: "species", key: m[1] };
  m = /^species_type_crit_(?:rate|dam)_add_rate_(\w+)$/.exec(attr);
  if (m) return { family: "speciesCrit", key: m[1] };
  m = /^debuff_type_dam_add_rate_(\w+)$/.exec(attr);
  if (m) return { family: "status", key: m[1] };
  return null;
}

/** Attribute suffix of the class / species of the target, null when not set or none. */
export const classSuffix = (t: TargetKind): string | null => (t.enemyClass === "any" ? null : CLASS_SUFFIX[t.enemyClass]);
export const speciesSuffix = (t: TargetKind): string | null =>
  t.species === "any" || t.species === "none" ? null : SPECIES_SUFFIX[t.species];

/**
 * Whether a single attribute value counts against the target (live changes of the logic
 * trees, where no "highest bonus" can be taken). Class and species bonuses count when they
 * match; with the class or species not set ("any") they count (as in older versions). Crit
 * bonuses against a species only count when the species is set and matches.
 */
export function countsAgainst(attr: string, t: TargetKind): boolean {
  const a = targetAttr(attr);
  if (!a) return true;
  if (a.family === "class") return t.enemyClass === "any" || a.key === classSuffix(t);
  if (a.family === "species") return t.species === "any" || a.key === speciesSuffix(t);
  if (a.family === "speciesCrit") return a.key === speciesSuffix(t);
  return true;
}

const clampNum = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Uptime of a status from triggers per second and its duration (1 − e^(−rate × duration)). */
export function statusUptime(rate: number, duration: number): number {
  return duration > 0 && rate > 0 ? clampNum(1 - Math.exp(-rate * duration), 0, 1) : 0;
}

/** Chance that the target has at least one status, for independent shares. */
export function anyStatusShare(shares: Partial<Record<TargetStatus, number>>): number {
  let none = 1;
  for (const s of TARGET_STATUSES) none *= 1 - clampNum(shares[s] ?? 0, 0, 1);
  return 1 - none;
}
