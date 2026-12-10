/**
 * Data versions: which stored version of the game data is active, which is the previous one,
 * and what happens when a game update is read. Pure functions without IndexedDB, so they can be
 * tested in Node; store.ts applies them to the database.
 *
 * The database has two slots ("a" and "b"). Each holds one complete version: its blobs, its icons
 * and its meta data. `active` is the version that the app reads, `previous` the one before it.
 * A new version is written to the slot that is not active (this deletes the older previous one),
 * and the pointer changes in the same transaction as the data, so a version becomes active
 * completely or not at all.
 */

/** One problem found by the validation (validate.ts) or the extraction. */
export interface Issue {
  /** Short stable code, e.g. "weapons-few", "table-unreadable". */
  code: string;
  /** Table, module or loader that the problem is about. */
  target?: string;
  message: string;
}

/** Result of validating freshly extracted data. */
export interface ValidationReport {
  /** The calculator cannot work with this data. */
  critical: Issue[];
  /** Single tables, modules or icons are missing; the calculator still works. */
  warnings: Issue[];
  /** Counts that the checks found (weapons, mods, ...). */
  counts: Record<string, number>;
  /** Time of the whole validation and of its parts, in seconds. */
  seconds: number;
  phases: Record<string, number>;
}

export type SlotId = "a" | "b";
export const SLOTS: readonly SlotId[] = ["a", "b"];

/** A game update that was read but not taken over (it had critical problems). Holds no data. */
export interface FailedUpdate {
  fingerprint: string;
  svn: number | null;
  packageType: string | null;
  /** When it was read (ISO). */
  at: string;
  /** Build of the app that read it: a new app build tries the same game files again. */
  appBuild: string;
  /** Size the version would have had (bytes of tables and icons). */
  bytes: number;
  report: ValidationReport;
  /** Files that the extraction could not read (as in ExtractMeta.failed, shortened). */
  failedFiles: [string, string][];
}

export interface VersionState {
  active: SlotId | null;
  previous: SlotId | null;
  failed: FailedUpdate | null;
}

export const EMPTY_STATE: VersionState = { active: null, previous: null, failed: null };

/** The minimum that the version logic needs of a stored version. */
export interface VersionMeta {
  fingerprint: string;
  svn: number | null;
  extractedAt: string;
}

export const otherSlot = (s: SlotId): SlotId => (s === "a" ? "b" : "a");

/** State of a database that was made before versions existed: its one version is in slot "a". */
export function migrateState(hasLegacyData: boolean): VersionState {
  return hasLegacyData ? { active: "a", previous: null, failed: null } : { ...EMPTY_STATE };
}

/** Slot for a new version: never the active one. */
export function targetSlot(state: VersionState): SlotId {
  return state.active ? otherSlot(state.active) : "a";
}

export type UpdateDecision =
  /** Becomes the active version; the one so far becomes the previous one. */
  | "activate"
  /** Critical problems and an active version exists: keep it, store only the report. */
  | "reject"
  /** Critical problems but there is no other version: keep it so that the data page can show it. */
  | "activate-broken";

export function decideUpdate(state: VersionState, report: ValidationReport | null | undefined): UpdateDecision {
  if (!report || report.critical.length === 0) return "activate";
  return state.active ? "reject" : "activate-broken";
}

/**
 * State after the new version was written to `targetSlot(state)`. The version so far becomes the
 * previous one, unless it was unusable (`keepActive` false: stored with critical problems because
 * nothing else existed): a fallback that does not work is of no use.
 */
export function afterActivate(state: VersionState, keepActive = true): VersionState {
  return { active: targetSlot(state), previous: keepActive ? state.active : null, failed: null };
}

/** State while the new version is written: the old previous version is gone. */
export function beforeWrite(state: VersionState): VersionState {
  return { ...state, previous: null };
}

export function afterReject(state: VersionState, failed: FailedUpdate): VersionState {
  return { ...state, failed };
}

/** Swap the active and the previous version. */
export function afterSwitch(state: VersionState): VersionState {
  if (!state.active || !state.previous) throw new Error("there is no other version to switch to");
  return { ...state, active: state.previous, previous: state.active };
}

export function afterDropPrevious(state: VersionState): VersionState {
  return { ...state, previous: null };
}

/** `a` was read after `b` (game version first, then reading time). */
export function isNewer(a: VersionMeta, b: VersionMeta): boolean {
  if (a.svn !== null && b.svn !== null && a.svn !== b.svn) return a.svn > b.svn;
  return a.extractedAt > b.extractedAt;
}

export type UpdateAction =
  /** The game files are already stored (active or previous version): nothing to do. */
  | "current"
  /** This update failed before and nothing changed since (same files, same app build). */
  | "failed-known"
  | "read";

/**
 * What to do with the game files that the user gave. Files that match the previous version count
 * as known too: after a switch to the older version the app must not read the newer files again.
 */
export function updateAction(
  state: VersionState,
  stored: { active?: VersionMeta; previous?: VersionMeta },
  fingerprint: string,
  appBuild: string,
  force = false,
): UpdateAction {
  if (!force && (stored.active?.fingerprint === fingerprint || stored.previous?.fingerprint === fingerprint)) {
    return "current";
  }
  const f = state.failed;
  if (!force && f && f.fingerprint === fingerprint && f.appBuild === appBuild) return "failed-known";
  return "read";
}

export type NoticeKind =
  /** A game update could not be read; the app uses the version before it. */
  | "failed-update"
  /** The user switched to an older version; a newer one is stored. */
  | "older-selected"
  /** The only version has critical problems. */
  | "broken";

export interface Notice {
  kind: NoticeKind;
  /** The failed update (kind "failed-update"). */
  failed?: FailedUpdate;
}

/** The notice for the data page and the calculator, or null when the active version is fine. */
export function noticeOf(
  state: VersionState,
  active: (VersionMeta & { validation?: ValidationReport }) | undefined,
  previous: VersionMeta | undefined,
): Notice | null {
  if (!active) return null;
  if (previous && isNewer(previous, active)) return { kind: "older-selected" };
  if (state.failed) return { kind: "failed-update", failed: state.failed };
  if (active.validation && active.validation.critical.length > 0) return { kind: "broken" };
  return null;
}

/** The switch button says "newer" when the previous version was read after the active one. */
export function switchDirection(active: VersionMeta, previous: VersionMeta): "newer" | "older" {
  return isNewer(previous, active) ? "newer" : "older";
}

/** What the data page shows of a stored version (no table list). */
export interface VersionSummary {
  slot: SlotId;
  svn: number | null;
  packageType: string | null;
  extractedAt: string;
  fingerprint: string;
  /** Bytes of tables and icons. */
  bytes: number;
  tables: number;
  icons: number;
  critical: number;
  warnings: number;
}

interface SummaryInput extends VersionMeta {
  packageType: string | null;
  bytes: number;
  iconBytes?: number;
  tables: number;
  icons?: number;
  failed?: [string, string][];
  validation?: ValidationReport;
}

export function summarize(slot: SlotId, m: SummaryInput): VersionSummary {
  return {
    slot,
    svn: m.svn,
    packageType: m.packageType,
    extractedAt: m.extractedAt,
    fingerprint: m.fingerprint,
    bytes: m.bytes + (m.iconBytes ?? 0),
    tables: m.tables,
    icons: m.icons ?? 0,
    critical: m.validation?.critical.length ?? 0,
    warnings: (m.validation?.warnings.length ?? 0) + (m.validation ? 0 : (m.failed?.length ?? 0)),
  };
}

/** Plain text of a report, for copying into a bug report. */
export function reportText(
  failed: Pick<FailedUpdate, "svn" | "packageType" | "at" | "report" | "failedFiles">,
  appBuild: string,
): string {
  const lines = [
    `Once Human Tools: game data problem (app build ${appBuild})`,
    `Game version: ${failed.svn ?? "?"} ${failed.packageType ?? ""}`.trimEnd(),
    `Read at: ${failed.at}`,
    "",
    `Critical (${failed.report.critical.length}):`,
    ...failed.report.critical.map((i) => `- [${i.code}] ${i.target ? i.target + ": " : ""}${i.message}`),
    `Warnings (${failed.report.warnings.length}):`,
    ...failed.report.warnings.map((i) => `- [${i.code}] ${i.target ? i.target + ": " : ""}${i.message}`),
  ];
  if (failed.failedFiles.length) {
    lines.push(`Unreadable files (${failed.failedFiles.length}):`);
    for (const [k, e] of failed.failedFiles.slice(0, 30)) lines.push(`- ${k}: ${e}`);
  }
  lines.push("", `Counts: ${JSON.stringify(failed.report.counts)}`);
  return lines.join("\n");
}
