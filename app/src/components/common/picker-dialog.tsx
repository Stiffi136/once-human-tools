import { component$, Slot, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuSearch, LuX } from "@qwikest/icons/lucide";
import { Modal } from "../ui";

export interface PickerDialogProps {
  /** Open state of the dialog. */
  show: Signal<boolean>;
  title: string;
  /** Search text, bound to the search field. */
  search: Signal<string>;
  placeholder: string;
  /** Short text next to the title, e.g. the number of matches. */
  count?: string;
  /** Label of the close button (screen readers). */
  closeLabel: string;
  /** "lg" for wide lists (weapons), "md" otherwise. */
  size?: "md" | "lg";
}

/**
 * A dialog to choose one item from a long list: title, search field, filters (slot
 * "filters") and the list (default slot, scrolls). Render the list only while the dialog
 * is open; close it by setting `show` to false.
 */
export const PickerDialog = component$<PickerDialogProps>(
  ({ show, title, search, placeholder, count, closeLabel, size = "md" }) => (
    <Modal.Root bind:show={show} class="contents">
      <Modal.Panel
        class={cn(
          "bg-card flex h-[min(44rem,calc(100vh-4rem))] flex-col overflow-hidden rounded-lg border p-0 shadow-2xl",
          size === "lg"
            ? "w-[min(68rem,calc(100vw-4rem))] max-w-none"
            : "w-[min(46rem,calc(100vw-4rem))] max-w-none",
        )}
      >
        <div class="flex items-center gap-3 border-b px-4 py-3">
          <Modal.Title class="text-base">{title}</Modal.Title>
          {count && (
            <span class="text-muted-foreground text-xs tabular-nums">
              {count}
            </span>
          )}
          <Modal.Close
            class="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring ml-auto flex size-7 items-center justify-center rounded-sm focus-visible:ring-1 focus-visible:outline-hidden"
            aria-label={closeLabel}
          >
            <LuX class="size-4" />
          </Modal.Close>
        </div>
        <div class="flex flex-col gap-2.5 border-b px-4 py-3">
          <div class="relative">
            <LuSearch class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <input
              type="search"
              autoFocus
              autoComplete="off"
              spellcheck={false}
              placeholder={placeholder}
              class="border-input bg-background placeholder:text-muted-foreground focus-visible:ring-ring h-9 w-full rounded-md border pr-3 pl-8 text-sm focus-visible:ring-1 focus-visible:outline-hidden"
              bind:value={search}
            />
          </div>
          <Slot name="filters" />
        </div>
        <div class="scroll-thin min-h-0 flex-1 overflow-y-auto p-3">
          <Slot />
        </div>
      </Modal.Panel>
    </Modal.Root>
  ),
);

/** A filter chip of a picker dialog (plain function: use it inside a component). */
export const chipClass = (active: boolean) =>
  cn(
    "focus-visible:ring-ring inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
    active
      ? "border-primary bg-primary/15 text-foreground"
      : "text-muted-foreground hover:bg-accent hover:text-foreground",
  );

/** A row of a picker list: icon, texts and an optional tag. */
export const pickRowClass =
  "hover:bg-accent focus-visible:ring-ring bg-background flex min-w-0 items-center gap-2.5 rounded-md border px-2.5 py-1.5 text-left focus-visible:ring-1 focus-visible:outline-hidden";

/**
 * A titled group of rows in a picker ("Your inventory", "All mods"). With an `empty` text
 * the group shows this text instead of its rows.
 */
export const PickerGroup = component$<{
  title: string;
  empty?: string;
  cols?: 2 | 3;
}>(({ title, empty, cols = 2 }) => (
  <section class="flex flex-col gap-1.5">
    <h3 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
      {title}
    </h3>
    {empty ? (
      <p class="text-muted-foreground/80 rounded-md border border-dashed px-3 py-2.5 text-xs">
        {empty}
      </p>
    ) : (
      <div
        class={cn("grid gap-1.5", cols === 3 ? "grid-cols-3" : "grid-cols-2")}
      >
        <Slot />
      </div>
    )}
  </section>
));

/** The upgrade state of an own item at the right of its row ("T5 · ★3", "Lv 17"). */
export const UpgradeTag = ({ text }: { text: string }) => (
  <span class="bg-muted text-foreground ml-auto shrink-0 rounded-sm px-1.5 py-0.5 text-[11px] tabular-nums">
    {text}
  </span>
);
