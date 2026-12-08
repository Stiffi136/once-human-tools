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
import { fingerprint, type Progress } from "../../lib/extract";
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
import { clearAll, loadMeta, type StoredMeta } from "../../lib/store";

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
    const progress = useSignal<Progress | null>(null);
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
        meta.value.fingerprint === fingerprint((p) => files[p] ?? null)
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
    // plain values for the translation params (the inline plugin wants simple expressions)
    const mb = m ? fn(Math.round(m.bytes / 1e6)) : "";
    const tableCount = m ? fn(m.tables) : "";
    const seconds = m ? fn(m.seconds, { maximumFractionDigits: 1 }) : "";

    return (
      <section class="card">
        <h2>{t("data.heading@@Game data")}</h2>

        {s.kind === "loading" && <p>{t("data.loading@@Loading …")}</p>}
        {s.kind === "empty" && (
          <p>{t("data.empty@@No data yet. Choose your game folder.")}</p>
        )}
        {s.kind === "current" && m && (
          <p class="ok">{t("data.current@@The data is up to date.")}</p>
        )}
        {s.kind === "done" && (
          <p class="ok">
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
          <p class="err">
            {t(
              "data.missingFiles@@This folder does not contain script.npk and ONCE_HUMAN.exe. Choose the “Once Human” folder itself (see “Which folder?”).",
            )}
          </p>
        )}
        {s.kind === "no-permission" && (
          <p class="err">
            {t("data.noPermission@@Access to the folder was not allowed.")}
          </p>
        )}
        {s.kind === "error" && (
          <p class="err">
            {t("data.error@@Error while reading: {{message}}", {
              message: s.message,
            })}
          </p>
        )}

        {m && (
          <dl class="meta">
            <dt>{t("data.version@@Game version")}</dt>
            <dd>
              {m.svn ?? "?"} ({m.packageType ?? "?"})
            </dd>
            <dt>{t("data.readAt@@Read")}</dt>
            <dd>
              {fd(m.extractedAt, { dateStyle: "medium", timeStyle: "short" })} ·{" "}
              {t("data.seconds@@{{s}} s", { s: seconds })}
            </dd>
            <dt>{t("data.tables@@Tables")}</dt>
            <dd>
              {t(
                "data.tablesInfo@@{{tables}} (+ {{translations}} translation files, {{mb}} MB)",
                {
                  tables: tableCount,
                  translations: m.translations,
                  mb,
                },
              )}
            </dd>
            {m.failed.length > 0 && (
              <>
                <dt>{t("data.failed@@Errors")}</dt>
                <dd class="err">
                  {t("data.failedFiles@@{{n}} files", { n: m.failed.length })}
                </dd>
              </>
            )}
          </dl>
        )}

        {p && (
          <div class="progress">
            <div
              class="bar"
              style={{ width: `${Math.round(p.done * 100)}%` }}
            />
            <span class="progress-text">
              {p.step === "exe" &&
                t("data.stepExe@@Looking for the dictionary in ONCE_HUMAN.exe")}
              {p.step === "tables" && t("data.stepTables@@Unpacking tables")}
              {p.step === "save" &&
                t("data.stepSave@@Saving in the browser")} …{" "}
              {Math.round(p.done * 100)} %
            </span>
          </div>
        )}

        <div class="buttons">
          <button class="primary" disabled={busy} onClick$={pick}>
            {m
              ? t("data.pickOther@@Choose another folder")
              : t("data.pick@@Choose game folder")}
          </button>
          {handle.value && (
            <button disabled={busy} onClick$={rescan}>
              {t("data.rescan@@Read again")}
            </button>
          )}
          {m && (
            <button class="quiet" disabled={busy} onClick$={clear}>
              {t("data.clear@@Delete data")}
            </button>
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

        <details class="help">
          <summary>{t("data.which@@Which folder?")}</summary>
          <p>
            {t(
              "data.whichFolder@@The “Once Human” folder that contains ONCE_HUMAN.exe and script.npk.",
            )}
          </p>
          <ul>
            <li>
              {t(
                "data.whichSteam@@Steam: right-click Once Human → Manage → Browse local files.",
              )}
            </li>
            <li>
              {t(
                "data.whichLinux@@Linux (default): ~/.local/share/Steam/steamapps/common/Once Human. In the file dialog, Ctrl+H shows hidden folders such as .local.",
              )}
            </li>
            <li>
              {t(
                "data.whichWindows@@Windows (default): C:\\Program Files (x86)\\Steam\\steamapps\\common\\Once Human",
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
        </details>
      </section>
    );
  },
);
