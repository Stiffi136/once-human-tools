import { component$, Slot } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { Hint } from "./hint";

export interface SectionProps {
  title: string;
  /** Step number of the section in the page flow, e.g. "1". */
  step?: string;
  /** Help text behind an info icon next to the title. */
  hint?: string;
  class?: string;
  /** Classes of the content box (default: padding). */
  contentClass?: string;
}

/**
 * A titled box of a page: header row (step, title, help, actions) and content.
 * Slot "actions": buttons or a summary at the right of the header.
 */
export const Section = component$<SectionProps>(
  ({ title, step, hint, class: cls, contentClass }) => (
    <section class={cn("bg-card rounded-lg border", cls)}>
      <header class="flex min-h-11 items-center gap-2.5 border-b px-4 py-1.5">
        {step && (
          <span class="bg-primary/15 text-primary flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums">
            {step}
          </span>
        )}
        <h2 class="text-sm font-semibold tracking-tight">{title}</h2>
        {hint && <Hint text={hint} />}
        <div class="ml-auto flex min-w-0 items-center gap-2">
          <Slot name="actions" />
        </div>
      </header>
      <div class={cn("p-4", contentClass)}>
        <Slot />
      </div>
    </section>
  ),
);
