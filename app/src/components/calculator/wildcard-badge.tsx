/**
 * The badge "Any" of a wildcard place (lib/wildcards.ts): a place where the build optimizer found
 * that the choice makes no damage difference. An inline component (a plain function): the parent
 * renders it with the current values, the parent passes the texts (it has the translations).
 */
import { cn } from "@qwik-ui/utils";
import { LuAsterisk } from "@qwikest/icons/lucide";

export const WildcardBadge = (props: {
  label: string;
  title: string;
  /** "set": any part of a set; "any": any item. */
  kind?: "any" | "set";
  class?: string;
}) => (
  <span
    data-wildcard={props.kind ?? "any"}
    title={props.title}
    class={cn(
      "inline-flex shrink-0 items-center gap-0.5 rounded-full bg-sky-400/15 px-1.5 text-[10px] leading-4 font-semibold whitespace-nowrap text-sky-300",
      props.class,
    )}
  >
    <LuAsterisk class="size-2.5" />
    {props.label}
  </span>
);
