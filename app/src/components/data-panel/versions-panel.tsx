import { component$, type PropFunction } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import {
  LuAlertTriangle,
  LuArrowLeftRight,
  LuChevronRight,
  LuCopy,
  LuHardDrive,
  LuRefreshCw,
  LuTrash2,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatDate, useFormatNumber } from "qwik-speak";
import type { VersionSummary } from "../../lib/versions";
import { Button } from "../ui";
import type { VersionsView } from "./versions-view";

/** Storage use of the browser (navigator.storage.estimate), in bytes. */
export interface StorageUse {
  used: number;
  quota: number;
}

/**
 * The stored data versions: a notice when the app uses a fallback version, the active and the
 * previous version with their size, the switch and delete buttons.
 */
export const VersionsPanel = component$<{
  view: VersionsView;
  storage: StorageUse | null;
  busy: boolean;
  /** The app uses this data (false: the snapshot of the site is in use). */
  inUse: boolean;
  /** Reading again is possible (a folder handle exists or the folder can be chosen again). */
  onSwitch$: PropFunction<() => void>;
  onDrop$: PropFunction<() => void>;
  onRetry$: PropFunction<() => void>;
}>(({ view, storage, busy, inUse, onSwitch$, onDrop$, onRetry$ }) => {
  const t = inlineTranslate();
  const fd = useFormatDate();
  const fn = useFormatNumber();

  const { active, previous, notice } = view;
  const date = (s: VersionSummary | null) =>
    s ? fd(s.extractedAt, { dateStyle: "medium" }) : "";
  const mb = (s: VersionSummary | null) =>
    s ? fn(Math.round(s.bytes / 1e6)) : "";
  const activeSvn = active?.svn ?? "?";
  const activeDate = date(active);
  const failedSvn = view.failed?.svn ?? "?";
  const totalMb = fn(
    Math.round(((active?.bytes ?? 0) + (previous?.bytes ?? 0)) / 1e6),
  );
  const usedMb = storage ? fn(Math.round(storage.used / 1e6)) : "";
  const quotaMb = storage ? fn(Math.round(storage.quota / 1e6)) : "";
  const hasDetails =
    view.critical.length + view.warnings.length + view.failedFiles.length > 0;
  const criticalCount = view.critical.length;
  const fileCount = view.failedFiles.length;
  const warningCount = view.warnings.length;

  const card = (
    title: string,
    v: VersionSummary,
    tone: "active" | "previous",
  ) => {
    const svn = v.svn ?? "?";
    const size = mb(v);
    const when = date(v);
    const problems = v.critical;
    const warns = v.warnings;
    return (
      <div
        class={cn(
          "bg-background flex flex-col gap-1 px-3 py-2",
          tone === "active" && "border-l-2 border-l-emerald-400/60",
        )}
      >
        <span class="text-muted-foreground text-xs">{title}</span>
        <span class="text-sm font-medium tabular-nums">
          {t("data.versionLine@@Version {{svn}}", { svn: svn })}
        </span>
        <span class="text-muted-foreground text-xs tabular-nums">
          {t("data.versionRead@@Read {{date}} · {{mb}} MB", {
            date: when,
            mb: size,
          })}
        </span>
        {problems > 0 && (
          <span class="text-xs text-amber-300">
            {t("data.versionCritical@@{{n}} critical problems", {
              n: problems,
            })}
          </span>
        )}
        {problems === 0 && warns > 0 && (
          <span class="text-muted-foreground text-xs">
            {t("data.versionWarnings@@{{n}} warnings", { n: warns })}
          </span>
        )}
      </div>
    );
  };

  return (
    <div class="flex flex-col gap-3">
      {notice && (
        <div
          role="status"
          class="flex flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100"
        >
          <div class="flex items-start gap-3">
            <LuAlertTriangle class="mt-0.5 size-4 shrink-0 text-amber-300" />
            <div class="flex min-w-0 flex-1 flex-col gap-1">
              {notice === "failed-update" && (
                <>
                  <p class="font-medium">
                    {t(
                      "data.noticeFailed@@The game update could not be read completely.",
                    )}
                  </p>
                  <p>
                    {t(
                      "data.noticeFailedUse@@The app keeps using version {{svn}} from {{date}}.",
                      { svn: activeSvn, date: activeDate },
                    )}
                  </p>
                  <p class="text-xs text-amber-100/80">
                    {t(
                      "data.noticeFailedRetry@@The update (version {{svn}}) is tried again when the app is updated.",
                      { svn: failedSvn },
                    )}
                  </p>
                </>
              )}
              {notice === "older-selected" && (
                <>
                  <p class="font-medium">
                    {t(
                      "data.noticeOlder@@You are using an older data version.",
                    )}
                  </p>
                  <p>
                    {t(
                      "data.noticeOlderUse@@Version {{svn}} from {{date}} is active. A newer version is stored; you can switch to it below.",
                      { svn: activeSvn, date: activeDate },
                    )}
                  </p>
                </>
              )}
              {notice === "broken" && (
                <>
                  <p class="font-medium">
                    {t(
                      "data.noticeBroken@@The game data could not be read completely.",
                    )}
                  </p>
                  <p>
                    {t(
                      "data.noticeBrokenText@@There is no earlier version to fall back to. Parts of the calculator may not work.",
                    )}
                  </p>
                </>
              )}
            </div>
            {notice === "failed-update" && (
              <Button
                size="sm"
                look="outline"
                class="h-7 shrink-0 gap-1.5 px-2.5 text-xs"
                disabled={busy}
                onClick$={onRetry$}
              >
                <LuRefreshCw class="size-3.5" />
                {t("data.retry@@Try again")}
              </Button>
            )}
          </div>
          {notice !== "older-selected" && (
            <details class="group pl-7">
              <summary class="flex cursor-pointer items-center gap-1.5 text-xs font-medium select-none">
                <LuChevronRight class="size-3.5 transition-transform group-open:rotate-90" />
                {t("data.details@@Details")}
              </summary>
              <div class="flex flex-col gap-2 pt-2 text-xs">
                <p>
                  {t(
                    "data.reportAsk@@Please report this problem so that it can be fixed: copy the details and send them to the project, with the game version.",
                  )}
                </p>
                {criticalCount > 0 && (
                  <div>
                    <p class="font-medium">
                      {t("data.detailsCritical@@Critical ({{n}})", {
                        n: criticalCount,
                      })}
                    </p>
                    <ul class="list-disc pl-5">
                      {view.critical.map((i, k) => (
                        <li key={k} class="break-words">
                          {i.target ? <code>{i.target}</code> : null}
                          {i.target ? ": " : ""}
                          {i.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {warningCount > 0 && (
                  <div>
                    <p class="font-medium">
                      {t("data.detailsWarnings@@Warnings ({{n}})", {
                        n: warningCount,
                      })}
                    </p>
                    <ul class="list-disc pl-5">
                      {view.warnings.map((i, k) => (
                        <li key={k} class="break-words">
                          {i.target ? <code>{i.target}</code> : null}
                          {i.target ? ": " : ""}
                          {i.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {view.failedFiles.length > 0 && (
                  <div>
                    <p class="font-medium">
                      {t("data.detailsFiles@@Unreadable files ({{n}})", {
                        n: fileCount,
                      })}
                    </p>
                    <ul class="list-disc pl-5">
                      {view.failedFiles.slice(0, 15).map(([k, e]) => (
                        <li key={k} class="break-words">
                          <code>{k}</code>: {e}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!hasDetails && <p>{t("data.detailsNone@@No details.")}</p>}
                <div>
                  <Button
                    size="sm"
                    look="outline"
                    class="h-7 gap-1.5 px-2.5 text-xs"
                    onClick$={() => {
                      void navigator.clipboard?.writeText(view.report);
                    }}
                  >
                    <LuCopy class="size-3.5" />
                    {t("data.copyReport@@Copy details")}
                  </Button>
                </div>
              </div>
            </details>
          )}
        </div>
      )}

      {active && (
        <div class="flex flex-col gap-2">
          <div class="bg-border grid grid-cols-2 gap-px overflow-hidden rounded-md border">
            {card(
              inUse
                ? t("data.activeVersion@@Active version (in use)")
                : t("data.activeVersionIdle@@Active version (not in use)"),
              active,
              "active",
            )}
            {previous ? (
              card(
                t("data.previousVersion@@Previous version"),
                previous,
                "previous",
              )
            ) : (
              <div class="bg-background flex flex-col gap-1 px-3 py-2">
                <span class="text-muted-foreground text-xs">
                  {t("data.previousVersion@@Previous version")}
                </span>
                <span class="text-muted-foreground text-xs text-pretty">
                  {t(
                    "data.noPrevious@@None yet. After the next game update, the current version is kept here as a fallback.",
                  )}
                </span>
              </div>
            )}
          </div>
          <div class="flex flex-wrap items-center gap-2">
            {previous && (
              <>
                <Button
                  size="sm"
                  look="outline"
                  class="h-8 gap-1.5 px-3 text-xs"
                  disabled={busy}
                  onClick$={onSwitch$}
                >
                  <LuArrowLeftRight class="size-3.5" />
                  {view.previousIsNewer
                    ? t("data.switchNewer@@Switch to the newer version")
                    : t("data.switchPrevious@@Switch to the previous version")}
                </Button>
                <Button
                  size="sm"
                  look="ghost"
                  class="text-muted-foreground h-8 gap-1.5 px-3 text-xs"
                  disabled={busy}
                  onClick$={onDrop$}
                >
                  <LuTrash2 class="size-3.5" />
                  {t("data.dropPrevious@@Delete previous version")}
                </Button>
              </>
            )}
            <span class="text-muted-foreground ml-auto flex items-center gap-1.5 text-xs tabular-nums">
              <LuHardDrive class="size-3.5" />
              {t("data.storageUse@@Stored versions: {{mb}} MB", {
                mb: totalMb,
              })}
              {storage &&
                t(
                  "data.storageBrowser@@ · browser storage {{used}} of {{quota}} MB",
                  {
                    used: usedMb,
                    quota: quotaMb,
                  },
                )}
            </span>
          </div>
        </div>
      )}
    </div>
  );
});
