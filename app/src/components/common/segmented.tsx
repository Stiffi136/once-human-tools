import { component$, type QRL } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";

export interface SegmentedProps {
  label: string;
  values: number[];
  value: number;
  onChange$: QRL<(value: number) => void>;
}

/**
 * A row of joined buttons to choose one number (tier, stars). Exactly one button is marked
 * (`aria-checked` and the primary colors); hover and focus never use the primary colors.
 *
 * Qwik: pass `value` and `values` as plain copies (a local `const`, not `row.tier` or `res.star`)
 * and a `key` with the slot or weapon. A member of a const or of a store is an immutable prop:
 * the buttons would not follow a click. See "Qwik pitfalls in this project" in docs/development.md.
 */
export const Segmented = component$<SegmentedProps>(
  ({ label, values, value, onChange$ }) => (
    <div class="flex items-center gap-2">
      <span class="text-muted-foreground text-xs">{label}</span>
      <div
        role="radiogroup"
        aria-label={label}
        class="bg-background inline-flex rounded-md border p-0.5"
      >
        {values.map((x) => (
          <button
            key={x}
            type="button"
            role="radio"
            aria-checked={x === value}
            class={cn(
              "focus-visible:ring-ring h-6 min-w-7 rounded-sm px-1.5 text-xs font-medium tabular-nums transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
              x === value
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
            onClick$={() => onChange$(x)}
          >
            {x}
          </button>
        ))}
      </div>
    </div>
  ),
);
