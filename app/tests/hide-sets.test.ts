/**
 * Set bonuses of the hide families: 4 hides of one family (buff sub tag 201..208) in the parts
 * cast a set buff (master buff 414000000). Rules synthetic (always), data from gamefiles/json (skipped without).
 */
import { describe, expect, it } from "vitest";
import {
  ARMOR_SLOTS,
  armorBonuses,
  loadArmor,
  type ArmorData,
} from "../src/lib/armor";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { countHideFamilies, hideSetRules } from "../src/lib/hides";
import {
  armorContext,
  armorResult,
  armorView,
} from "../src/components/calculator/armor-view";
import { defaultArmorState } from "../src/lib/builds";
import {
  englishTranslator,
  getTable,
  haveGameData,
  languageTranslator,
} from "./game-tables";

describe("hide set rules", () => {
  it("reads family, count and buff from the checkers of the master tree", () => {
    const checker = (op: number, tag: number) => ({
      effect_params: {
        type: "NodeChecker",
        params: {
          trigger_checker: [
            {
              type: "buff_sub_tag_type_checker",
              params: { check_buff_tag: tag, check_num: 4, op },
            },
          ],
        },
      },
      event_action: { trigger: [op === 0 ? 20 : 23] },
    });
    const tree = {
      node_list: {
        "74": checker(0, 203),
        "73": checker(3, 203),
        "20": {
          effect_params: {
            type: "NodeCastBuffToTarget",
            params: { buff_id: 414030100, buff_lv: 1 },
          },
        },
        "23": { effect_params: { type: "NodeDispelBuff", params: {} } },
      },
    };
    expect(hideSetRules(tree)).toEqual([
      { tag: 203, need: 4, buffId: 414030100, level: 1 },
    ]);
    expect(hideSetRules(null)).toEqual([]);
  });

  it("counts the hides per family and ignores 0", () => {
    expect([...countHideFamilies([203, 203, 0, 207, 203])]).toEqual([
      [203, 3],
      [207, 1],
    ]);
  });
});

describe.skipIf(!haveGameData)("hide set bonuses from the game data", () => {
  const en = englishTranslator();
  let data: ArmorData;
  const idOf = (name: string) =>
    data.hides!.hides.find((h) => en(h.name) === name)!.id;
  const worn = (hides: (string | null)[]) =>
    ARMOR_SLOTS.map((slot, i) => {
      const part = data.parts.find((p) => p.slot === slot)!;
      return {
        id: part.id,
        tier: 5,
        star: 1,
        hide: hides[i] ? idOf(hides[i]!) : null,
      };
    });
  const setEffects = (sel: ReturnType<typeof worn>) =>
    armorBonuses(sel, data).effects.filter((e) => e.source.type === "hideSet");

  it("reads the 8 families with 4 hides each", async () => {
    data = await loadArmor(getTable, new BuffEvaluator(getTable));
    const sets = data.hides!.sets!;
    expect(sets.map((s) => s.tag)).toEqual([
      201, 202, 203, 204, 205, 206, 207, 208,
    ]);
    expect(sets.every((s) => s.need === 4)).toBe(true);
    // 7 of 8 are read by the calculator (Impacter, bull: stamina to damage, text only)
    expect(sets.filter((s) => s.effect.kind === "auto")).toHaveLength(7);
  });

  it("4 rabbit hides in 4 parts: Weakspot DMG +20 % while airborne", () => {
    const rabbit = "Rabbit Fur";
    const four = setEffects(worn([rabbit, rabbit, rabbit, rabbit, null, null]));
    expect(four).toHaveLength(1);
    expect(four[0].source).toEqual({ type: "hideSet", tag: 203, need: 4 });
    expect(four[0].key).toBe("hideset:203:4:0");
    expect(four[0].effect.bucket).toBe("weakspotDmg");
    expect(four[0].effect.value).toBeCloseTo(0.2);
    expect(four[0].effect.conditions.map((c) => c.id)).toContain("state");
    expect(four[0].inModel).toBe(true);
    // 3 are not enough
    expect(
      setEffects(worn([rabbit, rabbit, rabbit, null, null, null])),
    ).toHaveLength(0);
  });

  it("counts the family over all slots and over different hides of the family", () => {
    const mixed = worn([
      "Rabbit Fur",
      "Lunar Rabbit Fur",
      "Lucky Rabbit Fur",
      null,
      null,
      "Dreamy Rabbit Fur",
    ]);
    const calc = armorBonuses(mixed, data);
    expect(calc.hideFamilies.get(203)).toBe(4);
    expect(setEffects(mixed)).toHaveLength(1);
    // other families do not add up
    const split = worn([
      "Rabbit Fur",
      "Rabbit Fur",
      "Wolf Skin",
      "Wolf Skin",
      "Rabbit Fur",
      "Wolf Skin",
    ]);
    expect(setEffects(split)).toHaveLength(0);
  });

  it("a second family: 4 wolf skins give Wolf Pack (Weakspot DMG +6 % in a team)", () => {
    const e = setEffects(
      worn(["Wolf Skin", "Wolf Skin", "Wolf Skin", "Wolf Skin", null, null]),
    );
    expect(e).toHaveLength(1);
    expect(e[0].source).toEqual({ type: "hideSet", tag: 202, need: 4 });
    expect(e[0].effect.bucket).toBe("weakspotDmg");
    expect(e[0].effect.value).toBeCloseTo(0.06);
  });

  it("the view lists the family, and the uptime setting changes the result", () => {
    const ctx = armorContext(data, languageTranslator("en"));
    const state = defaultArmorState();
    worn([
      "Rabbit Fur",
      "Rabbit Fur",
      "Rabbit Fur",
      "Rabbit Fur",
      null,
      null,
    ]).forEach((s, i) => {
      Object.assign(state.slots[i], s);
    });
    const v = armorView(ctx, state);
    expect(v.hideSets).toHaveLength(1);
    const h = v.hideSets[0];
    expect([h.active, h.count, h.need, h.kind]).toEqual([true, 4, 4, "auto"]);
    expect(h.name).toBe("Soaring Leap");
    const full = armorResult(v, state).totals.weakspotDmg;
    state.effects[h.effects[0].key] = { on: true, stacks: 0, uptime: 0.5 };
    expect(
      armorResult(armorView(ctx, state), state).totals.weakspotDmg,
    ).toBeCloseTo(full - 0.1);
    // three hides: listed, not active, no bonus
    state.slots[3].hide = null;
    const three = armorView(ctx, state);
    expect(three.hideSets[0]).toMatchObject({
      active: false,
      count: 3,
      effects: [],
    });
  });
});
