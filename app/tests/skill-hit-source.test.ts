/**
 * Hits of the deviation skills and the weapon's triggers (docs/research.md, "Battle skill and
 * ultimate"): a skill hit of Weapon DMG counts as a hit of the weapon in hand for the item check
 * (`check_weapon_no`; observed in the game: Butterfly Swarm triggers the Shrapnel of SN700 - Finale),
 * but never as a bullet hit (`check_hit_source` + `bullet_hit_source`). The timing of Butterfly Swarm
 * comes from its trees: the tree starts 0.13 s after the cast, the 5 butterflies start together and
 * fly to the target (8 m/s, + 8 m/s²), the skill finds no target beyond 40 m. Real builds need
 * gamefiles/ (else skipped).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import { type GameContext } from "../src/components/calculator/build-calc";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import {
  defaultBuild,
  defaultDeviationState,
  type BuildData,
} from "../src/lib/builds";
import { type LogHit, type LogProc } from "../src/lib/sim-log";
import { matchAttack, type AttackInfo } from "../src/lib/sim-tree";
import {
  flightTime,
  simulate,
  simulateLog,
  type SimInput,
  type SimSettings,
} from "../src/lib/simulation";
import { getTable, haveGameData } from "./game-tables";

const hit = (x: Partial<AttackInfo> = {}): AttackInfo => ({
  attacker: "self",
  victim: "enemy",
  weak: false,
  crit: false,
  keyword: 0,
  formula: 2,
  damage: 100,
  falloff: 1,
  ...x,
});

describe("item and source checks of a hit", () => {
  // the Finale's trigger: Weapon DMG, no keyword hit, only its own items
  const finale = {
    formula_attack_type: [2],
    keyword: [302, 311, 312],
    keyword_negate: true,
    check_weapon_no: true,
    weapon_no: [10512301, 10512302, 10512303, 10512304, 10512305],
  };

  it("check_weapon_no: only hits of the listed items; a skill hit has the weapon in hand", () => {
    expect(matchAttack(finale, hit({ weaponNo: 10512305 }))).toBe(true);
    expect(matchAttack(finale, hit({ weaponNo: 10421201 }))).toBe(false);
    expect(matchAttack(finale, hit({ weaponNo: null }))).toBe(false);
    expect(
      matchAttack(finale, hit({ weaponNo: 10512305, source: "deviation" })),
    ).toBe(true);
    // an item that is not known (older inputs): as before
    expect(matchAttack(finale, hit())).toBe(true);
  });

  it("bullet_hit_source: no skill hit, no melee hit, no tick", () => {
    const bullet = { check_hit_source: true, bullet_hit_source: true };
    expect(matchAttack(bullet, hit({ weaponNo: 10512305 }))).toBe(true);
    expect(matchAttack(bullet, hit())).toBe(true);
    expect(matchAttack(bullet, hit({ weaponNo: null }))).toBe(false);
    expect(
      matchAttack(bullet, hit({ weaponNo: 10512305, source: "deviation" })),
    ).toBe(false);
    expect(matchAttack(bullet, hit({ formula: 1, melee: 2 }))).toBe(false);
    expect(
      matchAttack(
        { ...bullet, formula_attack_type: [4] },
        hit({ formula: 4, tick: true }),
      ),
    ).toBe(false);
  });

  it("flight time: speed × t + acc × t² / 2 = distance", () => {
    // Butterfly Swarm: 8 m/s, + 8 m/s²; 20 m in 1.45 s, 60 m in 3 s
    expect(flightTime({ speed: 8, acc: 8 }, 20)).toBeCloseTo(1.4495, 3);
    expect(flightTime({ speed: 8, acc: 8 }, 60)).toBeCloseTo(3, 9);
    expect(flightTime({ speed: 30, acc: 0 }, 15)).toBeCloseTo(0.5, 9);
    expect(flightTime(undefined, 20)).toBe(0);
  });
});

describe.skipIf(!haveGameData)(
  "Butterfly's Emissary with a Shrapnel gun",
  () => {
    let g: GameContext;
    beforeAll(async () => {
      g = await loadGameContext(getTable, null, async () => []);
    }, 120_000);
    const FINALE = "13512301";
    const PIONEER = "13421201";
    const build = (weapon: string, distance = "", skills = true) => {
      const b: BuildData = defaultBuild();
      b.weaponId = weapon;
      b.bonuses.weakspotHitRate = "30";
      b.bonuses.psi = "500";
      b.scenario.distance = distance;
      b.deviation = { ...defaultDeviationState(), id: "99000001", on: true };
      b.deviation.effects["deviation:own"] = {
        on: false,
        stacks: 0,
        uptime: 1,
      };
      b.deviation.skills.battle = { use: skills, timing: "ready" };
      b.deviation.skills.ultimate = { use: false, timing: "ready" };
      return b;
    };
    const logOf = async (b: BuildData) => {
      let cap: { input: SimInput; settings: SimSettings } | null = null;
      const view = (await simOfBuild(g, b, async (input, settings) => {
        cap = { input, settings };
        return simulate(input, settings);
      }))!;
      const c = cap as unknown as { input: SimInput; settings: SimSettings };
      return {
        view,
        input: c.input,
        log: simulateLog(c.input, c.settings, view),
      };
    };
    /** Hits of log entries (an entry joins `n` equal hits of one moment). */
    const count = (hits: LogHit[]) => hits.reduce((n, h) => n + h.n, 0);
    /** The swarm's hits of each cast and the procs at the moment of a skill hit without a shot. */
    const swarms = (
      view: Awaited<ReturnType<typeof logOf>>["view"],
      log: Awaited<ReturnType<typeof logOf>>["log"],
    ) => {
      const key = (t: number) => t.toFixed(6);
      const shots = new Set(
        log.events.filter((e) => e.k === "shot").map((e) => key(e.t)),
      );
      const skillHits = log.events.filter(
        (e): e is LogHit => e.k === "hit" && e.src === "skill",
      );
      const procs = log.events.filter((e): e is LogProc => e.k === "proc");
      const casts = view.casts.filter((c) => c.kind === "battle");
      return casts.map((c, i) => {
        const next = casts[i + 1]?.at ?? Infinity;
        const hits = skillHits.filter((h) => h.t >= c.at && h.t < next);
        const times = new Set(hits.map((h) => key(h.t)));
        return {
          at: c.at,
          hits,
          procs: procs.filter(
            (p) => times.has(key(p.t)) && !shots.has(key(p.t)),
          ),
        };
      });
    };

    it("SN700 - Finale at 20 m: the swarm triggers Shrapnel in one burst about 1.6 s after the cast", async () => {
      const { view, input, log } = await logOf(build(FINALE, "20"));
      expect(input.weaponNo).toBe(10512305);
      expect(input.skills![0].hits).toMatchObject({
        delay: 0.13,
        flight: { speed: 8, acc: 8 },
        range: 40,
      });
      const all = swarms(view, log).filter((s) => count(s.hits) === 5);
      expect(all.length).toBeGreaterThanOrEqual(3);
      for (const s of all) {
        const first = s.hits[0].t - s.at;
        // the tree's start and the flight over 20 m; the 5 butterflies start together: one moment
        expect(first).toBeCloseTo(0.13 + 1.4495, 3);
        // (the log joins equal hits of one moment: `n` parts)
        expect(s.hits.every((h) => Math.abs(h.t - s.hits[0].t) < 1e-9)).toBe(
          true,
        );
        // every swarm hit is checked: 30 % weakspot hits (always), else 40 %
        expect(s.procs.length).toBeGreaterThanOrEqual(1);
        expect(s.procs.length).toBeLessThanOrEqual(5);
      }
      // nothing in the first second after a cast comes from the swarm
      for (const s of all)
        expect(s.hits.every((h) => h.t - s.at > 1)).toBe(true);
    }, 120_000);

    it("SN700 - Finale at 60 m (its automatic distance): the swarm finds no target (40 m)", async () => {
      const { view, input, log } = await logOf(build(FINALE));
      expect(input.scenario?.distance).toBe(60);
      expect(view.casts.some((c) => c.kind === "battle")).toBe(true);
      expect(log.events.some((e) => e.k === "hit" && e.src === "skill")).toBe(
        false,
      );
    }, 120_000);

    it("SN700 - Finale: a Shrapnel part deals less than the gun's hit it comes from", async () => {
      const { log } = await logOf(build(FINALE, "", false));
      const hits = log.events.filter((e): e is LogHit => e.k === "hit");
      for (const kw of hits.filter((e) => e.src === "keyword" && !e.crit)) {
        const shot = hits.find(
          (e) => e.src === "weapon" && Math.abs(e.t - kw.t) < 1e-9,
        )!;
        expect(shot).toBeDefined();
        // 60 % Attack × the keyword's own bonuses; the crit and weakspot outcome of the parts differ
        const part = kw.dmg / kw.n;
        expect(part).toBeLessThan(shot.dmg / shot.n);
        expect(part).toBeGreaterThan(0.2 * (shot.dmg / shot.n));
      }
    }, 120_000);

    it("KAM - Pioneer ('On hit', Weapon DMG): the swarm's hits can trigger Shrapnel", async () => {
      const { view, log } = await logOf(build(PIONEER));
      const all = swarms(view, log).filter((s) => count(s.hits) === 5);
      expect(all.length).toBeGreaterThan(0);
      expect(all.some((s) => s.procs.length > 0)).toBe(true);
    }, 120_000);
  },
);
