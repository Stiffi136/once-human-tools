/**
 * What the data page shows of the source of the data in use: the visitor's own data or the
 * snapshot of the site (lib/data-source.ts). Plain, serializable values.
 */
import type { ActiveData } from "../../lib/data-source";
import type { DataOrigin, SourceNotice } from "../../lib/source-choice";

export interface SourceView {
  origin: DataOrigin | null;
  notice: SourceNotice | null;
  /** The visitor chose this source against the rule (the newer one). */
  chosen: boolean;
  /** State of the site's snapshot. */
  snapshot: "none" | "incompatible" | "error" | "ok";
  snapshotSvn: number | null;
  snapshotDate: string;
  /** Size of the snapshot files (compressed). */
  snapshotBytes: number;
  /** Schema of an incompatible snapshot. */
  snapshotSchema: number | null;
  hasOwn: boolean;
  ownSvn: number | null;
  ownDate: string;
}

export function sourceView(a: ActiveData): SourceView {
  const own = a.own?.active;
  const snap = a.snapshot;
  return {
    origin: a.origin,
    notice: a.notice,
    chosen: a.chosen,
    // a manifest whose index cannot be read is of no use: like a missing snapshot, with a reason
    snapshot: snap.state === "ok" && !a.snapshotMeta ? "error" : snap.state,
    snapshotSvn: a.snapshotMeta?.svn ?? null,
    snapshotDate: a.snapshotMeta?.extractedAt ?? "",
    snapshotBytes: snap.state === "ok" ? snap.manifest.bytes : 0,
    snapshotSchema: snap.state === "incompatible" ? snap.schema : null,
    hasOwn: !!own,
    ownSvn: own?.svn ?? null,
    ownDate: own?.extractedAt ?? "",
  };
}
