/**
 * Precomputed lists of the knowledge base (lib/kb/list-cache.ts): the encoding keeps every value of
 * a cell, and with the game data (gamefiles/json) every list of every kind in English and German
 * gives the same rows, cells, filters and options as the list that the page makes today (list with
 * the late filters, then listPending), also after filtering and sorting with lib/kb/list.ts.
 */
import { describe, expect, it } from "vitest";
import {
  decodeListView,
  encodeListView,
  KB_LIST_FORMAT,
  type EncodedListView,
} from "../src/lib/kb/list-cache";
import { filterRows, sortKeysOf, sortRows } from "../src/lib/kb/list";
import {
  KbResolver,
  type KbListRow,
  type KbListView,
} from "../src/lib/kb/resolve";
import type { KbDataSource } from "../src/lib/kb/source";
import { KB_KINDS } from "../src/lib/kb/types";
import { nodeSource } from "../scripts/kb/node-source";
import { haveGameData } from "./game-tables";

/** A view as the page and JSON see it (the rows' cells are getters). */
const plain = (v: KbListView) => JSON.parse(JSON.stringify(v)) as unknown;
/** As stored: through JSON. */
const stored = (v: KbListView): EncodedListView =>
  JSON.parse(JSON.stringify(encodeListView(v))) as EncodedListView;

const row = (
  id: string,
  cells: KbListRow["cells"],
  facets: string[][] = [["a"]],
): KbListRow => ({
  kind: "buff",
  id,
  name: `Name ${id}`,
  type: null,
  icons: [`icon_${id}.png`],
  iconStyle: "plain",
  quality: Number(id),
  qualityScale: null,
  cells,
  facets,
});

describe("encoding of a list", () => {
  const view: KbListView = {
    kind: "buff",
    columns: ["duration", "stacks", "kind"],
    numeric: [true, true, false],
    rarity: false,
    facets: [
      {
        id: "kind",
        options: [{ key: "a", label: { text: "A", enumKey: "x.a" }, count: 2 }],
      },
    ],
    rows: [
      row("1", [
        null,
        {
          text: "3",
          num: 3,
          source: { table: "buff_data", row: "1", column: "stacks" },
        },
        { text: "permanent", enumKey: "permanent" },
      ]),
      row(
        "2",
        [
          { text: "—", num: NaN, source: null },
          null,
          { text: "Hit", source: { table: "buff_data" } },
        ],
        [[]],
      ),
      row(
        "3",
        [
          { text: "∞", num: Infinity },
          {
            text: "-1",
            num: -1,
            source: { table: "buff_data", row: "3", column: "stacks" },
          },
          null,
        ],
        [["a", "b"]],
      ),
    ],
  };

  it("gives the same rows, cells and filters back", () => {
    const back = decodeListView(stored(view));
    expect(plain(back)).toEqual(plain(view));
    // what JSON cannot hold: NaN and Infinity stay numbers; null and absent sources stay apart
    expect(back.rows[1].cells[0]!.num).toBeNaN();
    expect(back.rows[2].cells[0]!.num).toBe(Infinity);
    expect(back.rows[1].cells[0]!.source).toBeNull();
    expect("source" in back.rows[0].cells[2]!).toBe(false);
    expect(back.rows[0].cells[0]).toBeNull();
    expect(back.rows[1].facets).toEqual([[]]);
    expect(stored(view).format).toBe(KB_LIST_FORMAT);
  });

  it("refuses what it cannot keep", () => {
    expect(() => encodeListView({ ...view, pending: ["kind"] })).toThrow(
      /still to be read/,
    );
    const odd = {
      ...view,
      rows: [row("1", [{ text: "x", extra: 1 } as never, null, null])],
    };
    expect(() => encodeListView(odd)).toThrow(/field extra/);
    expect(() =>
      decodeListView({ ...stored(view), format: 0 as never }),
    ).toThrow(/format/);
  });
});

describe.skipIf(!haveGameData)("precomputed lists of the game data", () => {
  it("every kind in both languages: the same list as the page makes, also filtered and sorted", async () => {
    const page = new KbResolver(nodeSource);
    const made = new KbResolver(nodeSource);
    for (const lang of ["en", "de"]) {
      for (const kind of KB_KINDS) {
        // today: the list without the late filters, then the late filters
        const first = await page.list(kind, lang, { defer: true });
        const today = first.pending?.length
          ? await page.listPending(first, lang)
          : first;
        const full = await made.fullList(kind, lang);
        expect(full.pending, kind).toBeUndefined();
        const enc = stored(full);
        // a source with that list: the resolver gives it at once (no tables, no late filters)
        let kept = 0;
        const source: KbDataSource = {
          ...nodeSource,
          getTable: () => Promise.reject(new Error("no tables")),
          translator: () => Promise.reject(new Error("no texts")),
          listView: async (k, l) => (k === kind && l === lang ? enc : null),
          keepListView: () => void kept++,
        };
        const pre = await new KbResolver(source).list(kind, lang, {
          defer: true,
        });
        expect(pre.pending, kind).toBeUndefined();
        expect(kept, kind).toBe(0);
        const want = plain(today);
        expect(plain(full), `${kind} ${lang} fullList`).toEqual(want);
        expect(plain(pre), `${kind} ${lang} precomputed`).toEqual(want);
        // the logic of the page (lib/kb/list.ts): every sort key both ways, and the first option of
        // every filter with a search
        const ids = (rows: KbListRow[]) => rows.map((r) => r.id).join(",");
        for (const key of sortKeysOf(today))
          for (const dir of ["asc", "desc"] as const)
            expect(
              ids(sortRows(pre, pre.rows, key, dir, lang)),
              `${kind} ${key} ${dir}`,
            ).toBe(ids(sortRows(today, today.rows, key, dir, lang)));
        for (const f of today.facets) {
          const state = { q: "a", filters: { [f.id]: [f.options[0].key] } };
          expect(ids(filterRows(pre, state)), `${kind} ${f.id}`).toBe(
            ids(filterRows(today, state)),
          );
        }
      }
    }
  }, 600_000);

  it("keeps a complete list that it made, once per list", async () => {
    const kept: string[] = [];
    const r = new KbResolver({
      ...nodeSource,
      keepListView: (v, lang) =>
        void kept.push(`${v.kind}/${lang}/${v.pending ? "part" : "full"}`),
    });
    const weapons = await r.list("weapon", "en", { defer: true });
    if (weapons.pending?.length) {
      expect(kept).toEqual([]);
      await r.listPending(weapons, "en");
    }
    await r.list("set", "en");
    expect(kept).toEqual(["weapon/en/full", "set/en/full"]);
  });
});
