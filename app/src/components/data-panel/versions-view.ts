/**
 * What the data page shows of the stored data versions: plain, serializable values made from
 * the database state (store.ts `loadVersions`).
 */
import { APP_BUILD } from "../../lib/app-build";
import type { Versions } from "../../lib/store";
import {
  noticeOf,
  reportText,
  summarize,
  switchDirection,
  type Issue,
  type NoticeKind,
  type VersionSummary,
} from "../../lib/versions";

export interface VersionsView {
  active: VersionSummary | null;
  previous: VersionSummary | null;
  notice: NoticeKind | null;
  /** Game version and reading time of the update that failed (notice "failed-update"). */
  failed: { svn: number | null; at: string } | null;
  /** The previous version was read after the active one: the button says "newer". */
  previousIsNewer: boolean;
  critical: Issue[];
  warnings: Issue[];
  /** Files that the extraction could not read (shortened). */
  failedFiles: [string, string][];
  /** Text for a bug report: the failed update, or the active version when it is broken. */
  report: string;
}

export function versionsView(v: Versions): VersionsView {
  const { state, active, previous } = v;
  const notice = noticeOf(state, active, previous);
  const failed = notice?.kind === "failed-update" ? state.failed : null;
  // details: of the failed update, else of the active version
  const report = failed?.report ?? active?.validation;
  const failedFiles = failed?.failedFiles ?? active?.failed.slice(0, 50) ?? [];
  return {
    active: active ? summarize(active.slot!, active) : null,
    previous: previous ? summarize(previous.slot!, previous) : null,
    notice: notice?.kind ?? null,
    failed: failed ? { svn: failed.svn, at: failed.at } : null,
    previousIsNewer:
      !!active && !!previous && switchDirection(active, previous) === "newer",
    critical: report?.critical ?? [],
    warnings: report?.warnings ?? [],
    failedFiles,
    report:
      failed && report
        ? reportText(failed, APP_BUILD)
        : active && report
          ? reportText(
              {
                svn: active.svn,
                packageType: active.packageType,
                at: active.extractedAt,
                report,
                failedFiles,
              },
              APP_BUILD,
            )
          : "",
  };
}
