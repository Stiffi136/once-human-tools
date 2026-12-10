/**
 * Cradle overrides from the game data (tables in gamefiles/json; skipped without them) and the
 * calculation of chosen overrides (synthetic data, always). Expected values: the raw rows of
 * cradle_override_entry_data and the English texts.
 */
import { describe, expect, it } from "vitest";
import {
  BuffEvaluator,
  MELEE_WEAPON,
  weaponTypeOk,
  type AttrEffect,
} from "../src/lib/buff-effects";
import {
  cradleBonuses,
  loadCradle,
  type CradleData,
  type CradleOverride,
} from "../src/lib/cradle";
import {
  cradleView,
  cradleResult,
} from "../src/components/calculator/cradle-view";
import { defaultCradleState } from "../src/lib/builds";
import { richPlain } from "../src/lib/rich-text";
import { richView } from "../src/components/calculator/rich-view";
import { languageTranslator, getTable, haveGameData } from "./game-tables";

type Rows = Record<string, Record<string, unknown>>;

describe.skipIf(!haveGameData)("cradle overrides from the game data", () => {
  let data: CradleData;
  const tr = languageTranslator("en");
  const text = (o: CradleOverride) =>
    richPlain(richView(null, o.text, o.descValues, tr).paragraphs);

  it("lists the overrides that a config offers", async () => {
    data = await loadCradle(getTable, new BuffEvaluator(getTable));
    const configs = (await getTable(
      "data/cradle_override_config_new_data",
    )) as Rows;
    const offered = new Set<string>();
    for (const k in configs)
      for (const l of (configs[k].override_unlock_lst as number[][]) ?? [])
        for (const n of l) offered.add(String(n));
    expect(data.overrides.map((o) => o.id).sort()).toEqual([...offered].sort());
    expect(data.overrides.length).toBeGreaterThan(80); // 87 in svn 2464723
    // every override has a text
    expect(data.overrides.every((o) => text(o).length > 10)).toBe(true);
  });

  it("Steady Hand (5014): Weapon DMG +10 % and Weakspot DMG +25 % with a buff", async () => {
    const o = data.byId.get("5014")!;
    const raw = ((await getTable("data/cradle_override_entry_data")) as Rows)[
      "5014"
    ];
    expect(o.buffId).toBe(raw.buff_id);
    expect(text(o)).toBe(
      "When you have a buff (e.g. Fortress Warfare, Fast Gunner), Weapon DMG +10% and Weakspot DMG +25%.",
    );
    const by = (b: string) => o.effect.effects.find((e) => e.bucket === b)!;
    expect(by("weaponDmg").value).toBeCloseTo(0.1, 6);
    expect(by("weakspotDmg").value).toBeCloseTo(0.25, 6);
    expect(o.effect.kind).toBe("auto");
  });

  it("Status Enhancement (5018): Status DMG +15 % for 3 s after a weakspot hit", () => {
    const o = data.byId.get("5018")!;
    expect(text(o)).toBe("Status DMG +15% for 3s after hitting a weakspot.");
    const e = o.effect.effects.find((x) => x.bucket === "statusDmg")!;
    expect(e.value).toBeCloseTo(0.15, 6);
    expect(e.duration).toBe(3);
  });

  it("Light Weapon Mastery (5008): only for pistols, LMGs and melee weapons", () => {
    const o = data.byId.get("5008")!;
    const e = o.effect.effects.find((x) => x.bucket === "weaponDmg")!;
    expect(e.value).toBeCloseTo(0.15, 6);
    const types = e.conditions
      .filter((c) => c.id === "weaponType")
      .map((c) => c.value);
    expect(types.sort()).toEqual([1, 6]);
    expect(weaponTypeOk(e, 1)).toBe(true); // pistol
    expect(weaponTypeOk(e, 5)).toBe(false); // sniper rifle
    // older entries have their own text with desc_replace: Ammo Cascade (3008)
    expect(text(data.byId.get("3008")!)).toContain("Melee DMG +0.3%");
  });
});

describe("cradle calculation", () => {
  const effect = (p: Partial<AttrEffect>): AttrEffect => ({
    attr: "attack_type_dam_add_rate_remote",
    bucket: "weaponDmg",
    value: 0.1,
    perStack: 0,
    maxStacks: 0,
    duration: 0,
    conditions: [],
    target: "self",
    ...p,
  });
  const override = (
    id: string,
    buffId: number,
    effects: AttrEffect[],
  ): CradleOverride => ({
    id,
    name: id,
    buffId,
    style: 1000,
    styleType: "ordinary",
    styleLabel: "",
    keyword: 0,
    icons: [],
    text: "",
    descValues: [],
    effect: { kind: "auto", effects, unresolved: false },
    seasons: [1],
  });
  const list = [
    override("a", 1, [effect({})]),
    override("b", 2, [
      effect({
        conditions: [
          { id: "weaponType", value: 1 },
          { id: "weaponType", value: MELEE_WEAPON },
        ],
      }),
      effect({ attr: "move_speed_add_rate", bucket: "other" }),
    ]),
    override("c", 1, [effect({})]), // the same buff as "a"
  ];
  const data: CradleData = {
    overrides: list,
    byId: new Map(list.map((o) => [o.id, o])),
    attrName: (a) => a,
  };

  it("adds the effects, counts a buff once and checks the weapon type", () => {
    const r = cradleBonuses(["a", "b", "c", null], data, {}, 1);
    expect(r.active).toEqual(["a", "b"]);
    expect(r.bonuses.map((x) => x.value)).toEqual([0.1, 0.1]);
    // with a sniper rifle the pistol effect counts 0
    const s = cradleBonuses(["a", "b"], data, {}, 5);
    expect(s.bonuses.map((x) => x.value)).toEqual([0.1]);
    expect(s.effects.find((e) => e.key === "cradle:b:0")!.otherWeapon).toBe(
      true,
    );
    // settings: off, uptime
    const t = cradleBonuses(["a"], data, {
      "cradle:a:0": { on: true, stacks: 0, uptime: 0.5 },
    });
    expect(t.bonuses[0].value).toBeCloseTo(0.05, 6);
  });

  it("gives own bonuses of the chosen overrides to the result", () => {
    const state = defaultCradleState();
    state.slots[0] = "a";
    state.slots[1] = "c";
    state.custom["cradle:a"] = [{ bucket: "critDmg", value: "10" }];
    state.custom["cradle:x"] = [{ bucket: "critDmg", value: "99" }];
    const ctx = {
      data,
      tr: null,
      items: [],
      rich: { keywordId: () => null, keyword: () => null, tip: () => "" },
    };
    const v = cradleView(ctx, state, 0);
    expect(v.slots[1]!.duplicate).toBe(true);
    const r = cradleResult(v, state);
    expect(r.totals.weaponDmg).toBeCloseTo(0.1, 6);
    expect(r.totals.critDmg).toBeCloseTo(0.1, 6);
  });
});
