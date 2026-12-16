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
import { type LogBuff, type LogHit, type LogProc } from "../src/lib/sim-log";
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
        settings: c.settings,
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
        // a weakspot hit of the swarm fires the Finale, a body hit does not (observed; see below)
        expect(s.procs.length).toBe(weakHits(s.hits));
      }
      // nothing in the first second after a cast comes from the swarm
      for (const s of all)
        expect(s.hits.every((h) => h.t - s.at > 1)).toBe(true);
    }, 120_000);

    /** Weakspot hits among the hits of a cast (the log joins equal hits of one moment: `n` parts). */
    const weakHits = (hits: LogHit[]) =>
      hits.reduce((n, h) => n + (h.weak ? h.n : 0), 0);

    it("SN700 - Finale: only the swarm's weakspot hits fire the Finale; the damage of all 5 hits stays", async () => {
      // observed in the game (2026-12-15, training dummy): the body hits of the swarm gave no Shrapnel
      // and no Reverb. The Finale's tree has the same checks on both branches (only the 40 % node
      // differs), so this is the observation, OBSERVED_SKILL_PROCS (docs/research.md, "Stacking")
      const { view, input, log } = await logOf(build(FINALE, "20"));
      expect(input.skills![0].hits).toMatchObject({ count: 5, procs: 0 });
      const all = swarms(view, log).filter((s) => count(s.hits) === 5);
      expect(all.length).toBeGreaterThanOrEqual(3);
      // the weakspot share of skill hits is the simulation's weakspot rate (30 %): 1.5 of 5 on average
      const weak = all.reduce((n, s) => n + weakHits(s.hits), 0);
      expect(weak / all.length).toBeGreaterThan(1);
      expect(weak / all.length).toBeLessThan(2);
      for (const s of all) expect(count(s.hits)).toBe(5);
    }, 120_000);

    it("SN700 - Finale: on level ground 1 of 5 butterflies hits the head: 1 Reverb stack per cast, every time", async () => {
      // observed in the game (2026-12-15): always exactly 1 Reverb stack (1 head hit, 4 body hits)
      const b = build(FINALE, "20");
      b.sim.weakspotRate = "20";
      const { view, log } = await logOf(b);
      const all = swarms(view, log).filter((s) => count(s.hits) === 5);
      expect(all.length).toBeGreaterThanOrEqual(3);
      for (const s of all) {
        expect(weakHits(s.hits)).toBe(1);
        // 1 proc, 1 Reverb stack more
        expect(s.procs).toHaveLength(1);
      }
    }, 120_000);

    it("SN700 - Finale: the cast draws the weapon again (the weapon switch state): Reverb ends, then the swarm builds it", async () => {
      // the behaviour me01_skill01 hides the weapon (EffectHandHoldVisible, use_take_out_behavior) and shows it
      // with the take-out behaviour (a hold change, StateAction 45) at 0.46 s: the Finale's node 92
      // (state_checker 45) dispels Reverb 354508010/020/030. The ultimate shows it without (no reset)
      const b = build(FINALE, "20");
      const { view, input, settings, log } = await logOf(b);
      expect(input.skills![0].redraw).toBeCloseTo(0.46, 6);
      const reverb = (l: typeof log) =>
        l.buffs.filter((x: LogBuff) => x.id === 354508010);
      const stacksAt = (l: typeof log, t: number) => {
        let n = 0;
        for (const x of reverb(l))
          for (const [at, stacks] of x.steps)
            if (at <= t + 1e-9 && t < x.to - 1e-9) n = stacks;
        return reverb(l).some((x) => x.from <= t + 1e-9 && t < x.to - 1e-9)
          ? n
          : 0;
      };
      const casts = view.casts.filter((c) => c.kind === "battle");
      expect(casts.length).toBeGreaterThanOrEqual(3);
      // right after the draw no Reverb, every time
      for (const c of casts) expect(stacksAt(log, c.at + 0.46 + 0.01)).toBe(0);
      // without the draw (an older model) the stacks of the shots stay over a cast
      const kept = simulateLog(
        {
          ...input,
          skills: input.skills!.map((x) => ({ ...x, redraw: undefined })),
        },
        settings,
        view,
      );
      expect(casts.some((c) => stacksAt(kept, c.at + 0.46 + 0.01) > 0)).toBe(
        true,
      );
      // the swarm's weakspot hits build Reverb again after the cast (1 proc: 1 stack)
      for (const sw of swarms(view, log).filter((x) => x.procs.length > 0))
        expect(stacksAt(log, sw.procs[0].t + 1e-6)).toBeGreaterThanOrEqual(1);
      // the ultimate does not draw again (use_take_out_behavior false)
      const u = build(FINALE, "20", false);
      u.deviation.skills.ultimate = { use: true, timing: "ready" };
      const ult = await logOf(u);
      expect(ult.input.skills![0].redraw).toBeUndefined();
    }, 120_000);

    it("SN700 - Finale: from a raised position 4 of 5 butterflies hit the head: 4 Reverb stacks", async () => {
      // observed in the game (2026-12-15): standing a little higher: 4 Reverb stacks
      const b = build(FINALE, "20");
      b.sim.weakspotRate = "80";
      const { view, log } = await logOf(b);
      const all = swarms(view, log).filter((s) => count(s.hits) === 5);
      expect(all.length).toBeGreaterThanOrEqual(3);
      for (const s of all) {
        expect(weakHits(s.hits)).toBe(4);
        // 4 procs, each +1 Reverb stack (the parts of a proc: stacks + 1): 4 stacks more, or the maximum
        expect(s.procs).toHaveLength(4);
        // every proc adds one stack (parts = stacks + 1); a proc while the magazine holds its last bullet
        // (3+ stacks) has the parts of the last bullet (5). Reverb starts again at the cast (see above)
        const parts = s.procs.map((p) => p.parts);
        for (let i = 1; i < parts.length; i++)
          expect(parts[i]).toBeGreaterThanOrEqual(
            Math.min(5, parts[i - 1] + 1),
          );
        expect(Math.max(...parts)).toBeLessThanOrEqual(5);
      }
    }, 120_000);

    it("SN700 - Finale: with the ultimate first, every swarm hit is a weakspot hit and fires: 5 procs, Reverb at 4, 10+ weakspot events", async () => {
      // observed in the game (2026-12-15): ultimate, then battle skill, no shots: 4 Reverb stacks (the
      // maximum) and 10 stacks of Invincible Strike (cradle; one stack per weakspot hit event). The
      // weakspot branch has no limit per cast
      const b = build(FINALE, "20");
      b.deviation.skills.ultimate = { use: true, timing: "ready" };
      const { view, log } = await logOf(b);
      const ult = view.casts.find((c) => c.kind === "ultimate")!;
      expect(ult).toBeDefined();
      const inWindow = swarms(view, log).filter(
        (s) => count(s.hits) === 5 && s.at >= ult.at && s.at < ult.until,
      );
      expect(inWindow.length).toBeGreaterThan(0);
      for (const s of inWindow) {
        expect(s.hits.every((h) => h.weak)).toBe(true);
        expect(s.procs.length).toBe(5);
        // 5 parts = 4 Reverb stacks + 1: the maximum
        expect(Math.max(...s.procs.map((p) => p.parts))).toBe(5);
        // weakspot hit events of the cast: the 5 butterflies and the parts of the Shrapnel procs
        // (Invincible Strike: 1 stack each, at most 10)
        const t0 = s.hits[0].t;
        const weakEvents = log.events
          .filter((e): e is LogHit => e.k === "hit" && e.t === t0 && !!e.weak)
          .reduce((n, h) => n + h.n, 0);
        expect(weakEvents).toBeGreaterThanOrEqual(10);
      }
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

    it("KAM - Pioneer ('On hit', Weapon DMG): the swarm's hit event can trigger Shrapnel", async () => {
      // the cast causes at most 1 proc (OBSERVED_SKILL_PROCS, observed with the Finale; 30 % per hit)
      const b = build(PIONEER);
      b.sim.duration = "600";
      const { view, log } = await logOf(b);
      const all = swarms(view, log).filter((s) => count(s.hits) === 5);
      expect(all.length).toBeGreaterThan(0);
      expect(all.some((s) => s.procs.length > 0)).toBe(true);
    }, 120_000);
  },
);
