/**
 * The time limit of an optimizer run (lib/optimizer.ts optimize, optimizerDeadlines,
 * findWildcards): the search and the wildcard check of its results end together at the limit, and
 * a check that does not fit is reported as cut. A made-up space with a clock that the scorer moves
 * (the time of a build at each level, like six workers).
 */
import { describe, expect, it } from "vitest";
import {
  findWildcards,
  optimize,
  optimizerDeadlines,
  WILDCARD_SHARE,
  type Genome,
  type OptLevel,
  type OptScorer,
  type OptSpace,
} from "../src/lib/optimizer";

/** 8 mod genes with 12 options and 4 armor genes of three sets: far too many builds for a full rating. */
const SPACE: OptSpace = {
  genes: [
    ...[
      "weapon",
      "helmet",
      "mask",
      "top",
      "gloves",
      "pants",
      "shoes",
      "extra",
    ].map((slot) => ({
      key: `mod:${slot}`,
      kind: "mod" as const,
      slot,
      size: 12,
    })),
    ...["helmet", "mask", "top", "gloves"].map((slot) => ({
      key: `armor:${slot}`,
      kind: "armor" as const,
      slot,
      size: 6,
      sets: [1, 1, 2, 2, 3, 0],
      currentSet: 0,
    })),
  ],
  start: Array.from({ length: 12 }, () => -1),
};

/** Every mod gene adds its option's value; options 6–11 of the "extra" gene make no difference. */
function made(g: Genome): number {
  let v = 1;
  for (let i = 0; i < 8; i++) {
    const o = g[i];
    if (o < 0 || (i === 7 && o >= 6)) continue;
    v += ((o * 7 + i * 3) % 11) / 100;
  }
  const sets = new Map<number, number>();
  for (let i = 8; i < 12; i++) {
    const s = g[i] >= 0 ? (SPACE.genes[i].sets?.[g[i]] ?? 0) : 0;
    if (s) sets.set(s, (sets.get(s) ?? 0) + 1);
  }
  for (const [s, n] of sets) if (n >= 2) v *= 1 + s / 20;
  return v;
}

/** Ms of the clock per build at each level (six workers: a sixth of one simulation). */
const COST: Record<OptLevel, number> = {
  fast: 4,
  short: 8,
  sim: 12,
  final: 40,
};

/** `slow`: a slower machine (the search does not end before the limit). */
function clockScorer(slow = 1) {
  const clock = { t: 0 };
  const scorer: OptScorer = {
    score: async (list, level) => {
      // a call takes at least one build's time on each worker
      clock.t += COST[level] * slow * Math.max(list.length, 6);
      return list.map(made);
    },
  };
  return { clock, scorer, now: () => clock.t };
}

describe("optimizer: time limit of a run", () => {
  it("splits the limit between the search and the wildcard check", () => {
    const d = optimizerDeadlines(1000, 30);
    expect(d.total).toBe(31_000);
    expect(d.search).toBeCloseTo(1000 + 30_000 * (1 - WILDCARD_SHARE), 6);
    expect(WILDCARD_SHARE).toBeGreaterThan(0);
    expect(WILDCARD_SHARE).toBeLessThan(0.5);
  });

  for (const budget of [10, 30, 60]) {
    it(`ends at the limit of ${budget} s, the wildcard check included`, async () => {
      const slow = budget / 10;
      const { clock, scorer, now } = clockScorer(slow);
      const run = await optimize(SPACE, scorer, {
        mode: "sustained",
        budget,
        start: 0,
        now,
      });
      const limit = budget * 1000;
      // the search stopped at its share, the check at the limit (the last call of the scorer may
      // run over by less than one smallest chunk of the final level)
      expect(run.search.ended).toBe("time");
      expect(clock.t).toBeLessThanOrEqual(limit + COST.final * slow * 6);
      expect(clock.t).toBeGreaterThan(limit * (1 - WILDCARD_SHARE));
      expect(run.wilds).toHaveLength(run.search.ranked.length);
      // the best result first: it is checked; a check that did not fit is reported as cut
      expect(run.wilds[0].cut).toBe(false);
      for (const w of run.wilds) if (w.cut) expect(w.wildcards).toEqual([]);
    });
  }

  it("keeps time for the ratings after the run (the shares of the changed slots)", async () => {
    const budget = 30;
    const slow = budget / 10;
    const { clock, scorer, now } = clockScorer(slow);
    const changedOf = (g: Genome) => g.filter((v) => v !== -1).length;
    const run = await optimize(SPACE, scorer, {
      mode: "sustained",
      budget,
      start: 0,
      now,
      followUp: (r) => r.ranked.reduce((n, x) => n + changedOf(x.genome), 0),
    });
    // the caller rates one build per changed gene of each result, as the dialog does
    const loo = run.search.ranked.flatMap((x) =>
      x.genome.flatMap((v, i) =>
        v === -1 ? [] : [x.genome.map((w, j) => (j === i ? -1 : w))],
      ),
    );
    expect(loo.length).toBeGreaterThan(20);
    await scorer.score(loo, "final");
    expect(clock.t).toBeLessThanOrEqual(budget * 1000 + COST.final * slow * 6);
  });

  it("a check that does not fit is cut, not run over the limit", async () => {
    const { clock, scorer, now } = clockScorer();
    const genome = SPACE.genes.map(() => 0);
    const pace = { ms: 0, builds: 0 };
    // the first check measures the pace; the second has 100 ms left: less than one chunk
    const first = await findWildcards(SPACE, scorer, genome, made(genome), {
      now,
      pace,
    });
    expect(first.cut).toBe(false);
    expect(first.wildcards.some((w) => w.gene === 7)).toBe(false); // options 0–5 of "extra" count
    expect(pace.builds).toBeGreaterThan(0);
    const t0 = clock.t;
    const late = await findWildcards(
      SPACE,
      scorer,
      genome.map((v, i) => (i === 0 ? 1 : v)),
      made(genome),
      {
        now,
        pace,
        deadline: t0 + 100,
      },
    );
    expect(late.cut).toBe(true);
    expect(late.wildcards).toEqual([]);
    expect(clock.t - t0).toBeLessThanOrEqual(100);
  });
});
