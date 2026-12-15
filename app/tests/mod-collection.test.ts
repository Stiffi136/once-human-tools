/**
 * The mod collection (arrangement of the quick add view) and the mods of the inventory.
 * The data tests are skipped without game files (gamefiles/json).
 */
import { describe, expect, it } from "vitest";
import { BuffEvaluator } from "../src/lib/buff-effects";
import {
  loadInventory,
  saveInventory,
  type InventoryItem,
  type KeyValueStore,
} from "../src/lib/builds";
import { collectIconNames, iconKey } from "../src/lib/icons";
import { loadKeywords } from "../src/lib/keywords";
import {
  buildModCollection,
  gameTileOrder,
  loadModCollection,
  ownedMods,
  setOwnedMod,
  type ModCollection,
} from "../src/lib/mod-collection";
import { loadMods, type Mod, type ModData } from "../src/lib/mods";
import {
  quickAddTabs,
  typedLevel,
} from "../src/components/calculator/mod-quickadd-view";
import {
  modContext,
  type ModContext,
} from "../src/components/calculator/mod-view";
import type { Value } from "../src/lib/bindict";
import { getTable, haveGameData, languageTranslator } from "./game-tables";

type Table = Record<string, Record<string, Value>>;

const mod = (
  code: number,
  slot: Mod["slot"],
  mainEntry: number,
  genre = 0,
): Mod => ({
  code: String(code),
  name: `m${code}`,
  slot,
  applyRange: 0,
  genre,
  frame: 0,
  frameName: "",
  icon: "",
  itemNo: 0,
  mainEntry,
  shinyCode: String(code + 10000),
  shinyBuffId: 0,
});

/** Ids "id1", "id2", … */
function counter() {
  let n = 0;
  return () => `id${++n}`;
}

const shape = (c: ModCollection) =>
  c.tabs.map((t) => [
    t.slot,
    t.sections.map((s) => [s.genre, s.groups.map((g) => [g.entry, g.codes])]),
  ]);

describe("mod collection: the arrangement", () => {
  const mods = [
    mod(5, "helmet", 911),
    mod(3, "helmet", 912),
    mod(1, "helmet", 911),
    mod(9, "mask", 961),
    mod(7, "weapon", 1020, 302),
    mod(8, "weapon", 1010, 301),
    mod(6, "weapon", 1011, 301),
  ];

  it("derives tabs, groups and tiles from the mods when the order tables are missing", () => {
    const c = buildModCollection(mods);
    expect(c.derived).toEqual(["tabs", "armorGroups", "weaponGroups", "tiles"]);
    expect(shape(c)).toEqual([
      [
        "weapon",
        [
          [
            301,
            [
              [1010, ["8"]],
              [1011, ["6"]],
            ],
          ],
          [302, [[1020, ["7"]]]],
        ],
      ],
      [
        "helmet",
        [
          [
            0,
            [
              [911, ["1", "5"]],
              [912, ["3"]],
            ],
          ],
        ],
      ],
      ["mask", [[0, [[961, ["9"]]]]]],
    ]);
  });

  it("takes the order of the tabs, groups and tiles from the tables", () => {
    const tables = {
      tabs: {
        equip_mod_v2_ui_gear_all: { tab_id_list: [4422027, 4422021] },
        equip_mod_v2_ui_weapon_genre: { tab_id_list: [4421302, 4421301] },
      } as Table,
      armorGroups: { "21": { entry_no: [912, 911] } } as Table,
      weaponGroups: { "301": { entry_no: [1011, 1010] } } as Table,
      // normal and shiny codes, and a code that is no mod (any more)
      tiles: { "911": { mod_codes: [5, 1, 10005, 77] } } as Table,
    };
    const c = buildModCollection(mods, tables);
    expect(c.derived).toEqual([]);
    expect(c.tabs.map((t) => t.slot)).toEqual(["weapon", "mask", "helmet"]);
    expect(c.tabs[0].sections.map((s) => s.genre)).toEqual([302, 301]);
    expect(c.tabs[0].sections[1].groups.map((g) => g.entry)).toEqual([
      1011, 1010,
    ]);
    expect(c.tabs[2].sections[0].groups).toEqual([
      { entry: 912, codes: ["3"] },
      { entry: 911, codes: ["5", "1"] },
    ]);
  });

  it("appends what a table does not name", () => {
    const c = buildModCollection(mods, {
      armorGroups: { "21": { entry_no: [912] } } as Table,
      tiles: { "911": { mod_codes: [5] } } as Table,
    });
    expect(c.tabs[1].sections[0].groups).toEqual([
      { entry: 912, codes: ["3"] },
      { entry: 911, codes: ["5", "1"] },
    ]);
  });
});

describe("mods of the inventory", () => {
  const start = (): InventoryItem[] => [
    { id: "w", note: "", kind: "weapon", weaponId: "1", tier: 5, star: 1 },
    { id: "a", note: "old", kind: "mod", code: "7", level: 10, shiny: true },
    { id: "b", note: "best", kind: "mod", code: "7", level: 12, shiny: false },
    { id: "c", note: "", kind: "mod", code: "8", level: 12, shiny: false },
    { id: "d", note: "", kind: "mod", code: "8", level: 12, shiny: true },
  ];

  it("a mod counts with its best copy: the highest level, shiny first", () => {
    const o = ownedMods(start());
    expect(o.get("7")).toEqual({ id: "b", level: 12, shiny: false, copies: 2 });
    expect(o.get("8")).toEqual({ id: "d", level: 12, shiny: true, copies: 2 });
    expect(o.has("9")).toBe(false);
  });

  it("sets the level and the shine of the best copy and removes the other copies", () => {
    const list = setOwnedMod(start(), "7", { level: 14, shiny: true });
    expect(list.map((x) => x.id)).toEqual(["w", "b", "c", "d"]);
    expect(list[1]).toEqual({
      id: "b",
      note: "best",
      kind: "mod",
      code: "7",
      level: 14,
      shiny: true,
    });
    // a lower level than before: still one entry, with the level that was set
    expect(
      ownedMods(setOwnedMod(start(), "7", { level: 3, shiny: false })).get("7"),
    ).toEqual({ id: "b", level: 3, shiny: false, copies: 1 });
  });

  it("adds a mod that is not there and removes a mod", () => {
    const added = setOwnedMod(
      start(),
      "9",
      { level: 1, shiny: false },
      counter(),
    );
    expect(added[added.length - 1]).toEqual({
      id: "id1",
      note: "",
      kind: "mod",
      code: "9",
      level: 1,
      shiny: false,
    });
    const removed = setOwnedMod(added, "8", null);
    expect(removed.map((x) => x.id)).toEqual(["w", "a", "b", "id1"]);
    // nothing to remove: the same list
    expect(setOwnedMod(removed, "8", null)).toBe(removed);
  });

  it("is kept in oh-inventory-v1 as mod items", () => {
    const data = new Map<string, string>();
    const kv: KeyValueStore = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
    };
    const list = setOwnedMod(
      setOwnedMod([], "2400037", { level: 13, shiny: false }, counter()),
      "2400138",
      { level: 8, shiny: true },
      counter(),
    );
    saveInventory(kv, list);
    expect(JSON.parse(data.get("oh-inventory-v1")!)).toEqual([
      {
        id: "id1",
        note: "",
        kind: "mod",
        code: "2400037",
        level: 13,
        shiny: false,
      },
      {
        id: "id2",
        note: "",
        kind: "mod",
        code: "2400138",
        level: 8,
        shiny: true,
      },
    ]);
    expect(ownedMods(loadInventory(kv)).get("2400138")).toEqual({
      id: "id2",
      level: 8,
      shiny: true,
      copies: 1,
    });
  });

  it("sorts the tiles as the game does: shiny, quality, level, code; then the others", () => {
    const quality = (l: number) => (l >= 9 ? 5 : l >= 7 ? 4 : 1);
    const owned = ownedMods([
      { id: "1", note: "", kind: "mod", code: "12", level: 8, shiny: false },
      { id: "2", note: "", kind: "mod", code: "13", level: 10, shiny: false },
      { id: "3", note: "", kind: "mod", code: "14", level: 13, shiny: false },
      { id: "4", note: "", kind: "mod", code: "15", level: 10, shiny: false },
      { id: "5", note: "", kind: "mod", code: "16", level: 2, shiny: true },
    ]);
    expect(
      gameTileOrder(["10", "11", "12", "13", "14", "15", "16"], owned, quality),
    ).toEqual(["16", "14", "13", "15", "12", "10", "11"]);
  });

  it("reads typed digits as a level", () => {
    expect(typedLevel("", "1", 17)).toEqual({ digits: "1", level: 1 });
    expect(typedLevel("1", "3", 17)).toEqual({ digits: "13", level: 13 });
    expect(typedLevel("1", "0", 17)).toEqual({ digits: "10", level: 10 });
    expect(typedLevel("1", "9", 17)).toEqual({ digits: "9", level: 9 });
    expect(typedLevel("13", "5", 17)).toEqual({ digits: "5", level: 5 });
    expect(typedLevel("", "0", 17)).toEqual({ digits: "", level: 0 });
  });
});

describe.skipIf(!haveGameData)("mod collection of the game data", () => {
  let data: ModData;
  let ctx: ModContext;
  let collection: ModCollection;

  it("loads", async () => {
    const [mods, keywords] = await Promise.all([
      loadMods(getTable),
      loadKeywords(getTable),
    ]);
    data = mods;
    ctx = modContext(
      mods,
      new BuffEvaluator(getTable),
      languageTranslator("en"),
      keywords,
    );
    collection = await loadModCollection(getTable, mods.mods);
    expect(collection.derived).toEqual([]);
  });

  it("the tabs are the game's: weapon, helmet, top, bottoms, shoes, gloves, mask", () => {
    expect(collection.tabs.map((t) => t.slot)).toEqual([
      "weapon",
      "helmet",
      "top",
      "bottoms",
      "shoes",
      "gloves",
      "mask",
    ]);
    expect(collection.tabs[0].sections.map((s) => s.genre)).toEqual([
      301, 302, 303, 304, 305, 306, 307, 311, 312,
    ]);
  });

  it("every mod is one tile", () => {
    const codes = collection.tabs.flatMap((t) =>
      t.sections.flatMap((s) => s.groups.flatMap((g) => g.codes)),
    );
    expect(codes.length).toBe(data.mods.length);
    expect(new Set(codes).size).toBe(codes.length);
    expect([...codes].sort()).toEqual(data.mods.map((m) => m.code).sort());
  });

  it("the sort tables are the mod list in another shape: the derived arrangement is the same", () => {
    const derived = buildModCollection(data.mods);
    expect(derived.derived.length).toBe(4);
    expect(shape(derived)).toEqual(shape(collection));
  });

  it("helmet: Precise Strike and Deviation Expert first, 11 tiles each, General first", () => {
    const tabs = quickAddTabs(ctx, collection, []);
    const helmet = tabs.find((t) => t.slot === "helmet")!;
    expect(helmet.sections.length).toBe(1);
    const groups = helmet.sections[0].groups;
    expect(groups.length).toBe(10);
    expect(groups.slice(0, 2).map((g) => [g.entry, g.name])).toEqual([
      [9111, "Precise Strike"],
      [9112, "Deviation Expert"],
    ]);
    expect(groups[0].emblem).toBe("icon_mods_cbt2_jzdj_d.png");
    expect(groups[0].tiles.length).toBe(11);
    expect(
      groups[0].tiles.slice(0, 3).map((x) => [x.code, x.variant, x.icon]),
    ).toEqual([
      ["2400037", "General", "icon_mods_cbt2_shts2.png"],
      ["2400138", "Violent", "icon_mods_cbt2_bl2.png"],
      ["2400239", "Precision", "icon_mods_cbt2_jz2.png"],
    ]);
    expect(groups[0].tiles[0].title).toBe("Precise Strike · General");
    expect(groups[0].tiles.every((x) => x.level === 0 && x.quality === 0)).toBe(
      true,
    );
    expect([helmet.owned, helmet.total]).toEqual([0, 109]);
  });

  it("the weapon tab has a section per keyword with 4 core effects", () => {
    const weapon = quickAddTabs(ctx, collection, [])[0];
    expect(weapon.sections.map((s) => s.label).slice(0, 3)).toEqual([
      "Burn",
      "Power Surge",
      "Frost Vortex",
    ]);
    expect(weapon.sections.every((s) => s.groups.length === 4)).toBe(true);
    expect(weapon.total).toBe(184);
  });

  it("shows the inventory on the tiles and sorts the player's mods first on request", () => {
    let list: InventoryItem[] = [];
    const id = counter();
    list = setOwnedMod(list, "2400239", { level: 13, shiny: false }, id);
    list = setOwnedMod(list, "2400441", { level: 8, shiny: false }, id);
    list = setOwnedMod(list, "2400138", { level: 2, shiny: true }, id);
    const group = (sorted: boolean) =>
      quickAddTabs(ctx, collection, list, {
        order: sorted ? ownedMods(list) : null,
      }).find((t) => t.slot === "helmet")!.sections[0].groups[0];
    const plain = group(false);
    expect(plain.owned).toBe(3);
    expect(
      plain.tiles.slice(0, 5).map((x) => [x.level, x.quality, x.shiny]),
    ).toEqual([
      [0, 0, false],
      [2, 7, true],
      [13, 5, false],
      [0, 0, false],
      [8, 4, false],
    ]);
    expect(
      group(true)
        .tiles.slice(0, 4)
        .map((x) => x.code),
    ).toEqual(["2400138", "2400239", "2400441", "2400037"]);
    // the order is the one of the state it was made of: a new level does not move a tile
    const before = ownedMods(list);
    list = setOwnedMod(list, "2400037", { level: 17, shiny: false }, id);
    const tiles = quickAddTabs(ctx, collection, list, { order: before }).find(
      (t) => t.slot === "helmet",
    )!.sections[0].groups[0].tiles;
    expect(tiles.slice(0, 4).map((x) => [x.code, x.level])).toEqual([
      ["2400138", 2],
      ["2400239", 13],
      ["2400441", 8],
      ["2400037", 17],
    ]);
  });

  it("the group icons and the tile backgrounds are wanted icons", async () => {
    const [mods, modEntries] = (await Promise.all([
      getTable("data/new_mod_property_data"),
      getTable("data/mod_entry_data"),
    ])) as Table[];
    const without = collectIconNames({ mods });
    const wanted = collectIconNames({ mods, modEntries });
    const added = [...wanted].filter((k) => !without.has(k));
    expect(added).toContain(iconKey("icon_mods_cbt2_jzdj_d.png"));
    expect(added).toContain(iconKey("memo_cbt2_module_bg_yellow.png"));
    expect(added).toContain(iconKey("module_img_bg_grade_twinkle.png"));
    // 91 group icons of the 102 core effects, 7 backgrounds
    expect(added.length).toBe(98);
    const emblems = new Set(
      quickAddTabs(ctx, collection, []).flatMap((t) =>
        t.sections.flatMap((s) => s.groups.map((g) => iconKey(g.emblem))),
      ),
    );
    expect(emblems.size).toBe(91);
    for (const k of emblems) expect(wanted.has(k)).toBe(true);
  });
});
