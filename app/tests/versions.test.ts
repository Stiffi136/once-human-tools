/**
 * Version logic (versions.ts): which version becomes active, switching, fallback notices.
 * Pure functions: the IndexedDB layer (store.ts) is checked in the browser, see
 * tests/browser/store-check.js.
 */
import { describe, expect, it } from "vitest";
import {
  afterActivate,
  afterDropPrevious,
  afterReject,
  afterSwitch,
  beforeWrite,
  decideUpdate,
  EMPTY_STATE,
  isNewer,
  migrateState,
  noticeOf,
  reportText,
  summarize,
  switchDirection,
  targetSlot,
  updateAction,
  type FailedUpdate,
  type ValidationReport,
  type VersionMeta,
  type VersionState,
} from "../src/lib/versions";

const report = (critical: number, warnings = 0): ValidationReport => ({
  critical: Array.from({ length: critical }, (_, i) => ({
    code: "c",
    message: `critical ${i}`,
  })),
  warnings: Array.from({ length: warnings }, (_, i) => ({
    code: "w",
    message: `warning ${i}`,
  })),
  counts: {},
  seconds: 1,
  phases: {},
});
const meta = (
  svn: number,
  fp = `fp${svn}`,
  at = `2026-01-0${svn % 10}T00:00:00Z`,
): VersionMeta => ({
  fingerprint: fp,
  svn,
  extractedAt: at,
});
const failedUpdate = (fp = "fpX", appBuild = "b1"): FailedUpdate => ({
  fingerprint: fp,
  svn: 9,
  packageType: "release",
  at: "2026-02-01T00:00:00Z",
  appBuild,
  bytes: 1,
  report: report(1),
  failedFiles: [],
});

describe("which version becomes active", () => {
  it("the first version goes to slot a and becomes active", () => {
    expect(targetSlot(EMPTY_STATE)).toBe("a");
    expect(decideUpdate(EMPTY_STATE, report(0, 3))).toBe("activate");
    expect(afterActivate(EMPTY_STATE)).toEqual({
      active: "a",
      previous: null,
      failed: null,
    });
  });

  it("a good update becomes active, the old active one becomes the previous one", () => {
    let s: VersionState = { active: "a", previous: null, failed: null };
    expect(targetSlot(s)).toBe("b");
    expect(decideUpdate(s, report(0, 2))).toBe("activate");
    s = afterActivate(s);
    expect(s).toEqual({ active: "b", previous: "a", failed: null });
    // the next update reuses the slot of the previous version: only two versions exist
    expect(targetSlot(s)).toBe("a");
    expect(afterActivate(s)).toEqual({
      active: "a",
      previous: "b",
      failed: null,
    });
  });

  it("an unusable active version is not kept as the previous one", () => {
    expect(
      afterActivate({ active: "a", previous: null, failed: null }, false),
    ).toEqual({
      active: "b",
      previous: null,
      failed: null,
    });
  });

  it("a missing report counts as good (no validation, e.g. older callers)", () => {
    expect(
      decideUpdate({ active: "a", previous: null, failed: null }, undefined),
    ).toBe("activate");
  });

  it("critical problems keep the active version", () => {
    const s: VersionState = { active: "a", previous: "b", failed: null };
    expect(decideUpdate(s, report(1))).toBe("reject");
    const f = failedUpdate();
    expect(afterReject(s, f)).toEqual({
      active: "a",
      previous: "b",
      failed: f,
    });
  });

  it("critical problems without any other version: stored anyway, so the page can show it", () => {
    expect(decideUpdate(EMPTY_STATE, report(2))).toBe("activate-broken");
  });

  it("a good update clears the failed update", () => {
    const s: VersionState = {
      active: "a",
      previous: null,
      failed: failedUpdate(),
    };
    expect(afterActivate(s).failed).toBeNull();
  });

  it("while a version is written the old previous one is already gone", () => {
    expect(beforeWrite({ active: "a", previous: "b", failed: null })).toEqual({
      active: "a",
      previous: null,
      failed: null,
    });
  });
});

describe("switching", () => {
  it("swaps active and previous, twice gives the start again", () => {
    const s: VersionState = {
      active: "a",
      previous: "b",
      failed: failedUpdate(),
    };
    const t = afterSwitch(s);
    expect(t).toEqual({ active: "b", previous: "a", failed: s.failed });
    expect(afterSwitch(t)).toEqual(s);
  });

  it("fails without a previous version", () => {
    expect(() =>
      afterSwitch({ active: "a", previous: null, failed: null }),
    ).toThrow();
    expect(() => afterSwitch(EMPTY_STATE)).toThrow();
  });

  it("dropping the previous version keeps the active one", () => {
    expect(
      afterDropPrevious({ active: "b", previous: "a", failed: null }),
    ).toEqual({
      active: "b",
      previous: null,
      failed: null,
    });
  });

  it("knows which direction the switch goes", () => {
    expect(switchDirection(meta(2), meta(1))).toBe("older");
    expect(switchDirection(meta(1), meta(2))).toBe("newer");
    expect(
      isNewer(
        { ...meta(3), svn: null },
        { ...meta(3), svn: null, extractedAt: "2020" },
      ),
    ).toBe(true);
    expect(isNewer(meta(5), { ...meta(4), extractedAt: "2099" })).toBe(true); // game version first
  });
});

describe("migration of a database without versions", () => {
  it("its data becomes the active version in slot a", () => {
    expect(migrateState(true)).toEqual({
      active: "a",
      previous: null,
      failed: null,
    });
    expect(migrateState(false)).toEqual(EMPTY_STATE);
  });
});

describe("reading the game files again", () => {
  const state: VersionState = { active: "b", previous: "a", failed: null };
  const stored = { active: meta(2), previous: meta(1) };

  it("skips files that match the active or the previous version", () => {
    expect(updateAction(state, stored, "fp2", "b1")).toBe("current");
    // after a switch to the older version, the newer files must not be read again
    expect(updateAction(state, stored, "fp1", "b1")).toBe("current");
    expect(updateAction(state, stored, "fp3", "b1")).toBe("read");
  });

  it("does not repeat a failed update with the same app build", () => {
    const s = { ...state, failed: failedUpdate("fpX", "b1") };
    expect(updateAction(s, stored, "fpX", "b1")).toBe("failed-known");
    expect(updateAction(s, stored, "fpX", "b2")).toBe("read"); // new app build: try again
    expect(updateAction(s, stored, "fpY", "b1")).toBe("read"); // other game files
    expect(updateAction(s, stored, "fpX", "b1", true)).toBe("read"); // "Try again"
  });

  it("reads when there is no version yet", () => {
    expect(updateAction(EMPTY_STATE, {}, "fp1", "b1")).toBe("read");
  });
});

describe("notice for the pages", () => {
  const ok = { ...meta(2), validation: report(0, 1) };

  it("none for a normal state", () => {
    expect(
      noticeOf({ active: "b", previous: "a", failed: null }, ok, meta(1)),
    ).toBeNull();
    expect(noticeOf(EMPTY_STATE, undefined, undefined)).toBeNull();
  });

  it("failed update: the app uses the active version", () => {
    const f = failedUpdate();
    expect(
      noticeOf({ active: "b", previous: "a", failed: f }, ok, meta(1)),
    ).toEqual({
      kind: "failed-update",
      failed: f,
    });
  });

  it("older version selected by the user", () => {
    expect(
      noticeOf(
        { active: "a", previous: "b", failed: null },
        { ...ok, ...meta(1) },
        meta(2),
      )?.kind,
    ).toBe("older-selected");
  });

  it("the only version has critical problems", () => {
    const broken = { ...meta(2), validation: report(1) };
    expect(
      noticeOf({ active: "a", previous: null, failed: null }, broken, undefined)
        ?.kind,
    ).toBe("broken");
  });
});

describe("summaries and reports", () => {
  it("sums data and icons, counts problems", () => {
    const s = summarize("b", {
      ...meta(4),
      packageType: "release",
      bytes: 150e6,
      iconBytes: 7e6,
      tables: 2800,
      icons: 400,
      validation: report(0, 3),
    });
    expect(s).toMatchObject({
      slot: "b",
      svn: 4,
      bytes: 157e6,
      critical: 0,
      warnings: 3,
      icons: 400,
    });
    // versions of older apps have no validation: the unreadable files count as warnings
    expect(
      summarize("a", {
        ...meta(1),
        packageType: null,
        bytes: 1,
        tables: 1,
        failed: [["x", "y"]],
      }).warnings,
    ).toBe(1);
  });

  it("makes a text for a bug report", () => {
    const text = reportText(failedUpdate(), "build1");
    expect(text).toContain("app build build1");
    expect(text).toContain("Game version: 9 release");
    expect(text).toContain("Critical (1):");
    expect(text).toContain("critical 0");
  });
});
