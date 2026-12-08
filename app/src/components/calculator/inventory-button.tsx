import { component$, type QRL } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuPackageCheck, LuPackagePlus } from "@qwikest/icons/lucide";
import { inlineTranslate } from "qwik-speak";

/**
 * Puts the selected item (weapon, mod, armor part with its upgrade state) into the
 * inventory, or shows that the inventory has it.
 */
export const InventoryButton = component$<{
  inInventory: boolean;
  onAdd$: QRL<() => void>;
}>(({ inInventory, onAdd$ }) => {
  const t = inlineTranslate();
  const title = inInventory
    ? t("calc.inv.has@@In your inventory (with this upgrade state)")
    : t("calc.inv.add@@Add to inventory");
  return (
    <button
      type="button"
      disabled={inInventory}
      aria-label={title}
      title={title}
      class={cn(
        "focus-visible:ring-ring flex size-7 items-center justify-center rounded-sm transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
        inInventory
          ? "text-emerald-400"
          : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
      onClick$={() => onAdd$()}
    >
      {inInventory ? (
        <LuPackageCheck class="size-4" />
      ) : (
        <LuPackagePlus class="size-4" />
      )}
    </button>
  );
});
