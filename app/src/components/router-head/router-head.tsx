import { component$ } from "@builder.io/qwik";
import { useDocumentHead, useLocation } from "@builder.io/qwik-city";
import { SW_FILE } from "../../lib/sw-routes";

/**
 * The service worker of the site (src/sw/sw.ts, docs/development.md "Service worker and caching"):
 * a build registers it on every page; the dev server has none and removes one that a build on the
 * same address left.
 */
function serviceWorkerScript(): string {
  const base = JSON.stringify(import.meta.env.BASE_URL);
  if (import.meta.env.DEV)
    return `navigator.serviceWorker&&navigator.serviceWorker.getRegistrations().then(function(r){r.forEach(function(x){x.unregister()})})`;
  return `navigator.serviceWorker&&navigator.serviceWorker.register(${base}+${JSON.stringify(SW_FILE)},{scope:${base}}).catch(function(){})`;
}

/**
 * The RouterHead component is placed inside of the document `<head>` element.
 */
export const RouterHead = component$(() => {
  const head = useDocumentHead();
  const loc = useLocation();

  return (
    <>
      <title>{head.title}</title>

      <link rel="canonical" href={loc.url.href} />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <link
        rel="icon"
        type="image/svg+xml"
        href={`${import.meta.env.BASE_URL}favicon.svg`}
      />

      {head.meta.map((m) => (
        <meta key={m.key} {...m} />
      ))}

      {head.links.map((l) => (
        <link key={l.key} {...l} />
      ))}

      {head.styles.map((s) => (
        <style
          key={s.key}
          {...s.props}
          {...(s.props?.dangerouslySetInnerHTML
            ? {}
            : { dangerouslySetInnerHTML: s.style })}
        />
      ))}

      <script dangerouslySetInnerHTML={serviceWorkerScript()} />

      {head.scripts.map((s) => (
        <script
          key={s.key}
          {...s.props}
          {...(s.props?.dangerouslySetInnerHTML
            ? {}
            : { dangerouslySetInnerHTML: s.script })}
        />
      ))}
    </>
  );
});
