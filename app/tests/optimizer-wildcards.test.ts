/**
 * Wildcards of the build optimizer (lib/optimizer.ts findWildcards, lib/wildcards.ts,
 * components/calculator/optimizer-axes.ts stripWildcards / applyWildcards): on a made-up space a mod
 * without effect, the current item that stays, the set case, the check of all wildcards together,
 * pins and determinism; the marks of a build (restore, migration, a changed item ends a mark); the
 * build to take over; with the real game data a search with wildcards (hides, empty cradle slots),
 * the set case of the inventory, the calculation that ignores the marks and the next run that
 * reads a marked place as empty. The game data part needs gamefiles/.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import type { GameContext } from "../src/components/calculator/build-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import {
  applyWildcards,
  stripWildcards,
} from "../src/components/calculator/optimizer-axes";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import {
  cloneBuild,
  defaultBuild,
  restoreBuild,
  type BuildData,
  type InventoryItem,
} from "../src/lib/builds";
import {
  DEFAULT_OPT_SETTINGS,
  EMPTY_GENE,
  findWildcards,
  NO_AXES,
  searchBuilds,
  setPieces,
  WILDCARD_TOLERANCE,
  type Genome,
  type OptScorer,
  type OptSettings,
  type OptSpace,
} from "../src/lib/optimizer";
import { activeWildcards, modWildcards, placeItem } from "../src/lib/wildcards";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { MOD_SLOTS } from "../src/lib/mods";
import { getTable, haveGameData, treeKeys } from "./game-tables";

// ---------------------------------------------------------------- a made-up space

/**
 * mod:weapon (3 options) counts; mod:helmet (4 options) has no effect; mod:mask: options 1 and 2
 * give the same buff (it counts once, together with the gloves' mod 1); armor: set 1 gives +20 % from 2
 * pieces, the parts of set 1 have no own effect; the top's part 2 (no set) gives +1 % alone.
 */
const SPACE: OptSpace = {
  genes: [
    { key: "mod:weapon", kind: "mod", slot: "weapon", size: 3 },
    { key: "mod:helmet", kind: "mod", slot: "helmet", size: 4 },
    { key: "mod:mask", kind: "mod", slot: "mask", size: 3 },
    { key: "mod:gloves", kind: "mod", slot: "gloves", size: 2 },
    {
      key: "armor:helmet",
      kind: "armor",
      slot: "helmet",
      size: 3,
      sets: [1, 1, 0],
      currentSet: 1,
    },
    {
      key: "armor:top",
      kind: "armor",
      slot: "top",
      size: 3,
      sets: [1, 1, 0],
      currentSet: 0,
    },
  ],
  start: [-1, -1, -1, -1, -1, -1],
};

function made(g: Genome): number {
  const w = g[0] === -1 ? 1 : ([1, 1.2, 1.1][g[0]] ?? 1);
  const buff = g[2] === 1 || g[2] === 2 || g[3] === 1 ? 1.1 : 1;
  const set = setPieces(SPACE, g, 1) >= 2 ? 1.2 : 1;
  const own = g[5] === 2 ? 1.01 : 1;
  return 1000 * w * buff * set * own;
}

const scorer = (): OptScorer & { calls: number } => {
  const s = {
    calls: 0,
    async score(list: Genome[]) {
      s.calls += list.length;
      return list.map(made);
    },
  };
  return s;
};

describe("wildcards on a made-up space", () => {
  // the weapon mod 1, a helmet mod, the mask's buff, both armor parts of set 1
  const best: Genome = [1, 2, 1, 0, 0, 0];

  it("a mod without effect is a wildcard that keeps the current item; a mod with effect is none", async () => {
    const r = await findWildcards(SPACE, scorer(), best, made(best));
    const helmet = r.wildcards.find((w) => w.gene === 1);
    expect(helmet).toMatchObject({ kind: "free", value: -1 });
    expect(r.wildcards.some((w) => w.gene === 0)).toBe(false);
    // the genome to take over keeps the current item there, with the same score
    expect(r.genome[1]).toBe(-1);
    expect(r.score).toBeCloseTo(made(best), 9);
  });

  it("two places with the same buff: only one is a wildcard (the check of all together)", async () => {
    const g: Genome = [1, 2, 1, 1, 0, 0];
    const r = await findWildcards(SPACE, scorer(), g, made(g));
    const wild = r.wildcards.map((w) => w.gene);
    // alone each of the mask and the gloves can go; together the buff would be gone
    expect(wild.filter((i) => i === 2 || i === 3)).toHaveLength(1);
    expect(Math.abs(r.score - made(g))).toBeLessThanOrEqual(
      WILDCARD_TOLERANCE * made(g),
    );
  });

  it("armor: only the set counts → any part of the set; the current part of the set stays", async () => {
    const r = await findWildcards(SPACE, scorer(), best, made(best));
    // the helmet: the current part is of set 1 (it stays), the top: the result's part (a set piece)
    expect(r.wildcards.find((w) => w.gene === 4)).toMatchObject({
      kind: "set",
      set: 1,
      value: -1,
    });
    expect(r.wildcards.find((w) => w.gene === 5)).toMatchObject({
      kind: "set",
      set: 1,
      value: 0,
    });
    expect(r.genome[5]).toBe(0);
    expect(setPieces(SPACE, r.genome, 1)).toBe(2);
  });

  it("armor: no set wildcard without another part of the set (the current part is the result's own)", async () => {
    // the helmet: one part of set 1 (option 0), which is the current part itself
    const one: OptSpace = {
      ...SPACE,
      genes: SPACE.genes.map((x, i) =>
        i === 4 ? { ...x, size: 2, sets: [1, 0], currentOption: 0 } : x,
      ),
    };
    const g: Genome = [1, 2, 1, 0, -1, 0];
    const r = await findWildcards(one, scorer(), g, made(g));
    expect(r.wildcards.some((w) => w.gene === 4)).toBe(false);
    // without `currentOption` the current part is another item of the set
    const other: OptSpace = {
      ...one,
      genes: one.genes.map((x, i) =>
        i === 4 ? { ...x, currentOption: undefined } : x,
      ),
    };
    const r2 = await findWildcards(
      other,
      scorer(),
      [1, 2, 1, 0, 0, 0],
      made([1, 2, 1, 0, 0, 0]),
    );
    expect(r2.wildcards.find((w) => w.gene === 4)).toMatchObject({
      kind: "set",
      value: -1,
    });
  });

  it("a pinned slot is never a wildcard; a stop or the time limit gives none", async () => {
    const pinned: OptSpace = {
      ...SPACE,
      genes: SPACE.genes.map((g, i) => (i === 1 ? { ...g, pinned: true } : g)),
    };
    const r = await findWildcards(pinned, scorer(), best, made(best));
    expect(r.wildcards.some((w) => w.gene === 1)).toBe(false);
    const stopped = await findWildcards(SPACE, scorer(), best, made(best), {
      stop: () => true,
    });
    expect(stopped.wildcards).toEqual([]);
    expect(stopped.genome).toEqual(best);
    expect(stopped.cut).toBe(true);
    let t = 0;
    const late = await findWildcards(SPACE, scorer(), best, made(best), {
      deadline: 1,
      now: () => t++,
    });
    expect(late).toMatchObject({ wildcards: [], cut: true });
  });

  it("a current item that makes a difference is no wildcard; without it the place is a placeholder", async () => {
    // the current top part (-1) is of no set: the top is then no set wildcard, and empty would lose the set
    const g: Genome = [1, 2, 1, 0, 0, 0];
    const space: OptSpace = {
      ...SPACE,
      genes: SPACE.genes.map((x, i) => (i === 1 ? { ...x } : x)),
    };
    // a scorer where the current helmet mod (-1) costs 5 %
    const s: OptScorer = {
      score: async (list) =>
        list.map((x) => made(x) * (x[1] === -1 ? 0.95 : 1)),
    };
    const r = await findWildcards(space, s, g, made(g));
    expect(r.wildcards.some((w) => w.gene === 1)).toBe(false);
    // the weapon mod 1 at its best: an empty helmet gives the same → with -1 invalid (Key Gear) a placeholder
    const keyed: OptSpace = {
      ...SPACE,
      genes: SPACE.genes.map((x, i) =>
        i === 4
          ? { ...x, keys: [false, false, false], currentKey: true }
          : i === 5
            ? { ...x, keys: [true, false, false] }
            : x,
      ),
    };
    const k = await findWildcards(
      keyed,
      scorer(),
      [1, 2, 1, 0, 0, 0],
      made([1, 2, 1, 0, 0, 0]),
    );
    // the helmet's current part is Key Gear next to the top's Key Gear: it cannot stay
    expect(k.wildcards.find((w) => w.gene === 4)?.value).not.toBe(-1);
    expect(EMPTY_GENE).toBe(-2);
  });

  it("is deterministic", async () => {
    const a = await findWildcards(SPACE, scorer(), best, made(best), {
      chunk: 2,
    });
    const b = await findWildcards(SPACE, scorer(), best, made(best), {
      chunk: 2,
    });
    expect(a).toEqual(b);
  });
});

// ---------------------------------------------------------------- the marks of a build

describe("the marks of a build", () => {
  const build = () => {
    const b = defaultBuild();
    b.mods.find((m) => m.slot === "helmet")!.code = "1001";
    b.armor.slots.find((s) => s.slot === "top")!.id = "300";
    b.cradle.slots[3] = "5014";
    return b;
  };

  it("a mark holds while its place has its item; a stale one is gone after a copy", () => {
    const b = build();
    b.wildcards = {
      "mod:helmet": { item: "1001" },
      "mod:mask": { item: "" },
      "armor:top": { item: "300", set: 1039 },
      "cradle:3": { item: "5014" },
      "calib:main": { item: "" },
      "food:drink:0": { item: "" },
    };
    expect(Object.keys(activeWildcards(b)).sort()).toEqual(
      [
        "armor:top",
        "calib:main",
        "cradle:3",
        "food:drink:0",
        "mod:helmet",
        "mod:mask",
      ].sort(),
    );
    expect(modWildcards(b, "mod")).toEqual({
      helmet: { item: "1001" },
      mask: { item: "" },
    });
    // the user sets an item: the mark ends
    b.mods.find((m) => m.slot === "mask")!.code = "1002";
    b.mods.find((m) => m.slot === "helmet")!.code = null;
    b.food.items = ["30110401"];
    const c = cloneBuild(b);
    expect(Object.keys(c.wildcards).sort()).toEqual([
      "armor:top",
      "calib:main",
      "cradle:3",
    ]);
    expect(c.wildcards["armor:top"]).toEqual({ item: "300", set: 1039 });
  });

  it("older builds have none; broken marks are dropped", () => {
    const raw = JSON.parse(JSON.stringify(build())) as Record<string, unknown>;
    delete raw.wildcards;
    expect(restoreBuild(raw).wildcards).toEqual({});
    raw.wildcards = {
      "mod:helmet": { item: 5 },
      "nothing:x": { item: "" },
      "mod:weapon": { item: "", set: 3 },
      "mod:top": "x",
    };
    expect(restoreBuild(raw).wildcards).toEqual({});
    expect(placeItem(build(), "cradle:9")).toBeNull();
    expect(placeItem(build(), "secMod:weapon")).toBe("");
  });

  it("the optimizer's input: a free mark is an empty place, a set mark keeps its part", () => {
    const b = build();
    b.wildcards = {
      "mod:helmet": { item: "1001" },
      "armor:top": { item: "300", set: 1039 },
      "cradle:3": { item: "5014" },
    };
    const s = stripWildcards(b, null);
    expect(s.mods.find((m) => m.slot === "helmet")!.code).toBeNull();
    expect(s.armor.slots.find((x) => x.slot === "top")!.id).toBe("300");
    expect(s.cradle.slots[3]).toBeNull();
    expect(s.wildcards).toEqual({});
    // the build itself stays
    expect(b.mods.find((m) => m.slot === "helmet")!.code).toBe("1001");
  });

  it("taking over: a wildcard keeps the item of the build on screen (also a marked one) and is marked; a placeholder is empty", () => {
    const original = build();
    original.wildcards = { "mod:helmet": { item: "1001" } };
    const result = stripWildcards(original, null);
    result.mods.find((m) => m.slot === "weapon")!.code = "2001";
    const genes = [
      { key: "mod:weapon", kind: "mod" as const, slot: "weapon" },
      { key: "mod:helmet", kind: "mod" as const, slot: "helmet" },
      { key: "mod:mask", kind: "mod" as const, slot: "mask" },
      { key: "cradle:3", kind: "cradle" as const, slot: "3" },
      { key: "cradle:5", kind: "cradle" as const, slot: "5" },
    ];
    const b = applyWildcards(
      result,
      original,
      genes,
      [
        { gene: 1, kind: "free", value: -1 },
        { gene: 2, kind: "free", value: EMPTY_GENE },
        { gene: 3, kind: "free", value: -1 },
        { gene: 4, kind: "free", value: -1 },
      ],
      null,
    );
    expect(b.mods.find((m) => m.slot === "helmet")!.code).toBe("1001");
    expect(b.mods.find((m) => m.slot === "weapon")!.code).toBe("2001");
    expect(b.wildcards).toEqual({
      "mod:helmet": { item: "1001" },
      "mod:mask": { item: "" },
      "cradle:3": { item: "5014" },
      "cradle:0": { item: "" },
    });
    // the marks stay in a copy and a save
    expect(cloneBuild(b).wildcards).toEqual(b.wildcards);
  });
});

// ---------------------------------------------------------------- the real game data

describe.skipIf(!haveGameData)("wildcards with the game data", () => {
  let g: GameContext;
  const FINALE = "13512301";
  const SET = 1039; // a set whose parts have no own effect that counts for the Finale (3 of them)

  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () =>
      treeKeys("behavior_sco_me"),
    );
  }, 120000);

  const build = (patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = FINALE;
    b.bonuses.weakspotHitRate = "30";
    patch(b);
    return b;
  };
  const settings = (s: Partial<OptSettings> = {}): OptSettings => ({
    ...DEFAULT_OPT_SETTINGS,
    burstTail: 0,
    pins: { mods: [...MOD_SLOTS], armor: [...ARMOR_SLOTS] },
    axes: { ...NO_AXES, hides: true, cradle: true },
    ...s,
  });
  const search = async (e: OptEngine) => {
    const r = await searchBuilds(e.space, e, {
      coarse: "sim",
      restarts: 1,
      passes: 1,
      polish: false,
      finalists: 3,
    });
    const top = r.ranked[0];
    return { top, w: await findWildcards(e.space, e, top.genome, top.final) };
  };

  it("a search with wildcards: hides without effect, empty cradle slots; taken over and marked; deterministic", async () => {
    const b = build((x) => {
      x.armor.slots.find((s) => s.slot === "helmet")!.hide =
        g.armor!.data.hides!.hides.find((h) => h.effects.helmet)!.id;
    });
    // the hide genes need parts that are not pinned
    const s = settings({ pins: { mods: [...MOD_SLOTS], armor: [] } });
    const e = await OptEngine.create(g, b, s);
    const { top, w } = await search(e);
    const keys = w.wildcards.map((x) => e.space.genes[x.gene].key);
    expect(keys.some((k) => k.startsWith("hide:"))).toBe(true);
    expect(keys.some((k) => k.startsWith("cradle:"))).toBe(true);
    // the pinned mods are none
    expect(keys.some((k) => k.startsWith("mod:"))).toBe(false);
    expect(Math.abs(w.score - top.final)).toBeLessThanOrEqual(
      WILDCARD_TOLERANCE * top.final,
    );
    // the helmet's hide stays (the build's item), marked
    const out = applyWildcards(
      e.cleanBuild(w.genome),
      b,
      e.space.genes,
      w.wildcards,
      g.food?.data,
      new Set(ARMOR_SLOTS),
    );
    expect(out.armor.slots.find((s) => s.slot === "helmet")!.hide).toBe(
      b.armor.slots.find((s) => s.slot === "helmet")!.hide,
    );
    expect(out.wildcards["hide:helmet"]?.item).toBe(
      b.armor.slots.find((s) => s.slot === "helmet")!.hide,
    );
    expect(
      Object.keys(out.wildcards).some((k) => k.startsWith("cradle:")),
    ).toBe(true);
    // the same again
    const again = await search(await OptEngine.create(g, b, s));
    expect(again.w).toEqual(w);
  }, 300000);

  it("the set case: the current part of the set stays, marked as any part of the set", async () => {
    const parts = g.armor!.data.parts.filter((p) => p.suit === SET);
    const inventory: InventoryItem[] = [];
    const b = build((x) => {
      for (const p of parts) {
        const s = x.armor.slots.find((y) => y.slot === p.slot)!;
        s.id = p.id;
        s.tier = 5;
        s.star = 1;
        for (const star of [1, 6])
          inventory.push({
            id: `a${p.id}-${star}`,
            kind: "armor",
            partId: p.id,
            tier: 5,
            star,
            note: "",
          } as InventoryItem);
      }
    });
    const e = await OptEngine.create(
      g,
      b,
      settings({
        axes: { ...NO_AXES },
        pins: { mods: [...MOD_SLOTS], armor: [] },
        itemSource: { armor: "inventory", mods: "best" },
      }),
      inventory,
    );
    const { w } = await search(e);
    const set = w.wildcards.filter((x) => x.kind === "set");
    expect(set.length).toBeGreaterThan(0);
    for (const x of set) expect(x).toMatchObject({ set: SET, value: -1 });
    const out = applyWildcards(
      e.cleanBuild(w.genome),
      b,
      e.space.genes,
      w.wildcards,
      g.food?.data,
    );
    const slot = e.space.genes[set[0].gene].slot;
    const part = out.armor.slots.find((s) => s.slot === slot)!;
    expect(part.star).toBe(1);
    expect(out.wildcards[`armor:${slot}`]).toEqual({ item: part.id, set: SET });
  }, 300000);

  it("the calculation ignores the marks; the next run reads a marked place as empty", async () => {
    const mod = g.mods!.data.mods.find((m) => m.slot === "helmet")!.code;
    const b = build(
      (x) => (x.mods.find((m) => m.slot === "helmet")!.code = mod),
    );
    const marked = cloneBuild(b);
    marked.wildcards = {
      "mod:helmet": { item: mod },
      "mod:mask": { item: "" },
    };
    expect(cloneBuild(marked).wildcards).toEqual(marked.wildcards);
    const dps = async (x: BuildData) => (await simOfBuild(g, x))!.dps;
    expect(await dps(marked)).toBe(await dps(b));
    // the optimizer: the marked helmet mod counts as empty (the current build without it)
    const s = settings({ axes: { ...NO_AXES } });
    const empty = cloneBuild(b);
    empty.mods.find((m) => m.slot === "helmet")!.code = null;
    const e1 = await OptEngine.create(g, marked, s);
    const e2 = await OptEngine.create(g, empty, s);
    expect((await e1.score([e1.currentGenome()], "final"))[0]).toBe(
      (await e2.score([e2.currentGenome()], "final"))[0],
    );
  }, 300000);
});
