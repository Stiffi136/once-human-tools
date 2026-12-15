/**
 * Explosive Shrapnel (mask mod, core effect 9613, buff 589613000): every 20th Shrapnel trigger is a Blast
 * Shrapnel with +300 % of the Shrapnel base and a guaranteed crit. The mod's buff only saves "boom_rate";
 * the Shrapnel tree (110100000) counts the triggers (NodeCreateHitInfoEx "repeat", one per trigger) with
 * the counter buff 110120000 on the player, which at 20 stacks sets the crit rate bonus of the next
 * Shrapnel hit and adds the base. The rounds of a proc, the hit event of a keyword for the copy of its
 * proc only, and the replay. The game-data cases need gamefiles/ (else skipped). See docs/research.md,
 * "Keyword counters of the mask mods".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import type { GameContext } from "../src/components/calculator/build-calc";
import { OptEngine } from "../src/components/calculator/optimizer-engine";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { slotView } from "../src/components/calculator/mod-view";
import { defaultSetting } from "../src/lib/buff-effects";
import {
  buildRows,
  type ReplayLabels,
} from "../src/components/replay/replay-rows";
import type { ReplayData } from "../src/components/replay/replay-calc";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { ARMOR_SLOTS } from "../src/lib/armor";
import { MOD_SLOTS } from "../src/lib/mods";
import { DEFAULT_OPT_SETTINGS } from "../src/lib/optimizer";
import { indexLog } from "../src/lib/sim-replay";
import type { LogHit, LogProc, SimLog } from "../src/lib/sim-log";
import {
  TreeRuntime,
  type RuntimeHost,
  type SimNode,
  type SimProgram,
} from "../src/lib/sim-tree";
import {
  simulateLog,
  type SimInput,
  type SimSettings,
} from "../src/lib/simulation";
import { getTable, haveGameData } from "./game-tables";

const node = (
  type: string,
  params: Record<string, unknown> = {},
  out: Record<string, number[]> = {},
): SimNode => ({ type, params, out, pins: {}, args: {} }) as unknown as SimNode;

describe("rounds of a keyword proc (no game data)", () => {
  // a copy of a keyword buff: "hit_shrap" -> NodeCreateHitInfoEx (only "repeat") -> a cast of a counter
  const program = (): SimProgram =>
    ({
      attrInit: {},
      buffs: {
        "1:1#linked": {
          key: "1:1#linked",
          id: 1,
          level: 1,
          life: 2,
          maxStack: -1,
          multi: 64,
          degradeStack: 0,
          tags: [],
          keyword: null,
          tree: {
            entry: 0,
            nodes: {
              "0": node("NodeBuffNone", {}, { none_task_out: [1] }),
              "1": node(
                "NodeCustomEvent",
                { custom_event: "hit_shrap" },
                { trigger: [2] },
              ),
              "2": node("NodeCreateHitInfoEx", {}, { repeat: [3], hit: [] }),
              "3": node("NodeCastBuffToTarget", { buff_id: 2 }),
            },
          },
        },
        "2:1": {
          key: "2:1",
          id: 2,
          level: 1,
          life: 60,
          maxStack: 20,
          multi: 1,
          degradeStack: 0,
          tags: [],
          keyword: null,
          tree: null,
        },
      },
    }) as unknown as SimProgram;
  const host = (): RuntimeHost =>
    ({
      now: () => 0,
      schedule: () => {},
      chance: () => true,
      pick: () => 0,
      attr: () => 0,
      property: () => 0,
      keywordProc: () => {},
    }) as unknown as RuntimeHost;

  it("one round per trigger, for the copy of the proc only; a trait's own hit event counts no more", () => {
    const p = program();
    const rt = new TreeRuntime(p, host());
    const copy = p.buffs["1:1#linked"];
    // an older copy that still lives
    rt.addBuff(copy, "self", "self");
    for (let proc = 0; proc < 3; proc++) {
      rt.beginRounds();
      const mine = rt.addBuff(copy, "self", "self");
      rt.emitHit("hit_shrap", mine);
      // 2 triggers per proc (Cage Helmet, Reverb)
      rt.hitRound();
      rt.hitRound();
      rt.endRounds();
      // the trait's NodeTriggerCustomEvent after its cast of the keyword: no new rounds
      rt.emit({ kind: "custom", name: "hit_shrap", unit: "self", data: null });
      rt.hitRound();
    }
    expect(rt.stacks("self", 2)).toBe(6);
  });
});

describe.skipIf(!haveGameData)("Explosive Shrapnel with the game data", () => {
  let g: GameContext;
  const PIONEER = "13421201"; // KAM - Pioneer: Shrapnel, one trigger per proc
  const FINALE = "13512301"; // SN700 - Finale: up to 5 triggers × 5 parts on the last bullet
  const GENERAL = "2400086"; // Explosive Shrapnel <General>, mask
  const VIOLENT = "2400187"; // Explosive Shrapnel <Violent>, mask

  beforeAll(async () => {
    g = await loadGameContext(getTable, null, async () => []);
  });
  const build = (
    weapon: string,
    code: string | null,
    patch: (b: BuildData) => void = () => {},
  ) => {
    const b = defaultBuild();
    b.weaponId = weapon;
    b.bonuses.weakspotHitRate = "30";
    if (code) b.mods.find((x) => x.slot === "mask")!.code = code;
    patch(b);
    return b;
  };
  const coreOff = (b: BuildData) => {
    b.mods.find((x) => x.slot === "mask")!.effects["core:0"] = {
      on: false,
      stacks: 0,
      uptime: 1,
    };
  };
  /** The simulation of a build and the event log of its run. */
  const logOf = async (b: BuildData) => {
    let captured: { input: SimInput; settings: SimSettings } | null = null;
    const view = (await simOfBuild(g, b, async (input, settings) => {
      captured = { input, settings };
      const { simulate } = await import("../src/lib/simulation");
      return simulate(input, settings);
    }))!;
    const c = captured as unknown as { input: SimInput; settings: SimSettings };
    return { view, log: simulateLog(c.input, c.settings, view) };
  };
  /** The Shrapnel triggers of the fight in order, and the trigger of each Blast Shrapnel (1-based). */
  const triggersOf = (log: SimLog) => {
    let n = 0;
    // [triggers before the proc, triggers of the proc] of the proc of each Blast Shrapnel (its hits
    // come after its proc in the log)
    const blastAt: [number, number][] = [];
    const events = log.events.filter((e) => e.k === "proc" || e.k === "hit");
    let proc: [number, number] = [0, 0];
    for (const e of events) {
      if (e.k === "proc") {
        proc = [n, (e as LogProc).count];
        n += (e as LogProc).count;
      } else if ((e as LogHit).blast) blastAt.push(proc);
    }
    return { triggers: n, blastAt };
  };

  it("the core effect is simulated: activations, no uptime of its own", async () => {
    const v = (await simOfBuild(g, build(PIONEER, GENERAL)))!;
    const info = v.effectInfo["mod:mask:core:0"];
    expect(info.mode).toBe("simulated");
    expect(info.eventBound).toBe(true);
    expect(info.activations).toBe(v.blastHits);
    expect(info.startStacks).toBe(20);
    // +300 % of the base, a value of the Shrapnel base bucket
    expect(info.startValue).toBeCloseTo(3, 9);
    // the core effect: "counter at 20"; the static values count it for 1 of 20 triggers
    const sv = (await slotView(
      g.mods!,
      build(PIONEER, GENERAL).mods.find((x) => x.slot === "mask")!,
    ))!;
    const [core] = sv.entries[0].effects;
    expect(core.bucket).toBe("kw.shrapnel.base");
    expect(core.value).toBeCloseTo(3, 9);
    expect(core.conditions).toContainEqual({ id: "counter", value: 20 });
    expect(defaultSetting(core).uptime).toBeCloseTo(0.05, 9);
  });

  it("every 20th Shrapnel trigger explodes; the counter goes on over reloads (KAM - Pioneer)", async () => {
    const { view, log } = await logOf(build(PIONEER, GENERAL));
    const { triggers } = triggersOf(log);
    // 118 procs of one trigger in 60 s; the magazine has fewer than 20 procs: no reset at the reload
    expect(triggers).toBeGreaterThan(100);
    expect(view.blastHits).toBe(Math.floor(triggers / 20));
    const blasts = log.events.filter(
      (e): e is LogHit => e.k === "hit" && !!e.blast,
    );
    expect(blasts.length).toBe(view.blastHits);
    // each one a guaranteed crit, in the keyword hits
    for (const h of blasts) {
      expect(h.crit).toBe(true);
      expect(h.src).toBe("keyword");
      expect(h.n).toBe(1);
    }
    // at the 20th, 40th, … trigger (its proc is the one that reaches the multiple of 20)
    let n = 0;
    const procs: number[] = [];
    for (const e of log.events) if (e.k === "proc") procs.push((n += e.count));
    const blastProcs = procs.filter((x) => x % 20 === 0).length;
    expect(blastProcs).toBe(blasts.length);
  });

  it("the damage of a Blast Shrapnel: 4 × the base with a crit (plausible against a normal Shrapnel hit)", async () => {
    const { log } = await logOf(build(PIONEER, GENERAL));
    const shrap = log.events.filter(
      (e): e is LogHit => e.k === "hit" && e.src === "keyword",
    );
    const blast = shrap.filter((h) => h.blast);
    const normal = shrap.filter((h) => !h.blast);
    const mean = (l: LogHit[]) =>
      l.reduce((a, h) => a + h.dmg / h.n, 0) / l.reduce((a, h) => a + 1, 0);
    const ratio = mean(blast) / mean(normal);
    // expected values: a normal hit has the crit share (5 % crit rate), the blast always crits, base × 4
    expect(ratio).toBeGreaterThan(4);
    expect(ratio).toBeLessThan(4 * 1.6);
    // the same with the core effect off: no blast; the other Shrapnel hits are unchanged
    const off = await logOf(build(PIONEER, GENERAL, coreOff));
    expect(off.view.blastHits).toBe(0);
    const offHits = off.log.events.filter(
      (e): e is LogHit => e.k === "hit" && e.src === "keyword",
    );
    expect(mean(offHits)).toBeCloseTo(mean(normal), 6);
  });

  it("counts every trigger of a proc (SN700 - Finale: Reverb, up to 5 triggers), over a long fight", async () => {
    const b = build(FINALE, GENERAL, (x) => (x.sim.duration = "300"));
    const { view, log } = await logOf(b);
    const { triggers, blastAt } = triggersOf(log);
    expect(view.procHits!.count).toBeGreaterThan(1);
    expect(view.blastHits).toBe(Math.floor(triggers / 20));
    // the blast lies in the proc that holds the 20th, 40th, … trigger
    expect(blastAt.length).toBe(view.blastHits);
    blastAt.forEach(([start, count], i) => {
      expect(start).toBeLessThan(20 * (i + 1));
      expect(start + count).toBeGreaterThanOrEqual(20 * (i + 1));
    });
  });

  it("DPS before / after (KAM - Pioneer, SN700 - Finale, 60 s, expected values)", async () => {
    for (const [weapon, min, max] of [
      [PIONEER, 0.02, 0.06],
      [FINALE, 0.015, 0.05],
    ] as const) {
      const off = (await simOfBuild(g, build(weapon, GENERAL, coreOff)))!.dps;
      const on = (await simOfBuild(g, build(weapon, GENERAL)))!.dps;
      expect(on / off - 1).toBeGreaterThan(min);
      expect(on / off - 1).toBeLessThan(max);
    }
    // the variants share the core effect
    const v = (await simOfBuild(g, build(PIONEER, VIOLENT)))!;
    expect(v.effectInfo["mod:mask:core:0"].mode).toBe("simulated");
    expect(v.blastHits).toBeGreaterThan(0);
  });

  it("the replay shows a Blast Shrapnel as its own hit", async () => {
    const { log } = await logOf(build(PIONEER, GENERAL));
    const d = {
      arms: {
        main: {
          name: "KAM - Pioneer",
          keyword: { name: "Shrapnel", element: null },
        },
      },
      buffs: {},
      skills: [],
    };
    const labels = new Proxy(
      {
        lang: "en",
        blast: "Blast {name}",
        arm: {},
        status: {},
        bucket: {},
      } as Record<string, unknown>,
      {
        get: (t, k: string) => (k in t ? t[k] : `${k}`),
      },
    ) as unknown as ReplayLabels;
    const rows = buildRows(
      d as unknown as ReplayData,
      indexLog(log),
      labels,
      (x) => String(x),
    );
    const blast = rows.filter((r) => r.text === "Blast Shrapnel");
    expect(blast.length).toBeGreaterThan(0);
    expect(
      blast.every((r) => r.group === "hit" && r.note.includes("crit")),
    ).toBe(true);
  });

  it("the optimizer rates it with the simulation", async () => {
    const e = await OptEngine.create(g, build(PIONEER, null), {
      ...DEFAULT_OPT_SETTINGS,
      axes: {
        hides: false,
        cradle: false,
        calib: false,
        food: false,
        secMod: false,
      },
      burstTail: 0,
      pins: {
        mods: MOD_SLOTS.filter((s) => s !== "mask"),
        armor: [...ARMOR_SLOTS],
      },
    });
    const i = e.space.genes.findIndex(
      (x) => x.kind === "mod" && x.slot === "mask",
    );
    expect(i).toBeGreaterThanOrEqual(0);
    const k = e.space.options[i].findIndex(
      (o) => o.kind === "mod" && o.code === GENERAL,
    );
    expect(k).toBeGreaterThanOrEqual(0);
    const genome = e.space.genes.map((_, j) => (j === i ? k : -1));
    const [rated] = await e.score([genome], "final");
    const clean = e.cleanBuild(genome);
    const calc = (await simOfBuild(g, clean))!;
    expect(calc.blastHits).toBeGreaterThan(0);
    expect(rated).toBeCloseTo(calc.dps, 0);
  });
});
