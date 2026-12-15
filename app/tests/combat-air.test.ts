/**
 * Combat and metres in the air: "out of combat" (fight_status_checker) holds only before the first
 * hit of the fight (CompBattleInfoServer: a hit starts combat, out_of_fight_time 6 s without one
 * ends it); the Gravity Tide Set builds Upper Hand stacks every 5 m in the air (the scenario's time
 * in the air × the run speed) and loses one every 5 s; cradle Tactical Leap's stacks of the time in
 * the air. See docs/research.md, "Combat and metres in the air".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { effectValue, type AttrEffect } from "../src/lib/buff-effects";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { DEFAULT_SCENARIO, scenarioRule } from "../src/lib/scenario";
import { MOD_SLOTS } from "../src/lib/mods";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import { type GameContext } from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { DEFAULT_OPT_SETTINGS, searchBuilds } from "../src/lib/optimizer";
import { getTable, haveGameData, treeKeys } from "./game-tables";

const effect = (e: Partial<AttrEffect>): AttrEffect => ({
  attr: "crit_rate",
  bucket: "critRate",
  value: 0.1,
  perStack: 0,
  maxStacks: 0,
  duration: 0,
  conditions: [],
  target: "self",
  ...e,
});
const ON = { on: true, stacks: 0, uptime: 1 };

describe("combat and time in the air: rules of the static values", () => {
  it("out of combat counts never, in combat always (the simulation decides the hits before the fight)", () => {
    const out = effect({ conditions: [{ id: "combat", value: 2 }] });
    const inside = effect({ conditions: [{ id: "combat", value: 1 }] });
    expect(scenarioRule(out, DEFAULT_SCENARIO)).toEqual({
      share: 0,
      decided: true,
    });
    expect(
      effectValue(inside, { ...ON, uptime: 0 }, DEFAULT_SCENARIO),
    ).toBeCloseTo(0.1);
  });

  it("metres in the air: none without time in the air; stacks of the time in the air last longer", () => {
    const dist = effect({ conditions: [{ id: "on_air_dist_trigger" }] });
    expect(effectValue(dist, ON, DEFAULT_SCENARIO)).toBe(0);
    expect(
      effectValue(dist, ON, { ...DEFAULT_SCENARIO, airborne: 0.5 }),
    ).toBeCloseTo(0.1);
    // Tactical Leap: +3 stacks per second in the air, −1 on the ground: 4 × the time in the air
    const leap = effect({
      conditions: [{ id: "state", value: 40, linger: 3 }],
    });
    expect(effectValue(leap, ON, DEFAULT_SCENARIO)).toBe(0);
    expect(
      effectValue(leap, ON, { ...DEFAULT_SCENARIO, airborne: 0.1 }),
    ).toBeCloseTo(0.04);
    expect(
      effectValue(leap, ON, { ...DEFAULT_SCENARIO, airborne: 0.5 }),
    ).toBeCloseTo(0.1);
  });
});

describe.skipIf(!haveGameData)(
  "combat and metres in the air with the game data",
  () => {
    let g: GameContext;
    beforeAll(async () => {
      g = await loadGameContext(getTable, null, async () =>
        treeKeys("behavior_sco_me"),
      );
    });
    const PIONEER = "13421201";
    const STARFALL_FOX = "30310130"; // mask: Crit Rate +10 % out of combat, doubled in the air
    const GRAVITY_TIDE = 1036;
    const plain = (slot: string) =>
      g.armor!.data.parts.find((x) => x.slot === slot && !x.skill)!.id;
    const build = (patch: (b: BuildData) => void = () => {}) => {
      const b = defaultBuild();
      b.weaponId = PIONEER;
      b.bonuses.weakspotHitRate = "30";
      patch(b);
      return b;
    };
    const mask = (hide: string | null) => (b: BuildData) => {
      const x = b.armor.slots.find((y) => y.slot === "mask")!;
      x.id = plain("mask");
      x.hide = hide;
    };
    const gravity = (pieces: number, air: string) => (b: BuildData) => {
      const set = g.armor!.data.sets.find((s) => s.id === GRAVITY_TIDE)!;
      for (const [slot, id] of Object.entries(set.parts).slice(0, pieces))
        b.armor.slots.find((x) => x.slot === slot)!.id = id!;
      b.scenario.airborne = air;
    };
    const shots = async (b: BuildData) => (await simOfBuild(g, b))!;

    it("Starfall Fox Skin: only the first shot is out of combat", async () => {
      const with_ = await shots(build(mask(STARFALL_FOX)));
      const without = await shots(build(mask(null)));
      const first = with_.effectInfo["armor:hide:mask:0"];
      expect(first.mode).toBe("simulated");
      // one shot of 60 s: active for less than a second
      expect(first.active!).toBeLessThan(1 / 60);
      // the doubling in the air needs the first shot too: off in the static values
      expect(with_.effectInfo["armor:hide:mask:1"]).toEqual({
        mode: "scenario",
        active: 0,
      });
      // one more crit chance on the first shot: a few DPS at most
      expect(with_.dps - without.dps).toBeGreaterThanOrEqual(0);
      expect(with_.dps - without.dps).toBeLessThan(5);
      // also with time in the air
      const air = await shots(
        build((b) => {
          mask(STARFALL_FOX)(b);
          b.scenario.airborne = "100";
        }),
      );
      expect(air.dps - without.dps).toBeLessThan(5);
    });

    it("Starfall Fox Skin in a burst: a cold start gives the first shot of the magazine the crit rate", async () => {
      const burst = (hide: string | null) =>
        build((b) => {
          mask(hide)(b);
          b.loadout.melee = {
            ...b.loadout.melee,
            use: true,
            weaponId: "13910401",
          };
        });
      // the simulation in the burst mode (the optimizer's settings)
      const rate = async (prep: boolean, hide: string | null) => {
        const e = await OptEngine.create(g, burst(hide), {
          ...DEFAULT_OPT_SETTINGS,
          mode: "burst",
          prep,
          pins: { mods: [...MOD_SLOTS], armor: [...ARMOR_SLOTS] },
        });
        return (await e.score([e.currentGenome()], "final"))[0];
      };
      // a cold start: the magazine's first shot is out of combat (a small gain); with preparation
      // the first hit of the preparation would take it (a heavy attack of the melee weapon, not in
      // the burst), so the search of the plan may start cold: never less than without the skin
      expect(await rate(false, STARFALL_FOX)).toBeGreaterThan(
        await rate(false, null),
      );
      expect(await rate(true, STARFALL_FOX)).toBeGreaterThanOrEqual(
        await rate(true, null),
      );
    }, 60_000);

    it("Gravity Tide Set: no stacks without time in the air, an equilibrium with it", async () => {
      const stacks = async (air: string, pieces = 3) => {
        const v = await shots(build(gravity(pieces, air)));
        return { v, info: v.effectInfo["armor:set:1036:3:3"] };
      };
      const none = await stacks("0");
      expect(none.info.active ?? 0).toBe(0);
      const half = await stacks("50");
      const full = await stacks("100");
      // 50 %: 1.9 m/s in the air, a stack every 2.7 s, one lost every 5 s: about 5–6 stacks on average
      expect(half.info.stacks!).toBeGreaterThan(3);
      expect(half.info.stacks!).toBeLessThan(8);
      expect(full.info.stacks!).toBeGreaterThan(half.info.stacks!);
      expect(full.info.stacks!).toBeLessThanOrEqual(12);
      expect(half.v.dps).toBeGreaterThan(none.v.dps);
      expect(full.v.dps).toBeGreaterThan(half.v.dps);
      // the 4-piece bonus (+15 % above 8 stacks) needs the stacks: none at 0 %
      const four0 = await stacks("0", 4);
      expect(four0.v.dps).toBeCloseTo(none.v.dps, 6);
      const four = await stacks("100", 4);
      expect(four.v.effectInfo["armor:set:1036:3:5"].active!).toBeGreaterThan(
        0.3,
      );
      expect(four.v.dps).toBeGreaterThan(full.v.dps);
    });

    it("the optimizer: rates them as the calculator; no Gravity Tide without time in the air", async () => {
      const rate = async (b: BuildData) => {
        const e = await OptEngine.create(g, b, {
          ...DEFAULT_OPT_SETTINGS,
          assumptions: false,
          pins: { mods: [...MOD_SLOTS], armor: [...ARMOR_SLOTS] },
        });
        return (await e.score([e.currentGenome()], "final"))[0];
      };
      for (const b of [
        build(mask(STARFALL_FOX)),
        build(gravity(4, "0")),
        build(gravity(4, "50")),
      ])
        expect(await rate(b)).toBeCloseTo((await shots(b)).dps, 0);
      // a search over the armor at 0 % in the air: at most two Gravity Tide pieces (their
      // magazine bonus), never the stacks
      const e = await OptEngine.create(g, build(), {
        ...DEFAULT_OPT_SETTINGS,
        assumptions: true,
        pins: { mods: [...MOD_SLOTS], armor: [] },
      });
      const r = await searchBuilds(e.space, e, {
        coarse: "fast",
        passes: 1,
        finalists: 5,
      });
      const best = e.cleanBuild(r.ranked[0].genome);
      const set = g.armor!.data.sets.find((s) => s.id === GRAVITY_TIDE)!;
      const pieces = best.armor.slots.filter((x) =>
        Object.values(set.parts).includes(x.id ?? ""),
      ).length;
      expect(pieces).toBeLessThan(3);
    }, 180_000);
  },
);
