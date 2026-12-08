import { component$, Slot } from "@builder.io/qwik";
import { useLocation } from "@builder.io/qwik-city";
import { inlineTranslate, localizePath, useSpeakLocale } from "qwik-speak";

const LANG_NAMES: Record<string, string> = { en: "English", de: "Deutsch" };

export default component$(() => {
  const t = inlineTranslate();
  const loc = useLocation();
  const locale = useSpeakLocale();
  const getPath = localizePath();

  return (
    <>
      <header>
        <div class="top">
          <h1>{t("app.title@@Once Human – Game Data")}</h1>
          <nav class="langs" aria-label={t("app.language@@Language")}>
            {Object.entries(LANG_NAMES).map(([lang, name]) => (
              // a full page load is needed to change the language
              <a
                key={lang}
                href={getPath(loc.url.pathname, lang)}
                class={{ active: locale.lang === lang }}
                hreflang={lang}
              >
                {name}
              </a>
            ))}
          </nav>
        </div>
        <p class="sub">
          {t(
            "app.intro@@Reads the data directly from your game installation. Everything stays in your browser; nothing is uploaded.",
          )}
        </p>
      </header>
      <main>
        <Slot />
      </main>
      <footer>
        {t(
          "app.footer@@Fan project. Not affiliated with Starry Studio or NetEase.",
        )}
      </footer>
    </>
  );
});
