import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatNumber, parseRef } from "../src/lib/kb/format";
import { crateKindOf, foundOf, rewardTree } from "../src/lib/kb/item-extra";
import { KbResolver } from "../src/lib/kb/resolve";
import { KB_REGISTRY, fireCycleTime } from "../src/lib/kb/registry";
import { KB_KINDS } from "../src/lib/kb/types";
import { checkData, checkStructure, formatProblems } from "../scripts/kb/check";
import { nodeSource } from "../scripts/kb/node-source";
import {
  scanContent,
  scanText,
  signatures,
  type KbFile,
} from "../scripts/kb/scan";
import { haveGameData } from "./game-tables";

describe("kb format", () => {
  it("parses references", () => {
    expect(parseRef("weapon:13910401")).toEqual({
      kind: "weapon",
      id: "13910401",
    });
    expect(parseRef("attr:crit_rate")).toEqual({
      kind: "attr",
      id: "crit_rate",
    });
    expect(parseRef("nope:1")).toBeNull();
    expect(parseRef("weapon:")).toBeNull();
    expect(parseRef("13910401")).toBeNull();
  });

  it("formats numbers like the calculator", () => {
    expect(formatNumber(1183, "number", "en")).toBe("1,183");
    expect(formatNumber(1183, "number", "de")).toBe("1.183");
    expect(formatNumber(0.15, "pct", "en")).toBe("15 %");
    expect(formatNumber(0.075, "pct", "de")).toBe("7,5 %");
    expect(formatNumber(30, "pct100", "en")).toBe("30 %");
    expect(formatNumber(0.45, "s", "de")).toBe("0,45 s");
    expect(formatNumber(1.25, "x", "en")).toBe("×1.25");
    expect(formatNumber(13910401, "id", "en")).toBe("13910401");
  });
});

const file = (name: string, lang: string, text: string): KbFile => ({
  file: `src/content/kb/weapon/${name}.${lang}.mdx`,
  kind: "weapon",
  slug: name,
  lang,
  valid: true,
  ...scanText(text),
});

describe("kb check (no game data)", () => {
  const head = "---\ntitle: T\nsummary: S\nentity: weapon:1\n---\n";

  it("reads placeholders with their lines", () => {
    const s = scanText(
      `${head}\nText <V of="weapon:1" field="attack" tier={5} />.\n\n<Quote of="buff:2" text="desc" />\n`,
    );
    expect(s.error).toBeNull();
    expect(s.elements.map((e) => [e.name, e.line])).toEqual([
      ["V", 7],
      ["Quote", 9],
    ]);
    expect(signatures(s)).toEqual([
      "Quote of=buff:2 text=desc",
      "V of=weapon:1 field=attack tier=5",
    ]);
  });

  it("reports a missing German file and different placeholders", () => {
    const en = file(
      "a",
      "en",
      `${head}<V of="weapon:1" field="attack" tier={5} />`,
    );
    const de = file(
      "a",
      "de",
      `${head}<V of="weapon:1" field="attack" tier={4} />`,
    );
    const only = checkStructure([en]);
    expect(formatProblems(only)).toMatch(/has no German file/);
    const both = checkStructure([en, de]);
    expect(
      both.filter((p) => p.level === "error").map((p) => p.message),
    ).toEqual([
      "placeholder of the English file is missing or different here: V of=weapon:1 field=attack tier=5",
      "placeholder of the German file is missing or different here: V of=weapon:1 field=attack tier=4",
    ]);
  });

  it("reports unknown fields, texts, components and formats", () => {
    const text = `${head}<V of="weapon:1" field="nope" /> <Quote of="weapon:1" text="nope" /> <Foo /> <V of="weapon:1" field="attack" format="big" /> <V of="x:1" field="a" />`;
    const msgs = checkStructure([
      file("b", "en", text),
      file("b", "de", text),
    ]).map((p) => p.message);
    expect(msgs.some((m) => m.includes('has no field "nope"'))).toBe(true);
    expect(msgs.some((m) => m.includes('has no text "nope"'))).toBe(true);
    expect(msgs.some((m) => m.includes("<Foo>: unknown component"))).toBe(true);
    expect(msgs.some((m) => m.includes('unknown format "big"'))).toBe(true);
    expect(msgs.some((m) => m.includes('of="x:1" is not'))).toBe(true);
  });

  it("reports mentions of the calculator or repository docs in the text", () => {
    const bad = file(
      "a",
      "en",
      `${head}The calculator assumes this.\n\nIn \`the calculator\` code it is fine.\n\nSee the research notes.\n\nDer Rechner rechnet.\n`,
    );
    const lines = checkStructure([bad])
      .filter((p) => p.message.includes("stands alone"))
      .map((p) => [p.level, p.line]);
    expect(lines).toEqual([
      ["error", 6],
      ["error", 10],
      ["error", 12],
    ]);
  });

  it("reports magic numbers and internal identifiers in the text", () => {
    const bad = file(
      "a",
      "en",
      `---
title: Cube 700011
summary: S
entity: weapon:1
---

The cube (unit 700011) has HP.

The buff \`buff_599002500\` changes final_dam_add_rate.

\`\`\`
crit_rate = 1183
\`\`\`

It deals 1,183 or 1.183 damage.

<EntityLink of="attr:crit_rate">crit_rate</EntityLink>

<Callout kind="note">A 12345 and a [link](/kb/articles/a_b-c/).</Callout>

Patch of 2025, not a date: 2024-13.
`,
    );
    const hits = checkStructure([bad])
      .filter((p) => /identifier|magic number/.test(p.message))
      .map((p) => [p.line, p.message.split(" ")[0]]);
    expect(hits).toEqual([
      [2, '"700011"'],
      [7, '"700011"'],
      [9, '"buff_599002500"'],
      [9, '"final_dam_add_rate"'],
      [12, '"crit_rate"'],
      [15, '"1,183"'],
      [17, '"crit_rate"'],
      [19, '"12345"'],
      [21, '"2025"'],
    ]);
  });

  it("allows digits in attributes, sources, small numbers and links", () => {
    const ok = file(
      "a",
      "en",
      `${head}
At tier 5 and star 6 the value is <V of="weapon:13910401" field="attack" tier={5} />. It is 1 to 5 times, 2.5 ×, ×1.25, 99 % or 1,5 s.

A community video of 2024-09-27, a patch of 2025-06.

[damage formula](/kb/articles/damage-formula/) and <EntityLink of="buff:599002500" icon={false}>Increase Attack</EntityLink>.

<Callout kind="note" title="Final DMG">The tier 4 value.</Callout>

<Sources of="weapon:13910401 buff:599002500">tables buff_level_data and char_property_data, tree buff_599002500</Sources>
`,
    );
    const hits = checkStructure([ok]).filter((p) =>
      /identifier|magic number/.test(p.message),
    );
    expect(formatProblems(hits)).toBe("");
  });

  it("checks the frontmatter of entity pages", () => {
    const msgs = checkStructure([
      file("c", "en", "---\ntitle: T\nentity: mod:1\n---\n"),
      file("c", "de", "---\ntitle: T\nentity: mod:1\n---\n"),
    ]).map((p) => p.message);
    expect(
      msgs.some((m) =>
        m.includes('entity kind "mod" is not the folder "weapon"'),
      ),
    ).toBe(true);
  });

  it("the texts of the repository pass the checks without game data", () => {
    const files = scanContent();
    expect(files.length).toBeGreaterThanOrEqual(6);
    const errors = checkStructure(files).filter((p) => p.level === "error");
    expect(formatProblems(errors)).toBe("");
  });

  it("the guide lists every field, text and table of the registry", () => {
    const guide = fs.readFileSync(
      path.resolve(__dirname, "../../docs/knowledge-base.md"),
      "utf8",
    );
    for (const k of KB_KINDS) {
      const start = guide.indexOf(`#### \`${k}\``);
      expect(start, k).toBeGreaterThan(0);
      const end = guide.indexOf("####", start + 5);
      const part = guide.slice(start, end < 0 ? undefined : end);
      const d = KB_REGISTRY[k];
      for (const f of Object.keys(d.fields))
        expect(part, `${k}.${f}`).toContain(`| \`${f}\` |`);
      for (const t of Object.keys(d.texts ?? {}))
        expect(part, `${k} text ${t}`).toContain(`\`${t}\``);
      for (const t of Object.keys(d.tables ?? {}))
        expect(part, `${k} table ${t}`).toContain(`\`${t}\``);
      for (const t of Object.keys(d.grids ?? {}))
        expect(part, `${k} grid ${t}`).toContain(`\`${t}\``);
    }
  });

  it("every kind has fields, a main list and sources", () => {
    for (const k of KB_KINDS) {
      const d = KB_REGISTRY[k];
      expect(d.kind).toBe(k);
      for (const f of d.main) expect(d.fields[f], `${k}.${f}`).toBeDefined();
      for (const f of d.list ?? [])
        expect(d.fields[f], `${k}.${f}`).toBeDefined();
      for (const t of Object.values(d.tables ?? {}))
        for (const c of t.columns)
          expect(d.fields[c], `${k}.${c}`).toBeDefined();
    }
  });
});

describe("fire cycle", () => {
  const sn700 = { interval: 0.5, bolt: 1, shotsPerBolt: 1 };
  it("adds the bolt pull to the fire step; Fire Rate shortens only the fire step", () => {
    expect(fireCycleTime(sn700).mean).toBeCloseTo(1.5);
    expect(fireCycleTime(sn700, { fireRate: 0.2 }).mean).toBeCloseTo(
      0.5 / 1.2 + 1,
    );
  });
  it("Bolt-pulling Speed and Post-Fire Delay shorten the shot that pulls the bolt", () => {
    expect(
      fireCycleTime(sn700, { boltSpeed: 0.5, postFire: 0.5 }).mean,
    ).toBeCloseTo(0.75);
  });
  it("a cancel skips the fire step, the interval stays", () => {
    expect(fireCycleTime(sn700, {}, true).boltShot).toBeCloseTo(1);
    expect(fireCycleTime(sn700, { boltSpeed: 0.9 }, true).boltShot).toBeCloseTo(
      0.5,
    );
  });
  it("a pump that pulls every second shot, and a gun without a bolt", () => {
    expect(
      fireCycleTime({ interval: 0.355, bolt: 0.4333, shotsPerBolt: 2 }).mean,
    ).toBeCloseTo(0.355 + 0.4333 / 2);
    expect(
      fireCycleTime(
        { interval: 0.71, bolt: 0, shotsPerBolt: 0 },
        { boltSpeed: 0.5 },
      ).mean,
    ).toBeCloseTo(0.71);
  });
});

describe("item extras (reward trees, notes of gifts)", () => {
  const node = (
    type: string,
    params: Record<string, unknown>,
    event_action = {},
    in_data_pin = {},
  ) => ({
    effect_params: { type, params },
    event_action,
    in_data_pin,
  });
  // none -> if (stack < 10) random A else random B; process 1 gives gift 1 and adds a counter stack
  const tree = {
    node_list: {
      "0": node("NodeBuffNone", {}, { none_task_out: [1] }),
      "1": node(
        "NodeBuffIfTask",
        {},
        { True: [2], False: [3] },
        { Condition: [4, "utility", "result"] },
      ),
      "2": node(
        "NodeBuffRandomTask",
        { probability_dict: { "1": 30, "2": 10 } },
        { process_1: [5, 7], process_2: [6] },
      ),
      "3": node(
        "NodeBuffRandomTask",
        { probability_dict: { "1": 5, "2": 5 } },
        { process_1: [5], process_2: [6] },
      ),
      "4": node(
        "NodeCompareInt",
        { operation: 3 },
        {},
        { data1: [8, "utility", "buff_stack"], data2: [9, "utility", "data"] },
      ),
      "5": node("NodeEndowReward", { gid_list: [111] }),
      "6": node("NodeEndowReward", { gid_list: [222] }),
      "7": node("NodeCastBuffToTarget", { buff_id: 77 }),
      "8": node("NodeGetTargetBuffStack", { buff_id: 77 }),
      "9": node("NodeConstInt", { value: 10 }),
    },
  };

  it("reads the chances of a counter-dependent random reward", () => {
    const r = rewardTree(tree)!;
    expect(r.tiers.map((t) => t.below)).toEqual([10, null]);
    expect(r.tiers[0].chances.get("111")).toBeCloseTo(0.75);
    expect(r.tiers[0].chances.get("222")).toBeCloseTo(0.25);
    expect(r.tiers[1].chances.get("111")).toBeCloseTo(0.5);
    expect(r.counterGifts).toEqual(["111"]);
    expect(r.counterBuff).toBe("77");
    expect(
      rewardTree({ node_list: { "0": node("NodeBuffNone", {}) } }),
    ).toBeNull();
    expect(rewardTree(null)).toBeNull();
  });

  it("names crates and places from the notes of the gifts", () => {
    expect(crateKindOf("食品箱-据点-T5")).toBe("food");
    expect(crateKindOf("武器箱-据点-T5")).toBe("weapon");
    expect(crateKindOf("其他")).toBeNull();
    expect(foundOf("食品箱-据点-T5")).toEqual({
      kind: "foodStronghold",
      tier: 5,
    });
    expect(foundOf("海岛-食品箱-T3内陆")).toEqual({
      kind: "foodIsland",
      tier: 3,
    });
    expect(foundOf("兽王-野外挖掘-半成品-金-120%")).toEqual({
      kind: "beastKing",
      tier: null,
    });
    expect(foundOf("食品箱-据点-T5-长梦")).toBeNull();
  });
});

describe.skipIf(!haveGameData)("kb with the game data", () => {
  const r = new KbResolver(nodeSource);

  it("every kind loads records", async () => {
    for (const k of KB_KINDS)
      expect((await r.recordsOf(k)).size, k).toBeGreaterThan(0);
  });

  it("the texts of the repository resolve in English and German (kb:check)", async () => {
    const problems = await checkData(scanContent(), nodeSource);
    expect(formatProblems(problems)).toBe("");
  });

  it("Ice Cube: the unit of the Sticky Ice Crystal with HP factor, life time and limit", async () => {
    const cube = { kind: "unit" as const, id: "700011" };
    const v = async (f: string) => (await r.value(cube, f, {}, "en")).text;
    expect(await v("hpPsiFactor")).toBe("2.5");
    expect(await v("lifetime")).toBe("20 s");
    expect(await v("maxCount")).toBe("10");
    expect(await v("createdBy")).toBe("Sticky Ice Crystal");
    const e = (await r.entity(cube, "de"))!;
    expect(e.name).toBe("Eiswürfel");
  });

  it("Kukri: tiers, star 1, melee values and the trait", async () => {
    const kukri = { kind: "weapon" as const, id: "13910401" };
    expect(await r.value(kukri, "attack", {}, "en")).toMatchObject({
      state: "ok",
      text: "1,183",
      variant: { tier: 5, star: 1 },
    });
    const e = (await r.entity(kukri, "en"))!;
    expect(e.name).toBe("Kukri");
    expect(
      e.tables.find((t) => t.id === "tiers")!.data.map((x) => x.cells[0]?.text),
    ).toEqual(["202", "311", "498", "778", "1,183"]);
    expect((await r.value(kukri, "heavyRate", {}, "en")).state).toBe("ok");
    expect((await r.value(kukri, "magazine", {}, "en")).state).toBe(
      "missing-value",
    ); // a melee weapon
    const trait = await r.text(kukri, "trait", {}, "de");
    expect(trait.state).toBe("ok");
    expect(e.related.map((x) => `${x.kind}:${x.id}`)).toContain(
      "buff:590002400",
    );
    expect(
      (await r.summary({ kind: "buff", id: "590002400" }, "en"))!.name,
    ).toBe("Wilderness Hunter");
  });

  it("buffs, mods, attributes and the formula", async () => {
    expect(
      await r.value({ kind: "buff", id: "599002500" }, "duration", {}, "de"),
    ).toMatchObject({ text: "10 s" });
    expect(
      await r.value(
        { kind: "buff", id: "589414000" },
        "value1",
        { level: 5 },
        "en",
        "pct100",
      ),
    ).toMatchObject({ text: "20 %" });
    const core = await r.text(
      { kind: "mod", id: "2400746" },
      "core",
      { level: 17 },
      "en",
    );
    expect(core.state === "ok" && core.plain).toMatch(/10 meters/);
    expect(
      await r.value({ kind: "attr", id: "crit_dam_rate" }, "max", {}, "en"),
    ).toMatchObject({ text: "500 %" });
    expect(
      await r.value({ kind: "formula", id: "damage" }, "version", {}, "en"),
    ).toMatchObject({ state: "ok" });
    expect(
      (await r.value({ kind: "weapon", id: "1" }, "attack", {}, "en")).state,
    ).toBe("missing-entity");
    expect(
      (await r.value({ kind: "weapon", id: "13910401" }, "nope", {}, "en"))
        .state,
    ).toBe("unknown-field");
  });

  it("The Echo War: dungeon fields and the HP, shield and window values of the boss", async () => {
    const hard = { kind: "dungeon" as const, id: "716002" };
    const v = async (
      ref: { kind: "dungeon" | "enemy"; id: string },
      f: string,
      variant = {},
    ) => (await r.value(ref, f, variant, "en")).text;
    expect(await v(hard, "level")).toBe("60");
    expect(await v(hard, "players")).toBe("4");
    expect(await v(hard, "difficulty")).toBe("Hard");
    expect(await v({ kind: "dungeon", id: "716001" }, "level")).toBe("50");
    expect((await r.entity(hard, "de"))!.name).toBe("„Der Krieg des Echos“");

    const echo = { kind: "enemy" as const, id: "421111" };
    // squad HP × the players factor of the boss class (1 / 1.7 / 2.1 / 2.4): no grade, no scenario
    const base = Number(
      (await v(echo, "hpSquad", { level: 60 })).replace(/,/g, ""),
    );
    for (const [n, factor] of [
      [2, 1.7],
      [3, 2.1],
      [4, 2.4],
    ] as const)
      expect(
        Number((await v(echo, `hpTeam${n}`, { level: 60 })).replace(/,/g, "")),
      ).toBe(Math.round(base * factor));
    // the shield and the window of the skills (buffs read from their logic trees)
    expect(await v(echo, "skillReduction")).toBe("90 %");
    expect(await v(echo, "skillVulnerability")).toBe("200 %");
    expect(await v(echo, "skillVulnerabilitySeconds")).toBe("10 s");
    const skills = (await r.entity(echo, "en"))!.grids.find(
      (g) => g.id === "skills",
    )!;
    expect(skills.rows.length).toBe(4);
    // an enemy without skill buffs has no such values
    expect(
      (
        await r.value(
          { kind: "enemy", id: "420110" },
          "skillReduction",
          {},
          "en",
        )
      ).state,
    ).toBe("missing-value");
  });

  it("lists are sorted by name and have the list columns", async () => {
    const l = await r.list("weapon", "en");
    expect(l.rows.length).toBeGreaterThan(50);
    expect(l.columns).toEqual(KB_REGISTRY.weapon.list);
    const names = l.rows.map((x) => x.name);
    expect([...names].sort((a, b) => a.localeCompare(b, "en"))).toEqual(names);
  });
  it("a dish with a random reward: recipe, crate chances, shops of its recipe item", async () => {
    const egg = await r.entity({ kind: "item", id: "30119998" }, "en");
    const grid = (e: typeof egg, id: string) =>
      e!.grids.find((g) => g.id === id);
    const odds = grid(egg, "crateOdds")!;
    expect(odds.rows.length).toBe(5);
    // each tier of the counter: the chances of the five crates add up to 1
    for (const col of [1, 2, 3]) {
      const sum = odds.rows.reduce((a, row) => a + (row[col]?.num ?? 0), 0);
      expect(sum).toBeCloseTo(1, 6);
    }
    expect(grid(egg, "recipe")!.rows.length).toBeGreaterThan(10);
    for (const id of [
      "lootWeapon",
      "lootArmor",
      "lootFood",
      "lootMedicine",
      "lootAmmo",
    ])
      expect(grid(egg, id)!.rows.length).toBeGreaterThan(0);
    const v = async (field: string) =>
      (await r.value({ kind: "item", id: "30119998" }, field, {}, "en")).state;
    for (const f of [
      "crateTierLow",
      "crateTierHigh",
      "crateStackMax",
      "crateDecay",
      "crateLists",
    ])
      expect(await v(f)).toBe("ok");
    // the recipe item: where it is sold and where it drops
    const recipe = await r.entity({ kind: "item", id: "31110375" }, "en");
    expect(grid(recipe, "shops")!.rows.length).toBeGreaterThan(0);
    expect(grid(recipe, "found")!.rows.length).toBeGreaterThan(0);
    expect(recipe!.related.map((x) => x.id)).toContain("30119998");
    // another item has none of it
    const other = await r.entity({ kind: "item", id: "30102030" }, "en");
    expect(grid(other, "crateOdds")).toBeUndefined();
  });
});
