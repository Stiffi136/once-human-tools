/**
 * Build optimizer, phase 2 (lib/optimizer.ts, components/calculator/optimizer-engine.ts): the
 * exclusions, the hide families and the greedy fill of the search on a made-up space (brute-force
 * optimum, determinism), and with the real game data the axes hides, cradle, calibrations, food
 * and the secondary weapon's mod: off keeps the build's part, the rules of the cradle and the food,
 * the inventory, the brute-force optimum of a small space, determinism, the same score in a new
 * search of the result. The second part needs gamefiles/.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import type { GameContext } from "../src/components/calculator/build-calc";
import { cradleListOf } from "../src/components/calculator/cradle-view";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { simulate } from "../src/lib/simulation";
import {
  foodPlaces,
  partKey,
} from "../src/components/calculator/optimizer-axes";
import {
  defaultBuild,
  type BuildData,
  type InventoryItem,
} from "../src/lib/builds";
import { calibKey } from "../src/lib/calibration";
import { activeFood } from "../src/lib/food";
import {
  DEFAULT_OPT_SETTINGS,
  exclusionsOk,
  familyPieces,
  genomeKey,
  OPT_AXES,
  restoreOptSettings,
  sourceForAll,
  searchBuilds,
  subsets,
  validGenome,
  type Genome,
  type OptAxis,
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

/**
 * 1 mod gene, 3 "cradle" genes (one group: an override at most once, option 0 = empty) and 4
 * "hide" genes (families 1 and 2; a family bonus needs 4 hides).
 */
const OVERRIDES = [0, 0.12, 0.1, 0.08, 0.05, 0.03];
const SPACE: OptSpace = {
  genes: [
    { key: "mod:weapon", kind: "mod", slot: "weapon", size: 3 },
    ...[0, 1, 2].map((i) => ({
      key: `cradle:${i}`,
      kind: "cradle" as const,
      slot: String(i),
      size: OVERRIDES.length,
      group: "cradle",
      excl: OVERRIDES.map((_, k) => (k ? `o${k}` : null)),
      currentExcl: null,
      empty: 0,
    })),
    ...["helmet", "mask", "top", "gloves"].map((slot) => ({
      key: `hide:${slot}`,
      kind: "hide" as const,
      slot,
      size: 3,
      // option 0: no family but the best hide alone; 1: family 1; 2: family 2
      families: [0, 1, 2],
      currentFamily: 0,
      familyNeed: 4,
    })),
  ],
  start: [0, 0, 0, 0, 0, 0, 0, 0],
};

function made(g: Genome): number {
  const mod = [1, 1.1, 1.05][g[0]];
  // overrides: each counts once (the exclusions forbid a second one anyway); 2 and 3 together +5 %
  const ov = new Set([g[1], g[2], g[3]].filter((x) => x > 0));
  let cradle = 1;
  for (const o of ov) cradle += OVERRIDES[o];
  if (ov.has(2) && ov.has(3)) cradle *= 1.05;
  // hides: option 0 gives 2 % each, a family nothing alone; 4 hides of family 2: +15 %
  let hides = 1;
  for (const i of [4, 5, 6, 7]) hides *= g[i] === 0 ? 1.02 : 1;
  const fam = (f: number) => familyPieces(SPACE, g, f);
  if (fam(2) >= 4) hides *= 1.15;
  if (fam(1) >= 4) hides *= 1.05;
  return 1000 * mod * cradle * hides;
}

const madeScorer = (noise = 0): OptScorer => ({
  async score(list: Genome[], level: string) {
    return list.map(
      (g) =>
        made(g) *
        (level === "final"
          ? 1
          : 1 + noise * Math.sin(Number(genomeKey(g).replace(/,/g, "")))),
    );
  },
});

function bruteForce(space: OptSpace, f: (g: Genome) => number) {
  let best = -Infinity;
  const walk = (i: number, g: Genome) => {
    if (i === space.genes.length) {
      if (validGenome(space, g, null)) best = Math.max(best, f(g));
      return;
    }
    for (let o = 0; o < space.genes[i].size; o++) walk(i + 1, [...g, o]);
  };
  walk(0, []);
  return best;
}

describe("phase 2 search on a made-up space", () => {
  it("exclusions: an override once per group", () => {
    expect(exclusionsOk(SPACE, [0, 1, 2, 3, 0, 0, 0, 0])).toBe(true);
    expect(exclusionsOk(SPACE, [0, 1, 1, 0, 0, 0, 0, 0])).toBe(false);
    // two empty slots are no conflict
    expect(exclusionsOk(SPACE, [0, 0, 0, 4, 0, 0, 0, 0])).toBe(true);
  });

  it("subsets", () => {
    expect(subsets([1, 2, 3, 4], 2)).toHaveLength(6);
    expect(subsets([1, 2, 3, 4, 5, 6], 4)).toHaveLength(15);
    expect(subsets([1, 2], 3)).toEqual([]);
  });

  it("finds the brute-force optimum (greedy cradle, swaps, a hide family of 4)", async () => {
    const best = bruteForce(SPACE, made);
    const r = await searchBuilds(SPACE, madeScorer(), {
      coarse: "sim",
      bruteForce: 0,
    });
    expect(r.ranked[0].final).toBeCloseTo(best, 9);
    for (const x of r.ranked) expect(exclusionsOk(SPACE, x.genome)).toBe(true);
    // the best build has the family bonus: single moves alone could not reach it
    expect(familyPieces(SPACE, r.ranked[0].genome, 2)).toBe(4);
  });

  it("finds it with a noisy coarse level, deterministically", async () => {
    const best = bruteForce(SPACE, made);
    const a = await searchBuilds(SPACE, madeScorer(0.01), { bruteForce: 0 });
    const b = await searchBuilds(SPACE, madeScorer(0.01), { bruteForce: 0 });
    expect(a.ranked[0].final).toBeCloseTo(best, 9);
    expect(b.ranked).toEqual(a.ranked);
    expect(b.evaluated).toEqual(a.evaluated);
  });

  it("a small space is rated completely, only valid genomes", async () => {
    const small: OptSpace = {
      genes: SPACE.genes.slice(0, 3),
      start: [0, 0, 0],
    };
    const r = await searchBuilds(small, madeScorer(), {});
    // 3 mods × the sets of two slots (both empty, one empty: 5, two overrides: 10); a
    // permutation of the same overrides is the same build, the same override twice is not allowed
    expect(r.evaluated.final).toBe(3 * (1 + 5 + 10));
  });

  it("restores the phase 2 settings", () => {
    const s = restoreOptSettings({
      axes: { hides: false, cradle: true, food: "x" },
      burstTail: 500,
      caps: { calibRoll: 0.5 },
    });
    expect(s.axes).toEqual({ ...DEFAULT_OPT_SETTINGS.axes, hides: false });
    expect(s.burstTail).toBe(60);
    expect(s.caps.calibRoll).toBe(0.5);
    expect(restoreOptSettings({}).axes).toEqual(DEFAULT_OPT_SETTINGS.axes);
    expect(DEFAULT_OPT_SETTINGS.burstTail).toBe(10);
  });
});

// ---------------------------------------------------------------- the real game data

describe.skipIf(!haveGameData)("phase 2 axes with the game data", () => {
  let g: GameContext;
  const FINALE = "13512301";
  const PIONEER = "13421201";
  const HANNYA = "13531301"; // HAMR - Hannya (a secondary weapon)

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
  const noAxes = {
    hides: false,
    cradle: false,
    calib: false,
    food: false,
    secMod: false,
  };
  /** Mods and armor pinned (a small search), only the given axes on. */
  const settings = (
    axes: OptAxis[],
    s: Partial<OptSettings> = {},
  ): OptSettings => ({
    ...DEFAULT_OPT_SETTINGS,
    pins: { mods: [...MOD_SLOTS], armor: [...ARMOR_SLOTS] },
    axes: { ...noAxes, ...Object.fromEntries(axes.map((a) => [a, true])) },
    burstTail: 0,
    ...s,
  });
  const withSecondary = (b: BuildData) => {
    b.loadout.secondary = {
      ...b.loadout.secondary,
      use: true,
      weaponId: HANNYA,
    };
  };
  const kindsOf: Record<OptAxis, string> = {
    hides: "hide",
    cradle: "cradle",
    calib: "calib",
    food: "food",
    secMod: "secMod",
  };

  it("every axis: on, it has genes; off, the build's part stays", async () => {
    const b = build(PIONEER, (x) => {
      withSecondary(x);
      x.cradle.slots[0] = "5014";
      x.food.items = [g.food!.data.items.find((f) => f.kind === "food")!.id];
      x.armor.slots.find((s) => s.slot === "mask")!.hide =
        g.armor!.data.hides!.hides.find((h) => h.effects.mask)!.id;
    });
    for (const a of OPT_AXES) {
      const e = await OptEngine.create(
        g,
        b,
        settings([a], {
          pins: {
            mods: [...MOD_SLOTS],
            armor: ARMOR_SLOTS.filter((s) => s !== "mask"),
          },
        }),
      );
      const kinds = new Set(
        e.space.genes.filter((x) => x.size > 1).map((x) => x.kind),
      );
      expect(kinds.has(kindsOf[a] as never)).toBe(true);
      for (const o of OPT_AXES)
        if (o !== a) expect(kinds.has(kindsOf[o] as never)).toBe(false);
      const r = await searchBuilds(e.space, e, {
        coarse: "sim",
        restarts: 1,
        passes: 1,
        polish: false,
        finalists: 3,
      });
      for (const x of r.ranked) {
        const out = e.cleanBuild(x.genome);
        // the parts of the other axes are the build's
        for (const gene of [
          ...MOD_SLOTS.map((slot) => ({ kind: "mod" as const, slot })),
          ...(a !== "hides"
            ? ARMOR_SLOTS.map((slot) => ({ kind: "hide" as const, slot }))
            : []),
          ...(a !== "cradle"
            ? [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
                kind: "cradle" as const,
                slot: String(i),
              }))
            : []),
          ...(a !== "calib"
            ? ["main", "secondary"].map((slot) => ({
                kind: "calib" as const,
                slot,
              }))
            : []),
          ...(a !== "food"
            ? ["food:0", "drink:0"].map((slot) => ({
                kind: "food" as const,
                slot,
              }))
            : []),
          ...(a !== "secMod"
            ? [{ kind: "secMod" as const, slot: "weapon" }]
            : []),
        ])
          expect(partKey(out, gene, g.food!.data)).toBe(
            partKey(b, gene, g.food!.data),
          );
      }
      // the best result beats or equals the build
      expect(r.ranked[0].final).toBeGreaterThanOrEqual(
        (await e.score([e.currentGenome()], "final"))[0] * (1 - 1e-9),
      );
    }
    // all axes off: no phase 2 gene at all
    const off = await OptEngine.create(g, b, settings([]));
    expect(
      off.space.genes.every((x) => x.kind === "mod" || x.kind === "armor"),
    ).toBe(true);
  });

  it("the cradle: the overrides of the build's list, each buff once, only effects for the guns, the cradle switch", async () => {
    const b = build(FINALE, (x) => (x.cradle.slots[2] = "5014"));
    const e = await OptEngine.create(g, b, settings(["cradle"]));
    const genes = e.space.genes.filter((x) => x.kind === "cradle");
    expect(genes).toHaveLength(8);
    const list = cradleListOf(g.cradle!, b.cradle.slots)!;
    const opts = e.space.options[e.space.genes.indexOf(genes[0])];
    for (const o of opts)
      if (o.kind === "cradle" && o.id) expect(list.ids.has(o.id)).toBe(true);
    // the weapon-type overrides of other guns (Light Weapon Mastery: pistols and LMGs) are left out
    expect(opts.some((o) => o.kind === "cradle" && o.id === "5008")).toBe(
      false,
    );
    const r = await searchBuilds(e.space, e, { coarse: "sim", restarts: 2 });
    for (const x of r.ranked) {
      const out = e.cleanBuild(x.genome);
      const ids = out.cradle.slots.filter((y): y is string => !!y);
      const buffs = ids.map((id) => g.cradle!.data.byId.get(id)!.buffId);
      expect(new Set(buffs).size).toBe(buffs.length);
      expect(ids.length).toBeLessThanOrEqual(list.slots);
      for (const id of ids) expect(list.ids.has(id)).toBe(true);
    }
    // the best cradle beats the build's
    expect(r.ranked[0].final).toBeGreaterThan(
      (await e.score([e.currentGenome()], "final"))[0],
    );
    // the cradle switch off: no cradle genes
    const off = await OptEngine.create(
      g,
      b,
      settings(["cradle"], { cradle: false }),
    );
    expect(off.space.genes.some((x) => x.kind === "cradle")).toBe(false);
  });

  it("the food: one food and one drink (the Chef: two of each), a buff once, only effects of the damage model", async () => {
    for (const chef of [false, true]) {
      const b = build(PIONEER, (x) => (x.food.chef = chef));
      const e = await OptEngine.create(g, b, settings(["food"]));
      const genes = e.space.genes.filter((x) => x.kind === "food");
      expect(genes).toHaveLength(chef ? 4 : 2);
      for (const gene of genes)
        for (const o of e.space.options[e.space.genes.indexOf(gene)])
          if (o.kind === "food" && o.id) {
            const f = g.food!.data.byId.get(o.id)!;
            expect(f.kind).toBe(gene.slot.split(":")[0]);
            expect(
              f.effect.effects.some(
                (x) => x.bucket !== "other" && x.target === "self",
              ),
            ).toBe(true);
          }
      const r = await searchBuilds(e.space, e, { coarse: "sim", restarts: 1 });
      for (const x of r.ranked) {
        const out = e.cleanBuild(x.genome);
        const active = activeFood(out.food, g.food!.data);
        expect(active.length).toBe(out.food.items.length);
        expect(
          active.filter((f) => f.kind === "food").length,
        ).toBeLessThanOrEqual(chef ? 2 : 1);
        expect(
          active.filter((f) => f.kind === "drink").length,
        ).toBeLessThanOrEqual(chef ? 2 : 1);
        expect(new Set(active.map((f) => f.buffId)).size).toBe(active.length);
      }
      expect(r.ranked[0].final).toBeGreaterThan(
        (await e.score([e.currentGenome()], "final"))[0] * 1.05,
      );
    }
  });

  it("calibrations: best = every blueprint of the gun's type at the roll limit; a result scores the same in a new search", async () => {
    const b = build(PIONEER);
    const e = await OptEngine.create(
      g,
      b,
      settings(["calib"], {
        caps: { ...DEFAULT_OPT_SETTINGS.caps, calibRoll: 0.5 },
      }),
    );
    const gi = e.space.genes.findIndex((x) => x.key === "calib:main");
    const opts = e.space.options[gi];
    const cal = g.calibration!.data;
    for (const o of opts)
      if (o.kind === "calib" && o.calib.print) {
        const p = cal.byId.get(o.calib.print)!;
        expect(p.weaponTypes).toContain(g.weapons.get(PIONEER)!.weaponType);
        const sub = p.subs.find((s) => s.id === o.calib.sub)!;
        expect(o.calib.subValue).toBeCloseTo((sub.min + sub.max) / 2, 3);
      }
    const r = await searchBuilds(e.space, e, { coarse: "sim", restarts: 1 });
    const best = e.cleanBuild(r.ranked[0].genome);
    expect(best.calib.print).not.toBe("");
    // the result as the build of a new search: the same score (no part is rated twice or differently)
    const again = await OptEngine.create(g, best, settings([]));
    expect(
      (await again.score([again.currentGenome()], "final"))[0],
    ).toBeCloseTo(r.ranked[0].final, 6);
  });

  it("the inventory: only the calibrations of the inventory's guns and its mods, one mod item for one weapon", async () => {
    const prints = g.calibration!.data.prints.filter((p) =>
      p.weaponTypes.includes(g.weapons.get(PIONEER)!.weaponType),
    );
    const weaponMods = g
      .mods!.data.mods.filter((m) => m.slot === "weapon")
      .slice(0, 3);
    const inventory: InventoryItem[] = [
      ...prints.slice(0, 2).map((p, i) => ({
        id: `w${i}`,
        note: "",
        kind: "weapon" as const,
        weaponId: PIONEER,
        tier: 5,
        star: 3 + i,
        calib: { print: p.id, attack: null, sub: p.subs[0].id, subValue: null },
      })),
      {
        id: "w9",
        note: "",
        kind: "weapon",
        weaponId: HANNYA,
        tier: 5,
        star: 1,
      },
      ...weaponMods.map((m, i) => ({
        id: `m${i}`,
        note: "",
        kind: "mod" as const,
        code: m.code,
        level: 17,
        shiny: false,
      })),
    ];
    const b = build(PIONEER, withSecondary);
    const s = settings(["calib", "secMod"], {
      itemSource: INVENTORY_ONLY,
      pins: {
        mods: MOD_SLOTS.filter((x) => x !== "weapon"),
        armor: [...ARMOR_SLOTS],
      },
    });
    const e = await OptEngine.create(g, b, s, inventory);
    const calibGenes = e.space.genes.filter((x) => x.kind === "calib");
    expect(calibGenes.map((x) => x.slot)).toEqual(["main", "secondary"]);
    const r = await searchBuilds(e.space, e, { coarse: "sim" });
    const keys = new Set(
      inventory
        .filter((x) => x.kind === "weapon" && x.weaponId === PIONEER)
        .map((x) =>
          x.kind === "weapon" ? `${calibKey(x.calib)}|${x.star}` : "",
        ),
    );
    for (const x of r.ranked) {
      const out = e.cleanBuild(x.genome);
      expect(keys.has(`${calibKey(out.calib)}|${out.star}`)).toBe(true);
      // the secondary gun has no calibration in the inventory
      expect(out.loadout.secondary.calib.print).toBe("");
      const main = out.mods.find((m) => m.slot === "weapon")!.code;
      const sec = out.loadout.secondary.mods[0].code;
      // the secondary weapon's slot may stay empty
      expect(weaponMods.some((m) => m.code === main)).toBe(true);
      if (sec) expect(weaponMods.some((m) => m.code === sec)).toBe(true);
      // three items: the two weapons never share one
      expect(main).not.toBe(sec);
    }
  });

  it("the secondary weapon's mod counts only when the plan uses the weapon; a cold burst has no gene", async () => {
    const b = build(FINALE, withSecondary);
    const cold = await OptEngine.create(
      g,
      b,
      settings(["secMod"], { mode: "burst", prep: false }),
    );
    expect(cold.space.genes.some((x) => x.kind === "secMod")).toBe(false);
    const e = await OptEngine.create(g, b, settings(["secMod"]));
    expect(e.space.genes.some((x) => x.kind === "secMod")).toBe(true);
    const r = await searchBuilds(e.space, e, {
      coarse: "sim",
      restarts: 1,
      passes: 1,
    });
    expect(r.ranked.length).toBeGreaterThan(0);
  });

  it("hides: best items only, the hide set needs 4 of a family; inventory: no hide genes", async () => {
    // a pinned part keeps its hide (it is crafted into the part)
    const b = build(PIONEER, (x) => {
      for (const s of x.armor.slots)
        s.id = g.armor!.data.parts.find((p) => p.slot === s.slot)!.id;
    });
    const pinned = await OptEngine.create(g, b, settings(["hides"]));
    expect(pinned.space.genes.some((x) => x.kind === "hide")).toBe(false);
    const free = { pins: { mods: [...MOD_SLOTS], armor: [] } };
    const e = await OptEngine.create(g, b, settings(["hides"], free));
    const genes = e.space.genes.filter((x) => x.kind === "hide");
    expect(genes.map((x) => x.slot)).toEqual([...ARMOR_SLOTS]);
    for (const x of genes) expect(x.familyNeed).toBe(4);
    const inv = await OptEngine.create(
      g,
      b,
      settings(["hides"], { ...free, itemSource: INVENTORY_ONLY }),
    );
    expect(inv.space.genes.some((x) => x.kind === "hide")).toBe(false);
    // the hide sets with conditions (Soaring Leap while airborne, Driftwood while invisible …) are
    // assumptions: counted here at 100 %
    const air = build(PIONEER, (x) => {
      x.bonuses.weakspotHitRate = "100";
      for (const s of x.armor.slots)
        s.id = g.armor!.data.parts.find((p) => p.slot === s.slot)!.id;
    });
    const ea = await OptEngine.create(
      g,
      air,
      settings(["hides"], { ...free, assumptions: true, assumedUptime: 1 }),
    );
    const r = await searchBuilds(ea.space, ea, {
      coarse: "sim",
      restarts: 1,
      passes: 2,
    });
    const out = ea.cleanBuild(r.ranked[0].genome);
    const tags = out.armor.slots.map((s) =>
      s.hide ? g.armor!.data.hides!.byId.get(s.hide)?.effects[s.slot]?.tag : 0,
    );
    // a family set of 4 hides (single moves cannot reach it; the family moves do)
    const most = Math.max(
      ...[201, 202, 203, 204, 205, 206, 207].map(
        (f) => tags.filter((t) => t === f).length,
      ),
    );
    expect(most).toBeGreaterThanOrEqual(4);
  });

  it("is deterministic with several axes, and a small space equals the brute force", async () => {
    const b = build(PIONEER, withSecondary);
    const s = settings(["cradle", "food", "calib"]);
    const e = await OptEngine.create(g, b, s);
    const a1 = await searchBuilds(e.space, e, { coarse: "sim", restarts: 2 });
    const a2 = await searchBuilds(e.space, e, { coarse: "sim", restarts: 2 });
    expect(a2.ranked).toEqual(a1.ranked);
    for (const x of a1.ranked)
      expect(validGenome(e.space, x.genome, null)).toBe(true);
    // a small space: two guns of the inventory (calibrations) × the secondary weapon's mods
    const weaponMods = g
      .mods!.data.mods.filter((m) => m.slot === "weapon")
      .slice(10, 15);
    const prints = g.calibration!.data.prints.filter((p) =>
      p.weaponTypes.includes(g.weapons.get(PIONEER)!.weaponType),
    );
    const inventory: InventoryItem[] = [
      ...prints.slice(0, 3).map((p, i) => ({
        id: `w${i}`,
        note: "",
        kind: "weapon" as const,
        weaponId: PIONEER,
        tier: 5,
        star: 1,
        calib: {
          print: p.id,
          attack: null,
          sub: p.subs[i % p.subs.length].id,
          subValue: null,
        },
      })),
      ...weaponMods.map((m, i) => ({
        id: `m${i}`,
        note: "",
        kind: "mod" as const,
        code: m.code,
        level: 17,
        shiny: false,
      })),
    ];
    const small = await OptEngine.create(
      g,
      b,
      settings(["calib", "secMod"], { itemSource: INVENTORY_ONLY }),
      inventory,
    );
    const all: Genome[] = [];
    const walk = (i: number, cur: Genome) => {
      if (i === small.space.genes.length) return void all.push(cur);
      for (let o = 0; o < small.space.genes[i].size; o++)
        walk(i + 1, [...cur, o]);
    };
    walk(0, []);
    const best = Math.max(...(await small.score(all, "final")));
    const searched = await searchBuilds(small.space, small, {
      coarse: "sim",
      bruteForce: 0,
    });
    const complete = await searchBuilds(small.space, small, {});
    expect(complete.evaluated.final).toBe(all.length);
    expect(complete.ranked[0].final).toBeCloseTo(best, 9);
    expect(searched.ranked[0].final).toBeCloseTo(best, 9);
  }, 300_000); // 40 s on a quiet machine: two searches and a brute force

  it("food places follow the order of the game (the newest items count)", () => {
    const f = g.food!.data.items.filter((x) => x.kind === "food");
    const b = build(PIONEER, (x) => (x.food.items = [f[0].id, f[1].id]));
    expect(foodPlaces(b, g.food!.data).food).toEqual([f[1].id]);
  });
});

// ---------------------------------------------------------------- the burst with its damage over time

describe.skipIf(!haveGameData)(
  "burst: the damage over time after the last shot",
  () => {
    let g: GameContext;
    const PYRO = "13234301"; // ACS12 - Pyroclasm Starter (Burn)
    const PIONEER = "13421201";

    beforeAll(async () => {
      g = await loadGameContext(getTable, null, async () =>
        treeKeys("behavior_sco_me"),
      );
    });

    const burstOf = async (weapon: string, tail: number | undefined) => {
      const b = defaultBuild();
      b.weaponId = weapon;
      b.bonuses.weakspotHitRate = "30";
      b.bonuses.psi = "1000";
      return (await simOfBuild(g, b, (input, s) =>
        Promise.resolve(
          simulate(input, {
            ...s,
            mode: "expected",
            runs: 1,
            duration: 600,
            burst: { prep: false, ...(tail !== undefined ? { tail } : {}) },
          }),
        ),
      ))!;
    };

    it("counts the Burn ticks after the magazine, without new shots or procs", async () => {
      const plain = await burstOf(PYRO, undefined);
      const zero = await burstOf(PYRO, 0);
      const ten = await burstOf(PYRO, 10);
      // 0 is the burst of before
      expect(zero.total).toBe(plain.total);
      expect(zero.burst!.seconds).toBe(plain.burst!.seconds);
      expect(ten.total).toBeGreaterThan(zero.total * 1.02);
      // no new shots, no new procs: only the damage over time grows
      expect(ten.shots).toBe(zero.shots);
      expect(ten.procs).toBe(zero.procs);
      expect(ten.split.weapon).toBeCloseTo(zero.split.weapon, 6);
      expect(ten.split.keyword).toBeCloseTo(zero.split.keyword, 6);
      expect(ten.split.dot).toBeGreaterThan(zero.split.dot);
      expect(ten.total - zero.total).toBeCloseTo(
        ten.split.dot - zero.split.dot,
        6,
      );
      // it lasts until the stacks end, at most 10 s after the last shot
      expect(ten.burst!.seconds).toBeGreaterThan(zero.burst!.seconds);
      expect(ten.burst!.seconds).toBeLessThanOrEqual(zero.burst!.seconds + 10);
      // a shorter tail counts less
      const two = await burstOf(PYRO, 2);
      expect(two.total).toBeGreaterThan(zero.total);
      expect(two.total).toBeLessThan(ten.total);
    });

    it("a weapon without damage over time: the tail changes nothing", async () => {
      const zero = await burstOf(PIONEER, 0);
      const ten = await burstOf(PIONEER, 10);
      expect(ten.total).toBe(zero.total);
      expect(ten.shots).toBe(zero.shots);
      expect(ten.burst!.seconds).toBe(zero.burst!.seconds);
    });

    it("the optimizer: a Burn weapon's burst with the tail is higher; the details tell the tail", async () => {
      const b = defaultBuild();
      b.weaponId = PYRO;
      b.bonuses.weakspotHitRate = "30";
      b.bonuses.psi = "1000";
      const s = (burstTail: number): OptSettings => ({
        ...DEFAULT_OPT_SETTINGS,
        mode: "burst",
        prep: false,
        burstTail,
        axes: {
          hides: false,
          cradle: false,
          calib: false,
          food: false,
          secMod: false,
        },
      });
      const off = await OptEngine.create(g, b, s(0));
      const on = await OptEngine.create(g, b, s(10));
      const d0 = await off.detail(off.currentGenome());
      const d1 = await on.detail(on.currentGenome());
      expect(d0.tail).toBeNull();
      expect(d1.score).toBeGreaterThan(d0.score);
      expect(d1.tail!).toBeCloseTo(d1.score - d0.score, 6);
      expect(d1.seconds).toBeGreaterThan(d0.seconds);
    });
  },
);
