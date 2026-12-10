import { component$ } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuInfo } from "@qwikest/icons/lucide";
import { Tooltip } from "../ui";

/** A small info icon that shows a help text as a tooltip (hover or keyboard focus). */
export const Hint = component$<{ text: string; class?: string }>(
  ({ text, class: cls }) => (
    <Tooltip.Root gutter={6} flip shift placement="top" class="inline-flex">
      <Tooltip.Trigger
        type="button"
        class={cn(
          "text-muted-foreground/70 hover:text-foreground focus-visible:ring-ring inline-flex size-4 cursor-help items-center justify-center rounded-full focus-visible:ring-1 focus-visible:outline-hidden",
          cls,
        )}
      >
        <LuInfo class="size-3.5" />
      </Tooltip.Trigger>
      <Tooltip.Panel class="bg-popover text-popover-foreground max-w-80 border-zinc-700 px-3 py-2 text-left text-xs leading-relaxed font-normal tracking-normal text-pretty whitespace-normal normal-case shadow-lg">
        {text}
      </Tooltip.Panel>
    </Tooltip.Root>
  ),
);
