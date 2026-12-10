/**
 * Food and drinks from the game data (tables in gamefiles/json; skipped without them), the rules
 * of the slots (synthetic data, always) and the food in a whole build (game data).
 * Expected values: the raw rows of item_use_para_data, buff_data and the English texts.
 */
import { describe, expect, it } from "vitest";
import { BuffEvaluator } from "../src/lib/buff-effects";
import {
  activeFood,
  defaultFoodState,
  eatFood,
  foodBonuses,
  loadFood,
  removeFood,
  restoreFoodState,
  setChef,
  type FoodData,
  type FoodItem,
} from "../src/lib/food";
import { defaultBuild, isEmptyBuild, restoreBuild } from "../src/lib/builds";
import {
  computeFood,
  foodContext,
} from "../src/components/calculator/food-view";
import {
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { loadKeywords } from "../src/lib/keywords";
import { loadWeapons } from "../src/lib/weapons";
import { richPlain } from "../src/lib/rich-text";
import { richView } from "../src/components/calculator/rich-view";
import { getTable, haveGameData, languageTranslator } from "./game-tables";

type Rows = Record<string, Record<string, unknown>>;

describe.skipIf(!haveGameData)("food and drinks from the game data", () => {
  let data: FoodData;
  const tr = languageTranslator("en");
  const text = (f: FoodItem) =>
    richPlain(richView(null, f.text, f.descValues, tr).paragraphs);
  const byBuff = (id: number) => data.items.find((x) => x.buffId === id)!;

  it("lists the dishes and drinks whose buff is a food or drink effect", async () => {
    data = await loadFood(getTable, new BuffEvaluator(getTable));
    expect(data.items.length).toBeGreaterThan(100); // 112 in svn 2464723
    const buffs = new Set(data.items.map((x) => x.buffId));
    expect(buffs.size).toBe(data.items.length); // one entry per buff
    expect(data.items.filter((x) => x.kind === "drink").length).toBeGreaterThan(
      20,
    );
    // the unique_tag of the buff decides the kind (2 food, 3 drink)
    const tags = (await getTable("data/buff_unique_tag")) as Rows;
    expect(String(tags["2"].unique_tag)).toContain("食物");
    expect(String(tags["3"].unique_tag)).toContain("食物");
  });

  it("Crumbly Bread: Weapon Pro, Weapon DMG +25 % for 30 min (food)", async () => {
    const f = byBuff(403134200);
    const use = ((await getTable("data/item_use_para_data")) as Rows)[f.id];
    expect(f.id).toBe("30110345");
    expect(use.related_func).toBe("food");
    expect(tr(String((f.name as { args: string[][] }).args[0][0]))).toBe(
      "Crumbly Bread",
    );
    expect(f.kind).toBe("food");
    expect(f.duration).toBe(1800);
    expect(text(f)).toBe("Use to increase all Weapon DMG by 25%.");
    const e = f.effect.effects.find((x) => x.bucket === "weaponDmg")!;
    expect(e.value).toBeCloseTo(0.25, 6);
    // the life time of the buff is the time of the food, no condition of the effect
    expect(e.duration).toBe(0);
    expect(e.conditions).toEqual([]);
  });

  it("Whimsical Drink: Weapon Amplifier, Weapon DMG +10 % (drink)", () => {
    const f = byBuff(441010232);
    expect(f.kind).toBe("drink");
    expect(text(f)).toBe("Use to gain 10% Weapon DMG bonus.");
    expect(
      f.effect.effects.find((x) => x.bucket === "weaponDmg")!.value,
    ).toBeCloseTo(0.1, 6);
  });

  it("Bone-in Deviated Sausage: Boss Scourge, DMG against bosses +15 %", () => {
    const f = byBuff(403132600);
    const e = f.effect.effects.find(
      (x) => x.attr === "unit_prototype_dam_add_rate_boss",
    )!;
    expect(e.bucket).toBe("enemyDmg");
    expect(e.value).toBeCloseTo(0.15, 6);
  });

  it("Tender Shellfish Meat: Weakening Hex, Vulnerability +5 % for 10 s on hit", () => {
    const f = byBuff(403132000);
    const e = f.effect.effects.find((x) => x.bucket === "vulnerability")!;
    expect(e.value).toBeCloseTo(0.05, 6);
    expect(e.duration).toBe(10);
    expect(e.conditions.map((c) => c.id)).toContain("hit");
  });

  describe("in a build", () => {
    let g: GameContext;
    it("loads the game data", async () => {
      const ev = new BuffEvaluator(getTable);
      const [weapons, keywords] = await Promise.all([
        loadWeapons(getTable),
        loadKeywords(getTable),
      ]);
      g = {
        weapons: new Map(weapons.map((w) => [w.id, w])),
        weaponNames: new Map(),
        traitNames: new Map(),
        keywords: { data: keywords, ev, tr: null },
        mods: null,
        armor: null,
        food: foodContext(data, null),
        getTable,
      };
    });

    it("Weapon Pro raises the simulated DPS; off counts nothing", async () => {
      const b = defaultBuild();
      b.weaponId = "13421201"; // KAM - Pioneer
      const none = (await simOfBuild(g, b))!;
      const e0 = (await evaluateBuild(g, b))!;
      eatFood(b.food, data, "30110345");
      const e1 = (await evaluateBuild(g, b))!;
      const sim = (await simOfBuild(g, b))!;
      expect(e1.numbers.eff.weaponDmg - e0.numbers.eff.weaponDmg).toBeCloseTo(
        0.25,
        6,
      );
      expect(e1.food).toHaveLength(1);
      expect(sim.dps).toBeGreaterThan(none.dps * 1.15);
      b.food.on = false;
      const off = (await simOfBuild(g, b))!;
      const e2 = (await evaluateBuild(g, b))!;
      expect(off.dps).toBe(none.dps);
      expect(e2.foodOff).toBe(true);
      expect(e2.food).toHaveLength(1);
    });
  });
});

/** Synthetic data: two foods with different buffs, one with the buff of the first, three drinks. */
function synthetic(): FoodData {
  const item = (
    id: string,
    kind: "food" | "drink",
    buffId: number,
    value = 0.1,
  ): FoodItem => ({
    id,
    name: id,
    icon: "",
    quality: 3,
    kind,
    buffId,
    buffName: "",
    text: "",
    descValues: [],
    duration: 1800,
    alsoIn: [],
    effect: {
      kind: "auto",
      unresolved: false,
      effects: [
        {
          attr: "attack_type_dam_add_rate_remote",
          bucket: "weaponDmg",
          value,
          perStack: 0,
          maxStacks: 0,
          duration: 0,
          conditions: [],
          target: "self",
        },
      ],
    },
  });
  const items = [
    item("f1", "food", 1, 0.25),
    item("f2", "food", 2),
    item("f3", "food", 3),
    item("f1b", "food", 1, 0.25),
    item("d1", "drink", 11),
    item("d2", "drink", 12),
    item("d3", "drink", 13),
  ];
  return {
    items,
    byId: new Map(items.map((x) => [x.id, x])),
    attrName: (a) => a,
  };
}

describe("the rules of the food slots", () => {
  const data = synthetic();

  it("one food and one drink effect: a new one replaces the oldest of its kind", () => {
    const s = defaultFoodState();
    expect(eatFood(s, data, "f1")).toBe("added");
    expect(eatFood(s, data, "d1")).toBe("added");
    expect(eatFood(s, data, "f2")).toBe("replaced");
    expect(activeFood(s, data).map((x) => x.id)).toEqual(["d1", "f2"]);
    expect(s.items).toEqual(["d1", "f2"]);
  });

  it("the same buff counts once (another dish with it changes nothing)", () => {
    const s = defaultFoodState();
    eatFood(s, data, "f1");
    expect(eatFood(s, data, "f1b")).toBe("same");
    expect(eatFood(s, data, "f1")).toBe("same");
    expect(activeFood(s, data)).toHaveLength(1);
  });

  it("the Chef class: two of each; switched off, the newest stays", () => {
    const s = defaultFoodState();
    setChef(s, data, true);
    for (const id of ["f1", "f2", "d1", "d2"])
      expect(eatFood(s, data, id)).toBe("added");
    expect(eatFood(s, data, "f3")).toBe("replaced");
    expect(
      activeFood(s, data)
        .map((x) => x.id)
        .sort(),
    ).toEqual(["d1", "d2", "f2", "f3"]);
    setChef(s, data, false);
    expect(
      activeFood(s, data)
        .map((x) => x.id)
        .sort(),
    ).toEqual(["d2", "f3"]);
  });

  it("bonuses: the effects of the active items; off: none", () => {
    const s = defaultFoodState();
    eatFood(s, data, "f1");
    eatFood(s, data, "d1");
    expect(
      foodBonuses(s, data).bonuses.reduce((a, b) => a + b.value, 0),
    ).toBeCloseTo(0.35, 9);
    s.effects["food:f1:0"] = { on: false, stacks: 0, uptime: 1 };
    expect(
      foodBonuses(s, data).bonuses.reduce((a, b) => a + b.value, 0),
    ).toBeCloseTo(0.1, 9);
    s.on = false;
    expect(foodBonuses(s, data).bonuses).toEqual([]);
    removeFood(s, "f1");
    expect(s.effects["food:f1:0"]).toBeUndefined();
  });

  it("the view puts food before drinks and adds the own bonuses", () => {
    const ctx = foodContext(data, null);
    const s = defaultFoodState();
    eatFood(s, data, "d1");
    eatFood(s, data, "f2");
    s.custom["food:f2"] = [{ bucket: "critRate", value: "5" }];
    const r = computeFood(ctx, s);
    expect(r.view.slots.map((x) => x.id)).toEqual(["f2", "d1"]);
    expect(r.result.totals.critRate).toBeCloseTo(0.05, 9);
    expect(r.result.totals.weaponDmg).toBeCloseTo(0.2, 9);
  });

  it("older builds have no food; the state is restored with at most four items", () => {
    const b = restoreBuild({ weaponId: "w1" });
    expect(b.food).toEqual(defaultFoodState());
    expect(isEmptyBuild(restoreBuild({}))).toBe(true);
    const r = restoreFoodState({
      on: false,
      chef: true,
      items: ["a", "b", "a", 3, "c", "d", "e"],
    });
    expect(r.on).toBe(false);
    expect(r.chef).toBe(true);
    expect(r.items).toEqual(["b", "c", "d", "e"]);
    const kept = restoreBuild(
      JSON.parse(JSON.stringify({ ...defaultBuild(), food: r })),
    );
    expect(kept.food).toEqual(r);
  });
});
