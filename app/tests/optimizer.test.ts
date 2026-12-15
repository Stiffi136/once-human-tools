/**
 * Build optimizer (lib/optimizer.ts, components/calculator/optimizer-engine.ts): the search on a
 * made-up space (determinism, the brute-force optimum, the set rule, the rank correlation), and
 * with the real game data (pins, the inventory, the cradle switch, the assumptions, burst and
 * sustained, the brute-force optimum of a small space). The second part needs gamefiles/.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import type { GameContext } from "../src/components/calculator/build-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import {
  defaultBuild,
  type BuildData,
  type InventoryItem,
} from "../src/lib/builds";
import {
  DEFAULT_OPT_SETTINGS,
  enforceSetRule,
  genomeKey,
  rankCheck,
  restoreOptSettings,
  sourceForAll,
  searchBuilds,
  setPieces,
  spearman,
  type Genome,
  type OptScorer,
  type OptSettings,
  type OptSpace,
} from "../src/lib/optimizer";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { MOD_SLOTS } from "../src/lib/mods";
import { getTable, haveGameData, treeKeys } from "./game-tables";

/** Every category from the inventory (the former "Inventory only"). */
const INVENTORY_ONLY = sourceForAll("inventory");

// ---------------------------------------------------------------- a made-up space

/** 3 "mod" genes and 4 "armor" genes; sets 1 and 2 give a bonus from 2 and 4 pieces. */
const SPACE: OptSpace = {
  genes: [
    { key: "mod:weapon", kind: "mod", slot: "weapon", size: 5 },
    { key: "mod:helmet", kind: "mod", slot: "helmet", size: 4 },
    { key: "mod:mask", kind: "mod", slot: "mask", size: 4 },
    {
      key: "armor:helmet",
      kind: "armor",
      slot: "helmet",
      size: 3,
      sets: [1, 2, 0],
      currentSet: 0,
    },
    {
      key: "armor:mask",
      kind: "armor",
      slot: "mask",
      size: 3,
      sets: [1, 2, 0],
      currentSet: 0,
    },
    {
      key: "armor:top",
      kind: "armor",
      slot: "top",
      size: 3,
      sets: [1, 2, 0],
      currentSet: 0,
    },
    {
      key: "armor:gloves",
      kind: "armor",
      slot: "gloves",
      size: 2,
      sets: [2, 0],
      currentSet: 0,
    },
  ],
  start: [0, 0, 0, 2, 2, 2, 1],
};

/** Not additive: the mods multiply, the sets need pieces, mod 3 of the weapon only pays with set 2 (4). */
function made(g: Genome): number {
  const w = [1, 1.2, 1.1, 1.05, 1.3][g[0]];
  const h = [1, 1.1, 1.15, 1.12][g[1]];
  const m = [1, 1.08, 1.02, 1.1][g[2]];
  const pieces = (s: number) => setPieces(SPACE, g, s);
  const own = [1.04, 1.0, 1.06]; // the part without a set is the strongest alone
  let armor = 1;
  for (const i of [3, 4, 5]) armor *= own[g[i]];
  armor *= g[6] === 1 ? 1.03 : 1;
  const s1 = (pieces(1) >= 2 ? 1.1 : 1) * (pieces(1) >= 3 ? 1.15 : 1);
  const s2 = (pieces(2) >= 2 ? 1.05 : 1) * (pieces(2) >= 4 ? 1.3 : 1);
  const synergy = g[0] === 4 && pieces(2) >= 4 ? 1.2 : 1;
  return 1000 * w * h * m * armor * s1 * s2 * synergy;
}

const madeScorer = (noise = 0): OptScorer & { calls: number } => {
  const s = {
    calls: 0,
    async score(list: Genome[], level: string) {
      s.calls += list.length;
      // the coarse levels are a bit off: the final level is the truth
      return list.map(
        (g) =>
          made(g) *
          (level === "final"
            ? 1
            : 1 + noise * Math.sin(Number(genomeKey(g).replace(/,/g, "")))),
      );
    },
  };
  return s;
};

function bruteForce(
  space: OptSpace,
  f: (g: Genome) => number,
  ok: (g: Genome) => boolean = () => true,
) {
  let best = -Infinity;
  let arg: Genome = [];
  const walk = (i: number, g: Genome) => {
    if (i === space.genes.length) {
      if (!ok(g)) return;
      const v = f(g);
      if (v > best) {
        best = v;
        arg = [...g];
      }
      return;
    }
    for (let o = 0; o < space.genes[i].size; o++) walk(i + 1, [...g, o]);
  };
  walk(0, []);
  return { best, arg };
}

describe("search on a made-up space", () => {
  it("finds the brute-force optimum", async () => {
    const { best } = bruteForce(SPACE, made);
    const r = await searchBuilds(SPACE, madeScorer(), { coarse: "sim" });
    expect(r.ended).toBe("done");
    expect(r.ranked[0].final).toBeCloseTo(best, 9);
  });

  it("finds it also when the coarse level is a bit off (the final level decides)", async () => {
    const { best } = bruteForce(SPACE, made);
    const r = await searchBuilds(SPACE, madeScorer(0.01), { coarse: "fast" });
    expect(r.ranked[0].final).toBeCloseTo(best, 9);
  });

  it("is deterministic", async () => {
    const a = await searchBuilds(SPACE, madeScorer(0.01), { coarse: "fast" });
    const b = await searchBuilds(SPACE, madeScorer(0.01), { coarse: "fast" });
    expect(b.ranked).toEqual(a.ranked);
    expect(b.evaluated).toEqual(a.evaluated);
  });

  it("keeps the set rule", async () => {
    const rule = { set: 1, pieces: 3 };
    const { best } = bruteForce(
      SPACE,
      made,
      (g) => setPieces(SPACE, g, 1) >= 3,
    );
    const r = await searchBuilds(SPACE, madeScorer(), {
      coarse: "sim",
      setMin: rule,
    });
    for (const x of r.ranked)
      expect(setPieces(SPACE, x.genome, 1)).toBeGreaterThanOrEqual(3);
    expect(r.ranked[0].final).toBeCloseTo(best, 9);
    // four pieces of set 1 do not exist
    expect(
      enforceSetRule(SPACE, SPACE.start, { set: 1, pieces: 4 }),
    ).toBeNull();
  });

  it("stops at the time limit and still rates what it has", async () => {
    let t = 0;
    const r = await searchBuilds(SPACE, madeScorer(), {
      coarse: "sim",
      now: () => (t += 10),
      deadline: 50,
    });
    expect(r.ended).toBe("time");
    expect(r.ranked.length).toBeGreaterThan(0);
    const stopped = await searchBuilds(SPACE, madeScorer(), {
      coarse: "sim",
      stop: () => true,
    });
    expect(stopped.ended).toBe("stop");
    expect(stopped.ranked.map((x) => genomeKey(x.genome))).toContain(
      genomeKey(SPACE.start),
    );
  });

  it("Spearman's rho", () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1, 12);
    expect(spearman([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1, 12);
    // ties get their mean rank
    expect(spearman([1, 1, 2], [1, 2, 3])).toBeCloseTo(0.866, 3);
  });

  it("restores its settings and keeps unknown values out", () => {
    const s = restoreOptSettings({
      mode: "burst",
      assumedUptime: 3,
      caps: { modLevel: 40, shiny: false },
      pins: { mods: ["helmet", "x"], armor: ["top"] },
      setMin: { set: 1007, pieces: 9 },
    });
    expect(s.mode).toBe("burst");
    expect(s.assumedUptime).toBe(1);
    expect(s.caps).toEqual({
      ...DEFAULT_OPT_SETTINGS.caps,
      modLevel: 17,
      shiny: false,
    });
    expect(s.pins).toEqual({ mods: ["helmet"], armor: ["top"] });
    expect(s.setMin).toEqual({ set: 1007, pieces: 6 });
    expect(restoreOptSettings(null)).toEqual(DEFAULT_OPT_SETTINGS);
  });
});

// ---------------------------------------------------------------- the real game data

describe.skipIf(!haveGameData)("build optimizer with the game data", () => {
  let g: GameContext;
  const FINALE = "13512301";
  const PIONEER = "13421201";
  const LONG_AXE = "13931301";
  const SHOTGUN = "13234301"; // ACS12 - Pyroclasm Starter
  const FEROCIOUS_CHARGE = "2400070"; // core effect: after a kill (an assumption)

  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () =>
      treeKeys("behavior_sco_me"),
    );
  });

  const build = (weapon: string, patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = weapon;
    b.bonuses.weakspotHitRate = "30";
    patch(b);
    return b;
  };
  /** The phase 1 settings: the axes of phase 2 off (they have tests of their own). */
  const settings = (s: Partial<OptSettings>): OptSettings => ({
    ...DEFAULT_OPT_SETTINGS,
    axes: {
      hides: false,
      cradle: false,
      calib: false,
      food: false,
      secMod: false,
    },
    burstTail: 0,
    ...s,
  });
  /** Pins on every slot but these. */
  const pinAllBut = (mods: string[], armor: string[]) => ({
    mods: MOD_SLOTS.filter((x) => !mods.includes(x)),
    armor: ARMOR_SLOTS.filter((x) => !armor.includes(x)),
  });
  const score = async (e: OptEngine, genome?: Genome) =>
    (await e.score([genome ?? e.currentGenome()], "final"))[0];

  it("keeps the pinned slots", async () => {
    const b = build(PIONEER, (x) => {
      x.mods.find((m) => m.slot === "helmet")!.code = g.mods!.data.mods.find(
        (m) => m.slot === "helmet",
      )!.code;
      x.armor.slots[0].id = g.armor!.data.parts.find(
        (p) => p.slot === "helmet",
      )!.id;
    });
    const e = await OptEngine.create(
      g,
      b,
      settings({ pins: pinAllBut(["mask"], ["gloves", "helmet"]) }),
    );
    expect(e.space.genes.filter((x) => x.size > 1).map((x) => x.key)).toEqual([
      "mod:mask",
      "armor:helmet",
      "armor:gloves",
    ]);
    const r = await searchBuilds(e.space, e, { coarse: "sim", restarts: 1 });
    for (const x of r.ranked) {
      const out = e.cleanBuild(x.genome);
      for (const m of out.mods)
        if (m.slot !== "mask")
          expect(m).toEqual(b.mods.find((y) => y.slot === m.slot));
      for (const s of out.armor.slots)
        if (s.slot !== "gloves" && s.slot !== "helmet")
          expect(s).toEqual(b.armor.slots.find((y) => y.slot === s.slot));
    }
    // the best mask mod beats the empty mask slot
    expect(r.ranked[0].final).toBeGreaterThan(await score(e));
  });

  it("uses only inventory items with their own values", async () => {
    const mask = g.mods!.data.mods.filter((m) => m.slot === "mask").slice(0, 3);
    const tops = g
      .armor!.data.parts.filter((p) => p.slot === "top")
      .slice(0, 2);
    const inventory: InventoryItem[] = [
      {
        id: "a",
        note: "",
        kind: "mod",
        code: mask[0].code,
        level: 9,
        shiny: false,
      },
      {
        id: "b",
        note: "",
        kind: "mod",
        code: mask[1].code,
        level: 17,
        shiny: !!mask[1].shinyCode,
      },
      {
        id: "c",
        note: "",
        kind: "mod",
        code: mask[2].code,
        level: 3,
        shiny: false,
      },
      {
        id: "d",
        note: "",
        kind: "armor",
        partId: tops[0].id,
        tier: 3,
        star: 2,
      },
      {
        id: "e",
        note: "",
        kind: "armor",
        partId: tops[1].id,
        tier: 5,
        star: 4,
      },
    ];
    // the current build has a mod and a part that are not in the inventory
    const b = build(PIONEER, (x) => {
      x.mods.find((m) => m.slot === "weapon")!.code = g.mods!.data.mods.find(
        (m) => m.slot === "weapon",
      )!.code;
      x.armor.slots.find((s) => s.slot === "shoes")!.id =
        g.armor!.data.parts.find((p) => p.slot === "shoes")!.id;
    });
    const e = await OptEngine.create(
      g,
      b,
      settings({ itemSource: INVENTORY_ONLY }),
    );
    const r = await searchBuilds(e.space, e, { coarse: "sim", restarts: 1 });
    const mods = inventory.filter((x) => x.kind === "mod");
    const armor = inventory.filter((x) => x.kind === "armor");
    for (const x of r.ranked) {
      const out = e.cleanBuild(x.genome);
      for (const m of out.mods)
        if (m.code)
          expect(
            mods.some(
              (i) =>
                i.code === m.code && i.level === m.level && i.shiny === m.shiny,
            ),
          ).toBe(true);
      for (const s of out.armor.slots)
        if (s.id)
          expect(
            armor.some(
              (i) =>
                i.partId === s.id && i.tier === s.tier && i.star === s.star,
            ),
          ).toBe(true);
      // slots without an inventory item are empty: the current items are not used
      expect(out.mods.find((m) => m.slot === "weapon")!.code).toBeNull();
      expect(out.armor.slots.find((s) => s.slot === "shoes")!.id).toBeNull();
    }
  });

  it("the cradle switch off: no cradle effects in the rating", async () => {
    // a shotgun: Heavy Weapon Mastery (+15 % Weapon and Status DMG) and Status Enhancement count
    const withCradle = build(SHOTGUN, (x) => {
      x.cradle.slots = ["5002", "5018", "5008", null, null, null, null, null];
    });
    const empty = build(SHOTGUN);
    const off = await OptEngine.create(
      g,
      withCradle,
      settings({ cradle: false }),
    );
    const on = await OptEngine.create(
      g,
      withCradle,
      settings({ cradle: true }),
    );
    const none = await OptEngine.create(g, empty, settings({ cradle: true }));
    expect(await score(off)).toBe(await score(none));
    expect(await score(on)).not.toBe(await score(none));
    // the build to take over keeps the user's cradle
    expect(off.cleanBuild(off.currentGenome()).cradle).toEqual(
      withCradle.cradle,
    );
  });

  it("the assumptions off: an assumption gives nothing; on: its uptime, never a silent 100 %", async () => {
    const slot = g.mods!.byCode.get(FEROCIOUS_CHARGE)!.slot;
    const b = build(
      PIONEER,
      (x) => (x.mods.find((m) => m.slot === slot)!.code = FEROCIOUS_CHARGE),
    );
    const coreOff = build(PIONEER, (x) => {
      const m = x.mods.find((y) => y.slot === slot)!;
      m.code = FEROCIOUS_CHARGE;
      m.effects["core:0"] = { on: false, stacks: 0, uptime: 1 };
    });
    const off = await score(
      await OptEngine.create(g, b, settings({ assumptions: false })),
    );
    expect(off).toBe(
      await score(
        await OptEngine.create(g, coreOff, settings({ assumptions: false })),
      ),
    );
    const half = await score(
      await OptEngine.create(
        g,
        b,
        settings({ assumptions: true, assumedUptime: 0.5 }),
      ),
    );
    const full = await score(
      await OptEngine.create(
        g,
        b,
        settings({ assumptions: true, assumedUptime: 1 }),
      ),
    );
    expect(half).toBeGreaterThan(off);
    expect(full).toBeGreaterThan(half);
    // the user's own setting wins over the optimizer's uptime
    const own = build(PIONEER, (x) => {
      const m = x.mods.find((y) => y.slot === slot)!;
      m.code = FEROCIOUS_CHARGE;
      m.effects["core:0"] = { on: true, stacks: 1, uptime: 1 };
    });
    expect(
      await score(
        await OptEngine.create(
          g,
          own,
          settings({ assumptions: true, assumedUptime: 0.5 }),
        ),
      ),
    ).toBe(full);
    // the details tell the score without the assumptions
    const e = await OptEngine.create(g, b, settings({ assumptions: true }));
    const d = await e.detail(e.currentGenome());
    expect(d.assumed).toBeGreaterThan(0);
    expect(d.scoreNoAssumptions).toBe(off);
  });

  it("burst and sustained rate differently (Finale: the last bullet, no reload)", async () => {
    const b = build(FINALE);
    const burst = await OptEngine.create(g, b, settings({ mode: "burst" }));
    const sus = await OptEngine.create(g, b, settings({ mode: "sustained" }));
    const db = await burst.detail(burst.currentGenome());
    const ds = await sus.detail(sus.currentGenome());
    // 5 shots: 4 shot cycles of 1.5 s (interval 0.5 s, bolt pull 1 s) and the interval after the
    // last shot (no bolt pull after it; before 7.5 s)
    expect(db.seconds).toBeCloseTo(6.5, 6);
    expect(db.score).toBe(db.total);
    expect(ds.score).toBe(ds.dps);
    // no reload in the burst (the fight of 60 s has 6 last bullets of the Finale: 1,693 vs 1,470 DPS)
    expect(db.dps).toBeGreaterThan(ds.dps * 1.1);
    // the damage of the first magazine is far below that of the fight
    expect(db.total).toBeLessThan(ds.total / 4);
  });

  it("burst: preparation before the fight counts only when it is allowed", async () => {
    const b = build(FINALE, (x) => {
      x.loadout.melee = { ...x.loadout.melee, use: true, weaponId: LONG_AXE };
    });
    const prep = await score(
      await OptEngine.create(g, b, settings({ mode: "burst", prep: true })),
    );
    const cold = await score(
      await OptEngine.create(g, b, settings({ mode: "burst", prep: false })),
    );
    const plain = await score(
      await OptEngine.create(
        g,
        build(FINALE),
        settings({ mode: "burst", prep: true }),
      ),
    );
    // the Long Axe before the fight (Fortress Warfare, crit stacks) helps the first magazine
    expect(prep).toBeGreaterThan(cold * 1.01);
    // a cold start is the fight of the main weapon alone
    expect(cold).toBeCloseTo(plain, 6);
  });

  it("finds the brute-force optimum of a small space, deterministically", async () => {
    const pick = (slot: string, n: number) =>
      g.mods!.data.mods.filter((m) => m.slot === slot).slice(0, n);
    const inventory: InventoryItem[] = [
      ...pick("mask", 4).map((m, i) => ({
        id: `m${i}`,
        note: "",
        kind: "mod" as const,
        code: m.code,
        level: 17,
        shiny: false,
      })),
      ...pick("gloves", 3).map((m, i) => ({
        id: `g${i}`,
        note: "",
        kind: "mod" as const,
        code: m.code,
        level: 17,
        shiny: false,
      })),
      ...["top", "bottoms"].flatMap((slot) =>
        g
          .armor!.data.parts.filter((p) => p.slot === slot)
          .slice(0, 4)
          .map((p, i) => ({
            id: `${slot}${i}`,
            note: "",
            kind: "armor" as const,
            partId: p.id,
            tier: 5,
            star: 1,
          })),
      ),
    ];
    const b = build(FINALE);
    const s = settings({
      itemSource: INVENTORY_ONLY,
      pins: pinAllBut(["mask", "gloves"], ["top", "bottoms"]),
    });
    const e = await OptEngine.create(g, b, s, inventory);
    expect(e.space.genes.filter((x) => x.size > 1)).toHaveLength(4);
    // every build of the space at the final level
    const all: Genome[] = [];
    const walk = (i: number, cur: Genome) => {
      if (i === e.space.genes.length) return void all.push(cur);
      for (let o = 0; o < e.space.genes[i].size; o++) walk(i + 1, [...cur, o]);
    };
    walk(0, []);
    const v = await e.score(all, "final");
    const best = Math.max(...v);
    // the search (no complete rating of the small space) and the complete rating
    const rc = await rankCheck(e.space, e, { mode: s.mode });
    const r1 = await searchBuilds(e.space, e, {
      coarse: rc.chosen,
      bruteForce: 0,
    });
    const r2 = await searchBuilds(e.space, e, {
      coarse: rc.chosen,
      bruteForce: 0,
    });
    expect(r1.ranked[0].final).toBeCloseTo(best, 9);
    expect(r2.ranked).toEqual(r1.ranked);
    const complete = await searchBuilds(e.space, e);
    expect(complete.evaluated.final).toBe(192);
    expect(complete.ranked[0].final).toBeCloseTo(best, 9);
  });
});
