/**
 * The precomputed game context of the calculator for the data snapshot of this build
 * (components/calculator/calc-pack.ts): the build makes it from its snapshot with the app's own code
 * (scripts/calc/site-calc.ts) and puts the files next to the snapshot (`<base>snapshot/calc-context-…`); this
 * constant names them. The calculator and its workers with that snapshot in use load these files
 * instead of the tables and the game texts.
 */
import type { SnapshotFile } from "./snapshot-format";

export interface SiteCalcPack {
  /** Id of the snapshot (manifest id) that the pack is from. */
  snapshot: string;
  pack: SnapshotFile;
  /** The texts per language. */
  texts: Record<string, SnapshotFile>;
  /** The chunks of trees (CalcPack.trees). */
  trees: SnapshotFile[];
}

declare const __OH_CALC_PACK__: SiteCalcPack | null | undefined;

/** null: the build has no snapshot (or no pack), or the code runs outside a build (unit test, dev server). */
export const SITE_CALC_PACK: SiteCalcPack | null =
  typeof __OH_CALC_PACK__ === "object" ? __OH_CALC_PACK__ : null;
