/**
 * The battle skill and the ultimate of the combat deviations: the behaviour files (compact
 * bindict layout), the loader against the raw data (Butterfly's Emissary), the Activity Rating,
 * and the skills in the simulation (cooldown and charges, Deviant Power, busy hands, off = none).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { armorContext } from "../src/components/calculator/armor-view";
import { type GameContext } from "../src/components/calculator/build-calc";
import { deviationContext } from "../src/components/calculator/deviation-view";
import { modContext } from "../src/components/calculator/mod-view";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { loadArmor } from "../src/lib/armor";
import { decode } from "../src/lib/bindict";
import { BuffEvaluator, evalFormula } from "../src/lib/buff-effects";
import {
  defaultBuild,
  defaultDeviationState,
  restoreDeviationState,
  type BuildData,
} from "../src/lib/builds";
import { computeDamage, type DamageInput } from "../src/lib/damage";
import {
  cooldownFactor,
  loadDeviations,
  type DeviationData,
} from "../src/lib/deviations";
import { bindictBlob } from "../src/lib/marshal";
import { emptyTotals, loadMods } from "../src/lib/mods";
import { loadKeywords } from "../src/lib/keywords";
import {
  DEFAULT_SIM_SETTINGS,
  simulate,
  type SimInput,
  type SimSkill,
} from "../src/lib/simulation";
import { loadWeapons } from "../src/lib/weapons";
import {
  englishTranslator,
  getTable,
  haveGameData,
  languageTranslator,
  treeKeys,
} from "./game-tables";

const BASE: DamageInput = {
  attack: 100,
  pellets: 1,
  rpm: 600,
  magazine: 10,
  reloadSeconds: 2,
  critRate: 0,
  critDmg: 0,
  weakspotDmg: 0.5,
  weaponDmg: 0,
  enemyDmg: 0,
  vulnerability: 0,
  weakspotHitRate: 0,
  psiIntensity: 100,
};

const input = (skills: SimSkill[]): SimInput => ({
  base: BASE,
  totals: emptyTotals(),
  keywordStatus: 0,
  keywordBuffId: 0,
  trigger: "tree",
  program: { buffs: {}, attrInit: {} },
  roots: [],
  track: [],
  weaponType: 0,
  skills,
});

const battle = (x: Partial<SimSkill> = {}): SimSkill => ({
  kind: "battle",
  cd: 15,
  charges: 1,
  energy: null,
  busy: 0.5,
  hits: {
    count: 5,
    attackPerPsi: 1.2,
    attackType: 2,
    element: 0,
    delay: 0.5,
    spacing: 0.1,
  },
  refill: 0,
  window: null,
  timing: "ready",
  ...x,
});

const run = (skills: SimSkill[], duration = 60) =>
  simulate(input(skills), { ...DEFAULT_SIM_SETTINGS, duration });

describe("formulas and ratings", () => {
  it("evaluates NodeCustomCalculate formulas", () => {
    expect(
      evalFormula(
        "(deviation_degree+deviation_degree_corr)/10*pve_gundamage_up",
        {
          deviation_degree: 5,
          deviation_degree_corr: 5,
          pve_gundamage_up: 0.3,
        },
      ),
    ).toBeCloseTo(0.3, 9);
    expect(evalFormula("a*b", { a: 2 })).toBeNaN();
  });

  it("Activity Rating: cooldown ÷ (0.5 + activity / 10)", () => {
    expect(cooldownFactor(5)).toBeCloseTo(1, 9);
    expect(cooldownFactor(1)).toBeCloseTo(0.6, 9);
    expect(15 / cooldownFactor(3)).toBeCloseTo(18.75, 9);
  });

  it("keeps older deviation states: skills off, activity 5", () => {
    const d = restoreDeviationState({ id: "99000001", on: true });
    expect(d.skills.battle.use).toBe(false);
    expect(d.skills.ultimate.use).toBe(false);
    expect(d.activity).toBe(5);
    expect(d.powerFull).toBe(true);
  });
});

describe("skills in the simulation (synthetic)", () => {
  it("keeps the cooldown and the charges", () => {
    const r = run([battle()]);
    // at 0, then at the first shot (or reload) at least 15 s later: no cast during a reload
    expect(r.casts.length).toBe(4);
    expect(r.casts[0].at).toBe(0);
    const two = run([battle({ charges: 2 })]);
    // two uses at once, then one every 15 s
    expect(two.casts.length).toBe(5);
    for (let i = 1; i < r.casts.length; i++)
      expect(r.casts[i].at - r.casts[i - 1].at).toBeGreaterThanOrEqual(
        15 - 1e-9,
      );
    // the hits are a source of their own: 4 casts × 5 hits × Psi 100 × 1.2
    const hit = computeDamage({
      ...BASE,
      deviation: { attackPerPsi: 1.2, attackType: 2, element: 0, interval: 1 },
    }).deviation!.average;
    expect(r.split.skill).toBeCloseTo(4 * 5 * hit, 6);
  });

  it("off: no cast, no damage, the fight of the build without skills", () => {
    const none = run([]);
    const r = simulate(
      { ...input([]), skills: undefined },
      { ...DEFAULT_SIM_SETTINGS, duration: 60 },
    );
    expect(none.casts).toEqual([]);
    expect(none.split.skill).toBe(0);
    expect(r.dps).toBeCloseTo(none.dps, 9);
  });

  it("busy hands: fewer shots", () => {
    const shots = run([]).shots;
    const busy = run([battle({ busy: 2, hits: null })]).shots;
    expect(busy).toBeLessThan(shots);
  });

  it("Deviant Power: a full bar is used, the next cast waits for the refill", () => {
    const ult = battle({
      kind: "ultimate",
      cd: 0,
      energy: { max: 100, start: 100, perSecond: 2 },
      hits: null,
      window: {
        duration: 10,
        buckets: { weaponDmg: 0.5 },
        target: {},
        targetDuration: 0,
        weakspot: 1,
      },
    });
    const r = run([ult]);
    // at 0 and at the first shot after 100 / 2 = 50 s
    expect(r.casts.length).toBe(2);
    expect(r.casts[1].at).toBeGreaterThanOrEqual(50);
    expect(r.casts[1].at).toBeLessThan(53);
    expect(r.windows.filter((w) => w.kind === "deviation").length).toBe(2);
    const empty = run([
      { ...ult, energy: { max: 100, start: 0, perSecond: 1 } },
    ]);
    expect(empty.casts).toEqual([]);
    // the buff raises the weapon damage
    expect(r.split.weapon).toBeGreaterThan(run([]).split.weapon);
  });

  it("automatic timing: tries the moments and keeps the best", () => {
    const r = run([battle({ timing: "auto" })]);
    expect(r.skillPlan?.tried).toBe(3);
    expect(r.skillPlan?.kinds).toEqual(["battle"]);
  });
});

describe.skipIf(!haveGameData)(
  "Butterfly's Emissary: battle skill and ultimate",
  () => {
    let data: DeviationData;
    const en = englishTranslator();

    it("reads the compact behaviour file", () => {
      const file = path.resolve(
        __dirname,
        "../../gamefiles/scripts_out/game_common/data/behavior/player/me01_skill01.pyc",
      );
      const b = decode(bindictBlob(new Uint8Array(fs.readFileSync(file)))!, {
        compact: true,
      }) as Record<string, Record<string, unknown>>;
      expect(b.base_info.cd).toBe(15);
      expect(b.base_info.name).toBe("me01_skill01");
    });

    it("loads both skills from the raw data", async () => {
      data = await loadDeviations(
        getTable,
        new BuffEvaluator(getTable),
        treeKeys("behavior_sco_me"),
      );
      const d = data.byId.get("99000001")!;
      const [battle, ult] = d.skills;
      expect(battle).toMatchObject({
        kind: "battle",
        behavior: "me01_skill01",
        cd: 15,
        charges: 1,
        energy: false,
        defaultKey: "E",
      });
      expect(en(battle.name)).toBe("Butterfly Swarm");
      expect(en(battle.label)).toBe("Deviation Battle Skill");
      expect(battle.busy).toBeCloseTo(0.46, 6);
      // 5 hits of 1.2 × Psi Intensity as Weapon DMG (behavior_player_me01_skill01_shoot)
      expect(battle.hits).toMatchObject({
        count: 5,
        attackType: 2,
        element: 0,
      });
      expect(battle.hits!.perPsi[4]).toBeCloseTo(1.2, 9);
      // the tree starts at 0.13 of the 1 s animation; 5 butterflies (NodeMonsterMissile, 8 m/s + 8 m/s²)
      // to a target within 40 m (NodeViewTargetCheckTask)
      expect(battle.hits!.start).toBeCloseTo(0.13, 9);
      expect(battle.hits).toMatchObject({
        flight: { speed: 8, acc: 8 },
        range: 40,
      });
      expect(ult).toMatchObject({
        kind: "ultimate",
        energy: true,
        refill: 1,
        duration: 18,
        defaultKey: "X",
      });
      expect(en(ult.name)).toBe("Mitsuko's Guidance");
      expect(ult.busy).toBeCloseTo(1.2, 6);
      // buff 550000181: Weapon DMG (rating + 5) / 10 × 30 %, every hit a weakspot hit; on hit
      // 550000184 on the target: Weapon DMG reduction −(rating + 5) / 10 × 34 % for 10 s
      const at = (r: number, attr: string) =>
        ult.effects[r - 1].find((e) => e.attr === attr)!;
      expect(at(5, "attack_type_dam_add_rate_remote").value).toBeCloseTo(
        0.3,
        9,
      );
      expect(at(1, "attack_type_dam_add_rate_remote").value).toBeCloseTo(
        0.18,
        9,
      );
      expect(at(5, "non_weak_convert_to_weak_rate").value).toBe(100);
      expect(at(5, "attack_type_ignore_dam_rate_remote")).toMatchObject({
        target: "enemy",
        duration: 10,
      });
      expect(at(5, "attack_type_ignore_dam_rate_remote").value).toBeCloseTo(
        -0.34,
        9,
      );
    });

    it("raises the simulated damage; Activity Rating and the switches count", async () => {
      const ev = new BuffEvaluator(getTable);
      const [weapons, keywords, mods, armor] = await Promise.all([
        loadWeapons(getTable),
        loadKeywords(getTable),
        loadMods(getTable),
        loadArmor(getTable, ev),
      ]);
      const g: GameContext = {
        weapons: new Map(weapons.map((w) => [w.id, w])),
        weaponNames: new Map(),
        traitNames: new Map(),
        keywords: { data: keywords, ev, tr: null },
        mods: modContext(mods, ev, null, keywords),
        armor: armorContext(armor, null),
        deviation: deviationContext(data, languageTranslator("en"), keywords),
        getTable,
      };
      const kam = weapons.find((w) => en(w.name) === "KAM - Pioneer")!;
      const build = (f: (b: BuildData) => void) => {
        const b = defaultBuild();
        b.weaponId = kam.id;
        b.bonuses.weakspotHitRate = "30";
        b.bonuses.psi = "500";
        b.deviation = { ...defaultDeviationState(), id: "99000001", on: true };
        b.deviation.effects["deviation:own"] = {
          on: false,
          stacks: 0,
          uptime: 1,
        };
        f(b);
        return b;
      };
      const none = (await simOfBuild(
        g,
        build(() => {}),
      ))!;
      expect(none.casts).toEqual([]);
      const both = (await simOfBuild(
        g,
        build((b) => {
          b.deviation.skills.battle = { use: true, timing: "ready" };
          b.deviation.skills.ultimate = { use: true, timing: "ready" };
        }),
      ))!;
      const kinds = both.casts.map((c) => c.kind);
      // battle skill every 15 s (and the ultimate's busy time), the ultimate once (Deviant Power)
      expect(kinds.filter((k) => k === "battle").length).toBe(4);
      expect(kinds.filter((k) => k === "ultimate").length).toBe(1);
      expect(both.split.skill).toBeGreaterThan(0);
      expect(both.dps).toBeGreaterThan(none.dps * 1.5);
      // Activity Rating 1: cooldown 25 s
      const slow = (await simOfBuild(
        g,
        build((b) => {
          b.deviation.activity = 1;
          b.deviation.skills.battle = { use: true, timing: "ready" };
        }),
      ))!;
      expect(slow.casts.filter((c) => c.kind === "battle").length).toBe(3);
      // the deviation off: no skills either
      const off = (await simOfBuild(
        g,
        build((b) => {
          b.deviation.on = false;
          b.deviation.skills.battle = { use: true, timing: "ready" };
        }),
      ))!;
      expect(off.casts).toEqual([]);
    });
  },
);
