import { component$, Slot, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuX } from "@qwikest/icons/lucide";
import { Modal } from "../ui";

export interface DialogProps {
  /** Open state of the dialog. */
  show: Signal<boolean>;
  title: string;
  /** Short text under the title. */
  description?: string;
  /** Label of the close button (screen readers). */
  closeLabel: string;
  /** "xl": a wide dialog with the full height (a view with tabs keeps its size). */
  size?: "md" | "lg" | "xl";
}

/**
 * A modal dialog with a title bar, a body that scrolls (default slot) and an optional
 * footer (slot "footer"). Close it by setting `show` to false; Escape and a click outside
 * close it too.
 */
export const Dialog = component$<DialogProps>(
  ({ show, title, description, closeLabel, size = "md" }) => (
    <Modal.Root bind:show={show} class="contents">
      <Modal.Panel
        class={cn(
          "bg-card flex max-h-[calc(100vh-4rem)] max-w-none flex-col overflow-hidden rounded-lg border p-0 shadow-2xl",
          size === "xl"
            ? "h-[calc(100vh-4rem)] w-[min(90rem,calc(100vw-4rem))]"
            : size === "lg"
              ? "w-[min(64rem,calc(100vw-4rem))]"
              : "w-[min(46rem,calc(100vw-4rem))]",
        )}
      >
        <div class="flex items-start gap-3 border-b px-4 py-3">
          <div class="flex min-w-0 flex-col gap-0.5">
            <Modal.Title class="text-base">{title}</Modal.Title>
            {description && (
              <p class="text-muted-foreground text-xs text-pretty">
                {description}
              </p>
            )}
          </div>
          <Modal.Close
            class="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring ml-auto flex size-7 shrink-0 items-center justify-center rounded-sm focus-visible:ring-1 focus-visible:outline-hidden"
            aria-label={closeLabel}
          >
            <LuX class="size-4" />
          </Modal.Close>
        </div>
        <div class="scroll-thin min-h-0 flex-1 overflow-y-auto p-4">
          <Slot />
        </div>
        <Slot name="footer" />
      </Modal.Panel>
    </Modal.Root>
  ),
);
