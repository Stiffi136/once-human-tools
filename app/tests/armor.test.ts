/**
 * Armor from the game data (tables in gamefiles/json). The data tests are skipped without
 * game files; the helpers and the calculation are tested always (synthetic data).
 * Expected values: the English set texts of suit_data and the raw equip tables.
 */
import { describe, expect, it } from "vitest";
import {
  ARMOR_SLOTS,
  type ArmorData,
  type ArmorPart,
  type ArmorSet,
  type ArmorSlot,
  armorBonuses,
  dedupeAlternatives,
  describe as describeText,
  loadArmor,
  partStats,
} from "../src/lib/armor";
import type { AttrEffect } from "../src/lib/buff-effects";
import {
  armorContext,
  armorResult,
  armorView,
  defaultArmorState,
  restoreArmorState,
} from "../src/components/calculator/armor-view";
import {
  ICON_FOLDERS,
  armorIconNames,
  collectIconNames,
} from "../src/lib/icons";
import { englishTranslator, getTable, haveGameData } from "./game-tables";

const effect = (p: Partial<AttrEffect>): AttrEffect => ({
  attr: "crit_rate",
  bucket: "critRate",
  value: 0,
  perStack: 0,
  maxStacks: 0,
  duration: 0,
  conditions: [],
  target: "self",
  ...p,
});

/** A small set: 6 parts (Psi Intensity 10 each), bonus at 2 pieces (crit rate) and 4 pieces (weapon DMG, a buff). */
function synthetic(): ArmorData {
  const parts: ArmorPart[] = ARMOR_SLOTS.map((slot, i) => ({
    id: String(100 + i),
    name: slot,
    slot,
    suit: 1,
    quality: 4,
    blueprint: "1",
    tiers: [
      {
        tier: 1,
        itemId: String(100 + i),
        stats: [
          { affix: "D4100", value: 10 },
          { affix: "A0200", value: 100 },
        ],
      },
      {
        tier: 2,
        itemId: String(200 + i),
        stats: [
          { affix: "D4100", value: 20 },
          { affix: "A0200", value: 200 },
        ],
      },
    ],
    stars: [
      { star: 1, ratios: { D4100: 1, A0200: 1 } },
      { star: 2, ratios: { D4100: 1.5, A0200: 1 } },
    ],
    icons: [],
    skill: null,
  }));
  const text = "";
  const set: ArmorSet = {
    id: 1,
    name: "Test Set",
    icon: "",
    parts: Object.fromEntries(parts.map((p) => [p.slot, p.id])),
    quality: 4,
    bonuses: [
      {
        pieces: 2,
        text,
        descValues: [],
        direct: [],
        effect: {
          kind: "auto",
          effects: [effect({ value: 0.05 })],
          unresolved: false,
        },
      },
      {
        pieces: 4,
        text,
        descValues: [],
        direct: [{ affix: "A0200", value: 600 }],
        effect: {
          kind: "auto",
          effects: [
            effect({
              attr: "crit_dam_rate",
              bucket: "critDmg",
              perStack: 0.06,
              maxStacks: 10,
              duration: 20,
            }),
            effect({ attr: "max_hp", bucket: "other", value: 600 }),
          ],
          unresolved: false,
        },
      },
    ],
  };
  return {
    parts,
    sets: [set],
    partById: new Map(parts.map((p) => [p.id, p])),
    setById: new Map([[1, set]]),
    maxTier: 2,
    maxStar: 2,
    affixName: (a) => a,
    attrName: (a) => a,
    statAffixes: ["D4100", "A0200"],
  };
}

describe("armor helpers", () => {
  it("fills and cleans descriptions", () => {
    expect(describeText("Weapon DMG #7#+{1}%#7#.", ["8"])).toBe(
      "Weapon DMG +8%.",
    );
  });

  it("merges effects that only differ by their trigger", () => {
    const a = effect({
      attr: "x",
      bucket: "weaponDmg",
      value: 0.1,
      conditions: [{ id: "reload" }],
    });
    const b = effect({
      attr: "x",
      bucket: "weaponDmg",
      value: 0.1,
      conditions: [{ id: "use_heal_item_pre_effect_check" }],
    });
    const hp = effect({
      attr: "x",
      bucket: "weaponDmg",
      value: 0.1,
      conditions: [{ id: "reload" }, { id: "hp" }],
    });
    const out = dedupeAlternatives([a, b, hp]);
    expect(out).toHaveLength(2);
    expect(out[0]).toBe(a);
    expect(out[1]).toBe(hp);
  });

  it("restores the state from broken localStorage data", () => {
    expect(restoreArmorState(null)).toEqual(defaultArmorState());
    const s = restoreArmorState({
      slots: [
        { slot: "top", id: "22000701", tier: 99, star: "x" },
        { slot: "nope", id: "1" },
      ],
      effects: { "set:1:2:0": { on: false, stacks: 0, uptime: 1 } },
      custom: { "set:1:4": [{ bucket: "critDmg", value: "5" }, 3] },
    });
    const top = s.slots.find((x) => x.slot === "top")!;
    expect(top).toMatchObject({ id: "22000701", tier: 9, star: 1 });
    expect(s.slots).toHaveLength(6);
    expect(s.effects["set:1:2:0"].on).toBe(false);
    expect(s.custom["set:1:4"]).toEqual([{ bucket: "critDmg", value: "5" }]);
  });
});

describe("armor icons", () => {
  it("collects the icon names of the armor parts and searches the armor folders", () => {
    const bp = {
      "21300701": { equip_item_no: 21000701 },
      extra_info: { endow_keys: [] },
    };
    const items = {
      "21000701": {
        icon: "icon_armor_m_hat1_256.png",
        forge_icon: "icon_armor_m_hat1_128.png",
      },
    };
    expect(armorIconNames(bp as never, items as never)).toEqual([
      "icon_armor_m_hat1_256.png",
      "icon_armor_m_hat1_128.png",
    ]);
    expect(
      [
        ...collectIconNames({
          armorBlueprints: bp as never,
          items: items as never,
        }),
      ]
        .filter((k) => !k.startsWith("icon/common_v4_icon_")) // the element icons
        .sort(),
    ).toEqual(["icon/icon_armor_m_hat1_128", "icon/icon_armor_m_hat1_256"]);
    for (const f of [
      "armor_icon/male/",
      "armor_icon/female/",
      "fashion_icon/male/",
      "fashion_icon/female/",
    ]) {
      expect(ICON_FOLDERS).toContain("ui/dynamic_texpack/all_icon_res/" + f);
    }
  });
});

describe("armor calculation (synthetic data)", () => {
  const data = synthetic();
  const wear = (n: number, tier = 1, star = 1) =>
    data.parts.slice(0, n).map((p) => ({ id: p.id, tier, star }));

  it("adds the stats of the parts with tier and star", () => {
    const part = data.parts[0];
    expect(partStats(part, 2, 2)).toEqual([
      { affix: "D4100", value: 30 },
      { affix: "A0200", value: 200 },
    ]);
    // unknown tier and star fall back to the highest tier / the first star
    expect(partStats(part, 9, 9)[0].value).toBe(20);
    const r = armorBonuses(wear(3, 2, 2), data);
    expect(r.psiIntensity).toBe(90);
    expect(r.stats.A0200).toBe(600);
  });

  it("activates the set bonuses by the number of pieces", () => {
    expect(armorBonuses(wear(1), data).bonuses).toEqual([]);
    const two = armorBonuses(wear(2), data);
    expect(two.bonuses).toEqual([
      { bucket: "critRate", attr: "crit_rate", value: 0.05 },
    ]);
    expect(two.setPieces.get(1)).toBe(2);
    const four = armorBonuses(wear(4), data);
    // the 2 pieces bonus stays; the stack effect counts with all 10 stacks by default
    expect(four.bonuses.map((b) => b.bucket)).toEqual(["critRate", "critDmg"]);
    expect(four.bonuses[1].value).toBeCloseTo(0.6);
    // direct set bonus value that is a base stat
    expect(four.stats.A0200).toBe(400 + 600);
  });

  it("uses the switches, stacks and uptime of the effects", () => {
    const r = armorBonuses(wear(4), data, {
      "set:1:2:0": { on: false, stacks: 0, uptime: 1 },
      "set:1:4:0": { on: true, stacks: 5, uptime: 0.5 },
    });
    expect(r.bonuses).toHaveLength(2);
    expect(r.bonuses[0].value).toBe(0);
    expect(r.bonuses[1].value).toBeCloseTo(0.06 * 5 * 0.5);
    expect(r.effects.map((e) => e.key)).toEqual([
      "set:1:2:0",
      "set:1:4:0",
      "set:1:4:1",
    ]);
    expect(r.effects[2].inModel).toBe(false);
  });

  it("takes one part per slot", () => {
    const twice = armorBonuses(
      [
        { id: "100", tier: 1, star: 1 },
        { id: "100", tier: 1, star: 1 },
      ],
      data,
    );
    expect(twice.setPieces.get(1)).toBe(1);
  });

  it("builds the view and the result with own bonuses", () => {
    const ctx = armorContext(data, null);
    const state = defaultArmorState();
    state.slots.forEach((s, i) => {
      s.id = String(100 + i);
      s.tier = 1;
    });
    state.custom["set:1:4"] = [{ bucket: "weaponDmg", value: "8" }];
    const view = armorView(ctx, state);
    expect(view.sets[0]).toMatchObject({ id: 1, count: 6, total: 6 });
    expect(view.parts.every((p) => p && p.stats.length === 2)).toBe(true);
    const res = armorResult(view, state);
    expect(res.psiIntensity).toBe(60);
    expect(res.totals.weaponDmg).toBeCloseTo(0.08);
    expect(res.totals.critRate).toBeCloseTo(0.05);
    // own bonuses of a source count only while the source is active
    state.slots[2].id =
      state.slots[3].id =
      state.slots[4].id =
      state.slots[5].id =
        null;
    expect(armorResult(armorView(ctx, state), state).totals.weaponDmg).toBe(0);
  });
});

describe.skipIf(!haveGameData)("armor from the game data", () => {
  const T = englishTranslator();
  let data: ArmorData;
  const load = async () => (data ??= await loadArmor(getTable));
  const part = (d: ArmorData, name: string) => {
    const p = d.parts.find((x) => T(x.name) === name);
    if (!p) throw new Error(`no part ${name}`);
    return p;
  };
  const setOf = (d: ArmorData, name: string) => {
    const s = d.sets.find((x) => T(x.name) === name);
    if (!s) throw new Error(`no set ${name}`);
    return s;
  };
  /** Wear the first n parts of a set (slot order). */
  const wearSet = (
    d: ArmorData,
    set: ArmorSet,
    n: number,
    tier = 5,
    star = 1,
  ) =>
    ARMOR_SLOTS.map((slot) => set.parts[slot as ArmorSlot])
      .filter((id): id is string => !!id)
      .slice(0, n)
      .map((id) => ({ id, tier, star }));
  const text = (b: { text: unknown; descValues: string[] }) =>
    describeText(T(b.text as never), b.descValues);

  it("reads the sets and parts", async () => {
    const d = await load();
    expect(d.sets.length).toBeGreaterThanOrEqual(20);
    expect(d.parts.length).toBeGreaterThanOrEqual(150);
    // 6 slots in a full set; every part has tiers 1..5
    expect(Object.keys(setOf(d, "Lonewolf Set").parts)).toHaveLength(6);
    for (const p of d.parts)
      expect(p.tiers.map((t) => t.tier)).toEqual([1, 2, 3, 4, 5]);
    // Blackstone (Heat) and (Cold) share a blueprint with Blackstone but are separate sets
    expect(
      d.sets.filter((s) => T(s.name).startsWith("Blackstone Set")),
    ).toHaveLength(3);
    // legendary single parts have an effect text
    const gloves = part(d, "Drifter Gauntlets");
    expect(gloves.suit).toBe(0);
    expect(text(gloves.skill!)).toBe(
      "When you are affected by Burn, gain Weapon DMG +15% and Crit Rate +15%.",
    );
  });

  it("matches the part stats with the raw tables", async () => {
    const d = await load();
    const pants = part(d, "Lonewolf Pants");
    // equip_origin_data[23000705]: HP 1776, pollution resistance 12, Psi Intensity 74 (tier 5, star 1)
    const raw = (await getTable("data/equip_origin_data")) as Record<
      string,
      Record<string, unknown>
    >;
    const o = raw["23000705"];
    const stats = partStats(pants, 5, 1);
    expect(stats.map((s) => [s.affix, s.value])).toEqual(
      (o.base_attr_name_list as string[]).map((a, i) => [
        a,
        (o.base_attr_val_list as number[])[i],
      ]),
    );
    expect(stats.find((s) => s.affix === "D4100")!.value).toBe(74);
    // star 6: HP and Psi Intensity x 1.25 (equip_blueprint_attr_data[(23300701, 6)])
    const s6 = partStats(pants, 5, 6);
    expect(s6.find((s) => s.affix === "D4100")!.value).toBeCloseTo(92.5);
    expect(s6.find((s) => s.affix === "A0200")!.value).toBeCloseTo(1776 * 1.25);
    expect(s6.find((s) => s.affix === "R3600")!.value).toBe(12);
    // the Psi Intensity of a full set is the sum of its parts
    const lw = setOf(d, "Lonewolf Set");
    const full = armorBonuses(wearSet(d, lw, 6), d);
    const sum = Object.values(lw.parts).reduce(
      (a, id) =>
        a +
        partStats(d.partById.get(id!)!, 5, 1).find((s) => s.affix === "D4100")!
          .value,
      0,
    );
    expect(full.psiIntensity).toBe(sum);
    expect(sum).toBeGreaterThan(300);
  });

  it("Lonewolf Set: Magazine +10% at 1 piece, crit rate at 2 pieces, Lone Shadow at 3, reload crit rate at 4", async () => {
    const d = await load();
    const s = setOf(d, "Lonewolf Set");
    expect(s.bonuses.map((b) => b.pieces)).toEqual([1, 2, 3, 4]);
    expect(text(s.bonuses[1])).toBe("Crit Rate +5%");
    expect(text(s.bonuses[2])).toMatch(/Lone Shadow: Crit DMG \+6% for 20s/);
    const two = armorBonuses(wearSet(d, s, 2), d);
    // the 1-piece bonus: affix Q1101 (type 2, percent of the base magazine)
    expect(two.bonuses).toEqual([
      { bucket: "magazinePct", attr: "weapon_magazine_size", value: 0.1 },
      { bucket: "critRate", attr: "crit_rate", value: 0.05 },
    ]);
    const three = armorBonuses(wearSet(d, s, 3), d);
    const stack = three.effects.find(
      (e) =>
        e.source.type === "set" &&
        e.source.pieces === 3 &&
        e.effect.bucket === "critDmg",
    )!;
    expect(stack.effect.perStack).toBeCloseTo(0.06);
    expect(stack.effect.maxStacks).toBeGreaterThanOrEqual(8);
    const four = armorBonuses(wearSet(d, s, 4), d);
    expect(
      four.effects.some(
        (e) =>
          e.source.type === "set" &&
          e.source.pieces === 4 &&
          e.effect.bucket === "critRate",
      ),
    ).toBe(true);
  });

  it("Renegade Set: Reload Efficiency +10% at 1 piece, Weakspot DMG +10% at 2, Archer's Focus +4% per stack at 3", async () => {
    const d = await load();
    const s = setOf(d, "Renegade Set");
    const two = armorBonuses(wearSet(d, s, 2), d);
    expect(two.bonuses).toEqual([
      { bucket: "reloadEff", attr: "weapon_reload_time_reduce", value: 0.1 },
      { bucket: "weakspotDmg", attr: "weak_dam_rate", value: 0.1 },
    ]);
    const three = armorBonuses(wearSet(d, s, 3), d);
    const focus = three.effects.find(
      (e) => e.effect.bucket === "weakspotDmg" && e.effect.perStack > 0,
    )!;
    expect(focus.effect.perStack).toBeCloseTo(0.04);
    expect(focus.effect.maxStacks).toBe(10);
  });

  it("Scout Set: Weapon DMG +8% at 2 pieces; Falcon Set: Crit DMG +12% at 2 pieces", async () => {
    const d = await load();
    const scout = armorBonuses(wearSet(d, setOf(d, "Scout Set"), 2), d);
    expect(scout.bonuses).toEqual([
      {
        bucket: "weaponDmg",
        attr: "attack_type_dam_add_rate_remote",
        value: 0.08,
      },
    ]);
    const falcon = armorBonuses(wearSet(d, setOf(d, "Falcon Set"), 2), d);
    expect(falcon.bonuses).toEqual([
      { bucket: "critDmg", attr: "crit_dam_rate", value: 0.12 },
    ]);
    // 3 pieces: "When Stamina is over 90%, Crit Rate +5% and Crit DMG +20%"
    const f3 = armorBonuses(wearSet(d, setOf(d, "Falcon Set"), 3), d);
    const rate = f3.effects.find(
      (e) =>
        e.source.type === "set" &&
        e.source.pieces === 3 &&
        e.effect.bucket === "critRate",
    )!;
    expect(rate.effect.value).toBeCloseTo(0.05);
    expect(rate.effect.conditions.length).toBeGreaterThan(0);
  });

  it("Bastille Set: start paths of the same buff are not added up", async () => {
    const d = await load();
    const s = setOf(d, "Bastille Set");
    const b3 = armorBonuses(wearSet(d, s, 3), d).effects.filter(
      (e) =>
        e.source.type === "set" &&
        e.source.pieces === 3 &&
        e.effect.bucket === "weaponDmg",
    );
    // "Weapon DMG +10%, and an additional +10% when HP is at least 70%": two effects
    expect(b3).toHaveLength(2);
    expect(b3.map((e) => e.effect.value)).toEqual([0.1, 0.1]);
  });

  it("builds the calculator view", async () => {
    const d = await load();
    const tr = (s: string) =>
      T({ __call__: "lan_translate", args: [[s]] } as never);
    const ctx = armorContext(d, tr);
    const state = defaultArmorState();
    const lw = setOf(d, "Lonewolf Set");
    wearSet(d, lw, 4).forEach((x, i) =>
      Object.assign(state.slots.find((s) => s.slot === ARMOR_SLOTS[i])!, {
        id: x.id,
      }),
    );
    const worn = state.slots.filter((s) => s.id).length;
    expect(worn).toBe(4);
    const view = armorView(ctx, state);
    expect(view.sets).toHaveLength(1);
    expect(view.sets[0].count).toBe(4);
    expect(view.sets[0].bonuses.every((b) => b.active)).toBe(true);
    expect(view.sets[0].bonuses[1].text).toBe("Crit Rate +5%");
    const res = armorResult(view, state);
    expect(res.psiIntensity).toBeGreaterThan(0);
    expect(res.totals.critRate).toBeGreaterThan(0.05);
  });

  it("evaluates most set bonuses and part effects automatically", async () => {
    const d = await load();
    const all = [
      ...d.sets.flatMap((s) => s.bonuses),
      ...d.parts.flatMap((p) => (p.skill ? [p.skill] : [])),
    ];
    const auto = all.filter((x) => x.effect.kind === "auto").length;
    // 104 of 132 effects were text only when this was written; keep a floor to catch regressions
    expect(all.length).toBeGreaterThan(120);
    expect(auto).toBeGreaterThan(20);
    expect(all.every((x) => text(x).length > 0)).toBe(true);
  });
});
