import {
  $,
  component$,
  noSerialize,
  useSignal,
  useVisibleTask$,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { inlineTranslate, useFormatDate, useFormatNumber } from "qwik-speak";
import {
  fingerprint,
  resArchives,
  type Progress as ExtractProgress,
} from "../../lib/extract";
import {
  filesFromHandle,
  filesFromInput,
  hasDirectoryPicker,
  pickWithHandle,
  requestAccess,
  savedHandle,
  type GameFiles,
} from "../../lib/folder";
import { runExtraction, RunError } from "../../lib/run-extract";
import { Alert, Button, Card, Progress } from "../ui";
import { clearAll, loadMeta, type StoredMeta } from "../../lib/store";

const WINDOWS_PATH = String.raw`C:\Program Files (x86)\Steam\steamapps\common\Once Human`;
const LINUX_PATH = "~/.local/share/Steam/steamapps/common/Once Human";

type Status =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "current" }
  | { kind: "done"; tables: number }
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

    const status = useSignal<Status>({ kind: "loading" });
    const progress = useSignal<ExtractProgress | null>(null);
    const picker = useSignal<boolean | null>(null); // directory picker available (Chrome/Edge)
    const handle = useSignal<NoSerialize<FileSystemDirectoryHandle>>();
    const inputRef = useSignal<HTMLInputElement>();

    const run = $(async (files: GameFiles, force = false) => {
      if (!files["script.npk"] || !files["ONCE_HUMAN.exe"]) {
        status.value = { kind: "missing-files" };
        return;
      }
      if (
        !force &&
        meta.value &&
        meta.value.fingerprint ===
          fingerprint((p) => files[p] ?? null, resArchives(files))
      ) {
        status.value = { kind: "current" };
        return;
      }
      progress.value = { step: "exe", done: 0 };
      try {
        const result = await runExtraction(
          files,
          (p) => (progress.value = { step: p.step, done: p.done }),
        );
        meta.value = (await loadMeta()) ?? null;
        status.value = { kind: "done", tables: result.tables };
      } catch (e) {
        const code = e instanceof RunError ? e.code : undefined;
        status.value = code?.startsWith("missing")
          ? { kind: "missing-files" }
          : { kind: "error", message: String((e as Error).message) };
      } finally {
        progress.value = null;
      }
    });

    // eslint-disable-next-line qwik/no-use-visible-task -- browser-only APIs (IndexedDB, File System Access)
    useVisibleTask$(async () => {
      picker.value = hasDirectoryPicker();
      // test hook for automated browser tests: ?devtest exposes run() for File objects
      if (new URLSearchParams(location.search).has("devtest")) {
        (window as unknown as { __ohRun: unknown }).__ohRun = (
          files: GameFiles,
        ) => run(files);
      }
      meta.value = (await loadMeta()) ?? null;
      status.value = meta.value ? { kind: "current" } : { kind: "empty" };
      const saved = await savedHandle().catch(() => null);
      if (!saved) return;
      handle.value = noSerialize(saved.handle);
      if (saved.state === "granted")
        await run(await filesFromHandle(saved.handle)); // check for a game update
      else if (meta.value) status.value = { kind: "ask-rescan" };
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
      meta.value = null;
      handle.value = undefined;
      status.value = { kind: "cleared" };
    });

    const s = status.value;
    const m = meta.value;
    const busy = !!progress.value;
    const p = progress.value;
    // plain numbers: derived props would be re-evaluated after progress became null
    const percent = p ? Math.round(p.done * 100) : 0;
    const step = p ? p.step : null;
    // plain values for the translation params (the inline plugin wants simple expressions)
    const megabytes = m ? fn(Math.round(m.bytes / 1e6)) : "";
    const tableCount = m ? fn(m.tables) : "";
    const iconCount = m ? fn(m.icons ?? 0) : "";
    const iconsWanted = m ? fn(m.iconsWanted ?? 0) : "";
    const iconMegabytes = m
      ? fn((m.iconBytes ?? 0) / 1e6, { maximumFractionDigits: 1 })
      : "";
    const seconds = m ? fn(m.seconds, { maximumFractionDigits: 1 }) : "";

    return (
      <Card.Root>
        <Card.Header>
          <Card.Title class="text-lg">
            {t("data.heading@@Game data")}
          </Card.Title>
          <Card.Description>
            {t(
              "app.intro@@Reads the data directly from your game installation. Everything stays in your browser; nothing is uploaded.",
            )}
          </Card.Description>
        </Card.Header>
        <Card.Content class="flex flex-col gap-4">
          {s.kind === "loading" && (
            <p class="text-muted-foreground">{t("data.loading@@Loading …")}</p>
          )}
          {s.kind === "empty" && (
            <p>{t("data.empty@@No data yet. Choose your game folder.")}</p>
          )}
          {s.kind === "current" && m && (
            <p class="text-success">
              {t("data.current@@The data is up to date.")}
            </p>
          )}
          {s.kind === "done" && (
            <p class="text-success">
              {t("data.done@@Done: {{n}} tables read.", { n: s.tables })}
            </p>
          )}
          {s.kind === "cleared" && (
            <p>{t("data.cleared@@The data was deleted from this browser.")}</p>
          )}
          {s.kind === "ask-rescan" && (
            <p>
              {t(
                "data.askRescan@@Click “Read again” to check for a game update.",
              )}
            </p>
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
                  message: s.message,
                })}
              </Alert.Description>
            </Alert.Root>
          )}

          {m && (
            <dl class="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
              <dt class="text-muted-foreground">
                {t("data.version@@Game version")}
              </dt>
              <dd class="break-all">
                {m.svn ?? "?"} ({m.packageType ?? "?"})
              </dd>
              <dt class="text-muted-foreground">{t("data.readAt@@Read")}</dt>
              <dd>
                {fd(m.extractedAt, { dateStyle: "medium", timeStyle: "short" })}{" "}
                · {t("data.seconds@@{{s}} s", { s: seconds })}
              </dd>
              <dt class="text-muted-foreground">{t("data.tables@@Tables")}</dt>
              <dd>
                {t(
                  "data.tablesInfo@@{{tables}} (+ {{translations}} translation files, {{mb}} MB)",
                  {
                    tables: tableCount,
                    translations: m.translations,
                    mb: megabytes,
                  },
                )}
              </dd>
              <dt class="text-muted-foreground">{t("data.icons@@Icons")}</dt>
              <dd class={(m.icons ?? 0) > 0 ? "" : "text-alert"}>
                {(m.icons ?? 0) > 0
                  ? t(
                      "data.iconsInfo@@{{n}} of {{wanted}} weapon and mod icons, {{mb}} MB",
                      { n: iconCount, wanted: iconsWanted, mb: iconMegabytes },
                    )
                  : (m.resArchives ?? 0) > 0
                    ? t("data.iconsNone@@None of the icons was found.")
                    : t(
                        "data.iconsNoRes@@None: the folder has no resource archives (res_normal_pack_N.npk), so the app shows no pictures.",
                      )}
              </dd>
              {m.failed.length > 0 && (
                <>
                  <dt class="text-muted-foreground">
                    {t("data.failed@@Errors")}
                  </dt>
                  <dd class="text-alert">
                    {t("data.failedFiles@@{{n}} files", { n: m.failed.length })}
                  </dd>
                </>
              )}
            </dl>
          )}

          {p && (
            <div class="flex flex-col gap-1.5">
              <Progress value={percent} max={100} />
              <span class="text-muted-foreground text-xs">
                {step === "exe" &&
                  t(
                    "data.stepExe@@Looking for the dictionary in ONCE_HUMAN.exe",
                  )}
                {step === "tables" && t("data.stepTables@@Unpacking tables")}
                {step === "icons" &&
                  t("data.stepIcons@@Reading weapon and mod icons")}
                {step === "save" && t("data.stepSave@@Saving in the browser")} …{" "}
                {percent} %
              </span>
            </div>
          )}

          <div class="flex flex-wrap gap-2">
            <Button size="sm" class="px-4" disabled={busy} onClick$={pick}>
              {m
                ? t("data.pickOther@@Choose another folder")
                : t("data.pick@@Choose game folder")}
            </Button>
            {handle.value && (
              <Button
                size="sm"
                look="outline"
                class="px-4"
                disabled={busy}
                onClick$={rescan}
              >
                {t("data.rescan@@Read again")}
              </Button>
            )}
            {m && (
              <Button
                size="sm"
                look="ghost"
                class="text-muted-foreground px-4"
                disabled={busy}
                onClick$={clear}
              >
                {t("data.clear@@Delete data")}
              </Button>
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
          </div>

          <details class="text-muted-foreground text-sm">
            <summary class="cursor-pointer select-none">
              {t("data.which@@Which folder?")}
            </summary>
            <div class="mt-2 flex flex-col gap-2">
              <p>
                {t(
                  "data.whichFolder@@The “Once Human” folder that contains ONCE_HUMAN.exe and script.npk.",
                )}
              </p>
              <ul class="list-disc pl-5">
                <li>
                  {t(
                    "data.whichSteam@@Steam: right-click Once Human → Manage → Browse local files.",
                  )}
                </li>
                <li>
                  {t("data.whichLinux@@Linux (default):")}{" "}
                  <code>{LINUX_PATH}</code>.{" "}
                  {t(
                    "data.whichHidden@@In the file dialog, Ctrl+H shows hidden folders such as .local.",
                  )}
                </li>
                <li>
                  {t("data.whichWindows@@Windows (default):")}{" "}
                  <code>{WINDOWS_PATH}</code>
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
          </details>
        </Card.Content>
      </Card.Root>
    );
  },
);
