import { component$ } from "@builder.io/qwik";
import { Link } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import { LuAlertTriangle } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatDate, useSpeakLocale } from "qwik-speak";
import type { SourceNotice } from "../../lib/source-choice";
import type { NoticeKind } from "../../lib/versions";
import { routePath } from "../../speak-config";
import { buttonVariants } from "../ui";

/**
 * The data version in use and why a notice is shown (see versions.ts noticeOf and
 * source-choice.ts: own data or the site's snapshot).
 */
export interface DataNoticeInfo {
  kind: NoticeKind | SourceNotice;
  /** Game version and reading date of the data version in use. */
  svn: number | null;
  date: string;
  /** Game version of the other source (the own data or the snapshot), for the source notices. */
  otherSvn?: number | null;
}

/**
 * A quiet notice for the calculator: the app works with a fallback data version, or parts of the
 * game data could not be read. Points to the data page, where the version can be switched.
 * Texts: asset "datastatus".
 *
 * kind "unreadable": loaders failed (`parts`); "unusable": the data has no weapons (`detail`).
 */
export const DataNotice = component$<{
  kind: NoticeKind | SourceNotice | "unreadable" | "unusable";
  notice: DataNoticeInfo | null;
  parts?: string[];
  detail?: string;
}>(({ kind, notice, parts = [] }) => {
  const t = inlineTranslate();
  const fd = useFormatDate();
  const locale = useSpeakLocale();
  const dataPath = routePath(locale.lang, "/data/");

  const svn = notice?.svn ?? "?";
  const otherSvn = notice?.otherSvn ?? "?";
  const date = notice ? fd(notice.date, { dateStyle: "medium" }) : "";
  const partNames: Record<string, string> = {
    mods: t("datastatus.partMods@@mods"),
    armor: t("datastatus.partArmor@@armor"),
    cradle: t("datastatus.partCradle@@cradle overrides"),
    keywords: t("datastatus.partKeywords@@keywords"),
  };
  const partList = parts.map((p) => partNames[p] ?? p).join(", ");

  return (
    <div
      role="status"
      class={cn(
        "flex items-start gap-3 rounded-lg border px-4 py-2.5 text-sm",
        "border-amber-500/40 bg-amber-500/10 text-amber-100",
      )}
    >
      <LuAlertTriangle class="mt-0.5 size-4 shrink-0 text-amber-300" />
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        {kind === "unusable" && (
          <p>
            {t(
              "datastatus.unusable@@The game data in this browser cannot be used by the calculator.",
            )}
          </p>
        )}
        {kind === "unreadable" && (
          <p>
            {t(
              "datastatus.unreadable@@Part of the game data could not be read ({{parts}}). The calculator works only in part.",
              { parts: partList },
            )}
          </p>
        )}
        {kind === "failed-update" && (
          <p>
            {t(
              "datastatus.failedUpdate@@The latest game update could not be read completely. The calculator uses version {{svn}} from {{date}}.",
              { svn: svn, date: date },
            )}
          </p>
        )}
        {kind === "older-selected" && (
          <p>
            {t(
              "datastatus.older@@The calculator uses an older data version ({{svn}} from {{date}}), not the newest one.",
              { svn: svn, date: date },
            )}
          </p>
        )}
        {kind === "snapshot-newer" && (
          <p>
            {t(
              "datastatus.snapshotNewer@@The game data built into this site (version {{svn}}) is newer than your game data (version {{own}}). The calculator uses the data of the site.",
              { svn: svn, own: otherSvn },
            )}
          </p>
        )}
        {kind === "own-older-chosen" && (
          <p>
            {t(
              "datastatus.ownOlderChosen@@The calculator uses your game data (version {{svn}}), as you chose. The game data built into this site (version {{site}}) is newer.",
              { svn: svn, site: otherSvn },
            )}
          </p>
        )}
        {kind === "snapshot-older-chosen" && (
          <p>
            {t(
              "datastatus.snapshotOlderChosen@@The calculator uses the game data built into this site (version {{svn}}), as you chose. Your game data (version {{own}}) is newer.",
              { svn: svn, own: otherSvn },
            )}
          </p>
        )}
        {kind === "broken" && (
          <p>
            {t(
              "datastatus.broken@@The stored game data is incomplete. Parts of the calculator may not work.",
            )}
          </p>
        )}
        {(kind === "unreadable" || kind === "unusable") && notice && (
          <p class="text-xs text-amber-100/80">
            {t(
              "datastatus.usingVersion@@Data version in use: {{svn}} from {{date}}.",
              { svn: svn, date: date },
            )}
          </p>
        )}
      </div>
      <Link
        href={dataPath}
        class={cn(
          buttonVariants({ size: "sm", look: "outline" }),
          "h-7 shrink-0 px-2.5 text-xs",
        )}
      >
        {t("datastatus.toData@@Game data and versions")}
      </Link>
    </div>
  );
});
