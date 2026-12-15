/**
 * Calibration blueprints from the game data (tables in gamefiles/json; skipped without them) and
 * the calculation of a calibration on a weapon (synthetic data, always). Expected values: the
 * raw rows of gun_correct_print_data, gun_correct_common_terms_data and the English texts.
 */
import { describe, expect, it } from "vitest";
import { BuffEvaluator } from "../src/lib/buff-effects";
import {
  calibAttackOf,
  calibBonusesOf,
  calibItemOf,
  calibKey,
  calibResult,
  calibratedWeapon,
  cardAmmoAttack,
  cardBaseOf,
  cardDamage,
  cardSubValue,
  rollFromCard,
  subFromCard,
  choosePrint,
  defaultCalibState,
  loadCalibrations,
  switchPrint,
  printsFor,
  restoreCalibState,
  type CalibPrint,
  type CalibrationData,
} from "../src/lib/calibration";
import {
  defaultBuild,
  inventoryKey,
  restoreBuild,
  weaponItem,
} from "../src/lib/builds";
import {
  computeBuild,
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { calibContext } from "../src/components/calculator/calibration-view";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { loadKeywords } from "../src/lib/keywords";
import { emptyArmorResult } from "../src/components/calculator/armor-view";
import { loadWeapons, type Weapon } from "../src/lib/weapons";
import { reloadTime, roundHalfEven } from "../src/lib/damage";
import { richPlain } from "../src/lib/rich-text";
import { richView } from "../src/components/calculator/rich-view";
import { getTable, haveGameData, languageTranslator } from "./game-tables";

type Rows = Record<string, Record<string, unknown>>;

/** Rapid Shot Style, pistol, legendary. */
const RAPID_PISTOL = "30399109";
/** Lightweight Style, SMG, legendary. */
const LIGHT_SMG = "30399136";

describe.skipIf(!haveGameData)(
  "calibration blueprints from the game data",
  () => {
    let data: CalibrationData;
    const tr = languageTranslator("en");
    const text = (p: CalibPrint) =>
      richPlain(richView(null, p.text, p.descValues, tr).paragraphs);

    it("lists the valid blueprints of gun_correct_print_data", async () => {
      data = await loadCalibrations(getTable, new BuffEvaluator(getTable));
      const raw = (await getTable("data/gun_correct_print_data")) as Rows;
      const valid = Object.keys(raw).filter((k) => raw[k]?.is_valid === 1);
      expect(data.prints.map((p) => p.id).sort()).toEqual(valid.sort());
      expect(data.prints.length).toBeGreaterThan(80); // 94 in svn 2464723
      // 15 styles, every blueprint has a text and one sub-attribute pool of 4 options
      expect(
        new Set(data.prints.map((p) => p.styleId)).size,
      ).toBeGreaterThanOrEqual(15);
      expect(data.prints.every((p) => text(p).length > 5)).toBe(true);
      expect(data.prints.every((p) => p.subs.length === 4)).toBe(true);
    });

    it("Rapid Shot Style (pistol, legendary): style, Attack roll and sub-attributes", async () => {
      const p = data.byId.get(RAPID_PISTOL)!;
      const raw = ((await getTable("data/gun_correct_print_data")) as Rows)[
        RAPID_PISTOL
      ];
      expect(gameTextOf(p.style)).toBe("Rapid Shot Style");
      expect(p.quality).toBe(4);
      expect(p.weaponTypes).toEqual([1]);
      expect(p.buffId).toBe((raw.buff_id as number[])[0]);
      expect(p.level).toBe(3);
      expect(text(p)).toBe(
        "Fire Rate +25%, Magazine Capacity +40%, Attack -15%",
      );
      // Attack roll ("Weapon DMG Bonus", D0102): affix_val_range
      expect(p.attack).toEqual({ min: 0.34, max: 0.5 });
      // the style: fire rate, magazine, Attack
      const by = (b: string) => p.effect.effects.find((e) => e.bucket === b)!;
      expect(by("fireRate").value).toBeCloseTo(0.25, 6);
      expect(by("magazinePct").value).toBeCloseTo(0.4, 6);
      expect(by("attackPct").value).toBeCloseTo(-0.15, 6);
      // one sub-attribute from the pool 7001–7004 (one value, Elemental DMG for all four elements)
      const sub = (kind: string) => p.subs.find((s) => s.kind === kind)!;
      expect(p.subs.map((s) => s.id)).toEqual(["7001", "7002", "7003", "7004"]);
      expect(sub("weakspotDmg")).toMatchObject({ min: 0.18, max: 0.24 });
      expect(sub("critRate")).toMatchObject({ min: 0.12, max: 0.16 });
      expect(sub("critDmg")).toMatchObject({ min: 0.3, max: 0.4 });
      const el = sub("elementalDmg");
      expect(el).toMatchObject({ min: 0.15, max: 0.2 });
      expect(el.attrs.map((a) => a.bucket)).toEqual([
        "blazeDmg",
        "frostDmg",
        "shockDmg",
        "blastDmg",
      ]);
    });

    it("Lightweight Style (SMG, legendary): Reload Efficiency +40 % divides the reload time", () => {
      const p = data.byId.get(LIGHT_SMG)!;
      expect(gameTextOf(p.style)).toBe("Lightweight Style");
      const reload = p.effect.effects.find(
        (e) => e.attr === "weapon_reload_time_reduce",
      )!;
      expect(reload.value).toBeCloseTo(0.4, 6);
      const mag = p.effect.effects.find((e) => e.bucket === "magazinePct")!;
      expect(mag.value).toBeCloseTo(-0.25, 6);
      const w = weapon({ weaponType: 3, reloadSeconds: 2.8 });
      const state = { ...defaultCalibState(), print: LIGHT_SMG, sub: "7002" };
      const cw = calibratedWeapon(w, data, state);
      // a bucket value of the weapon (one sum with the build's Reload Efficiency), not its own time
      expect(cw.reloadSeconds).toBe(2.8);
      expect(
        calibBonusesOf(cw).find((b) => b.attr === "weapon_reload_time_reduce"),
      ).toEqual({
        bucket: "reloadEff",
        attr: "weapon_reload_time_reduce",
        value: 0.4,
      });
      expect(reloadTime(cw.reloadSeconds, 0.4)).toBeCloseTo(2.8 / 1.4, 6);
      // the roll at its maximum (a factor of the weapon's own Attack, no bucket value), the
      // sub-attribute too
      const bonuses = calibBonusesOf(cw);
      expect(calibAttackOf(cw)).toBeCloseTo(0.5, 6);
      expect(bonuses.find((b) => b.bucket === "attackPct")).toBeUndefined();
      expect(bonuses.find((b) => b.bucket === "critRate")!.value).toBeCloseTo(
        0.16,
        6,
      );
    });

    it("blueprints by weapon type: every gun type has general styles", () => {
      for (const type of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const list = printsFor(data, type);
        expect(list.length, `type ${type}`).toBeGreaterThan(0);
        expect(list.some((p) => p.group === 101)).toBe(true);
      }
    });

    it("perk_slot_calibration_max by star (2 … 7) is read, but one blueprint per weapon", async () => {
      const weapons = await loadWeapons(getTable);
      const bpAttr = (await getTable("data/gun_blueprint_attr_data")) as Rows;
      const w = weapons.find((x) => x.id === "13512301")!; // SN700 - Finale
      for (const s of w.stars)
        expect(s.calibrationSlots).toBe(
          bpAttr[`(13512301, ${s.star})`].perk_slot_calibration_max,
        );
      expect(w.stars.map((s) => s.calibrationSlots)).toEqual([
        2, 3, 4, 5, 6, 7,
      ]);
    });

    it("weapon card of SN700 - Finale T5 ★6, Rapid Shot Style (legendary), Copper Ammo: DMG 1883, Crit Rate 23.3 %", async () => {
      const weapons = await loadWeapons(getTable);
      const w = weapons.find((x) => x.id === "13512301")!;
      const base = cardBaseOf(w, 5, 6, 0)!;
      expect(base).toEqual({
        attack: 1330,
        ammoAttack: 0,
        critRate: 0.1,
        critDmg: 0.3,
        weakspotDmg: 0.45,
      });
      const print = printsFor(data, w.weaponType).find(
        (p) => p.styleId === 2 && p.quality === 4,
      )!;
      expect(print.attack).toEqual({ min: 0.34, max: 0.5 });
      expect(rollFromCard(1883, base, print.attack!)).toMatchObject({
        value: 0.416,
        status: "ok",
      });
      const crit = print.subs.find((s) => s.kind === "critRate")!;
      expect(subFromCard(0.233, crit.kind, base, crit)?.value).toBeCloseTo(
        0.133,
        9,
      );
    });
  },
);

describe.skipIf(!haveGameData)(
  "calibrations of the main and the secondary weapon",
  () => {
    let g: GameContext;
    it("loads the game data", async () => {
      const ev = new BuffEvaluator(getTable);
      const [weapons, keywords, calib] = await Promise.all([
        loadWeapons(getTable),
        loadKeywords(getTable),
        loadCalibrations(getTable, ev),
      ]);
      g = {
        weapons: new Map(weapons.map((w) => [w.id, w])),
        weaponNames: new Map(),
        traitNames: new Map(),
        keywords: { data: keywords, ev, tr: null },
        mods: null,
        armor: null,
        calibration: calibContext(calib, null),
        getTable,
      };
    });

    /** KAM - Pioneer, AWS.338 - Bullseye as the secondary weapon with a fixed plan. */
    const build = () => {
      const b = defaultBuild();
      b.weaponId = "13421201";
      b.loadout.secondary = {
        ...b.loadout.secondary,
        use: true,
        weaponId: "13521401",
      };
      b.loadout.plan = { ...b.loadout.plan, mode: "manual" };
      return b;
    };

    it("each calibration counts only for its weapon, also with switches", async () => {
      const plain = (await simOfBuild(g, build()))!;
      // Rapid Shot Style (sniper, legendary) on the secondary: Attack +50 % roll −10 % style
      const sec = build();
      choosePrint(
        sec.loadout.secondary.calib,
        g.calibration!.data.byId.get("30399160")!,
      );
      const s2 = (await simOfBuild(g, sec))!;
      expect(s2.byWeapon.secondary / plain.byWeapon.secondary).toBeGreaterThan(
        1.3,
      );
      // the main weapon: no bonus, but more time (the secondary's bolt pulls are shorter)
      expect(s2.byWeapon.main / plain.byWeapon.main).toBeGreaterThan(0.97);
      expect(s2.byWeapon.main / plain.byWeapon.main).toBeLessThan(1.1);
      // Rapid Shot Style (rifle, legendary) on the main weapon
      const main = build();
      choosePrint(main.calib, g.calibration!.data.byId.get("30399147")!);
      const e = (await evaluateBuild(g, main))!;
      // the roll multiplies the weapon's own Attack, the style's −10 % is in the Attack % sum
      expect(e.numbers.totals.attackPct).toBeCloseTo(-0.1, 6);
      expect(e.numbers.attack).toBeCloseTo(
        (await evaluateBuild(g, build()))!.numbers.attack * 1.5,
        6,
      );
      expect(e.numbers.totals.fireRate).toBeCloseTo(0.2, 6);
      expect(e.calib).toBeTruthy();
      const s3 = (await simOfBuild(g, main))!;
      expect(s3.byWeapon.main / plain.byWeapon.main).toBeGreaterThan(1.3);
      expect(s3.byWeapon.secondary / plain.byWeapon.secondary).toBeCloseTo(
        1,
        1,
      );
    });
  },
);

/** English text of a game text (lan_translate call). */
function gameTextOf(v: unknown): string {
  const tr = languageTranslator("en");
  const s = ((v as { args?: string[][] })?.args?.[0]?.[0] ??
    String(v)) as string;
  return tr(s);
}

/** A weapon with plain numbers. */
function weapon(over: Partial<Weapon> = {}): Weapon {
  return {
    id: "w1",
    name: "Test",
    kind: "",
    weaponType: 1,
    quality: 4,
    gunNo: "1",
    tiers: [{ tier: 5, itemId: "1", attack: 1000 }],
    stars: [
      {
        star: 1,
        attackRatio: 1,
        critRate: 0,
        critDmg: 0,
        weakspotDmg: 0,
        calibrationSlots: 2,
      },
    ],
    rpm: 600,
    magazine: 30,
    reloadSeconds: 2,
    reloadStat: 0,
    range: 50,
    falloff: { fullRange: 20, minRange: 60, minFactor: 0.5 },
    pellets: 1,
    trait: null,
    equipTime: 0.5,
    unequipTime: 0.2,
    recovery: 0,
    ...over,
  };
}

/** Synthetic data: Rapid Shot style for pistols (Attack -15 %, fire rate +25 %, Reload Efficiency +10 %). */
function synthetic(): CalibrationData {
  const p: CalibPrint = {
    id: "p1",
    name: "BP",
    icon: "",
    quality: 4,
    styleId: 2,
    style: "Rapid Shot Style",
    group: 101,
    seasonal: false,
    weaponTypes: [1],
    buffId: 1,
    level: 3,
    text: "",
    descValues: [],
    attack: { min: 0.34, max: 0.5 },
    subs: [
      {
        id: "s1",
        affixes: ["E0200"],
        attrs: [{ attr: "crit_dam_rate", bucket: "critDmg" }],
        min: 0.3,
        max: 0.4,
        weight: 200,
        kind: "critDmg",
        name: "Crit DMG",
      },
    ],
    effect: {
      kind: "auto",
      unresolved: false,
      effects: [
        {
          attr: "attack",
          bucket: "attackPct",
          value: -0.15,
          perStack: 0,
          maxStacks: 0,
          duration: 0,
          conditions: [],
          target: "self",
        },
        {
          attr: "weapon_rpm_add_rate",
          bucket: "fireRate",
          value: 0.25,
          perStack: 0,
          maxStacks: 0,
          duration: 0,
          conditions: [],
          target: "self",
        },
        {
          attr: "weapon_reload_time_reduce",
          bucket: "reloadEff",
          value: 0.1,
          perStack: 0,
          maxStacks: 0,
          duration: 0,
          conditions: [],
          target: "self",
        },
      ],
    },
  };
  return { prints: [p], byId: new Map([[p.id, p]]), attrName: (a) => a };
}

describe("a calibration on a weapon", () => {
  const data = synthetic();
  const state = () => {
    const s = defaultCalibState();
    choosePrint(s, data.byId.get("p1")!);
    return s;
  };

  it("Attack: the roll multiplies the weapon's Attack; the style's Attack adds up with the other Attack % (one sum)", () => {
    const w = calibratedWeapon(weapon(), data, state());
    // +50 % roll, -15 % style, +10 % from a mod: attack × (1 + 0.5) × (1 − 0.15 + 0.1)
    const b = computeBuild(
      w,
      { tier: 5, star: 1, bonuses: defaultBuild().bonuses },
      null,
      [{ bucket: "attackPct", attr: "attack", value: 0.1 }],
      emptyArmorResult(),
      null,
    );
    expect(b.attack).toBeCloseTo(1000 * 1.5, 9);
    expect(b.totals.attackPct).toBeCloseTo(-0.05, 9);
    expect(b.eff.attack).toBeCloseTo(1000 * 1.5 * 0.95, 6);
    expect(b.eff.attack).not.toBeCloseTo(1000 * 1.45, 0);
    expect(b.totals.fireRate).toBeCloseTo(0.25, 9);
    expect(b.totals.critDmg).toBeCloseTo(0.4, 9);
    expect(b.input.reloadSeconds).toBe(2);
    expect(b.r.reloadSeconds).toBeCloseTo(2 / 1.1, 9);
  });

  it("Rapid Shot Style: its Reload Efficiency adds up with the build's (one sum, not two divisions)", () => {
    const w = calibratedWeapon(weapon(), data, state());
    // the style +10 %, a set +15 % (Ghost Link Set (2)): 2 s / (1 + 0.25)
    const b = computeBuild(
      w,
      { tier: 5, star: 1, bonuses: defaultBuild().bonuses },
      null,
      [{ bucket: "reloadEff", attr: "weapon_reload_time_reduce", value: 0.15 }],
      emptyArmorResult(),
      null,
    );
    expect(b.totals.reloadEff).toBeCloseTo(0.25, 9);
    expect(b.r.reloadSeconds).toBeCloseTo(2 / 1.25, 9);
    expect(b.r.reloadSeconds).not.toBeCloseTo(2 / 1.1 / 1.15, 3);
    // the same blueprint on a weapon of another type counts nothing
    const other = computeBuild(
      calibratedWeapon(weapon({ weaponType: 4 }), data, state()),
      { tier: 5, star: 1, bonuses: defaultBuild().bonuses },
      null,
      [],
      emptyArmorResult(),
      null,
    );
    expect(other.r.reloadSeconds).toBe(2);
  });

  it("rolls are clamped to the range; the default is the maximum", () => {
    const s = state();
    s.attack = 0.9;
    s.subValue = 0.1;
    const r = calibResult(data, s, 1);
    expect(r.attack).toBe(0.5);
    expect(r.subValue).toBe(0.3);
    expect(calibResult(data, state(), 1).attack).toBe(0.5);
  });

  it("only the weapon type of the blueprint; the weapon itself stays unchanged", () => {
    const w = weapon({ weaponType: 4 });
    expect(calibratedWeapon(w, data, state())).toBe(w);
    expect(calibResult(data, state(), 4).otherWeapon).toBe(true);
    const p = weapon();
    const cw = calibratedWeapon(p, data, state());
    expect(cw).not.toBe(p);
    expect(p.reloadSeconds).toBe(2);
    expect(calibBonusesOf(p)).toEqual([]);
  });

  it("switching an effect of the style off removes it", () => {
    const s = state();
    s.effects["calib:0"] = { on: false, stacks: 0, uptime: 1 };
    const r = calibResult(data, s, 1);
    expect(r.bonuses.find((x) => x.attr === "attack")).toBeUndefined();
    expect(r.attack).toBe(0.5);
    expect(calibAttackOf(calibratedWeapon(weapon(), data, s))).toBe(0.5);
  });
});

describe("calibration in builds and the inventory", () => {
  it("older builds have no calibration and give the same numbers", () => {
    const old = {
      weaponId: "w1",
      tier: 5,
      star: 1,
      loadout: { secondary: { use: true, weaponId: "w2" } },
    };
    const b = restoreBuild(old);
    expect(b.calib).toEqual(defaultCalibState());
    expect(b.loadout.secondary.calib).toEqual(defaultCalibState());
    const data = synthetic();
    const w = weapon();
    expect(calibratedWeapon(w, data, b.calib)).toBe(w);
  });

  it("keeps the calibration of the main and the secondary weapon", () => {
    const b = defaultBuild();
    b.calib = {
      print: "p1",
      attack: 0.4,
      sub: "s1",
      subValue: 0.35,
      effects: { "calib:0": { on: false, stacks: 0, uptime: 1 } },
    };
    b.loadout.secondary.calib = {
      print: "p2",
      attack: null,
      sub: "",
      subValue: null,
      effects: {},
    };
    const r = restoreBuild(JSON.parse(JSON.stringify(b)));
    expect(r.calib).toEqual(b.calib);
    expect(r.loadout.secondary.calib).toEqual(b.loadout.secondary.calib);
    expect(restoreCalibState({ print: 5, attack: "x" })).toEqual(
      defaultCalibState(),
    );
  });

  it("a weapon of the inventory has its calibration (another roll is another item)", () => {
    const c = {
      print: "p1",
      attack: 0.4,
      sub: "s1",
      subValue: 0.35,
      effects: {},
    };
    const a = weaponItem("w1", 5, 1, c);
    const plain = weaponItem("w1", 5, 1);
    expect(a.calib).toEqual(calibItemOf(c));
    expect(plain.calib).toBeUndefined();
    expect(inventoryKey(a)).not.toBe(inventoryKey(plain));
    expect(inventoryKey(a)).toBe(`weapon:w1:5:1:${calibKey(c)}`);
    expect(inventoryKey(plain)).toBe("weapon:w1:5:1");
  });
});

describe("switching the blueprint", () => {
  const base = synthetic().prints[0];
  const epic: CalibPrint = {
    ...base,
    id: "p2",
    quality: 3,
    attack: { min: 0.26, max: 0.42 },
    subs: [{ ...base.subs[0], id: "s2", min: 0.2, max: 0.3 }],
  };
  const other: CalibPrint = {
    ...epic,
    id: "p3",
    styleId: 3,
    subs: [{ ...epic.subs[0], id: "s3", kind: "critRate" }],
  };
  const start = () => {
    const s = defaultCalibState();
    s.print = "p1";
    s.sub = "s1";
    return s;
  };

  it("keeps the maximum as the maximum", () => {
    const s = start();
    switchPrint(s, epic, base);
    expect(s).toMatchObject({
      print: "p2",
      attack: null,
      sub: "s2",
      subValue: null,
    });
  });

  it("keeps the relative position in another range", () => {
    const s = start();
    s.attack = 0.42; // 50 % of 0.34 .. 0.5
    s.subValue = 0.35; // 50 % of 0.3 .. 0.4
    switchPrint(s, epic, base);
    expect(s.attack).toBeCloseTo(0.34);
    expect(s.subValue).toBeCloseTo(0.25);
    switchPrint(s, base, epic);
    expect(s.attack).toBeCloseTo(0.42);
    expect(s.subValue).toBeCloseTo(0.35);
  });

  it("keeps a value in an equal range and stays inside the range", () => {
    const s = start();
    s.attack = 0.4;
    switchPrint(s, { ...base, id: "p9" }, base);
    expect(s.attack).toBe(0.4);
    s.attack = 9; // out of range: clamped
    switchPrint(s, epic, base);
    expect(s.attack).toBeCloseTo(0.42);
  });

  it("keeps the effect settings of equal effects", () => {
    const s = start();
    s.effects["calib:0"] = { on: false, stacks: 0, uptime: 1 };
    switchPrint(s, epic, base);
    expect(s.effects["calib:0"]?.on).toBe(false);
    const changed: CalibPrint = {
      ...epic,
      effect: {
        ...epic.effect,
        effects: [{ ...epic.effect.effects[0], attr: "x" }],
      },
    };
    switchPrint(s, changed, epic);
    expect(s.effects).toEqual({});
  });

  it("falls back to the first sub-attribute if the new blueprint has none like it", () => {
    const s = start();
    s.subValue = 0.35;
    switchPrint(s, other, base);
    expect(s).toMatchObject({ sub: "s3", subValue: null });
  });

  it("without a blueprint before it works like choosePrint", () => {
    const s = defaultCalibState();
    switchPrint(s, epic, null);
    expect(s).toMatchObject({ print: "p2", sub: "s2", attack: null });
    switchPrint(s, null, epic);
    expect(s.print).toBe("");
  });
});

describe("calibration from the weapon card", () => {
  /** SN700 - Finale, T5 ★6: 1,064 × 1.25 (synthetic copy of the game rows). */
  const finale = {
    tiers: [
      { tier: 1, itemId: "a", attack: 182 },
      { tier: 5, itemId: "e", attack: 1064 },
    ],
    stars: [
      {
        star: 1,
        attackRatio: 1,
        critRate: 0.1,
        critDmg: 0.3,
        weakspotDmg: 0.45,
        calibrationSlots: 2,
      },
      {
        star: 6,
        attackRatio: 1.25,
        critRate: 0.1,
        critDmg: 0.3,
        weakspotDmg: 0.45,
        calibrationSlots: 7,
      },
    ],
  };
  const legendary = { min: 0.34, max: 0.5 };

  it("Finale T5 ★6 with Copper Ammo: DMG 1883 is the roll 41.6 % (the style's Attack -10 % is not on the card)", () => {
    const base = cardBaseOf(finale, 5, 6, 0)!;
    expect(base.attack).toBe(1330);
    expect(rollFromCard(1883, base, legendary)).toEqual({
      value: 0.416,
      status: "ok",
      lo: 0.416,
      hi: 0.416,
    });
    expect(cardDamage(base, 0.416)).toBe(1883);
    expect(cardDamage(base, 0.415)).toBe(1882);
    expect(cardDamage(base, 0.417)).toBe(1885);
    // with the style's -10 % the roll would be 51.6 %: outside the blueprint's range
    expect(
      rollFromCard(1883, { ...base, attack: base.attack * 0.9 }, legendary)
        ?.status,
    ).toBe("above");
  });

  it("Finale T5 ★ 6, Rapid Shot (Attack -10 %), Copper Ammo: Attack 1695 in the game = card 1883 × 0.9 (two levels)", () => {
    // the synthetic blueprint with the sniper style's Attack -10 % (rifles and snipers, legendary)
    const data = synthetic();
    const p = data.prints[0];
    p.effect.effects[0] = { ...p.effect.effects[0], value: -0.1 };
    const s = defaultCalibState();
    choosePrint(s, p);
    s.attack = 0.416;
    const w = calibratedWeapon(weapon(finale), data, s);
    const b = computeBuild(
      w,
      { tier: 5, star: 6, bonuses: defaultBuild().bonuses },
      null,
      [],
      emptyArmorResult(),
      null,
    );
    // the weapon's own Attack: 1,330 × 1.416 = 1,883.28 (the card without a bullet)
    expect(b.attack).toBeCloseTo(1330 * 1.416, 9);
    expect(cardDamage(cardBaseOf(finale, 5, 6, 0)!, 0.416)).toBe(1883);
    // the style is a rate of the attribute: × (1 − 0.1); the game rounds to an integer
    expect(b.totals.attackPct).toBeCloseTo(-0.1, 9);
    expect(roundHalfEven(b.eff.attack)).toBe(1695);
    expect(b.input.attack * (1 + (b.input.attackPct ?? 0))).toBeCloseTo(
      b.eff.attack,
      9,
    );
    // the old model (one sum 1 + 0.416 − 0.1) gave 1,750
    expect(roundHalfEven(1330 * (1 + 0.416 - 0.1))).toBe(1750);
  });

  it("Finale: Crit Rate 23.3 % on the card is the star's 10 % + 13.3 % (legendary 12–16 %)", () => {
    const base = cardBaseOf(finale, 5, 6)!;
    const r = subFromCard(0.233, "critRate", base, { min: 0.12, max: 0.16 });
    expect(r?.status).toBe("ok");
    expect(r?.value).toBeCloseTo(0.133, 9);
    expect(cardSubValue("critRate", base, 0.133)).toBe(0.233);
    // Crit DMG 30 % and Weakspot DMG 45 % are the star's base values: no Crit DMG sub-attribute
    expect(
      subFromCard(0.3, "critDmg", base, { min: 0.3, max: 0.4 })?.status,
    ).toBe("below");
    expect(
      subFromCard(0.45, "weakspotDmg", base, { min: 0.18, max: 0.24 })?.status,
    ).toBe("below");
  });

  it("other sub-attributes: Crit DMG, Weakspot DMG on top of the base, Elemental DMG alone", () => {
    const base = cardBaseOf(finale, 5, 6)!;
    expect(
      subFromCard(0.665, "critDmg", base, { min: 0.3, max: 0.4 })?.value,
    ).toBeCloseTo(0.365, 9);
    expect(
      subFromCard(0.66, "weakspotDmg", base, { min: 0.18, max: 0.24 })?.value,
    ).toBeCloseTo(0.21, 9);
    expect(
      subFromCard(0.172, "elementalDmg", base, { min: 0.15, max: 0.2 })?.value,
    ).toBeCloseTo(0.172, 9);
    expect(cardSubValue("elementalDmg", base, 0.172)).toBe(0.172);
    expect(subFromCard(0.3, "statusDmg", base, { min: 0, max: 1 })).toBeNull();
    // above the range: the maximum, and the raw value for the note
    expect(
      subFromCard(0.3, "critRate", base, { min: 0.12, max: 0.16 }),
    ).toMatchObject({ value: 0.16, status: "above" });
  });

  it("a bullet with Attack: the card multiplies by (1 + its Attack %)", () => {
    expect(
      cardAmmoAttack({
        affixes: [
          { attr: "attack", bucket: "attackPct", value: 0.15 },
          { attr: "skill_power", bucket: "psiPct", value: 0.15 },
        ],
      }),
    ).toBe(0.15);
    expect(cardAmmoAttack(null)).toBe(0);
    const ap = cardBaseOf(finale, 5, 6, 0.15)!;
    expect(cardDamage(ap, 0.416)).toBe(2166); // 1330 × 1.416 × 1.15 = 2165.8
    expect(rollFromCard(2166, ap, legendary)).toMatchObject({
      value: 0.416,
      status: "ok",
    });
  });

  it("rounding: a low tier has several rolls per card value (the middle in the range); out of range; no exact roll", () => {
    const t1 = cardBaseOf(finale, 1, 1)!; // 182: 0.182 DMG per 0.001
    const r = rollFromCard(250, t1, legendary)!;
    expect(r.status).toBe("ok");
    expect(r.hi - r.lo).toBeGreaterThan(0.004);
    expect(cardDamage(t1, r.value)).toBe(250);
    expect(r.value).toBeGreaterThanOrEqual(r.lo);
    expect(r.value).toBeLessThanOrEqual(r.hi);
    // the rolls of the card value reach into the range only in part: the middle of the part inside
    const edge = rollFromCard(cardDamage(t1, 0.5), t1, legendary)!;
    expect(edge.status).toBe("ok");
    expect(edge.value).toBeLessThanOrEqual(0.5);
    expect(cardDamage(t1, edge.value)).toBe(cardDamage(t1, 0.5));
    // out of range
    const base = cardBaseOf(finale, 5, 6)!;
    expect(rollFromCard(1330, base, legendary)).toMatchObject({
      value: 0.34,
      status: "below",
      lo: 0,
      hi: 0,
    });
    expect(rollFromCard(2100, base, legendary)).toMatchObject({
      value: 0.5,
      status: "above",
    });
    // a large base: one step of 0.001 is more than 1 DMG, so some card values have no roll
    const big = { ...base, attack: 3000 };
    const gaps = [];
    for (let c = 4100; c < 4130; c++)
      if (rollFromCard(c, big, legendary)?.status === "inexact") gaps.push(c);
    expect(gaps.length).toBeGreaterThan(0);
    for (const c of gaps)
      expect(
        Math.abs(cardDamage(big, rollFromCard(c, big, legendary)!.value) - c),
      ).toBeLessThanOrEqual(2);
    expect(rollFromCard(0, base, legendary)).toBeNull();
    expect(rollFromCard(1883, null, legendary)).toBeNull();
  });

  it("another style without an Attack malus: the same card formula (the style is never on the card)", () => {
    const base = cardBaseOf(finale, 5, 6)!;
    for (const roll of [0.34, 0.37, 0.416, 0.45, 0.5])
      expect(rollFromCard(cardDamage(base, roll), base, legendary)?.value).toBe(
        roll,
      );
  });

  it("unknown tier or star: the build's fallbacks (last tier, first star)", () => {
    expect(cardBaseOf(finale, 9, 9)).toMatchObject({
      attack: 1064,
      critRate: 0.1,
    });
    expect(cardBaseOf({ tiers: [], stars: finale.stars }, 5, 6)).toBeNull();
  });
});
