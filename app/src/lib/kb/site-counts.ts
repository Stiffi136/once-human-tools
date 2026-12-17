/**
 * The entity counts per kind of the knowledge base for the data snapshot of this build, as a
 * constant of the build (vite.config.ts computes them with scripts/kb/site-counts.ts). The start
 * page shows them without loading a pack of the snapshot; with other data in use (the visitor's own
 * data of another game version) it counts that data itself.
 */
import type { KbKind } from "./types";

export interface SiteKbCounts {
  /** Id of the snapshot (manifest id) that the counts are from. */
  snapshot: string;
  /** Content fingerprint of the game files of the snapshot (the same files give the same counts). */
  fingerprint: string;
  counts: Partial<Record<KbKind, number>>;
}

declare const __OH_KB_COUNTS__: SiteKbCounts | null | undefined;

/** null: the build has no snapshot (or no counts), or the code runs outside a build (unit test, dev server). */
export const SITE_KB_COUNTS: SiteKbCounts | null =
  typeof __OH_KB_COUNTS__ === "object" ? __OH_KB_COUNTS__ : null;

/**
 * Whether the counts of the build hold for the data in use (KbSourceInfo): the snapshot of the
 * build, or own data of the same game files (fingerprint).
 */
export function siteCountsHold(
  site: SiteKbCounts | null,
  data: { origin: "own" | "snapshot"; snapshot?: string; fingerprint?: string } | null,
): boolean {
  if (!site || !data) return false;
  if (data.origin === "snapshot") return data.snapshot === site.snapshot;
  return !!data.fingerprint && data.fingerprint === site.fingerprint;
}
