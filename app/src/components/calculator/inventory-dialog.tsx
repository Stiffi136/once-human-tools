import { component$, type QRL, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import {
  LuCrosshair,
  LuLayoutGrid,
  LuPackagePlus,
  LuTrash2,
} from "@qwikest/icons/lucide";
import { inlineTranslate } from "qwik-speak";
import { removeInventoryItem, type InventoryItem } from "../../lib/builds";
import type { ModSlot } from "../../lib/mods";
import { Dialog } from "../common/dialog";
import { ITEM_QUALITY, MOD_QUALITY, qualityOf } from "../common/quality";
import { GameIcon } from "../game-icon/game-icon";
import { Button } from "../ui";
import { SlotGlyph } from "./slot-glyph";
import { WEAPON_FRAME } from "./weapon-picker";

/** Display data of an inventory item from the game data (plain data). */
export interface InventoryView {
  name: string;
  /** Second line: weapon type, mod variant, armor set. */
  sub: string;
  quality: number;
  icons: string[];
  /** Slot of a mod or an armor part ("weapon" for weapons and weapon mods). */
  slot: ModSlot;
}

export interface InventoryDialogProps {
  show: Signal<boolean>;
  /** The inventory (a store: notes are changed in place, the list is replaced on delete). */
  inventory: { list: InventoryItem[] };
  /** Display data by item id; an item without an entry is not in the game data (any more). */
  views: Record<string, InventoryView>;
  /** Number of items of the build on screen that the inventory does not have yet. */
  missing: number;
  /** Add the weapon, mods and armor parts of the build on screen. */
  onAddCurrent$: QRL<() => void>;
  /** Open the quick add view of the mods (mod-quickadd-dialog.tsx). */
  onQuickAdd$: QRL<() => void>;
}

const KINDS = ["weapon", "melee", "mod", "armor", "deviation"] as const;

/** The player's own items: list by kind, note per item, delete; add the current equipment. */
export const InventoryDialog = component$<InventoryDialogProps>(
  ({ show, inventory, views, missing, onAddCurrent$, onQuickAdd$ }) => {
    const t = inlineTranslate();
    const kindTitle = {
      weapon: t("calc.inv.weapons@@Weapons"),
      melee: t("calc.inv.melee@@Melee weapons"),
      mod: t("calc.inv.mods@@Mods"),
      armor: t("calc.inv.armor@@Armor parts"),
      deviation: t("calc.inv.deviations@@Combat deviations"),
    };
    const slotLabel: Record<ModSlot, string> = {
      weapon: t("calc.mod.slot.weapon@@Weapon"),
      helmet: t("calc.mod.slot.helmet@@Helmet"),
      mask: t("calc.mod.slot.mask@@Mask"),
      top: t("calc.mod.slot.top@@Top"),
      gloves: t("calc.mod.slot.gloves@@Gloves"),
      bottoms: t("calc.mod.slot.bottoms@@Bottoms"),
      shoes: t("calc.mod.slot.shoes@@Shoes"),
    };
    const unknown = t("calc.inv.unknown@@Not in the game data");

    const tag = (x: InventoryItem) => {
      if (x.kind === "deviation") {
        const n = x.rating;
        return t("deviation.ratingTag@@Rating {{n}}", { n: n });
      }
      const level = x.kind === "mod" ? x.level : 0;
      return x.kind === "mod"
        ? t("calc.mod.levelTag@@Lv {{n}}", { n: level }) + (x.shiny ? " ✦" : "")
        : `T${x.tier} · ★${x.star}`;
    };

    return (
      <Dialog
        show={show}
        title={t("calc.inv.title@@Inventory")}
        description={t(
          "calc.inv.hint2@@Your own weapons (guns and melee), mods, armor parts and combat deviations with their upgrade state. When you fill a slot, the items for this slot come first.",
        )}
        closeLabel={t("calc.close@@Close")}
      >
        {show.value && (
          <div class="flex flex-col gap-5">
            {inventory.list.length === 0 && (
              <p class="text-muted-foreground rounded-md border border-dashed px-4 py-6 text-center text-sm text-pretty">
                {t(
                  "calc.inv.none@@The inventory is empty. Add the equipment of the build on screen with the button below, or single items with the package button next to a weapon, mod or armor part.",
                )}
              </p>
            )}
            {KINDS.map((kind) => {
              const items = inventory.list.filter((x) => x.kind === kind);
              if (!items.length) return null;
              return (
                <section key={kind} class="flex flex-col gap-1.5">
                  <h3 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    {kindTitle[kind]}{" "}
                    <span class="tabular-nums">({items.length})</span>
                  </h3>
                  {items.map((x) => {
                    const v = views[x.id];
                    const q = v
                      ? qualityOf(
                          kind === "mod" ? MOD_QUALITY : ITEM_QUALITY,
                          v.quality,
                        )
                      : null;
                    return (
                      <div
                        key={x.id}
                        class="bg-background flex items-center gap-3 rounded-md border px-3 py-1.5"
                      >
                        {kind === "weapon" || kind === "melee" ? (
                          <GameIcon
                            name={v?.icons}
                            class="h-8 w-16"
                            frame={WEAPON_FRAME}
                          >
                            <LuCrosshair class="size-4" />
                          </GameIcon>
                        ) : (
                          <GameIcon
                            name={v?.icons}
                            class={cn(
                              "size-8",
                              kind === "armor" && "bg-muted/60 rounded-sm",
                              kind === "deviation" &&
                                "bg-muted/60 overflow-hidden rounded-full",
                            )}
                            tint={
                              kind === "mod"
                                ? "var(--color-primary)"
                                : undefined
                            }
                          >
                            <SlotGlyph
                              slot={v?.slot ?? "weapon"}
                              class="size-4"
                            />
                          </GameIcon>
                        )}
                        <div class="flex w-56 min-w-0 flex-col">
                          <span
                            class={cn(
                              "truncate text-sm font-medium",
                              q ? q.text : "text-muted-foreground",
                            )}
                          >
                            {v ? v.name : unknown}
                          </span>
                          <span class="text-muted-foreground truncate text-xs">
                            {v &&
                              [
                                kind === "weapon" ||
                                kind === "melee" ||
                                kind === "deviation"
                                  ? ""
                                  : slotLabel[v.slot],
                                v.sub,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                          </span>
                        </div>
                        <span class="bg-muted w-20 shrink-0 rounded-sm px-1.5 py-0.5 text-center text-[11px] tabular-nums">
                          {tag(x)}
                        </span>
                        <input
                          type="text"
                          maxLength={80}
                          aria-label={t("calc.inv.note@@Own name or note")}
                          placeholder={t("calc.inv.note@@Own name or note")}
                          class="border-input bg-card placeholder:text-muted-foreground/60 focus-visible:ring-ring h-7 min-w-0 flex-1 rounded-md border px-2 text-xs focus-visible:ring-1 focus-visible:outline-hidden"
                          value={x.note}
                          onInput$={(_, el) => (x.note = el.value)}
                        />
                        <button
                          type="button"
                          class="text-muted-foreground hover:bg-accent focus-visible:ring-ring flex size-7 shrink-0 items-center justify-center rounded-sm hover:text-red-400 focus-visible:ring-1 focus-visible:outline-hidden"
                          aria-label={t(
                            "calc.inv.delete@@Remove from inventory",
                          )}
                          title={t("calc.inv.delete@@Remove from inventory")}
                          onClick$={() =>
                            (inventory.list = removeInventoryItem(
                              inventory.list,
                              x.id,
                            ))
                          }
                        >
                          <LuTrash2 class="size-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </div>
        )}
        <div q:slot="footer" class="flex items-center gap-3 border-t px-4 py-3">
          <Button
            size="sm"
            look="outline"
            class="h-8 gap-1.5 px-2.5 text-xs"
            disabled={missing === 0}
            onClick$={() => onAddCurrent$()}
          >
            <LuPackagePlus class="size-3.5" />
            {t("calc.inv.addCurrent@@Add the equipment of this build")}
          </Button>
          <Button
            size="sm"
            look="outline"
            class="h-8 gap-1.5 px-2.5 text-xs"
            data-quickadd-open=""
            title={t(
              "quickadd.openHint@@All mods as in the mod overview of the game: click the level of each mod you have.",
            )}
            onClick$={() => onQuickAdd$()}
          >
            <LuLayoutGrid class="size-3.5" />
            {t("quickadd.open@@Quick add mods")}
          </Button>
          <span class="text-muted-foreground text-xs">
            {missing > 0
              ? t(
                  "calc.inv.missing@@Items of this build that are not in the inventory: {{n}}",
                  { n: missing },
                )
              : t(
                  "calc.inv.allThere@@All items of this build are in the inventory.",
                )}
          </span>
        </div>
      </Dialog>
    );
  },
);
