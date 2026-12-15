/**
 * Effects against a status of the target (The Bull's Eye mark, Burn, …) and checks of a keyword's
 * buffs: crit rate, crit DMG and weakspot DMG against a status count only while the target has it
 * (buckets "vs.<status>.<stat>", like "vs.<status>"), in the simulation at each hit, from any weapon
 * of the build; a check of a keyword's buff (Fortress Warfare, Fast Gunner) fails without that
 * keyword. See docs/research.md, "Status of the target".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { effectValue, type AttrEffect } from "../src/lib/buff-effects";
import { computeDamage, type DamageInput } from "../src/lib/damage";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import {
  bucketOf,
  MOD_SLOTS,
  statusOfBucket,
  statusStatsOf,
} from "../src/lib/mods";
import {
  DEFAULT_SCENARIO,
  keywordFamily,
  scenarioRule,
  traitBuffsOf,
} from "../src/lib/scenario";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import { type GameContext } from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { DEFAULT_OPT_SETTINGS, searchBuilds } from "../src/lib/optimizer";
import { getTable, haveGameData, treeKeys } from "./game-tables";

const effect = (e: Partial<AttrEffect>): AttrEffect => ({
  attr: "debuff_type_crit_rate_add_rate_mark",
  bucket: "vs.mark.critRate",
  value: 0.1,
  perStack: 0,
  maxStacks: 0,
  duration: 0,
  conditions: [{ id: "targetStatus", status: "mark" }],
  target: "self",
  ...e,
});
const ON = { on: true, stacks: 0, uptime: 1 };

describe("status of the target: rules", () => {
  it("crit and weakspot bonuses against a status have buckets of their own", () => {
    expect(bucketOf("debuff_type_crit_rate_add_rate_mark")).toBe(
      "vs.mark.critRate",
    );
    expect(bucketOf("debuff_type_weak_dam_add_rate_scorch")).toBe(
      "vs.burn.weakspotDmg",
    );
    expect(statusOfBucket("vs.mark.critDmg")).toBe("mark");
    expect(statusOfBucket("vs.mark")).toBe("mark");
    expect(statusOfBucket("critRate")).toBeNull();
    expect(statusStatsOf((b) => (b === "vs.mark.critRate" ? 0.1 : 0))).toEqual({
      mark: { critRate: 0.1 },
    });
  });

  it("no uptime of its own: the bucket gates it (also when the user or the optimizer set 0)", () => {
    const e = effect({});
    expect(scenarioRule(e, DEFAULT_SCENARIO)).toEqual({
      share: 1,
      decided: true,
    });
    expect(effectValue(e, { ...ON, uptime: 0 }, DEFAULT_SCENARIO)).toBeCloseTo(
      0.1,
    );
  });

  it("the average model adds them with the status's share", () => {
    const base: DamageInput = {
      attack: 100,
      pellets: 1,
      rpm: 600,
      magazine: 30,
      reloadSeconds: 2,
      critRate: 0.1,
      critDmg: 0.5,
      weakspotDmg: 0.5,
      weaponDmg: 0,
      enemyDmg: 0,
      vulnerability: 0,
      weakspotHitRate: 0,
    };
    const vs = { mark: { critRate: 0.4 } };
    const none = computeDamage(base);
    const noMark = computeDamage({ ...base, vsStatusStats: vs });
    const half = computeDamage({
      ...base,
      vsStatusStats: vs,
      statusUptime: { mark: 0.5 },
    });
    const full = computeDamage({
      ...base,
      vsStatusStats: vs,
      statusUptime: { mark: 1 },
    });
    expect(noMark.averageHit).toBeCloseTo(none.averageHit, 9);
    expect(full.averageHit).toBeGreaterThan(half.averageHit);
    expect(half.averageHit).toBeGreaterThan(none.averageHit);
    // linear in the crit rate: half way
    expect(
      (half.averageHit - none.averageHit) / (full.averageHit - none.averageHit),
    ).toBeCloseTo(0.5, 6);
  });

  it("a check of a keyword's buff: decided by the keyword of the weapon in hand", () => {
    const fortress = effect({
      attr: "weak_dam_rate",
      bucket: "weakspotDmg",
      conditions: [{ id: "buff", buffs: [110600100, 110900100] }],
    });
    expect(keywordFamily(110600100)).toBe(1106);
    expect(keywordFamily(370212300)).toBeNull();
    // KAM - Pioneer (Shrapnel): neither Fortress Warfare nor Fast Gunner
    const pioneer = traitBuffsOf({
      trait: { buffId: 354101000, keywordBuffId: 110100000 },
    });
    expect(
      scenarioRule(fortress, { ...DEFAULT_SCENARIO, traits: pioneer }),
    ).toEqual({ share: 0, decided: true });
    // a Fortress Warfare weapon: the simulation or the uptime decides, as before
    const fw = traitBuffsOf({ trait: { buffId: 1, keywordBuffId: 110600000 } });
    expect(
      scenarioRule(fortress, { ...DEFAULT_SCENARIO, traits: fw }),
    ).toBeNull();
    // weapon not known: as before
    expect(scenarioRule(fortress, DEFAULT_SCENARIO)).toBeNull();
  });
});

describe.skipIf(!haveGameData)(
  "status of the target with the game data",
  () => {
    let g: GameContext;
    beforeAll(async () => {
      g = await loadGameContext(getTable, null, async () =>
        treeKeys("behavior_sco_me"),
      );
    });
    const PIONEER = "13421201"; // KAM - Pioneer (Shrapnel)
    const DEAGLE = "13111301"; // a pistol with The Bull's Eye
    const AWS = "13521401"; // AWS.338 - Bullseye
    const TARGETED_STRIKE = "2400090"; // mask: crit rate +10 %, crit DMG +25 % against marked enemies
    const EARTHLY_BOOTS = "24011101"; // DMG +30 % against targets with The Bull's Eye
    const build = (
      weapon: string,
      patch: (b: BuildData) => void = () => {},
    ) => {
      const b = defaultBuild();
      b.weaponId = weapon;
      b.bonuses.weakspotHitRate = "30";
      patch(b);
      return b;
    };
    const strike = (b: BuildData) =>
      (b.mods.find((m) => m.slot === "mask")!.code = TARGETED_STRIKE);
    const strikeOff = (b: BuildData) => {
      strike(b);
      const s = b.mods.find((m) => m.slot === "mask")!;
      for (const k of ["core:0", "core:1"])
        s.effects[k] = { on: false, stacks: 0, uptime: 1 };
    };
    const coreInfo = (v: Awaited<ReturnType<typeof simOfBuild>>) =>
      Object.entries(v!.effectInfo).filter(([k]) =>
        k.startsWith("mod:mask:core"),
      );

    it("a Bull's Eye mod without a source of the mark gives nothing", async () => {
      const on = (await simOfBuild(g, build(PIONEER, strike)))!;
      const off = (await simOfBuild(g, build(PIONEER, strikeOff)))!;
      expect(on.dps).toBeCloseTo(off.dps, 6);
      expect(coreInfo(on).every(([, x]) => x.active === 0)).toBe(true);
      // Earthly Boots: their DMG against the mark neither
      const boots = (b: BuildData) =>
        (b.armor.slots.find((x) => x.slot === "shoes")!.id = EARTHLY_BOOTS);
      const shoesOnly = (b: BuildData) =>
        (b.armor.slots.find((x) => x.slot === "shoes")!.id = "24000001");
      expect((await simOfBuild(g, build(PIONEER, boots)))!.dps).toBeCloseTo(
        (await simOfBuild(g, build(PIONEER, shoesOnly)))!.dps,
        0,
      );
    });

    it("with a Bull's Eye weapon: active for the share of the fight with the mark", async () => {
      const on = (await simOfBuild(g, build(DEAGLE, strike)))!;
      const off = (await simOfBuild(g, build(DEAGLE, strikeOff)))!;
      const mark = on.statusShare.mark ?? 0;
      expect(mark).toBeGreaterThan(0.5);
      expect(on.dps).toBeGreaterThan(off.dps * 1.05);
      for (const [, x] of coreInfo(on)) {
        expect(x.mode).toBe("simulated");
        expect(x.active).toBeCloseTo(mark, 6);
      }
    });

    it("the mark of the secondary weapon counts for the main weapon while it is on the target", async () => {
      const withAws = (b: BuildData) => {
        strike(b);
        b.loadout.secondary = {
          ...b.loadout.secondary,
          use: true,
          weaponId: AWS,
        };
        b.loadout.plan = {
          ...b.loadout.plan,
          mode: "manual",
          openShots: "1",
          refreshBelow: "",
          untilStatus: true,
        };
      };
      const withAwsOff = (b: BuildData) => {
        withAws(b);
        strikeOff(b);
      };
      const on = (await simOfBuild(g, build(PIONEER, withAws)))!;
      const off = (await simOfBuild(g, build(PIONEER, withAwsOff)))!;
      // one mark at the start: about 12 s of 60 s
      const mark = on.statusShare.mark ?? 0;
      expect(mark).toBeGreaterThan(0.15);
      expect(mark).toBeLessThan(0.3);
      expect(on.dps).toBeGreaterThan(off.dps);
      for (const [, x] of coreInfo(on)) expect(x.active).toBeCloseTo(mark, 6);
    });

    it("the optimizer: no Bull's Eye parts for KAM - Pioneer, rated with the mark for a Bull's Eye weapon", async () => {
      const markCore = new Set(
        g
          .mods!.data.mods.filter(
            (m) =>
              m.mainEntry ===
              g.mods!.data.mods.find((x) => x.code === TARGETED_STRIKE)!
                .mainEntry,
          )
          .map((m) => m.code),
      );
      const run = async (weapon: string, assumptions = true) => {
        const e = await OptEngine.create(g, build(weapon), {
          ...DEFAULT_OPT_SETTINGS,
          assumptions,
          pins: {
            mods: MOD_SLOTS.filter((s) => s !== "mask"),
            armor: ARMOR_SLOTS.filter((s) => s !== "shoes"),
          },
        });
        const r = await searchBuilds(e.space, e, {
          coarse: "fast",
          passes: 1,
          finalists: 5,
        });
        const best = e.cleanBuild(r.ranked[0].genome);
        return {
          best,
          final: r.ranked[0].final,
          calc: (await simOfBuild(g, best))!.dps,
        };
      };
      const p = await run(PIONEER);
      expect(
        markCore.has(p.best.mods.find((m) => m.slot === "mask")!.code!),
      ).toBe(false);
      expect(p.best.armor.slots.find((x) => x.slot === "shoes")!.id).not.toBe(
        EARTHLY_BOOTS,
      );
      // a Bull's Eye weapon: Earthly Boots count with the mark, also without the assumptions
      // (before: an assumption, 0 with the switch off); without them the optimizer rates as the
      // calculator (with them it gives effects without a setting its own uptime)
      for (const assumptions of [true, false]) {
        const d = await run(DEAGLE, assumptions);
        expect(d.best.armor.slots.find((x) => x.slot === "shoes")!.id).toBe(
          EARTHLY_BOOTS,
        );
        if (!assumptions) expect(d.final).toBeCloseTo(d.calc, 0);
      }
    }, 180_000);
  },
);
