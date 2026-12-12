import { Slot, component$, type QRL } from "@builder.io/qwik";
import { Link } from "@builder.io/qwik-city";

export interface KbLinkProps {
  href: string;
  class?: string;
  title?: string;
  onClick$?: QRL<() => void>;
  /** data-* attributes go to the link element (tests use them). */
  [data: `data-${string}`]: string | undefined;
}

/**
 * A link inside the knowledge base. Qwik City drops the query of a client-side navigation to a
 * static page (`/kb/buff/?id=…` would open the list), so an address with a query is a plain link
 * (a full page load); other addresses navigate in the page.
 */
export const KbLink = component$<KbLinkProps>((props) => {
  const data: Record<string, string | undefined> = {};
  for (const k of Object.keys(props))
    if (k.startsWith("data-")) data[k] = props[k as `data-${string}`];
  if (props.href.includes("?"))
    return (
      <a
        {...data}
        href={props.href}
        class={props.class}
        title={props.title}
        onClick$={props.onClick$}
      >
        <Slot />
      </a>
    );
  return (
    <Link
      {...data}
      href={props.href}
      class={props.class}
      title={props.title}
      onClick$={props.onClick$}
    >
      <Slot />
    </Link>
  );
});
