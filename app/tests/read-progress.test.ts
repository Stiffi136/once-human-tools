import { describe, expect, it } from "vitest";
import {
  isIncremental,
  readingPosition,
  readingSteps,
  type ReadStep,
} from "../src/lib/read-progress";

describe("steps of a reading", () => {
  it("lists the indexes first for an incremental reading, the executable first for a full one", () => {
    expect(readingSteps(true)[0]).toBe("index");
    expect(readingSteps(false)[0]).toBe("exe");
    expect(readingSteps(true)).toHaveLength(readingSteps(false).length);
  });

  it("follows the reports: index starts the incremental reading, exe (the fallback) ends it", () => {
    expect(isIncremental(false, "index")).toBe(true);
    expect(isIncremental(true, "tables")).toBe(true);
    expect(isIncremental(false, "tables")).toBe(false);
    expect(isIncremental(true, "exe")).toBe(false);
  });

  it("keeps the shown step in the list and the bar in range through a fallback to the full reading", () => {
    // the worker's reports of an incremental reading that falls back (another executable)
    const reports: [ReadStep, number][] = [
      ["index", 0],
      ["index", 0.5],
      ["exe", 0],
      ["exe", 0.6],
      ["tables", 0.3],
      ["icons", 1],
      ["check", 0],
      ["save", 0],
    ];
    let incremental = false;
    let last = -1;
    for (const [step, done] of reports) {
      incremental = isIncremental(incremental, step);
      const steps = readingSteps(incremental);
      expect(steps).toContain(step);
      const p = readingPosition(steps, step, done);
      expect(p.stepNumber).toBeGreaterThanOrEqual(1);
      expect(p.overall).toBeGreaterThanOrEqual(0);
      expect(p.overall).toBeLessThanOrEqual(100);
      expect(p.overall).toBeGreaterThanOrEqual(last);
      // the fallback starts the bar of the full reading again; from there it does not go back
      last = step === "index" ? -1 : p.overall;
    }
    expect(readingPosition(readingSteps(false), "exe", 0)).toMatchObject({
      stepNumber: 1,
      stepCount: 5,
      overall: 0,
    });
  });

  it("never gives a value outside 0..100, also for a step that is not in the list", () => {
    const p = readingPosition(readingSteps(true), "exe", 0); // the stale case: the old code gave "step 0" and -20
    expect(p).toMatchObject({ stepNumber: 1, overall: 0, percent: 0 });
    expect(readingPosition(readingSteps(false), "save", 7).overall).toBe(100);
    expect(readingPosition(readingSteps(false), "tables", -1).overall).toBe(20);
    expect(readingPosition(readingSteps(false), "tables", NaN).percent).toBe(0);
  });
});
