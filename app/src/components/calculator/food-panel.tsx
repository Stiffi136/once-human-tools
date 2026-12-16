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
import { LuCupSoda, LuSearch, LuUtensils, LuX } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import {
  defaultSetting,
  type AttrEffect,
  type EffectSetting,
} from "../../lib/buff-effects";
import {
  eatFood,
  removeFood,
  setChef,
  type FoodCategory,
  type FoodKind,
  type FoodState,
} from "../../lib/food";
import { isAbsoluteBucket, type Bucket } from "../../lib/mods";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import { Section } from "../common/section";
import { GameIcon } from "../game-icon/game-icon";
import { Button, Skeleton, Switch } from "../ui";
import { MAIN_ATTR } from "./bucket-labels";
import {
  conditionLabeler,
  conditionLabels,
  unavailableNoter,
} from "./cond-labels";
import {
  CustomBonuses,
  EffectRow,
  KindBadge,
  fieldClass,
} from "./effect-controls";
import { effectRows, type EffectRowModel } from "./effect-rows";
import { effectTexts } from "./effect-texts";
import {
  emptyFoodResult,
  foodOn,
  foodResult,
  foodView,
  type FoodContext,
  type FoodEffectView,
  type FoodListItem,
  type FoodResult,
  type FoodSlotView,
} from "./food-view";
import { GameText } from "./game-text";
import type { RichView } from "./rich-view";
import type { SimView } from "./sim-calc";

const isAbsolute = (bucket: string) => isAbsoluteBucket(bucket as Bucket);

/** Filters of the list: the kind and the kind of effect. */
type FoodFilter = "" | FoodKind | FoodCategory;

export interface FoodPanelProps {
  ctx: Signal<NoSerialize<FoodContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  /** The build: the panel reads and changes its food state (`build.food`). */
  build: {
    food: FoodState;
    scenario?: ScenarioState;
    /** The target (its class decides checks of a unit's class). */
    target?: { enemyClass: EnemyClass };
  };
  /** Output: the bonuses of the food for the damage model. */
  result: Signal<FoodResult>;
  labels?: Record<string, string>;
  /** The last simulation: how each effect is counted and its activity. */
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
 * Food and drinks with a buff: a list with search and filters, and the active items (one food
 * and one drink effect, the Chef class two of each) with their effect controls. A new item of a
 * kind whose slots are full replaces the oldest one, as in the game.
 */
export const FoodPanel = component$<FoodPanelProps>(
  ({
    ctx,
    status,
    build,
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
    const search = useSignal("");
    const filter = useSignal<FoodFilter>("");
    /** The last click: what happened (a replaced item, the same buff). */
    const message = useSignal<"" | "replaced" | "same">("");

    const view = useComputed$(() => {
      const c = ctx.value;
      return c
        ? foodView(
            c,
            build.food,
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
    const res = useComputed$(() =>
      view.value ? foodResult(view.value, build.food) : emptyFoodResult(),
    );
    useTask$(({ track }) => {
      result.value = track(() => res.value);
    });
    useTask$(({ track }) => {
      track(() => build.food);
      message.value = "";
    });

    const list = useComputed$(() => {
      const c = ctx.value;
      if (!c) return [];
      const q = search.value.trim().toLowerCase();
      const f = filter.value;
      return c.items.filter(
        (x) =>
          (!q || x.search.includes(q)) &&
          (!f ||
            (f === "food" || f === "drink"
              ? x.kind === f
              : x.categories.includes(f as FoodCategory))),
      );
    });

    const toggle = $((id: string) => {
      const c = ctx.value;
      if (!c) return;
      if (
        build.food.items.includes(id) &&
        view.value?.slots.some((s) => s.id === id)
      ) {
        removeFood(build.food, id);
        message.value = "";
        return;
      }
      const r = eatFood(build.food, c.data, id);
      message.value = r === "replaced" || r === "same" ? r : "";
    });
    const remove = $((id: string) => {
      removeFood(build.food, id);
      message.value = "";
    });

    const p1 = (x: number, sign = true) =>
      `${sign && x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
    const pv = (bucket: string, x: number) =>
      isAbsolute(bucket)
        ? `${x > 0 ? "+" : ""}${fn(x, { maximumFractionDigits: 1 })}`
        : p1(x);
    const bucketLabel = (b: string) => labels?.[b] ?? b;
    const minutes = (s: number) => {
      const n = fn(s / 60, { maximumFractionDigits: 1 });
      return t("food.minutes@@{{n}} min", { n: n });
    };
    const kindName = (k: FoodKind) =>
      k === "drink" ? t("food.drink@@Drink") : t("food.food@@Food");

    const state = build.food;
    const v = view.value;
    const c = ctx.value;
    const on = foodOn(state);
    const chef = !!state.chef;
    const limit = v?.limit ?? 1;
    const slots = v?.slots ?? [];
    const active = new Set(slots.map((s) => s.id));
    const foods = slots.filter((s) => s.kind === "food");
    const drinks = slots.filter((s) => s.kind === "drink");
    const items = list.value;
    const effectInfo = sim?.value?.effectInfo;

    const filters: { id: FoodFilter; label: string }[] = [
      { id: "", label: t("food.filter.all@@All") },
      { id: "food", label: t("food.filter.food@@Food") },
      { id: "drink", label: t("food.filter.drink@@Drinks") },
      { id: "damage", label: t("food.filter.damage@@Damage") },
      { id: "crit", label: t("food.filter.crit@@Crit, weakspot") },
      {
        id: "status",
        label: t("food.filter.status@@Status, elements, keywords"),
      },
      { id: "defense", label: t("food.filter.defense@@HP, defense, stamina") },
      { id: "other", label: t("food.filter.other@@Other") },
    ];

    const effectRow = (
      cardKey: string,
      row: EffectRowModel<FoodEffectView>,
    ) => {
      const e = row.items[0];
      const key = e.key;
      const keys = row.items.map((r) => r.key);
      const set = state.effects[key] ?? defaultSetting(e.effect);
      const x = e.effect;
      const valueText = (y: AttrEffect) => {
        const perStack = pv(y.bucket, y.perStack);
        const stacksMax = y.maxStacks;
        return [
          y.value !== 0 ? pv(y.bucket, y.value) : "",
          y.perStack !== 0
            ? t("armor.perStack@@{{v}} per stack, max. {{n}}", {
                v: perStack,
                n: stacksMax,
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
      if (row.extra) conditions.push(texts.extra);
      const info = effectInfo?.[key];
      const mode = info?.mode;
      const maxStacks = x.maxStacks;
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
          simText={texts.simulated(info, x.maxStacks)}
          fixedStacks={info?.mode === "scenario" && info.stacks !== undefined}
          onChange$={$((next: EffectSetting) => {
            for (const k of keys) build.food.effects[k] = { ...next };
          })}
        />
      );
    };

    const card = (sv: FoodSlotView) => {
      const id = sv.id;
      const source = sv.source;
      const rich: RichView = {
        paragraphs: sv.rich.paragraphs,
        tips: sv.rich.tips,
        fallback: sv.rich.fallback,
      };
      const icons = [...sv.icons];
      const kind = sv.effectKind === "auto" ? "auto" : "text";
      const quality = Number(sv.quality);
      const counted = sv.effects.filter((e) => e.inModel);
      const outside = sv.effects.filter((e) => !e.inModel);
      const custom = state.custom[source] ?? [];
      const lasts = sv.duration > 0 ? minutes(sv.duration) : "";
      return (
        <li
          key={id}
          data-food-card={id}
          data-food-kind={sv.kind}
          class="bg-background/60 flex flex-col rounded-md border"
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-2">
            <GameIcon key={`${id}:icon`} name={icons} class="size-9 shrink-0">
              {sv.kind === "drink" ? (
                <LuCupSoda class="size-4" />
              ) : (
                <LuUtensils class="size-4" />
              )}
            </GameIcon>
            <div class="flex min-w-36 flex-1 flex-col">
              <span
                class={cn(
                  "text-sm leading-tight font-semibold",
                  qualityOf(ITEM_QUALITY, quality).text,
                )}
              >
                {sv.name}
              </span>
              <span class="text-muted-foreground text-xs">
                {kindName(sv.kind)} · {sv.buffName}
                {lasts && ` · ${t("food.lasts@@lasts {{d}}", { d: lasts })}`}
              </span>
            </div>
            <div class="ml-auto flex shrink-0 items-center gap-1.5">
              <KindBadge key={`${id}:kind`} kind={kind} />
              <Button
                size="sm"
                look="ghost"
                class="text-muted-foreground size-7 p-0"
                aria-label={t("food.remove@@Remove")}
                title={t("food.remove@@Remove")}
                onClick$={() => remove(id)}
              >
                <LuX class="size-3.5" />
              </Button>
            </div>
          </div>
          <div class="flex flex-col gap-1.5 px-3 py-2.5">
            <GameText
              key={`${id}:text`}
              view={rich}
              class="text-muted-foreground text-sm"
            />
            {counted.length > 0 && (
              <ul class="mt-0.5 flex flex-col">
                {effectRows(counted, (e) => e.effect).map((row) =>
                  effectRow(id, row),
                )}
              </ul>
            )}
            {outside.length > 0 && (
              <p class="text-muted-foreground/80 text-xs">
                {t("armor.notInModel@@Not in the damage model:")}{" "}
                {Array.from(
                  new Set(
                    outside.map((e) => `${e.attrName}${unNote(e.effect)}`),
                  ),
                ).join(", ")}
              </p>
            )}
            <div class="mt-0.5 flex flex-col gap-1.5">
              <CustomBonuses
                key={`${id}:custom`}
                list={custom}
                labels={labels ?? {}}
                onAdd$={$(() => {
                  const all = build.food.custom;
                  if (!all[source]) all[source] = [];
                  all[source].push({ bucket: "weaponDmg", value: "0" });
                })}
              />
            </div>
          </div>
        </li>
      );
    };

    const emptySlot = (k: FoodKind, i: number) => (
      <li
        key={`empty-${k}-${i}`}
        data-food-empty={k}
        class="text-muted-foreground flex items-center gap-2 rounded-md border border-dashed px-3 py-2.5 text-xs"
      >
        {k === "drink" ? (
          <LuCupSoda class="size-3.5" />
        ) : (
          <LuUtensils class="size-3.5" />
        )}
        {k === "drink"
          ? t("food.emptyDrink@@Drink slot: empty")
          : t("food.emptyFood@@Food slot: empty")}
      </li>
    );

    const row = (x: FoodListItem) => {
      const id = x.id;
      const isOn = active.has(id);
      const icons = [...x.icons];
      const quality = Number(x.quality);
      return (
        <li key={id}>
          <button
            type="button"
            data-food-item={id}
            data-food-item-kind={x.kind}
            aria-pressed={isOn}
            title={x.text}
            class={cn(
              "focus-visible:ring-ring flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
              isOn
                ? "border-primary bg-primary/10"
                : "bg-background border-zinc-800 hover:border-zinc-500",
            )}
            onClick$={() => toggle(id)}
          >
            <GameIcon key={`${id}:li`} name={icons} class="size-8 shrink-0">
              {x.kind === "drink" ? (
                <LuCupSoda class="size-3.5" />
              ) : (
                <LuUtensils class="size-3.5" />
              )}
            </GameIcon>
            <span class="flex min-w-0 flex-1 flex-col">
              <span
                class={cn(
                  "truncate text-sm font-medium",
                  qualityOf(ITEM_QUALITY, quality).text,
                )}
              >
                {x.name}
              </span>
              <span class="text-muted-foreground truncate text-xs">
                {x.buffName || x.text}
              </span>
            </span>
            {x.effectKind === "auto" && (
              <span
                class="size-1.5 shrink-0 rounded-full bg-emerald-400"
                title={t("calc.kind.auto@@Calculated")}
              />
            )}
            {isOn && (
              <span class="bg-primary text-primary-foreground flex size-4 shrink-0 items-center justify-center rounded-[3px] text-[0.625rem] leading-none font-bold">
                E
              </span>
            )}
          </button>
        </li>
      );
    };

    const totals = res.value.totals;
    const foodCount = `${foods.length}/${limit}`;
    const drinkCount = `${drinks.length}/${limit}`;
    const shown = items.length;

    return (
      <Section
        step="3d"
        title={t("food.heading@@Food and drinks")}
        hint={t(
          "food.hint@@Dishes and drinks with a buff from the game data. One food effect and one drink effect at the same time (the Chef class: two of each); a new one replaces the oldest of its kind, the same buff counts once. Most effects last 30 minutes. Effects the calculator can read go into the result, the simulation and the comparison.",
        )}
        contentClass="flex flex-col gap-3"
      >
        {status.value === "error" && (
          <p q:slot="actions" class="text-alert text-xs">
            {t("food.loadError@@The food could not be read.")}
          </p>
        )}
        {c && (
          <span
            q:slot="actions"
            data-food-count={`${foodCount}|${drinkCount}`}
            class="text-muted-foreground text-xs whitespace-nowrap tabular-nums"
          >
            {t("food.count@@Food {{f}} · drinks {{d}}", {
              f: foodCount,
              d: drinkCount,
            })}
          </span>
        )}
        {wildN > 0 && (
          <span q:slot="actions" data-food-wild={String(wildN)}>
            <WildcardBadge
              label={t("food.wildCount@@{{n}} × any", { n: wildN })}
              title={t(
                "food.wildHint@@{{n}} food or drink places make no damage difference (found by the optimizer): any dish or drink there, or none. The mark ends when you change the food.",
                { n: wildN },
              )}
            />
          </span>
        )}
        <label
          q:slot="actions"
          class="flex cursor-pointer items-center gap-2 text-xs font-medium whitespace-nowrap"
          title={t(
            "food.chefHint@@The Chef class (Glutton): two food effects and two drink effects at the same time.",
          )}
        >
          <Switch
            checked={chef}
            data-food-chef
            onInput$={(_, el) => {
              const cx = ctx.value;
              if (cx) setChef(build.food, cx.data, el.checked);
              else build.food.chef = el.checked;
            }}
          />
          {t("food.chef@@Chef")}
        </label>
        <label
          q:slot="actions"
          class="flex cursor-pointer items-center gap-2 text-xs font-medium whitespace-nowrap"
          title={t(
            "food.useHint@@Off: the food stays chosen, but it does not count in the result, the simulation and the comparison.",
          )}
        >
          <Switch
            checked={on}
            data-food-switch
            onInput$={(_, el) => (build.food.on = el.checked)}
          />
          {t("food.use@@Use food")}
        </label>

        {!on && (
          <p
            data-food-off
            class="border-alert/40 bg-alert/10 rounded-md border px-3 py-2 text-xs"
          >
            {t(
              "food.off@@The food is off: it does not count. Switch it on to use it again.",
            )}
          </p>
        )}

        {status.value === "loading" && (
          <div class="flex flex-col gap-2" aria-busy="true">
            <span class="sr-only">{t("food.loading@@Loading the food …")}</span>
            <Skeleton class="h-10 w-full" />
          </div>
        )}

        {c && (
          <div
            class={cn(
              "flex items-start gap-4 transition-opacity xl:gap-6",
              !on && "opacity-50",
            )}
          >
            {/* left: the list */}
            <div class="flex w-[19.5rem] shrink-0 flex-col gap-2">
              <label class="relative">
                <LuSearch class="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
                <input
                  type="search"
                  data-food-search
                  class={cn(fieldClass, "h-8 w-full pl-7")}
                  placeholder={t("food.search@@Search dish, drink or effect")}
                  value={search.value}
                  onInput$={(_, el) => (search.value = el.value)}
                />
              </label>
              <div class="flex flex-wrap gap-1" data-food-filters>
                {filters.map((f) => (
                  <button
                    key={f.id || "all"}
                    type="button"
                    data-food-filter={f.id || "all"}
                    aria-pressed={filter.value === f.id}
                    class={cn(
                      "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                      filter.value === f.id
                        ? "border-primary bg-primary/15 text-foreground"
                        : "text-muted-foreground hover:text-foreground border-zinc-700",
                    )}
                    onClick$={() => (filter.value = f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <p class="text-muted-foreground text-[11px]">
                {t("food.matches@@{{n}} items · click: eat or remove", {
                  n: shown,
                })}
              </p>
              <ul
                class="flex max-h-[26rem] flex-col gap-1 overflow-y-auto pr-1"
                data-food-list
              >
                {items.map(row)}
              </ul>
            </div>

            {/* right: the active items */}
            <div class="flex min-w-0 flex-1 flex-col gap-2">
              <div class="flex min-h-7 items-center gap-2">
                <span class="text-sm font-medium">
                  {t("food.active@@Active effects")}
                </span>
                {message.value === "replaced" && (
                  <span
                    class="text-muted-foreground text-xs"
                    data-food-message="replaced"
                  >
                    {t(
                      "food.replaced@@The slots of this kind were full: the oldest item was replaced.",
                    )}
                  </span>
                )}
                {message.value === "same" && (
                  <span class="text-alert text-xs" data-food-message="same">
                    {t(
                      "food.same@@This buff is already active: it counts once.",
                    )}
                  </span>
                )}
              </div>
              <ul class="flex flex-col gap-2">
                {foods.map(card)}
                {Array.from(
                  { length: Math.max(0, limit - foods.length) },
                  (_, i) => emptySlot("food", i),
                )}
                {drinks.map(card)}
                {Array.from(
                  { length: Math.max(0, limit - drinks.length) },
                  (_, i) => emptySlot("drink", i),
                )}
              </ul>

              <div
                class="flex flex-wrap items-center gap-x-1.5 gap-y-1 pt-1 text-xs"
                data-food-total
              >
                <span class="text-muted-foreground mr-1">
                  {t("food.total@@All food:")}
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
                      ? t("food.totalNone@@no bonuses yet")
                      : t("food.totalOff@@none (the food is off)")}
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
