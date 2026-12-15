/**
 * Weapon traits that ran only in part (package A of the partial simulation): the enhanced hit
 * event (SOCR - The Last Valor), a copy of a keyword buff (MG4 - Conflicting Memories), the
 * Fortress Warfare area of gun traits, branches of other items, value nodes and the box of one
 * target, and a status on the player (Drifter Gauntlets with Dual Fury). Needs gamefiles/ (else
 * skipped). See docs/research.md, "Weapon traits that ran in part".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import type { GameContext } from "../src/components/calculator/build-calc";
import {
  simOfBuild,
  type SimView,
} from "../src/components/calculator/sim-calc";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { scenarioOf, scenarioRule } from "../src/lib/scenario";
import { analyzeBuff, buffKey, loadSimProgram } from "../src/lib/sim-tree";
import { getTable, haveGameData } from "./game-tables";

describe.skipIf(!haveGameData)("weapon traits in part (package A)", () => {
  let g: GameContext;
  const LAST_VALOR = "13411301";
  const CONFLICTING = "13624301";
  const RAINING_CASH = "13222301";
  const MGL = "13820401";
  const DOOMBRINGER = "13213401";
  const DUAL_FURY = "13211301";
  const PIONEER = "13421201";
  const CORROSION = "13231301";
  // Magnetic Moment Top: its pull is a branch in the Power Surge buff of the traits (110305000)
  const MAGNETIC_TOP_BUFF = 361008000;
  // Drifter Gauntlets (buff 364003000): "When you are affected by Burn, Weapon DMG +15 %, Crit Rate +15 %"
  const DRIFTER = "25010701";

  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () => []);
  });
  const build = (weapon: string, patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = weapon;
    b.bonuses.weakspotHitRate = "30";
    b.bonuses.psi = "550";
    b.sim.duration = "60";
    patch(b);
    return b;
  };
  const part = (id: string) => (b: BuildData) => {
    const p = g.armor!.data.parts.find((x) => x.id === id)!;
    const s = b.armor.slots.find((x) => x.slot === p.slot)!;
    s.id = p.id;
    s.tier = 5;
    s.star = 1;
  };
  const trait = (v: SimView) => v.effects.find((e) => e.source === "trait")!;

  it("SOCR - The Last Valor: the enhanced hit event counts hits, a crit as 2, and triggers Shrapnel every 4", async () => {
    const v = (await simOfBuild(g, build(LAST_VALOR)))!;
    expect(trait(v).status).toBe("simulated");
    expect(v.effects.find((e) => e.source === "keyword")?.status).toBe(
      "simulated",
    );
    // before: no Shrapnel at all (the node was not known, the average model has no chance)
    expect(v.procs).toBeGreaterThanOrEqual(Math.floor(v.hits / 4));
    expect(v.procs).toBeLessThanOrEqual(Math.ceil(v.hits / 2));
    expect(v.split.keyword).toBeGreaterThan(0);
  });

  it("MG4 - Conflicting Memories: its copy of the Shrapnel buff (110130000) is a proc, every 6 hits", async () => {
    const kw = g.keywords!;
    const map = new Map<number, string>(
      kw.data.list.map((k) => [k.buffId, k.spec.id]),
    );
    const p = await loadSimProgram(
      kw.ev,
      [{ buffId: 354603000, level: 1 }],
      map,
      () => 0,
    );
    expect(p.buffs[buffKey(110130000, 1)]?.keyword).toBe("shrapnel");
    // a buff of the family with the keyword's tags but other nodes is no copy (the pull of Power Surge)
    const q = await loadSimProgram(
      kw.ev,
      [{ buffId: 354201000, level: 1 }],
      map,
      () => 0,
    );
    expect(q.buffs[buffKey(110305000, 1)]?.keyword ?? null).toBeNull();
    const v = (await simOfBuild(g, build(CONFLICTING)))!;
    expect(trait(v).status).toBe("simulated");
    expect(Math.abs(v.procs - v.hits / 6)).toBeLessThanOrEqual(3);
  });

  it("Fortress Warfare of gun traits: the area is a proc, its state is on the player for the keyword's duration", async () => {
    const v = (await simOfBuild(g, build(RAINING_CASH)))!;
    expect(trait(v).status).toBe("simulated");
    // the first hit after a reload, cooldown 10 s: one area per reload cycle at most
    expect(v.procs).toBeGreaterThan(0);
    expect(v.procs).toBeLessThanOrEqual(v.reloads + 1);
    // "In Fortress Warfare state, Crit Rate +30 %": while the area's state 110600100 is on the player
    const crit = Object.entries(v.featureInfo).find(([k]) =>
      k.includes("354202000:109|crit_rate"),
    )![1];
    expect(crit.active ?? 0).toBeGreaterThan(0.2);
    expect(crit.active ?? 0).toBeLessThan(0.6);
    const m = (await simOfBuild(g, build(MGL)))!;
    expect(trait(m).status).toBe("simulated");
    expect(m.procs).toBeGreaterThan(0);
  });

  it("branches of other items do not make a trait partial (they never run without the item)", async () => {
    for (const w of ["13122301", "13621301", CORROSION, "13412301"]) {
      const v = (await simOfBuild(g, build(w)))!;
      expect(trait(v).status, w).toBe("simulated");
    }
    // with the item's buff in the fight, its branch runs (the pull of Magnetic Moment Top: an area of
    // players that the runtime cannot do)
    const kw = g.keywords!;
    const map = new Map<number, string>(
      kw.data.list.map((k) => [k.buffId, k.spec.id]),
    );
    const roots = (extra: number[]) =>
      [354201000, 110300000, ...extra].map((buffId) => ({ buffId, level: 1 }));
    const key = buffKey(354201000, 1);
    const without = await loadSimProgram(kw.ev, roots([]), map, () => 0);
    expect(
      analyzeBuff(without, key, { procs: [110300000] }).unsupported,
    ).toEqual([]);
    const withTop = await loadSimProgram(
      kw.ev,
      roots([MAGNETIC_TOP_BUFF]),
      map,
      () => 0,
    );
    expect(
      analyzeBuff(withTop, key, { procs: [110300000] }).unsupported,
    ).toContain("NodeAttackBox");
  });

  it("value nodes: the distance of NodeCalcVecLen (DBSG - Doombringer, 80 % within 8 m), cosmetic nodes, damage on the player", async () => {
    const near = (await simOfBuild(
      g,
      build(DOOMBRINGER, (b) => (b.scenario.distance = "7")),
    ))!;
    const far = (await simOfBuild(
      g,
      build(DOOMBRINGER, (b) => (b.scenario.distance = "10")),
    ))!;
    expect(trait(near).status).toBe("simulated");
    expect(near.procs).toBeGreaterThan(far.procs * 1.5);
    // a random position (Jaws), a heat source (Flamethrower), the Burn state's HP loss (Dual Fury),
    // the box of one target (Wildfire)
    for (const w of ["13112301", "13800401", DUAL_FURY, "13111301"]) {
      const v = (await simOfBuild(g, build(w)))!;
      expect(trait(v).status, w).toBe("simulated");
      expect(
        v.missing.filter((x) => x.startsWith("NodeAttack")),
        w,
      ).toEqual([]);
    }
  });

  it("a status on the player: Drifter Gauntlets need Burn on you, which only Dual Fury gives", async () => {
    const ev = new BuffEvaluator(getTable);
    const e = await ev.evaluate(364003000, 1);
    const c = e.effects[0].conditions.find((x) => x.id === "selfStatus")!;
    expect(c.value).toBe(301);
    expect(c.traits).toEqual([353202000]);
    // without a source in the build: off by the scenario (no assumption at 100 % any more)
    const sc = (w: string) =>
      scenarioOf(
        null,
        undefined,
        g.weapons.get(w)!.trait ? [g.weapons.get(w)!.trait!.buffId] : [],
      );
    expect(scenarioRule(e.effects[0], sc(PIONEER))).toEqual({
      share: 0,
      decided: true,
    });
    expect(scenarioRule(e.effects[0], sc(DUAL_FURY))).toBeNull();
    const off = (await simOfBuild(g, build(PIONEER, part(DRIFTER))))!;
    const plain = (await simOfBuild(g, build(PIONEER)))!;
    const offInfo = Object.entries(off.effectInfo).filter(([k]) =>
      k.startsWith("armor:part:gloves"),
    );
    expect(offInfo.length).toBe(2);
    for (const [, i] of offInfo)
      expect(i).toEqual({ mode: "scenario", active: 0 });
    // the gloves' own stats (HP, Psi Intensity) only
    expect(off.dps).toBeCloseTo(plain.dps, 6);
    // with Dual Fury: the simulation follows its Burn state on the player (353202100, tag 301)
    const on = (await simOfBuild(g, build(DUAL_FURY, part(DRIFTER))))!;
    for (const [k, i] of Object.entries(on.effectInfo).filter(([k]) =>
      k.startsWith("armor:part:gloves"),
    )) {
      expect(i.mode, k).toBe("simulated");
      expect(i.active ?? 0, k).toBeGreaterThan(0.8);
    }
  });
});
