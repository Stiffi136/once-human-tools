import { component$, Slot } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";

/**
 * A friendly empty or first-use state: icon (slot "icon"), title, text and the next step
 * (default slot: a button or link).
 */
export const EmptyState = component$<{
  title: string;
  text?: string;
  class?: string;
}>(({ title, text, class: cls }) => (
  <div
    class={cn("flex flex-col items-center gap-3 px-6 py-10 text-center", cls)}
  >
    <div class="bg-primary/10 text-primary flex size-12 items-center justify-center rounded-full text-2xl">
      <Slot name="icon" />
    </div>
    <div class="flex max-w-md flex-col gap-1">
      <h2 class="text-base font-semibold tracking-tight">{title}</h2>
      {text && <p class="text-muted-foreground text-sm text-pretty">{text}</p>}
    </div>
    <Slot />
  </div>
));
