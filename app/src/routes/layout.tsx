import { component$, Slot, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { Link, useLocation } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import {
  LuBookOpen,
  LuCalculator,
  LuDatabase,
  LuExternalLink,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { CHECKS_URL, LICENSE_URL, REPO_URL, routes } from "../site-routes";
import { langPath } from "../speak-config";

const LANG_NAMES: Record<string, string> = { en: "English", de: "Deutsch" };

export default component$(() => {
  const t = inlineTranslate();
  const loc = useLocation();
  const locale = useSpeakLocale();
  const homePath = routes.home(locale.lang);
  const calcPath = routes.calculator(locale.lang);
  const dataPath = routes.data(locale.lang);
  const kbPath = routes.kb(locale.lang);
  const here = loc.url.pathname;
  // A visible <Link> loads the code of its page at once. The landing page must stay small (no
  // calculator code before the visitor asks for it): there the links load nothing ahead.
  const ahead = here === homePath ? false : undefined;
  // the query of a static page (/kb/weapon/?id=…, the filters and the sorting of a knowledge base
  // list) is only known in the browser: keep it in the language links. A list changes its query
  // without a navigation, so the links read it again when the pointer or the focus reaches them.
  const search = useSignal("");
  // eslint-disable-next-line qwik/no-use-visible-task -- reads window.location
  useVisibleTask$(
    ({ track }) => {
      track(() => loc.url.href);
      search.value = window.location.search;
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
          <Link
            href={homePath}
            prefetch={false}
            class="flex items-center gap-2.5"
            aria-current={here === homePath ? "page" : undefined}
          >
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
            <Link
              href={calcPath}
              prefetch={ahead}
              class={navClass(here === calcPath)}
            >
              <LuCalculator class="size-4" />
              {t("app.navCalculator@@Calculator")}
            </Link>
            <Link
              href={kbPath}
              prefetch={ahead}
              class={navClass(here.startsWith(kbPath))}
            >
              <LuBookOpen class="size-4" />
              {t("app.navKb@@Knowledge base")}
            </Link>
            <Link
              href={dataPath}
              prefetch={ahead}
              class={navClass(here === dataPath)}
            >
              <LuDatabase class="size-4" />
              {t("app.navData@@Game data")}
            </Link>
          </nav>
          <nav
            class="bg-background ml-auto flex rounded-md border p-0.5"
            aria-label={t("app.language@@Language")}
            onPointerEnter$={() => (search.value = window.location.search)}
            onFocusIn$={() => (search.value = window.location.search)}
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
      <footer class="text-muted-foreground border-t text-xs" data-footer>
        <div class="mx-auto flex w-full max-w-[96rem] items-start gap-10 px-5 py-3">
          <div class="flex max-w-[62rem] flex-col gap-1 text-pretty">
            <p data-footer-note="fan">
              {t(
                "app.footer@@Fan project. Not affiliated with Starry Studio or NetEase.",
              )}
            </p>
            <p data-footer-note="early">
              <span class="text-foreground/80 font-medium">
                {t("app.footerEarlyTitle@@Early version.")}
              </span>{" "}
              {t(
                "app.footerEarly@@The tools do not cover the whole game yet; some effects are text only or rest on assumptions, and not all numbers were checked in the game.",
              )}
            </p>
            <p data-footer-note="ai">
              <span class="text-foreground/80 font-medium">
                {t("app.footerAiTitle@@Made with AI.")}
              </span>{" "}
              {t(
                "app.footerAi@@Most of the code and the texts were written with AI assistants, guided and tested by a human. Expect mistakes.",
              )}
            </p>
          </div>
          <nav
            class="ml-auto flex shrink-0 flex-col items-end gap-1"
            aria-label={t("app.footerLinks@@About this project")}
          >
            {[
              {
                id: "repo",
                href: REPO_URL,
                label: t("app.footerRepo@@Source code on GitHub"),
              },
              {
                id: "license",
                href: LICENSE_URL,
                label: t("app.footerLicense@@MIT license"),
              },
              {
                id: "checks",
                href: CHECKS_URL,
                label: t(
                  "app.footerChecks@@Numbers still to check in the game",
                ),
              },
            ].map((l) => (
              <a
                key={l.id}
                href={l.href}
                target="_blank"
                rel="noopener noreferrer"
                class="hover:text-foreground flex items-center gap-1 transition-colors"
                data-footer-link={l.id}
              >
                {l.label}
                <LuExternalLink class="size-3" />
              </a>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
});
