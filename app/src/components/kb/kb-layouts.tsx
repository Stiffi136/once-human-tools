/**
 * Page layouts of the knowledge base: only structure and style, no data. The data components
 * (kb-entity.tsx, the routes) fill the slots. A design pass can change these files alone.
 */
import { component$, Slot } from "@builder.io/qwik";
import { Link } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";

/** A card with a title like the panels of the calculator; `count`: a number next to the title. */
export const KbCard = component$<{
  title?: string;
  count?: number;
  class?: string;
  id?: string;
}>((props) => (
  <section class={cn("bg-card rounded-lg border", props.class)} id={props.id}>
    {props.title && (
      <header class="flex min-h-10 items-center gap-2 border-b px-4 py-1.5">
        <h2 class="border-primary border-l-2 pl-2 text-sm font-semibold tracking-tight">
          {props.title}
        </h2>
        {props.count !== undefined && (
          <span class="bg-muted text-muted-foreground rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums">
            {props.count}
          </span>
        )}
        <div class="ml-auto flex items-center gap-2">
          <Slot name="actions" />
        </div>
      </header>
    )}
    <div class="p-4">
      <Slot />
    </div>
  </section>
));

/**
 * The page of an entity. Slots: "head" (icon, name, rarity, type), "stats" (values and tables),
 * "text" (game texts), "article" (the MDX text), "related", "sources" (right column).
 */
export const KbEntityPage = component$(() => (
  <article
    class="grid grid-cols-[minmax(0,1fr)_17rem] items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]"
    data-kb-page="entity"
  >
    <div class="flex min-w-0 flex-col gap-4">
      <header class="bg-card rounded-lg border p-4">
        <Slot name="head" />
      </header>
      <Slot name="stats" />
      <Slot name="text" />
      <Slot name="article" />
    </div>
    <aside class="sticky top-4 flex flex-col gap-4">
      <Slot name="related" />
      <Slot name="sources" />
    </aside>
  </article>
));

/**
 * The page of an article. Slots: "head" (title, tags), default (the text), "aside" (related
 * entities, sources).
 */
export const KbArticlePage = component$(() => (
  <article
    class="grid grid-cols-[minmax(0,1fr)_17rem] items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]"
    data-kb-page="article"
  >
    <div class="flex min-w-0 flex-col gap-4">
      <header class="bg-card rounded-lg border p-4">
        <Slot name="head" />
      </header>
      <div class="bg-card rounded-lg border px-6 py-5">
        <div class="kb-prose">
          <Slot />
        </div>
      </div>
    </div>
    <aside class="sticky top-4 flex flex-col gap-4">
      <Slot name="aside" />
    </aside>
  </article>
));

/**
 * Title block of a page: kind, title, a line below (inline component). `crumbs`: links above the
 * title instead of the kind (the way back: knowledge base, list of the kind).
 */
export const KbPageTitle = (props: {
  kind: string;
  title: string;
  sub?: string;
  class?: string;
  crumbs?: { href: string; label: string }[];
}) => (
  <div class={cn("flex min-w-0 flex-col gap-0.5", props.class)}>
    {props.crumbs?.length ? (
      <nav
        class="text-muted-foreground flex flex-wrap items-center gap-1 text-xs"
        data-kb-crumbs
      >
        {props.crumbs.map((c, i) => (
          <span key={c.href} class="inline-flex items-center gap-1">
            {i > 0 && <span class="opacity-50">/</span>}
            <Link
              href={String(c.href)}
              class={cn(
                "hover:text-foreground hover:underline",
                i === props.crumbs!.length - 1 &&
                  "text-primary font-medium tracking-wide uppercase",
              )}
            >
              {c.label}
            </Link>
          </span>
        ))}
      </nav>
    ) : (
      <span class="text-primary text-xs font-medium tracking-wide uppercase">
        {props.kind}
      </span>
    )}
    <h1 class="text-xl font-semibold tracking-tight text-balance">
      {props.title}
    </h1>
    {props.sub && <p class="text-muted-foreground text-sm">{props.sub}</p>}
  </div>
);
