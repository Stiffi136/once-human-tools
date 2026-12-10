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
  clearCradle,
  computeCradle,
  cradleContext,
  cradleLimit,
  cradleListOf,
  cradleView,
  cradleResult,
  initials,
  overrideFits,
  uniqueInitials,
  toggleOverride,
} from "../src/components/calculator/cradle-view";
import { defaultCradleState, restoreCradleState } from "../src/lib/builds";
import { gameText } from "../src/lib/data";
import { richPlain } from "../src/lib/rich-text";
import { richView } from "../src/components/calculator/rich-view";
import { languageTranslator, getTable, haveGameData } from "./game-tables";

type Rows = Record<string, Record<string, unknown>>;

describe.skipIf(!haveGameData)("cradle overrides from the game data", () => {
  let data: CradleData;
  const tr = languageTranslator("en");
  const text = (o: CradleOverride) =>
    richPlain(richView(null, o.text, o.descValues, tr).paragraphs);
  const en = (v: CradleOverride["name"]) => gameText(v, tr);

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

  it("lists the overrides of a scenario in the stages and the order of the game", async () => {
    const configs = (await getTable(
      "data/cradle_override_config_new_data",
    )) as Rows;
    // every config is in exactly one list, with its stages unchanged
    const keys = Object.keys(configs).filter((k) => k !== "extra_info");
    expect(data.lists.flatMap((l) => l.configs).sort()).toEqual(keys.sort());
    for (const l of data.lists)
      for (const k of l.configs)
        expect(l.stages.map((s) => s.overrides.map(Number))).toEqual(
          configs[k].override_unlock_lst,
        );
    // default: the list of the current scenarios (override keys 6001 and 6002 in svn 2464723)
    const d = data.lists[0];
    expect(d.seasons).toEqual([6001, 6002]);
    expect(d.slots).toBe(8);
    expect(d.stages.map((s) => s.overrides.length)).toEqual([5, 5, 5, 5, 5]);
    expect(d.stages.map((s) => s.level)).toEqual([0, 15, 25, 35, 35]);
    expect(d.stages[0].overrides).toEqual([
      "5008",
      "5002",
      "5003",
      "5022",
      "5010",
    ]);
    // as in the game: the headings of the stages, Bounty Hunter third in the last row
    expect(d.stages.map((s) => en(s.text))).toEqual([
      "Scenario starts",
      "Unlock when your character reaches Lv. 15 or when it is scenario phase 2.",
      "Unlock when your character reaches Lv. 25 or when it is scenario phase 3.",
      "Unlock when your character reaches Lv. 35 or when it is scenario phase 4.",
      "Unlock when your character reaches Lv. 35 or when it is scenario phase 4.",
    ]);
    expect(en(data.byId.get(d.stages[4].overrides[2])!.name)).toBe(
      "Bounty Hunter",
    );
    const names = d.scenarios.map((s) => en(s.name));
    for (const n of ["Manibus", "The Way of Winter", "Endless Dream"])
      expect(names).toContain(n);
    // lists that no season template uses come last
    const used = data.lists.map((l) => l.templates > 0);
    expect(used.indexOf(false)).toBe(used.lastIndexOf(true) + 1);
  });

  it("shows the lists with the names of their scenarios", () => {
    const ctx = cradleContext(data, tr);
    const d = ctx.lists[0];
    // variants of a scenario ("Manibus (Gravity Abyss)") count for the scenario
    expect(d.scenarios.slice(0, 5).sort()).toEqual([
      "Endless Dream",
      "Evolution's Call",
      "Manibus",
      "Prismverse's Clash",
      "The Way of Winter",
    ]);
    expect(d.scenarios.some((n) => n.includes("Gravity Abyss"))).toBe(false);
    expect(d.earlier).toBe(false);
    expect(d.stages[1].title).toMatch(/Lv\. 15 .* phase 2/);
    expect(d.ids.size).toBe(25);
    // the lists of the first versions of Manibus and Evolution's Call are marked
    const old = ctx.lists.find((l) => l.seasons.includes(1011))!;
    expect(old.earlier).toBe(true);
    // a scenario without the cradle says so
    const none = ctx.lists.find((l) => l.seasons.includes(4003))!;
    expect(none.unlock.join(" ")).toMatch(/not available/);
    // empty cradle: the default list; else the list with the most of the build's overrides
    expect(cradleListOf(ctx, Array(8).fill(null))!.id).toBe(d.id);
    expect(cradleListOf(ctx, ["9001", "4001", null])!.id).toBe(old.id);
    expect(cradleListOf(ctx, ["9001"], d.id)!.id).toBe(d.id);
    // Light Weapon Mastery does nothing with a sniper rifle
    expect(overrideFits(ctx, "5008", 1)).toBe(true);
    expect(overrideFits(ctx, "5008", 5)).toBe(false);
    expect(overrideFits(ctx, "5008", 0)).toBe(true);
    expect(overrideFits(ctx, "5018", 5)).toBe(true);
    expect(ctx.byId.get("5118")!.initials).toBe("BH");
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
    lists: [],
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
    const ctx = cradleContext(data, null);
    const v = cradleView(ctx, state, 0);
    expect(v.slots[1]!.duplicate).toBe(true);
    const r = cradleResult(v, state);
    expect(r.totals.weaponDmg).toBeCloseTo(0.1, 6);
    expect(r.totals.critDmg).toBeCloseTo(0.1, 6);
  });

  it("gives no bonus when the cradle is off, and keeps the chosen overrides", () => {
    const ctx = cradleContext(data, null);
    const state = defaultCradleState();
    expect(state.on).toBe(true);
    state.slots[0] = "a";
    state.slots[1] = "b";
    state.custom["cradle:a"] = [{ bucket: "critDmg", value: "10" }];
    const onResult = computeCradle(ctx, state, 1).result;
    expect(onResult.totals.weaponDmg).toBeCloseTo(0.2, 6);
    expect(onResult.totals.critDmg).toBeCloseTo(0.1, 6);

    state.on = false;
    // the panel still shows the overrides
    const shown = cradleView(ctx, state, 1);
    expect(shown.slots.filter(Boolean).map((s) => s!.id)).toEqual(["a", "b"]);
    // the result of the panel and the cradle of the calculation are empty
    expect(cradleResult(shown, state).bonuses).toEqual([]);
    const off = computeCradle(ctx, state, 1);
    expect(off.result.bonuses).toEqual([]);
    expect(Object.values(off.result.totals).every((x) => x === 0)).toBe(true);
    expect(off.view.slots.every((s) => s === null)).toBe(true);
    expect(off.view.bonuses).toEqual([]);
    // the choice and its settings stay: on again gives the same result
    expect(state.slots.slice(0, 2)).toEqual(["a", "b"]);
    state.on = true;
    expect(computeCradle(ctx, state, 1).result).toEqual(onResult);

    // stored builds: without the field the cradle is on; off is kept
    expect(restoreCradleState({ slots: ["a"] }).on).toBe(true);
    expect(restoreCradleState({ slots: ["a"], on: false }).on).toBe(false);
    const copy = restoreCradleState(
      JSON.parse(JSON.stringify({ ...state, on: false })),
    );
    expect(copy.on).toBe(false);
    expect(copy.slots.slice(0, 2)).toEqual(["a", "b"]);
  });

  it("equips an override in the first free slot and takes it off with a second click", () => {
    const state = defaultCradleState();
    expect(toggleOverride(state, "a")).toBe("equipped");
    expect(toggleOverride(state, "b")).toBe("equipped");
    expect(state.slots.slice(0, 3)).toEqual(["a", "b", null]);
    state.effects["cradle:a:0"] = { on: false, stacks: 0, uptime: 1 };
    state.custom["cradle:a"] = [{ bucket: "critDmg", value: "10" }];
    state.effects["cradle:b:0"] = { on: true, stacks: 0, uptime: 0.5 };
    // off: the slot is free again, the settings of the override are dropped
    expect(toggleOverride(state, "a")).toBe("unequipped");
    expect(state.slots.slice(0, 2)).toEqual([null, "b"]);
    expect(Object.keys(state.effects)).toEqual(["cradle:b:0"]);
    expect(state.custom).toEqual({});
    // the next override takes the first free slot: the order of the slots is kept
    expect(toggleOverride(state, "c")).toBe("equipped");
    expect(state.slots.slice(0, 2)).toEqual(["c", "b"]);
    // full: nothing changes
    for (const id of ["d", "e", "f", "g", "h", "i"]) toggleOverride(state, id);
    expect(state.slots.every(Boolean)).toBe(true);
    const before = [...state.slots];
    expect(toggleOverride(state, "x")).toBe("full");
    expect(state.slots).toEqual(before);
    // a list with fewer slots than the build
    expect(cradleLimit(state, 4)).toBe(4);
    expect(cradleLimit(state, 0)).toBe(8);
    const small = defaultCradleState();
    expect(toggleOverride(small, "a", 1)).toBe("equipped");
    expect(toggleOverride(small, "b", 1)).toBe("full");
    // unequip all
    clearCradle(state);
    expect(state.slots).toEqual(Array(8).fill(null));
    expect(state.effects).toEqual({});
  });

  it("makes two letters for an override without an icon", () => {
    expect(initials("Bounty Hunter")).toBe("BH");
    expect(initials("Resilience")).toBe("Re");
    expect(initials("Anti-Void: Shotgun")).toBe("AV");
    expect(initials("Élan vital")).toBe("ÉV");
    expect(initials("Meisterschaft mit leichten Waffen")).toBe("MW");
    expect(initials("")).toBe("?");
    // different letters where the names allow it; the first name keeps the plain letters
    expect(
      uniqueInitials([
        "Meisterschaft mit leichten Waffen",
        "Meisterschaft mit schweren Waffen",
        "Meisterschaft mit Präzisionswaffen",
        "Resilience",
        "Rescue",
        "Bounty Hunter",
        "Bounty Hunter",
      ]),
    ).toEqual(["MW", "MS", "MP", "Re", "Rs", "BH", "Bo"]);
  });
});
