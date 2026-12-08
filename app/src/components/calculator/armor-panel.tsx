import {
  $,
  component$,
  useComputed$,
  useSignal,
  useTask$,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuPlus, LuReplace, LuTrash2 } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import {
  defaultSetting,
  type Condition,
  type EffectSetting,
} from "../../lib/buff-effects";
import { PSI_INTENSITY, type ArmorSlot } from "../../lib/armor";
import {
  addInventoryItem,
  inInventory,
  type ArmorItem as InventoryArmor,
  type InventoryItem,
} from "../../lib/builds";
import { isAbsoluteBucket, type Bucket } from "../../lib/mods";
import {
  PickerDialog,
  PickerGroup,
  UpgradeTag,
  pickRowClass,
} from "../common/picker-dialog";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import { Section } from "../common/section";
import { Segmented } from "../common/segmented";
import { GameIcon } from "../game-icon/game-icon";
import { Button, Skeleton } from "../ui";
import { MAIN_ATTR } from "./bucket-labels";
import {
  CustomBonuses,
  EffectRow,
  KindBadge,
  fieldClass,
} from "./effect-controls";
import {
  armorResult,
  armorView,
  emptyArmorResult,
  type ArmorContext,
  type ArmorResult,
  type ArmorState,
  type EffectView,
} from "./armor-view";
import { GameText } from "./game-text";
import { InventoryButton } from "./inventory-button";
import { SlotGlyph } from "./slot-glyph";

/** Flat values (Psi Intensity, stacks) are shown as numbers, the rest as percent. */
const isAbsolute = (bucket: string) => isAbsoluteBucket(bucket as Bucket);

/** Box of an armor picture (the pictures are coloured, on transparent). */
const ICON_BOX = "bg-muted/60 rounded-sm";

export interface ArmorPanelProps {
  /** Game data of the armor (armorContext(await loadArmor(tableByKey), translator)). */
  ctx: Signal<NoSerialize<ArmorContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  /** The build: the panel reads and changes its armor state (`build.armor`). */
  build: { armor: ArmorState };
  /** The player's own items: the picker offers the armor parts first; the panel adds parts. */
  inventory: { list: InventoryItem[] };
  /**
   * Output: the bonuses of the worn armor for the damage model. Set by the panel whenever
   * the armor, a switch or an own bonus changes.
   */
  result: Signal<ArmorResult>;
  /**
   * Display names of the buckets (key = bucket id, e.g. "statusDmg", "kw.burn.dmg"), see
   * bucketLabels in bucket-labels.ts. A bucket without a name shows its id.
   */
  labels?: Record<string, string>;
}

export const ArmorPanel = component$<ArmorPanelProps>(
  ({ ctx, status, build, inventory, result, labels }) => {
    const t = inlineTranslate();
    // text helpers: the inline plugin wants params as `key: variable` pairs
    const piecesText = (n: number, m: number) =>
      t("armor.pieces@@{{n}} of {{m}} pieces", { n: n, m: m });
    const piecesBadge = (n: number) =>
      t("armor.piecesBadge@@{{n}} pcs", { n: n });
    const fn = useFormatNumber();
    const active = useSignal(0);
    const search = useSignal("");
    const setFilter = useSignal("");
    const picking = useSignal(false);

    const view = useComputed$(() => {
      const c = ctx.value;
      return c ? armorView(c, build.armor) : null;
    });

    // hand the bonuses to the calculator
    const res = useComputed$(() =>
      view.value ? armorResult(view.value, build.armor) : emptyArmorResult(),
    );
    useTask$(({ track }) => {
      result.value = track(() => res.value);
    });

    /** Parts of the active slot, and their sets for the filter. */
    const slotItems = useComputed$(() => {
      const c = ctx.value;
      const slot = build.armor.slots[active.value]?.slot;
      if (!c || !slot) return { items: [], sets: [] as string[] };
      const items = c.items
        .filter((x) => x.slot === slot)
        .map((x) => ({ ...x }));
      const sets = [
        ...new Set(items.map((x) => x.setName).filter(Boolean)),
      ].sort((a, b) => a.localeCompare(b));
      return { items, sets };
    });

    const list = useComputed$(() => {
      const q = search.value.trim().toLowerCase();
      const set = setFilter.value;
      return slotItems.value.items.filter(
        (x) => (!q || x.search.includes(q)) && (!set || x.setName === set),
      );
    });

    /** Inventory parts for the active slot, with the display data of the part. */
    const owned = useComputed$(() => {
      const c = ctx.value;
      const slot = build.armor.slots[active.value]?.slot;
      if (!c || !slot) return [];
      const q = search.value.trim().toLowerCase();
      const byId = new Map(c.items.map((x) => [x.id, x]));
      return inventory.list
        .filter((x): x is InventoryArmor => x.kind === "armor")
        .map((x) => ({ item: { ...x }, part: byId.get(x.partId) }))
        .filter(
          (x) =>
            x.part?.slot === slot &&
            (!q ||
              x.part.search.includes(q) ||
              x.item.note.toLowerCase().includes(q)),
        )
        .map((x) => ({ ...x.item, ...x.part!, id: x.item.id }));
    });

    const openPicker = $((i: number) => {
      active.value = i;
      search.value = "";
      setFilter.value = "";
      picking.value = true;
    });

    const p1 = (x: number, sign = true) =>
      `${sign && x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
    const n0 = (x: number) => fn(Math.round(x));
    /** Effect value: percent for rates, number for flat values. */
    const pv = (bucket: string, x: number) =>
      isAbsolute(bucket)
        ? `${x > 0 ? "+" : ""}${fn(x, { maximumFractionDigits: 1 })}`
        : p1(x);

    const slotLabel: Record<ArmorSlot, string> = {
      helmet: t("armor.slot.helmet@@Helmet"),
      mask: t("armor.slot.mask@@Mask"),
      top: t("armor.slot.top@@Top"),
      gloves: t("armor.slot.gloves@@Gloves"),
      bottoms: t("armor.slot.bottoms@@Bottoms"),
      shoes: t("armor.slot.shoes@@Shoes"),
    };
    /** Name of a bucket (from the calculator); without a name the id is shown. */
    const bucketLabel = (b: string) => labels?.[b] ?? b;
    const condLabel = (c: Condition): string => {
      const n = c.value ?? "?";
      switch (c.id) {
        case "hit":
          return t("armor.cond.hit@@on hit");
        case "hurt":
          return t("armor.cond.hurt@@when hit");
        case "kill":
          return t("armor.cond.kill@@on kill");
        case "death":
          return t("armor.cond.death@@on death");
        case "reload":
          return t("armor.cond.reload@@after reload");
        case "magazine":
          return t("armor.cond.magazine@@magazine ammo");
        case "hp":
          return t("armor.cond.hp@@HP threshold");
        case "hpLow":
          return t("armor.cond.hpLow@@lower HP");
        case "combat":
          return t("armor.cond.combat@@combat state");
        case "state":
          return t("armor.cond.state@@special state");
        case "buff":
          return t("armor.cond.buff@@buff active");
        case "targetStatus":
        case "debuff_type_checker":
          return t("armor.cond.targetStatus@@status effect");
        case "keyword":
          return t("armor.cond.keyword@@keyword trigger");
        case "counter":
          return t("armor.cond.counter@@counter");
        case "item":
        case "use_heal_item_pre_effect_check":
          return t("armor.cond.item@@item use");
        case "nearby":
          return t("armor.cond.nearby@@enemies within {{n}} m", { n: n });
        case "distance":
          return t("armor.cond.distance@@distance up to {{n}} m", { n: n });
        case "shield":
          return t("armor.cond.shield@@shield");
        case "behind":
          return t("armor.cond.behind@@from behind");
        case "weaponType":
          return t("armor.cond.weaponType@@weapon type");
        case "skill_checker":
          return t("armor.cond.skill@@skill use");
        case "scene_checker":
          return t("armor.cond.scene@@scene condition");
        case "on_air_dist_trigger":
          return t("armor.cond.air@@while airborne");
        case "unit_prototype_checker":
          return t("armor.cond.enemyType@@enemy type");
        case "attribute":
        case "property":
        case "scaling":
          return t("armor.cond.attribute@@attribute value");
        default:
          return c.id;
      }
    };

    const state = build.armor;
    const s = state.slots[active.value];
    const v = view.value;
    const part = v?.parts[active.value] ?? null;
    // plain copies: `part.tier` in JSX would be wrapped as a store prop and not update the child
    const partTiers = part ? [...part.tiers] : [];
    const partStars = part ? [...part.stars] : [];
    const partTier = part?.tier ?? 0;
    const partStar = part?.star ?? 0;
    const c = ctx.value;
    const activeSlotName = s ? slotLabel[s.slot] : "";
    const count = list.value.length;

    /** Switch, stacks and uptime of one effect (same controls as in the mod panel). */
    const effectRow = (e: EffectView) => {
      const key = e.key;
      const set = state.effects[key] ?? defaultSetting(e.effect);
      const x = e.effect;
      const perStack = pv(x.bucket, x.perStack);
      const maxStacks = x.maxStacks;
      const value = [
        x.value !== 0 ? pv(x.bucket, x.value) : "",
        x.perStack !== 0
          ? t("armor.perStack@@{{v}} per stack, max. {{n}}", {
              v: perStack,
              n: maxStacks,
            })
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      const conditions = x.conditions.map(condLabel);
      if (x.duration > 0)
        conditions.push(`${fn(x.duration, { maximumFractionDigits: 1 })} s`);
      return (
        <EffectRow
          key={key}
          label={
            bucketLabel(x.bucket) +
            (MAIN_ATTR.has(x.attr) ? "" : ` (${e.attrName})`)
          }
          value={value}
          conditions={conditions}
          setting={{ on: set.on, stacks: set.stacks, uptime: set.uptime }}
          maxStacks={x.maxStacks}
          conditional={x.conditions.length > 0 || x.duration > 0}
          onChange$={$((next: EffectSetting) => {
            build.armor.effects[key] = next;
          })}
        />
      );
    };

    /** Effects of one source: the ones in the damage model with controls, the rest as text. */
    const effectList = (effects: EffectView[]) => (
      <>
        {effects.some((e) => e.inModel) && (
          <ul class="mt-0.5 flex flex-col">
            {effects.filter((e) => e.inModel).map(effectRow)}
          </ul>
        )}
        {effects.some((e) => !e.inModel) && (
          <p class="text-muted-foreground/80 text-xs">
            {t("armor.notInModel@@Not in the damage model:")}{" "}
            {Array.from(
              new Set(
                effects
                  .filter((e) => !e.inModel)
                  .map(
                    (e) =>
                      `${e.attrName}${e.effect.target === "enemy" ? ` (${t("armor.onTarget@@on the target")})` : ""}`,
                  ),
              ),
            ).join(", ")}
          </p>
        )}
      </>
    );

    /** Own bonuses for a source whose effect the calculator cannot read. */
    const customList = (source: string) => (
      <div class="mt-1">
        <CustomBonuses
          list={state.custom[source] ?? []}
          labels={labels ?? {}}
          onAdd$={$(() => {
            const custom = build.armor.custom;
            if (!custom[source]) custom[source] = [];
            custom[source].push({ bucket: "weaponDmg", value: "0" });
          })}
        />
      </div>
    );

    const totals = res.value.totals;
    const psi = res.value.psiIntensity;
    const rowClass = "grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 py-2.5";

    return (
      <Section
        step="3"
        title={t("armor.heading@@Armor")}
        hint={t(
          "armor.hint@@Choose the armor parts. Set bonuses follow from the number of pieces of each set. Effects that the calculator can read from the game data are added to the bonuses; conditional effects are on by default with all stacks: set them to your situation.",
        )}
        contentClass="flex flex-col gap-3"
      >
        {status.value === "error" && (
          <p q:slot="actions" class="text-alert text-xs">
            {t("armor.loadError@@The armor could not be read.")}
          </p>
        )}
        {psi > 0 && (
          <span
            q:slot="actions"
            class="text-muted-foreground text-xs whitespace-nowrap"
          >
            {t("armor.psi@@Psi Intensity of the parts")}{" "}
            <span class="text-primary font-medium tabular-nums">{n0(psi)}</span>
          </span>
        )}

        {/* slots: one tile per slot, the active one shows its details below */}
        <div class="grid grid-cols-6 gap-1.5">
          {state.slots.map((x, i) => {
            const pv = v?.parts[i];
            const isActive = i === active.value;
            return (
              <button
                key={x.slot}
                type="button"
                title={pv ? `${pv.name} · ${pv.setName}` : undefined}
                aria-pressed={isActive}
                class={cn(
                  "focus-visible:ring-ring flex min-w-0 flex-col items-center gap-1 rounded-md border px-1.5 pt-2 pb-1.5 text-center transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                  isActive
                    ? "border-primary bg-primary/10"
                    : "bg-background hover:border-zinc-600",
                )}
                onClick$={() => {
                  if (!build.armor.slots[i].id && ctx.value)
                    return openPicker(i);
                  active.value = i;
                }}
              >
                {pv ? (
                  <GameIcon name={pv.icons} class={cn("size-8", ICON_BOX)}>
                    <SlotGlyph slot={x.slot} class="size-4" />
                  </GameIcon>
                ) : (
                  <span class="text-muted-foreground/60 flex size-8 items-center justify-center rounded-full border border-dashed border-zinc-600">
                    {x.id && !c ? (
                      <Skeleton class="size-4 rounded-full" />
                    ) : (
                      <SlotGlyph slot={x.slot} class="size-4" />
                    )}
                  </span>
                )}
                <span class="text-muted-foreground text-[10px] leading-none font-medium tracking-wide uppercase">
                  {slotLabel[x.slot]}
                </span>
                <span
                  class={cn(
                    "w-full truncate text-xs leading-tight",
                    pv
                      ? cn(
                          "font-medium",
                          qualityOf(ITEM_QUALITY, pv.quality).text,
                        )
                      : "text-muted-foreground/70",
                  )}
                >
                  {pv ? pv.name : t("armor.emptySlot@@Empty")}
                </span>
              </button>
            );
          })}
        </div>

        {status.value === "loading" && (
          <div class="flex flex-col gap-2" aria-busy="true">
            <span class="sr-only">
              {t("armor.loading@@Loading the armor …")}
            </span>
            <Skeleton class="h-10 w-full" />
          </div>
        )}

        {c && s && !part && (
          <div class="bg-background/60 flex items-center gap-3 rounded-md border border-dashed px-4 py-3">
            <span class="text-muted-foreground text-sm">
              {t("armor.emptyNamed@@No part in the slot “{{slot}}”.", {
                slot: activeSlotName,
              })}
            </span>
            <Button
              size="sm"
              look="outline"
              class="ml-auto h-7 gap-1.5 px-2.5 text-xs"
              onClick$={() => openPicker(active.value)}
            >
              <LuPlus class="size-3.5" />
              {t("armor.choose@@Choose part")}
            </Button>
          </div>
        )}

        {c && s && part && (
          <div class="bg-background/60 flex flex-col rounded-md border">
            {/* selected part */}
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2.5">
              <div class="flex min-w-0 items-center gap-3">
                <GameIcon
                  name={part.icons}
                  alt={part.name}
                  class={cn("size-9", ICON_BOX)}
                >
                  <SlotGlyph slot={part.slot} class="size-5" />
                </GameIcon>
                <div class="flex min-w-0 flex-col">
                  <span
                    class={cn(
                      "truncate text-sm leading-tight font-semibold",
                      qualityOf(ITEM_QUALITY, part.quality).text,
                    )}
                  >
                    {part.name}
                  </span>
                  <span class="text-muted-foreground text-xs">
                    {activeSlotName} ·{" "}
                    {part.setName || t("armor.noSet@@No set")}
                  </span>
                </div>
              </div>
              <div class="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2">
                <Segmented
                  label={t("armor.tier@@Tier")}
                  values={partTiers}
                  value={partTier}
                  onChange$={$((x: number) => {
                    build.armor.slots[active.value].tier = x;
                  })}
                />
                <Segmented
                  label={t("armor.star@@Stars")}
                  values={partStars}
                  value={partStar}
                  onChange$={$((x: number) => {
                    build.armor.slots[active.value].star = x;
                  })}
                />
                <div class="flex items-center gap-1">
                  <InventoryButton
                    inInventory={inInventory(inventory.list, {
                      kind: "armor",
                      partId: part.id,
                      tier: part.tier,
                      star: part.star,
                    })}
                    onAdd$={$(() => {
                      const x = build.armor.slots[active.value];
                      if (!x.id) return;
                      inventory.list = addInventoryItem(inventory.list, {
                        kind: "armor",
                        partId: x.id,
                        tier: x.tier,
                        star: x.star,
                      }).list;
                    })}
                  />
                  <Button
                    size="sm"
                    look="outline"
                    class="h-7 gap-1.5 px-2.5 text-xs"
                    onClick$={() => openPicker(active.value)}
                  >
                    <LuReplace class="size-3.5" />
                    {t("armor.change@@Change")}
                  </Button>
                  <Button
                    size="sm"
                    look="ghost"
                    class="text-muted-foreground size-7 p-0"
                    aria-label={t("armor.remove@@Remove")}
                    title={t("armor.remove@@Remove")}
                    onClick$={() => (build.armor.slots[active.value].id = null)}
                  >
                    <LuTrash2 class="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>

            <ul class="flex flex-col divide-y px-3">
              <li class={rowClass}>
                <span class="text-muted-foreground text-xs font-medium">
                  {t("armor.stats@@Base values")}
                </span>
                <dl class="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                  {part.stats.map((x) => (
                    <div key={x.affix} class="flex items-baseline gap-1.5">
                      <dt class="text-muted-foreground text-xs">{x.name}</dt>
                      <dd
                        class={cn(
                          "font-medium tabular-nums",
                          x.affix === PSI_INTENSITY && "text-primary",
                        )}
                      >
                        {n0(x.value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
              {part.skill && (
                <li class={rowClass}>
                  <div class="flex flex-col items-start gap-1.5">
                    <span class="text-muted-foreground text-xs font-medium">
                      {t("armor.skill@@Part effect")}
                    </span>
                    <KindBadge kind={part.skill.kind} />
                  </div>
                  <div class="flex min-w-0 flex-col gap-1">
                    {part.skill.name && (
                      <span class="text-sm font-medium">{part.skill.name}</span>
                    )}
                    <GameText
                      view={part.skill.rich}
                      class="text-muted-foreground text-sm"
                    />
                    {effectList(part.skill.effects)}
                    {(part.skill.kind === "text" ||
                      part.skill.effects.some((e) => !e.inModel)) &&
                      customList(part.skill.source)}
                  </div>
                </li>
              )}
            </ul>
          </div>
        )}

        {/* sets */}
        {v && v.sets.length > 0 && (
          <div class="flex flex-col gap-2">
            <h3 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {t("armor.sets@@Set bonuses")}
            </h3>
            {v.sets.map((set) => (
              <div
                key={set.id}
                class="bg-background/60 flex flex-col rounded-md border"
              >
                <div class="flex items-center gap-3 border-b px-3 py-2">
                  <span class="text-sm font-semibold">{set.name}</span>
                  <span class="flex items-center gap-0.5" aria-hidden="true">
                    {Array.from({ length: set.total }, (_, i) => (
                      <span
                        key={i}
                        class={cn(
                          "h-1.5 w-3 rounded-full",
                          i < set.count ? "bg-primary" : "bg-zinc-700",
                        )}
                      />
                    ))}
                  </span>
                  <span class="text-muted-foreground text-xs tabular-nums">
                    {piecesText(set.count, set.total)}
                  </span>
                </div>
                <ul class="flex flex-col divide-y px-3">
                  {set.bonuses.map((b) => (
                    <li
                      key={b.pieces}
                      class={cn(rowClass, !b.active && "opacity-45")}
                    >
                      <div class="flex flex-col items-start gap-1.5">
                        <span
                          class={cn(
                            "inline-flex h-5 items-center rounded-sm px-1.5 text-[11px] font-semibold tabular-nums",
                            b.active
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground border",
                          )}
                        >
                          {piecesBadge(b.pieces)}
                        </span>
                        {b.active && <KindBadge kind={b.kind} />}
                      </div>
                      <div class="flex min-w-0 flex-col gap-1">
                        <GameText
                          view={b.rich}
                          class={cn(
                            "text-sm",
                            b.active && "text-muted-foreground",
                          )}
                        />
                        {b.active && effectList(b.effects)}
                        {b.active &&
                          (b.kind === "text" ||
                            b.effects.some((e) => !e.inModel)) &&
                          customList(b.source)}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        {/* totals of all parts */}
        <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
          <span class="text-muted-foreground mr-1">
            {t("armor.total@@All armor:")}
          </span>
          {Object.entries(totals)
            .filter(([, x]) => x !== 0)
            .map(([b, x]) => (
              <span
                key={b}
                class="bg-muted rounded-sm px-1.5 py-0.5 whitespace-nowrap"
              >
                {bucketLabel(b)}{" "}
                <span class="text-emerald-300 tabular-nums">{pv(b, x)}</span>
              </span>
            ))}
          {Object.values(totals).every((x) => x === 0) && (
            <span class="text-muted-foreground">
              {t("armor.totalNone@@no bonuses yet")}
            </span>
          )}
        </div>

        <PickerDialog
          show={picking}
          title={t("armor.pickTitle@@Choose armor: {{slot}}", {
            slot: activeSlotName,
          })}
          search={search}
          placeholder={t("armor.search@@Search part or set name")}
          count={t("armor.matches@@Matches: {{n}}", { n: count })}
          closeLabel={t("armor.close@@Close")}
        >
          {picking.value && slotItems.value.sets.length > 1 && (
            <label
              q:slot="filters"
              class="text-muted-foreground flex items-center gap-2 text-xs"
            >
              {t("armor.setFilter@@Set")}
              <select
                class={cn(fieldClass, "text-foreground")}
                value={setFilter.value}
                onChange$={(_, el) => (setFilter.value = el.value)}
              >
                <option value="" selected={!setFilter.value}>
                  {t("armor.setAll@@All sets")}
                </option>
                {slotItems.value.sets.map((x) => (
                  <option key={x} value={x} selected={x === setFilter.value}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
          )}
          {picking.value && (
            <div class="flex flex-col gap-4">
              <PickerGroup
                title={t("armor.pickOwned@@Your inventory")}
                empty={
                  owned.value.length
                    ? ""
                    : t(
                        "armor.pickOwnedEmpty@@No part for this slot in your inventory yet. Choose a part below and add it with the package button.",
                      )
                }
              >
                {owned.value.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    class={cn(
                      pickRowClass,
                      "border-l-2",
                      qualityOf(ITEM_QUALITY, x.quality).border,
                    )}
                    onClick$={() => {
                      const slot = build.armor.slots[active.value];
                      slot.id = x.partId;
                      slot.tier = x.tier;
                      slot.star = x.star;
                      picking.value = false;
                    }}
                  >
                    <GameIcon name={x.icons} class={cn("size-8", ICON_BOX)}>
                      <SlotGlyph slot={x.slot} class="size-4" />
                    </GameIcon>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span
                        class={cn(
                          "truncate text-sm font-medium",
                          qualityOf(ITEM_QUALITY, x.quality).text,
                        )}
                      >
                        {x.name}
                      </span>
                      <span class="text-muted-foreground truncate text-xs">
                        {x.note || x.setName || t("armor.noSet@@No set")}
                      </span>
                    </span>
                    <UpgradeTag text={`T${x.tier} · ★${x.star}`} />
                  </button>
                ))}
              </PickerGroup>
              <PickerGroup
                title={t("armor.pickAll@@All armor parts")}
                empty={list.value.length ? "" : t("armor.none@@No part found.")}
              >
                {list.value.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    class={cn(
                      pickRowClass,
                      "border-l-2",
                      qualityOf(ITEM_QUALITY, x.quality).border,
                      x.id === s?.id && "bg-primary/10",
                    )}
                    onClick$={() => {
                      build.armor.slots[active.value].id = x.id;
                      picking.value = false;
                    }}
                  >
                    <GameIcon name={x.icons} class={cn("size-8", ICON_BOX)}>
                      <SlotGlyph slot={x.slot} class="size-4" />
                    </GameIcon>
                    <span class="flex min-w-0 flex-col">
                      <span
                        class={cn(
                          "truncate text-sm font-medium",
                          qualityOf(ITEM_QUALITY, x.quality).text,
                        )}
                      >
                        {x.name}
                      </span>
                      <span class="text-muted-foreground truncate text-xs">
                        {x.setName || t("armor.noSet@@No set")}
                      </span>
                    </span>
                  </button>
                ))}
              </PickerGroup>
            </div>
          )}
        </PickerDialog>
      </Section>
    );
  },
);
