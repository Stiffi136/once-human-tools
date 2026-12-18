import {
  $,
  component$,
  noSerialize,
  useSignal,
  useVisibleTask$,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { Link } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import {
  LuArrowLeftRight,
  LuArrowRight,
  LuCheck,
  LuChevronRight,
  LuFolderOpen,
  LuFolderSearch,
  LuHardDrive,
  LuPackage,
  LuRefreshCw,
  LuTrash2,
} from "@qwikest/icons/lucide";
import {
  inlineTranslate,
  useFormatDate,
  useFormatNumber,
  useSpeakLocale,
} from "qwik-speak";
import { APP_BUILD } from "../../lib/app-build";
import {
  contentFingerprint,
  resArchives,
  type Progress as ExtractProgress,
} from "../../lib/extract";
import type { TestOptions } from "../../lib/extract.worker";
import { resetDataCache } from "../../lib/data";
import { activeData, chooseOrigin } from "../../lib/data-source";
import type { DataOrigin } from "../../lib/source-choice";
import {
  filesFromHandle,
  filesFromInput,
  hasDirectoryPicker,
  pickWithHandle,
  requestAccess,
  savedHandle,
  type GameFiles,
} from "../../lib/folder";
import {
  deletePreviousVersion,
  runExtraction,
  RunError,
  switchDataVersion,
} from "../../lib/run-extract";
import {
  isIncremental,
  readingPosition,
  readingSteps,
} from "../../lib/read-progress";
import { updateAction } from "../../lib/versions";
import { routes } from "../../site-routes";
import { EmptyState } from "../common/empty-state";
import { Section } from "../common/section";
import { Alert, Button, Progress, Skeleton, buttonVariants } from "../ui";
import * as store from "../../lib/store";
import { clearAll, loadVersions, type StoredMeta } from "../../lib/store";
import { sourceView, type SourceView } from "./source-view";
import { VersionsPanel, type StorageUse } from "./versions-panel";
import { versionsView, type VersionsView } from "./versions-view";

const WINDOWS_PATH = String.raw`C:\Program Files (x86)\Steam\steamapps\common\Once Human`;
const LINUX_PATH = "~/.local/share/Steam/steamapps/common/Once Human";

/** How the last reading went (plain numbers for the status line). */
interface ReadInfo {
  mode: "full" | "incremental";
  seconds: number;
  changed: number;
  added: number;
  removed: number;
  fromSnapshot: number;
  unpacked: number;
  /** A full reading although the site has a snapshot: the reason ("asked", "exe" …), else "". */
  fallback: string;
}

type Status =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "current" }
  | { kind: "done"; tables: number; read: ReadInfo }
  | { kind: "rejected" }
  | { kind: "failed-known" }
  | { kind: "switched" }
  | { kind: "source-switched" }
  | { kind: "cleared" }
  | { kind: "ask-rescan" }
  | { kind: "missing-files" }
  | { kind: "no-permission" }
  | { kind: "error"; message: string };

export const DataPanel = component$<{ meta: Signal<StoredMeta | null> }>(
  ({ meta }) => {
    const t = inlineTranslate();
    const fd = useFormatDate();
    const fn = useFormatNumber();
    const locale = useSpeakLocale();
    const calcPath = routes.calculator(locale.lang);

    const status = useSignal<Status>({ kind: "loading" });
    const progress = useSignal<ExtractProgress | null>(null);
    const picker = useSignal<boolean | null>(null); // directory picker available (Chrome/Edge)
    const handle = useSignal<NoSerialize<FileSystemDirectoryHandle>>();
    const inputRef = useSignal<HTMLInputElement>();
    const versions = useSignal<VersionsView | null>(null);
    const source = useSignal<SourceView | null>(null);
    const storage = useSignal<StorageUse | null>(null);
    const forceNext = useSignal(false); // the next reading ignores the fingerprints (Try again)
    const fullNext = useSignal(false); // the next reading unpacks everything (not incremental)
    const incremental = useSignal(false); // the reading in progress is incremental

    /** Read the stored versions and decide the data in use again (after reading, switching, deleting). */
    const refresh = $(async () => {
      resetDataCache();
      const a = await activeData();
      meta.value = a.meta ?? null;
      source.value = sourceView(a);
      versions.value = a.own?.active ? versionsView(a.own) : null;
      try {
        const e = await navigator.storage?.estimate?.();
        storage.value =
          e?.usage !== undefined && e.quota !== undefined
            ? { used: e.usage, quota: e.quota }
            : null;
      } catch {
        storage.value = null;
      }
    });

    const run = $(
      async (files: GameFiles, force = false, test?: TestOptions) => {
        if (!files["script.npk"] || !files["ONCE_HUMAN.exe"]) {
          status.value = { kind: "missing-files" };
          return;
        }
        force = force || forceNext.value;
        forceNext.value = false;
        const full = fullNext.value;
        fullNext.value = false;
        // known game files (active or previous version), or an update that failed already
        const stored = await loadVersions();
        const action = updateAction(
          stored.state,
          { active: stored.active, previous: stored.previous },
          await contentFingerprint((p) => files[p] ?? null, resArchives(files)),
          APP_BUILD,
          force,
        );
        if (action !== "read") {
          status.value = {
            kind: action === "current" ? "current" : "failed-known",
          };
          return;
        }
        progress.value = { step: "exe", done: 0 };
        incremental.value = false;
        const t0 = Date.now();
        try {
          const result = await runExtraction(
            files,
            (p) => {
              incremental.value = isIncremental(incremental.value, p.step);
              progress.value = { step: p.step, done: p.done };
            },
            test,
            full ? "full" : "auto",
          );
          await refresh();
          const inc = result.meta.incremental;
          const read: ReadInfo = {
            mode: result.meta.mode === "incremental" ? "incremental" : "full",
            seconds: (Date.now() - t0) / 1000,
            changed: inc ? inc.changed : 0,
            added: inc ? inc.added : 0,
            removed: inc ? inc.removed : 0,
            fromSnapshot: inc ? inc.fromSnapshot : 0,
            unpacked: inc ? inc.unpacked : 0,
            fallback: result.meta.fallback ?? "",
          };
          status.value =
            result.outcome === "rejected"
              ? { kind: "rejected" }
              : { kind: "done", tables: result.meta.tables, read };
        } catch (e) {
          const code = e instanceof RunError ? e.code : undefined;
          status.value = code?.startsWith("missing")
            ? { kind: "missing-files" }
            : { kind: "error", message: String((e as Error).message) };
        } finally {
          progress.value = null;
        }
      },
    );

    // eslint-disable-next-line qwik/no-use-visible-task -- browser-only APIs (IndexedDB, File System Access)
    useVisibleTask$(async () => {
      picker.value = hasDirectoryPicker();
      // test hook for automated browser tests: ?devtest exposes run() for File objects
      // (test is for broken data: { corrupt: [table keys], remove: [table keys] }; the store
      // functions are for the checks of the database layer)
      if (new URLSearchParams(location.search).has("devtest")) {
        const w = window as unknown as Record<string, unknown>;
        w.__ohRun = (
          files: GameFiles,
          test?: TestOptions,
          force = false,
          full = false,
        ) => {
          fullNext.value = full;
          return run(files, force, test);
        };
        w.__ohStore = store;
      }
      await refresh();
      const hasOwn = !!source.value?.hasOwn;
      status.value = hasOwn ? { kind: "current" } : { kind: "empty" };
      const saved = await savedHandle().catch(() => null);
      if (!saved) return;
      handle.value = noSerialize(saved.handle);
      if (saved.state === "granted")
        await run(await filesFromHandle(saved.handle)); // check for a game update
      else if (hasOwn) status.value = { kind: "ask-rescan" };
    });

    const pick = $(async () => {
      if (progress.value) return;
      if (!picker.value) {
        const el = inputRef.value;
        if (!el) return;
        // set here, not as a JSX attribute: a client-side re-render drops the attribute
        el.webkitdirectory = true;
        el.click();
        return;
      }
      try {
        const h = await pickWithHandle();
        handle.value = noSerialize(h);
        await run(await filesFromHandle(h));
      } catch (e) {
        if ((e as Error).name !== "AbortError")
          status.value = {
            kind: "error",
            message: String((e as Error).message),
          };
      }
    });

    const rescan = $(async () => {
      const h = handle.value;
      if (progress.value || !h) return;
      if (!(await requestAccess(h))) {
        status.value = { kind: "no-permission" };
        return;
      }
      await run(await filesFromHandle(h));
    });

    const clear = $(async () => {
      const t = inlineTranslate(); // a function cannot be captured by a QRL
      if (
        progress.value ||
        !confirm(
          t("data.confirmClear@@Delete all game data from this browser?"),
        )
      )
        return;
      await clearAll();
      handle.value = undefined;
      await refresh(); // the snapshot of the site, if there is one
      status.value = { kind: "cleared" };
    });

    /** Use the own data or the snapshot of the site (against the rule "the newer one"). */
    const pickSource = $(async (use: DataOrigin) => {
      if (progress.value) return;
      await chooseOrigin(use);
      await refresh();
      status.value = { kind: "source-switched" };
    });

    const switchVersion = $(async () => {
      const t = inlineTranslate();
      const v = versions.value;
      if (progress.value || !v?.previous) return;
      const newer = v.previousIsNewer;
      const svn = v.previous.svn ?? "?";
      const text = newer
        ? t(
            "data.confirmSwitchNewer@@Switch to the newer data version {{svn}}? The app then uses it, and you can switch back.",
            { svn: svn },
          )
        : t(
            "data.confirmSwitchPrevious@@Switch to the previous data version {{svn}}? The app then uses it, and you can switch back.",
            { svn: svn },
          );
      if (!confirm(text)) return;
      await switchDataVersion();
      await refresh();
      status.value = { kind: "switched" };
    });

    const dropPrevious = $(async () => {
      const t = inlineTranslate();
      const v = versions.value;
      if (progress.value || !v?.previous) return;
      const svn = v.previous.svn ?? "?";
      const mb = String(Math.round(v.previous.bytes / 1e6));
      if (
        !confirm(
          t(
            "data.confirmDrop@@Delete the previous data version {{svn}}? This frees about {{mb}} MB and cannot be undone.",
            { svn: svn, mb: mb },
          ),
        )
      )
        return;
      await deletePreviousVersion();
      await refresh();
    });

    const retry = $(async () => {
      forceNext.value = true;
      if (handle.value) await rescan();
      else await pick();
    });

    /** Read the game folder again, everything, without the snapshot of the site. */
    const readAll = $(async () => {
      if (progress.value) return;
      forceNext.value = true;
      fullNext.value = true;
      if (handle.value) await rescan();
      else await pick();
    });

    const s = status.value;
    const m = meta.value;
    const busy = !!progress.value;
    const p = progress.value;
    // plain numbers: derived props would be re-evaluated after progress became null
    const percent = p ? Math.round(Math.min(1, Math.max(0, p.done)) * 100) : 0;
    const step = p ? p.step : null;
    // plain values for the translation params (the inline plugin wants simple expressions)
    const megabytes = m ? fn(Math.round(m.bytes / 1e6)) : "";
    const tableCount = m ? fn(m.tables) : "";
    const errorMessage = s.kind === "error" ? s.message : "";
    const translations = m ? m.translations : 0;
    const failedCount = m ? m.failed.length : 0;
    const doneTables = s.kind === "done" ? s.tables : 0;
    // the last reading: incremental (what came from the site's data) or full (and why)
    const lastRead = s.kind === "done" ? s.read : null;
    const readSeconds = lastRead
      ? fn(lastRead.seconds, { maximumFractionDigits: 1 })
      : "";
    const readChanged = lastRead ? fn(lastRead.changed) : "";
    const readAdded = lastRead ? fn(lastRead.added) : "";
    const readRemoved = lastRead ? fn(lastRead.removed) : "";
    const readFromSite = lastRead ? fn(lastRead.fromSnapshot) : "";
    const readFallback = lastRead ? lastRead.fallback : "";
    const iconCount = m ? fn(m.icons ?? 0) : "";
    const iconsWanted = m ? fn(m.iconsWanted ?? 0) : "";
    const iconMegabytes = m
      ? fn((m.iconBytes ?? 0) / 1e6, { maximumFractionDigits: 1 })
      : "";
    const seconds = m ? fn(m.seconds, { maximumFractionDigits: 1 }) : "";
    // the source of the data in use (own data or the snapshot of the site)
    const src = source.value;
    const fromSite = src?.origin === "snapshot";
    const hasOwn = !!src?.hasOwn;
    const siteReady = src?.snapshot === "ok";
    const sourceNotice = src ? src.notice : null;
    const siteSvn = src?.snapshotSvn ?? "?";
    const siteDate = src?.snapshotDate
      ? fd(src.snapshotDate, { dateStyle: "medium" })
      : "";
    const siteMegabytes = src
      ? fn(src.snapshotBytes / 1e6, { maximumFractionDigits: 1 })
      : "";
    const ownSvn = src?.ownSvn ?? "?";
    const usedSvn = m ? (m.svn ?? "?") : "?";
    const usedDate = m ? fd(m.extractedAt, { dateStyle: "medium" }) : "";
    const siteProblem =
      src?.snapshot === "incompatible"
        ? t(
            "data.siteIncompatible@@The game data built into this site was made for another version of the app and is not used.",
          )
        : src?.snapshot === "error"
          ? t("data.siteError@@The game data of this site could not be loaded.")
          : "";

    // the incremental reading compares the indexes instead of searching the executable
    const STEPS = readingSteps(incremental.value);
    const stepIndex = step ? STEPS.indexOf(step) : -1;
    const pos = p && step ? readingPosition(STEPS, step, p.done) : null;
    const stepNumber = pos ? pos.stepNumber : 0;
    const stepCount = STEPS.length;
    // one bar for the whole run: each step is an equal part
    const overall = pos ? pos.overall : 0;
    const stepLabel: Record<ExtractProgress["step"], string> = {
      index: t(
        "data.stepIndex@@Comparing your game files with the data of this site",
      ),
      exe: t("data.stepExe@@Looking for the dictionary in ONCE_HUMAN.exe"),
      tables: t("data.stepTables@@Unpacking tables"),
      icons: t("data.stepIcons@@Reading weapon and mod icons"),
      check: t("data.stepCheck@@Checking that the calculator can use the data"),
      save: t("data.stepSave@@Saving in the browser"),
    };
    const stepShort: Record<ExtractProgress["step"], string> = {
      index: t("data.shortIndex@@Compare"),
      exe: t("data.shortExe@@Dictionary"),
      tables: t("data.shortTables@@Tables"),
      icons: t("data.shortIcons@@Icons"),
      check: t("data.shortCheck@@Check"),
      save: t("data.shortSave@@Save"),
    };

    const pill = busy
      ? { tone: "busy", text: t("data.pillBusy@@Reading …") }
      : s.kind === "loading"
        ? { tone: "idle", text: t("data.loading@@Loading …") }
        : s.kind === "error" ||
            s.kind === "missing-files" ||
            s.kind === "no-permission"
          ? { tone: "error", text: t("data.pillError@@Not read") }
          : s.kind === "ask-rescan"
            ? { tone: "busy", text: t("data.pillCheck@@Update check needed") }
            : m && sourceNotice && sourceNotice !== "snapshot-newer"
              ? { tone: "warn", text: t("data.pillOlder@@Older version") }
              : m && fromSite
                ? { tone: "ok", text: t("data.pillSite@@Data of this site") }
                : m && versions.value?.notice
                  ? {
                      tone: "warn",
                      text:
                        versions.value.notice === "failed-update"
                          ? t("data.pillFallback@@Fallback version")
                          : versions.value.notice === "older-selected"
                            ? t("data.pillOlder@@Older version")
                            : t("data.pillBroken@@Incomplete data"),
                    }
                  : m
                    ? { tone: "ok", text: t("data.pillOk@@Data ready") }
                    : { tone: "idle", text: t("data.pillNone@@No data") };

    const folderHelp = (
      <div class="text-muted-foreground flex flex-col gap-2 text-sm">
        <p>
          {t(
            "data.whichFolder@@The “Once Human” folder that contains ONCE_HUMAN.exe and script.npk.",
          )}
        </p>
        <ul class="flex list-disc flex-col gap-1 pl-5">
          <li>
            {t(
              "data.whichSteam@@Steam: right-click Once Human → Manage → Browse local files.",
            )}
          </li>
          <li>
            {t("data.whichWindows@@Windows (default):")}{" "}
            <code>{WINDOWS_PATH}</code>
          </li>
          <li>
            {t("data.whichLinux@@Linux (default):")} <code>{LINUX_PATH}</code>.{" "}
            {t(
              "data.whichHidden@@In the file dialog, Ctrl+H shows hidden folders such as .local.",
            )}
          </li>
        </ul>
        {picker.value === true && (
          <p>
            {t(
              "data.hintChrome@@Chrome and Edge remember the folder. After a game update, “Read again” is enough.",
            )}
          </p>
        )}
        {picker.value === false && (
          <p>
            {t(
              "data.hintFirefox@@In this browser (e.g. Firefox), choose the folder again after a game update. If nothing changed, nothing is read again.",
            )}
          </p>
        )}
      </div>
    );

    return (
      <Section
        title={t("data.heading@@Game data")}
        hint={t(
          "app.intro@@Reads the data directly from your game installation. Everything stays in your browser; nothing is uploaded.",
        )}
        contentClass="flex flex-col gap-4"
      >
        <span
          q:slot="actions"
          role="status"
          class={cn(
            "flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
            pill.tone === "ok" && "bg-emerald-500/10 text-emerald-300",
            pill.tone === "busy" && "bg-primary/10 text-primary",
            pill.tone === "error" && "bg-red-500/10 text-red-300",
            pill.tone === "warn" && "bg-amber-500/10 text-amber-300",
            pill.tone === "idle" && "bg-muted text-muted-foreground",
          )}
        >
          <span
            class={cn(
              "size-1.5 rounded-full bg-current",
              pill.tone === "busy" && "animate-pulse",
            )}
          />
          {pill.text}
        </span>

        {s.kind === "loading" && !p && (
          <div class="flex flex-col gap-2" aria-busy="true">
            <Skeleton class="h-14 w-full" />
            <Skeleton class="h-8 w-64" />
          </div>
        )}

        {/* first use: no data yet */}
        {!m && !p && s.kind !== "loading" && (
          <EmptyState
            class="py-6"
            title={
              s.kind === "cleared"
                ? t("data.cleared@@The data was deleted from this browser.")
                : t("data.emptyTitle@@No game data yet")
            }
            text={t(
              "data.emptyText@@Choose your “Once Human” folder. The app reads the game tables and icons from it; this takes a few seconds. Everything stays in your browser.",
            )}
          >
            <span q:slot="icon">
              <LuFolderSearch />
            </span>
            <Button
              size="sm"
              class="h-9 gap-2 px-4"
              disabled={busy}
              onClick$={pick}
            >
              <LuFolderOpen class="size-4" />
              {t("data.pick@@Choose game folder")}
            </Button>
            {siteProblem && (
              <p class="text-muted-foreground text-xs">{siteProblem}</p>
            )}
          </EmptyState>
        )}

        {s.kind === "missing-files" && (
          <Alert.Root look="alert">
            <Alert.Description>
              {t(
                "data.missingFiles@@This folder does not contain script.npk and ONCE_HUMAN.exe. Choose the “Once Human” folder itself (see “Which folder?”).",
              )}
            </Alert.Description>
          </Alert.Root>
        )}
        {s.kind === "no-permission" && (
          <Alert.Root look="alert">
            <Alert.Description>
              {t("data.noPermission@@Access to the folder was not allowed.")}
            </Alert.Description>
          </Alert.Root>
        )}
        {s.kind === "error" && (
          <Alert.Root look="alert">
            <Alert.Description>
              {t("data.error@@Error while reading: {{message}}", {
                message: errorMessage,
              })}
            </Alert.Description>
          </Alert.Root>
        )}

        {/* reading: steps and one progress bar */}
        {p && step && (
          <div class="bg-background flex flex-col gap-3 rounded-md border px-4 py-3">
            <ol class="flex items-center gap-2 text-xs">
              {STEPS.map((x, i) => (
                <li
                  key={x}
                  class={cn(
                    "flex items-center gap-1.5",
                    i > stepIndex && "text-muted-foreground/60",
                    i === stepIndex && "text-foreground font-medium",
                    i < stepIndex && "text-emerald-300",
                  )}
                >
                  <span
                    class={cn(
                      "flex size-5 items-center justify-center rounded-full text-[11px] tabular-nums",
                      i < stepIndex && "bg-emerald-500/15",
                      i === stepIndex && "bg-primary text-primary-foreground",
                      i > stepIndex && "bg-muted",
                    )}
                  >
                    {i < stepIndex ? <LuCheck class="size-3" /> : i + 1}
                  </span>
                  {stepShort[x]}
                  {i < stepCount - 1 && (
                    <span class="bg-border mx-1 h-px w-6" aria-hidden="true" />
                  )}
                </li>
              ))}
            </ol>
            <Progress value={overall} max={100} class="h-2" />
            <span class="text-muted-foreground text-xs tabular-nums">
              {t("data.stepOf@@Step {{n}} of {{m}}:", {
                n: stepNumber,
                m: stepCount,
              })}{" "}
              {stepLabel[step]} … {percent} %
            </span>
          </div>
        )}

        {/* the source of the data in use: own data or the snapshot of the site */}
        {m && src && (
          <div
            class="bg-background flex flex-col gap-2 rounded-md border px-4 py-3"
            data-source={fromSite ? "snapshot" : "own"}
          >
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span
                class={cn(
                  "flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
                  fromSite
                    ? "bg-sky-500/10 text-sky-300"
                    : "bg-emerald-500/10 text-emerald-300",
                )}
              >
                {fromSite ? (
                  <LuPackage class="size-3.5" />
                ) : (
                  <LuHardDrive class="size-3.5" />
                )}
                {fromSite
                  ? t("data.sourceSite@@Game data of this site")
                  : t("data.sourceOwn@@Your game data")}
              </span>
              <span class="text-sm tabular-nums">
                {t("data.sourceLine@@In use: version {{svn}} from {{date}}", {
                  svn: usedSvn,
                  date: usedDate,
                })}
              </span>
              {hasOwn && siteReady && (
                <Button
                  size="sm"
                  look="outline"
                  class="ml-auto h-7 gap-1.5 px-2.5 text-xs"
                  disabled={busy}
                  onClick$={() => pickSource(fromSite ? "own" : "snapshot")}
                >
                  <LuArrowLeftRight class="size-3.5" />
                  {fromSite
                    ? t("data.useOwn@@Use my game data ({{svn}})", {
                        svn: ownSvn,
                      })
                    : t("data.useSite@@Use the data of this site ({{svn}})", {
                        svn: siteSvn,
                      })}
                </Button>
              )}
            </div>
            <p
              class={cn(
                "text-xs text-pretty",
                sourceNotice ? "text-amber-200" : "text-muted-foreground",
              )}
            >
              {fromSite &&
                !hasOwn &&
                t(
                  "data.siteExplain@@This site comes with the game data of version {{svn}} ({{date}}, {{mb}} MB): the calculator and the knowledge base work without your game folder. After a game update, read your own game data to get the newest values; the app then uses the newer version.",
                  { svn: siteSvn, date: siteDate, mb: siteMegabytes },
                )}
              {sourceNotice === "snapshot-newer" &&
                t(
                  "data.siteNewer@@The game data of this site (version {{svn}}) is newer than your game data (version {{own}}), so the app uses it. You can switch to your data.",
                  { svn: siteSvn, own: ownSvn },
                )}
              {sourceNotice === "own-older-chosen" &&
                t(
                  "data.ownOlderChosen@@You chose your game data (version {{own}}). The game data of this site (version {{svn}}) is newer.",
                  { svn: siteSvn, own: ownSvn },
                )}
              {sourceNotice === "snapshot-older-chosen" &&
                t(
                  "data.siteOlderChosen@@You chose the game data of this site (version {{svn}}). Your game data (version {{own}}) is newer.",
                  { svn: siteSvn, own: ownSvn },
                )}
              {!fromSite &&
                siteReady &&
                !sourceNotice &&
                t(
                  "data.siteAlso@@This site also comes with game data (version {{svn}}, {{date}}). Your data is the same version or newer, so the app uses yours.",
                  { svn: siteSvn, date: siteDate },
                )}
              {siteProblem && <span class="block">{siteProblem}</span>}
            </p>
            {fromSite && !hasOwn && (
              <div>
                <Button
                  size="sm"
                  class="h-8 gap-1.5 px-3 text-xs"
                  disabled={busy}
                  onClick$={pick}
                >
                  <LuFolderOpen class="size-3.5" />
                  {t("data.pickOwn@@Read my own game data")}
                </Button>
              </div>
            )}
          </div>
        )}

        {m && (
          <>
            <dl class="bg-border grid grid-cols-4 gap-px overflow-hidden rounded-md border">
              <div class="bg-background flex flex-col gap-0.5 px-3 py-2">
                <dt class="text-muted-foreground text-xs">
                  {t("data.version@@Game version")}
                </dt>
                <dd class="text-sm font-medium break-all tabular-nums">
                  {m.svn ?? "?"}
                </dd>
                <dd class="text-muted-foreground text-xs break-all">
                  {m.packageType ?? "?"}
                </dd>
              </div>
              <div class="bg-background flex flex-col gap-0.5 px-3 py-2">
                <dt class="text-muted-foreground text-xs">
                  {fromSite ? t("data.madeAt@@Made") : t("data.readAt@@Read")}
                </dt>
                <dd class="text-sm font-medium">
                  {fd(m.extractedAt, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </dd>
                {!fromSite && (
                  <dd class="text-muted-foreground text-xs tabular-nums">
                    {t("data.duration@@in {{s}} s", { s: seconds })}
                  </dd>
                )}
              </div>
              <div class="bg-background flex flex-col gap-0.5 px-3 py-2">
                <dt class="text-muted-foreground text-xs">
                  {t("data.tables@@Tables")}
                </dt>
                <dd class="text-sm font-medium tabular-nums">{tableCount}</dd>
                <dd class="text-muted-foreground text-xs tabular-nums">
                  {t(
                    "data.tablesMore@@+ {{translations}} translation files, {{mb}} MB",
                    { translations: translations, mb: megabytes },
                  )}
                </dd>
                {!fromSite && m.mode === "incremental" && (
                  <dd class="text-muted-foreground text-xs text-pretty">
                    {t(
                      "data.tablesIncremental@@Read incrementally: the tables the app uses and the changed ones.",
                    )}
                  </dd>
                )}
              </div>
              <div class="bg-background flex flex-col gap-0.5 px-3 py-2">
                <dt class="text-muted-foreground text-xs">
                  {t("data.icons@@Icons")}
                </dt>
                {(m.icons ?? 0) > 0 ? (
                  <>
                    <dd class="text-sm font-medium tabular-nums">
                      {t("data.iconsOf@@{{n}} of {{wanted}}", {
                        n: iconCount,
                        wanted: iconsWanted,
                      })}
                    </dd>
                    <dd class="text-muted-foreground text-xs tabular-nums">
                      {t("data.iconsSize@@weapons, mods, armor · {{mb}} MB", {
                        mb: iconMegabytes,
                      })}
                    </dd>
                  </>
                ) : (
                  <dd class="text-xs text-pretty text-amber-300">
                    {fromSite
                      ? t(
                          "data.iconsSiteNone@@None: the game data of this site has no icons, so the app shows no pictures.",
                        )
                      : (m.resArchives ?? 0) > 0
                        ? t("data.iconsNone@@None of the icons was found.")
                        : t(
                            "data.iconsNoRes@@None: the folder has no resource archives (res_normal_pack_N.npk), so the app shows no pictures.",
                          )}
                  </dd>
                )}
              </div>
            </dl>
            {versions.value && hasOwn && (
              <VersionsPanel
                view={versions.value}
                storage={storage.value}
                busy={busy}
                inUse={!fromSite}
                onSwitch$={switchVersion}
                onDrop$={dropPrevious}
                onRetry$={retry}
              />
            )}
            {m.failed.length > 0 && (
              <p class="text-alert text-xs">
                {t("data.failed@@Errors")}:{" "}
                {t("data.failedFiles@@{{n}} files", { n: failedCount })}
              </p>
            )}
            {!p && (
              <p class="text-muted-foreground text-xs">
                {lastRead?.mode === "incremental" &&
                  t(
                    "data.doneIncremental@@Done in {{s}} s. Compared with the data of this site: {{changed}} changed, {{added}} new and {{removed}} removed entries; {{same}} parts were taken from the data of this site.",
                    {
                      s: readSeconds,
                      changed: readChanged,
                      added: readAdded,
                      removed: readRemoved,
                      same: readFromSite,
                    },
                  )}
                {lastRead?.mode === "full" &&
                  t("data.doneFull@@Done in {{s}} s: {{n}} tables read.", {
                    s: readSeconds,
                    n: doneTables,
                  })}
                {lastRead?.mode === "full" &&
                  readFallback &&
                  readFallback !== "asked" && (
                    <span class="block">
                      {readFallback === "exe"
                        ? t(
                            "data.fallbackExe@@Read completely: your ONCE_HUMAN.exe differs from the one of the data of this site.",
                          )
                        : readFallback === "extract-schema" ||
                            readFallback === "no-sources"
                          ? t(
                              "data.fallbackSchema@@Read completely: the data of this site was made by another version of the app.",
                            )
                          : t(
                              "data.fallbackOther@@Read completely: the data of this site could not be used for a quicker reading.",
                            )}
                    </span>
                  )}
                {s.kind === "current" &&
                  t("data.current@@The data is up to date.")}
                {s.kind === "rejected" &&
                  t(
                    "data.rejected@@The game update was not taken over: the app keeps the version above.",
                  )}
                {s.kind === "failed-known" &&
                  t(
                    "data.failedKnown@@This game update was read before and could not be read completely. It is tried again when the app is updated, or with “Try again”.",
                  )}
                {s.kind === "switched" &&
                  t(
                    "data.switched@@Switched. The calculator now uses this version.",
                  )}
                {s.kind === "source-switched" &&
                  t(
                    "data.sourceSwitched@@Switched. The calculator and the knowledge base now use this data.",
                  )}
                {s.kind === "cleared" &&
                  t(
                    "data.clearedSite@@Your game data was deleted from this browser. The app now uses the game data of this site.",
                  )}
                {s.kind === "ask-rescan" &&
                  t(
                    "data.askRescan@@Click “Read again” to check for a game update.",
                  )}
              </p>
            )}
          </>
        )}

        {m && (
          <div class="flex flex-wrap items-center gap-2">
            {hasOwn && (
              <Button
                size="sm"
                look="outline"
                class="h-8 gap-1.5 px-3 text-xs"
                disabled={busy}
                onClick$={pick}
              >
                <LuFolderOpen class="size-3.5" />
                {t("data.pickOther@@Choose another folder")}
              </Button>
            )}
            {handle.value && (
              <Button
                size="sm"
                look={s.kind === "ask-rescan" ? "primary" : "outline"}
                class="h-8 gap-1.5 px-3 text-xs"
                disabled={busy}
                onClick$={rescan}
              >
                <LuRefreshCw class="size-3.5" />
                {t("data.rescan@@Read again")}
              </Button>
            )}
            {hasOwn && (
              <Button
                size="sm"
                look="ghost"
                class="text-muted-foreground h-8 gap-1.5 px-3 text-xs"
                disabled={busy}
                onClick$={readAll}
                title={t(
                  "data.readAllHint@@Unpacks every table of your game files, without comparing them with the data of this site (slower).",
                )}
              >
                <LuRefreshCw class="size-3.5" />
                {t("data.readAll@@Read everything again")}
              </Button>
            )}
            {hasOwn && (
              <Button
                size="sm"
                look="ghost"
                class="text-muted-foreground h-8 gap-1.5 px-3 text-xs"
                disabled={busy}
                onClick$={clear}
              >
                <LuTrash2 class="size-3.5" />
                {t("data.clear@@Delete data")}
              </Button>
            )}
            <Link
              href={calcPath}
              class={cn(
                buttonVariants({
                  size: "sm",
                  look: busy || s.kind === "ask-rescan" ? "outline" : "primary",
                }),
                "ml-auto h-8 gap-1.5 px-3 text-xs",
              )}
            >
              {t("data.toCalculator@@Open the calculator")}
              <LuArrowRight class="size-3.5" />
            </Link>
          </div>
        )}

        <input
          type="file"
          hidden
          ref={inputRef}
          onChange$={async (_, el) => {
            const files = filesFromInput(el.files ?? []);
            el.value = "";
            await run(files);
          }}
        />

        {m ? (
          <details class="group">
            <summary class="text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-1.5 text-xs font-medium select-none">
              <LuChevronRight class="size-3.5 transition-transform group-open:rotate-90" />
              {t("data.which@@Which folder?")}
            </summary>
            <div class="pt-2 pl-5">{folderHelp}</div>
          </details>
        ) : (
          s.kind !== "loading" && (
            <div class="bg-background/60 flex flex-col gap-2 rounded-md border px-4 py-3">
              <h3 class="text-sm font-medium">
                {t("data.which@@Which folder?")}
              </h3>
              {folderHelp}
            </div>
          )
        )}
      </Section>
    );
  },
);
