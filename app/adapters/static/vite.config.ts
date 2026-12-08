import { staticAdapter } from "@builder.io/qwik-city/adapters/static/vite";
import { extendConfig } from "@builder.io/qwik-city/vite";
import baseConfig from "../../vite.config";

/**
 * Static site build (GitHub Pages).
 * SITE_ORIGIN: e.g. https://stiffi136.github.io (only used for the sitemap).
 */
export default extendConfig(baseConfig, () => {
  return {
    build: {
      ssr: true,
      rollupOptions: {
        input: ["@qwik-city-plan"],
      },
    },
    plugins: [
      staticAdapter({
        origin: process.env.SITE_ORIGIN ?? "https://example.github.io",
      }),
    ],
  };
});
