/**
 * Id of this build of the app (set by vite.config.ts, "dev" in tests and the dev server).
 * A game update that failed is tried again with a new build: the fix may be in the app.
 */
declare const __OH_BUILD__: string | undefined;

export const APP_BUILD: string = typeof __OH_BUILD__ === "string" ? __OH_BUILD__ : "dev";
