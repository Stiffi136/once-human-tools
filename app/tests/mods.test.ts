/**
 * Mods from the game data (tables in gamefiles/json). The data tests are skipped
 * without game files; the helpers are tested always.
 * Expected values: the English game texts (desc_value) and the in-game mod screen.
 */
import { describe, expect, it } from "vitest";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { computeDamage } from "../src/lib/damage";
import {
  bucketOf,
  coreLevelOf,
  formatDesc,
  loadMods,
  modDetails,
  splitModName,
  sumBuckets,
  type ModData,
} from "../src/lib/mods";
import {
  defaultSlots,
  modContext,
  modTotals,
  customValue,
  restoreSlots,
  slotView,
} from "../src/components/calculator/mod-view";
import { englishTranslator, getTable, haveGameData } from "./game-tables";

describe("mod helpers", () => {
  it("splits the variant from the mod name", () => {
    expect(splitModName("Bullet Siphon <Violent>")).toEqual({
      name: "Bullet Siphon",
      variant: "Violent",
    });
    expect(splitModName("Weakspot DMG Boost<General>")).toEqual({
      name: "Weakspot DMG Boost",
      variant: "General",
    });
    expect(splitModName("No variant")).toEqual({
      name: "No variant",
      variant: "",
    });
  });

  it("fills description templates and removes the markup", () => {
    expect(
      formatDesc("Weapon DMG #7#+{1}%#7#. Up to #7#{2}%#7#.", ["5", "20"]),
    ).toBe("Weapon DMG +5%. Up to 20%.");
    expect(formatDesc("Crit Rate +{1}%", ["14.399999"])).toBe(
      "Crit Rate +14.4%",
    );
    expect(formatDesc("{1} and {2}", ["1"])).toBe("1 and ?");
  });

  it("maps attributes to buckets", () => {
    expect(bucketOf("attack_type_dam_add_rate_remote")).toBe("weaponDmg");
    expect(bucketOf("crit_rate")).toBe("critRate");
    expect(bucketOf("crit_dam_rate")).toBe("critDmg");
    expect(bucketOf("weak_dam_rate")).toBe("weakspotDmg");
    expect(bucketOf("unit_prototype_dam_add_rate_elite")).toBe("enemyDmg");
    expect(bucketOf("debuff_type_crit_dam_add_rate_mark")).toBe(
      "vs.mark.critDmg",
    );
    expect(bucketOf("debuff_type_weak_dam_add_rate_all")).toBe(
      "vs.all.weakspotDmg",
    );
    expect(bucketOf("attack_type_dam_add_rate_dot")).toBe("statusDmg");
    expect(bucketOf("keyword_proc_dam_add_rate_scorch")).toBe("kw.burn.dmg");
    expect(bucketOf("keyword_proc_chance_add_rate_quick_draw")).toBe(
      "kw.fastGunner.chance",
    );
    expect(bucketOf("skill_dam_base_dam_shrap")).toBe("kw.shrapnel.base");
    expect(bucketOf("tag_buff_layers_scorch")).toBe("kw.burn.stacks");
    expect(bucketOf("element_type_dam_add_rate_ice")).toBe("frostDmg");
    expect(bucketOf("max_hp")).toBe("other");
  });

  it("does not add DMG bonuses against different enemy classes", () => {
    const t = sumBuckets([
      { bucket: "weaponDmg", attr: "a", value: 0.1 },
      { bucket: "weaponDmg", attr: "a", value: 0.05 },
      {
        bucket: "enemyDmg",
        attr: "unit_prototype_dam_add_rate_elite",
        value: 0.03,
      },
      {
        bucket: "enemyDmg",
        attr: "unit_prototype_dam_add_rate_boss",
        value: 0.03,
      },
      {
        bucket: "enemyDmg",
        attr: "unit_prototype_dam_add_rate_boss",
        value: 0.02,
      },
      { bucket: "enemyDmg", attr: "custom", value: 0.01 },
      { bucket: "other", attr: "x", value: 1 },
    ]);
    expect(t.weaponDmg).toBeCloseTo(0.15);
    expect(t.enemyDmg).toBeCloseTo(0.06); // boss 0.05 + custom 0.01
    expect(t.critRate).toBe(0);
  });

  it("reads own bonuses as percent, or as a number for absolute buckets", () => {
    expect(customValue({ bucket: "weaponDmg", value: "10" })).toBeCloseTo(0.1);
    expect(customValue({ bucket: "critRate", value: "2,5" })).toBeCloseTo(
      0.025,
    );
    expect(customValue({ bucket: "psiIntensity", value: "120" })).toBe(120);
    expect(customValue({ bucket: "kw.burn.stacks", value: "2" })).toBe(2);
    expect(customValue({ bucket: "weaponDmg", value: "x" })).toBe(0);
  });

  it("restores slot settings defensively", () => {
    expect(restoreSlots(undefined)).toEqual(defaultSlots());
    const s = restoreSlots([
      { slot: "bottoms", code: "2400160", level: 99, shiny: 1 },
      { slot: "nope" },
    ]);
    const b = s.find((x) => x.slot === "bottoms")!;
    expect(b).toMatchObject({ code: "2400160", level: 17, shiny: true });
    expect(s).toHaveLength(7);
  });
});

describe.skipIf(!haveGameData)("mods from the game data", () => {
  const T = englishTranslator();
  let data: ModData;

  it("loads the normal mods of all slots", async () => {
    data = await loadMods(getTable);
    expect(data.mods.length).toBe(871);
    const slots = new Set(data.mods.map((m) => m.slot));
    expect([...slots].sort()).toEqual(
      ["bottoms", "gloves", "helmet", "mask", "shoes", "top", "weapon"].sort(),
    );
    expect(data.mods.filter((m) => m.slot === "weapon").length).toBe(184);
    expect(data.maxLevel).toBe(17);
  });

  it("reads quality and sub-attribute levels per mod level", () => {
    const l = (n: number) => data.levels.find((x) => x.level === n)!;
    expect(l(17)).toMatchObject({ quality: 5, subLevels: [5, 5, 5, 2] });
    expect(l(9)).toMatchObject({ quality: 5, subLevels: [3, 2, 2, 2] });
    expect(l(1)).toMatchObject({ quality: 1, subLevels: [1, 0, 0, 0] });
    // core effect level = quality
    expect([1, 3, 5, 7, 9, 17].map((n) => coreLevelOf(data, n))).toEqual([
      1, 2, 3, 4, 5, 5,
    ]);
  });

  it("reads Bullet Siphon <Violent> (core effect, sub-attributes, shiny)", () => {
    const m = data.mods.find((x) => x.code === "2400160")!;
    expect(T(m.name)).toBe("Bullet Siphon <Violent>");
    expect(m).toMatchObject({
      slot: "bottoms",
      applyRange: 2203,
      mainEntry: 9313,
      shinyCode: "2410345",
    });
    const d = modDetails(data, m, 17, true);
    expect(d.quality).toBe(5);
    expect(formatDesc(T(d.core!.desc), d.core!.descValues)).toBe(
      "Weapon DMG +5%. Every 5 bullets consumed in the magazine grants +4% Weapon DMG, capped at 20%.",
    );
    expect(d.subs.map((s) => s && [s.entryNo, s.level])).toEqual([
      [1102, 5],
      [1108, 5],
      [1104, 5],
      [7405, 2],
    ]);
    expect(d.subs[0]!.attrs[0]).toMatchObject({
      affix: "E0200",
      attr: "crit_dam_rate",
      bucket: "critDmg",
      value: 0.15,
    });
    expect(formatDesc(T(d.subs[1]!.desc), d.subs[1]!.descValues)).toBe(
      "Weapon DMG +6%",
    );
    expect(d.shiny && T(d.shiny.desc)).toBe("Weapon DMG +2%");

    const low = modDetails(data, m, 1, false);
    expect(low.subs.map((s) => s?.level ?? 0)).toEqual([1, 0, 0, 0]);
    expect(formatDesc(T(low.core!.desc), low.core!.descValues)).toBe(
      "Every 5 bullets consumed in the magazine grants +4% Weapon DMG, capped at 20%.",
    );
  });

  it("adds the mod bonuses to the damage model", async () => {
    const ctx = modContext(data, new BuffEvaluator(getTable), null);
    const slots = defaultSlots();
    const b = slots.find((s) => s.slot === "bottoms")!;
    b.code = "2400160";
    b.level = 17;
    const views = await Promise.all(slots.map((s) => slotView(ctx, s)));
    // core 5 % + 5 × 4 %, Weapon DMG sub-attribute 6 %; Crit DMG 15 %; DMG vs enemies 3 %
    let t = modTotals(views, slots);
    expect(t.weaponDmg).toBeCloseTo(0.31);
    expect(t.critDmg).toBeCloseTo(0.15);
    expect(t.enemyDmg).toBeCloseTo(0.03);

    // 2 of 5 stacks, the stacked part active half of the time
    b.effects["core:1"] = { on: true, stacks: 2, uptime: 0.5 };
    t = modTotals(views, slots);
    expect(t.weaponDmg).toBeCloseTo(0.05 + 0.04 + 0.06);

    const r = computeDamage({
      attack: 100,
      pellets: 1,
      rpm: 600,
      magazine: 30,
      reloadSeconds: 2,
      critRate: 0,
      critDmg: t.critDmg,
      weakspotDmg: 0,
      weaponDmg: t.weaponDmg,
      enemyDmg: t.enemyDmg,
      vulnerability: 0,
      weakspotHitRate: 0,
    });
    expect(r.normal).toBeCloseTo(100 * 1.15 * 1.03);
    expect(r.crit).toBeCloseTo(100 * 1.15 * 1.03 * 1.15);
  });

  it("leaves no game markup in the mod texts", () => {
    const bad: string[] = [];
    for (const m of data.mods) {
      for (const lv of data.levels.map((l) => l.level)) {
        const d = modDetails(data, m, lv, !!m.shinyCode);
        for (const e of [d.core, ...d.subs, d.shiny]) {
          if (!e) continue;
          const txt = formatDesc(T(e.desc), e.descValues);
          if (/[#＃]|&[a-z]+;/.test(txt)) bad.push(`${m.code}: ${txt}`);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });
});
