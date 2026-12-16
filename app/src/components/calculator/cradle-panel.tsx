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
import { scenarioOf, type ScenarioState } from "../../lib/scenario";
import { cn } from "@qwik-ui/utils";
import { WildcardBadge } from "./wildcard-badge";
import { LuBan, LuX } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import {
  defaultSetting,
  type AttrEffect,
  type EffectSetting,
} from "../../lib/buff-effects";
import { isAbsoluteBucket, type Bucket } from "../../lib/mods";
import { Section } from "../common/section";
import { GameIcon } from "../game-icon/game-icon";
import { Button, Skeleton, Switch, Tooltip } from "../ui";
import { MAIN_ATTR } from "./bucket-labels";
import {
  conditionLabeler,
  conditionLabels,
  unavailableNoter,
} from "./cond-labels";
import {
  clearCradle,
  cradleLimit,
  cradleListOf,
  cradleOn,
  cradleResult,
  cradleView,
  emptyCradleResult,
  overrideFits,
  toggleOverride,
  unequipOverride,
  type CradleContext,
  type CradleEffectView,
  type CradleItem,
  type CradleListView,
  type CradleResult,
  type CradleSlotView,
  type CradleState,
} from "./cradle-view";
import {
  CustomBonuses,
  EffectRow,
  KindBadge,
  fieldClass,
} from "./effect-controls";
import { effectRows, type EffectRowModel } from "./effect-rows";
import { effectTexts } from "./effect-texts";
import { GameText } from "./game-text";
import type { SimView } from "./sim-calc";
import type { RichView } from "./rich-view";

/** Flat values (Psi Intensity, stacks) are shown as numbers, the rest as percent. */
const isAbsolute = (bucket: string) => isAbsoluteBucket(bucket as Bucket);

/** Scenario names shown in the option of a list (the rest as "+2"). */
const LIST_NAMES = 2;

/**
 * The icon of an override in a round box. Without the icon (the game's resource archives were
 * not read) the box shows two letters of the name.
 */
const overrideIcon = (
  id: string,
  icons: string[],
  letters: string,
  size: string,
) => (
  <GameIcon
    key={id}
    name={icons}
    class={cn(size, "overflow-hidden rounded-full")}
  >
    <span class="text-foreground/80 text-[0.6875rem] leading-none font-semibold tracking-wide">
      {letters}
    </span>
  </GameIcon>
);

export interface CradlePanelProps {
  /** Game data of the cradle (cradleContext(await loadCradle(tableByKey), translator)). */
  ctx: Signal<NoSerialize<CradleContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  /** The build: the panel reads and changes its cradle state (`build.cradle`). */
  build: {
    cradle: CradleState;
    scenario?: ScenarioState;
    /** The target (its class decides checks of a unit's class). */
    target?: { enemyClass: EnemyClass };
  };
  /** weapon_type of the build's weapon (0 = none): effects for other weapon types count 0. */
  weaponType: number;
  /** Output: the bonuses of the overrides for the damage model. */
  result: Signal<CradleResult>;
  /** Display names of the buckets (see bucketLabels in bucket-labels.ts). */
  labels?: Record<string, string>;
  /** The last simulation: how each effect is counted (simulated or an assumption) and its activity. */
  sim?: Signal<SimView | null>;
  /** The automatic distance of the build's guns (the scenario's distance is empty), in m. */
  autoDistance?: Signal<number>;
  /** The trait buffs of the main weapon (checks of weapon trait buffs), see traitBuffsOf. */
  weaponTraits?: Signal<number[]>;
  /** The automatic max stamina of the build (the scenario's max stamina is empty), see buildMaxStamina. */
  autoMaxStamina?: Signal<number>;
  /** Places of the section that are wildcards ("any", lib/wildcards.ts): their number. */
  wildcards?: number;
}

/**
 * The cradle as the game shows it: the overrides of a scenario in rows of unlock stages (order
 * and headings from the game data), the equipped ones marked with "E". A click equips an
 * override or takes it off. Next to the list: the equipped overrides with their effect controls.
 */
export const CradlePanel = component$<CradlePanelProps>(
  ({
    ctx,
    status,
    build,
    weaponType,
    result,
    labels,
    sim,
    autoDistance,
    weaponTraits,
    autoMaxStamina,
    wildcards,
  }) => {
    const t = inlineTranslate();
    const unNote = unavailableNoter();
    const wildN = wildcards ?? 0;
    const fn = useFormatNumber();
    const condLabel = conditionLabeler();
    const texts = effectTexts(fn);
    /** The list chosen by hand ("" = the list that fits the build's overrides). */
    const chosenList = useSignal("");
    /** A click found no free slot. */
    const noSlot = useSignal(false);

    const view = useComputed$(() => {
      const c = ctx.value;
      return c
        ? cradleView(
            c,
            build.cradle,
            weaponType,
            scenarioOf(
              build.scenario,
              autoDistance?.value,
              weaponTraits?.value,
              autoMaxStamina?.value,
              build.target?.enemyClass,
            ),
          )
        : null;
    });

    // hand the bonuses to the calculator
    const res = useComputed$(() =>
      view.value ? cradleResult(view.value, build.cradle) : emptyCradleResult(),
    );
    useTask$(({ track }) => {
      result.value = track(() => res.value);
    });

    // another build (loaded or new): show the list that fits it
    useTask$(({ track }) => {
      track(() => build.cradle);
      chosenList.value = "";
      noSlot.value = false;
    });

    /** Click on an override: equip it in the first free slot, or take it off. */
    const toggle = $((id: string) => {
      const c = ctx.value;
      if (!c) return;
      const list = cradleListOf(c, build.cradle.slots, chosenList.value);
      // keep the list that is shown: without this, the list that fits best could change
      if (list && !chosenList.value) chosenList.value = list.id;
      const done = toggleOverride(
        build.cradle,
        id,
        cradleLimit(build.cradle, list?.slots),
      );
      noSlot.value = done === "full";
    });
    const unequip = $((id: string) => {
      unequipOverride(build.cradle, id);
      noSlot.value = false;
    });

    const p1 = (x: number, sign = true) =>
      `${sign && x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
    /** Effect value: percent for rates, number for flat values. */
    const pv = (bucket: string, x: number) =>
      isAbsolute(bucket)
        ? `${x > 0 ? "+" : ""}${fn(x, { maximumFractionDigits: 1 })}`
        : p1(x);
    const bucketLabel = (b: string) => labels?.[b] ?? b;
    const styleName = (x: string) => {
      switch (x) {
        case "ordinary":
          return t("cradle.style.ordinary@@General");
        case "core":
          return t("cradle.style.core@@Keyword core");
        case "season":
          return t("cradle.style.season@@Season");
        default:
          return x;
      }
    };
    /** Name of a list in the select: its scenarios, the most used first. */
    const listLabel = (l: CradleListView) => {
      const keys = l.seasons.join(", ");
      if (!l.scenarios.length)
        return t("cradle.list.unused@@Not used by a scenario ({{keys}})", {
          keys: keys,
        });
      const more = l.scenarios.length - LIST_NAMES;
      const names =
        l.scenarios.slice(0, LIST_NAMES).join(", ") +
        (more > 0 ? ` +${more}` : "");
      return l.earlier
        ? t("cradle.list.earlier@@{{names}}: earlier version ({{keys}})", {
            names: names,
            keys: keys,
          })
        : names;
    };

    const state = build.cradle;
    const v = view.value;
    const c = ctx.value;
    const on = cradleOn(state);
    const list = c ? cradleListOf(c, state.slots, chosenList.value) : null;
    const listId = list?.id ?? "";
    const equipped = (v?.slots ?? []).filter((s): s is CradleSlotView => !!s);
    const used = new Set(state.slots.filter((x): x is string => !!x));
    const usedCount = used.size;
    const limit = cradleLimit(state, list?.slots);
    const isFull = usedCount >= limit;
    const showNoSlot = noSlot.value && isFull;
    /** Equipped overrides that the shown list does not have (another scenario, an older build). */
    const extra = list ? [...used].filter((id) => !list.ids.has(id)) : [];
    const scenarioText = list?.scenarios.join(", ") ?? "";
    const unlockText = list?.unlock.join(" · ") ?? "";

    /** Switch, stacks and uptime of one effect (same controls as in the mod panel). */
    const effectInfo = sim?.value?.effectInfo;
    /** One row: an effect, or the effects of one course (same controls as in the mod panel). */
    const effectRow = (
      cardKey: string,
      row: EffectRowModel<CradleEffectView>,
    ) => {
      const e = row.items[0];
      const key = e.key;
      const keys = row.items.map((r) => r.key);
      const set = state.effects[key] ?? defaultSetting(e.effect);
      const x = e.effect;
      const valueText = (y: AttrEffect) => {
        const perStack = pv(y.bucket, y.perStack);
        const maxStacks = y.maxStacks;
        return [
          y.value !== 0 ? pv(y.bucket, y.value) : "",
          y.perStack !== 0
            ? t("armor.perStack@@{{v}} per stack, max. {{n}}", {
                v: perStack,
                n: maxStacks,
              })
            : "",
        ]
          .filter(Boolean)
          .join(" ");
      };
      const conditions = conditionLabels(condLabel, x.conditions);
      if (x.duration > 0)
        conditions.push(`${fn(x.duration, { maximumFractionDigits: 1 })} s`);
      const course = texts.course(
        row.items.map((r) => r.effect),
        (y, n) => pv(y.bucket, n),
      );
      if (course) conditions.push(course);
      const decay = texts.stackDecay(x);
      if (decay) conditions.push(decay);
      if (row.extra) conditions.push(texts.extra);
      const info = effectInfo?.[key];
      const mode = info?.mode;
      const maxStacks = x.maxStacks;
      const mean = x.course
        ? row.items
            .map((r) => pv(r.effect.bucket, effectInfo?.[r.key]?.value ?? 0))
            .join(" / ")
        : undefined;
      return (
        <EffectRow
          key={`${cardKey}:${key}`}
          parts={row.items.map((r) => ({
            label:
              bucketLabel(r.effect.bucket) +
              (MAIN_ATTR.has(r.effect.attr) ? "" : ` (${r.attrName})`),
            value: valueText(r.effect),
          }))}
          conditions={conditions}
          setting={{ on: set.on, stacks: set.stacks, uptime: set.uptime }}
          maxStacks={maxStacks}
          conditional={
            x.conditions.length > 0 ||
            x.duration > 0 ||
            x.perStack !== 0 ||
            !!x.course?.length
          }
          mode={mode}
          simText={texts.simulated(info, x.maxStacks, mean)}
          fixedStacks={info?.mode === "scenario" && info.stacks !== undefined}
          onChange$={$((next: EffectSetting) => {
            // the members of a course row share the setting
            for (const k of keys) build.cradle.effects[k] = { ...next };
          })}
        />
      );
    };

    /** One override of the list: a round button with its tooltip. */
    const overrideButton = (x: CradleItem) => {
      const id = x.id;
      const name = x.name;
      const kind = x.kind;
      const isOn = used.has(id);
      const fits = !c || overrideFits(c, id, weaponType);
      const blocked = !isOn && isFull;
      // without the keyword explanations: a tooltip in a tooltip cannot be reached
      const rich: RichView = {
        paragraphs: x.rich.paragraphs,
        tips: {},
        fallback: x.rich.fallback,
      };
      const styleText = styleName(x.styleLabel || x.styleType);
      const action = isOn
        ? t("cradle.clickUnequip@@Click: unequip")
        : blocked
          ? t("cradle.clickFull@@All slots are in use")
          : t("cradle.clickEquip@@Click: equip");
      return (
        <Tooltip.Root
          key={id}
          gutter={8}
          flip
          shift
          placement="bottom-start"
          class="flex"
        >
          <Tooltip.Trigger
            type="button"
            aria-label={name}
            aria-pressed={isOn}
            data-cradle-override={id}
            data-fits={fits ? "yes" : "no"}
            class={cn(
              "focus-visible:ring-ring relative flex size-12 items-center justify-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
              isOn
                ? "border-primary bg-primary/10 shadow-[0_0_0_1px_var(--color-primary),0_0_12px_-2px_var(--color-primary)]"
                : "bg-background border-zinc-700 hover:border-zinc-400",
              blocked && "cursor-not-allowed",
            )}
            onClick$={() => toggle(id)}
          >
            <span
              class={cn(
                "flex transition-opacity",
                (!fits || blocked) && "opacity-40",
              )}
            >
              {overrideIcon(id, x.icons, x.initials, "size-9")}
            </span>
            {isOn && (
              <span
                data-cradle-mark="equipped"
                class="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-[3px] text-[0.625rem] leading-none font-bold"
              >
                E
              </span>
            )}
            {kind === "auto" && (
              <span
                data-cradle-mark="calculated"
                class="ring-card absolute bottom-0.5 left-0.5 size-1.5 rounded-full bg-emerald-400 ring-2"
              />
            )}
            {!fits && (
              <span
                data-cradle-mark="other-weapon"
                class="bg-card text-muted-foreground absolute -right-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full"
              >
                <LuBan class="size-3.5" />
              </span>
            )}
          </Tooltip.Trigger>
          <Tooltip.Panel class="bg-popover text-popover-foreground w-80 border-zinc-700 p-0 text-left text-xs leading-relaxed font-normal shadow-lg">
            <span class="flex items-center gap-2 border-b border-zinc-700 px-3 py-2">
              <span class="flex min-w-0 flex-col">
                <span class="text-sm leading-tight font-semibold">{name}</span>
                <span class="text-muted-foreground text-[0.6875rem]">
                  {styleText}
                </span>
              </span>
              <span class="ml-auto shrink-0">
                <KindBadge key={id} kind={kind} />
              </span>
            </span>
            <span class="flex flex-col gap-1.5 px-3 py-2">
              <GameText
                key={id}
                view={rich}
                class="text-muted-foreground text-xs"
              />
              {!fits && (
                <span class="text-alert flex items-start gap-1.5">
                  <LuBan class="mt-0.5 size-3 shrink-0" />
                  {t(
                    "cradle.otherWeaponTip@@For another weapon type: it counts 0 with the chosen weapon.",
                  )}
                </span>
              )}
            </span>
            <span class="text-muted-foreground flex items-center justify-end gap-2 border-t border-zinc-700 px-3 py-1.5">
              {isOn && (
                <span class="text-primary mr-auto font-medium">
                  {t("cradle.equippedMark@@Equipped")}
                </span>
              )}
              {action}
            </span>
          </Tooltip.Panel>
        </Tooltip.Root>
      );
    };

    /** An equipped override: name, text, effect controls and own bonuses. */
    const card = (sv: CradleSlotView) => {
      const id = sv.id;
      const name = sv.name;
      const kind = sv.kind;
      const source = sv.source;
      const rich: RichView = {
        paragraphs: sv.rich.paragraphs,
        tips: sv.rich.tips,
        fallback: sv.rich.fallback,
      };
      const letters = c?.byId.get(id)?.initials ?? "";
      const counted = sv.effects.filter((e) => e.inModel && !e.otherWeapon);
      const other = sv.effects.filter((e) => e.inModel && e.otherWeapon);
      const outside = sv.effects.filter((e) => !e.inModel);
      const custom = state.custom[source] ?? [];
      return (
        <li
          key={id}
          data-cradle-card={id}
          class="bg-background/60 flex flex-col rounded-md border"
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-2">
            <span class="border-primary/60 flex size-9 shrink-0 items-center justify-center rounded-full border">
              {overrideIcon(id, sv.icons, letters, "size-7")}
            </span>
            <div class="flex min-w-36 flex-1 flex-col">
              <span
                class={cn(
                  "text-sm leading-tight font-semibold text-pretty break-words hyphens-auto",
                  sv.duplicate && "line-through",
                )}
              >
                {name}
              </span>
              <span class="text-muted-foreground text-xs">
                {styleName(sv.styleLabel || sv.styleType)}
              </span>
            </div>
            <div class="ml-auto flex shrink-0 items-center gap-1.5">
              {!sv.duplicate && <KindBadge key={id} kind={kind} />}
              <Button
                size="sm"
                look="ghost"
                class="text-muted-foreground size-7 p-0"
                aria-label={t("cradle.unequip@@Unequip")}
                title={t("cradle.unequip@@Unequip")}
                onClick$={() => unequip(id)}
              >
                <LuX class="size-3.5" />
              </Button>
            </div>
          </div>
          <div class="flex flex-col gap-1.5 px-3 py-2.5">
            <GameText
              key={id}
              view={rich}
              class="text-muted-foreground text-sm"
            />
            {sv.duplicate && (
              <p class="text-alert text-xs">
                {t(
                  "cradle.duplicate@@This override (or its effect) is equipped twice: it counts once.",
                )}
              </p>
            )}
            {counted.length > 0 && (
              <ul class="mt-0.5 flex flex-col">
                {effectRows(counted, (e) => e.effect).map((row) =>
                  effectRow(id, row),
                )}
              </ul>
            )}
            {other.length > 0 && (
              <p class="text-muted-foreground/80 text-xs">
                {t(
                  "cradle.otherWeapon@@For another weapon type (not counted):",
                )}{" "}
                {Array.from(
                  new Set(
                    other.map(
                      (e) =>
                        `${bucketLabel(e.effect.bucket)} ${pv(e.effect.bucket, e.effect.value || e.effect.perStack)} (${conditionLabels(condLabel, e.effect.conditions).join(", ")})`,
                    ),
                  ),
                ).join("; ")}
              </p>
            )}
            {outside.length > 0 && (
              <p class="text-muted-foreground/80 text-xs">
                {t("armor.notInModel@@Not in the damage model:")}{" "}
                {Array.from(
                  new Set(
                    outside.map(
                      (e) =>
                        `${e.attrName}${unNote(e.effect)}${e.effect.target === "enemy" ? ` (${t("armor.onTarget@@on the target")})` : ""}`,
                    ),
                  ),
                ).join(", ")}
              </p>
            )}
            {!sv.duplicate && (
              <div class="mt-0.5 flex flex-col gap-1.5">
                <CustomBonuses
                  key={id}
                  list={custom}
                  labels={labels ?? {}}
                  onAdd$={$(() => {
                    const all = build.cradle.custom;
                    if (!all[source]) all[source] = [];
                    all[source].push({ bucket: "weaponDmg", value: "0" });
                  })}
                />
                {(kind === "text" || outside.length > 0) && !custom.length && (
                  <p class="text-muted-foreground/80 text-xs">
                    {t(
                      "cradle.customHint@@For effects the calculator cannot read you can add the bonus yourself.",
                    )}
                  </p>
                )}
              </div>
            )}
          </div>
        </li>
      );
    };

    const totals = res.value.totals;
    const confirmClear = t(
      "cradle.confirmClear@@Take off all overrides? Their settings and own bonuses are removed.",
    );

    return (
      <Section
        step="3b"
        title={t("cradle.heading@@Cradle")}
        hint={t(
          "cradle.hint@@The overrides of a scenario, in the rows and the order of the game. Click an override to equip it or to take it off (up to 8). Effects that the calculator can read from the game data are added to the bonuses; effects for another weapon type than the chosen weapon count 0. Conditional effects are on by default with all stacks: set them to your situation. Switch the cradle off for a scenario without it: the overrides stay chosen, but do not count.",
        )}
        contentClass="flex flex-col gap-3"
      >
        {status.value === "error" && (
          <p q:slot="actions" class="text-alert text-xs">
            {t("cradle.loadError@@The cradle could not be read.")}
          </p>
        )}
        {c && (
          <span
            q:slot="actions"
            data-cradle-count={`${usedCount}/${limit}`}
            class={cn(
              "text-xs whitespace-nowrap tabular-nums",
              showNoSlot ? "text-alert" : "text-muted-foreground",
            )}
          >
            {t("cradle.used@@{{n}}/{{m}} equipped", {
              n: usedCount,
              m: limit,
            })}
          </span>
        )}
        {wildN > 0 && (
          <span q:slot="actions" data-cradle-wild={String(wildN)}>
            <WildcardBadge
              label={t("cradle.wildCount@@{{n}} × any", { n: wildN })}
              title={t(
                "cradle.wildHint@@{{n}} slots make no damage difference (found by the optimizer): any override there, or none. The mark ends when you change the overrides.",
                { n: wildN },
              )}
            />
          </span>
        )}
        <label
          q:slot="actions"
          class="flex cursor-pointer items-center gap-2 text-xs font-medium whitespace-nowrap"
          title={t(
            "cradle.useHint@@Off: the equipped overrides stay chosen, but they do not count in the result, the simulation and the comparison.",
          )}
        >
          <Switch
            checked={on}
            data-cradle-switch
            onInput$={(_, el) => (build.cradle.on = el.checked)}
          />
          {t("cradle.use@@Use cradle")}
        </label>

        {!on && (
          <p
            data-cradle-off
            class="border-alert/40 bg-alert/10 rounded-md border px-3 py-2 text-xs"
          >
            {t(
              "cradle.off@@The cradle is off: the overrides do not count. Switch it on to use them again.",
            )}
          </p>
        )}

        {status.value === "loading" && (
          <div class="flex flex-col gap-2" aria-busy="true">
            <span class="sr-only">
              {t("cradle.loading@@Loading the cradle …")}
            </span>
            <Skeleton class="h-10 w-full" />
          </div>
        )}

        {c && list && (
          <div
            class={cn(
              "flex items-start gap-4 transition-opacity xl:gap-6",
              !on && "opacity-50",
            )}
          >
            {/* left: the overrides of the scenario, as the game lists them */}
            <div class="sticky top-4 flex w-[19.5rem] shrink-0 flex-col gap-3">
              <div class="flex flex-col gap-1">
                <label class="flex flex-col gap-1">
                  <span class="text-muted-foreground text-xs font-medium">
                    {t("cradle.list.label@@Overrides of the scenario")}
                  </span>
                  <select
                    class={cn(fieldClass, "w-full")}
                    data-cradle-lists
                    value={listId}
                    onChange$={(_, el) => (chosenList.value = el.value)}
                  >
                    {c.lists.map((l) => (
                      <option
                        key={l.id}
                        value={l.id}
                        selected={l.id === listId}
                      >
                        {listLabel(l)}
                      </option>
                    ))}
                  </select>
                </label>
                {scenarioText && (
                  <p
                    class="text-muted-foreground/80 line-clamp-2 text-xs text-pretty"
                    title={scenarioText}
                  >
                    {scenarioText}
                  </p>
                )}
                {unlockText && (
                  <p class="text-muted-foreground/80 text-xs text-pretty">
                    {t("cradle.list.unlock@@In the game:")} {unlockText}
                  </p>
                )}
              </div>

              <div class="relative flex flex-col gap-3 pl-6" data-cradle-list>
                <span
                  class="bg-primary/35 absolute top-1 bottom-1 left-[5px] w-px"
                  aria-hidden="true"
                />
                {list.stages.map((stage, i) => (
                  <div
                    key={`${listId}:${i}`}
                    class="flex flex-col gap-2"
                    data-cradle-stage={i}
                  >
                    {/* the game shows no heading for the overrides of the start */}
                    {stage.level > 0 && stage.title ? (
                      <p class="text-primary/90 relative text-xs leading-snug text-pretty">
                        <span
                          class="bg-primary ring-card absolute top-[0.3rem] -left-[1.3125rem] size-[7px] rounded-full ring-2"
                          aria-hidden="true"
                        />
                        {stage.title}
                      </p>
                    ) : (
                      <span class="sr-only">{stage.title}</span>
                    )}
                    <div class="flex flex-wrap gap-3">
                      {stage.ids.map((id) => {
                        const x = c.byId.get(id);
                        return x ? overrideButton(x) : null;
                      })}
                    </div>
                  </div>
                ))}
                {extra.length > 0 && (
                  <div class="flex flex-col gap-2" data-cradle-stage="extra">
                    <p class="text-muted-foreground relative text-xs leading-snug text-pretty">
                      <span
                        class="ring-card absolute top-[0.3rem] -left-[1.3125rem] size-[7px] rounded-full bg-zinc-500 ring-2"
                        aria-hidden="true"
                      />
                      {t(
                        "cradle.list.extra@@Equipped, but not in this list (another scenario):",
                      )}
                    </p>
                    <div class="flex flex-wrap gap-3">
                      {extra.map((id) => {
                        const x = c.byId.get(id);
                        return x ? overrideButton(x) : null;
                      })}
                    </div>
                  </div>
                )}
              </div>

              <ul class="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.6875rem]">
                <li class="flex items-center gap-1.5">
                  <span class="bg-primary text-primary-foreground flex size-3.5 items-center justify-center rounded-[3px] text-[0.5625rem] leading-none font-bold">
                    E
                  </span>
                  {t("cradle.legend.equipped@@equipped")}
                </li>
                <li class="flex items-center gap-1.5">
                  <span class="size-1.5 rounded-full bg-emerald-400" />
                  {t("cradle.legend.calculated@@calculated")}
                </li>
                <li class="flex items-center gap-1.5">
                  <LuBan class="size-3" />
                  {t("cradle.legend.otherWeapon@@other weapon type")}
                </li>
              </ul>
            </div>

            {/* right: the equipped overrides with their effect controls */}
            <div class="flex min-w-0 flex-1 flex-col gap-2">
              <div class="flex min-h-7 items-center gap-2">
                <span class="text-sm font-medium">
                  {t("cradle.equipped@@Equipped overrides")}
                </span>
                {showNoSlot && (
                  <span class="text-alert text-xs" data-cradle-full>
                    {t(
                      "cradle.full@@All {{m}} slots are in use: take one off first.",
                      { m: limit },
                    )}
                  </span>
                )}
                {usedCount > 0 && (
                  <Button
                    size="sm"
                    look="ghost"
                    class="text-muted-foreground ml-auto h-7 shrink-0 px-2 text-xs whitespace-nowrap"
                    data-cradle-clear
                    onClick$={() => {
                      if (!confirm(confirmClear)) return;
                      clearCradle(build.cradle);
                      noSlot.value = false;
                    }}
                  >
                    {t("cradle.clear@@Unequip all")}
                  </Button>
                )}
              </div>

              {equipped.length === 0 ? (
                <p class="bg-background/60 text-muted-foreground rounded-md border border-dashed px-4 py-6 text-center text-sm">
                  {t(
                    "cradle.none@@No override equipped. Click an override in the list.",
                  )}
                </p>
              ) : (
                <ul class="flex flex-col gap-2">{equipped.map(card)}</ul>
              )}

              {/* totals of all overrides */}
              <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 pt-1 text-xs">
                <span class="text-muted-foreground mr-1">
                  {t("cradle.total@@All overrides:")}
                </span>
                {Object.entries(totals)
                  .filter(([, x]) => x !== 0)
                  .map(([b, x]) => (
                    <span
                      key={b}
                      class="bg-muted rounded-sm px-1.5 py-0.5 whitespace-nowrap"
                    >
                      {bucketLabel(b)}{" "}
                      <span class="text-data-ref tabular-nums">{pv(b, x)}</span>
                    </span>
                  ))}
                {Object.values(totals).every((x) => x === 0) && (
                  <span class="text-muted-foreground">
                    {on
                      ? t("cradle.totalNone@@no bonuses yet")
                      : t("cradle.totalOff@@none (the cradle is off)")}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </Section>
    );
  },
);
