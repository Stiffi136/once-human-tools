/**
 * Ammunition (lib/ammo.ts): the state and the choice of a bullet (synthetic data, always), and with
 * the game data: the calibers of the guns, the bullets and their values, the bonus in the formula
 * (Attack % and Psi Intensity % as one sum with the build's; the calibration roll multiplies the
 * weapon's own Attack: the Attack of SN700 - Finale with Rapid Shot), older builds (the best bullet), the
 * secondary weapon, Smart AP Ammo (no gun loads it), and the optimizer (the build's bullet is fixed).
 * See docs/research.md, section "Ammunition".
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  ammoFor,
  ammoOf,
  ammoResult,
  ammoWeapon,
  loadAmmo,
  restoreAmmoState,
  withAmmo,
  type AmmoData,
  type AmmoItem,
} from "../src/lib/ammo";
import {
  cloneBuild,
  defaultBuild,
  restoreBuild,
  weaponItem,
  type BuildData,
} from "../src/lib/builds";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { cardBaseOf, cardDamage } from "../src/lib/calibration";
import { roundHalfEven } from "../src/lib/damage";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { DEFAULT_OPT_SETTINGS, type OptSettings } from "../src/lib/optimizer";
import { ammoView } from "../src/components/calculator/ammo-view";
import { gameText } from "../src/lib/data";
import type { Weapon } from "../src/lib/weapons";
import { getTable, haveGameData, languageTranslator } from "./game-tables";
import { ICON_TABLES } from "../src/lib/extract";
import { collectIconNames, iconKey } from "../src/lib/icons";

const item = (
  id: string,
  quality: number,
  kind: string,
  attack = 0,
): AmmoItem => ({
  id,
  name: id,
  icon: "",
  quality,
  desc: "",
  kind,
  affixes: attack
    ? [
        {
          affix: "D0101",
          attr: "attack",
          bucket: "attackPct",
          value: attack,
          name: "Attack",
        },
      ]
    : [],
  buffId: 0,
  buffText: "",
  descValues: [],
  effect: { kind: "text", effects: [], unresolved: false },
});

describe("ammunition: state and choice", () => {
  // two calibers with the same kinds (as the game: AP is "810_ammo_new_lv2" in every caliber)
  const rifle = [
    item("r-ap", 3, "ap", 0.15),
    item("r-demo", 3, "demo", 0.15),
    item("r-steel", 2, "steel", 0.08),
    item("r-cu", 1, "cu"),
  ];
  const bow = [
    item("b-ap", 3, "ap", 0.15),
    item("b-steel", 2, "steel", 0.08),
    item("b-plunger", 1, "plunger"),
    item("b-arrow", 0, "arrow"),
  ];
  const data: AmmoData = {
    calibers: new Map([
      ["ar", rifle],
      ["bow", bow],
    ]),
    gunCaliber: new Map([
      ["1", "ar"],
      ["2", "bow"],
    ]),
    byId: new Map([...rifle, ...bow].map((x) => [x.id, x])),
    attrName: (a) => a,
  };
  const gun = { gunNo: "1" };
  const bowGun = { gunNo: "2" };

  it("builds of older versions and broken values get the best bullet", () => {
    expect(restoreAmmoState(undefined)).toEqual({ item: "" });
    expect(restoreAmmoState({ item: 5 })).toEqual({ item: "" });
    const b = restoreBuild({ weaponId: "x" });
    expect(b.ammo).toEqual({ item: "" });
    expect(b.loadout.secondary.ammo).toEqual({ item: "" });
    const c = defaultBuild();
    c.ammo.item = "r-cu";
    c.loadout.secondary.ammo.item = "b-arrow";
    const d = cloneBuild(c);
    expect(d.ammo.item).toBe("r-cu");
    expect(d.loadout.secondary.ammo.item).toBe("b-arrow");
  });

  it("the inventory keeps no ammunition", () => {
    const b = defaultBuild();
    b.ammo.item = "r-cu";
    expect(Object.keys(weaponItem("w", 5, 1, b.calib))).not.toContain("ammo");
  });

  it("default: the best bullet; a chosen one; the caliber filters", () => {
    expect(ammoOf(data, { item: "" }, gun)!.id).toBe("r-ap");
    expect(ammoOf(data, undefined, bowGun)!.id).toBe("b-ap");
    expect(ammoOf(data, { item: "r-steel" }, gun)!.id).toBe("r-steel");
    expect(ammoFor(data, gun).map((x) => x.id)).toEqual([
      "r-ap",
      "r-demo",
      "r-steel",
      "r-cu",
    ]);
    expect(ammoFor(data, { gunNo: "9" })).toEqual([]);
    expect(ammoOf(data, { item: "r-ap" }, { gunNo: "9" })).toBeNull();
  });

  it("another weapon: the same kind, else the best one of at most its quality, else the best", () => {
    expect(ammoOf(data, { item: "r-steel" }, bowGun)!.id).toBe("b-steel");
    // Demolition: the bow caliber here has none: the best one of quality 3
    expect(ammoOf(data, { item: "r-demo" }, bowGun)!.id).toBe("b-ap");
    // Copper (quality 1): the plunger (quality 1)
    expect(ammoOf(data, { item: "r-cu" }, bowGun)!.id).toBe("b-plunger");
    expect(ammoOf(data, { item: "b-arrow" }, gun)!.id).toBe("r-ap");
    expect(ammoOf(data, { item: "unknown" }, gun)!.id).toBe("r-ap");
  });

  it("the bonuses go with the gun; a weapon without an ammo slot stays as it is", () => {
    const w = { id: "w", gunNo: "1" } as Weapon;
    const r = ammoResult(data, { item: "r-steel" }, w);
    expect(r.best).toBe(false);
    expect(r.bonuses).toEqual([
      { bucket: "attackPct", attr: "ammo:attack", value: 0.08 },
    ]);
    expect(ammoWeapon(w, data, undefined)).toMatchObject({ ammoItem: "r-ap" });
    const melee = { id: "m", gunNo: "" } as Weapon;
    expect(ammoWeapon(melee, data, undefined)).toBe(melee);
    // withAmmo: the build's guns, the main weapon's bullet wins when both are the same gun
    const g = { weapons: new Map([["w", w]]), ammo: { data } };
    const b = {
      weaponId: "w",
      ammo: { item: "r-cu" },
      loadout: { secondary: { weaponId: "w", ammo: { item: "r-steel" } } },
    };
    expect(
      (withAmmo(g, b).weapons.get("w") as { ammoItem?: string }).ammoItem,
    ).toBe("r-cu");
    expect(g.weapons.get("w")).toBe(w); // the game data is not changed
  });
});

describe.skipIf(!haveGameData)("ammunition with the game data", () => {
  let g: GameContext;
  let data: AmmoData;
  const tr = languageTranslator("en");
  const PIONEER = "13421201"; // KAM - Pioneer (assault rifle: medium caliber)
  const PISTOL = "13111301"; // DE.50 - Wildfire
  const FINALE = "13512301"; // SN700 - Finale (sniper rifle)
  const RECURVE_BOW = "13741201";
  const name = (a: AmmoItem | null) => (a ? gameText(a.name, tr) : "");
  const build = (weapon: string, patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = weapon;
    b.bonuses.weakspotHitRate = "30";
    patch(b);
    return b;
  };
  /** The item number of a bullet of the gun by its English name. */
  const bullet = (weapon: string, text: string) =>
    ammoFor(data, g.weapons.get(weapon)).find((a) => name(a).includes(text))!
      .id;

  beforeAll(async () => {
    g = await loadGameContext(getTable, tr, async () => []);
    data = g.ammo!.data;
  });

  it("every gun of the calculator has a caliber; the medium caliber: AP, Demolition, Steel-Core, Copper", async () => {
    const all = [...g.weapons.values()];
    expect(all.length).toBeGreaterThan(90);
    expect(all.filter((w) => !ammoFor(data, w).length)).toEqual([]);
    const ar = ammoFor(data, g.weapons.get(PIONEER));
    expect(ar.map(name)).toEqual([
      "Medium-Caliber AP Ammo",
      "Medium-Caliber Demolition Ammo",
      "Medium-Caliber Steel-Core Ammo",
      "Medium-Caliber Copper Ammo",
    ]);
    expect(ar.map((a) => a.quality)).toEqual([3, 3, 2, 1]);
    const values = (a: AmmoItem) =>
      a.affixes.map((x) => [x.affix, x.bucket, x.value]);
    expect(values(ar[0])).toEqual([
      ["D0101", "attackPct", 0.15],
      ["D4101", "psiPct", 0.15],
    ]);
    expect(values(ar[1])).toEqual(values(ar[0]));
    expect(values(ar[2])).toEqual([
      ["D0101", "attackPct", 0.08],
      ["D4101", "psiPct", 0.08],
    ]);
    expect(values(ar[3])).toEqual([]);
    // AP: DMG against shields +20 % (8 species, not in the model); Demolition: the structure DMG type
    expect(ar[0].buffId).toBe(290000810);
    expect(ar[0].effect.effects).toHaveLength(8);
    expect(
      ar[0].effect.effects.every(
        (e) => e.bucket === "other" && e.value === 0.2,
      ),
    ).toBe(true);
    expect(ar[1].buffId).toBe(290000800);
    // the same kinds in every caliber (one accessory per kind)
    const sr = ammoFor(data, g.weapons.get(FINALE));
    expect(sr.map((a) => a.kind)).toEqual(ar.map((a) => a.kind));
  });

  it("the caliber decides: a pistol loads pistol ammo, a bow arrows (also the Toilet Plunger)", () => {
    const pt = ammoFor(data, g.weapons.get(PISTOL)).map(name);
    expect(pt).toEqual([
      "Pistol AP Ammo",
      "Pistol Demolition Ammo",
      "Pistol Steel-Core Ammo",
      "Pistol Copper Ammo",
    ]);
    const ar = new Set(ammoFor(data, g.weapons.get(PIONEER)).map((a) => a.id));
    expect(ammoFor(data, g.weapons.get(PISTOL)).some((a) => ar.has(a.id))).toBe(
      false,
    );
    const bow = ammoFor(data, g.weapons.get(RECURVE_BOW));
    expect(bow.map(name)).toEqual([
      "Armor-Piercing Arrow",
      "Demolition Arrow",
      "Steel-Tip Arrow",
      "Toilet Plunger",
      "Arrow",
    ]);
    // a pistol bullet chosen for a rifle: the same kind of the rifle's caliber
    const steel = bullet(PISTOL, "Steel-Core");
    expect(name(ammoOf(data, { item: steel }, g.weapons.get(PIONEER)))).toBe(
      "Medium-Caliber Steel-Core Ammo",
    );
  });

  it("the view: the best bullet, its values and the text of its buff", () => {
    const v = ammoView(g.ammo!, { item: "" }, g.weapons.get(PIONEER))!;
    expect(v.name).toBe("Medium-Caliber AP Ammo");
    expect(v.best).toBe(true);
    expect(v.chosen).toBe("");
    expect(v.kind).toBe("auto");
    expect(v.affixes.map((x) => x.value)).toEqual([0.15, 0.15]);
    expect(v.rich.paragraphs.length).toBeGreaterThan(0);
    expect(v.effects.every((e) => !e.inModel)).toBe(true);
    expect(v.icons).toEqual(["icon_bullet_rilfe_3_new.png"]);
    const cu = ammoView(
      g.ammo!,
      { item: bullet(PIONEER, "Copper") },
      g.weapons.get(PIONEER),
    )!;
    expect(cu.kind).toBe("text");
    expect(cu.best).toBe(false);
  });

  it("the bonus in the formula: Attack % and Psi Intensity % add up with the build's", async () => {
    const copper = bullet(PIONEER, "Copper");
    const cu = (await evaluateBuild(
      g,
      build(PIONEER, (b) => (b.ammo.item = copper)),
    ))!;
    const ap = (await evaluateBuild(g, build(PIONEER)))!;
    expect(ap.ammo).toBe("Medium-Caliber AP Ammo");
    expect(cu.ammo).toBe("Medium-Caliber Copper Ammo");
    expect(ap.numbers.input.attackPct - cu.numbers.input.attackPct).toBeCloseTo(
      0.15,
      9,
    );
    expect(ap.numbers.input.psiPct - cu.numbers.input.psiPct).toBeCloseTo(
      0.15,
      9,
    );
    expect(ap.numbers.eff.attack / cu.numbers.eff.attack).toBeCloseTo(1.15, 9);
    // KAM - Pioneer has no other Attack %: every hit × 1.15
    expect(ap.numbers.r.averageHit / cu.numbers.r.averageHit).toBeCloseTo(
      1.15,
      6,
    );
    // with a calibration roll of +50 %: the roll multiplies the weapon's Attack, the bullet is in the
    // Attack % sum (with the style's Attack): (1 + sum + 0.15) / (1 + sum)
    const calibrated = (b: BuildData) => {
      const print = g.calibration!.data.prints.find(
        (p) => p.weaponTypes.includes(4) && p.attack?.max === 0.5,
      )!;
      b.calib.print = print.id;
    };
    const cuC = (await evaluateBuild(
      g,
      build(PIONEER, (b) => (calibrated(b), (b.ammo.item = copper))),
    ))!;
    const apC = (await evaluateBuild(g, build(PIONEER, calibrated)))!;
    const sum = cuC.numbers.input.attackPct;
    expect(cuC.numbers.attack).toBeCloseTo(cu.numbers.attack * 1.5, 9);
    expect(apC.numbers.attack).toBeCloseTo(cuC.numbers.attack, 9);
    expect(apC.numbers.eff.attack / cuC.numbers.eff.attack).toBeCloseTo(
      (1 + sum + 0.15) / (1 + sum),
      9,
    );
  });

  it("older builds: the best bullet (KAM - Pioneer 1,660 -> 1,910 DPS); Copper gives the old numbers", async () => {
    const old = restoreBuild(
      JSON.parse(JSON.stringify({ ...build(PIONEER), ammo: undefined })),
    );
    expect(old.ammo.item).toBe("");
    const now = (await simOfBuild(g, old))!;
    const cu = (await simOfBuild(
      g,
      build(PIONEER, (b) => (b.ammo.item = bullet(PIONEER, "Copper"))),
    ))!;
    const none = (await simOfBuild({ ...g, ammo: null }, old))!;
    expect(cu.dps).toBeCloseTo(none.dps, 6);
    expect(Math.round(none.dps)).toBe(1660);
    expect(Math.round(now.dps)).toBe(1910);
    // Steel-Core: +8 %
    const steel = (await simOfBuild(
      g,
      build(PIONEER, (b) => (b.ammo.item = bullet(PIONEER, "Steel-Core"))),
    ))!;
    expect(steel.dps / none.dps).toBeCloseTo(1.08, 3);
  });

  /** SN700 - Finale T5 ★ 6, legendary Rapid Shot (sniper), roll 41.6 %, Crit Rate 13.3 %. */
  const finale = (ammo: string, patch: (b: BuildData) => void = () => {}) =>
    build(FINALE, (b) => {
      b.star = 6;
      const p = g.calibration!.data.prints.find(
        (x) =>
          x.weaponTypes.includes(g.weapons.get(FINALE)!.weaponType) &&
          x.styleId === 2 &&
          x.quality === 4,
      )!;
      b.calib.print = p.id;
      b.calib.attack = 0.416;
      b.calib.sub = p.subs.find((s) => s.kind === "critRate")!.id;
      b.calib.subValue = 0.133;
      b.ammo.item = bullet(FINALE, ammo);
      patch(b);
    });

  it("Attack in two levels: SN700 - Finale with Rapid Shot and Copper Ammo has Attack 1695 (card 1883 × 0.9), with AP Ammo 1977", async () => {
    const cu = (await evaluateBuild(g, finale("Copper")))!;
    // the weapon's own Attack: base × (1 + roll); the card shows it with the bullet's factor
    expect(cu.numbers.attack).toBeCloseTo(1330 * 1.416, 6);
    const w = g.weapons.get(FINALE)!;
    expect(cardDamage(cardBaseOf(w, 5, 6, 0)!, 0.416)).toBe(1883);
    // the style's Attack -10 % multiplies it (observed in the game: 1695, 2026-12-15)
    expect(cu.numbers.totals.attackPct).toBeCloseTo(-0.1, 9);
    expect(roundHalfEven(cu.numbers.eff.attack)).toBe(1695);
    // AP Ammo: its +15 % is in the same sum as the style: 1,883.28 × (1 + 0.15 − 0.1), not the card's
    // 2,166 × 0.9 (expectation, in-game-checks.md)
    const ap = (await evaluateBuild(g, finale("AP")))!;
    expect(ap.numbers.attack).toBeCloseTo(cu.numbers.attack, 9);
    expect(cardDamage(cardBaseOf(w, 5, 6, 0.15)!, 0.416)).toBe(2166);
    expect(roundHalfEven(ap.numbers.eff.attack)).toBe(1977);
  });

  it("Attack in two levels: a mod's Attack % (Light Cannon, a buff) adds up with the style and the bullet", async () => {
    // AWS.338 - Black Panther (Fortress Warfare) with the Light Cannon mask: Attack +15 % (buff
    // 589619000) while Fortress Warfare is on; Rapid Shot -10 %, the roll 41.6 %
    const PANTHER = "13521301";
    const panther = (ammo: string, mask: boolean) =>
      build(PANTHER, (b) => {
        b.star = 6;
        const p = g.calibration!.data.prints.find(
          (x) =>
            x.weaponTypes.includes(g.weapons.get(PANTHER)!.weaponType) &&
            x.styleId === 2 &&
            x.quality === 4,
        )!;
        b.calib.print = p.id;
        b.calib.attack = 0.416;
        b.ammo.item = bullet(PANTHER, ammo);
        if (mask) b.mods.find((s) => s.slot === "mask")!.code = "2400092";
      });
    const plain = (await evaluateBuild(g, panther("Copper", false)))!;
    const lc = (await evaluateBuild(g, panther("Copper", true)))!;
    const lcAp = (await evaluateBuild(g, panther("AP", true)))!;
    const own = plain.numbers.attack;
    expect(lc.numbers.attack).toBeCloseTo(own, 9);
    expect(lc.numbers.totals.attackPct).toBeCloseTo(-0.1 + 0.15, 9);
    expect(lc.numbers.eff.attack).toBeCloseTo(own * (1 - 0.1 + 0.15), 6);
    expect(lcAp.numbers.eff.attack).toBeCloseTo(
      own * (1 - 0.1 + 0.15 + 0.15),
      6,
    );
    // not a factor of its own: × 1.05, not × 0.9 × 1.15
    expect(lc.numbers.eff.attack / plain.numbers.eff.attack).toBeCloseTo(
      1.05 / 0.9,
      9,
    );
  });

  it("the secondary weapon has its own bullet", async () => {
    const withSec = (item: string) =>
      build(FINALE, (b) => {
        b.loadout.secondary = {
          ...b.loadout.secondary,
          use: true,
          weaponId: PIONEER,
          ammo: { item },
        };
      });
    const ap = (await evaluateBuild(g, withSec("")))!;
    const cu = (await evaluateBuild(g, withSec(bullet(PIONEER, "Copper"))))!;
    expect(ap.ammo2).toBe("Medium-Caliber AP Ammo");
    expect(cu.ammo2).toBe("Medium-Caliber Copper Ammo");
    expect(ap.ammo).toBe("Sniper Rifle AP Ammo");
    // the main weapon's numbers do not change
    expect(cu.numbers.r.averageHit).toBeCloseTo(ap.numbers.r.averageHit, 9);
  });

  it("Smart AP Ammo: no gun of the calculator loads it, so its effects stay off", async () => {
    const SMART = 290000200;
    for (const w of g.weapons.values())
      expect(ammoFor(data, w).some((a) => a.buffId === SMART)).toBe(false);
    // the old Smart AP bullets are in the calibers of the turrets only
    const smart = [...data.calibers]
      .filter(([, v]) => v.some((a) => a.buffId === SMART))
      .map(([k]) => k);
    expect(smart.sort()).toEqual(["ar_ammo_turret", "sg_ammo_turret"]);
    // the keyword tree's "Attack +10 % for 3 s with Smart AP Ammo" (buff_110500000_1): text only
    const r = await g.keywords!.ev.evaluate(110500000, 1);
    const checked = r.effects.filter((e) => e.unavailable?.buff === SMART);
    expect(checked.length).toBeGreaterThan(0);
    expect(
      checked.every((e) => e.bucket === "other" && !e.unavailable!.event),
    ).toBe(true);
  });

  it("the icons of the bullets are wanted (the calibers of the guns only, not the turrets')", async () => {
    const tables = Object.fromEntries(
      await Promise.all(
        Object.entries(ICON_TABLES).map(
          async ([k, key]) =>
            [k, await getTable(key).catch(() => undefined)] as const,
        ),
      ),
    );
    const wanted = collectIconNames(
      tables as Parameters<typeof collectIconNames>[0],
    );
    const icons = new Set(
      [...g.weapons.values()].flatMap((w) =>
        ammoFor(data, w).map((a) => a.icon),
      ),
    );
    expect(icons.size).toBeGreaterThan(5);
    for (const n of icons) expect(wanted.has(iconKey(n))).toBe(true);
    expect(wanted.has(iconKey("icon_bolt.png"))).toBe(true);
    // without the ammo tables: none of them (a turret's bullet is no item of a gun)
    const without = collectIconNames({
      ...tables,
      bulletMap: undefined,
    } as Parameters<typeof collectIconNames>[0]);
    const turret = (data.calibers.get("turret1_ammo") ?? [])
      .map((a) => a.icon)
      .filter((n) => n && !icons.has(n));
    expect(turret.length).toBeGreaterThan(0);
    for (const n of turret) expect(wanted.has(iconKey(n))).toBe(false);
    expect(without.has(iconKey("icon_bullet_snipe_new.png"))).toBe(false);
  });

  it("the optimizer keeps the build's bullet (no axis of its own)", async () => {
    const settings: OptSettings = {
      ...DEFAULT_OPT_SETTINGS,
      axes: {
        hides: false,
        cradle: false,
        calib: false,
        food: false,
        secMod: false,
      },
      burstTail: 0,
    };
    const copper = bullet(PIONEER, "Copper");
    const cuB = build(PIONEER, (b) => (b.ammo.item = copper));
    const e = await OptEngine.create(g, cuB, settings);
    expect(e.space.genes.some((x) => x.key.startsWith("ammo"))).toBe(false);
    expect(e.cleanBuild(e.currentGenome()).ammo).toEqual({ item: copper });
    const cu = (await e.score([e.currentGenome()], "final"))[0];
    const ap = await OptEngine.create(g, build(PIONEER), settings);
    const best = (await ap.score([ap.currentGenome()], "final"))[0];
    expect(best / cu).toBeCloseTo(1.15, 2);
  });
});
