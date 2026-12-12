import { component$, useSignal } from "@builder.io/qwik";
import type {
  DocumentHead,
  StaticGenerateHandler,
} from "@builder.io/qwik-city";
import { inlineTranslate } from "qwik-speak";
import { config } from "../../../speak-config";
import { DataPanel } from "../../../components/data-panel/data-panel";
import { DiffPanel } from "../../../components/data-panel/diff-panel";
import { TableBrowser } from "../../../components/table-browser/table-browser";
import type { StoredMeta } from "../../../lib/store";

export default component$(() => {
  const t = inlineTranslate();
  const meta = useSignal<StoredMeta | null>(null);
  return (
    <>
      <h1 class="sr-only">{t("data.heading@@Game data")}</h1>
      <DataPanel meta={meta} />
      {meta.value && <DiffPanel meta={meta} />}
      {meta.value && <TableBrowser meta={meta} />}
    </>
  );
});

/** One static page per language: "/" (English) and "/de/". */
export const onStaticGenerate: StaticGenerateHandler = () => {
  return {
    params: config.supportedLocales.map((locale) => ({
      lang: locale.lang !== config.defaultLocale.lang ? locale.lang : ".",
    })),
  };
};

export const head: DocumentHead = () => {
  const t = inlineTranslate();
  return {
    title: t("app.head.title@@Once Human – Game Data"),
    meta: [
      {
        name: "description",
        content: t(
          "app.head.description@@Reads Once Human game data from your own installation.",
        ),
      },
    ],
  };
};
