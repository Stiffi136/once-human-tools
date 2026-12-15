/**
 * Hits of the deviation skills are no hits of a weapon item (docs/research.md, "Combat deviations",
 * "Battle skill and ultimate"): the item check (`check_weapon_no`) and the bullet source check
 * (`check_hit_source` + `bullet_hit_source`) of the trees fail for them. SN700 - Finale triggers
 * Shrapnel only on hits of its own items, so Butterfly Swarm does not trigger it; KAM - Pioneer
 * ("On hit", Weapon DMG only) still does. Real builds need gamefiles/ (else skipped).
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

  it("check_weapon_no: only hits of the listed items; a skill hit (no item) never", () => {
    expect(matchAttack(finale, hit({ weaponNo: 10512305 }))).toBe(true);
    expect(matchAttack(finale, hit({ weaponNo: 10421201 }))).toBe(false);
    expect(matchAttack(finale, hit({ weaponNo: null }))).toBe(false);
    // an item that is not known (older inputs): as before
    expect(matchAttack(finale, hit())).toBe(true);
    // without the check a skill hit of Weapon DMG is a hit
    expect(
      matchAttack({ formula_attack_type: [2] }, hit({ weaponNo: null })),
    ).toBe(true);
  });

  it("bullet_hit_source: no skill hit, no melee hit, no tick", () => {
    const bullet = { check_hit_source: true, bullet_hit_source: true };
    expect(matchAttack(bullet, hit({ weaponNo: 10512305 }))).toBe(true);
    expect(matchAttack(bullet, hit())).toBe(true);
    expect(matchAttack(bullet, hit({ weaponNo: null }))).toBe(false);
    expect(matchAttack(bullet, hit({ formula: 1, melee: 2 }))).toBe(false);
    expect(
      matchAttack(
        { ...bullet, formula_attack_type: [4] },
        hit({ formula: 4, tick: true }),
      ),
    ).toBe(false);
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
    const build = (weapon: string, skills = true) => {
      const b: BuildData = defaultBuild();
      b.weaponId = weapon;
      b.bonuses.weakspotHitRate = "30";
      b.bonuses.psi = "500";
      b.deviation = { ...defaultDeviationState(), id: "99000001", on: true };
      b.deviation.effects["deviation:own"] = {
        on: false,
        stacks: 0,
        uptime: 1,
      };
      b.deviation.skills.battle = { use: skills, timing: "ready" };
      b.deviation.skills.ultimate = { use: skills, timing: "ready" };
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
    /** The window of the first Butterfly Swarm's hits (0.5 s after the cast, 5 hits 0.1 s apart). */
    const swarm = (at: number) => [at + 0.5 - 1e-6, at + 0.9 + 1e-6] as const;

    it("SN700 - Finale: the swarm's hits trigger no Shrapnel (its trigger checks the weapon item)", async () => {
      const { view, input, log } = await logOf(build(FINALE));
      expect(input.weaponNo).toBe(10512305);
      const cast = view.casts.find((x) => x.kind === "battle")!;
      const [from, to] = swarm(cast.at);
      const inSwarm = log.events.filter((e) => e.t >= from && e.t <= to);
      // the hands are busy (the ultimate's cast): no shot in the window, only the skill's hits
      expect(inSwarm.some((e) => e.k === "shot")).toBe(false);
      expect(
        inSwarm.filter((e) => e.k === "hit" && e.src === "skill").length,
      ).toBe(5);
      expect(inSwarm.some((e) => e.k === "proc")).toBe(false);
      // every proc of the fight comes with a shot of the gun at the same moment
      const shots = new Set(
        log.events.filter((e) => e.k === "shot").map((e) => e.t.toFixed(6)),
      );
      const procs = log.events.filter((e): e is LogProc => e.k === "proc");
      expect(procs.length).toBeGreaterThan(10);
      for (const p of procs) expect(shots.has(p.t.toFixed(6))).toBe(true);
    }, 120_000);

    it("SN700 - Finale: a Shrapnel part deals less than the gun's hit it comes from", async () => {
      const { log } = await logOf(build(FINALE, false));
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
      const cast = view.casts.find((x) => x.kind === "battle")!;
      const [from, to] = swarm(cast.at);
      const inSwarm = log.events.filter((e) => e.t >= from && e.t <= to);
      expect(inSwarm.some((e) => e.k === "shot")).toBe(false);
      expect(inSwarm.some((e) => e.k === "proc")).toBe(true);
    }, 120_000);
  },
);
