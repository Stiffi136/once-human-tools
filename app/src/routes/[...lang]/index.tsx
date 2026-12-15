import { component$ } from "@builder.io/qwik";
import type {
  DocumentHead,
  StaticGenerateHandler,
} from "@builder.io/qwik-city";
import { inlineTranslate } from "qwik-speak";
import { Landing } from "../../components/landing/landing";
import { langOfParam, shareRedirectScript } from "../../site-routes";
import { config } from "../../speak-config";

/** The landing page. It loads no calculator code and no game data (components/landing). */
export default component$(() => {
  return <Landing />;
});

/** One static page per language: "/" (English) and "/de/". */
export const onStaticGenerate: StaticGenerateHandler = () => {
  return {
    params: config.supportedLocales.map((locale) => ({
      lang: locale.lang !== config.defaultLocale.lang ? locale.lang : ".",
    })),
  };
};

export const head: DocumentHead = ({ params }) => {
  const t = inlineTranslate();
  return {
    title: t(
      "home.head.title@@Once Human Tools – Calculator, Knowledge Base, Game Data",
    ),
    meta: [
      {
        name: "description",
        content: t(
          "home.head.description@@Unofficial fan tools for Once Human: a damage calculator with a combat simulation, a knowledge base and the game data, read from your own game installation.",
        ),
      },
    ],
    // a shared build ("#b=…") that was opened at the old address of the calculator goes on to it
    scripts: [
      {
        key: "share-redirect",
        script: shareRedirectScript(langOfParam(params.lang)),
      },
    ],
  };
};
