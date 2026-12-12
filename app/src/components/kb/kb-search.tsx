import {
  $,
  component$,
  noSerialize,
  useComputed$,
  useSignal,
  type NoSerialize,
} from "@builder.io/qwik";
import { useNavigate } from "@builder.io/qwik-city";
import { LuFileText, LuSearch } from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import { docsOf } from "../../content/kb";
import type { KbSearchEntry } from "../../lib/kb/resolve";
import { KB_KINDS } from "../../lib/kb/types";
import { gameLang } from "../../speak-config";
import { kbResolver } from "./kb-client";
import { kbLabels } from "./labels";
import { KbLink } from "./kb-link";
import { kbDocPath, kbEntityPath } from "./paths";

/** Kinds in the search (the game rules have technical names). */
const SEARCH_KINDS = KB_KINDS.filter(
  (k) => k !== "param" && k !== "attr" && k !== "formula",
);
const MAX = 12;

/**
 * Search over the article titles and the names of the game data (read on the first focus).
 * Enter opens the first result.
 */
export const KbSearch = component$(() => {
  const t = inlineTranslate();
  const L = kbLabels();
  const locale = useSpeakLocale();
  const nav = useNavigate();
  const query = useSignal("");
  const open = useSignal(false);
  const names = useSignal<NoSerialize<KbSearchEntry[]>>();
  const loading = useSignal(false);

  const load = $(async () => {
    if (names.value || loading.value) return;
    loading.value = true;
    const r = await kbResolver();
    names.value = noSerialize(
      r ? await r.names(SEARCH_KINDS, gameLang(locale.lang)) : [],
    );
    loading.value = false;
  });

  const results = useComputed$(() => {
    const q = query.value.trim().toLowerCase();
    if (q.length < 2) return [];
    const out: {
      kind: string;
      id: string;
      name: string;
      href: string;
      doc: boolean;
    }[] = [];
    for (const d of docsOf(locale.lang))
      if (d.title.toLowerCase().includes(q))
        out.push({
          kind: d.kind,
          id: d.slug,
          name: d.title,
          href: kbDocPath(locale.lang, d.kind, d.slug),
          doc: true,
        });
    const list = names.value ?? [];
    const starts: KbSearchEntry[] = [];
    const contains: KbSearchEntry[] = [];
    for (const e of list) {
      const n = e.name.toLowerCase();
      if (n.startsWith(q)) starts.push(e);
      else if (n.includes(q) || e.id === q) contains.push(e);
      if (starts.length >= MAX) break;
    }
    for (const e of [...starts, ...contains].slice(0, MAX - out.length))
      out.push({
        kind: e.kind,
        id: e.id,
        name: e.name,
        href: kbEntityPath(locale.lang, e),
        doc: false,
      });
    return out.slice(0, MAX);
  });

  const onKey = $(async (e: KeyboardEvent) => {
    if (e.key === "Escape") open.value = false;
    if (e.key === "Enter" && results.value[0]) {
      open.value = false;
      const href = results.value[0].href;
      // a query needs a full page load (see kb-link.tsx)
      if (href.includes("?")) location.href = href;
      else await nav(href);
    }
  });

  const r = results.value;
  return (
    <div class="relative w-80" data-kb-search>
      <label>
        <span class="sr-only">
          {t("kb.search.label@@Search the knowledge base")}
        </span>
        <LuSearch class="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
        <input
          type="search"
          class="border-input bg-background focus-visible:ring-ring h-8 w-full rounded-md border pr-2.5 pl-8 text-sm focus-visible:ring-1 focus-visible:outline-hidden"
          placeholder={t(
            "kb.search.placeholder@@Search: Kukri, Ferocious Charge …",
          )}
          value={query.value}
          onFocus$={() => {
            open.value = true;
            return load();
          }}
          onInput$={(e) => {
            query.value = (e.target as HTMLInputElement).value;
            open.value = true;
          }}
          onKeyDown$={onKey}
          onBlur$={() => setTimeout(() => (open.value = false), 150)}
        />
      </label>
      {open.value && query.value.trim().length >= 2 && (
        <div
          class="bg-popover absolute top-9 right-0 left-0 z-30 rounded-md border shadow-lg"
          role="listbox"
        >
          {r.length === 0 && (
            <p class="text-muted-foreground px-3 py-2 text-xs">
              {loading.value
                ? t("kb.state.loading@@Reading the game data …")
                : t("kb.search.none@@No results.")}
            </p>
          )}
          {r.map((x) => (
            <KbLink
              key={`${x.kind}:${x.id}`}
              href={String(x.href)}
              class="hover:bg-accent flex items-center gap-2 px-3 py-1.5 text-sm"
              onClick$={() => (open.value = false)}
              data-kb-search-result={`${x.kind}:${x.id}`}
            >
              {x.doc && <LuFileText class="text-primary size-3.5 shrink-0" />}
              <span class="min-w-0 flex-1 truncate">{x.name}</span>
              <span class="text-muted-foreground shrink-0 text-xs">
                {L.kind[x.kind as keyof typeof L.kind] ?? x.kind}
              </span>
            </KbLink>
          ))}
        </div>
      )}
    </div>
  );
});
