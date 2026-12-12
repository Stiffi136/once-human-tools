import { component$ } from "@builder.io/qwik";
import type {
  DocumentHead,
  StaticGenerateHandler,
} from "@builder.io/qwik-city";
import { inlineTranslate } from "qwik-speak";
import { KbHome } from "../../../components/kb/kb-home";
import { config } from "../../../speak-config";

export default component$(() => <KbHome />);

/** One static page per language: "/kb/" (English) and "/de/kb/". */
export const onStaticGenerate: StaticGenerateHandler = () => ({
  params: config.supportedLocales.map((locale) => ({
    lang: locale.lang !== config.defaultLocale.lang ? locale.lang : ".",
  })),
});

export const head: DocumentHead = () => {
  const t = inlineTranslate();
  return {
    title: t("kb.head.title@@Once Human – Knowledge base"),
    meta: [
      {
        name: "description",
        content: t(
          "kb.head.description@@Weapons, mods, armor and buffs of Once Human with values from your own game data.",
        ),
      },
    ],
  };
};
