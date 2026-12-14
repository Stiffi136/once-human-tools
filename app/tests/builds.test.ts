/**
 * Builds, saved builds and the inventory: defaults, defensive restore, the list operations,
 * localStorage (with the migration of the older keys) and export / import.
 */
import { describe, expect, it } from "vitest";
import {
  COMPARE_SNAPSHOT,
  DEFAULT_BONUSES,
  ImportError,
  STORAGE_KEYS,
  addBuild,
  addBuildItems,
  addInventoryItem,
  buildItems,
  cloneBuild,
  defaultBuild,
  defaultCurrent,
  defaultLoadout,
  duplicateBuild,
  exportJson,
  inInventory,
  inventoryKey,
  isEmptyBuild,
  loadBuilds,
  loadCurrent,
  loadInventory,
  mergeImport,
  migrateLegacy,
  parseImport,
  removeBuild,
  removeInventoryItem,
  restoreLoadout,
  secondaryModSlot,
  renameBuild,
  restoreBuild,
  sameBuild,
  saveBuilds,
  saveCurrent,
  saveInventory,
  uniqueName,
  updateBuild,
  type BuildData,
  type KeyValueStore,
} from "../src/lib/builds";

/** A storage like localStorage, in memory. */
function memory(init: Record<string, string> = {}): KeyValueStore & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

/** Ids "id1", "id2", … */
function counter() {
  let n = 0;
  return () => `id${++n}`;
}

function sample(): BuildData {
  const b = defaultBuild();
  b.weaponId = "13234301";
  b.tier = 5;
  b.star = 3;
  b.bonuses.weaponDmg = "12,5";
  b.mods[0].code = "2400314";
  b.mods[0].level = 12;
  b.mods[0].effects["core:0"] = { on: false, stacks: 2, uptime: 0.5 };
  b.mods[0].custom.push({ bucket: "critDmg", value: "8" });
  b.mods[2].code = "2400160";
  b.mods[2].shiny = true;
  b.armor.slots[0] = {
    slot: "helmet",
    id: "21001201",
    tier: 4,
    star: 2,
    hide: "30310119",
  };
  b.armor.effects["set:1012:1:0"] = { on: true, stacks: 0, uptime: 0.8 };
  b.armor.effects["hide:helmet:0"] = { on: false, stacks: 0, uptime: 1 };
  b.armor.custom["set:1012:4"] = [{ bucket: "weaponDmg", value: "5" }];
  b.cradle.slots[0] = "5014";
  b.cradle.slots[3] = "5018";
  b.cradle.effects["cradle:5014:0"] = { on: true, stacks: 0, uptime: 0.5 };
  b.cradle.custom["cradle:5018"] = [{ bucket: "statusDmg", value: "3" }];
  return b;
}

describe("build data", () => {
  it("has 7 mod slots, 6 armor slots and the default bonuses", () => {
    const b = defaultBuild();
    expect(b.weaponId).toBeNull();
    expect(b.mods.map((m) => m.slot)).toEqual([
      "weapon",
      "helmet",
      "mask",
      "top",
      "gloves",
      "bottoms",
      "shoes",
    ]);
    expect(b.armor.slots).toHaveLength(6);
    expect(b.bonuses).toEqual(DEFAULT_BONUSES);
    expect(isEmptyBuild(b)).toBe(true);
    // each build has its own objects
    expect(defaultBuild().bonuses).not.toBe(b.bonuses);
  });

  it("restores a build from JSON without loss", () => {
    const b = sample();
    const copy = restoreBuild(JSON.parse(JSON.stringify(b)));
    expect(copy).toEqual(b);
    expect(sameBuild(copy, b)).toBe(true);
    expect(isEmptyBuild(b)).toBe(false);
  });

  it("clones deeply", () => {
    const b = sample();
    const c = cloneBuild(b);
    c.mods[0].effects["core:0"].on = true;
    c.armor.slots[0].tier = 1;
    c.bonuses.weaponDmg = "0";
    expect(b.mods[0].effects["core:0"].on).toBe(false);
    expect(b.armor.slots[0].tier).toBe(4);
    expect(b.bonuses.weaponDmg).toBe("12,5");
    expect(sameBuild(b, c)).toBe(false);
  });

  it("takes over builds of older versions without hides and cradle", () => {
    // a stored build before hides and the cradle existed
    const old = JSON.parse(JSON.stringify(sample())) as Record<string, unknown>;
    delete old.cradle;
    const armor = old.armor as { slots: Record<string, unknown>[] };
    for (const s of armor.slots) delete s.hide;
    const b = restoreBuild(old);
    expect(b.armor.slots[0]).toEqual({
      slot: "helmet",
      id: "21001201",
      tier: 4,
      star: 2,
      hide: null,
    });
    expect(b.cradle.slots).toEqual(Array(8).fill(null));
    expect(b.cradle.effects).toEqual({});
    // everything else stays
    const want = sample();
    want.armor.slots[0].hide = null;
    want.cradle = defaultBuild().cradle;
    expect(b).toEqual(want);
  });

  it("keeps 8 cradle slots, each override once", () => {
    const b = restoreBuild({
      cradle: {
        slots: ["5014", 5, "5014", "", "5018", null, "x", "y", "z", "too many"],
        effects: { "cradle:5014:0": { stacks: 1 }, bad: 1 },
        custom: { "cradle:5014": [{ bucket: "weaponDmg", value: "2" }], e: [] },
      },
    });
    expect(b.cradle.slots).toEqual([
      "5014",
      null,
      null,
      null,
      "5018",
      null,
      "x",
      "y",
    ]);
    expect(Object.keys(b.cradle.effects)).toEqual(["cradle:5014:0"]);
    expect(Object.keys(b.cradle.custom)).toEqual(["cradle:5014"]);
    const only = defaultBuild();
    only.cradle.slots[2] = "5014";
    expect(isEmptyBuild(only)).toBe(false);
  });

  it("keeps the switch of the cradle; older builds have the cradle on", () => {
    expect(defaultBuild().cradle.on).toBe(true);
    // a build stored before the switch existed
    const old = JSON.parse(JSON.stringify(sample()));
    delete old.cradle.on;
    expect(restoreBuild(old).cradle.on).toBe(true);
    expect(sameBuild(restoreBuild(old), sample())).toBe(true);
    const off = sample();
    off.cradle.on = false;
    const copy = restoreBuild(JSON.parse(JSON.stringify(off)));
    expect(copy.cradle.on).toBe(false);
    expect(copy.cradle.slots).toEqual(off.cradle.slots);
    expect(sameBuild(copy, sample())).toBe(false);
  });

  it("restores broken data defensively", () => {
    expect(restoreBuild(null)).toEqual(defaultBuild());
    expect(restoreBuild("x")).toEqual(defaultBuild());
    const b = restoreBuild({
      weaponId: 5,
      tier: 99,
      star: "x",
      bonuses: { weaponDmg: 12, critRate: null, unknown: "1" },
      mods: [
        {
          slot: "weapon",
          code: "1",
          level: 40,
          effects: { a: 1, b: { on: false, stacks: 1 } },
        },
        { slot: "nope", code: "2" },
        null,
      ],
      armor: { slots: "x", custom: { k: [{ bucket: "critDmg", value: 3 }] } },
    });
    expect(b.weaponId).toBeNull();
    expect(b.tier).toBe(9);
    expect(b.star).toBe(1);
    expect(b.bonuses.weaponDmg).toBe("12");
    expect(b.bonuses.critRate).toBe("0");
    expect(b.bonuses).not.toHaveProperty("unknown");
    expect(b.mods).toHaveLength(7);
    expect(b.mods[0]).toMatchObject({ code: "1", level: 17 });
    expect(b.mods[0].effects).toEqual({
      b: { on: false, stacks: 1, uptime: 1 },
    });
    expect(b.armor.slots).toHaveLength(6);
    expect(b.armor.custom).toEqual({});
  });
});

describe("secondary and melee weapon (loadout)", () => {
  it("gives older builds both weapons switched off and the automatic plan", () => {
    const old = JSON.parse(JSON.stringify(sample())) as Record<string, unknown>;
    delete old.loadout;
    const b = restoreBuild(old);
    expect(b.loadout).toEqual(defaultLoadout());
    expect(b.loadout.secondary.use).toBe(false);
    expect(b.loadout.melee.use).toBe(false);
    expect(b.loadout.plan.mode).toBe("auto");
    // everything else stays
    expect({ ...b, loadout: undefined }).toEqual({
      ...sample(),
      loadout: undefined,
    });
  });

  it("restores the weapons, the secondary's mod and the plan", () => {
    const b = defaultBuild();
    b.loadout.secondary = {
      ...b.loadout.secondary,
      use: true,
      weaponId: "13521401",
      tier: 4,
      star: 2,
      mods: [
        {
          ...b.loadout.secondary.mods[0],
          code: "2400059",
          level: 10,
          shiny: true,
        },
      ],
    };
    b.loadout.melee = {
      ...b.loadout.melee,
      use: true,
      weaponId: "13931301",
      tier: 3,
      star: 5,
    };
    b.loadout.plan = {
      ...b.loadout.plan,
      mode: "manual",
      refreshBelow: "",
      onEmpty: true,
    };
    expect(restoreBuild(JSON.parse(JSON.stringify(b)))).toEqual(b);
    // broken parts get defaults; the secondary has one mod slot, the weapon slot
    const r = restoreLoadout({
      secondary: {
        use: "yes",
        weaponId: 5,
        tier: 99,
        mods: [{ slot: "helmet", code: "1" }],
      },
      melee: { use: true, weaponId: "x", star: -3 },
      plan: { mode: "other", openShots: 2, untilStatus: "no" },
    });
    expect(r.secondary).toMatchObject({ use: false, weaponId: null, tier: 9 });
    expect(r.secondary.mods).toEqual(secondaryModSlot());
    expect(r.melee).toEqual({
      use: true,
      weaponId: "x",
      tier: 5,
      star: 1,
      // the melee kill switch (added later): off
      kill: false,
      lightTime: "",
      heavyTime: "",
    });
    expect(r.plan).toMatchObject({
      mode: "auto",
      openShots: "2",
      untilStatus: true,
    });
  });

  it("adds the secondary weapon, its mod and the melee weapon to the inventory", () => {
    const b = defaultBuild();
    b.loadout.secondary.weaponId = "13521401";
    b.loadout.secondary.mods[0].code = "2400059";
    b.loadout.melee.weaponId = "13931301";
    expect(buildItems(b)).toEqual([
      { kind: "weapon", weaponId: "13521401", tier: 5, star: 1 },
      { kind: "melee", weaponId: "13931301", tier: 5, star: 1 },
      { kind: "mod", code: "2400059", level: 17, shiny: false },
    ]);
    expect(isEmptyBuild(b)).toBe(false);
    const melee = {
      kind: "melee" as const,
      weaponId: "13931301",
      tier: 5,
      star: 1,
    };
    expect(inventoryKey(melee)).toBe("melee:13931301:5:1");
    const r = addInventoryItem([], melee, counter());
    const store = new Map<string, string>();
    const kv = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    saveInventory(kv, r.list);
    expect(loadInventory(kv)).toEqual(r.list);
  });
});

describe("saved builds", () => {
  it("makes names unique", () => {
    expect(uniqueName("A", [])).toBe("A");
    expect(uniqueName(" A ", ["A"])).toBe("A (2)");
    expect(uniqueName("A", ["A", "A (2)"])).toBe("A (3)");
    expect(uniqueName("A (2)", ["A", "A (2)"])).toBe("A (3)");
    expect(uniqueName("  ", [])).toBe("Build");
  });

  it("adds, updates, renames, duplicates and removes", () => {
    const id = counter();
    const b = sample();
    let r = addBuild([], "Burn", b, 1000, id);
    expect(r.id).toBe("id1");
    expect(r.list).toEqual([
      { id: "id1", name: "Burn", updatedAt: 1000, build: b },
    ]);
    expect(r.list[0].build).not.toBe(b); // a copy

    r = addBuild(r.list, "Burn", defaultBuild(), 2000, id);
    expect(r.list.map((x) => x.name)).toEqual(["Burn", "Burn (2)"]);

    // update: new content, same name unless one is given
    const changed = cloneBuild(b);
    changed.star = 6;
    let list = updateBuild(r.list, "id1", changed, undefined, 3000);
    expect(list[0]).toMatchObject({ id: "id1", name: "Burn", updatedAt: 3000 });
    expect(list[0].build.star).toBe(6);
    list = updateBuild(list, "id1", changed, "Burn (2)", 4000);
    expect(list[0].name).toBe("Burn (3)"); // the other build has this name
    list = updateBuild(list, "id1", changed, "Boss", 4000);
    expect(list[0].name).toBe("Boss");
    expect(updateBuild(list, "nope", changed)).toEqual(list);

    list = renameBuild(list, "id2", "Empty");
    expect(list.map((x) => x.name)).toEqual(["Boss", "Empty"]);
    expect(renameBuild(list, "id2", "  ")).toBe(list);
    expect(renameBuild(list, "id2", "Empty")[1].name).toBe("Empty"); // its own name is free

    const d = duplicateBuild(list, "id1", 5000, id);
    expect(d.id).toBe("id3");
    expect(d.list.map((x) => x.name)).toEqual(["Boss", "Boss (2)", "Empty"]);
    expect(d.list[1].build).toEqual(d.list[0].build);
    expect(d.list[1].build).not.toBe(d.list[0].build);
    expect(duplicateBuild(list, "nope").id).toBeNull();

    expect(removeBuild(d.list, "id1").map((x) => x.id)).toEqual(["id3", "id2"]);
  });
});

describe("inventory", () => {
  it("gives the same key to the same item in the same upgrade state", () => {
    expect(
      inventoryKey({ kind: "weapon", weaponId: "1", tier: 5, star: 2 }),
    ).toBe("weapon:1:5:2");
    expect(
      inventoryKey({ kind: "mod", code: "7", level: 17, shiny: true }),
    ).toBe("mod:7:17:1");
    expect(inventoryKey({ kind: "armor", partId: "9", tier: 4, star: 1 })).toBe(
      "armor:9:4:1",
    );
  });

  it("adds items once and removes them", () => {
    const id = counter();
    let r = addInventoryItem(
      [],
      { kind: "weapon", weaponId: "1", tier: 5, star: 2 },
      id,
    );
    expect(r.added).toBe(true);
    expect(r.list).toEqual([
      { id: "id1", note: "", kind: "weapon", weaponId: "1", tier: 5, star: 2 },
    ]);
    r = addInventoryItem(
      r.list,
      { kind: "weapon", weaponId: "1", tier: 5, star: 2 },
      id,
    );
    expect(r.added).toBe(false);
    expect(r.list).toHaveLength(1);
    // another upgrade state is another item
    r = addInventoryItem(
      r.list,
      { kind: "weapon", weaponId: "1", tier: 5, star: 3 },
      id,
    );
    expect(r.added).toBe(true);
    expect(
      inInventory(r.list, { kind: "weapon", weaponId: "1", tier: 5, star: 3 }),
    ).toBe(true);
    expect(
      inInventory(r.list, { kind: "mod", code: "1", level: 5, shiny: false }),
    ).toBe(false);
    expect(removeInventoryItem(r.list, "id1").map((x) => x.id)).toEqual([
      "id2",
    ]);
  });

  it("takes the items of a build", () => {
    const b = sample();
    expect(buildItems(b)).toEqual([
      { kind: "weapon", weaponId: "13234301", tier: 5, star: 3 },
      { kind: "mod", code: "2400314", level: 12, shiny: false },
      { kind: "mod", code: "2400160", level: 17, shiny: true },
      // the hide crafted into the part belongs to the item
      {
        kind: "armor",
        partId: "21001201",
        tier: 4,
        star: 2,
        hide: "30310119",
      },
    ]);
    const r = addBuildItems([], b, counter());
    expect(r.added).toBe(4);
    expect(addBuildItems(r.list, b).added).toBe(0);
    expect(buildItems(defaultBuild())).toEqual([]);
  });
});

describe("storage", () => {
  it("starts empty", () => {
    const s = memory();
    expect(loadCurrent(s)).toEqual(defaultCurrent());
    expect(loadBuilds(s)).toEqual([]);
    expect(loadInventory(s)).toEqual([]);
  });

  it("keeps the current state, the builds and the inventory", () => {
    const s = memory();
    const b = sample();
    const builds = addBuild([], "Burn", b, 1000, counter()).list;
    const inventory = addBuildItems([], b, counter()).list;
    inventory[0].note = "my best";
    saveCurrent(s, {
      build: b,
      name: "Burn",
      activeId: "id1",
      compare: COMPARE_SNAPSHOT,
      snapshot: { name: "Burn", build: defaultBuild() },
    });
    saveBuilds(s, builds);
    saveInventory(s, inventory);
    expect([...s.data.keys()].sort()).toEqual([
      STORAGE_KEYS.builds,
      STORAGE_KEYS.current,
      STORAGE_KEYS.inventory,
    ]);
    const cur = loadCurrent(s);
    expect(cur.build).toEqual(b);
    expect(cur).toMatchObject({
      name: "Burn",
      activeId: "id1",
      compare: "snapshot",
    });
    expect(cur.snapshot?.build).toEqual(defaultBuild());
    expect(loadBuilds(s)).toEqual(builds);
    expect(loadInventory(s)).toEqual(inventory);
  });

  it("drops broken entries", () => {
    const s = memory({
      [STORAGE_KEYS.current]: "{not json",
      [STORAGE_KEYS.builds]: JSON.stringify([
        { id: "a", name: "A", updatedAt: 1, build: defaultBuild() },
        { id: "a", name: "", build: {} }, // same id, no name
        { id: "b", name: "no build" },
        7,
      ]),
      [STORAGE_KEYS.inventory]: JSON.stringify([
        { id: "x", kind: "mod", code: "1", level: 99, shiny: 1 },
        { id: "y", kind: "car" },
        { kind: "armor", partId: "2" },
        null,
      ]),
    });
    expect(loadCurrent(s)).toEqual(defaultCurrent());
    const builds = loadBuilds(s);
    expect(builds).toHaveLength(2);
    expect(builds[0]).toMatchObject({ id: "a", name: "A" });
    expect(builds[1].id).not.toBe("a");
    expect(builds[1].name).toBe("Build");
    const inv = loadInventory(s);
    expect(inv).toHaveLength(2);
    expect(inv[0]).toEqual({
      id: "x",
      note: "",
      kind: "mod",
      code: "1",
      level: 17,
      shiny: true,
    });
    expect(inv[1]).toMatchObject({
      kind: "armor",
      partId: "2",
      tier: 5,
      star: 1,
    });
    expect(inv[1].id).toBeTruthy();
  });

  it("forgets a comparison with a missing snapshot", () => {
    const s = memory({
      [STORAGE_KEYS.current]: JSON.stringify({
        build: defaultBuild(),
        compare: COMPARE_SNAPSHOT,
      }),
    });
    expect(loadCurrent(s).compare).toBeNull();
  });
});

describe("migration of the older settings", () => {
  // what the app wrote before builds existed
  const calculator = JSON.stringify({
    weaponId: "13234301",
    tier: 4,
    star: 2,
    bonuses: { weaponDmg: "10", critRate: "5", distance: "20", trigger: "" },
    mods: [
      {
        slot: "weapon",
        code: "2400314",
        level: 15,
        shiny: true,
        effects: { "sub0:0": { on: false, stacks: 0, uptime: 1 } },
        custom: [{ bucket: "weaponDmg", value: "3" }],
      },
    ],
  });
  const armor = JSON.stringify({
    slots: [
      { slot: "helmet", id: "21001201", tier: 5, star: 1 },
      { slot: "top", id: "22001201", tier: 3, star: 4 },
    ],
    effects: { "set:1012:1:0": { on: true, stacks: 0, uptime: 0.5 } },
    custom: { "set:1012:4": [{ bucket: "critDmg", value: "7" }] },
  });

  it("builds one build from both keys", () => {
    const b = migrateLegacy(calculator, armor)!;
    expect(b).toMatchObject({ weaponId: "13234301", tier: 4, star: 2 });
    // bonuses that the old version did not have yet get their defaults
    expect(b.bonuses).toEqual({
      ...DEFAULT_BONUSES,
      weaponDmg: "10",
      critRate: "5",
    });
    // the distance of the falloff is the distance of the combat scenario now
    expect(b.scenario.distance).toBe("20");
    expect(b.mods[0]).toEqual({
      slot: "weapon",
      code: "2400314",
      level: 15,
      shiny: true,
      effects: { "sub0:0": { on: false, stacks: 0, uptime: 1 } },
      custom: [{ bucket: "weaponDmg", value: "3" }],
    });
    expect(b.mods.slice(1).every((m) => m.code === null)).toBe(true);
    expect(b.armor.slots.find((x) => x.slot === "top")).toEqual({
      slot: "top",
      id: "22001201",
      tier: 3,
      star: 4,
      hide: null, // older settings have no hide
    });
    expect(b.armor.effects["set:1012:1:0"].uptime).toBe(0.5);
    expect(b.armor.custom["set:1012:4"]).toEqual([
      { bucket: "critDmg", value: "7" },
    ]);
  });

  it("works with one key only, and with none", () => {
    expect(
      migrateLegacy(calculator, null)!.armor.slots.every((x) => !x.id),
    ).toBe(true);
    const onlyArmor = migrateLegacy(null, armor)!;
    expect(onlyArmor.weaponId).toBeNull();
    expect(onlyArmor.armor.slots[0].id).toBe("21001201");
    expect(migrateLegacy(null, null)).toBeNull();
    expect(migrateLegacy("{broken", "[]")).toBeNull();
  });

  it("is used when the new key does not exist, and does not change the old keys", () => {
    const s = memory({
      [STORAGE_KEYS.legacyCalculator]: calculator,
      [STORAGE_KEYS.legacyArmor]: armor,
    });
    const cur = loadCurrent(s);
    expect(cur.build.weaponId).toBe("13234301");
    expect(cur.build.armor.slots[0].id).toBe("21001201");
    expect(cur).toMatchObject({
      activeId: null,
      compare: null,
      snapshot: null,
      name: "",
    });
    expect(s.data.get(STORAGE_KEYS.legacyCalculator)).toBe(calculator);
    expect(s.data.get(STORAGE_KEYS.legacyArmor)).toBe(armor);

    // after the first save the new key wins
    cur.build.star = 6;
    saveCurrent(s, cur);
    expect(loadCurrent(s).build.star).toBe(6);
  });
});

describe("export and import", () => {
  const b = sample();
  const builds = addBuild([], "Burn", b, 1000, counter()).list;
  const inventory = addBuildItems([], b, counter()).list;

  it("round-trips builds and inventory", () => {
    const text = exportJson(builds, inventory, new Date(0));
    const file = JSON.parse(text) as Record<string, unknown>;
    expect(file).toMatchObject({
      format: "once-human-tools",
      version: 1,
      exportedAt: "1970-01-01T00:00:00.000Z",
    });
    const back = parseImport(text);
    expect(back.builds).toEqual(builds);
    expect(back.inventory).toEqual(inventory);
  });

  it("rejects other files", () => {
    const code = (text: string) => {
      try {
        parseImport(text);
      } catch (e) {
        return e instanceof ImportError ? e.code : "other";
      }
      return "ok";
    };
    expect(code("hello")).toBe("not-json");
    expect(code("[]")).toBe("wrong-format");
    expect(code(JSON.stringify({ format: "x", version: 1 }))).toBe(
      "wrong-format",
    );
    expect(
      code(JSON.stringify({ format: "once-human-tools", version: 2 })),
    ).toBe("newer-version");
    expect(
      code(JSON.stringify({ format: "once-human-tools", version: 1 })),
    ).toBe("ok");
  });

  it("adds to the own lists and overwrites nothing", () => {
    const imported = parseImport(exportJson(builds, inventory));
    // the same data again: nothing new
    let r = mergeImport(builds, inventory, imported, counter());
    expect(r).toMatchObject({ addedBuilds: 0, addedItems: 0 });
    expect(r.builds).toBe(builds);
    expect(r.inventory).toBe(inventory);

    // an own build with the same name but other content stays; the imported one gets a new name
    const own = updateBuild(builds, builds[0].id, defaultBuild());
    r = mergeImport(own, [], imported, counter());
    expect(r.addedBuilds).toBe(1);
    expect(r.builds.map((x) => x.name)).toEqual(["Burn", "Burn (2)"]);
    expect(r.builds[0].build).toEqual(defaultBuild());
    expect(r.builds[1].build).toEqual(b);
    expect(r.builds[1].id).not.toBe(builds[0].id);
    expect(r.addedItems).toBe(4);
    expect(new Set(r.inventory.map((x) => x.id)).size).toBe(4);
  });
});
