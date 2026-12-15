/**
 * The shot cycle of weapons with a bolt pull (bolt-action sniper rifles, pump shotguns): the formula
 * of the game scripts, the bolt pull not after the last round, the buckets of Bolt speed and Post-Fire
 * Delay, Rapid Shot Style, animation canceling (combat scenario), the simulation and its log. The
 * parts with real items need gamefiles/. See docs/research.md, "Shot cycle".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { choosePrint } from "../src/lib/calibration";
import {
  computeDamage,
  magazineSeconds,
  shotCycle,
  type DamageInput,
  type ShotCycleSpec,
} from "../src/lib/damage";
import { bucketOf, emptyTotals, MOD_SLOTS } from "../src/lib/mods";
import { DEFAULT_OPT_SETTINGS, searchBuilds } from "../src/lib/optimizer";
import { scenarioOf } from "../src/lib/scenario";
import {
  DEFAULT_SIM_SETTINGS,
  simulate,
  simulateLog,
  type SimInput,
} from "../src/lib/simulation";
import { loadWeapons, rawText } from "../src/lib/weapons";
import { getTable, haveGameData } from "./game-tables";

const SN700: ShotCycleSpec = { interval: 0.5, plugTime: 1, shotsPerPlug: 1 };
const AWS: ShotCycleSpec = { interval: 0.54, plugTime: 0.95, shotsPerPlug: 1 };
const S870: ShotCycleSpec = { interval: 0.37, plugTime: 0.38, shotsPerPlug: 1 };
const DP12: ShotCycleSpec = {
  interval: 0.355,
  plugTime: 0.4333,
  shotsPerPlug: 2,
};
const RAPID = { plugSpeed: 0.5, postFireReduce: 0.5 };
const rpmOf = (c: { mean: number }) => 60 / c.mean;

describe("the formula", () => {
  it("the attributes have buckets", () => {
    expect(bucketOf("weapon_plug_speed_add_rate")).toBe("plugSpeed");
    expect(bucketOf("weapon_shootbackswing_plug_time_reduce")).toBe(
      "postFireReduce",
    );
  });

  it("SN700: 40 RPM, 80 RPM with Rapid Shot legendary (Bolt +50 %, Post-Fire Delay −50 %)", () => {
    expect(rpmOf(shotCycle(SN700))).toBeCloseTo(40, 9);
    const r = shotCycle(SN700, RAPID);
    expect(r.fire).toBeCloseTo(0.25, 9);
    expect(r.plug).toBeCloseTo(0.5, 9);
    expect(r.plugged).toBeCloseTo(0.75, 9);
    expect(rpmOf(r)).toBeCloseTo(80, 9);
    // rare and epic: 57.1 and 66.7 RPM
    expect(
      rpmOf(shotCycle(SN700, { plugSpeed: 0.3, postFireReduce: 0.3 })),
    ).toBeCloseTo(57.14, 2);
    expect(
      rpmOf(shotCycle(SN700, { plugSpeed: 0.4, postFireReduce: 0.4 })),
    ).toBeCloseTo(66.67, 2);
    expect(rpmOf(shotCycle(AWS, RAPID))).toBeCloseTo(80.5, 1);
  });

  it("the fire rate shortens only the interval: +20 % on the SN700 gives 42.4 RPM, not 48", () => {
    expect(rpmOf(shotCycle(SN700, { fireRate: 0.2 }))).toBeCloseTo(42.35, 2);
    expect(rpmOf(shotCycle(SN700, { fireRate: 0.2, ...RAPID }))).toBeCloseTo(
      84.7,
      1,
    );
    // a further factor (Fast Gunner) too
    expect(shotCycle(SN700, { fireFactor: 2 }).interval).toBeCloseTo(0.25, 9);
  });

  it("the shot interval stays a lower bound", () => {
    // Post-Fire Delay −80 % (the cap) and Bolt speed 99.9 %: max(I, 0.1 + 0.001) = I
    const c = shotCycle(SN700, { plugSpeed: 5, postFireReduce: 5 });
    expect(c.plug).toBeCloseTo(0.001, 9);
    expect(c.fire).toBeCloseTo(0.1, 9);
    expect(c.plugged).toBe(0.5);
    // a malus lengthens the bolt pull (min −10: 11 ×)
    expect(shotCycle(SN700, { plugSpeed: -20 }).plug).toBeCloseTo(11, 9);
  });

  it("pump shotguns: S870 80 RPM, DP12 105 RPM (two shots per pump); fire rate +25 %: +11 %, +14 %", () => {
    expect(rpmOf(shotCycle(S870))).toBeCloseTo(80, 9);
    expect(rpmOf(shotCycle(DP12))).toBeCloseTo(104.96, 2);
    expect(rpmOf(shotCycle(S870, { fireRate: 0.25 }))).toBeCloseTo(88.8, 1);
    expect(rpmOf(shotCycle(DP12, { fireRate: 0.25 }))).toBeCloseTo(119.8, 1);
  });

  it("no bolt pull after the last round of the magazine", () => {
    const c = shotCycle(SN700);
    // 5 rounds: 4 bolt pulls (1.5 s) and the interval after the last shot
    expect(magazineSeconds(c, 5)).toBeCloseTo(4 * 1.5 + 0.5, 9);
    expect(magazineSeconds(c, 1)).toBeCloseTo(0.5, 9);
    // DP12: a pump after the 2nd, 4th … 10th round; not after the 12th
    const d = shotCycle(DP12);
    expect(magazineSeconds(d, 12)).toBeCloseTo(
      12 * 0.355 + 5 * (d.plugged - 0.355),
      9,
    );
    // a weapon without a bolt pull: rounds × interval
    expect(
      magazineSeconds(
        shotCycle({ interval: 0.1, plugTime: 0, shotsPerPlug: 0 }),
        30,
      ),
    ).toBeCloseTo(3, 9);
  });

  it("animation canceling: max(I, δ + P); the bolt pull stays", () => {
    const c = shotCycle(SN700, { cancelDelay: 0.1 });
    expect(c.cancel).toBe(true);
    expect(c.plugged).toBeCloseTo(1.1, 9);
    const r = shotCycle(SN700, { ...RAPID, cancelDelay: 0.1 });
    expect(r.plugged).toBeCloseTo(0.6, 9); // 100 RPM
    // the interval stays the bound: 120 RPM at most
    expect(shotCycle(SN700, { ...RAPID, cancelDelay: 0 }).plugged).toBe(0.5);
    // no effect without a bolt pull
    const semi = shotCycle(
      { interval: 0.71, plugTime: 0, shotsPerPlug: 0 },
      { cancelDelay: 0.1, ...RAPID },
    );
    expect(semi.cancel).toBe(false);
    expect(semi.mean).toBe(0.71);
    // the scenario: off by default, the delay from the field (empty: 0.1 s)
    expect(scenarioOf(undefined).cancelDelay).toBeNull();
    expect(
      scenarioOf({ ...defaultBuild().scenario, cancel: "1", cancelDelay: "" })
        .cancelDelay,
    ).toBe(0.1);
    expect(
      scenarioOf({
        ...defaultBuild().scenario,
        cancel: "1",
        cancelDelay: "0.25",
      }).cancelDelay,
    ).toBe(0.25);
    expect(
      scenarioOf({
        ...defaultBuild().scenario,
        cancel: "",
        cancelDelay: "0.25",
      }).cancelDelay,
    ).toBeNull();
  });
});

const BASE: DamageInput = {
  attack: 100,
  pellets: 1,
  rpm: 40,
  shotCycle: SN700,
  magazine: 5,
  reloadSeconds: 3,
  critRate: 0,
  critDmg: 0,
  weakspotDmg: 0,
  weaponDmg: 0,
  enemyDmg: 0,
  vulnerability: 0,
  weakspotHitRate: 0,
};

describe("the average model", () => {
  it("the magazine, the fire rate and the DPS", () => {
    const r = computeDamage(BASE);
    expect(r.rpm).toBeCloseTo(40, 9);
    expect(r.magazineTime).toBeCloseTo(6.5, 9);
    expect(r.cycleTime).toBeCloseTo(9.5, 9);
    expect(r.sustainedDps).toBeCloseTo(500 / 9.5, 9);
    expect(r.burstDps).toBeCloseTo(100 / 1.5, 9);
    const rapid = computeDamage({ ...BASE, ...RAPID });
    expect(rapid.rpm).toBeCloseTo(80, 9);
    expect(rapid.magazineTime).toBeCloseTo(4 * 0.75 + 0.5, 9);
    const cancel = computeDamage({ ...BASE, cancelDelay: 0.1 });
    expect(cancel.shot.plugged).toBeCloseTo(1.1, 9);
  });

  it("a weapon without a shot cycle: 60 / rpm as before", () => {
    const i = {
      ...BASE,
      shotCycle: null,
      rpm: 600,
      magazine: 10,
      fireRate: 0.5,
    };
    const r = computeDamage({ ...i, ...RAPID, cancelDelay: 0.1 });
    expect(r.rpm).toBeCloseTo(900, 9);
    expect(r.magazineTime).toBeCloseTo(10 / 15, 9);
  });
});

describe("the simulation", () => {
  const input = (base: DamageInput): SimInput => ({
    base,
    totals: emptyTotals(),
    keywordStatus: 0,
    keywordBuffId: 0,
    trigger: "tree",
    program: { attrInit: {}, buffs: {} },
    roots: [],
    track: [],
    weaponType: 5,
  });

  it("a bolt pull after each shot with rounds left, none after the last; the average model agrees", () => {
    // cycles of 6.5 s + 3 s: 4 magazines in 38 s
    const s = simulate(input(BASE), { ...DEFAULT_SIM_SETTINGS, duration: 38 });
    expect(s.shots).toBe(20);
    expect(s.reloads).toBe(3); // the 4th ends with the fight
    expect(s.dps).toBeCloseTo(computeDamage(BASE).sustainedDps, 6);
    const r = simulate(input({ ...BASE, ...RAPID }), {
      ...DEFAULT_SIM_SETTINGS,
      duration: 26,
    });
    // 3.5 s + 3 s: 4 magazines in 26 s
    expect(r.shots).toBe(20);
  });

  it("the log: the shot times and the bolt pulls", () => {
    const settings = { ...DEFAULT_SIM_SETTINGS, duration: 12 };
    const inp = input({ ...BASE, ...RAPID });
    const res = simulate(inp, settings);
    const log = simulateLog(inp, settings, res);
    const shots = log.events.filter((e) => e.k === "shot").map((e) => e.t);
    // 0, 0.75, 1.5, 2.25, 3.0; the reload from 3.5 s to 6.5 s; then 6.5 …
    expect(shots.slice(0, 6).map((t) => Math.round(t * 1000) / 1000)).toEqual([
      0, 0.75, 1.5, 2.25, 3, 6.5,
    ]);
    const plugs = log.plugs ?? [];
    expect(
      plugs
        .slice(0, 4)
        .map((p) => [p.from, p.to].map((t) => Math.round(t * 1000) / 1000)),
    ).toEqual([
      [0.25, 0.75],
      [1, 1.5],
      [1.75, 2.25],
      [2.5, 3],
    ]);
    // no bolt pull after the 5th shot: the reload begins at 3.5 s
    expect(log.reloads[0].from).toBeCloseTo(3.5, 9);
    const canceled = simulateLog(
      input({ ...BASE, cancelDelay: 0.1 }),
      settings,
      res,
    );
    const ct = canceled.events
      .filter((e) => e.k === "shot")
      .map((e) => Math.round(e.t * 1000) / 1000);
    expect(ct.slice(0, 3)).toEqual([0, 1.1, 2.2]);
  });
});

// ---------------------------------------------------------------- the game data

describe.skipIf(!haveGameData)("the weapons of the game data", () => {
  it("the card's RPM is 60 / (interval + bolt pull / shots per bolt pull) for every weapon", async () => {
    const ws = await loadWeapons(getTable);
    const gunBase = (await getTable("data/gun_base_params_data")) as Record<
      string,
      Record<string, number>
    >;
    expect(ws.length).toBeGreaterThan(80);
    const bad: string[] = [];
    let plugs = 0;
    for (const w of ws) {
      const c = shotCycle({
        interval: w.shotInterval!,
        plugTime: w.plugTime!,
        shotsPerPlug: w.shotsPerPlug!,
      });
      if (Math.round(rpmOf(c)) !== w.rpm)
        bad.push(`${rawText(w.name)} ${rpmOf(c)} ${w.rpm}`);
      if (w.shotsPerPlug) plugs++;
    }
    expect(bad).toEqual([]);
    // the bolt-action sniper rifles and the pump shotguns
    expect(plugs).toBeGreaterThanOrEqual(9);
    // the same for every record of the blueprints (105 guns, also the duplicates)
    const bps = (await getTable("data/gun_blueprint_data")) as Record<
      string,
      Record<string, unknown>
    >;
    const equip = (await getTable("data/equip_data")) as Record<
      string,
      Record<string, unknown>
    >;
    let n = 0;
    for (const bp of Object.values(bps)) {
      if (bp.blueprint_template_no !== 10) continue;
      const g = gunBase[String(equip[String(bp.gun_item_no)]?.gun_no)];
      if (!g) continue;
      const iv =
        g.default_shoot_mode === 3
          ? g.auto_time_interval
          : g.single_time_interval;
      const k = g.shoot_time_to_trigger_plug;
      const c = iv + (k ? g.plug_time / k : 0);
      expect(Math.round(60 / c)).toBe(g.weapon_rpm_affix_value);
      n++;
    }
    expect(n).toBeGreaterThanOrEqual(105);
  });
});

describe.skipIf(!haveGameData)("builds with real items", () => {
  let g: GameContext;
  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () => []);
  });
  const FINALE = "13512301"; // SN700 - Finale
  const AWS338 = "13521401"; // AWS.338 - Bullseye
  const S870W = "13241201"; // S870 - Sandstorm (pump)
  const DB12 = "13222301"; // DB12 - Raining Cash (pump, two shots per pump)
  const M82 = "13531101"; // M82A1: semi-automatic, no bolt pull
  const RAPID_SNIPER = "30399160"; // Rapid Sniper, legendary
  const RAPID_SNIPER_RARE = "30399154";
  const GAUGE = "30399125"; // 12-Gauge (Rapid Shot for shotguns), legendary
  const build = (weapon: string, patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = weapon;
    patch(b);
    return b;
  };
  const calib = (id: string) => (b: BuildData) =>
    choosePrint(b.calib, g.calibration!.data.byId.get(id)!);
  const cancel = (b: BuildData) => {
    b.scenario.cancel = "1";
  };
  const rpm = async (b: BuildData) =>
    (await evaluateBuild(g, b))!.numbers.r.rpm;

  it("SN700 - Finale: 40 → 80 RPM with Rapid Shot legendary, 57.1 with rare", async () => {
    expect(await rpm(build(FINALE))).toBeCloseTo(40, 6);
    const c = (await evaluateBuild(g, build(FINALE, calib(RAPID_SNIPER))))!;
    expect(c.numbers.input.plugSpeed).toBeCloseTo(0.5, 9);
    expect(c.numbers.input.postFireReduce).toBeCloseTo(0.5, 9);
    expect(c.numbers.r.rpm).toBeCloseTo(80, 6);
    expect(await rpm(build(FINALE, calib(RAPID_SNIPER_RARE)))).toBeCloseTo(
      57.14,
      1,
    );
    expect(await rpm(build(AWS338, calib(RAPID_SNIPER)))).toBeCloseTo(80.5, 1);
    // animation canceling: max(0.5, 0.1 + 1.0) = 1.1 s; with Rapid Shot 0.6 s
    expect(await rpm(build(FINALE, cancel))).toBeCloseTo(60 / 1.1, 6);
    expect(
      await rpm(
        build(FINALE, (b) => {
          calib(RAPID_SNIPER)(b);
          cancel(b);
        }),
      ),
    ).toBeCloseTo(100, 6);
  }, 60_000);

  it("the simulation follows: Rapid Shot gives more shots and DPS", async () => {
    const s0 = (await simOfBuild(g, build(FINALE)))!;
    const s1 = (await simOfBuild(g, build(FINALE, calib(RAPID_SNIPER))))!;
    // the in-game numbers: 29.5 and 44.8 shots per minute with the reloads
    expect(s0.shots).toBeGreaterThan(28);
    expect(s0.shots).toBeLessThan(31);
    expect(s1.shots).toBeGreaterThan(43);
    expect(s1.shots).toBeLessThan(47);
    expect(s1.dps / s0.dps).toBeGreaterThan(1.3);
  }, 60_000);

  it("pump shotguns: 12-Gauge's fire rate +25 % shortens only the interval", async () => {
    expect(await rpm(build(S870W))).toBeCloseTo(80, 6);
    expect(await rpm(build(S870W, calib(GAUGE)))).toBeCloseTo(88.8, 1);
    expect(await rpm(build(DB12))).toBeCloseTo(105, 0);
    expect(await rpm(build(DB12, calib(GAUGE)))).toBeCloseTo(119.8, 1);
    expect(await rpm(build(S870W, cancel))).toBeCloseTo(60 / 0.48, 6);
  }, 60_000);

  it("a semi-automatic sniper: only Reload Efficiency and Attack of Rapid Shot count, canceling does nothing", async () => {
    const plain = (await evaluateBuild(g, build(M82)))!;
    const rapid = (await evaluateBuild(g, build(M82, calib(RAPID_SNIPER))))!;
    const both = (await evaluateBuild(
      g,
      build(M82, (b) => (calib(RAPID_SNIPER)(b), cancel(b))),
    ))!;
    expect(plain.numbers.r.rpm).toBeCloseTo(60 / 0.71, 6);
    expect(rapid.numbers.r.rpm).toBeCloseTo(plain.numbers.r.rpm, 9);
    expect(both.numbers.r.rpm).toBeCloseTo(plain.numbers.r.rpm, 9);
    expect(rapid.numbers.r.magazineTime).toBeCloseTo(
      plain.numbers.r.magazineTime,
      9,
    );
    expect(rapid.numbers.r.reloadSeconds).toBeCloseTo(
      plain.numbers.r.reloadSeconds / 1.15,
      9,
    );
    // the roll (+50 %) multiplies the weapon's Attack, the style's −10 % is one of the Attack %
    expect(rapid.numbers.input.attack).toBeCloseTo(
      plain.numbers.input.attack * 1.5,
      9,
    );
    expect(rapid.numbers.input.attackPct).toBeCloseTo(
      plain.numbers.input.attackPct - 0.1,
      9,
    );
  }, 60_000);

  it("the optimizer rates and picks Rapid Shot for the SN700 (calibrations only)", async () => {
    const b = build(FINALE, (x) => (x.bonuses.weakspotHitRate = "30"));
    const e = await OptEngine.create(g, b, {
      ...DEFAULT_OPT_SETTINGS,
      mode: "sustained",
      pins: { mods: [...MOD_SLOTS], armor: [...ARMOR_SLOTS] },
      axes: {
        hides: false,
        cradle: false,
        calib: true,
        food: false,
        secMod: false,
      },
      burstTail: 0,
    });
    const r = await searchBuilds(e.space, e, { coarse: "sim", restarts: 1 });
    const best = e.cleanBuild(r.ranked[0].genome);
    const print = g.calibration!.data.byId.get(best.calib.print)!;
    expect(print.styleId).toBe(2); // Rapid Shot Style (Rapid Sniper)
    expect(print.quality).toBe(4);
    // its score: far above the build without a calibration
    const base = (await e.score([e.currentGenome()], "final"))[0];
    expect(r.ranked[0].final / base).toBeGreaterThan(1.5);
  }, 300_000);
});
