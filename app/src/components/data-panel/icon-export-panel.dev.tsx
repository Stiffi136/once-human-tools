import {
  $,
  component$,
  useSignal,
  useVisibleTask$,
  type Signal,
} from "@builder.io/qwik";
import { LuDownload } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import type { StoredMeta } from "../../lib/store";
import { Section } from "../common/section";
import { Button } from "../ui";

type ExportStatus =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "done"; name: string; icons: number; mb: number; left: number }
  | { kind: "error"; message: string };

interface PackState {
  icons: number;
  bytes: number;
  svn: number | null;
  sources: boolean;
}

/**
 * "Advanced" on the data page of the dev server only (the route renders it behind
 * `import.meta.env.DEV`): exports the icons of the own game data as an icon pack
 * (`oh-icons-<svn>.tar`) for the snapshot generator (docs/data-snapshot.md, "Icons from the
 * browser"). The export code is imported only when the button is used.
 */
export const IconExportPanel = component$<{ meta: Signal<StoredMeta | null> }>(
  ({ meta }) => {
    const t = inlineTranslate();
    const fn = useFormatNumber();
    const state = useSignal<PackState | null>(null);
    const status = useSignal<ExportStatus>({ kind: "idle" });

    // eslint-disable-next-line qwik/no-use-visible-task -- IndexedDB: browser only
    useVisibleTask$(async ({ track }) => {
      track(() => meta.value);
      const { iconExportState } = await import("../../lib/icon-export");
      state.value = await iconExportState().catch(() => null);
      // test hook of the browser tests (?devtest): the pack as a Blob, without the download
      if (new URLSearchParams(location.search).has("devtest")) {
        const w = window as unknown as Record<string, unknown>;
        w.__ohIconPack = async () =>
          (await import("../../lib/icon-export")).exportIconPack();
      }
    });

    const doExport = $(async () => {
      if (status.value.kind === "busy") return;
      status.value = { kind: "busy" };
      try {
        const { exportIconPack, downloadFile } = await import(
          "../../lib/icon-export"
        );
        const r = await exportIconPack();
        downloadFile(r.name, r.blob);
        status.value = {
          kind: "done",
          name: r.name,
          icons: r.icons,
          mb: r.bytes / 1e6,
          left: r.withoutSource,
        };
      } catch (e) {
        status.value = {
          kind: "error",
          message: String((e as Error)?.message || e),
        };
      }
    });

    const st = state.value;
    const s = status.value;
    const ready = !!st && st.icons > 0 && st.sources;
    const busy = s.kind === "busy";
    const iconCount = st ? fn(st.icons) : "";
    const iconMb = st ? fn(st.bytes / 1e6, { maximumFractionDigits: 1 }) : "";
    const svn = st?.svn ?? "?";
    const doneName = s.kind === "done" ? s.name : "";
    const doneIcons = s.kind === "done" ? fn(s.icons) : "";
    const doneMb =
      s.kind === "done" ? fn(s.mb, { maximumFractionDigits: 1 }) : "";
    const doneLeft = s.kind === "done" ? fn(s.left) : "";
    const errorMessage = s.kind === "error" ? s.message : "";

    return (
      <Section
        title={t("devtools.advanced@@Advanced (dev server only)")}
        class="mt-4"
        contentClass="flex flex-col gap-2 p-4"
      >
        <p class="text-muted-foreground text-xs text-pretty">
          {t(
            "devtools.iconPackHint@@Exports the icons of your own game data with their archive entries as one file. Put it into gamefiles/ and run “npm run snapshot:update”: the data of the site then has the icons, without copying the resource archives.",
          )}
        </p>
        {st && st.icons > 0 && (
          <p class="text-xs tabular-nums">
            {t(
              "devtools.iconPackContent@@{{n}} icons, {{mb}} MB, game version {{svn}}",
              { n: iconCount, mb: iconMb, svn: svn },
            )}
          </p>
        )}
        {(!st || st.icons === 0) && (
          <p class="text-xs text-pretty text-amber-300">
            {t(
              "devtools.iconPackNoIcons@@No own game data with icons: read a game folder with its resource archives first.",
            )}
          </p>
        )}
        {st && st.icons > 0 && !st.sources && (
          <p class="text-xs text-pretty text-amber-300">
            {t(
              "devtools.iconPackNoSources@@The icons were stored by an older version of the app, without their archive entries: use “Read everything again”.",
            )}
          </p>
        )}
        <div>
          <Button
            size="sm"
            look="outline"
            class="h-8 gap-1.5 px-3 text-xs"
            disabled={!ready || busy}
            onClick$={doExport}
          >
            <LuDownload class="size-3.5" />
            {busy
              ? t("devtools.iconPackBusy@@Exporting …")
              : t("devtools.iconPackExport@@Export icon pack")}
          </Button>
        </div>
        {s.kind === "done" && (
          <p class="text-muted-foreground text-xs text-pretty">
            {t(
              "devtools.iconPackDone@@Saved {{file}}: {{n}} icons, {{mb}} MB. Put it into gamefiles/ and run “npm run snapshot:update”.",
              { file: doneName, n: doneIcons, mb: doneMb },
            )}
            {s.left > 0 &&
              " " +
                t(
                  "devtools.iconPackLeft@@{{n}} icons without archive entries were left out.",
                  { n: doneLeft },
                )}
          </p>
        )}
        {s.kind === "error" && <p class="text-alert text-xs">{errorMessage}</p>}
      </Section>
    );
  },
);
