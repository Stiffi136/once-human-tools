/**
 * The event log of the simulation and the replay (lib/sim-log.ts, lib/sim-replay.ts,
 * components/replay/replay-calc.ts): a run with the log has the numbers of the run without it, the
 * sum of the logged hits is the total damage, the buff spans agree with the uptimes of the result,
 * and a normal simulation writes no log. Real builds need gamefiles/ (else skipped).
 */
import { describe, expect, it, vi } from "vitest";
import {
  loadGameContext,
  runCalc,
  SimCache,
} from "../src/components/calculator/calc-engine";
import type { GameContext } from "../src/components/calculator/build-calc";
import {
  layoutNumbers,
  NUMBER_CAP,
} from "../src/components/replay/replay-numbers";
import {
  columnIcon,
  tileIcons,
  type ReplayData,
} from "../src/components/replay/replay-calc";
import type { ReplayLabels } from "../src/components/replay/replay-rows";
import {
  buffIcons,
  replayTiles,
  TILE_GLYPH,
} from "../src/components/replay/replay-tiles";
import { restoreBuild, type BuildData } from "../src/lib/builds";
import type { JobControl } from "../src/lib/calc-jobs";
import { NO_KEYWORD_BONUSES, type DamageInput } from "../src/lib/damage";
import { emptyTotals } from "../src/lib/mods";
import { LogSink, type LogHit, type SimLog } from "../src/lib/sim-log";
import {
  bonusesAt,
  buffAt,
  buffSeconds,
  buffsAt,
  damageAt,
  eventsOf,
  handAt,
  indexLog,
  logTotal,
  mergedAt,
  reloadAt,
  stackSeconds,
  stepTime,
  swapAt,
} from "../src/lib/sim-replay";
import {
  buffKey,
  type SimBuffDef,
  type SimNode,
  type SimProgram,
} from "../src/lib/sim-tree";
import {
  DEFAULT_SIM_SETTINGS,
  simulate,
  simulateLog,
  type SimInput,
  type SimSettings,
} from "../src/lib/simulation";
import { getTable, haveGameData } from "./game-tables";

// ---------------------------------------------------------------- hand-made trees

type N = Partial<SimNode> & { type: string };
const node = (n: N): SimNode => ({
  params: {},
  out: {},
  pins: {},
  args: {},
  ...n,
});
const buff = (
  id: number,
  nodes: Record<number, N> | null,
  extra: Partial<SimBuffDef> = {},
): SimBuffDef => ({
  key: buffKey(id, 1),
  id,
  level: 1,
  life: 0,
  maxStack: -1,
  multi: 1,
  degradeStack: 0,
  tags: [],
  tree: nodes
    ? {
        entry: 0,
        nodes: Object.fromEntries(
          Object.entries(nodes).map(([k, v]) => [k, node(v)]),
        ),
      }
    : null,
  keyword: null,
  ...extra,
});

const BASE: DamageInput = {
  attack: 100,
  pellets: 1,
  rpm: 600,
  magazine: 10,
  reloadSeconds: 2,
  critRate: 0.25,
  critDmg: 0.5,
  weakspotDmg: 0.5,
  weaponDmg: 0,
  enemyDmg: 0,
  vulnerability: 0,
  weakspotHitRate: 0,
};

const SHRAPNEL = 110100000;
const STACK = 900;

/**
 * A trait (buff 1): every hit adds a stack of buff 900 (up to 5, 1.5 s; each stack +10 % Weapon
 * DMG); every hit has a 30 % chance to trigger Shrapnel (2 triggers per proc).
 */
const WEAPON_HIT = {
  attack_type: [],
  keyword: [312],
  keyword_negate: true,
  formula_attack_type: [2],
};

const program = (): SimProgram => ({
  buffs: {
    [buffKey(1, 1)]: buff(1, {
      0: { type: "NodeBuffNone", out: { none_task_out: [1, 3] } },
      1: {
        type: "NodeAttackEvent",
        params: { check_args: WEAPON_HIT },
        out: { trigger: [2] },
      },
      2: {
        type: "NodeCastBuffToTarget",
        params: { buff_id: STACK },
        args: { buff_stack: 1 },
      },
      3: {
        type: "NodeAttackEvent",
        params: { check_args: WEAPON_HIT },
        out: { trigger: [4] },
      },
      4: {
        type: "NodeBuffProbabilityTask",
        params: { probability: 30 },
        out: { process: [5] },
      },
      5: { type: "NodeCastBuffToTarget", params: { buff_id: SHRAPNEL } },
    }),
    [buffKey(STACK, 1)]: buff(
      STACK,
      {
        0: { type: "NodeBuffNone", out: { none_task_out: [1] } },
        1: {
          type: "NodeChecker",
          params: {
            trigger_checker: [
              { type: "buff_stack_checker", params: { op: 0, value: 0 } },
            ],
            trigger_op: 1,
            trigger_once: false,
          },
          out: { trigger: [2] },
        },
        2: {
          type: "NodeChangeAttr",
          params: {
            change_attr: [
              {
                attribute: "attack_type_dam_add_rate_remote",
                value: 0,
                extra_value: 0.1,
                value_type: 1,
              },
            ],
            max_level: 0,
          },
          pins: { extra_level: [3, "utility", "buff_stack"] },
        },
        3: { type: "NodeGetBuffStack" },
      },
      { life: 1.5, maxStack: 5 },
    ),
    [buffKey(SHRAPNEL, 1)]: buff(SHRAPNEL, null, { keyword: "shrapnel" }),
  },
  attrInit: {},
});

const input = (extra: Partial<SimInput> = {}): SimInput => ({
  base: {
    ...BASE,
    keyword: {
      params: {
        id: "shrapnel",
        kind: "hit",
        element: null,
        base: 0.5,
        stacks: 1,
        count: 2,
        critEnable: false,
        duration: 0,
        tick: 0,
      },
      bonuses: { ...NO_KEYWORD_BONUSES },
      chance: 0,
      usesChanceBonus: false,
    },
  },
  totals: emptyTotals(),
  keywordStatus: 312,
  keywordBuffId: SHRAPNEL,
  trigger: "tree",
  program: program(),
  roots: [{ buffId: 1, level: 1 }],
  track: [{ key: buffKey(STACK, 1), id: STACK }],
  weaponType: 0,
  ...extra,
});

const settings = (s: Partial<SimSettings> = {}): SimSettings => ({
  ...DEFAULT_SIM_SETTINGS,
  weakspotRate: 0.3,
  ...s,
});

const hitsOf = (log: SimLog) => eventsOf(log, "hit");
const sum = (hits: LogHit[]) => hits.reduce((a, h) => a + h.dmg, 0);

describe("event log of the simulation", () => {
  it("a normal simulation writes no log", () => {
    const hit = vi.spyOn(LogSink.prototype, "hit");
    const step = vi.spyOn(LogSink.prototype, "step");
    const r = simulate(input(), settings());
    expect(r.shots).toBe(200);
    expect(hit).not.toHaveBeenCalled();
    expect(step).not.toHaveBeenCalled();
    expect("log" in r).toBe(false);
    // the random runs neither
    simulate(input(), settings({ mode: "random", runs: 5 }));
    expect(hit).not.toHaveBeenCalled();
    simulateLog(input(), settings(), r);
    expect(hit).toHaveBeenCalled();
    expect(step).toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("the logged run has the numbers of the run without the log (expected values)", () => {
    const r = simulate(input(), settings());
    const log = simulateLog(input(), settings(), r);
    expect(log.summary.total).toBe(r.total);
    expect(log.summary.split).toEqual(r.split);
    expect(log.summary.byWeapon).toEqual(r.byWeapon);
    expect(log.summary.shots).toBe(r.shots);
    expect(log.summary.hits).toBe(r.hits);
    expect(log.summary.reloads).toBe(r.reloads);
    expect(log.summary.procs).toBe(r.procs);
    expect(log.truncatedAt).toBeNull();
    expect([log.start, log.end]).toEqual([0, 60]);
    // and the simulation after it is unchanged (the log changes nothing)
    expect(simulate(input(), settings()).total).toBe(r.total);
  });

  it("the sum of the hits is the total damage, by source too", () => {
    const r = simulate(input(), settings());
    const log = simulateLog(input(), settings(), r);
    const hits = hitsOf(log);
    expect(logTotal(log)).toBeCloseTo(r.total, 6);
    for (const src of ["weapon", "keyword", "extra", "dot"] as const)
      expect(sum(hits.filter((h) => h.src === src))).toBeCloseTo(
        r.split[src],
        6,
      );
    // one shot event per shot, one weapon hit per hit, one proc event per proc
    expect(eventsOf(log, "shot")).toHaveLength(r.shots);
    expect(hits.filter((h) => h.src === "weapon")).toHaveLength(r.hits);
    expect(eventsOf(log, "proc")).toHaveLength(r.procs);
    // the events are in time order
    const times = log.events.map((e) => e.t);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    // the damage so far at the end of the fight is the total
    const ix = indexLog(log);
    expect(damageAt(ix, log.end)).toBeCloseTo(r.total, 6);
    expect(damageAt(ix, -1)).toBe(0);
  });

  it("random mode: the log is the first run", () => {
    const s = settings({ mode: "random", runs: 1, seed: 7 });
    const one = simulate(input(), s);
    const log = simulateLog(input(), s, one);
    expect(log.mode).toBe("random");
    expect(log.summary.total).toBe(one.total);
    expect(logTotal(log)).toBeCloseTo(one.total, 6);
    // real outcomes: a crit hit deals more than a normal one
    const weapon = hitsOf(log).filter((h) => h.src === "weapon");
    const normal = weapon.find((h) => !h.crit && !h.weak)!;
    const crit = weapon.find((h) => h.crit && !h.weak)!;
    const weak = weapon.find((h) => !h.crit && h.weak)!;
    const both = weapon.find((h) => h.crit && h.weak)!;
    expect(crit.dmg).toBeGreaterThan(normal.dmg);
    expect(weak.dmg).toBeGreaterThan(normal.dmg);
    expect(both.dmg).toBeGreaterThan(crit.dmg);
    // many runs: the log is run 1 of them (the mean of the result is another number)
    const many = simulate(input(), { ...s, runs: 20 });
    expect(simulateLog(input(), { ...s, runs: 20 }, many).summary.total).toBe(
      one.total,
    );
  });

  it("magazine, reloads and buffs follow the fight", () => {
    const r = simulate(input(), settings());
    const log = simulateLog(input(), settings(), r);
    const ix = indexLog(log);
    // 10 rounds at 600 RPM: the 10th shot at 0.9 s, the reload from 1.0 s to 3.0 s
    expect(handAt(ix, 0)).toMatchObject({ arm: "main", clip: 9, mag: 10 });
    expect(handAt(ix, 0.45)).toMatchObject({ clip: 5 });
    expect(handAt(ix, 0.95)).toMatchObject({ clip: 0 });
    expect(reloadAt(ix, 0.95)).toBeNull();
    const reload = reloadAt(ix, 1.5)!;
    expect(reload.from).toBeCloseTo(1, 9);
    expect(reload.to).toBeCloseTo(3, 9);
    expect(reload.done).toBe(true);
    expect(handAt(ix, 3.01)).toMatchObject({ clip: 9 });
    // the last reload (58 s to 60 s) is cut by the end of the fight: not done
    expect(log.reloads.filter((x) => x.done)).toHaveLength(r.reloads);
    expect(log.reloads.at(-1)).toMatchObject({ done: false, to: 60 });
    // the stacks: one per hit up to 5, 1.5 s after the last hit they end (in the reload)
    const stack = log.buffs.filter((b) => b.id === STACK);
    expect(stack.length).toBeGreaterThan(1);
    expect(stack[0].unit).toBe("self");
    expect(buffAt(stack[0], 0)).toMatchObject({ stacks: 1, left: 1.5 });
    expect(buffAt(stack[0], 0.25)).toMatchObject({ stacks: 3 });
    expect(buffAt(stack[0], 0.25)!.left).toBeCloseTo(1.45, 6);
    expect(buffAt(stack[0], 2)).toMatchObject({ stacks: 5 });
    expect(buffAt(stack[0], 2)!.left).toBeCloseTo(0.4, 6);
    expect(buffAt(stack[0], 2)!.span).toBeCloseTo(1.5, 6);
    expect(stack[0].to).toBeCloseTo(2.4, 9);
    expect(buffAt(stack[0], 2.5)).toBeNull();
    expect(buffsAt(ix, 2, "self").map((b) => b.buff.id)).toEqual([STACK]);
    expect(buffsAt(ix, 2.5, "self")).toEqual([]);
    expect(buffsAt(ix, 2, "enemy")).toEqual([]);
    // the carrier of the trait (buff 1, permanent) is no buff of the bar
    expect(log.buffs.some((b) => b.id === 1)).toBe(false);
    // the bonus of the stacks: +10 % Weapon DMG per stack
    expect(bonusesAt(ix, 0.25)).toHaveLength(1);
    expect(bonusesAt(ix, 0.25)[0].bucket).toBe("weaponDmg");
    expect(bonusesAt(ix, 0.25)[0].value).toBeCloseTo(0.3, 9);
    expect(bonusesAt(ix, 2)[0].value).toBeCloseTo(0.5, 9);
    expect(bonusesAt(ix, 2.5)).toEqual([]);
    // mean stacks: the log against the samples of the result (every 0.1 s)
    const fromLog = stack.reduce((a, b) => a + stackSeconds(b, 0, 60), 0);
    const sampled = r.stacks[0].values.reduce((a, v) => a + v, 0);
    expect(Math.abs(fromLog - sampled)).toBeLessThan(0.02 * sampled);
  });

  it("merges the equal hits of a proc and stops at its limit", () => {
    // 3 pellets: one hit event with 3 parts
    const pellets = input();
    pellets.base = { ...pellets.base, pellets: 3 };
    const r = simulate(pellets, settings());
    const log = simulateLog(pellets, settings(), r);
    const weapon = hitsOf(log).filter((h) => h.src === "weapon");
    expect(weapon.every((h) => h.n === 3)).toBe(true);
    expect(logTotal(log)).toBeCloseTo(r.total, 6);
    // a proc of 2 triggers: its hits with the same outcome are one event with 2 parts
    const kw = hitsOf(log).filter((h) => h.src === "keyword");
    expect(kw.some((h) => h.n === 2)).toBe(true);
    expect(kw.reduce((a, h) => a + h.n, 0)).toBe(r.procs * 2);
    // a small limit: the log ends early and says when
    const short = simulateLog(pellets, settings(), r, 50);
    expect(short.truncatedAt).not.toBeNull();
    expect(short.truncatedAt!).toBeLessThan(5);
    expect(short.events.every((e) => e.t <= short.truncatedAt!)).toBe(true);
    expect(short.summary.total).toBe(r.total);
    expect(indexLog(short).end).toBe(short.truncatedAt);
  });

  it("single steps and the merged number of the head bar", () => {
    const r = simulate(input(), settings());
    const ix = indexLog(simulateLog(input(), settings(), r));
    expect(stepTime(ix, 0, 1)).toBeCloseTo(0.1, 9);
    expect(stepTime(ix, 0.1, 1)).toBeCloseTo(0.2, 9);
    expect(stepTime(ix, 0.15, -1)).toBeCloseTo(0.1, 9);
    expect(stepTime(ix, 0.1, -1)).toBe(0);
    expect(stepTime(ix, 0, -1)).toBe(0);
    // the last shot of the magazine at 0.9 s, the next one after the reload at 3.0 s
    expect(stepTime(ix, 0.9, 1)).toBeCloseTo(3, 9);
    expect(stepTime(ix, 60, 1)).toBe(60);
    // hits at most 0.3 s apart add up; 0.3 s after the last one the number fades for 0.7 s
    const m = mergedAt(ix, 0.9, 0.3, 0.7)!;
    expect(m.sum).toBeCloseTo(damageAt(ix, 0.9), 6);
    expect(m.alpha).toBe(1);
    expect(mergedAt(ix, 1.55, 0.3, 0.7)!.alpha).toBeCloseTo(0.5, 6);
    expect(mergedAt(ix, 1.95, 0.3, 0.7)).toBeNull();
    // after the reload a new number starts
    expect(mergedAt(ix, 3, 0.3, 0.7)!.sum).toBeCloseTo(
      damageAt(ix, 3) - damageAt(ix, 2.9),
      6,
    );
    expect(swapAt(ix, 1)).toBeNull();
  });

  it("many hits at once: the numbers of the scene stay within the cap of the game", () => {
    const hits: LogHit[] = [
      {
        t: 1,
        k: "hit",
        src: "weapon",
        arm: "main",
        dmg: 100,
        n: 1,
        weak: true,
      },
      { t: 1, k: "hit", src: "keyword", arm: "main", dmg: 2500, n: 25 },
      {
        t: 1,
        k: "hit",
        src: "extra",
        arm: "main",
        dmg: 60000,
        n: 600,
        crit: true,
      },
    ];
    const list = layoutNumbers(hits, () => ({ status: null, small: false }));
    // one number per part, but at most the cap per event; the values are the parts
    expect(list.filter((x) => x.hit === 0)).toHaveLength(1);
    expect(list.filter((x) => x.hit === 1)).toHaveLength(25);
    expect(list.filter((x) => x.hit === 2)).toHaveLength(NUMBER_CAP);
    expect(list.every((x) => x.value === 100)).toBe(true);
    expect(list[0].style).toBe("weak");
    expect(list.filter((x) => x.hit === 2)[0].style).toBe("crit");
    // a weakspot hit sits at the head, the others at the body
    expect(list[0].head).toBe(true);
    expect(list[1].head).toBe(false);
    // the same input gives the same places (a pause or a jump shows the same picture)
    expect(layoutNumbers(hits, () => ({ status: null, small: false }))).toEqual(
      list,
    );
    // the numbers of one event do not sit on the same spot
    const spots = new Set(
      list
        .filter((x) => x.hit === 1)
        .map((x) => `${x.x.toFixed(1)}/${x.y.toFixed(1)}`),
    );
    expect(spots.size).toBe(25);
  });
});

// ---------------------------------------------------------------- real builds

const LABELS = {
  status: { surge: "Power Surge" },
  skillBuff: "Buff: {name}",
  buffUnknown: "Buff {id}",
  from: "from {name}",
  ultimate: "Ultimate",
  battle: "Battle skill",
} as unknown as ReplayLabels;

describe("buff tiles of the replay: the icon of the game, else the glyph", () => {
  const span = (b: Partial<SimLog["buffs"][number]>) =>
    ({
      unit: "self",
      from: 0,
      to: 5,
      steps: [[0, 1, 5]],
      ...b,
    }) as SimLog["buffs"][number];
  const data = (buffs: SimLog["buffs"]) =>
    ({
      log: { buffs },
      arms: {
        main: {
          name: "KAM",
          keyword: { id: "fortress", name: "Fortress Warfare" },
        },
      },
      buffs: {
        "1": {
          name: "With icon",
          source: "",
          icon: "buff_damage_up.png",
          shown: true,
        },
        "2": { name: "Without icon", source: "Trait", icon: "", shown: false },
      },
      keywordIcons: { fortress: ["skill_buff_bcdy_m.png", "tab_fortress.png"] },
      statusIcons: { surge: ["debuff_lightning.png"] },
      skills: [{ kind: "battle", element: null }],
    }) as unknown as ReplayData;

  it("takes the icon of the buff, the keyword or the status; none: the glyph of the kind", () => {
    const d = data([
      span({ key: "b:2", kind: "buff", id: 2, from: 1 }),
      span({ key: "b:1", kind: "buff", id: 1, from: 0 }),
      span({ key: "b:1", kind: "buff", id: 1, from: 3 }), // a second span: the same tile
      span({
        key: "kw:fortress",
        kind: "keyword",
        keyword: "fortress",
        arm: "main",
      }),
      span({ key: "st:surge", kind: "status", status: "surge", unit: "enemy" }),
      span({
        key: "st:frozen",
        kind: "status",
        status: "frozen",
        unit: "enemy",
      }),
      span({ key: "sk:0", kind: "skill", skill: 0 }),
      span({ key: "b:9", kind: "buff", id: 9, unit: "enemy" }), // not in the names of the replay
    ]);
    const tiles = replayTiles(d, LABELS);
    expect(tiles.map((x) => [x.key, x.icons])).toEqual([
      ["b:1", ["buff_damage_up.png"]],
      ["kw:fortress", ["skill_buff_bcdy_m.png", "tab_fortress.png"]],
      ["st:surge", ["debuff_lightning.png"]],
      ["st:frozen", []],
      ["sk:0", []],
      ["b:9", []],
      ["b:2", []],
    ]);
    expect(tiles.find((x) => x.key === "b:2")).toMatchObject({
      name: "Without icon",
      title: "Without icon · from Trait",
      kind: "buff",
    });
    expect(tiles.find((x) => x.key === "b:9")!.name).toBe("Buff 9");
    // every kind has a glyph for the tiles without an icon
    for (const x of tiles) expect(TILE_GLYPH[x.kind]).toMatch(/^</);
    // an older replay without icon lists (an older worker): the glyph
    const old = {
      ...d,
      keywordIcons: undefined,
      statusIcons: undefined,
    } as unknown as ReplayData;
    expect(buffIcons(old, d.log.buffs[3])).toEqual([]);
  });

  it("the icon of the buff column: the buff's own, else the first of its family that the column shows", () => {
    const levels = {
      "(110300000, 1)": { buff_template_id: 110300000, icon_path: "" },
      "(110305000, 1)": {
        buff_template_id: 110305000,
        icon_path: "debuff_lightning.png",
        show_in_enemy_column: 1,
      },
      "(110301000, 1)": {
        buff_template_id: 110301000,
        icon_path: "self_only.png",
        show_in_player_column: 1,
      },
      "(110200000, 1)": {
        buff_template_id: 110200000,
        icon_path: "debuff_fire.png",
      },
    };
    expect(columnIcon(levels, 110300000, "enemy")).toBe("debuff_lightning.png");
    expect(columnIcon(levels, 110300000, "player")).toBe("self_only.png");
    expect(columnIcon(levels, 110200000, "player")).toBe("debuff_fire.png");
    expect(columnIcon(levels, 110800000, "enemy")).toBe("");
    // without the keyword table (an older snapshot): only the icons of the buffs
    const { keywordIcons, statusIcons } = tileIcons(levels, {});
    expect(keywordIcons.surge).toEqual(["debuff_lightning.png"]);
    expect(keywordIcons.bomber).toEqual([]);
    expect(statusIcons.burn).toEqual(["debuff_fire.png"]);
  });
});

describe.skipIf(!haveGameData)("replay of real builds", () => {
  let g: GameContext;
  const ctl: JobControl = {
    checkpoint: () => Promise.resolve(),
    progress: () => {},
  };
  const replay = async (b: BuildData, random = false, cache = new SimCache()) =>
    (await runCalc(g, { kind: "replay", build: b, random }, ctl, cache))
      .replay!;
  const simOf = async (b: BuildData) =>
    (await runCalc(g, { kind: "sim", build: b }, ctl)).sim!;

  const FINALE = restoreBuild({
    weaponId: "13512301", // SN700 - Finale
    bonuses: { weakspotHitRate: "100" },
  });
  const SWAP = restoreBuild({
    weaponId: "13512301",
    bonuses: { weakspotHitRate: "30" },
    loadout: {
      secondary: { use: true, weaponId: "13521401" }, // AWS.338 - Bullseye
      melee: { use: true, weaponId: "13931301" }, // Long Axe
      plan: { mode: "auto" },
    },
  });
  const PYRO = restoreBuild({
    weaponId: "13234301", // ACS12 - Pyroclasm Starter (Burn)
    bonuses: { psi: "500", weakspotHitRate: "20" },
  });
  const KILLS = restoreBuild({
    weaponId: "13421201", // KAM - Pioneer
    loadout: {
      melee: { use: true, weaponId: "13910401", kill: true }, // Kukri
      plan: {
        mode: "manual",
        meleeHeavies: "0",
        preKills: "1",
        killCycle: "every",
        killEvery: "15",
      },
    },
  });

  it("loads the game data", async () => {
    g = await loadGameContext(getTable, null);
    expect(g.keywords && g.mods && g.armor).toBeTruthy();
  });

  it("SN700 - Finale: the log is the fight of the result", async () => {
    const sim = await simOf(FINALE);
    const d = await replay(FINALE);
    const log = d.log;
    expect(d.kind).toBe("result");
    expect(d.result.total).toBe(sim.total);
    expect(log.summary.total).toBe(sim.total);
    expect(logTotal(log)).toBeCloseTo(sim.total, 5);
    expect(d.result.timeline).toHaveLength(60);
    expect(d.result.timeline.reduce((a, v) => a + v, 0)).toBeCloseTo(
      sim.total,
      4,
    );
    // every shot, every proc, the extra hits (25 Shrapnel hits on each last bullet)
    expect(eventsOf(log, "shot")).toHaveLength(sim.shots);
    const procs = eventsOf(log, "proc");
    expect(procs).toHaveLength(sim.procs);
    expect(Math.max(...procs.map((p) => p.hits))).toBe(25);
    expect(procs.find((p) => p.hits === 25)).toMatchObject({
      count: 5,
      parts: 5,
    });
    const extra = hitsOf(log).filter((h) => h.src === "extra");
    expect(extra.reduce((a, h) => a + h.n, 0)).toBe(sim.extraHits);
    // the last bullet: the magazine is empty after the 5th shot
    expect(eventsOf(log, "shot")[4]).toMatchObject({ clip: 0, mag: 5 });
    // Reverb: the stacks of the log against the samples of the result
    const REVERB = 354508010;
    const reverb = log.buffs.filter((b) => b.id === REVERB);
    expect(reverb.length).toBeGreaterThan(3);
    expect(Math.max(...reverb.flatMap((b) => b.steps.map((x) => x[1])))).toBe(
      4,
    );
    const fromLog = reverb.reduce((a, b) => a + stackSeconds(b, 0, 60), 0);
    const tracked = sim.stacks.find((x) => x.id === REVERB)!;
    const sampled = tracked.values.reduce((a, v) => a + v, 0);
    expect(Math.abs(fromLog - sampled)).toBeLessThan(0.02 * sampled);
    // names: the weapon, its keyword, the buff with the trait it comes from
    expect(d.arms.main).toMatchObject({
      melee: false,
      pellets: 1,
      keyword: { id: "shrapnel", kind: "hit", element: null },
    });
    expect(d.buffs[REVERB].name).not.toBe("");
    expect(d.buffs[REVERB].icon).toBe("buff_m700_up.png");
    // the log is small: far below the limit, a few 10 kB as JSON
    expect(log.events.length).toBeLessThan(1000);
    expect(JSON.stringify(d).length).toBeLessThan(100_000);
  });

  it("the replay uses the cached simulation and does not change it", async () => {
    const cache = new SimCache();
    const first = await runCalc(g, { kind: "sim", build: SWAP }, ctl, cache);
    const t0 = performance.now();
    const d = await replay(SWAP, false, cache);
    const cachedMs = performance.now() - t0;
    expect(d.log.summary.total).toBe(first.sim!.total);
    const again = await runCalc(g, { kind: "sim", build: SWAP }, ctl, cache);
    expect(again.sim!.total).toBe(first.sim!.total);
    expect(again.sim!.plan).toEqual(first.sim!.plan);
    // without a cache the simulation runs first: the same log
    const t1 = performance.now();
    const cold = await replay(SWAP);
    const coldMs = performance.now() - t1;
    // no new search for the plan (the plan of the cached result): the replay is much faster than
    // the one without a cache. Measured against it, in the same moment and under the same load
    // (about 11 ms against 67 ms on a quiet machine, where the search takes 65 ms).
    expect(first.sim!.plan!.searchMs).toBeGreaterThan(0);
    expect(cachedMs).toBeLessThan(coldMs * 0.6);
    expect(cold.log.summary.total).toBe(first.sim!.total);
    expect(cold.log.events).toEqual(d.log.events);
  });

  it("weapon switches: the switches, the weapon in hand and the damage by weapon", async () => {
    const sim = await simOf(SWAP);
    const d = await replay(SWAP);
    const log = d.log;
    const ix = indexLog(log);
    expect(logTotal(log)).toBeCloseTo(sim.total, 5);
    // the melee attacks before the fight are in the log, not in the total
    expect(log.start).toBeLessThan(0);
    const pre = hitsOf(log).filter((h) => h.off);
    expect(pre.length).toBeGreaterThan(0);
    expect(pre.every((h) => h.t < 0 && h.arm === "melee")).toBe(true);
    expect(sum(pre)).toBeCloseTo(sim.preFight, 6);
    // the switches of the result
    const swaps = eventsOf(log, "swap");
    expect(swaps.map((s) => [s.t, s.from, s.to])).toEqual(
      sim.swaps.map((s) => [s.at, s.from, s.to]),
    );
    const sw = swaps.find((s) => s.t >= 0)!;
    expect(swapAt(ix, sw.t + sw.time / 2)).toBe(sw);
    expect(handAt(ix, sw.t + sw.time / 2).arm).toBe("switch");
    expect(handAt(ix, sw.t + sw.time + 1e-6).arm).toBe(sw.to);
    // the weapon in hand at the middle of each segment of the result
    for (const seg of sim.segments)
      if (seg.to - seg.from > 0.01)
        expect(handAt(ix, (seg.from + seg.to) / 2).arm).toBe(seg.arm);
    // damage by weapon
    for (const arm of ["main", "secondary"] as const)
      expect(
        sum(hitsOf(log).filter((h) => h.arm === arm && !h.off)),
      ).toBeCloseTo(sim.byWeapon[arm], 5);
    // the mark on the target: the keyword of the secondary weapon, as long as the result says
    const mark = log.buffs.filter((b) => b.keyword === "bullseye");
    expect(mark.every((b) => b.unit === "enemy" && b.kind === "keyword")).toBe(
      true,
    );
    expect(
      Math.abs(buffSeconds(mark, 0, 60) / 60 - sim.statusShare.mark!),
    ).toBeLessThan(0.01);
    expect(d.arms.secondary!.keyword!.id).toBe("bullseye");
    expect(d.arms.melee).toMatchObject({ melee: true });
  });

  it("Burn: the ticks are hits, the stacks on the target agree with the share of the status", async () => {
    const sim = await simOf(PYRO);
    const d = await replay(PYRO);
    const log = d.log;
    expect(logTotal(log)).toBeCloseTo(sim.total, 5);
    const dot = hitsOf(log).filter((h) => h.src === "dot");
    expect(dot.length).toBeGreaterThan(50);
    expect(sum(dot)).toBeCloseTo(sim.split.dot, 5);
    expect(d.arms.main!.keyword).toMatchObject({
      id: "burn",
      element: "blaze",
    });
    expect(d.arms.main!.pellets).toBeGreaterThan(1);
    const burn = log.buffs.filter((b) => b.keyword === "burn");
    expect(burn.every((b) => b.unit === "enemy")).toBe(true);
    expect(
      Math.abs(buffSeconds(burn, 0, 60) / 60 - sim.statusShare.burn!),
    ).toBeLessThan(0.01);
    // no second entry for the status (the keyword shows it)
    expect(log.buffs.some((b) => b.kind === "status")).toBe(false);
    // the icons of the tiles: the buff column of the game, then the keyword icon of the mod screen
    const tab = (n: string) =>
      `ui/dynamic_texpack/control_library_v2/meme_cbt2_tab_icon_${n}.png`;
    expect(d.keywordIcons.burn).toEqual(["debuff_fire.png", tab("burn")]);
    expect(d.keywordIcons.vortex).toEqual([
      "debuff_ice.png",
      tab("frostvortex"),
    ]);
    expect(d.keywordIcons.fortress).toEqual([
      "skill_buff_bcdy_m.png",
      tab("heavyloading"),
    ]);
    expect(d.keywordIcons.fastGunner).toEqual([
      "skill_buff_dyxhddx_d.png",
      tab("fastgunner"),
    ]);
    expect(d.keywordIcons.bomber).toEqual([tab("unstablebombs")]);
    expect(d.statusIcons).toEqual({
      burn: ["debuff_fire.png", tab("burn")],
      surge: ["debuff_lightning.png", tab("powersurges")],
      vortex: ["debuff_ice.png", tab("frostvortex")],
      mark: ["debuff_weakness_down.png", tab("huntermark")],
      frozen: ["debuff_ice.png"],
      tearer: ["buff_boss_affix_23.png"],
    });
    const tile = replayTiles(d, LABELS).find((x) => x.kind === "keyword")!;
    expect(tile.icons).toEqual(["debuff_fire.png", tab("burn")]);
    const tracked = sim.stacks.find((x) => x.key === "kw")!;
    const fromLog = burn.reduce((a, b) => a + stackSeconds(b, 0, 60), 0);
    const sampled = tracked.values.reduce((a, v) => a + v, 0);
    expect(Math.abs(fromLog - sampled)).toBeLessThan(0.02 * sampled);
  });

  it("kills: the kills and the buffs they cast, as long as the result says", async () => {
    const sim = await simOf(KILLS);
    const d = await replay(KILLS);
    const log = d.log;
    expect(logTotal(log)).toBeCloseTo(sim.total, 5);
    expect(eventsOf(log, "kill").map((k) => k.t)).toEqual(
      sim.kills.map((k) => k.at),
    );
    expect(sim.killBuffs.length).toBeGreaterThan(0);
    for (const kb of sim.killBuffs) {
      const spans = log.buffs.filter((b) => b.id === kb.id);
      expect(spans.length).toBeGreaterThan(0);
      // sampled every 0.1 s in the result
      expect(Math.abs(buffSeconds(spans, 0, 60) / 60 - kb.uptime)).toBeLessThan(
        0.01,
      );
    }
    // a reload that a switch to the melee weapon ended is not "done"
    expect(log.reloads.length).toBeGreaterThanOrEqual(sim.reloads);
    expect(log.reloads.filter((r) => r.done)).toHaveLength(sim.reloads);
  });

  it("one random fight: real outcomes, its own total", async () => {
    const sim = await simOf(FINALE);
    const d = await replay(FINALE, true);
    expect(d.kind).toBe("random");
    expect(d.log.mode).toBe("random");
    // the result stays the expected one
    expect(d.result.total).toBe(sim.total);
    expect(logTotal(d.log)).toBeCloseTo(d.log.summary.total, 5);
    expect(d.log.summary.total).not.toBe(sim.total);
    expect(d.log.summary.shots).toBe(sim.shots);
  });

  it("the log costs little: a logged run of 60 s in less than 50 ms", async () => {
    const cache = new SimCache();
    await runCalc(g, { kind: "sim", build: FINALE }, ctl, cache);
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) await replay(FINALE, false, cache);
    expect((performance.now() - t0) / 5).toBeLessThan(50);
  });
});
