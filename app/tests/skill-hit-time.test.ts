/**
 * Hits of a deviation skill (synthetic): a hit of Weapon DMG carries the weapon in hand at the
 * moment of the hit, not at the cast (`NodeAttack` reads the holder snapshot when the hit is made;
 * docs/research.md, "Battle skill and ultimate"), and the ultimate's "every hit a weakspot hit"
 * (`non_weak_convert_to_weak_rate`) counts for the swarm's hits, too.
 */
import { describe, expect, it } from "vitest";
import { emptyTotals } from "../src/lib/mods";
import { type DamageInput } from "../src/lib/damage";
import {
  buffKey,
  type SimBuffDef,
  type SimNode,
  type SimProgram,
} from "../src/lib/sim-tree";
import {
  DEFAULT_SIM_SETTINGS,
  MAIN_ONLY,
  simulate,
  type SimArm,
  type SimInput,
  type SimSkill,
} from "../src/lib/simulation";

const MAIN_NO = 111;
const SEC_NO = 222;

type N = Partial<SimNode> & { type: string };
const node = (n: N): SimNode => ({
  params: {},
  out: {},
  pins: {},
  args: {},
  ...n,
});
const buff = (id: number, nodes: Record<number, N> | null): SimBuffDef => ({
  key: buffKey(id, 1),
  id,
  level: 1,
  life: 0,
  maxStack: -1,
  multi: 1,
  degradeStack: 0,
  tags: [],
  tree: nodes
    ? {
        entry: 0,
        nodes: Object.fromEntries(
          Object.entries(nodes).map(([k, v]) => [k, node(v)]),
        ),
      }
    : null,
  keyword: null,
});

/** A trait that counts the skill hits of Weapon DMG that carry the item `no` (a stack of `count`). */
const counter = (id: number, no: number, count: number): SimBuffDef =>
  buff(id, {
    0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
    1: {
      type: "NodeAttackEvent",
      params: {
        check_args: {
          formula_attack_type: [2],
          check_weapon_no: true,
          weapon_no: [no],
        },
      },
      out: { trigger: [2] },
    },
    2: { type: "NodeCastBuffToTarget", params: { buff_id: count } },
  });

const BASE: DamageInput = {
  attack: 100,
  pellets: 1,
  rpm: 60,
  magazine: 10,
  reloadSeconds: 2,
  critRate: 0,
  critDmg: 0,
  weakspotDmg: 0.5,
  weaponDmg: 0,
  enemyDmg: 0,
  vulnerability: 0,
  weakspotHitRate: 0,
  psiIntensity: 100,
};

const program: SimProgram = {
  buffs: {
    [buffKey(30, 1)]: counter(30, SEC_NO, 31),
    [buffKey(32, 1)]: counter(32, MAIN_NO, 33),
    [buffKey(31, 1)]: { ...buff(31, null), maxStack: 99 },
    [buffKey(33, 1)]: { ...buff(33, null), maxStack: 99 },
  },
  attrInit: {},
};

const sec: SimArm = {
  base: BASE,
  totals: emptyTotals(),
  keywordStatus: 0,
  keywordBuffId: 0,
  trigger: "tree",
  roots: [],
  weaponType: 0,
  weaponNo: SEC_NO,
  equipTime: 0.5,
  unequipTime: 0.2,
  recovery: 0,
};

const swarm = (x: Partial<SimSkill> = {}): SimSkill => ({
  kind: "battle",
  cd: 1000,
  charges: 1,
  energy: null,
  busy: 0,
  hits: {
    count: 5,
    attackPerPsi: 1.2,
    attackType: 2,
    element: 0,
    delay: 0.1,
    spacing: 0,
  },
  refill: 0,
  window: null,
  timing: "ready",
  ...x,
});

const input = (skills: SimSkill[], openShots = 0): SimInput => ({
  base: BASE,
  totals: emptyTotals(),
  keywordStatus: 0,
  keywordBuffId: 0,
  trigger: "tree",
  program,
  roots: [
    { buffId: 30, level: 1 },
    { buffId: 32, level: 1 },
  ],
  track: [
    { key: buffKey(31, 1), id: 31 },
    { key: buffKey(33, 1), id: 33 },
  ],
  weaponType: 0,
  weaponNo: MAIN_NO,
  skills,
  loadout: {
    mainRoots: [],
    mainEquipTime: 0.5,
    mainUnequipTime: 0.2,
    mainRecovery: 0,
    secondary: sec,
    melee: null,
    plan: {
      mode: "manual",
      plan: { ...MAIN_ONLY, openShots, untilStatus: false },
    },
  },
});

const settings = { ...DEFAULT_SIM_SETTINGS, duration: 8 };
const sum = (r: ReturnType<typeof simulate>, id: number) =>
  r.stacks.find((s) => s.id === id)!.values.reduce((a, b) => a + b, 0);
const peak = (r: ReturnType<typeof simulate>, id: number) =>
  r.stacks.find((s) => s.id === id)!.max;

describe("skill hits: the weapon at the moment of the hit", () => {
  it("a hit right after the cast carries the weapon in hand (control)", () => {
    const r = simulate(input([swarm()]), settings);
    expect(r.casts.length).toBe(1);
    expect(peak(r, 33)).toBeGreaterThan(0);
    expect(peak(r, 31)).toBe(0);
  });

  it("hits that come after a weapon switch carry the new weapon, not the one of the cast", () => {
    // the hit comes 6 s after the cast: by then the plan has put the secondary weapon in hand
    const r = simulate(
      input([swarm({ hits: { ...swarm().hits!, delay: 6 } })], 6),
      { ...settings, duration: 12 },
    );
    const cast = r.casts[0].at;
    const hand = (t: number) =>
      r.segments.find((s) => s.from <= t + 1e-9 && t < s.to)?.arm;
    const atHit = hand(cast + 6);
    const atCast = hand(cast);
    expect(atHit).not.toBe(atCast);
    // the weapons' own shots count too: compare with the fight without the skill
    const base = simulate(
      { ...input([], 6), skills: undefined },
      { ...settings, duration: 12 },
    );
    expect(atHit).toBe("main");
    expect(sum(r, 33)).toBeGreaterThan(sum(base, 33));
    expect(sum(r, 31)).toBe(sum(base, 31));
  });
});

describe("the ultimate and the swarm's hits", () => {
  const ult: SimSkill = {
    kind: "ultimate",
    cd: 1000,
    charges: 1,
    energy: null,
    busy: 0,
    hits: null,
    refill: 0,
    window: {
      duration: 10,
      buckets: {},
      target: {},
      targetDuration: 0,
      weakspot: 1,
    },
    timing: "ready",
  };
  const plain = (skills: SimSkill[]) => ({
    ...input(skills),
    loadout: undefined,
    skills,
  });

  it("every hit is a weakspot hit, also the swarm's (non_weak_convert_to_weak_rate)", () => {
    const alone = simulate(plain([swarm()]), settings);
    const both = simulate(plain([ult, swarm()]), settings);
    // weakspot rate 0: without the ultimate no hit is a weakspot hit; with it all 5 are
    expect(both.split.skill).toBeCloseTo(alone.split.skill * 1.5, 6);
  });
});
