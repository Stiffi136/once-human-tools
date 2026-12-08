/**
 * Base Vite config. The static build (adapters/static/vite.config.ts) extends it.
 *
 * BASE_PATH: path of the site, e.g. "/once-human-tools/" for GitHub Pages (default "/").
 */
import { defineConfig, type UserConfig } from "vite";
import { qwikVite } from "@builder.io/qwik/optimizer";
import { qwikCity } from "@builder.io/qwik-city/vite";
import { qwikSpeakInline } from "qwik-speak/inline";
import tsconfigPaths from "vite-tsconfig-paths";
import tailwindcss from "@tailwindcss/vite";
function basePath(): string {
  let b = process.env.BASE_PATH ?? "/";
  if (!b.startsWith("/")) b = "/" + b;
  if (!b.endsWith("/")) b += "/";
  return b;
}

export default defineConfig((): UserConfig => {
  return {
    base: basePath(),
    plugins: [
      qwikCity(),
      qwikVite(),
      qwikSpeakInline({
        supportedLangs: ["en", "de"],
        defaultLang: "en",
        assetsPath: "i18n",
      }),
      tsconfigPaths({ root: "." }),
      tailwindcss(),
    ],
    worker: {
      format: "es",
    },
    server: {
      headers: {
        "Cache-Control": "public, max-age=0",
      },
    },
    preview: {
      headers: {
        "Cache-Control": "public, max-age=600",
      },
    },
  };
});
