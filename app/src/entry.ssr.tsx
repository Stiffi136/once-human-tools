/**
 * SSR entry point (also used for the static site generation).
 */
import {
  renderToStream,
  type RenderOptions,
  type RenderToStreamOptions,
} from "@builder.io/qwik/server";
import { isDev } from "@builder.io/qwik/build";
import Root from "./root";
import { config } from "./speak-config";

/**
 * Base URL of the client chunks. qwik-speak builds one set of chunks per language
 * (build/en, build/de) with the translations inlined.
 */
export function extractBase({ serverData }: RenderOptions): string {
  const base = import.meta.env.BASE_URL;
  if (!isDev && serverData?.locale) return `${base}build/${serverData.locale}`;
  return `${base}build`;
}

export default function (opts: RenderToStreamOptions) {
  return renderToStream(<Root />, {
    ...opts,
    base: extractBase,
    containerAttributes: {
      lang: opts.serverData?.locale || config.defaultLocale.lang,
      ...opts.containerAttributes,
    },
    serverData: {
      ...opts.serverData,
    },
  });
}
