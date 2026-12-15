import {
  $,
  component$,
  noSerialize,
  sync$,
  useSignal,
  useTask$,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { isServer } from "@builder.io/qwik/build";
import { cn } from "@qwik-ui/utils";
import { LuArrowDownWideNarrow, LuLock, LuTrash2 } from "@qwikest/icons/lucide";
import { inlineTranslate } from "qwik-speak";
import type { Value } from "../../lib/bindict";
import type { InventoryItem } from "../../lib/builds";
import { tableByKey } from "../../lib/data";
import { keywordIconNames } from "../../lib/icons";
import {
  loadModCollection,
  ownedMods,
  setOwnedMod,
  SHINY_QUALITY,
  type ModCollection,
  type OwnedMod,
} from "../../lib/mod-collection";
import { coreLevelOf, type ModSlot } from "../../lib/mods";
import { Dialog } from "../common/dialog";
import { MOD_QUALITY, qualityOf } from "../common/quality";
import { GameIcon } from "../game-icon/game-icon";
import { Skeleton, Switch } from "../ui";
import { quickAddTabs, typedLevel } from "./mod-quickadd-view";
import type { ModContext } from "./mod-view";
import { SlotGlyph } from "./slot-glyph";

export interface ModQuickAddDialogProps {
  show: Signal<boolean>;
  /** The inventory (a store: the list is replaced on every input). */
  inventory: { list: InventoryItem[] };
  ctx: Signal<NoSerialize<ModContext> | undefined>;
}

/** Rarity colour of a tile: mod quality 1 common … 5 legendary, 7 shiny (global.css). */
const tileTone = (quality: number): string =>
  quality === SHINY_QUALITY
    ? "var(--color-quality-shiny)"
    : `var(--color-quality-frame-${Math.max(0, quality - 1)})`;

/** Size of the level popover in px (to decide where it opens). */
const POP_WIDTH = 272;
const POP_HEIGHT = 190;
/** Digits typed within this time belong to one level ("1", "3": 13). */
const TYPE_MS = 1500;

/**
 * Keys that must not do their default while a tile has the focus: the arrows (they move between
 * the tiles, not the scroll bar) and Escape while a level popover is open (it closes the popover,
 * not the dialog: the modal closes on the cancel event of an Escape that nobody prevented).
 */
const blockKeys = sync$((ev: KeyboardEvent, el: HTMLElement): void => {
  if (ev.key === "Escape" && el.querySelector("[data-qa-pop]")) {
    ev.preventDefault();
    ev.stopPropagation();
  } else if (
    ev.key.startsWith("Arrow") &&
    (ev.target as HTMLElement).hasAttribute("data-qa-btn")
  )
    ev.preventDefault();
});

/**
 * Quick add of mods: the mod collection as in the game (tabs per slot, a group per core effect, a
 * tile per mod). A click on a tile opens the levels and the shiny switch; the level can also be
 * typed. Every input goes to the inventory at once (a mod is there once, see setOwnedMod).
 */
export const ModQuickAddDialog = component$<ModQuickAddDialogProps>(
  ({ show, inventory, ctx }) => {
    const t = inlineTranslate();
    const collection = useSignal<NoSerialize<ModCollection>>();
    const keywordIcons = useSignal<Record<number, string>>({});
    const tab = useSignal<ModSlot>("weapon");
    const genre = useSignal(0);
    const open = useSignal<{
      code: string;
      right: boolean;
      up: boolean;
    } | null>(null);
    /** The inventory state that the game order was made of (null: the order of the game data). */
    const sortedBy = useSignal<NoSerialize<Map<string, OwnedMod>> | null>(null);
    const typed = useSignal({ code: "", digits: "", at: 0 });

    useTask$(async ({ track }) => {
      const on = track(() => show.value);
      const c = track(() => ctx.value);
      if (!on) {
        open.value = null;
        return;
      }
      if (!c || isServer) return;
      const [col, tabs] = await Promise.all([
        loadModCollection(tableByKey, c.data.mods),
        tableByKey("client/effect_keyword_tab_config_data").catch(() => null),
      ]);
      collection.value = noSerialize(col);
      keywordIcons.value = tabs
        ? keywordIconNames(tabs as Record<string, Record<string, Value>>)
        : {};
    });

    const setLevel = $((code: string, level: number) => {
      const o = ownedMods(inventory.list).get(code);
      inventory.list = setOwnedMod(inventory.list, code, {
        level,
        shiny: !!o?.shiny,
      });
    });
    const setShiny = $((code: string, shiny: boolean) => {
      const o = ownedMods(inventory.list).get(code);
      if (!o) return;
      inventory.list = setOwnedMod(inventory.list, code, {
        level: o.level,
        shiny,
      });
    });
    const remove = $((code: string) => {
      inventory.list = setOwnedMod(inventory.list, code, null);
    });
    const toggle = $((code: string, el: HTMLElement) => {
      if (open.value?.code === code) {
        open.value = null;
        return;
      }
      const box = el.getBoundingClientRect();
      const frame = (
        el.closest("dialog") ?? document.body
      ).getBoundingClientRect();
      open.value = {
        code,
        right: box.left + POP_WIDTH > frame.right - 16,
        up:
          box.bottom + POP_HEIGHT > frame.bottom - 16 &&
          box.top - POP_HEIGHT > frame.top + 16,
      };
    });

    const onKey = $((ev: KeyboardEvent, root: HTMLElement) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const target = ev.target as HTMLElement;
      const tile = target.closest<HTMLElement>("[data-qa-tile]");
      const key = ev.key;
      if (key === "Escape") {
        if (open.value) {
          open.value = null;
          tile?.querySelector<HTMLElement>("[data-qa-btn]")?.focus();
        }
        return;
      }
      const code = tile?.dataset.qaTile;
      if (!tile || !code) return;
      if (/^[0-9]$/.test(key)) {
        const max = Number(root.dataset.maxLevel) || 1;
        const now = Date.now();
        const before = typed.value;
        const r = typedLevel(
          before.code === code && now - before.at < TYPE_MS
            ? before.digits
            : "",
          key,
          max,
        );
        typed.value = { code, digits: r.digits, at: now };
        if (r.level) return setLevel(code, r.level);
      } else if (key === "s" || key === "S") {
        const o = ownedMods(inventory.list).get(code);
        if (o && tile.dataset.hasShiny !== undefined)
          return setShiny(code, !o.shiny);
      } else if (key === "Delete" || key === "Backspace") {
        return remove(code);
      } else if (
        key.startsWith("Arrow") &&
        target.hasAttribute("data-qa-btn")
      ) {
        // the nearest tile in the direction of the arrow
        const from = target.getBoundingClientRect();
        const cx = from.left + from.width / 2;
        const cy = from.top + from.height / 2;
        let best: HTMLElement | null = null;
        let bestScore = Infinity;
        for (const b of root.querySelectorAll<HTMLElement>("[data-qa-btn]")) {
          if (b === target) continue;
          const r = b.getBoundingClientRect();
          const dx = r.left + r.width / 2 - cx;
          const dy = r.top + r.height / 2 - cy;
          const row = Math.abs(dy) < from.height / 2;
          const ok =
            key === "ArrowRight"
              ? row && dx > 0
              : key === "ArrowLeft"
                ? row && dx < 0
                : key === "ArrowDown"
                  ? !row && dy > 0
                  : !row && dy < 0;
          if (!ok) continue;
          const score =
            key === "ArrowLeft" || key === "ArrowRight"
              ? Math.abs(dx)
              : Math.abs(dy) * 4 + Math.abs(dx);
          if (score < bestScore) {
            bestScore = score;
            best = b;
          }
        }
        if (best) {
          open.value = null;
          best.focus();
        }
      }
    });

    const slotLabel: Record<ModSlot, string> = {
      weapon: t("calc.mod.slot.weapon@@Weapon"),
      helmet: t("calc.mod.slot.helmet@@Helmet"),
      mask: t("calc.mod.slot.mask@@Mask"),
      top: t("calc.mod.slot.top@@Top"),
      gloves: t("calc.mod.slot.gloves@@Gloves"),
      bottoms: t("calc.mod.slot.bottoms@@Bottoms"),
      shoes: t("calc.mod.slot.shoes@@Shoes"),
    };
    const shinyLabel = t("calc.mod.shiny@@Shiny");
    const removeLabel = t("quickadd.remove@@Not in my inventory");
    const lockedLabel = t("quickadd.locked@@not in the inventory");

    const c = ctx.value;
    const col = collection.value;
    const order = sortedBy.value ?? null;
    const tabs =
      show.value && c && col
        ? quickAddTabs(c, col, inventory.list, { order })
        : [];
    const active = tabs.find((x) => x.slot === tab.value) ?? tabs[0];
    const section =
      active?.sections.find((x) => x.genre === genre.value) ??
      active?.sections[0];
    const maxLevel = c?.data.maxLevel ?? 1;
    const levels = Array.from({ length: maxLevel }, (_, i) => i + 1);
    const openNow = open.value;
    const modCount = inventory.list.filter((x) => x.kind === "mod").length;
    const tabKey = `${active?.slot ?? ""}:${section?.genre ?? 0}`;

    return (
      <Dialog
        show={show}
        size="xl"
        title={t("quickadd.title@@Quick add mods")}
        description={t(
          "quickadd.hint@@Your mods as in the mod overview of the game. Click a tile and choose the level, or type it. Every input goes to the inventory at once.",
        )}
        closeLabel={t("calc.close@@Close")}
      >
        {show.value && (
          <div
            data-qa-root=""
            data-max-level={maxLevel}
            data-derived={col ? col.derived.join(",") : undefined}
            class="flex min-h-full flex-col"
            onKeyDown$={[blockKeys, onKey]}
            onClick$={(ev) => {
              if (
                open.value &&
                !(ev.target as HTMLElement).closest(
                  "[data-qa-btn],[data-qa-pop]",
                )
              )
                open.value = null;
            }}
          >
            {/* the tabs of the game: a slot each; the weapon tab has a tab per keyword */}
            <div class="bg-card sticky -top-4 z-30 -mx-4 -mt-4 flex flex-col gap-2 border-b px-4 pt-3 pb-2">
              <div
                class="flex flex-wrap items-end gap-x-1 gap-y-2"
                role="tablist"
              >
                {tabs.map((x) => {
                  const on = x.slot === active?.slot;
                  const owned = x.owned;
                  const total = x.total;
                  return (
                    <button
                      key={x.slot}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      data-qa-tab={x.slot}
                      class={cn(
                        "focus-visible:ring-ring flex items-center gap-2 rounded-t-md border-b-2 px-2.5 py-2 text-sm font-medium transition-colors focus-visible:ring-1 focus-visible:outline-hidden min-[1500px]:px-3.5",
                        on
                          ? "border-primary bg-primary/10 text-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground border-transparent",
                      )}
                      onClick$={() => {
                        tab.value = x.slot;
                        open.value = null;
                      }}
                    >
                      <SlotGlyph slot={x.slot} class="size-4" />
                      {slotLabel[x.slot]}
                      <span
                        class={cn(
                          "rounded-sm px-1 text-[11px] tabular-nums",
                          owned
                            ? "bg-primary/20 text-primary"
                            : "bg-muted text-muted-foreground",
                        )}
                        title={t(
                          "quickadd.count@@In the inventory: {{owned}} of {{total}}",
                          { owned: owned, total: total },
                        )}
                      >
                        {owned}/{total}
                      </span>
                    </button>
                  );
                })}
                <div class="ml-auto flex items-center gap-1.5 pb-1.5">
                  <button
                    type="button"
                    data-qa-sort=""
                    data-qa-order={order ? "game" : "data"}
                    aria-pressed={!!order}
                    class={cn(
                      "hover:bg-accent hover:text-foreground focus-visible:ring-ring flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs focus-visible:ring-1 focus-visible:outline-hidden",
                      order
                        ? "border-primary/60 text-foreground"
                        : "text-muted-foreground",
                    )}
                    title={t(
                      "quickadd.sortHint@@As the game shows them: your mods first, by rarity and level. The order stays while you enter levels; click again to sort again.",
                    )}
                    onClick$={() => {
                      open.value = null;
                      sortedBy.value = noSerialize(ownedMods(inventory.list));
                    }}
                  >
                    <LuArrowDownWideNarrow class="size-3.5" />
                    {order
                      ? t("quickadd.sortAgain@@Sort again as in the game")
                      : t("quickadd.sort@@Sort as in the game")}
                  </button>
                  {order && (
                    <button
                      type="button"
                      data-qa-unsort=""
                      class="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring h-7 rounded-md border px-2 text-xs focus-visible:ring-1 focus-visible:outline-hidden"
                      onClick$={() => {
                        open.value = null;
                        sortedBy.value = null;
                      }}
                    >
                      {t("quickadd.unsort@@Order of the game data")}
                    </button>
                  )}
                </div>
              </div>
              {active && active.sections.length > 1 && (
                <div class="flex flex-wrap items-center gap-1" role="tablist">
                  {active.sections.map((x) => {
                    const on = x.genre === section?.genre;
                    const icon = String(keywordIcons.value[x.genre] ?? "");
                    return (
                      <button
                        key={x.genre}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        data-qa-genre={x.genre}
                        class={cn(
                          "focus-visible:ring-ring flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                          on
                            ? "border-primary bg-primary/10 text-foreground"
                            : "text-muted-foreground hover:text-foreground bg-background hover:border-zinc-600",
                        )}
                        onClick$={() => {
                          genre.value = x.genre;
                          open.value = null;
                        }}
                      >
                        {icon && (
                          <GameIcon
                            key={`kw:${x.genre}`}
                            name={icon}
                            class="size-4"
                            plain
                          />
                        )}
                        {x.label}
                        <span class="text-muted-foreground tabular-nums">
                          {x.owned}/{x.total}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {!section && (
              <div class="flex flex-col gap-3 py-4" aria-busy="true">
                <span class="sr-only">
                  {t("calc.mod.loading@@Loading the mods …")}
                </span>
                <Skeleton class="h-40 w-full" />
                <Skeleton class="h-40 w-full" />
              </div>
            )}

            {section?.groups.map((g) => (
              <section
                key={`${tabKey}:${g.entry}`}
                data-qa-group={g.entry}
                class="grid grid-cols-[13.5rem_minmax(0,1fr)] border-b last:border-b-0"
              >
                {/* the core effect: its name on its big icon, as in the game */}
                <div class="relative flex min-h-36 flex-col items-center justify-center gap-1 overflow-hidden px-3 py-4 text-center">
                  {g.emblem && (
                    <GameIcon
                      key={`emblem:${g.entry}`}
                      name={String(g.emblem)}
                      // a light silhouette, whatever the colours of the picture are
                      class="pointer-events-none absolute top-1/2 left-1/2 size-40 -translate-x-1/2 -translate-y-1/2 opacity-15 [&>img]:brightness-0 [&>img]:invert"
                      plain
                    />
                  )}
                  <h3 class="relative text-base leading-tight font-medium text-balance">
                    {g.name}
                  </h3>
                  <span
                    class={cn(
                      "relative text-xs tabular-nums",
                      g.owned ? "text-primary" : "text-muted-foreground",
                    )}
                  >
                    {g.owned}/{g.tiles.length}
                  </span>
                </div>
                <div class="my-4 grid max-w-[68rem] grid-cols-6 content-start gap-2 border-l pl-4">
                  {g.tiles.map((x) => {
                    const code = x.code;
                    const owned = x.level > 0;
                    const isOpen = openNow?.code === code;
                    const shinyOn = !!x.shiny;
                    const levelNow = Number(x.level);
                    const copies = Number(x.copies);
                    return (
                      <div
                        key={`${tabKey}:${code}`}
                        data-qa-tile={code}
                        data-has-shiny={x.hasShiny ? "" : undefined}
                        class="relative"
                      >
                        <button
                          type="button"
                          data-qa-btn=""
                          data-level={x.level}
                          data-shiny={shinyOn ? "" : undefined}
                          data-owned={owned ? "" : undefined}
                          aria-expanded={isOpen}
                          aria-label={
                            owned
                              ? `${x.title}, ${t("calc.mod.levelTag@@Lv {{n}}", { n: levelNow })}${shinyOn ? `, ${shinyLabel}` : ""}`
                              : `${x.title}, ${lockedLabel}`
                          }
                          title={x.title}
                          style={`--tile:${tileTone(x.quality)}`}
                          class={cn(
                            "mod-tile group/tile relative block aspect-square w-full overflow-hidden rounded-sm text-left outline-hidden transition-[filter,box-shadow]",
                            "focus-visible:ring-primary hover:brightness-125 focus-visible:ring-2",
                            isOpen && "ring-primary ring-2",
                          )}
                          onClick$={(_, el) => toggle(code, el)}
                        >
                          {/* the rhombus with the icon of the mod's family */}
                          <span class="mod-tile-rhombus absolute top-1/2 left-1/2 size-[60%] -translate-x-1/2 -translate-y-1/2 rotate-45" />
                          <GameIcon
                            key={`icon:${code}`}
                            name={String(x.icon)}
                            class="absolute top-1/2 left-1/2 size-[36%] -translate-x-1/2 -translate-y-1/2"
                            tint={owned ? "#f6efe2" : "#77756f"}
                          >
                            <SlotGlyph slot={active!.slot} class="size-1/2" />
                          </GameIcon>
                          {/* top left: the level in a small rhombus, a lock without the mod */}
                          <span class="absolute top-[3%] left-[3%] flex size-[25%] items-center justify-center">
                            <span
                              class={cn(
                                "absolute inset-[12%] rotate-45 border",
                                owned
                                  ? "border-white/15 bg-black/60"
                                  : "border-white/10 bg-black/40",
                              )}
                            />
                            {owned ? (
                              <span
                                data-qa-level=""
                                class="relative text-[13cqw] leading-none font-semibold text-white tabular-nums drop-shadow-[0_1px_1px_rgb(0_0_0/0.9)]"
                              >
                                {x.level}
                              </span>
                            ) : (
                              <LuLock class="relative size-[42%] text-zinc-500" />
                            )}
                          </span>
                          {shinyOn && (
                            <span
                              class="absolute top-[4%] right-[5%] text-[11cqw] leading-none text-(--color-quality-shiny) drop-shadow-[0_1px_1px_rgb(0_0_0/0.9)]"
                              aria-hidden="true"
                            >
                              ✦
                            </span>
                          )}
                          {copies > 1 && (
                            <span
                              class="absolute right-[5%] bottom-[14%] rounded-sm bg-black/60 px-1 text-[10px] leading-4 text-zinc-300 tabular-nums"
                              title={t(
                                "quickadd.copies@@Entries of this mod in the inventory: {{n}}. The tile shows the highest level; an input here keeps one entry.",
                                { n: copies },
                              )}
                            >
                              ×{copies}
                            </span>
                          )}
                          <span
                            class={cn(
                              "absolute inset-x-0 bottom-0 truncate px-1 pb-[3%] text-center text-[11px] leading-tight",
                              owned
                                ? "text-white/85 drop-shadow-[0_1px_1px_rgb(0_0_0/0.9)]"
                                : "text-zinc-500",
                            )}
                          >
                            {x.variant}
                          </span>
                        </button>
                        {isOpen && (
                          <div
                            data-qa-pop=""
                            role="group"
                            aria-label={x.title}
                            class={cn(
                              "bg-popover absolute z-20 flex w-68 flex-col gap-2 rounded-md border border-zinc-600 p-2.5 shadow-2xl",
                              openNow.right ? "right-0" : "left-0",
                              openNow.up ? "bottom-full mb-1" : "top-full mt-1",
                            )}
                          >
                            <span class="truncate text-xs font-medium">
                              {x.title}
                            </span>
                            <div class="grid grid-cols-6 gap-1">
                              {levels.map((l) => {
                                const on = l === x.level;
                                return (
                                  <button
                                    key={l}
                                    type="button"
                                    data-qa-set={l}
                                    aria-pressed={on}
                                    class={cn(
                                      "focus-visible:ring-ring h-8 rounded-sm border text-sm font-medium tabular-nums transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                                      on
                                        ? "border-primary bg-primary text-primary-foreground"
                                        : cn(
                                            "bg-background hover:bg-accent border-zinc-700",
                                            qualityOf(
                                              MOD_QUALITY,
                                              coreLevelOf(c!.data, l),
                                            ).text,
                                          ),
                                    )}
                                    onClick$={() => setLevel(code, l)}
                                  >
                                    {l}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                data-qa-remove=""
                                disabled={!owned}
                                aria-label={removeLabel}
                                title={removeLabel}
                                class="text-muted-foreground hover:bg-accent focus-visible:ring-ring bg-background flex h-8 items-center justify-center rounded-sm border border-zinc-700 hover:text-red-400 focus-visible:ring-1 focus-visible:outline-hidden disabled:opacity-40 disabled:hover:bg-transparent"
                                onClick$={() => remove(code)}
                              >
                                <LuTrash2 class="size-3.5" />
                              </button>
                            </div>
                            <label
                              class={cn(
                                "flex items-center gap-2 text-xs",
                                owned && x.hasShiny
                                  ? "cursor-pointer"
                                  : "text-muted-foreground",
                              )}
                            >
                              <Switch
                                key={`shiny:${code}:${owned ? 1 : 0}`}
                                data-qa-shiny=""
                                checked={shinyOn}
                                disabled={!owned || !x.hasShiny}
                                onInput$={(_, el) => setShiny(code, el.checked)}
                              />
                              {shinyLabel}
                              <span class="text-muted-foreground ml-auto">
                                {t("quickadd.keys@@Keys: 1–{{max}}, S, Del", {
                                  max: maxLevel,
                                })}
                              </span>
                            </label>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
        <div
          q:slot="footer"
          class="text-muted-foreground flex items-center gap-4 border-t px-4 py-2.5 text-xs"
        >
          <span data-qa-count="" class="shrink-0 whitespace-nowrap">
            {t("quickadd.total@@Mods in the inventory: {{n}}", { n: modCount })}
          </span>
          <span class="text-pretty">
            {t(
              "quickadd.rules@@A tile stands for one mod, as in the game: it shows the highest level in the inventory, and an input keeps one entry of the mod. Keys on a tile: digits for the level, S for shiny, Del to remove, arrows to move.",
            )}
          </span>
        </div>
      </Dialog>
    );
  },
);
