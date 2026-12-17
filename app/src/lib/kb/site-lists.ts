/**
 * The precomputed lists of the knowledge base for the data snapshot of this build (lib/kb/list-cache.ts):
 * the build makes them from its snapshot with the app's own code (scripts/kb/site-lists.ts) and puts
 * the files next to the snapshot (`<base>snapshot/kb-list-<kind>-<lang>-<hash>.json.zst`); this
 * constant names them. A list page with that snapshot in use loads one such file instead of the
 * tables of its kind and the game texts.
 */
import type { SnapshotFile } from "../snapshot-format";

export interface SiteKbLists {
  /** Id of the snapshot (manifest id) that the lists are from. */
  snapshot: string;
  /** The file per "<kind>/<lang>". */
  files: Record<string, SnapshotFile>;
}

declare const __OH_KB_LISTS__: SiteKbLists | null | undefined;

/** null: the build has no snapshot (or no lists), or the code runs outside a build (unit test, dev server). */
export const SITE_KB_LISTS: SiteKbLists | null = typeof __OH_KB_LISTS__ === "object" ? __OH_KB_LISTS__ : null;
