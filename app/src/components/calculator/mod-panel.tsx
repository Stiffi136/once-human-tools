import type { EnemyClass } from "../../lib/target";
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
import { LuLock, LuPlus, LuReplace, LuTrash2 } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import { nearbyKind, scenarioOf, type ScenarioState } from "../../lib/scenario";
import {
  defaultSetting,
  type Condition,
  type EffectSetting,
} from "../../lib/buff-effects";
import {
  addInventoryItem,
  inInventory,
  type InventoryItem,
  type ModItem as InventoryMod,
} from "../../lib/builds";
import {
  MODEL_BUCKETS,
  isAbsoluteBucket,
  parseKeywordBucket,
  type Bucket,
  type ModSlot,
} from "../../lib/mods";
import {
  PickerDialog,
  PickerGroup,
  UpgradeTag,
  chipClass,
  pickRowClass,
} from "../common/picker-dialog";
import { MOD_QUALITY, qualityOf } from "../common/quality";
import { Section } from "../common/section";
import { GameIcon } from "../game-icon/game-icon";
import { Button, Skeleton, Switch } from "../ui";
import { MAIN_ATTR, bucketLabeler, bucketLabels } from "./bucket-labels";
import {
  CustomBonuses,
  EffectRow,
  KindBadge,
  fieldClass,
} from "./effect-controls";
import {
  isModelEffect,
  modTotals,
  slotView,
  type EffectView,
  type ModContext,
  type ModSlotState,
  type SlotView,
} from "./mod-view";
import {
  conditionLabeler,
  opSign,
  stateLabeler,
  unavailableNoter,
} from "./cond-labels";
import { effectRows, type EffectRowModel } from "./effect-rows";
import { effectTexts } from "./effect-texts";
import { GameText } from "./game-text";
import { MAIN_MODS, modEffectKey, type SimView } from "./sim-calc";
import { InventoryButton } from "./inventory-button";
import { SlotGlyph } from "./slot-glyph";
import { WildcardBadge } from "./wildcard-badge";
import type { WildcardMark } from "../../lib/wildcards";

const MOD_TINT = "var(--color-primary)";

export interface ModPanelProps {
  ctx: Signal<NoSerialize<ModContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  /** The build: the panel reads and changes its mod slots (`build.mods`). */
  build: {
    mods: ModSlotState[];
    scenario?: ScenarioState;
    /** The target (its class decides checks of a unit's class). */
    target?: { enemyClass: EnemyClass };
  };
  /** The player's own items: the picker offers the mods first; the panel adds mods. */
  inventory: { list: InventoryItem[] };
  views: Signal<(SlotView | null)[]>;
  /** The last simulation: how each effect is counted (simulated or an assumption) and its activity. */
  sim?: Signal<SimView | null>;
  /** The automatic distance of the build's guns (the scenario's distance is empty), in m. */
  autoDistance?: Signal<number>;
  /** The trait buffs of the main weapon (checks of weapon trait buffs), see traitBuffsOf. */
  weaponTraits?: Signal<number[]>;
  /** The automatic max stamina of the build (the scenario's max stamina is empty), see buildMaxStamina. */
  autoMaxStamina?: Signal<number>;
  /**
   * Only the first slot, without the section and the slot tiles (the weapon mod of the
   * secondary weapon in the weapon section).
   */
  embedded?: boolean;
  /** Prefix of the effect keys in the simulation (default "mod"; the secondary weapon: "mod2"). */
  effectPrefix?: string;
  /** The wildcards of the slots ("any": no damage difference, lib/wildcards.ts) by slot, the ones that hold. */
  wildcards?: Record<string, WildcardMark>;
}

export const ModPanel = component$<ModPanelProps>(
  ({
    ctx,
    status,
    build,
    inventory,
    views,
    sim,
    embedded,
    effectPrefix,
    autoDistance,
    weaponTraits,
    autoMaxStamina,
    wildcards,
  }) => {
    const t = inlineTranslate();
    const unNote = unavailableNoter();
    // text helpers: the inline plugin wants params as `key: variable` pairs
    const coreLevelText = (n: number) =>
      t("calc.mod.coreLevelShort@@Level {{n}}", { n: n });
    const levelTag = (n: number) => t("calc.mod.levelTag@@Lv {{n}}", { n: n });
    const fn = useFormatNumber();
    const active = useSignal(0);
    const search = useSignal("");
    const variant = useSignal("");
    const picking = useSignal(false);

    // build the view models when the mod, level or shiny state of a slot changes
    useTask$(async ({ track }) => {
      const c = track(() => ctx.value);
      track(() =>
        build.mods.map((s) => `${s.code}|${s.level}|${s.shiny}`).join(","),
      );
      if (!c) return;
      views.value = await Promise.all(build.mods.map((s) => slotView(c, s)));
    });

    /** Mods of the active slot, and the variants (mod families) for the filter. */
    const slotItems = useComputed$(() => {
      const c = ctx.value;
      const slot = build.mods[active.value]?.slot;
      if (!c || !slot) return { items: [], variants: [] as string[] };
      const items = c.items
        .filter((x) => x.slot === slot)
        .map((x) => ({ ...x }));
      const variants = [
        ...new Set(items.map((x) => x.variant).filter(Boolean)),
      ].sort((a, b) => a.localeCompare(b));
      return { items, variants };
    });

    const list = useComputed$(() => {
      const q = search.value.trim().toLowerCase();
      const v = variant.value;
      return slotItems.value.items.filter(
        (x) => (!q || x.search.includes(q)) && (!v || x.variant === v),
      );
    });

    /** Inventory mods for the active slot, with the display data of the mod. */
    const owned = useComputed$(() => {
      const c = ctx.value;
      const slot = build.mods[active.value]?.slot;
      if (!c || !slot) return [];
      const q = search.value.trim().toLowerCase();
      const v = variant.value;
      const byCode = new Map(c.items.map((x) => [x.code, x]));
      return inventory.list
        .filter((x): x is InventoryMod => x.kind === "mod")
        .map((x) => ({ item: { ...x }, mod: byCode.get(x.code) }))
        .filter(
          (x) =>
            x.mod?.slot === slot &&
            (!v || x.mod.variant === v) &&
            (!q ||
              x.mod.search.includes(q) ||
              x.item.note.toLowerCase().includes(q)),
        )
        .map((x) => ({
          ...x.item,
          name: x.mod!.name,
          variant: x.mod!.variant,
          icon: x.mod!.icon,
          slot: x.mod!.slot,
        }));
    });

    // the sums count the effects of the scenario with its values, as the result does
    const totals = useComputed$(() =>
      modTotals(
        views.value,
        build.mods,
        build.scenario
          ? scenarioOf(
              build.scenario,
              autoDistance?.value,
              weaponTraits?.value,
              autoMaxStamina?.value,
              build.target?.enemyClass,
            )
          : null,
      ),
    );

    const openPicker = $((i: number) => {
      active.value = i;
      search.value = "";
      variant.value = "";
      picking.value = true;
    });

    const p1 = (x: number, sign = true) =>
      `${sign && x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
    /** Value of a bucket: percent, or a plain number (stacks, Psi Intensity). */
    const bv = (b: Bucket, x: number) =>
      isAbsoluteBucket(b)
        ? `${x > 0 ? "+" : ""}${fn(x, { maximumFractionDigits: 2 })}`
        : p1(x);

    const slotLabel: Record<ModSlot, string> = {
      weapon: t("calc.mod.slot.weapon@@Weapon"),
      helmet: t("calc.mod.slot.helmet@@Helmet"),
      mask: t("calc.mod.slot.mask@@Mask"),
      top: t("calc.mod.slot.top@@Top"),
      gloves: t("calc.mod.slot.gloves@@Gloves"),
      bottoms: t("calc.mod.slot.bottoms@@Bottoms"),
      shoes: t("calc.mod.slot.shoes@@Shoes"),
    };
    const bucketLabel = bucketLabeler(ctx.value?.keywordNames);
    const labels = bucketLabels(bucketLabel);
    const stateLabel = stateLabeler();
    const sharedLabel = conditionLabeler();
    const texts = effectTexts(fn);
    const condLabel = (c: Condition): string => {
      const n = c.value ?? "?";
      switch (c.id) {
        case "hit":
          return t("calc.mod.cond.hit@@on hit");
        case "hurt":
          return t("calc.mod.cond.hurt@@when hit");
        case "kill":
          return t("calc.mod.cond.kill@@on kill");
        case "death":
          return t("calc.mod.cond.death@@on death");
        case "reload":
          return t("calc.mod.cond.reload@@after reload");
        case "magazine":
          return t("calc.mod.cond.magazine@@magazine ammo");
        case "hp": {
          if (c.op === undefined || c.value === undefined)
            return t("calc.mod.cond.hp@@HP threshold");
          const op = opSign(c.op);
          return c.abs
            ? t("calc.mod.cond.hpAbs@@HP {{op}} {{n}}", { op: op, n: n })
            : t("calc.mod.cond.hpOp@@HP {{op}} {{n}} %", { op: op, n: n });
        }
        case "targetHp": {
          const op = opSign(c.op);
          return t("calc.mod.cond.targetHp@@target HP {{op}} {{n}} %", {
            op: op,
            n: n,
          });
        }
        case "hpLow":
          return c.step !== undefined
            ? t("calc.mod.cond.hpLost@@per {{n}} % HP lost", { n: n })
            : t("calc.mod.cond.hpLow@@lower HP");
        case "stamina": {
          if (c.op === undefined || c.value === undefined)
            return t("calc.mod.cond.stamina@@stamina threshold");
          const op = opSign(c.op);
          return c.abs
            ? t("calc.mod.cond.staminaAbs@@stamina {{op}} {{n}}", {
                op: op,
                n: n,
              })
            : t("calc.mod.cond.staminaOp@@stamina {{op}} {{n}} %", {
                op: op,
                n: n,
              });
        }
        case "staminaLost":
          return t("calc.mod.cond.staminaLost@@per {{n}} % stamina lost", {
            n: n,
          });
        case "height":
          return t(
            "calc.mod.cond.height@@higher than the target, up to {{n}} m",
            { n: n },
          );
        case "combat":
          return t("calc.mod.cond.combat@@combat state");
        case "state":
          return stateLabel(c.value) ?? t("calc.mod.cond.state@@special state");
        case "buff":
          return t("calc.mod.cond.buff@@buff active");
        case "targetStatus":
          return t("calc.mod.cond.targetStatus@@target status");
        case "keyword":
          return t("calc.mod.cond.keyword@@keyword trigger");
        case "counter":
          return c.value
            ? t("calc.mod.cond.counterAt@@counter at {{n}}", { n: n })
            : t("calc.mod.cond.counter@@counter");
        case "item":
          return t("calc.mod.cond.item@@item use");
        case "nearby": {
          const kind = nearbyKind(c);
          if (kind === "any")
            return t("calc.mod.cond.nearbyAny@@an enemy within {{n}} m", {
              n: n,
            });
          if (kind === "none")
            return t("calc.mod.cond.nearbyNone@@no enemy within {{n}} m", {
              n: n,
            });
          return t("calc.mod.cond.nearby@@enemies within {{n}} m", { n: n });
        }
        case "distance": {
          const from = c.from ?? 0;
          return c.from !== undefined
            ? t("calc.mod.cond.distanceRange@@{{from}}–{{n}} m to the target", {
                from: from,
                n: n,
              })
            : t("calc.mod.cond.distance@@distance up to {{n}} m", { n: n });
        }
        case "weaponTrait":
          return c.negate
            ? t("calc.mod.cond.weaponTraitNot@@not with the weapons of a trait")
            : t("calc.mod.cond.weaponTrait@@only with the weapons of a trait");
        case "shield":
          return t("calc.mod.cond.shield@@shield");
        case "behind":
          return t("calc.mod.cond.behind@@from behind");
        case "weaponType":
          return t("calc.mod.cond.weaponType@@weapon type");
        case "attribute":
        case "property":
        case "scaling":
          return t("calc.mod.cond.attribute@@attribute value");
        default:
          // the labels shared with the armor and the cradle (class of the target, stamina …)
          return sharedLabel(c);
      }
    };

    const s = build.mods[active.value];
    const v = views.value[active.value] ?? null;
    // plain copy: `s.shiny` in JSX would be wrapped as a store prop and not update the child switch
    const shinyOn = !!s?.shiny;
    // Key of the selected mod: child components that get store or computed values as props keep
    // the first value (the text of the core effect of another slot stayed), so give them a key per
    // slot and mod, see "Qwik pitfalls" in docs/development.md.
    const modKey = `${s?.slot}:${v?.code}`;
    const modIcon = v?.icon ?? "";
    const ownBonuses = s?.custom ?? [];
    const c = ctx.value;
    const activeSlotName = s ? slotLabel[s.slot] : "";
    const count = list.value.length;
    // the active slot is a wildcard ("any", see lib/wildcards.ts)
    const activeWild = !!s && !!wildcards?.[s.slot];
    const wildLabel = t("opt.wild.any@@Any");
    const wildHint = t(
      "opt.wild.hint@@Makes no damage difference (found by the optimizer): keep your item there or put any one in. The mark ends when you set another item.",
    );

    const effectInfo = sim?.value?.effectInfo;
    const prefix = effectPrefix ?? MAIN_MODS;
    const effectLabel = (e: EffectView) =>
      parseKeywordBucket(e.bucket)
        ? e.attrName
        : bucketLabel(e.bucket) +
          (MAIN_ATTR.has(e.attr) ? "" : ` (${e.attrName})`);
    const effectValue = (e: EffectView) => {
      const perStack = bv(e.bucket, e.perStack);
      const maxStacks = e.maxStacks;
      return [
        e.value !== 0 ? bv(e.bucket, e.value) : "",
        e.perStack !== 0
          ? t("calc.mod.perStack@@{{v}} per stack, max. {{n}}", {
              v: perStack,
              n: maxStacks,
            })
          : "",
      ]
        .filter(Boolean)
        .join(" ");
    };
    /** One row: an effect, or the effects of one course (Weapon Symphony: Fire Rate and Weapon DMG). */
    const effectRow = (row: EffectRowModel<EffectView>) => {
      const e = row.items[0];
      const key = e.key;
      // plain copy (docs/development.md, Qwik pitfalls): `e.maxStacks` in JSX would be an immutable prop
      const stackCap = e.maxStacks;
      const keys = row.items.map((x) => x.key);
      const set = s.effects[key] ?? defaultSetting(e);
      const conditions = [...new Set(e.conditions.map(condLabel))];
      if (e.duration > 0)
        conditions.push(`${fn(e.duration, { maximumFractionDigits: 1 })} s`);
      const course = texts.course(row.items, (x, n) => bv(x.bucket, n));
      if (course) conditions.push(course);
      const decay = texts.stackDecay(e);
      if (decay) conditions.push(decay);
      if (row.extra) conditions.push(texts.extra);
      const info = effectInfo?.[modEffectKey(s.slot, key, prefix)];
      const mean = e.course
        ? row.items
            .map((x) =>
              bv(
                x.bucket,
                effectInfo?.[modEffectKey(s.slot, x.key, prefix)]?.value ?? 0,
              ),
            )
            .join(" / ")
        : undefined;
      return (
        <EffectRow
          key={`${modKey}:${key}`}
          parts={row.items.map((x) => ({
            label: effectLabel(x),
            value: effectValue(x),
          }))}
          conditions={conditions}
          setting={{ on: set.on, stacks: set.stacks, uptime: set.uptime }}
          maxStacks={stackCap}
          conditional={
            e.conditions.length > 0 ||
            e.duration > 0 ||
            e.perStack !== 0 ||
            !!e.course?.length
          }
          mode={info?.mode}
          simText={texts.simulated(info, e.maxStacks, mean)}
          fixedStacks={info?.mode === "scenario" && info.stacks !== undefined}
          onChange$={$((next: EffectSetting) => {
            // the members of a course row share the setting
            for (const k of keys) s.effects[k] = { ...next };
          })}
        />
      );
    };

    const body = (
      <>
        {/* slots: one tile per slot, the active one shows its details below */}
        {!embedded && (
          <div class="grid grid-cols-7 gap-1.5">
            {build.mods.map((x, i) => {
              const sv = views.value[i];
              const svIcon = sv?.icon ?? "";
              const isActive = i === active.value;
              // plain text of the tab (family of the mod, as on its card): no child component
              const tabVariant = sv ? sv.variant || sv.frameName || "" : "";
              const wild = !!wildcards?.[x.slot];
              return (
                <button
                  key={x.slot}
                  type="button"
                  title={
                    sv
                      ? `${sv.name} · ${sv.variant}${wild ? ` · ${wildHint}` : ""}`
                      : wild
                        ? wildHint
                        : undefined
                  }
                  aria-pressed={isActive}
                  data-mod-wild={wild ? x.slot : undefined}
                  class={cn(
                    "focus-visible:ring-ring relative flex min-w-0 flex-col items-center gap-1 rounded-md border px-1.5 pt-2 pb-1.5 text-center transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                    wild && !isActive && "border-sky-400/40",
                    isActive
                      ? "border-primary bg-primary/10"
                      : "bg-background hover:border-zinc-600",
                  )}
                  onClick$={() => {
                    if (!build.mods[i].code && ctx.value) return openPicker(i);
                    active.value = i;
                  }}
                >
                  {wild && (
                    <WildcardBadge
                      label={wildLabel}
                      title={wildHint}
                      class="absolute top-1 right-1"
                    />
                  )}
                  {sv ? (
                    <GameIcon
                      key={`${x.slot}:${x.code}`}
                      name={svIcon}
                      class="size-8"
                      tint={MOD_TINT}
                    >
                      <SlotGlyph slot={x.slot} class="size-4" />
                    </GameIcon>
                  ) : (
                    <span class="text-muted-foreground/60 flex size-8 items-center justify-center rounded-full border border-dashed border-zinc-600">
                      {x.code && !c ? (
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
                    title={sv ? sv.name : undefined}
                    class={cn(
                      "block h-4 w-full truncate text-xs leading-4",
                      sv
                        ? cn(
                            "font-medium",
                            qualityOf(MOD_QUALITY, sv.quality).text,
                          )
                        : wild
                          ? "font-medium text-sky-300"
                          : "text-muted-foreground/60",
                    )}
                  >
                    {sv
                      ? sv.name
                      : wild
                        ? wildLabel
                        : t("calc.mod.emptySlot@@Empty")}
                  </span>
                  <span
                    data-mod-tab-variant=""
                    title={sv ? tabVariant : undefined}
                    class="text-muted-foreground block h-3.5 w-full truncate text-[11px] leading-3.5"
                  >
                    {tabVariant}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {status.value === "loading" && (
          <div class="flex flex-col gap-2" aria-busy="true">
            <span class="sr-only">
              {t("calc.mod.loading@@Loading the mods …")}
            </span>
            <Skeleton class="h-10 w-full" />
          </div>
        )}

        {c && s && !v && (
          <div
            class={cn(
              "bg-background/60 flex items-center gap-3 rounded-md border border-dashed px-4 py-3",
              activeWild && "border-sky-400/40",
            )}
            data-mod-wild-empty={activeWild ? s.slot : undefined}
          >
            {activeWild && <WildcardBadge label={wildLabel} title={wildHint} />}
            <span class="text-muted-foreground text-sm">
              {activeWild
                ? t(
                    "calc.mod.wildEmpty@@Any mod: the slot “{{slot}}” makes no damage difference (found by the optimizer). Put any mod there.",
                    { slot: activeSlotName },
                  )
                : t("calc.mod.emptyNamed@@No mod in the slot “{{slot}}”.", {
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
              {t("calc.mod.choose@@Choose mod")}
            </Button>
          </div>
        )}

        {c && s && v && (
          <div class="bg-background/60 flex flex-col rounded-md border">
            {/* selected mod */}
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2.5">
              <div class="flex min-w-0 items-center gap-3">
                <GameIcon
                  key={modKey}
                  name={modIcon}
                  class="size-9"
                  tint={MOD_TINT}
                >
                  <SlotGlyph slot={v.slot} class="size-5" />
                </GameIcon>
                <div class="flex min-w-0 flex-col">
                  <span
                    class={cn(
                      "truncate text-sm leading-tight font-semibold",
                      qualityOf(MOD_QUALITY, v.quality).text,
                    )}
                  >
                    {v.name}
                    {v.shiny && " ✦"}
                  </span>
                  <span class="text-muted-foreground flex items-center gap-1.5 text-xs">
                    {activeSlotName}
                    {(v.variant || v.frameName) &&
                      ` · ${v.variant || v.frameName}`}
                    {activeWild && (
                      <WildcardBadge label={wildLabel} title={wildHint} />
                    )}
                  </span>
                </div>
              </div>
              <div class="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2">
                <label class="text-muted-foreground flex items-center gap-2 text-xs">
                  {t("calc.mod.level@@Mod level")}
                  <select
                    class={cn(fieldClass, "text-foreground tabular-nums")}
                    value={String(s.level)}
                    onChange$={(_, el) => (s.level = Number(el.value))}
                  >
                    {Array.from(
                      { length: c.data.maxLevel },
                      (_, i) => i + 1,
                    ).map((l) => (
                      <option
                        key={l}
                        value={String(l)}
                        selected={l === s.level}
                      >
                        {String(l)}
                      </option>
                    ))}
                  </select>
                </label>
                {v.hasShiny && (
                  <label class="text-muted-foreground flex cursor-pointer items-center gap-2 text-xs">
                    <Switch
                      key={`shiny-${s.slot}`}
                      checked={shinyOn}
                      onInput$={(_, el) => (s.shiny = el.checked)}
                    />
                    {t("calc.mod.shiny@@Shiny")}
                  </label>
                )}
                <div class="flex items-center gap-1">
                  <InventoryButton
                    inInventory={inInventory(inventory.list, {
                      kind: "mod",
                      code: v.code,
                      level: s.level,
                      shiny: v.shiny,
                    })}
                    onAdd$={$(() => {
                      const x = build.mods[active.value];
                      if (!x.code) return;
                      inventory.list = addInventoryItem(inventory.list, {
                        kind: "mod",
                        code: x.code,
                        level: x.level,
                        shiny: x.shiny,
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
                    {t("calc.mod.change@@Change")}
                  </Button>
                  <Button
                    size="sm"
                    look="ghost"
                    class="text-muted-foreground size-7 p-0"
                    aria-label={t("calc.mod.remove@@Remove")}
                    title={t("calc.mod.remove@@Remove")}
                    onClick$={() => {
                      s.code = null;
                      s.effects = {};
                      s.custom = [];
                    }}
                  >
                    <LuTrash2 class="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>

            {/* effects: core effect, attributes, shiny effect */}
            <ul class="flex flex-col divide-y px-3">
              {v.entries.map((e) => {
                const subNumber = Number(e.key.slice(3)) + 1;
                const notInModel = e.effects.filter((x) => !isModelEffect(x));
                const entryKind = e.kind;
                const entryRich = e.rich;
                return (
                  <li
                    key={`${modKey}:${e.key}`}
                    class="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 py-2.5"
                  >
                    <div class="flex flex-col items-start gap-1.5">
                      <span class="text-muted-foreground text-xs font-medium">
                        {e.key === "core"
                          ? t("calc.mod.core@@Core effect")
                          : e.key === "shiny"
                            ? t("calc.mod.shinyEffect@@Shiny effect")
                            : t("calc.mod.sub@@Attribute {{n}}", {
                                n: subNumber,
                              })}
                        {e.key === "core" && (
                          <span class="text-muted-foreground/70 block font-normal">
                            {coreLevelText(v.coreLevel)}
                          </span>
                        )}
                      </span>
                      {!e.locked && <KindBadge kind={entryKind} />}
                    </div>
                    {e.locked ? (
                      <span class="text-muted-foreground/70 flex items-center gap-1.5 text-xs">
                        <LuLock class="size-3" />
                        {t("calc.mod.locked@@locked at this level")}
                      </span>
                    ) : (
                      <div class="flex min-w-0 flex-col gap-1">
                        {e.title && (
                          <span class="text-sm font-medium">{e.title}</span>
                        )}
                        <GameText
                          view={entryRich}
                          class="text-muted-foreground text-sm"
                        />
                        {e.effects.some(isModelEffect) && (
                          <ul class="mt-0.5 flex flex-col">
                            {effectRows(
                              e.effects.filter(isModelEffect),
                              (x) => x,
                            ).map(effectRow)}
                          </ul>
                        )}
                        {notInModel.length > 0 && (
                          <p class="text-muted-foreground/80 text-xs">
                            {t("calc.mod.notInModel@@Not in the damage model:")}{" "}
                            {notInModel
                              .map(
                                (x) =>
                                  `${x.attrName} ${p1(x.value || x.perStack)}${unNote(x)}${x.target === "enemy" ? ` (${t("calc.mod.onTarget@@on the target")})` : ""}`,
                              )
                              .join(", ")}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
              {/* own bonuses for effects the calculator cannot read */}
              <li class="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 py-2.5">
                <span class="text-muted-foreground text-xs font-medium">
                  {t("calc.mod.own@@Own bonuses")}
                </span>
                <div class="flex flex-col gap-1.5">
                  <CustomBonuses
                    key={modKey}
                    list={ownBonuses}
                    labels={labels}
                    onAdd$={$(() => {
                      s.custom.push({ bucket: "weaponDmg", value: "0" });
                    })}
                  />
                  {v.entries.some((e) => !e.locked && e.kind === "text") &&
                    s.custom.length === 0 && (
                      <p class="text-muted-foreground/80 text-xs">
                        {t(
                          "calc.mod.customHint@@For effects marked “Text only” you can add the bonus yourself.",
                        )}
                      </p>
                    )}
                </div>
              </li>
            </ul>
          </div>
        )}

        {/* totals of all slots */}
        {!embedded && (
          <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
            <span class="text-muted-foreground mr-1">
              {t("calc.mod.total@@All mods:")}
            </span>
            {MODEL_BUCKETS.filter((b) => totals.value[b] !== 0).map((b) => (
              <span
                key={b}
                class="bg-muted rounded-sm px-1.5 py-0.5 whitespace-nowrap"
              >
                {bucketLabel(b)}{" "}
                <span class="text-data-ref tabular-nums">
                  {bv(b, totals.value[b])}
                </span>
              </span>
            ))}
            {MODEL_BUCKETS.every((b) => totals.value[b] === 0) && (
              <span class="text-muted-foreground">
                {t("calc.mod.totalNone@@no bonuses yet")}
              </span>
            )}
          </div>
        )}

        <PickerDialog
          show={picking}
          title={t("calc.mod.pickTitle@@Choose mod: {{slot}}", {
            slot: activeSlotName,
          })}
          search={search}
          placeholder={t("calc.mod.search@@Search mod name or variant")}
          count={t("calc.matches@@Matches: {{n}}", { n: count })}
          closeLabel={t("calc.close@@Close")}
        >
          {picking.value && slotItems.value.variants.length > 1 && (
            <div q:slot="filters" class="flex flex-wrap gap-1.5">
              <button
                type="button"
                class={chipClass(!variant.value)}
                onClick$={() => (variant.value = "")}
              >
                {t("calc.filterAll@@All")}
              </button>
              {slotItems.value.variants.map((x) => (
                <button
                  key={x}
                  type="button"
                  class={chipClass(variant.value === x)}
                  onClick$={() =>
                    (variant.value = variant.value === x ? "" : x)
                  }
                >
                  {x}
                </button>
              ))}
            </div>
          )}
          {picking.value && (
            <div class="flex flex-col gap-4">
              <PickerGroup
                title={t("calc.mod.pickOwned@@Your inventory")}
                empty={
                  owned.value.length
                    ? ""
                    : t(
                        "calc.mod.pickOwnedEmpty@@No mod for this slot in your inventory yet. Choose a mod below and add it with the package button.",
                      )
                }
              >
                {owned.value.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    class={pickRowClass}
                    onClick$={() => {
                      const slot = build.mods[active.value];
                      if (slot.code !== x.code) {
                        slot.code = x.code;
                        slot.effects = {};
                        slot.custom = [];
                      }
                      slot.level = x.level;
                      slot.shiny = x.shiny;
                      picking.value = false;
                    }}
                  >
                    <GameIcon
                      name={String(x.icon)}
                      class="size-7"
                      tint={MOD_TINT}
                    >
                      <SlotGlyph slot={x.slot} class="size-4" />
                    </GameIcon>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="truncate text-sm font-medium">
                        {x.name}
                        {x.shiny && " ✦"}
                      </span>
                      <span class="text-muted-foreground truncate text-xs">
                        {x.note || x.variant}
                      </span>
                    </span>
                    <UpgradeTag text={levelTag(x.level)} />
                  </button>
                ))}
              </PickerGroup>
              <PickerGroup
                title={t("calc.mod.pickAll@@All mods")}
                empty={
                  list.value.length ? "" : t("calc.mod.none@@No mod found.")
                }
              >
                {list.value.map((x) => (
                  <button
                    key={x.code}
                    type="button"
                    class={cn(
                      pickRowClass,
                      x.code === s?.code && "border-primary bg-primary/10",
                    )}
                    onClick$={() => {
                      const slot = build.mods[active.value];
                      if (slot.code !== x.code) {
                        slot.code = x.code;
                        slot.effects = {};
                        slot.custom = [];
                      }
                      picking.value = false;
                    }}
                  >
                    <GameIcon
                      name={String(x.icon)}
                      class="size-7"
                      tint={MOD_TINT}
                    >
                      <SlotGlyph slot={x.slot} class="size-4" />
                    </GameIcon>
                    <span class="flex min-w-0 flex-col">
                      <span class="truncate text-sm font-medium">{x.name}</span>
                      <span class="text-muted-foreground truncate text-xs">
                        {x.variant}
                      </span>
                    </span>
                  </button>
                ))}
              </PickerGroup>
            </div>
          )}
        </PickerDialog>
      </>
    );
    if (embedded) return <div class="flex flex-col gap-3">{body}</div>;
    return (
      <Section
        step="2"
        title={t("calc.mod.heading@@Mods")}
        hint={t(
          "calc.mod.hint@@Effects that the calculator can read from the game data are added to the bonuses. Conditional effects are on by default with all stacks: set them to your situation.",
        )}
        contentClass="flex flex-col gap-3"
      >
        {status.value === "error" && (
          <p q:slot="actions" class="text-alert text-xs">
            {t("calc.mod.loadError@@The mods could not be read.")}
          </p>
        )}
        {body}
      </Section>
    );
  },
);
