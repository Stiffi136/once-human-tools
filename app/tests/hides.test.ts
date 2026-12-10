/**
 * Hides from the game data (tables in gamefiles/json; skipped without them) and the hides in the
 * armor calculation (synthetic data, always). Expected values: the raw rows of
 * forge_choice_material_data and the English effect texts.
 */
import { describe, expect, it } from "vitest";
import {
  ARMOR_SLOTS,
  armorBonuses,
  partStatsWithHide,
  type ArmorData,
  type ArmorPart,
} from "../src/lib/armor";
import { BuffEvaluator, type AttrEffect } from "../src/lib/buff-effects";
import {
  HIDE_QUALITY_BONUS,
  hideStatBonus,
  loadHides,
  type HideData,
} from "../src/lib/hides";
import { englishTranslator, getTable, haveGameData } from "./game-tables";

type Rows = Record<string, Record<string, unknown>>;

/** Buff id of a hide in a choice group, from the raw rows. */
async function rawBuff(item: number, group: number): Promise<number> {
  const rows = (await getTable("data/forge_choice_material_data")) as Rows;
  for (const k in rows) {
    const r = rows[k];
    if (r.identity === group && r.item_id === item)
      return Number((r.effect_params_list as string[][])[0][0]);
  }
  return 0;
}

const sum = (list: AttrEffect[], bucket: string) =>
  list.filter((e) => e.bucket === bucket).reduce((s, e) => s + e.value, 0);

describe.skipIf(!haveGameData)("hides from the game data", () => {
  let data: HideData;
  const en = englishTranslator();

  it("reads the hides and their slots", async () => {
    data = await loadHides(getTable, new BuffEvaluator(getTable));
    // 64 materials with an effect in svn 2464723, 51 of them hides and furs
    expect(data.hides.length).toBeGreaterThanOrEqual(60);
    expect(data.hides.filter((h) => h.subType === 31).length).toBeGreaterThan(
      45,
    );
    // most hides have an effect for every slot
    const bear = data.byId.get("30310013")!;
    expect(en(bear.name)).toBe("Bear Skin");
    expect(Object.keys(bear.effects).sort()).toEqual([...ARMOR_SLOTS].sort());
  });

  it("Mountain Cowhide: Weapon DMG +8 % on the mask, Crit DMG Reduction on the helmet", async () => {
    const h = data.byId.get("30310119")!;
    expect(en(h.name)).toBe("Mountain Cowhide");
    expect(h.quality).toBe(4);
    const mask = h.effects.mask!;
    // choice group 8064 = mask, tier 4 (the effect is the same for all tiers)
    expect(mask.buffId).toBe(await rawBuff(30310119, 8064));
    expect(en(mask.text)).toBe("Weapon DMG +8% when Stamina is at least 120.");
    expect(mask.effect.kind).toBe("auto");
    const w = mask.effect.effects.filter((e) => e.bucket === "weaponDmg");
    expect(w).toHaveLength(1);
    expect(w[0].value).toBeCloseTo(0.08, 6);
    expect(w[0].conditions.map((c) => c.id)).toContain("attribute");
    const helmet = h.effects.helmet!;
    expect(en(helmet.text)).toBe("Crit DMG Reduction +10%.");
    expect(helmet.effect.kind).toBe("text");
    // legendary hide: +40 % base HP and Psi Intensity (assumption)
    expect(h.statBonus).toBe(HIDE_QUALITY_BONUS[4]);
  });

  it("Golden Wool: the random split counts with its average (6 % + 6 %)", async () => {
    const h = data.byId.get("30310111")!;
    const mask = h.effects.mask!;
    expect(mask.buffId).toBe(await rawBuff(30310111, 8064));
    expect(en(mask.text)).toContain("+12% in total");
    // 7 branches: weapon 0 … 12 %, status 12 … 0 %
    expect(sum(mask.effect.effects, "weaponDmg")).toBeCloseTo(0.06, 6);
    expect(sum(mask.effect.effects, "statusDmg")).toBeCloseTo(0.06, 6);
  });

  it("Polar Fox Skin: Crit rate +5 % when not in combat", async () => {
    const mask = data.byId.get("30310117")!.effects.mask!;
    expect(en(mask.text)).toBe("Crit Rate +5% when not in combat.");
    const crit = mask.effect.effects.filter((e) => e.bucket === "critRate");
    expect(crit).toHaveLength(1);
    expect(crit[0].value).toBeCloseTo(0.05, 6);
    expect(crit[0].conditions.map((c) => c.id)).toEqual(["combat"]);
  });
});

describe("hides in the armor calculation", () => {
  const part = (slot: (typeof ARMOR_SLOTS)[number], i: number): ArmorPart => ({
    id: String(100 + i),
    name: slot,
    slot,
    suit: 0,
    quality: 4,
    blueprint: "1",
    tiers: [
      {
        tier: 5,
        itemId: String(100 + i),
        stats: [
          { affix: "A0200", value: 1000 },
          { affix: "D4100", value: 50 },
          { affix: "R3600", value: 10 },
        ],
      },
    ],
    stars: [{ star: 1, ratios: {} }],
    icons: [],
    skill: null,
  });
  const weapon: AttrEffect = {
    attr: "attack_type_dam_add_rate_remote",
    bucket: "weaponDmg",
    value: 0.08,
    perStack: 0,
    maxStacks: 0,
    duration: 0,
    conditions: [{ id: "attribute" }],
    target: "self",
  };
  const parts = ARMOR_SLOTS.map(part);
  const data: ArmorData = {
    parts,
    sets: [],
    partById: new Map(parts.map((p) => [p.id, p])),
    setById: new Map(),
    maxTier: 5,
    maxStar: 1,
    affixName: (a) => a,
    attrName: (a) => a,
    statAffixes: ["A0200", "D4100", "R3600"],
    hides: {
      hides: [],
      byId: new Map([
        [
          "h1",
          {
            id: "h1",
            name: "Cowhide",
            quality: 4,
            subType: 31,
            statBonus: hideStatBonus({ quality: 4, subType: 31 }),
            icons: [],
            effects: {
              mask: {
                slot: "mask",
                title: "",
                text: "",
                label: "",
                buffId: 1,
                icon: "",
                count: 1,
                effect: { kind: "auto", effects: [weapon], unresolved: false },
              },
            },
          },
        ],
      ]),
    },
  };

  it("adds the effect of the hide for its slot and raises HP and Psi Intensity", () => {
    const mask = parts.find((p) => p.slot === "mask")!;
    const r = armorBonuses(
      [{ id: mask.id, tier: 5, star: 1, hide: "h1" }],
      data,
      {
        "hide:mask:0": { on: true, stacks: 0, uptime: 0.5 },
      },
    );
    expect(r.effects.map((e) => e.key)).toEqual(["hide:mask:0"]);
    expect(r.bonuses).toEqual([
      { bucket: "weaponDmg", attr: weapon.attr, value: 0.04 },
    ]);
    // base value × (1 + 40 %); other stats stay
    expect(r.psiIntensity).toBeCloseTo(70, 6);
    expect(r.hp).toBeCloseTo(1400, 6);
    expect(r.stats.R3600).toBe(10);
    expect(r.hideStats).toEqual({ A0200: 400, D4100: 20 });
  });

  it("ignores a hide that has no effect for the slot, and non-hide materials", () => {
    const top = parts.find((p) => p.slot === "top")!;
    const r = armorBonuses(
      [{ id: top.id, tier: 5, star: 1, hide: "h1" }],
      data,
    );
    expect(r.effects).toEqual([]);
    expect(r.psiIntensity).toBe(50);
    expect(hideStatBonus({ quality: 4, subType: 42 })).toBe(0);
    expect(partStatsWithHide(top, 5, 1, 0.15)[1]).toEqual({
      affix: "D4100",
      value: 57.5,
      hide: 7.5,
    });
  });
});
