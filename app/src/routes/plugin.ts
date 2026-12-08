import type { RequestHandler } from "@builder.io/qwik-city";
import { setSpeakContext, validateLocale } from "qwik-speak";
import { config } from "../speak-config";

/**
 * Sets the locale from the URL: "/" is English (default), "/de/" is German.
 * Only locale logic here: it runs for every request (and for every static page).
 */
export const onRequest: RequestHandler = ({ params, locale }) => {
  let lang: string | undefined = undefined;
  if (params.lang && validateLocale(params.lang)) {
    lang = config.supportedLocales.find(
      (value) => value.lang === params.lang,
    )?.lang;
  } else {
    lang = config.defaultLocale.lang;
  }
  setSpeakContext(config);
  locale(lang);
};
