/**
 * The counts of the knowledge base start page as a constant of the build (lib/kb/site-counts.ts,
 * scripts/kb/site-counts.ts): when they hold (the build's snapshot, own data of the same game
 * files), and with the site's snapshot (../snapshot) that they are the counts that the page would
 * make in the browser: the app's data source (data.ts, the snapshot backend of data-source.ts) and
 * the resolver of the pages.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { siteCountsHold, type SiteKbCounts } from "../src/lib/kb/site-counts";
import { KB_KINDS } from "../src/lib/kb/types";

const SNAPSHOT = path.resolve(
  process.env.SNAPSHOT_DIR ?? path.join(__dirname, "../../snapshot"),
);
const haveSnapshot = fs.existsSync(path.join(SNAPSHOT, "manifest.json"));

// the browser's data source on the snapshot folder: the snapshot backend of activeData()
vi.mock("../src/lib/data-source", async () => {
  const { openSnapshot } = await import("../scripts/snapshot/verify");
  let active: Promise<unknown> | null = null;
  const decide = async () => {
    const snap = openSnapshot(SNAPSHOT);
    const meta = await snap.meta();
    return {
      origin: "snapshot",
      stamp: `snapshot|${snap.manifest.id}`,
      meta,
      own: null,
      snapshot: { state: "ok", manifest: snap.manifest },
      snapshotMeta: meta,
      backend: {
        meta: async () => meta,
        getBlobs: (k: string[]) => snap.getBlobs(k),
        getIcons: (k: string[]) => snap.getIcons(k),
        texts: (lang: string) => snap.texts(lang),
      },
    };
  };
  return {
    activeData: () => (active ??= decide()),
    resetActiveData: () => (active = null),
  };
});

const site: SiteKbCounts = {
  snapshot: "s1",
  fingerprint: "f1",
  counts: { weapon: 3 },
};

describe("knowledge base counts of the build", () => {
  it("hold for the build's snapshot and for own data of the same game files", () => {
    expect(
      siteCountsHold(site, {
        origin: "snapshot",
        snapshot: "s1",
        fingerprint: "f1",
      }),
    ).toBe(true);
    expect(siteCountsHold(site, { origin: "own", fingerprint: "f1" })).toBe(
      true,
    );
    // another snapshot (an old page after a new deploy), own data of another game version
    expect(
      siteCountsHold(site, {
        origin: "snapshot",
        snapshot: "s2",
        fingerprint: "f1",
      }),
    ).toBe(false);
    expect(siteCountsHold(site, { origin: "own", fingerprint: "f2" })).toBe(
      false,
    );
    expect(siteCountsHold(site, { origin: "own" })).toBe(false);
    expect(siteCountsHold(site, null)).toBe(false);
    expect(siteCountsHold(null, { origin: "snapshot", snapshot: "s1" })).toBe(
      false,
    );
  });

  it.skipIf(!haveSnapshot)(
    "are the counts that the page makes with the snapshot in the browser",
    async () => {
      const { snapshotKbCounts } = await import("../scripts/kb/site-counts");
      const { appDataSource } = await import("../src/lib/kb/source-app");
      const { KbResolver } = await import("../src/lib/kb/resolve");
      const built = await snapshotKbCounts(SNAPSHOT);
      const info = await appDataSource.info();
      expect(info).not.toBeNull();
      expect(siteCountsHold(built, info)).toBe(true);
      const runtime = await new KbResolver(appDataSource, info!).counts(
        KB_KINDS,
      );
      expect(built.counts).toEqual(runtime);
      for (const k of KB_KINDS) expect(built.counts[k], k).toBeGreaterThan(0);
    },
    120_000,
  );
});
