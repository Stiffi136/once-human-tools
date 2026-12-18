/**
 * Knowledge base lists: sorting (numbers, texts, rarity in the game's order), filters, pages and the
 * state in the address (lib/kb/list.ts); with the game data (gamefiles/json) also the lists of the
 * registry: filters, option keys, counts, the filters that are read after the list.
 */
import { describe, expect, it } from "vitest";
import { cleanText } from "../src/lib/text";
import { facetOptionOf } from "../src/lib/kb/format";
import {
  KB_LIST_PARAMS,
  KB_PAGE_SIZE,
  cellSortValue,
  defaultListState,
  facetCounts,
  filterRows,
  firstDir,
  isFiltered,
  listQuery,
  matchesSearch,
  pageCount,
  pageRows,
  pagerItems,
  parseListQuery,
  sortByValue,
  sortKeysOf,
  sortRows,
  sortedOptions,
  toggleFilter,
  toggleSort,
  type KbListState,
} from "../src/lib/kb/list";
import { KB_REGISTRY } from "../src/lib/kb/registry";
import {
  KbResolver,
  hasMarkup,
  type KbListRow,
  type KbListView,
  type KbShown,
} from "../src/lib/kb/resolve";
import { KB_KINDS } from "../src/lib/kb/types";
import { nodeSource } from "../scripts/kb/node-source";
import { haveGameData } from "./game-tables";

// ---------------------------------------------------------------- a small list by hand

const num = (n: number | null, text?: string): KbShown | null =>
  n === null ? null : { text: text ?? String(n), num: n };
const txt = (s: string | null): KbShown | null =>
  s === null ? null : { text: s };

/** A row: name, rarity, type (text), attack (number), slot (a UI label with an order). */
function row(
  id: string,
  name: string,
  quality: number,
  type: string | null,
  attack: number | null,
  facets: string[][],
): KbListRow {
  return {
    kind: "weapon",
    id,
    name,
    type: null,
    icons: [],
    iconStyle: "plain",
    quality,
    qualityScale: "item",
    cells: [
      txt(type),
      num(attack, attack === null ? undefined : attack.toLocaleString("en")),
    ],
    facets,
  };
}

/** Rows in the order of their names, as `KbResolver.list` gives them. */
const rows: KbListRow[] = [
  row("7", "Alpha", 2, "Pistol", 99, [["pistol"], ["2"], ["burn"]]),
  row("10", "Bravo", 4, "Shotgun", 1000, [["shotgun"], ["4"], []]),
  row("9", "Charlie", 1, "Pistol", 250, [["pistol"], ["1"], ["burn", "frost"]]),
  row("100", "Delta", 4, null, null, [[], ["4"], ["frost"]]),
  row("8", "Echo", 3, "Sniper Rifle", 1848, [["sniper"], ["3"], []]),
  row("x-2", "Foxtrot", 4, "Shotgun", 250, [["shotgun"], ["4"], ["burn"]]),
];
const option = (key: string, text: string, order?: number) => ({
  key,
  label: { text },
  order,
  count: 0,
});
const view: KbListView = {
  kind: "weapon",
  columns: ["type", "attack"],
  numeric: [false, true],
  rarity: true,
  facets: [
    {
      id: "type",
      options: [
        option("shotgun", "Shotgun"),
        option("pistol", "Pistol"),
        option("sniper", "Sniper Rifle"),
      ],
    },
    {
      id: "rarity",
      options: [
        option("4", "Legendary", 4),
        option("1", "Fine", 1),
        option("3", "Epic", 3),
        option("2", "Rare", 2),
      ],
    },
    {
      id: "keyword",
      options: [option("burn", "Burn"), option("frost", "Frost Vortex")],
    },
  ],
  rows,
};
for (const f of view.facets)
  for (const o of f.options)
    o.count = rows.filter((r) =>
      r.facets[view.facets.indexOf(f)].includes(o.key),
    ).length;

const names = (xs: KbListRow[]) => xs.map((r) => r.name).join(" ");
const state = (s: Partial<KbListState>): KbListState => ({
  ...defaultListState(),
  ...s,
});

describe("kb list: sorting", () => {
  it("sorts numbers by size, not as texts", () => {
    const xs = [1000, 99, 250, 1848, 5];
    expect(sortByValue(xs, (x) => x, "asc", "en")).toEqual([
      5, 99, 250, 1000, 1848,
    ]);
    expect(sortByValue(xs, (x) => x, "desc", "en")).toEqual([
      1848, 1000, 250, 99, 5,
    ]);
    // the shown texts ("1,000", "99") would sort wrongly: the cell's number counts
    expect(cellSortValue({ text: "1,000", num: 1000 })).toBe(1000);
    expect(cellSortValue({ text: "15 %", num: 0.15 })).toBe(0.15);
    expect(cellSortValue({ text: "Pistol" })).toBe("Pistol");
    expect(cellSortValue(null)).toBeNull();
    // a UI label with an order (KbFieldDef.sort): the order, not the text
    expect(
      cellSortValue({ text: "slot.helmet", enumKey: "slot.helmet", num: 1 }),
    ).toBe(1);
  });

  it("puts rows without a value last in both directions", () => {
    const xs: (number | null)[] = [3, null, 1, null, 2];
    expect(sortByValue(xs, (x) => x, "asc", "en")).toEqual([
      1,
      2,
      3,
      null,
      null,
    ]);
    expect(sortByValue(xs, (x) => x, "desc", "en")).toEqual([
      3,
      2,
      1,
      null,
      null,
    ]);
  });

  it("sorts texts by the language, digits as numbers, a number before a text", () => {
    const xs = ["Tier 10", "tier 2", "Äpfel", "Zebra", "apple"];
    expect(sortByValue(xs, (x) => x, "asc", "de")).toEqual([
      "Äpfel",
      "apple",
      "tier 2",
      "Tier 10",
      "Zebra",
    ]);
    expect(sortByValue(xs, (x) => x, "desc", "de")[0]).toBe("Zebra");
    expect(
      sortByValue(
        [5, "permanent", 2, "b"] as (number | string)[],
        (x) => x,
        "asc",
        "en",
      ),
    ).toEqual([2, 5, "b", "permanent"]);
  });

  it("keeps the order of equal rows (also in descending order)", () => {
    const xs = [
      { n: "a", v: 1 },
      { n: "b", v: 2 },
      { n: "c", v: 1 },
      { n: "d", v: 2 },
    ];
    const order = (dir: "asc" | "desc") =>
      sortByValue(xs, (x) => x.v, dir, "en")
        .map((x) => x.n)
        .join("");
    expect(order("asc")).toBe("acbd");
    expect(order("desc")).toBe("bdac");
  });

  it("sorts a list by a number column", () => {
    expect(names(sortRows(view, rows, "attack", "desc", "en"))).toBe(
      "Echo Bravo Charlie Foxtrot Alpha Delta",
    );
    expect(names(sortRows(view, rows, "attack", "asc", "en"))).toBe(
      "Alpha Charlie Foxtrot Bravo Echo Delta",
    );
  });

  it("sorts a list by a text column, by the name and by the id", () => {
    expect(names(sortRows(view, rows, "type", "asc", "en"))).toBe(
      "Alpha Charlie Bravo Foxtrot Echo Delta",
    );
    expect(names(sortRows(view, rows, "name", "asc", "en"))).toBe(
      "Alpha Bravo Charlie Delta Echo Foxtrot",
    );
    expect(names(sortRows(view, rows, "name", "desc", "en"))).toBe(
      "Foxtrot Echo Delta Charlie Bravo Alpha",
    );
    // ids: numbers by size ("9" before "10" before "100"), then texts
    expect(sortRows(view, rows, "id", "asc", "en").map((r) => r.id)).toEqual([
      "7",
      "8",
      "9",
      "10",
      "100",
      "x-2",
    ]);
    // an unknown key: no value, the order of the names stays
    expect(names(sortRows(view, rows, "nope", "desc", "en"))).toBe(names(rows));
  });

  it("sorts the rarity in the game's order (the quality number), equal rarities by name", () => {
    expect(names(sortRows(view, rows, "rarity", "desc", "en"))).toBe(
      "Bravo Delta Foxtrot Echo Alpha Charlie",
    );
    expect(names(sortRows(view, rows, "rarity", "asc", "en"))).toBe(
      "Charlie Alpha Echo Bravo Delta Foxtrot",
    );
  });

  it("translates UI labels before it sorts them", () => {
    const cells = [
      { text: "food.food", enumKey: "food.food" },
      { text: "food.drink", enumKey: "food.drink" },
    ];
    const label = (s: KbShown) =>
      ({ "food.food": "Essen", "food.drink": "Getränk" })[s.enumKey!] ?? s.text;
    expect(
      sortByValue(cells, (c) => cellSortValue(c, label), "asc", "de").map(
        (c) => c.enumKey,
      ),
    ).toEqual(["food.food", "food.drink"]);
    expect(
      sortByValue(cells, (c) => cellSortValue(c), "asc", "de").map(
        (c) => c.enumKey,
      ),
    ).toEqual(["food.drink", "food.food"]);
  });

  it("knows the sort keys and the first direction of a column", () => {
    expect(sortKeysOf(view)).toEqual([
      "name",
      "rarity",
      "type",
      "attack",
      "id",
    ]);
    expect(sortKeysOf({ columns: ["slot"], rarity: false })).toEqual([
      "name",
      "slot",
      "id",
    ]);
    expect(firstDir(view, "attack")).toBe("desc");
    expect(firstDir(view, "rarity")).toBe("desc");
    expect(firstDir(view, "type")).toBe("asc");
    expect(firstDir(view, "name")).toBe("asc");
    const a = toggleSort(view, state({ page: 3 }), "attack");
    expect([a.sort, a.dir, a.page]).toEqual(["attack", "desc", 1]);
    expect(toggleSort(view, a, "attack").dir).toBe("asc");
    expect(toggleSort(view, toggleSort(view, a, "attack"), "attack").dir).toBe(
      "desc",
    );
    expect(toggleSort(view, a, "type").dir).toBe("asc");
  });
});

describe("kb list: filters", () => {
  it("searches the name and the id, every word", () => {
    expect(matchesSearch(rows[0], "alp")).toBe(true);
    expect(matchesSearch(rows[0], "ALPHA 7")).toBe(true);
    expect(matchesSearch(rows[0], "alpha 8")).toBe(false);
    expect(matchesSearch(rows[5], "x-2")).toBe(true);
    expect(names(filterRows(view, { q: " a ", filters: {} }))).toBe(
      "Alpha Bravo Charlie Delta",
    );
    expect(filterRows(view, { q: "", filters: {} })).toBe(rows);
  });

  it("combines filters: any option of one filter, all filters", () => {
    expect(names(filterRows(view, { q: "", filters: { rarity: ["4"] } }))).toBe(
      "Bravo Delta Foxtrot",
    );
    expect(
      names(filterRows(view, { q: "", filters: { rarity: ["4", "3"] } })),
    ).toBe("Bravo Delta Echo Foxtrot");
    expect(
      names(
        filterRows(view, {
          q: "",
          filters: { rarity: ["4"], type: ["shotgun"] },
        }),
      ),
    ).toBe("Bravo Foxtrot");
    expect(
      names(
        filterRows(view, {
          q: "fox",
          filters: { rarity: ["4"], type: ["shotgun"] },
        }),
      ),
    ).toBe("Foxtrot");
    // a row with several options of a filter matches each of them
    expect(
      names(filterRows(view, { q: "", filters: { keyword: ["frost"] } })),
    ).toBe("Charlie Delta");
    expect(
      names(
        filterRows(view, { q: "", filters: { keyword: ["burn", "frost"] } }),
      ),
    ).toBe("Alpha Charlie Delta Foxtrot");
    // a filter the list does not have, and an empty choice, change nothing
    expect(
      filterRows(view, { q: "", filters: { nope: ["x"], type: [] } }),
    ).toBe(rows);
    expect(filterRows(view, { q: "", filters: { type: ["nope"] } })).toEqual(
      [],
    );
  });

  it("counts the rows of each option with the other filters applied", () => {
    const all = facetCounts(view, { q: "", filters: {} });
    expect(all.rarity).toEqual({ "4": 3, "1": 1, "3": 1, "2": 1 });
    expect(all.type).toEqual({ shotgun: 2, pistol: 2, sniper: 1 });
    expect(all.keyword).toEqual({ burn: 3, frost: 2 });
    const c = facetCounts(view, { q: "", filters: { rarity: ["4"] } });
    // the own choice does not narrow the options of a filter
    expect(c.rarity).toEqual({ "4": 3, "1": 1, "3": 1, "2": 1 });
    expect(c.type).toEqual({ shotgun: 2, pistol: 0, sniper: 0 });
    expect(c.keyword).toEqual({ burn: 1, frost: 1 });
    const d = facetCounts(view, {
      q: "o",
      filters: { rarity: ["4"], type: ["shotgun"] },
    });
    expect(d.rarity).toEqual({ "4": 2, "1": 0, "3": 0, "2": 0 });
    expect(d.type).toEqual({ shotgun: 2, pistol: 0, sniper: 0 });
  });

  it("orders the options: the game's order first, then the text", () => {
    expect(sortedOptions(view.facets[1], "en").map((o) => o.key)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
    expect(
      sortedOptions(view.facets[0], "en").map((o) => o.label.text),
    ).toEqual(["Pistol", "Shotgun", "Sniper Rifle"]);
    const label = (s: KbShown) => ({ Pistol: "Z" })[s.text] ?? s.text;
    expect(
      sortedOptions(view.facets[0], "en", label).map((o) => o.key),
    ).toEqual(["shotgun", "sniper", "pistol"]);
  });

  it("switches options on and off and goes back to page 1", () => {
    let s = state({ page: 4 });
    s = toggleFilter(s, "rarity", "4");
    expect(s.filters).toEqual({ rarity: ["4"] });
    expect(s.page).toBe(1);
    s = toggleFilter(s, "rarity", "3");
    s = toggleFilter(s, "type", "pistol");
    expect(s.filters).toEqual({ rarity: ["4", "3"], type: ["pistol"] });
    expect(isFiltered(s)).toBe(true);
    s = toggleFilter(
      toggleFilter(toggleFilter(s, "rarity", "4"), "rarity", "3"),
      "type",
      "pistol",
    );
    expect(s.filters).toEqual({});
    expect(isFiltered(s)).toBe(false);
    expect(isFiltered(state({ q: "  " }))).toBe(false);
    expect(isFiltered(state({ q: "a" }))).toBe(true);
  });
});

describe("kb list: pages", () => {
  it("cuts pages", () => {
    const xs = Array.from({ length: 250 }, (_, i) => i);
    expect(KB_PAGE_SIZE).toBe(100);
    expect(pageCount(0)).toBe(1);
    expect(pageCount(100)).toBe(1);
    expect(pageCount(101)).toBe(2);
    expect(pageCount(250)).toBe(3);
    expect(pageRows(xs, 1)).toHaveLength(100);
    expect(pageRows(xs, 3)).toEqual(xs.slice(200));
    // past the end: the last page; below 1: the first
    expect(pageRows(xs, 9)).toEqual(xs.slice(200));
    expect(pageRows(xs, 0)[0]).toBe(0);
  });

  it("names the pages of the pager", () => {
    expect(pagerItems(1, 1)).toEqual([1]);
    expect(pagerItems(1, 3)).toEqual([1, 2, 3]);
    expect(pagerItems(1, 346)).toEqual([1, 2, 0, 346]);
    expect(pagerItems(5, 346)).toEqual([1, 0, 4, 5, 6, 0, 346]);
    expect(pagerItems(3, 346)).toEqual([1, 2, 3, 4, 0, 346]);
    expect(pagerItems(346, 346)).toEqual([1, 0, 345, 346]);
    expect(pagerItems(344, 346)).toEqual([1, 0, 343, 344, 345, 346]);
  });
});

describe("kb list: the state in the address", () => {
  it("writes only what differs from the plain list", () => {
    expect(listQuery(defaultListState(), view)).toBe("");
    expect(listQuery(state({ sort: "attack", dir: "desc" }), view)).toBe(
      "?sort=attack&dir=desc",
    );
    expect(listQuery(state({ dir: "desc" }), view)).toBe("?sort=name&dir=desc");
    expect(
      listQuery(
        state({
          q: " hello world ",
          filters: { rarity: ["4", "3"], type: ["pistol"] },
          sort: "attack",
          dir: "asc",
          page: 2,
        }),
        view,
      ),
    ).toBe(
      "?q=hello%20world&type=pistol&rarity=4,3&sort=attack&dir=asc&page=2",
    );
    // a filter that the list does not have is not written
    expect(listQuery(state({ filters: { nope: ["x"] } }), view)).toBe("");
  });

  it("reads what it wrote", () => {
    const states: KbListState[] = [
      defaultListState(),
      state({ sort: "attack", dir: "desc" }),
      state({ sort: "rarity", dir: "asc", page: 3 }),
      state({ dir: "desc" }),
      state({
        q: "a&b=c ä",
        filters: { rarity: ["4", "3"], type: ["pistol"], keyword: ["frost"] },
        sort: "id",
        dir: "desc",
        page: 7,
      }),
    ];
    for (const s of states)
      expect(parseListQuery(listQuery(s, view), view)).toEqual(s);
  });

  it("leaves out what the list does not have", () => {
    const s = parseListQuery(
      "?sort=nope&dir=up&rarity=4,9,4&type=&keyword=burn&keyword=frost&page=0&x=1",
      view,
    );
    expect(s).toEqual(
      state({ filters: { rarity: ["4"], keyword: ["burn", "frost"] } }),
    );
    expect(parseListQuery("?page=abc&q=%20kuk%20", view)).toEqual(
      state({ q: "kuk" }),
    );
    // a sorting without a direction: the first direction of the column
    expect(parseListQuery("?sort=attack", view)).toMatchObject({
      sort: "attack",
      dir: "desc",
    });
    expect(parseListQuery("?sort=type", view)).toMatchObject({
      sort: "type",
      dir: "asc",
    });
    expect(
      parseListQuery(new URLSearchParams("sort=attack&dir=asc"), view),
    ).toMatchObject({ sort: "attack", dir: "asc" });
  });

  it("keeps other parameters of the address, not its own", () => {
    const keep = new URLSearchParams(
      "devtest&rarity=1&sort=id&page=9&source=weapon&q=old",
    );
    expect(listQuery(state({ filters: { rarity: ["4"] } }), view, keep)).toBe(
      "?devtest=&source=weapon&rarity=4",
    );
    expect(listQuery(defaultListState(), view, keep)).toBe(
      "?devtest=&source=weapon",
    );
  });
});

describe("kb list: option keys", () => {
  const game = (source: string) => ({
    game: { __call__: "lan_translate", args: [[source]] },
  });

  it("makes keys that do not depend on the language", () => {
    expect(facetOptionOf(4)).toEqual({ key: "4", label: 4, order: 4 });
    expect(facetOptionOf("enum:slot.helmet", 1)).toEqual({
      key: "helmet",
      label: "enum:slot.helmet",
      order: 1,
    });
    expect(facetOptionOf("enum:enemy.class.boss")?.key).toBe("boss");
    expect(facetOptionOf("enum:yes")?.key).toBe("yes");
    expect(facetOptionOf("E01")?.key).toBe("E01");
    expect(facetOptionOf("a text with spaces")?.key).toMatch(/^s[0-9a-z]+$/);
    expect(facetOptionOf(null)).toBeNull();
    expect(facetOptionOf("")).toBeNull();
    // a game text: a hash of its source text (the text id after "_$S@" does not count)
    const a = facetOptionOf(game("手枪_$S@TIDS$_ce1|1"));
    const b = facetOptionOf(game("手枪_$S@TIDS$_zz9|0"));
    const c = facetOptionOf(game("霰弹枪_$S@TIDS$_ce1|1"));
    expect(a?.key).toMatch(/^t[0-9a-z]+$/);
    expect(a?.key).toBe(b?.key);
    expect(a?.key).not.toBe(c?.key);
    for (const o of [a, c, facetOptionOf("a text with spaces")])
      expect(o!.key).toMatch(/^[\w.-]+$/);
  });

  it("no filter of the registry has the name of another parameter of the address", () => {
    const reserved = new Set<string>(KB_LIST_PARAMS);
    for (const kind of KB_KINDS) {
      const def = KB_REGISTRY[kind];
      for (const id of def.facets ?? []) {
        expect(reserved.has(id), `${kind}: filter ${id}`).toBe(false);
        // a filter is a field, a filter of the kind, or the rarity
        expect(
          !!def.fields[id] ||
            !!def.filters?.[id] ||
            (id === "rarity" && !!def.quality),
          `${kind}: filter ${id}`,
        ).toBe(true);
      }
      for (const c of def.list ?? []) {
        expect(def.fields[c], `${kind}: list column ${c}`).toBeTruthy();
        expect(
          ["name", "rarity", "id"].includes(c),
          `${kind}: list column ${c}`,
        ).toBe(false);
      }
      expect(new Set(def.list ?? []).size).toBe((def.list ?? []).length);
    }
  });

  it("knows which texts the clean-up of the game texts would change", () => {
    const samples = [
      "Kukri",
      "AWS.338 - Bullseye",
      "Bullet Siphon <Violent>",
      "#t(武器)SN700",
      "＃[k=b7]5 minutes＃[k]",
      "#cff8800orange",
      "a &lt;b&gt; &amp; c",
      "two  spaces",
      " lead",
      "trail ",
      "tab\there",
      "line\nbreak",
      "no\u00a0break",
      "",
      "plain text with single spaces",
    ];
    for (const s of samples) {
      // a text without markup is not changed by cleanText, so the lists skip it
      if (!hasMarkup(s)) expect(cleanText(s), JSON.stringify(s)).toBe(s);
    }
    expect(samples.filter((s) => !hasMarkup(s))).toEqual([
      "Kukri",
      "AWS.338 - Bullseye",
      "Bullet Siphon <Violent>",
      "",
      "plain text with single spaces",
    ]);
  });
});

// ---------------------------------------------------------------- the lists of the game data

describe.skipIf(!haveGameData)("kb lists of the game data", () => {
  const r = new KbResolver(nodeSource);
  const keysOf = (l: KbListView, id: string) =>
    l.facets.find((f) => f.id === id)?.options.map((o) => o.key) ?? [];
  const rowsWith = (l: KbListView, id: string, key: string) => {
    const i = l.facets.findIndex((f) => f.id === id);
    return l.rows.filter((row) => row.facets[i].includes(key));
  };

  it("every kind has a list; the counts of the options are the rows that have them", async () => {
    for (const kind of KB_KINDS) {
      const l = await r.list(kind, "en");
      expect(l.rows.length, kind).toBeGreaterThan(0);
      expect(l.columns, kind).toEqual(KB_REGISTRY[kind].list ?? []);
      expect(l.numeric.length, kind).toBe(l.columns.length);
      expect(l.pending, kind).toBeUndefined();
      for (const f of l.facets) {
        // a filter has a choice and groups
        expect(f.options.length, `${kind} ${f.id}`).toBeGreaterThanOrEqual(2);
        expect(f.options.length, `${kind} ${f.id}`).toBeLessThanOrEqual(
          Math.max(2, l.rows.length / 2),
        );
        expect(
          new Set(f.options.map((o) => o.key)).size,
          `${kind} ${f.id}`,
        ).toBe(f.options.length);
        expect(
          new Set(f.options.map((o) => `${o.label.enumKey}|${o.label.text}`))
            .size,
          `${kind} ${f.id}: labels`,
        ).toBe(f.options.length);
        for (const o of f.options) {
          expect(o.key, `${kind} ${f.id}`).toMatch(/^[\w.-]+$/);
          expect(o.count, `${kind} ${f.id} ${o.key}`).toBe(
            rowsWith(l, f.id, o.key).length,
          );
          expect(o.count, `${kind} ${f.id} ${o.key}`).toBeGreaterThan(0);
        }
      }
      for (const row of l.rows.slice(0, 50)) {
        expect(row.facets.length, kind).toBe(l.facets.length);
        expect(row.cells.length, kind).toBe(l.columns.length);
      }
    }
  });

  it("the filters of the kinds", async () => {
    const ids = async (kind: (typeof KB_KINDS)[number]) =>
      (await r.list(kind, "en")).facets.map((f) => f.id);
    expect(await ids("weapon")).toEqual(["type", "rarity", "keyword", "ammo"]);
    expect(await ids("mod")).toEqual(["slot", "frame", "keyword", "core"]);
    expect(await ids("armor")).toEqual(["slot", "rarity", "set", "keyGear"]);
    expect(await ids("set")).toEqual(["rarity", "pieces"]);
    expect(await ids("calibration")).toEqual(["style", "rarity", "seasonal"]);
    expect(await ids("ammo")).toEqual(["rarity", "weaponType"]);
    expect(await ids("buff")).toEqual(["type", "source", "lasting", "icon"]);
    expect(await ids("food")).toEqual(["kind", "rarity", "category"]);
    expect(await ids("hide")).toEqual(["rarity"]);
    expect(await ids("deviation")).toEqual(["role"]);
    expect(await ids("item")).toEqual(["type", "rarity"]);
    expect(await ids("enemy")).toEqual([
      "class",
      "species",
      "phase",
      "weak",
      "skillPhase",
    ]);
    expect(await ids("dungeon")).toEqual([
      "difficulty",
      "players",
      "recommendedLevel",
      "level",
    ]);
    expect(await ids("attr")).toEqual(["valueKind"]);
    expect(await ids("param")).toEqual(["valueKind"]);
    // no groups: a filter with one value per record is left out (the created units, the formula)
    expect(await ids("unit")).toEqual([]);
    expect(await ids("formula")).toEqual([]);
  });

  it("weapons: sorting by Attack and rarity, filters by rarity, keyword and ammunition", async () => {
    const l = await r.list("weapon", "en");
    expect(l.numeric).toEqual([false, true, true, true, true, true, true]);
    const attack = (row: KbListRow) =>
      row.cells[l.columns.indexOf("attack")]?.num ?? null;
    const byAttack = sortRows(l, l.rows, "attack", "desc", "en");
    const values = byAttack.map(attack).filter((x): x is number => x !== null);
    expect(values.length).toBeGreaterThan(100);
    expect(values).toEqual([...values].sort((a, b) => b - a));
    // "1,848" before "994": by the number, not by the text
    expect(values[0]).toBeGreaterThan(1000);
    expect(values.some((x) => x < 1000)).toBe(true);
    const byRarity = sortRows(l, l.rows, "rarity", "desc", "en").map(
      (row) => row.quality,
    );
    expect(byRarity).toEqual([...byRarity].sort((a, b) => b - a));
    expect(keysOf(l, "rarity").sort()).toEqual(["1", "2", "3", "4"]);
    const legendary = filterRows(l, { q: "", filters: { rarity: ["4"] } });
    expect(legendary.length).toBeGreaterThan(20);
    expect(legendary.every((row) => row.quality === 4)).toBe(true);
    // the keywords of the traits by their status id, with the game's names
    const keyword = l.facets.find((f) => f.id === "keyword")!;
    expect(keyword.options.find((o) => o.key === "301")?.label.text).toBe(
      "Burn",
    );
    expect(keyword.options.find((o) => o.key === "312")?.label.text).toBe(
      "Shrapnel",
    );
    const burn = filterRows(l, {
      q: "",
      filters: { keyword: ["301"], rarity: ["4"] },
    });
    expect(burn.length).toBeGreaterThan(0);
    expect(burn.length).toBeLessThan(legendary.length);
    // the Kukri (a melee weapon) loads no bullet; a pistol loads pistol ammunition
    const ammo = l.facets.findIndex((f) => f.id === "ammo");
    expect(l.rows.find((row) => row.id === "13910401")!.facets[ammo]).toEqual(
      [],
    );
    expect(l.facets[ammo].options.map((o) => o.label.text)).toContain(
      "Pistol Copper Ammo",
    );
    const c = facetCounts(l, { q: "", filters: { rarity: ["4"] } });
    expect(Object.values(c.type).reduce((a, b) => a + b, 0)).toBe(
      legendary.length,
    );
  });

  it("mods, armor, enemies, food, deviations: the filters find their rows", async () => {
    const mods = await r.list("mod", "en");
    expect(keysOf(mods, "slot").sort()).toEqual([
      "bottoms",
      "gloves",
      "helmet",
      "mask",
      "shoes",
      "top",
      "weapon",
    ]);
    // the game's order of the slots (the weapon first)
    expect(sortedOptions(mods.facets[0], "en").map((o) => o.key)).toEqual([
      "weapon",
      "helmet",
      "mask",
      "top",
      "gloves",
      "bottoms",
      "shoes",
    ]);
    const violent = mods.facets
      .find((f) => f.id === "frame")!
      .options.find((o) => o.label.text === "Violent")!;
    const hit = filterRows(mods, {
      q: "",
      filters: { slot: ["weapon"], frame: [violent.key] },
    });
    expect(hit.length).toBeGreaterThan(0);
    expect(
      hit.every(
        (row) =>
          row.cells[0]?.enumKey === "slot.weapon" &&
          row.cells[2]?.text === "Violent",
      ),
    ).toBe(true);
    const bySlot = sortRows(mods, mods.rows, "slot", "asc", "en").map(
      (row) => row.cells[0]!.enumKey,
    );
    expect(bySlot[0]).toBe("slot.weapon");
    expect(bySlot[bySlot.length - 1]).toBe("slot.shoes");

    const armor = await r.list("armor", "en");
    const key = rowsWith(armor, "keyGear", "yes");
    expect(key.length).toBeGreaterThan(10);
    expect(key.length).toBeLessThan(armor.rows.length / 2);

    const enemies = await r.list("enemy", "en");
    expect(sortedOptions(enemies.facets[0], "en").map((o) => o.key)).toEqual([
      "normal",
      "elite",
      "leader",
      "boss",
    ]);
    // 911730: the Calamity Owl with the phase (game version 2491297 added another one, 911729)
    const owl = enemies.rows.find((row) => row.id === "911730")!;
    expect(owl.name).toBe("Calamity Owl");
    const phase = enemies.facets.findIndex((f) => f.id === "phase");
    expect(owl.facets[phase]).toEqual(["yes"]);
    expect(rowsWith(enemies, "phase", "yes").length).toBeLessThan(60);
    expect(rowsWith(enemies, "weak", "yes").length).toBeGreaterThan(50);
    const bossPhase = filterRows(enemies, {
      q: "",
      filters: { class: ["boss"], phase: ["yes"] },
    });
    expect(bossPhase.length).toBeGreaterThan(0);
    expect(
      bossPhase.every((row) => row.cells[0]?.enumKey === "enemy.class.boss"),
    ).toBe(true);
    const byClass = sortRows(enemies, enemies.rows, "class", "desc", "en").map(
      (row) => row.cells[0]!.enumKey,
    );
    expect(byClass[0]).toBe("enemy.class.boss");
    expect(byClass[byClass.length - 1]).toBe("enemy.class.normal");

    // The Echo: the shields of its skills are no immunity phase of the start buffs
    const echo = enemies.rows.find((row) => row.id === "421111")!;
    const skill = enemies.facets.findIndex((f) => f.id === "skillPhase");
    expect(echo.facets[skill]).toEqual(["yes"]);
    expect(rowsWith(enemies, "skillPhase", "yes").length).toBeLessThan(10);
    const squad = enemies.columns.indexOf("hpSquad");
    const bySquad = sortRows(
      enemies,
      enemies.rows,
      "hpSquad",
      "desc",
      "en",
    ).map((row) => row.cells[squad]?.num ?? null);
    expect(bySquad[0]).toBeGreaterThan(
      bySquad.filter((x) => x !== null).at(-1)!,
    );
    expect(bySquad.indexOf(null)).toBe(
      bySquad.filter((x) => x !== null).length,
    );

    // dungeons: the difficulties in the game's order, the team size, the levels
    const dungeons = await r.list("dungeon", "en");
    expect(dungeons.numeric).toEqual([false, true, true, true]);
    const difficulty = sortedOptions(dungeons.facets[0], "en").map(
      (o) => o.label.text,
    );
    expect(
      difficulty.filter((x) =>
        ["Normal", "Hard", "Pro", "Nightmare"].includes(x),
      ),
    ).toEqual(["Normal", "Hard", "Pro", "Nightmare"]);
    const hard = dungeons.facets[0].options.find(
      (o) => o.label.text === "Hard",
    )!;
    const hard4 = filterRows(dungeons, {
      q: "",
      filters: { difficulty: [hard.key], players: ["4"] },
    });
    expect(hard4.length).toBeGreaterThan(3);
    expect(
      hard4.every(
        (row) => row.cells[0]?.text === "Hard" && row.cells[2]?.num === 4,
      ),
    ).toBe(true);
    const byDifficulty = sortRows(
      dungeons,
      dungeons.rows,
      "difficulty",
      "asc",
      "en",
    )
      .map((row) => row.cells[0]?.text)
      .filter(Boolean);
    expect(byDifficulty.indexOf("Normal")).toBeLessThan(
      byDifficulty.indexOf("Hard"),
    );
    expect(byDifficulty.lastIndexOf("Hard")).toBeLessThan(
      byDifficulty.indexOf("Nightmare"),
    );
    const echoWar = dungeons.rows.filter((row) => /Echo War/.test(row.name));
    expect(echoWar.length).toBeGreaterThanOrEqual(2);

    const food = await r.list("food", "en");
    expect(keysOf(food, "category").sort()).toEqual([
      "crit",
      "damage",
      "defense",
      "other",
      "status",
    ]);
    const dev = await r.list("deviation", "en");
    expect(keysOf(dev, "role").sort()).toEqual(["buff", "damage", "support"]);
  });

  it("buffs: permanent sorts after every duration; the filter 'given by' is read after the list", async () => {
    const full = await r.list("buff", "en");
    const d = full.columns.indexOf("duration");
    const byDuration = sortRows(full, full.rows, "duration", "desc", "en");
    expect(byDuration[0].cells[d]?.enumKey).toBe("permanent");
    const asc = sortRows(full, full.rows, "duration", "asc", "en").filter(
      (row) => row.cells[d],
    );
    expect(asc[0].cells[d]!.num).toBeLessThan(5);
    expect(asc[asc.length - 1].cells[d]?.enumKey).toBe("permanent");
    // the trait buff of the Kukri comes from a weapon
    const source = full.facets.findIndex((f) => f.id === "source");
    expect(
      full.rows.find((row) => row.id === "590002400")?.facets[source],
    ).toEqual(["weapon"]);
    expect(keysOf(full, "source").sort()).toEqual([
      "ammo",
      "food",
      "mod",
      "set",
      "weapon",
    ]);

    const first = await r.list("buff", "en", { defer: true });
    expect(first.pending).toEqual(["source"]);
    expect(first.facets.map((f) => f.id)).toEqual(["type", "lasting", "icon"]);
    expect(first.rows[0].facets.length).toBe(3);
    // a link with the filter keeps it until the filter is there
    expect(
      listQuery(
        parseListQuery("?source=weapon&icon=yes", first),
        first,
        new URLSearchParams("source=weapon&icon=yes"),
      ),
    ).toBe("?source=weapon&icon=yes");
    const late = await r.listPending(first, "en");
    expect(late.pending).toBeUndefined();
    expect(JSON.stringify(late)).toBe(JSON.stringify(full));
    expect(parseListQuery("?source=weapon&icon=yes", late).filters).toEqual({
      source: ["weapon"],
      icon: ["yes"],
    });
    expect(await r.listPending(late, "en")).toBe(late);
  });

  it("items: the rarity in the game's order, pages, the cells of a row only when they are read", async () => {
    const l = await r.list("item", "en");
    expect(l.rows.length).toBeGreaterThan(30000);
    expect(
      sortedOptions(l.facets.find((f) => f.id === "rarity")!, "en").map(
        (o) => o.key,
      ),
    ).toEqual(["0", "1", "2", "3", "4", "5"]);
    const sorted = sortRows(
      l,
      filterRows(l, { q: "ammo", filters: { rarity: ["4", "5"] } }),
      "rarity",
      "desc",
      "en",
    );
    expect(sorted.length).toBeGreaterThan(5);
    expect(
      sorted.every((row) => row.quality >= 4 && /ammo/i.test(row.name)),
    ).toBe(true);
    expect(pageCount(l.rows.length)).toBe(Math.ceil(l.rows.length / 100));
    const page = pageRows(sortRows(l, l.rows, "id", "asc", "en"), 2);
    expect(page).toHaveLength(100);
    expect(Number(page[0].id)).toBeLessThan(Number(page[99].id));
    // the cells are part of the row as plain data (JSON), each made once
    const row = l.rows[1234];
    expect(row.cells).toBe(row.cells);
    expect(row.type).toBeNull();
    expect(row.icons).toBe(row.icons);
    expect(JSON.parse(JSON.stringify(row)).cells).toHaveLength(
      l.columns.length,
    );
    expect(row.cells[0]?.text).toBeTruthy();
  });

  it("the keys of the options are the same in German", async () => {
    for (const kind of ["weapon", "mod", "armor", "enemy", "food"] as const) {
      const en = await r.list(kind, "en");
      const de = await r.list(kind, "de");
      expect(
        de.facets.map((f) => f.id),
        kind,
      ).toEqual(en.facets.map((f) => f.id));
      for (const f of en.facets) {
        const other = de.facets.find((x) => x.id === f.id)!;
        // (two types with the same name in one language can be two in the other: the rows decide)
        const a = new Set(f.options.map((o) => o.key));
        const b = new Set(other.options.map((o) => o.key));
        const common = [...a].filter((k) => b.has(k));
        expect(common.length, `${kind} ${f.id}`).toBeGreaterThanOrEqual(
          Math.min(a.size, b.size) - 2,
        );
        const key = common[0];
        const ids = (l: KbListView) =>
          rowsWith(l, f.id, key)
            .map((row) => row.id)
            .sort();
        if (a.size === b.size)
          expect(ids(de), `${kind} ${f.id} ${key}`).toEqual(ids(en));
      }
    }
    const en = await r.list("weapon", "en");
    const de = await r.list("weapon", "de");
    const q =
      "?rarity=4&type=" + keysOf(en, "type")[0] + "&sort=attack&dir=desc";
    const idsOf = (l: KbListView) =>
      sortRows(
        l,
        filterRows(l, parseListQuery(q, l)),
        "attack",
        "desc",
        "en",
      ).map((row) => row.id);
    // the same entities (equal values are in the order of the names, which differs by language)
    expect(idsOf(de).sort()).toEqual(idsOf(en).sort());
    expect(idsOf(en).length).toBeGreaterThan(0);
  });
});
