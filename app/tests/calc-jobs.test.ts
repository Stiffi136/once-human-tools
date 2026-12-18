/**
 * The calculation worker's request logic (lib/calc-jobs.ts): running numbers, stale answers,
 * jobs that stop at a checkpoint, priorities; and the jobs of the calculator (calc-engine.ts) with
 * the real game data: the same numbers as the calculation on the main thread before the worker
 * (KAM - Pioneer; SN700 - Finale with a secondary and a melee weapon; ACS12 - Pyroclasm Starter
 * with a mod and armor). The real data needs gamefiles/, else those tests are skipped.
 */
import { describe, expect, it } from "vitest";
import type { GameContext } from "../src/components/calculator/build-calc";
import {
  loadGameContext,
  runCalc,
  SimCache,
  type CalcPayload,
  type CalcResult,
} from "../src/components/calculator/calc-engine";
import { restoreBuild, type BuildData } from "../src/lib/builds";
import {
  JobClient,
  JobScheduler,
  JobStopped,
  type FromWorker,
  type JobControl,
  type JobOutcome,
  type ToWorker,
} from "../src/lib/calc-jobs";
import { getTable, haveGameData } from "./game-tables";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("JobClient", () => {
  const setup = () => {
    const sent: ToWorker<string>[] = [];
    const c = new JobClient<string, number>((m) => sent.push(m));
    const job = (i: number) =>
      sent[i] as Extract<ToWorker<string>, { type: "job" }>;
    return { sent, c, job };
  };

  it("numbers the requests and gives the answer to the newest one", async () => {
    const { c, job } = setup();
    const a = c.request("main", "a");
    const b = c.request("main", "b");
    expect(job(0).seq).toBe(1);
    expect(job(1).seq).toBe(2);
    // the older request is answered at once: a newer one replaced it
    expect(await a).toEqual({ status: "stale" });
    // the result of the older job comes late: dropped
    c.receive({ type: "result", channel: "main", seq: 1, result: 1 });
    c.receive({ type: "result", channel: "main", seq: 2, result: 2 });
    expect(await b).toEqual({ status: "ok", result: 2 });
    expect(c.open).toBe(0);
  });

  it("keeps the channels apart", async () => {
    const { c } = setup();
    const main = c.request("main", "m");
    const b = c.request("b", "b");
    c.receive({ type: "result", channel: "b", seq: 2, result: 20 });
    c.receive({ type: "result", channel: "main", seq: 1, result: 10 });
    expect(await main).toEqual({ status: "ok", result: 10 });
    expect(await b).toEqual({ status: "ok", result: 20 });
  });

  it("passes the progress of the newest request only, and errors", async () => {
    const { c } = setup();
    const seen: number[] = [];
    void c.request("main", "a", (p) => seen.push(-p.done));
    const b = c.request("main", "b", (p) => seen.push(p.done));
    const progress = (seq: number, done: number): FromWorker<number> => ({
      type: "progress",
      channel: "main",
      seq,
      progress: { phase: "plans", done, total: 10 },
    });
    c.receive(progress(1, 3));
    c.receive(progress(2, 4));
    c.receive({
      type: "error",
      channel: "main",
      seq: 2,
      message: "broken table",
    });
    expect(seen).toEqual([4]);
    expect(await b).toEqual({ status: "error", message: "broken table" });
  });

  it("fails every open request when the worker stops", async () => {
    const { c } = setup();
    const a = c.request("main", "a");
    const b = c.request("b", "b");
    c.failAll("worker crashed");
    const all: JobOutcome<number>[] = await Promise.all([a, b]);
    expect(all.every((x) => x.status === "error")).toBe(true);
  });
});

describe("JobScheduler", () => {
  /** A job of `steps` checkpoints; it returns its payload. */
  const setup = (steps = 5) => {
    const posted: FromWorker<string>[] = [];
    const started: string[] = [];
    const s = new JobScheduler<string, string>({
      priority: ["main", "b"],
      post: (m) => posted.push(m),
      sliceMs: 0, // pause at every checkpoint
      progressMs: 0,
      run: async (payload, ctl: JobControl) => {
        started.push(payload);
        if (payload === "fail") throw new Error("cannot read table x");
        for (let i = 1; i <= steps; i++) {
          await ctl.checkpoint();
          ctl.progress({ phase: "plans", done: i, total: steps });
        }
        return payload.toUpperCase();
      },
    });
    const results = () =>
      posted
        .filter((m) => m.type === "result")
        .map((m) => [m.channel, m.seq, (m as { result: string }).result]);
    return { s, posted, started, results };
  };
  const settle = async () => {
    for (let i = 0; i < 40; i++) await tick();
  };

  it("stops a running job when a newer one of the channel comes", async () => {
    const { s, started, results, posted } = setup();
    s.submit("main", 1, "a");
    await tick();
    await tick();
    s.submit("main", 2, "b");
    await settle();
    expect(started).toEqual(["a", "b"]);
    expect(results()).toEqual([["main", 2, "B"]]);
    // progress of the stopped job came before the newer one started; none after
    const last1 = posted.map((m) => m.seq).lastIndexOf(1);
    const first2 = posted.map((m) => m.seq).indexOf(2);
    expect(last1).toBeLessThan(first2);
  });

  it("skips jobs that were replaced before they started", async () => {
    const { s, started, results } = setup();
    s.submit("main", 1, "a");
    s.submit("b", 2, "x");
    s.submit("b", 3, "y");
    await settle();
    expect(started).toEqual(["a", "y"]);
    expect(results()).toEqual([
      ["main", 1, "A"],
      ["b", 3, "Y"],
    ]);
  });

  it("lets the build on screen go first and runs build B again after it", async () => {
    const { s, started, results } = setup();
    s.submit("b", 1, "x");
    await tick();
    await tick();
    s.submit("main", 2, "m");
    await settle();
    expect(started).toEqual(["x", "m", "x"]);
    expect(results()).toEqual([
      ["main", 2, "M"],
      ["b", 1, "X"],
    ]);
  });

  it("reports an error of a job and goes on with the next", async () => {
    const { s, posted, results } = setup();
    s.submit("main", 1, "fail");
    s.submit("b", 2, "x");
    await settle();
    expect(posted.find((m) => m.type === "error")).toMatchObject({
      channel: "main",
      seq: 1,
      message: "cannot read table x",
    });
    expect(results()).toEqual([["b", 2, "X"]]);
  });

  it("a stopped job ends with JobStopped, not with an error", async () => {
    const { s, posted } = setup(50);
    s.submit("main", 1, "a");
    await tick();
    s.submit("main", 2, "b");
    await settle();
    expect(posted.some((m) => m.type === "error")).toBe(false);
    expect(new JobStopped()).toBeInstanceOf(Error);
  });
});

// ---------------------------------------------------------------- real game data

describe.skipIf(!haveGameData)("calculation jobs with the game data", () => {
  let g: GameContext;
  const ARMOR = {
    slots: [
      { slot: "helmet", id: "21001201", tier: 5, star: 1 },
      { slot: "mask", id: "26001201", tier: 5, star: 1 },
      { slot: "top", id: "22001201", tier: 5, star: 1 },
      { slot: "gloves", id: "25001201", tier: 5, star: 1 },
      { slot: "bottoms", id: "23000701", tier: 5, star: 1 },
    ],
  };
  const PIONEER = restoreBuild({
    weaponId: "13421201",
    bonuses: { weakspotHitRate: "30" },
  });
  const FINALE = restoreBuild({
    weaponId: "13512301",
    bonuses: { weakspotHitRate: "30" },
    loadout: {
      secondary: { use: true, weaponId: "13521401" }, // AWS.338 - Bullseye
      melee: { use: true, weaponId: "13931301" }, // Long Axe
      plan: { mode: "auto" },
    },
  });
  const PYRO = restoreBuild({
    weaponId: "13234301",
    mods: [{ slot: "weapon", code: "2400314", level: 17 }],
    armor: ARMOR,
  });

  /** A control that never stops and records the progress. */
  const control = (seen: string[] = []): JobControl => ({
    checkpoint: () => Promise.resolve(),
    progress: (p) => seen.push(`${p.phase}:${p.done}/${p.total}`),
  });
  const evalOf = async (b: BuildData) =>
    (await runCalc(g, { kind: "eval", build: b }, control())).eval!;

  it("loads the game data like the calculator", async () => {
    g = await loadGameContext(getTable, null);
    // the numbers here are without the ammunition (Copper, as before it): see tests/ammo.test.ts
    g.ammo = null;
    expect(g.keywords && g.mods && g.armor && g.cradle).toBeTruthy();
    expect(g.melee?.has("13931301")).toBe(true);
  });

  // numbers of the calculation on the main thread before the worker (same game data)
  it("KAM - Pioneer: the same numbers", async () => {
    const e = await evalOf(PIONEER);
    expect(e.numbers.r.averageHit).toBeCloseTo(215.306, 6);
    // the reload of the template: 2.792 s (the table: 2.8 s, 1,631.26)
    expect(e.numbers.r.totalSustainedDps).toBeCloseTo(1633.0847888816913, 6);
    expect(e.sim!.dps).toBeCloseTo(1660.4398719999854, 6);
    expect(e.sim!.total).toBeCloseTo(99626.39231999913, 4);
    expect(e.sim!.plan).toBeNull();
  });

  it("SN700 - Finale with AWS.338 - Bullseye and the Long Axe: the same numbers and plan", async () => {
    const seen: string[] = [];
    const r = await runCalc(g, { kind: "sim", build: FINALE }, control(seen));
    const s = r.sim!;
    // the shot cycle (no bolt pull after the last round, a switch breaks a bolt pull) and a recast that counts as
    // added (Bounty Hunter stacks) (before 1,396.91 /
    // 83,814.47, a refresh below 1 s with 3 shots, baseline 1,197.41, 17 plans)
    expect(s.dps).toBeCloseTo(1647.114438666668, 6);
    expect(s.total).toBeCloseTo(98826.86632000009, 4);
    expect(s.plan!.plan).toEqual({
      meleeHeavies: 2,
      openShots: 1,
      untilStatus: true,
      refreshBelow: null,
      refreshShots: 1,
      onEmpty: false,
      // no melee kill switch: no kills
      preKills: 0,
      killHeavy: false,
      killCycle: "off",
      killEvery: 10,
    });
    expect(s.plan!.baselineDps).toBeCloseTo(1469.9115666666683, 6);
    expect(s.plan!.tried).toBe(20);
    // progress: the plans one by one (of an estimate), then the runs
    const plans = seen.filter((x) => x.startsWith("plans:"));
    expect(plans).toHaveLength(20);
    expect(plans[0]).toBe("plans:1/18");
    expect(seen.at(-1)).toBe("runs:2/2");
    const e = await evalOf(FINALE);
    expect(e.numbers.r.averageHit).toBeCloseTo(1239.56, 6);
    // the reload of the template: 3.682 s (the table: 3.6 s, 692.37); the shot cycle: no bolt pull
    // after the last round (before 687.29)
    expect(e.numbers.r.totalSustainedDps).toBeCloseTo(754.790021606757, 6);
  });

  it("ACS12 - Pyroclasm Starter with a mod and armor: the same numbers and effect modes", async () => {
    const e = await evalOf(PYRO);
    expect(e.numbers.r.averageHit).toBeCloseTo(287.2637040000001, 6);
    // Bastille Set (2): Reload Efficiency +15 % (before Reload Efficiency counted 0: 2,790.57 / 2,803.05);
    // the reload of the template 2.57945 s, not the table's 2.4 s (2,974.34 / 3,028.62), and the Lonewolf
    // Set (1): Magazine Capacity +10 %, 8 → 9 rounds
    // the interval of the data (0.333 s: 180.2 RPM, not the card's 180; before 3,033.80)
    expect(e.numbers.r.totalSustainedDps).toBeCloseTo(3035.5406888518723, 6);
    // before 3,018.67 DPS: the Bastille Set (1) bonus ran in the simulation and counted in the static
    // values too (the root of a set bonus was two objects: its closure was not found); before
    // 3,082.42: the Bastille Set (3) state (after a reload, kept up by hits) was an assumption at
    // 100 %, now its tree runs in part (the heal items never fire)
    // the interval of the data (before 3,045.86 / 182,751.37)
    expect(e.sim!.dps).toBeCloseTo(3069.7947276416003, 6);
    expect(e.sim!.total).toBeCloseTo(184187.683658496, 4);
    expect(e.sim!.reloadSeconds).toBeCloseTo(2.57945 / 1.15, 9);
    expect(e.sim!.effectInfo["armor:set:1012:1:0"]).toMatchObject({
      mode: "simulated",
    });
    expect(e.sim!.effectInfo["armor:set:1012:3:1"]).toMatchObject({
      mode: "simulated",
    });
    expect(e.sim!.effectInfo["mod:weapon:sub0:0"]).toEqual({ mode: "static" });
  });

  it("the worker's scheduler: a newer build stops the search; the cache answers a build seen before", async () => {
    const cache = new SimCache();
    const posted: FromWorker<CalcResult>[] = [];
    const runs: string[] = [];
    const s = new JobScheduler<CalcPayload, CalcResult>({
      priority: ["main", "b", "a"],
      post: (m) => posted.push(m),
      run: (p, ctl) => {
        runs.push(p.build.weaponId ?? "");
        return runCalc(g, p, ctl, cache);
      },
      sliceMs: 0,
    });
    s.submit("main", 1, { kind: "sim", build: FINALE });
    // let the search start, then send another build
    for (let i = 0; i < 3; i++) await tick();
    s.submit("main", 2, { kind: "sim", build: PIONEER });
    for (let i = 0; i < 200 && !posted.some((m) => m.type === "result"); i++)
      await tick();
    const results = posted.filter((m) => m.type === "result");
    expect(results.map((m) => m.seq)).toEqual([2]);
    expect(posted.some((m) => m.seq === 1 && m.type === "result")).toBe(false);
    // the stopped search left nothing in the cache; Pioneer is there
    expect(cache.get(JSON.stringify(FINALE))).toBeUndefined();
    const t = performance.now();
    s.submit("main", 3, { kind: "sim", build: PIONEER });
    for (let i = 0; i < 50 && !posted.some((m) => m.seq === 3); i++)
      await tick();
    expect(posted.find((m) => m.seq === 3)).toMatchObject({ type: "result" });
    // a timing indicator, not a benchmark: the answer from the cache needs no calculation (about 1 ms on
    // a quiet machine, 86-92 ms measured on a loaded one); the limit only catches a new calculation
    expect(performance.now() - t).toBeLessThan(1000);
    expect(runs).toEqual(["13512301", "13421201", "13421201"]);
  }, 30000);
});
