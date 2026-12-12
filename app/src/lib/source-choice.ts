/**
 * Which game data the app uses: the visitor's own data (IndexedDB, the active version of
 * store.ts) or the snapshot that the site ships (snapshot.ts). Pure functions, tested in Node;
 * data-source.ts applies them in the browser.
 *
 * Rule: the newer game version wins (svn of package__npk__version__bin). With the same game
 * version the own data wins. Without own data the snapshot is used, without a (compatible)
 * snapshot the own data. The visitor can choose the other one on the data page; the choice
 * holds as long as both versions stay the same (a new snapshot or new own data decide anew).
 */
import { isNewer, type VersionMeta } from "./versions";

export type DataOrigin = "own" | "snapshot";

/** A version that can be used: its id (see data-source.ts `stamp`) and game version. */
export interface SourceVersion extends VersionMeta {
  id: string;
}

/** The visitor's choice, stored with the two versions it was made for. */
export interface SourceChoice {
  use: DataOrigin;
  own: string;
  snapshot: string;
}

export type SourceNotice =
  /** The snapshot is newer than the own data and is used. */
  | "snapshot-newer"
  /** The visitor chose the own data, the snapshot is newer. */
  | "own-older-chosen"
  /** The visitor chose the snapshot, the own data is newer. */
  | "snapshot-older-chosen";

export interface SourceDecision {
  origin: DataOrigin | null;
  /** Which one has the newer game version; "same": equal (or both unknown and equally old). */
  newer: DataOrigin | "same" | null;
  /** The origin comes from the visitor's choice (not the rule). */
  chosen: boolean;
  notice: SourceNotice | null;
}

/** Which one is newer: by game version when both are known, else by reading time. */
export function newerOf(own: VersionMeta, snapshot: VersionMeta): DataOrigin | "same" {
  if (own.svn !== null && snapshot.svn !== null) {
    return own.svn === snapshot.svn ? "same" : own.svn > snapshot.svn ? "own" : "snapshot";
  }
  if (isNewer(snapshot, own)) return "snapshot";
  if (isNewer(own, snapshot)) return "own";
  return "same";
}

/**
 * The data to use. `pinned`: the origin that another part of the app already uses (the
 * calculation worker follows the page); it counts when that version exists.
 */
export function chooseSource(
  own: SourceVersion | null | undefined,
  snapshot: SourceVersion | null | undefined,
  choice: SourceChoice | null | undefined,
  pinned: DataOrigin | null = null,
): SourceDecision {
  if (!own && !snapshot) return { origin: null, newer: null, chosen: false, notice: null };
  if (!own) return { origin: "snapshot", newer: null, chosen: false, notice: null };
  if (!snapshot) return { origin: "own", newer: null, chosen: false, notice: null };
  const newer = newerOf(own, snapshot);
  const byRule: DataOrigin = newer === "snapshot" ? "snapshot" : "own";
  const valid = !!choice && choice.own === own.id && choice.snapshot === snapshot.id;
  const origin = pinned ?? (valid ? choice!.use : byRule);
  const chosen = origin !== byRule;
  const notice: SourceNotice | null =
    newer === "snapshot"
      ? origin === "snapshot"
        ? "snapshot-newer"
        : "own-older-chosen"
      : newer === "own" && origin === "snapshot"
        ? "snapshot-older-chosen"
        : null;
  return { origin, newer, chosen, notice };
}

/** The choice to store when the visitor picks `use`; null: back to the rule. */
export function choiceFor(
  use: DataOrigin,
  own: SourceVersion | null | undefined,
  snapshot: SourceVersion | null | undefined,
): SourceChoice | null {
  if (!own || !snapshot) return null;
  return { use, own: own.id, snapshot: snapshot.id };
}
