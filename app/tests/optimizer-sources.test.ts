/**
 * Build optimizer: the source of the items per category (`OptSettings.itemSource`: armor and mods
 * from the inventory or the best possible, each on its own). The migration of stored settings runs
 * without game data; the mixed modes need gamefiles/.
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
  calibFromInventory,
  DEFAULT_OPT_SETTINGS,
  OPT_CATEGORIES,
  restoreOptSettings,
  searchBuilds,
  sourceForAll,
  validGenome,
  type OptAxis,
  type OptSettings,
} from "../src/lib/optimizer";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { MOD_SLOTS } from "../src/lib/mods";
import { getTable, haveGameData, treeKeys } from "./game-tables";

describe("the source of the items per category: stored settings", () => {
  it("the default: every category the best possible", () => {
    expect(DEFAULT_OPT_SETTINGS.itemSource).toEqual({
      armor: "best",
      mods: "best",
    });
    expect(Object.keys(DEFAULT_OPT_SETTINGS.itemSource)).toEqual(
      OPT_CATEGORIES,
    );
    expect(restoreOptSettings(null).itemSource).toEqual(
      DEFAULT_OPT_SETTINGS.itemSource,
    );
  });

  it("an older global switch holds for both categories", () => {
    expect(restoreOptSettings({ source: "inventory" }).itemSource).toEqual({
      armor: "inventory",
      mods: "inventory",
    });
    expect(restoreOptSettings({ source: "best" }).itemSource).toEqual(
      sourceForAll("best"),
    );
    // a plain string in the new field is the same switch
    expect(restoreOptSettings({ itemSource: "inventory" }).itemSource).toEqual(
      sourceForAll("inventory"),
    );
  });

  it("the new value wins; a missing category takes the older switch; unknown values are dropped", () => {
    expect(
      restoreOptSettings({ itemSource: { armor: "inventory", mods: "best" } })
        .itemSource,
    ).toEqual({ armor: "inventory", mods: "best" });
    expect(
      restoreOptSettings({
        source: "inventory",
        itemSource: { mods: "best", armor: "x", deviation: "inventory" },
      }).itemSource,
    ).toEqual({ armor: "inventory", mods: "best" });
    expect(
      restoreOptSettings({ itemSource: { mods: "inventory" } }).itemSource,
    ).toEqual({ armor: "best", mods: "inventory" });
    // the result is a copy: a change does not reach the defaults
    const s = restoreOptSettings(null);
    s.itemSource.armor = "inventory";
    expect(DEFAULT_OPT_SETTINGS.itemSource.armor).toBe("best");
    // the stored form restores to itself
    const mixed = restoreOptSettings({
      itemSource: { armor: "inventory", mods: "best" },
    });
    expect(restoreOptSettings(JSON.parse(JSON.stringify(mixed)))).toEqual(
      mixed,
    );
  });

  it("the calibrations come from the copies of the gun only if every category is the inventory", () => {
    expect(calibFromInventory(sourceForAll("inventory"))).toBe(true);
    expect(calibFromInventory(sourceForAll("best"))).toBe(false);
    expect(calibFromInventory({ armor: "inventory", mods: "best" })).toBe(
      false,
    );
    expect(calibFromInventory({ armor: "best", mods: "inventory" })).toBe(
      false,
    );
  });
});

describe.skipIf(!haveGameData)("mixed sources with the game data", () => {
  let g: GameContext;
  const PIONEER = "13421201";
  const HANNYA = "13531301"; // HAMR - Hannya (a secondary weapon)
  /** The free slots (the rest is pinned: a small search). */
  const FREE_MODS = ["mask", "gloves"] as const;
  const FREE_ARMOR = ["top", "bottoms"] as const;

  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () =>
      treeKeys("behavior_sco_me"),
    );
  });

  const build = (patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = PIONEER;
    b.bonuses.weakspotHitRate = "30";
    patch(b);
    return b;
  };
  const settings = (
    s: Partial<OptSettings>,
    axes: OptAxis[] = [],
  ): OptSettings => ({
    ...DEFAULT_OPT_SETTINGS,
    axes: {
      hides: false,
      cradle: false,
      calib: false,
      food: false,
      secMod: false,
      ...Object.fromEntries(axes.map((a) => [a, true])),
    },
    burstTail: 0,
    pins: {
      mods: MOD_SLOTS.filter(
        (x) => !(FREE_MODS as readonly string[]).includes(x),
      ),
      armor: ARMOR_SLOTS.filter(
        (x) => !(FREE_ARMOR as readonly string[]).includes(x),
      ),
    },
    ...s,
  });
  /** A small inventory: 3 mods per free mod slot, 3 parts per free armor slot (different tiers and stars). */
  const inventory = (): InventoryItem[] => [
    ...FREE_MODS.flatMap((slot) =>
      g
        .mods!.data.mods.filter((m) => m.slot === slot)
        .slice(0, 3)
        .map((m, i) => ({
          id: `m-${slot}-${i}`,
          note: "",
          kind: "mod" as const,
          code: m.code,
          level: 5 + i * 4,
          shiny: false,
        })),
    ),
    ...FREE_ARMOR.flatMap((slot) =>
      g
        .armor!.data.parts.filter((p) => p.slot === slot)
        .slice(0, 3)
        .map((p, i) => ({
          id: `a-${slot}-${i}`,
          note: "",
          kind: "armor" as const,
          partId: p.id,
          tier: 2 + i,
          star: 1 + i,
        })),
    ),
  ];
  /** The current build has a mod and a part that no inventory holds. */
  const current = () =>
    build((x) => {
      x.mods.find((m) => m.slot === "mask")!.code = g.mods!.data.mods.find(
        (m) => m.slot === "mask",
      )!.code;
      x.armor.slots.find((s) => s.slot === "top")!.id =
        g.armor!.data.parts.find((p) => p.slot === "top")!.id;
    });

  const modInInventory = (inv: InventoryItem[], m: BuildData["mods"][number]) =>
    inv.some(
      (i) =>
        i.kind === "mod" &&
        i.code === m.code &&
        i.level === m.level &&
        i.shiny === m.shiny,
    );

  it("armor from the inventory, mods the best possible", async () => {
    const inv = inventory();
    const caps = { ...DEFAULT_OPT_SETTINGS.caps, modLevel: 12, shiny: false };
    const e = await OptEngine.create(
      g,
      current(),
      settings({ itemSource: { armor: "inventory", mods: "best" }, caps }),
      inv,
    );
    // armor genes start on an inventory item, mod genes on the build's item
    e.space.genes.forEach((gene, i) => {
      if (gene.size < 2) return;
      if (gene.kind === "armor")
        expect(e.space.start[i]).toBeGreaterThanOrEqual(0);
      if (gene.kind === "mod") expect(e.space.start[i]).toBe(-1);
    });
    const r = await searchBuilds(e.space, e, { coarse: "sim", restarts: 1 });
    expect(r.ranked.length).toBeGreaterThan(0);
    let freeMod = false;
    for (const x of r.ranked) {
      const out = e.cleanBuild(x.genome);
      for (const s of out.armor.slots)
        if (s.id)
          expect(
            inv.some(
              (i) =>
                i.kind === "armor" &&
                i.partId === s.id &&
                i.tier === s.tier &&
                i.star === s.star,
            ),
          ).toBe(true);
      // the part of the build is no inventory item: the slot is empty or another part
      expect(out.armor.slots.find((s) => s.slot === "top")!.id).not.toBe(
        current().armor.slots.find((s) => s.slot === "top")!.id,
      );
      // the mods are not limited to the inventory: they are at the cap
      for (const m of out.mods)
        if (m.code && (FREE_MODS as readonly string[]).includes(m.slot)) {
          freeMod = true;
          expect(m.level).toBe(12);
          expect(m.shiny).toBe(false);
        }
    }
    expect(freeMod).toBe(true);
  });

  it("mods from the inventory, armor the best possible", async () => {
    const inv = inventory();
    const caps = { ...DEFAULT_OPT_SETTINGS.caps, armorTier: 3, armorStar: 2 };
    const e = await OptEngine.create(
      g,
      current(),
      settings({ itemSource: { armor: "best", mods: "inventory" }, caps }),
      inv,
    );
    e.space.genes.forEach((gene, i) => {
      if (gene.size < 2) return;
      if (gene.kind === "mod")
        expect(e.space.start[i]).toBeGreaterThanOrEqual(0);
      if (gene.kind === "armor") expect(e.space.start[i]).toBe(-1);
    });
    const r = await searchBuilds(e.space, e, { coarse: "sim", restarts: 1 });
    let freeArmor = false;
    for (const x of r.ranked) {
      const out = e.cleanBuild(x.genome);
      for (const m of out.mods)
        if (m.code && (FREE_MODS as readonly string[]).includes(m.slot))
          expect(modInInventory(inv, m)).toBe(true);
      // the mod of the build is no inventory item: it is gone
      expect(out.mods.find((m) => m.slot === "mask")!.code).not.toBe(
        current().mods.find((m) => m.slot === "mask")!.code,
      );
      for (const s of out.armor.slots)
        if (s.id && (FREE_ARMOR as readonly string[]).includes(s.slot)) {
          freeArmor = true;
          expect(s.tier).toBeLessThanOrEqual(3);
          expect(s.star).toBeLessThanOrEqual(2);
        }
    }
    expect(freeArmor).toBe(true);
  });

  it("an empty inventory category leaves its slots empty, the other category is free", async () => {
    const onlyArmor = inventory().filter((x) => x.kind === "armor");
    const e = await OptEngine.create(
      g,
      current(),
      settings({ itemSource: { armor: "best", mods: "inventory" } }),
      onlyArmor,
    );
    const r = await searchBuilds(e.space, e, { coarse: "sim", restarts: 1 });
    for (const x of r.ranked)
      for (const m of e.cleanBuild(x.genome).mods)
        if ((FREE_MODS as readonly string[]).includes(m.slot))
          expect(m.code).toBeNull();
  });

  it("the hides follow the armor source only", async () => {
    const hides = (armor: "best" | "inventory", mods: "best" | "inventory") =>
      OptEngine.create(
        g,
        build(),
        settings(
          {
            itemSource: { armor, mods },
            pins: { mods: [...MOD_SLOTS], armor: [] },
          },
          ["hides"],
        ),
        inventory(),
      ).then((e) => e.space.genes.some((x) => x.kind === "hide"));
    expect(await hides("best", "inventory")).toBe(true);
    expect(await hides("inventory", "best")).toBe(false);
  });

  it("the calibrations: copies of the gun only with every category from the inventory", async () => {
    const prints = g.calibration!.data.prints.filter((p) =>
      p.weaponTypes.includes(g.weapons.get(PIONEER)!.weaponType),
    );
    const guns: InventoryItem[] = prints.slice(0, 2).map((p, i) => ({
      id: `w${i}`,
      note: "",
      kind: "weapon" as const,
      weaponId: PIONEER,
      tier: 5,
      star: 1,
      calib: { print: p.id, attack: null, sub: p.subs[0].id, subValue: null },
    }));
    const calibOf = async (
      armor: "best" | "inventory",
      mods: "best" | "inventory",
    ) =>
      (
        await OptEngine.create(
          g,
          build(),
          settings({ itemSource: { armor, mods } }, ["calib"]),
          [...inventory(), ...guns],
        )
      ).space.genes.find((x) => x.kind === "calib");
    expect((await calibOf("inventory", "inventory"))?.size).toBe(2);
    expect((await calibOf("inventory", "best"))!.size).toBeGreaterThan(2);
    expect((await calibOf("best", "inventory"))!.size).toBeGreaterThan(2);
  });

  it("the mod of the secondary weapon follows the mods source; an inventory mod sits in one weapon only", async () => {
    const weaponMods = g
      .mods!.data.mods.filter((m) => m.slot === "weapon")
      .slice(10, 13);
    const inv: InventoryItem[] = weaponMods.map((m, i) => ({
      id: `w${i}`,
      note: "",
      kind: "mod" as const,
      code: m.code,
      level: 17,
      shiny: false,
    }));
    const b = build((x) => {
      x.loadout.secondary = {
        ...x.loadout.secondary,
        use: true,
        weaponId: HANNYA,
      };
    });
    const pinsNoWeapon = {
      mods: MOD_SLOTS.filter((x) => x !== "weapon"),
      armor: [...ARMOR_SLOTS],
    };
    const mk = (mods: "best" | "inventory") =>
      OptEngine.create(
        g,
        b,
        settings({ itemSource: { armor: "best", mods }, pins: pinsNoWeapon }, [
          "secMod",
        ]),
        inv,
      );
    const fromInv = await mk("inventory");
    const sec = fromInv.space.genes.find((x) => x.kind === "secMod")!;
    expect(sec.group).toBe("weaponMod");
    const secCodes = (
      fromInv.space.options[fromInv.space.genes.indexOf(sec)] as {
        code: string | null;
      }[]
    ).map((o) => o.code);
    for (const c of secCodes)
      if (c) expect(weaponMods.map((m) => m.code)).toContain(c);
    const r = await searchBuilds(fromInv.space, fromInv, {
      coarse: "sim",
      restarts: 1,
    });
    for (const x of r.ranked) {
      const out = fromInv.cleanBuild(x.genome);
      const main = out.mods.find((m) => m.slot === "weapon")!.code;
      const second = out.loadout.secondary.mods[0]?.code ?? null;
      if (main && second) expect(main).not.toBe(second);
    }
    const best = await mk("best");
    const sec2 = best.space.genes.find((x) => x.kind === "secMod")!;
    expect(sec2.group).toBeUndefined();
    expect(sec2.size).toBeGreaterThan(weaponMods.length + 1);
  });

  it("a mixed search is deterministic and gives valid genomes", async () => {
    const inv = inventory();
    const s = settings({
      itemSource: { armor: "inventory", mods: "best" },
      caps: { ...DEFAULT_OPT_SETTINGS.caps, modLevel: 9, shiny: false },
    });
    const e = await OptEngine.create(g, current(), s, inv);
    const r1 = await searchBuilds(e.space, e, { coarse: "sim", restarts: 2 });
    const e2 = await OptEngine.create(g, current(), s, inv);
    const r2 = await searchBuilds(e2.space, e2, { coarse: "sim", restarts: 2 });
    expect(r2.ranked).toEqual(r1.ranked);
    for (const x of r1.ranked)
      expect(validGenome(e.space, x.genome, null)).toBe(true);
    expect(e2.space.options).toEqual(e.space.options);
  });
});
