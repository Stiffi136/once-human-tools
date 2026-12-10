/** Scale of the DPS chart and the note on the peaks (sim-chart.ts). */
import { describe, expect, it } from "vitest";
import {
  chartAxis,
  highestBars,
  peakNote,
} from "../src/components/calculator/sim-chart";

// 60 s at about 1,000 DPS with spikes of different height (the last bullet of Finale)
const totals = Array.from({ length: 60 }, (_, i) => 900 + (i % 7) * 30);
totals[6] = 554_221;
totals[12] = 115_027;
totals[18] = 115_027;
totals[30] = 230_000;
totals[40] = 120_500;
const mean = 3000;

describe("chart scale", () => {
  it("linear: up to the real peak, equal heights only for equal values", () => {
    const a = chartAxis(totals, mean, "linear");
    expect(a.scale).toBe("linear");
    expect(a.frac(554_221)).toBeLessThanOrEqual(1);
    expect(a.frac(554_221)).toBeGreaterThan(0.9);
    expect(a.frac(115_027)).toBeCloseTo(a.frac(115_027), 12);
    expect(a.frac(230_000)).toBeCloseTo(a.frac(115_027) * 2, 2);
  });

  it("compress: strictly increasing, different values get different heights, peak inside", () => {
    const a = chartAxis(totals, mean, "compress");
    expect(a.scale).toBe("compress");
    expect(a.bends).toBe(true);
    const values = [
      0,
      500,
      mean,
      a.knee,
      a.knee * 1.01,
      20_000,
      115_027,
      120_500,
      230_000,
      554_221,
    ];
    const fr = values.map((v) => a.frac(v));
    for (let i = 1; i < fr.length; i++)
      expect(fr[i]).toBeGreaterThan(fr[i - 1]);
    expect(Math.max(...fr)).toBeLessThan(1);
    // bars below the knee stay linear
    expect(a.frac(a.knee / 2)).toBeCloseTo(a.frac(a.knee) / 2, 9);
    // 115,027 and 120,500 look different
    expect(a.frac(120_500) - a.frac(115_027)).toBeGreaterThan(0.002);
  });

  it("without a peak above the knee both scales are the same", () => {
    const flat = Array.from({ length: 60 }, (_, i) => 900 + (i % 5) * 20);
    const a = chartAxis(flat, 1000, "compress");
    expect(a.bends).toBe(false);
    expect(a.scale).toBe("linear");
  });

  it("labels the highest bars apart from each other", () => {
    const a = chartAxis(totals, mean, "compress");
    expect(highestBars(totals, a.knee, 4, 2)).toEqual([6, 30, 40, 12]);
    // neighbours within the gap are left out
    expect(highestBars([1, 9, 8, 1, 7], 0, 3, 2)).toEqual([1, 4]);
  });
});

describe("note on the peaks", () => {
  const hits = {
    base: 1,
    hits: 25,
    count: 5,
    parts: 5,
    uncapped: 5,
    cap: 0,
    boosted: 22,
    procs: 28,
    at: 6,
  };
  it("shows for a tall peak made of extra hits", () => {
    expect(
      peakNote({
        peak: 554_221,
        dps: 64_935,
        extra: 40_000,
        total: 100_000,
        procHits: hits,
      }),
    ).toBe(hits);
  });
  it("stays away without a spike, without extra hits, or without many hits per trigger", () => {
    expect(
      peakNote({
        peak: 90_000,
        dps: 64_935,
        extra: 40_000,
        total: 100_000,
        procHits: hits,
      }),
    ).toBeNull();
    expect(
      peakNote({
        peak: 554_221,
        dps: 64_935,
        extra: 10_000,
        total: 100_000,
        procHits: hits,
      }),
    ).toBeNull();
    expect(
      peakNote({
        peak: 554_221,
        dps: 64_935,
        extra: 40_000,
        total: 100_000,
        procHits: { ...hits, hits: 3 },
      }),
    ).toBeNull();
    expect(
      peakNote({
        peak: 554_221,
        dps: 64_935,
        extra: 40_000,
        total: 100_000,
        procHits: null,
      }),
    ).toBeNull();
  });
});
