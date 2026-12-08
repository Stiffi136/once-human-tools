import { component$, Slot } from "@builder.io/qwik";
import { Link, useLocation } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import { inlineTranslate, localizePath, useSpeakLocale } from "qwik-speak";
import { routePath } from "../speak-config";

const LANG_NAMES: Record<string, string> = { en: "English", de: "Deutsch" };

export default component$(() => {
  const t = inlineTranslate();
  const loc = useLocation();
  const locale = useSpeakLocale();
  const getPath = localizePath();
  const calcPath = routePath(locale.lang, "/");
  const dataPath = routePath(locale.lang, "/data/");
  const here = loc.url.pathname;
  const navClass = (active: boolean) =>
    cn(
      "rounded-sm px-3 py-1.5 text-sm transition-colors",
      active
        ? "bg-accent text-foreground"
        : "text-muted-foreground hover:text-foreground",
    );

  return (
    <div class="mx-auto flex min-h-screen max-w-5xl flex-col gap-4 px-4 py-5">
      <header class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h1 class="text-xl font-semibold tracking-tight">
            {t("app.title@@Once Human Tools")}
          </h1>
          <nav class="flex gap-1" aria-label={t("app.language@@Language")}>
            {Object.entries(LANG_NAMES).map(([lang, name]) => (
              // a full page load is needed to change the language
              <a
                key={lang}
                href={getPath(here, lang)}
                hreflang={lang}
                class={cn(
                  "rounded-sm border px-2 py-1 text-xs",
                  locale.lang === lang
                    ? "border-primary text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {name}
              </a>
            ))}
          </nav>
        </div>
        <nav class="flex gap-1" aria-label={t("app.sections@@Sections")}>
          <Link href={calcPath} class={navClass(here === calcPath)}>
            {t("app.navCalculator@@Calculator")}
          </Link>
          <Link href={dataPath} class={navClass(here === dataPath)}>
            {t("app.navData@@Game data")}
          </Link>
        </nav>
      </header>
      <main class="flex flex-1 flex-col gap-4">
        <Slot />
      </main>
      <footer class="text-muted-foreground text-xs">
        {t(
          "app.footer@@Fan project. Not affiliated with Starry Studio or NetEase.",
        )}
      </footer>
    </div>
  );
});
