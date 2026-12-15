/**
 * The game version of the data snapshot that this build of the site has (docs/data-snapshot.md),
 * as a constant of the build: a page can show it without a request and without the snapshot code
 * (`snapshot.ts` reads the manifest itself and stays the source for the data).
 */

declare const __OH_SNAPSHOT_GAME__:
  | { svn: number; createdAt: string }
  | null
  | undefined;

export interface SnapshotInfo {
  /** Game version (svn revision of the game files). */
  svn: number;
  /** When the snapshot was made (ISO date), "" when the manifest has none. */
  createdAt: string;
}

/** null: the build has no snapshot (or the code runs outside a build, e.g. in a unit test). */
export const SITE_SNAPSHOT: SnapshotInfo | null =
  typeof __OH_SNAPSHOT_GAME__ === "object" ? __OH_SNAPSHOT_GAME__ : null;
