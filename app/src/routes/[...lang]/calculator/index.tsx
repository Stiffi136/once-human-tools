import { component$ } from "@builder.io/qwik";
import type {
  DocumentHead,
  StaticGenerateHandler,
} from "@builder.io/qwik-city";
import { inlineTranslate } from "qwik-speak";
import { config } from "../../../speak-config";
import { Calculator } from "../../../components/calculator/calculator";

export default component$(() => {
  return <Calculator />;
});

/** One static page per language: "/calculator/" (English) and "/de/calculator/". */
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
    title: t("calc.head.title@@Once Human – Damage Calculator"),
    meta: [
      {
        name: "description",
        content: t(
          "calc.head.description@@Damage calculator for Once Human with real game data.",
        ),
      },
    ],
  };
};
