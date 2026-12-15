/**
 * The numbers of a whole build from the game data (needs gamefiles/, else skipped).
 * The expected values are the ones the calculator showed for this build before builds could
 * be saved: a stored build must give the same result as the build on screen.
 */
import { describe, expect, it } from "vitest";
import {
  armorContext,
  emptyArmorResult,
} from "../src/components/calculator/armor-view";
import {
  computeBuild,
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { cradleContext } from "../src/components/calculator/cradle-view";
import { modContext } from "../src/components/calculator/mod-view";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { loadCradle } from "../src/lib/cradle";
import { loadArmor, partStats } from "../src/lib/armor";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { defaultBuild, migrateLegacy } from "../src/lib/builds";
import { loadKeywords } from "../src/lib/keywords";
import { loadMods } from "../src/lib/mods";
import { loadWeapons } from "../src/lib/weapons";
import { getTable, haveGameData } from "./game-tables";

// settings of the older app version: ACS12 - Pyroclasm Starter, Blaze Blessing (Burn),
// four Bastille parts and the Lonewolf pants
const CALCULATOR = JSON.stringify({
  weaponId: "13234301",
  tier: 5,
  star: 1,
  bonuses: {},
  mods: [{ slot: "weapon", code: "2400314", level: 17, shiny: false }],
});
const ARMOR = JSON.stringify({
  slots: [
    { slot: "helmet", id: "21001201", tier: 5, star: 1 },
    { slot: "mask", id: "26001201", tier: 5, star: 1 },
    { slot: "top", id: "22001201", tier: 5, star: 1 },
    { slot: "gloves", id: "25001201", tier: 5, star: 1 },
    { slot: "bottoms", id: "23000701", tier: 5, star: 1 },
  ],
});

describe.skipIf(!haveGameData)("numbers of a build", () => {
  let g: GameContext;

  it("loads the game data", async () => {
    const ev = new BuffEvaluator(getTable);
    const [weapons, keywords, mods, armor, cradle] = await Promise.all([
      loadWeapons(getTable),
      loadKeywords(getTable),
      loadMods(getTable),
      loadArmor(getTable, ev),
      loadCradle(getTable, ev),
    ]);
    g = {
      weapons: new Map(weapons.map((w) => [w.id, w])),
      weaponNames: new Map(),
      traitNames: new Map(),
      keywords: { data: keywords, ev, tr: null },
      mods: modContext(mods, ev, null, keywords),
      armor: armorContext(armor, null),
      cradle: cradleContext(cradle, null),
      getTable,
    };
    expect(g.weapons.has("13234301")).toBe(true);
  });

  it("evaluates a migrated build like the calculator did", async () => {
    const build = migrateLegacy(CALCULATOR, ARMOR)!;
    const e = (await evaluateBuild(g, build))!;
    const r = e.numbers.r;
    expect(e.pellets).toBe(5);
    expect(e.mods).toHaveLength(1);
    expect(e.armor).toHaveLength(2); // two sets: 4 pieces and 1 piece
    expect(Math.round(r.normal)).toBe(281);
    expect(Math.round(r.crit)).toBe(357);
    expect(Math.round(r.weakspot)).toBe(323);
    expect(Math.round(r.critWeakspot)).toBe(399);
    expect(Math.round(r.averageHit)).toBe(287);
    // Lonewolf Set (1): Magazine Capacity +10 %, 8 → 9 rounds (before 8: 11,491)
    expect(r.magazine).toBe(9);
    expect(Math.round(r.magazineDamage)).toBe(12927);
    // the interval of the data (0.333 s: 180.2 RPM), not the card's 180 RPM (before 4,309 / 2,466 / 568 /
    // 5,197 / 3,034)
    expect(Math.round(r.burstDps)).toBe(4313);
    // Bastille Set (2): Reload Efficiency +15 %; the reload of the template 2.57945 s (the table: 2.4 s):
    // 2.57945 s / 1.15 = 2.24 s (before: 2,268 / 523 / 2,791; with the table's 2.4 s 2,417 / 557 / 2,974)
    expect(r.reloadSeconds).toBeCloseTo(2.57945 / 1.15, 9);
    expect(Math.round(r.sustainedDps)).toBe(2467);
    expect(Math.round(r.keyword!.burstDps)).toBe(888);
    expect(Math.round(r.keyword!.sustainedDps)).toBe(569);
    expect(Math.round(r.totalBurstDps)).toBe(5202);
    expect(Math.round(r.totalSustainedDps)).toBe(3036);
    expect(Math.round(e.numbers.psi)).toBe(414);
    // the values that go into the model: 30 % Weapon DMG from the Bastille set
    expect(e.numbers.eff.weaponDmg).toBeCloseTo(0.3, 6);
    expect(e.numbers.eff.statusDmg).toBeCloseTo(0.3, 6);
  });

  it("adds a hide and cradle overrides", async () => {
    const build = migrateLegacy(CALCULATOR, ARMOR)!;
    const base = (await evaluateBuild(g, build))!;
    // Dreamfused Wool in the mask: Status DMG +4 %, doubled in the Dream Zone (both on);
    // legendary: base HP and Psi Intensity of the mask +40 % (global parameters of the game)
    build.armor.slots.find((s) => s.slot === "mask")!.hide = "30310128";
    // Heavy Weapon Mastery (shotguns: +15 % Weapon and Status DMG), Status Enhancement
    // (+15 % Status DMG), Light Weapon Mastery (not for shotguns: 0)
    build.cradle.slots = ["5002", "5018", "5008", null, null, null, null, null];
    const e = (await evaluateBuild(g, build))!;
    const n = e.numbers;
    expect(n.eff.weaponDmg).toBeCloseTo(base.numbers.eff.weaponDmg + 0.15, 6);
    expect(n.eff.statusDmg).toBeCloseTo(
      base.numbers.eff.statusDmg + 0.08 + 0.15 + 0.15,
      6,
    );
    // Psi Intensity of the mask (115 at tier 5) × 40 % = +46
    const maskSlot = build.armor.slots.find((s) => s.slot === "mask")!;
    const maskPsi = partStats(
      g.armor!.data.partById.get(maskSlot.id!)!,
      maskSlot.tier,
      maskSlot.star,
    ).find((x) => x.affix === "D4100")!.value;
    expect(n.input.psiIntensity - base.numbers.input.psiIntensity).toBeCloseTo(
      maskPsi * 0.4,
      6,
    );
    expect(e.cradle).toHaveLength(3);
    expect(n.r.totalBurstDps).toBeGreaterThan(base.numbers.r.totalBurstDps);
    // the simulation takes the same static values (no tree of these effects runs here
    // without its conditions): it runs and gives more damage than without
    const simA = (await simOfBuild(g, migrateLegacy(CALCULATOR, ARMOR)!))!;
    const simB = (await simOfBuild(g, build))!;
    expect(simB.dps).toBeGreaterThan(simA.dps);
    expect(simB.effects.some((x) => x.source === "cradle")).toBe(true);

    // cradle off: the result, the comparison and the simulation are those of an empty cradle;
    // the overrides stay in the build and are named with the mark "off"
    const empty = migrateLegacy(CALCULATOR, ARMOR)!;
    empty.armor.slots.find((s) => s.slot === "mask")!.hide = "30310128";
    const none = (await evaluateBuild(g, empty))!;
    build.cradle.on = false;
    const off = (await evaluateBuild(g, build))!;
    expect(off.cradleOff).toBe(true);
    expect(off.cradle).toEqual(e.cradle);
    expect(off.numbers.eff).toEqual(none.numbers.eff);
    expect(off.numbers.r.totalBurstDps).toBeCloseTo(
      none.numbers.r.totalBurstDps,
      6,
    );
    expect(off.numbers.r.totalBurstDps).toBeLessThan(n.r.totalBurstDps);
    expect(e.cradleOff).toBe(false);
    const simOff = (await simOfBuild(g, build))!;
    const simNone = (await simOfBuild(g, empty))!;
    expect(simOff.effects.some((x) => x.source === "cradle")).toBe(false);
    expect(simOff.dps).toBeCloseTo(simNone.dps, 6);
    expect(simOff.dps).toBeLessThan(simB.dps);
  });

  it("uses the manual bonuses and the upgrade state", async () => {
    const build = migrateLegacy(CALCULATOR, ARMOR)!;
    const base = (await evaluateBuild(g, build))!.numbers;
    build.bonuses.weaponDmg = "10";
    build.star = 6;
    const more = (await evaluateBuild(g, build))!.numbers;
    expect(more.star).toBe(6);
    expect(more.attack).toBeGreaterThan(base.attack);
    expect(more.eff.weaponDmg).toBeCloseTo(base.eff.weaponDmg + 0.1, 6);
    expect(more.r.totalBurstDps).toBeGreaterThan(base.r.totalBurstDps);
  });

  it("gives null without a weapon, and the bare weapon without equipment", async () => {
    expect(await evaluateBuild(g, defaultBuild())).toBeNull();
    const build = defaultBuild();
    build.weaponId = "13234301";
    const e = (await evaluateBuild(g, build))!;
    const w = g.weapons.get("13234301")!;
    // the same as the weapon alone, with its trait
    const plain = computeBuild(w, build, null, [], emptyArmorResult());
    expect(e.numbers.r.normal).toBeCloseTo(plain.r.normal, 6);
    expect(e.mods).toEqual([]);
    expect(e.armor).toEqual([]);
  });
});
