import { component$, Slot, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { Link, useLocation } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import { LuBookOpen, LuCalculator, LuDatabase } from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { langPath, routePath } from "../speak-config";

const LANG_NAMES: Record<string, string> = { en: "English", de: "Deutsch" };

export default component$(() => {
  const t = inlineTranslate();
  const loc = useLocation();
  const locale = useSpeakLocale();
  const calcPath = routePath(locale.lang, "/");
  const dataPath = routePath(locale.lang, "/data/");
  const kbPath = routePath(locale.lang, "/kb/");
  const here = loc.url.pathname;
  // the query of a static page (e.g. /kb/weapon/?id=…) is only known in the browser: keep it in the language links
  const search = useSignal("");
  // eslint-disable-next-line qwik/no-use-visible-task -- reads window.location
  useVisibleTask$(
    ({ track }) => {
      track(() => loc.url.href);
      search.value = window.location.search.includes("id=")
        ? window.location.search
        : "";
    },
    { strategy: "document-ready" },
  );
  const navClass = (active: boolean) =>
    cn(
      "flex h-full items-center gap-2 border-b-2 px-1 text-sm transition-colors",
      active
        ? "border-primary text-foreground font-medium"
        : "text-muted-foreground hover:text-foreground border-transparent",
    );

  return (
    <div class="flex min-h-screen min-w-[60rem] flex-col">
      <header class="bg-card/60 border-b">
        <div class="mx-auto flex h-12 max-w-[96rem] items-center gap-8 px-5">
          <Link href={calcPath} class="flex items-center gap-2.5">
            <span class="bg-primary text-primary-foreground flex size-6 items-center justify-center rounded-sm text-[11px] font-bold tracking-tighter">
              OH
            </span>
            <span class="text-sm font-semibold tracking-tight">
              {t("app.title@@Once Human Tools")}
            </span>
          </Link>
          <nav
            class="flex h-full gap-5"
            aria-label={t("app.sections@@Sections")}
          >
            <Link href={calcPath} class={navClass(here === calcPath)}>
              <LuCalculator class="size-4" />
              {t("app.navCalculator@@Calculator")}
            </Link>
            <Link href={kbPath} class={navClass(here.startsWith(kbPath))}>
              <LuBookOpen class="size-4" />
              {t("app.navKb@@Knowledge base")}
            </Link>
            <Link href={dataPath} class={navClass(here === dataPath)}>
              <LuDatabase class="size-4" />
              {t("app.navData@@Game data")}
            </Link>
          </nav>
          <nav
            class="bg-background ml-auto flex rounded-md border p-0.5"
            aria-label={t("app.language@@Language")}
          >
            {Object.entries(LANG_NAMES).map(([lang, name]) => (
              // a full page load is needed to change the language
              <a
                key={lang}
                href={langPath(here, lang) + search.value}
                hreflang={lang}
                aria-current={locale.lang === lang ? "true" : undefined}
                class={cn(
                  "rounded-sm px-2 py-0.5 text-xs transition-colors",
                  locale.lang === lang
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {name}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main class="mx-auto flex w-full max-w-[96rem] flex-1 flex-col gap-4 px-5 py-4">
        <Slot />
      </main>
      <footer class="text-muted-foreground mx-auto w-full max-w-[96rem] px-5 pb-4 text-xs">
        {t(
          "app.footer@@Fan project. Not affiliated with Starry Studio or NetEase.",
        )}
      </footer>
    </div>
  );
});
