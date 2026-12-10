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
  type AttrEffect,
  type EffectSetting,
} from "../../lib/buff-effects";
import { isAbsoluteBucket, type Bucket } from "../../lib/mods";
import {
  PickerDialog,
  PickerGroup,
  chipClass,
  pickRowClass,
} from "../common/picker-dialog";
import { Section } from "../common/section";
import { GameIcon } from "../game-icon/game-icon";
import { Button, Skeleton } from "../ui";
import { MAIN_ATTR } from "./bucket-labels";
import { conditionLabeler, conditionLabels } from "./cond-labels";
import {
  cradleResult,
  cradleView,
  emptyCradleResult,
  type CradleContext,
  type CradleEffectView,
  type CradleResult,
  type CradleState,
} from "./cradle-view";
import { CustomBonuses, EffectRow, KindBadge } from "./effect-controls";
import { effectRows, type EffectRowModel } from "./effect-rows";
import { effectTexts } from "./effect-texts";
import { GameText } from "./game-text";
import type { SimView } from "./sim-calc";
import type { RichView } from "./rich-view";

/** Box of an override icon. */
const ICON_BOX = "bg-muted/60 rounded-sm";

/** Flat values (Psi Intensity, stacks) are shown as numbers, the rest as percent. */
const isAbsolute = (bucket: string) => isAbsoluteBucket(bucket as Bucket);

/** Filter group of the picker: the style of the game (ordinary, season, faction, core). */
const styleOf = (x: { styleType: string; styleLabel: string }) =>
  x.styleLabel || x.styleType;

/** A small cradle glyph for empty slots and missing icons. */
const CradleGlyph = ({ class: cls }: { class?: string }) => (
  <svg
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.4"
    class={cls}
    aria-hidden="true"
  >
    <circle cx="8" cy="8" r="5.5" />
    <circle cx="8" cy="8" r="2" />
  </svg>
);

export interface CradlePanelProps {
  /** Game data of the cradle (cradleContext(await loadCradle(tableByKey), translator)). */
  ctx: Signal<NoSerialize<CradleContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  /** The build: the panel reads and changes its cradle state (`build.cradle`). */
  build: { cradle: CradleState };
  /** weapon_type of the build's weapon (0 = none): effects for other weapon types count 0. */
  weaponType: number;
  /** Output: the bonuses of the overrides for the damage model. */
  result: Signal<CradleResult>;
  /** Display names of the buckets (see bucketLabels in bucket-labels.ts). */
  labels?: Record<string, string>;
  /** The last simulation: how each effect is counted (simulated or an assumption) and its activity. */
  sim?: Signal<SimView | null>;
}

export const CradlePanel = component$<CradlePanelProps>(
  ({ ctx, status, build, weaponType, result, labels, sim }) => {
    const t = inlineTranslate();
    const fn = useFormatNumber();
    const condLabel = conditionLabeler();
    const texts = effectTexts(fn);
    const slotText = (n: number) => t("cradle.slot@@Slot {{n}}", { n: n });
    const active = useSignal(0);
    const search = useSignal("");
    const style = useSignal("");
    const picking = useSignal(false);

    const view = useComputed$(() => {
      const c = ctx.value;
      return c ? cradleView(c, build.cradle, weaponType) : null;
    });

    // hand the bonuses to the calculator
    const res = useComputed$(() =>
      view.value ? cradleResult(view.value, build.cradle) : emptyCradleResult(),
    );
    useTask$(({ track }) => {
      result.value = track(() => res.value);
    });

    const styles = useComputed$(() => {
      const c = ctx.value;
      if (!c) return [] as string[];
      return [...new Set(c.items.map(styleOf))].sort((a, b) =>
        a.localeCompare(b),
      );
    });

    const list = useComputed$(() => {
      const c = ctx.value;
      if (!c) return [];
      const q = search.value.trim().toLowerCase();
      const st = style.value;
      return c.items
        .filter(
          (x) => (!q || x.search.includes(q)) && (!st || styleOf(x) === st),
        )
        .map((x) => ({ ...x }));
    });

    const openPicker = $((i: number) => {
      active.value = i;
      search.value = "";
      style.value = "";
      picking.value = true;
    });

    /** Put an override into a slot (null = empty); its old settings are dropped. */
    const setSlot = $((i: number, id: string | null) => {
      const slots = build.cradle.slots;
      const old = slots[i];
      if (old === id) return;
      slots[i] = id;
      if (old && !slots.includes(old)) {
        const prefix = `cradle:${old}`;
        for (const k of Object.keys(build.cradle.effects))
          if (k.startsWith(prefix + ":")) delete build.cradle.effects[k];
        delete build.cradle.custom[prefix];
      }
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

    const state = build.cradle;
    const v = view.value;
    const c = ctx.value;
    const sv = v?.slots[active.value] ?? null;
    // plain copies for the child components: `sv.rich` in JSX is a store prop that can keep the
    // value of the slot tab that was shown before
    const svKind = sv?.kind ?? "text";
    const svRich = sv?.rich as RichView; // only used where sv exists
    const svKey = `${active.value}:${sv?.id}`;
    const count = list.value.length;
    const used = new Set(state.slots.filter(Boolean));
    const usedCount = used.size;
    const slotCount = state.slots.length;
    const activeNumber = active.value + 1;

    /** Switch, stacks and uptime of one effect (same controls as in the mod panel). */
    const effectInfo = sim?.value?.effectInfo;
    /** One row: an effect, or the effects of one course (same controls as in the mod panel). */
    const effectRow = (row: EffectRowModel<CradleEffectView>) => {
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
      const mean = x.course
        ? row.items
            .map((r) => pv(r.effect.bucket, effectInfo?.[r.key]?.value ?? 0))
            .join(" / ")
        : undefined;
      return (
        <EffectRow
          key={`${svKey}:${key}`}
          parts={row.items.map((r) => ({
            label:
              bucketLabel(r.effect.bucket) +
              (MAIN_ATTR.has(r.effect.attr) ? "" : ` (${r.attrName})`),
            value: valueText(r.effect),
          }))}
          conditions={conditions}
          setting={{ on: set.on, stacks: set.stacks, uptime: set.uptime }}
          maxStacks={x.maxStacks}
          conditional={
            x.conditions.length > 0 ||
            x.duration > 0 ||
            x.perStack !== 0 ||
            !!x.course?.length
          }
          mode={info?.mode}
          simText={texts.simulated(info, x.maxStacks, mean)}
          onChange$={$((next: EffectSetting) => {
            // the members of a course row share the setting
            for (const k of keys) build.cradle.effects[k] = { ...next };
          })}
        />
      );
    };

    const totals = res.value.totals;
    const rowClass = "grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 py-2.5";

    return (
      <Section
        step="3b"
        title={t("cradle.heading@@Cradle")}
        hint={t(
          "cradle.hint@@Choose the cradle overrides (up to 8). Effects that the calculator can read from the game data are added to the bonuses; effects for another weapon type than the chosen weapon count 0. Conditional effects are on by default with all stacks: set them to your situation.",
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
            class="text-muted-foreground text-xs whitespace-nowrap tabular-nums"
          >
            {t("cradle.used@@{{n}} of {{m}} slots", {
              n: usedCount,
              m: slotCount,
            })}
          </span>
        )}

        {/* slots: one tile per slot, the active one shows its details below */}
        <div class="grid grid-cols-8 gap-1.5">
          {state.slots.map((id, i) => {
            const x = v?.slots[i];
            const isActive = i === active.value;
            return (
              <button
                key={i}
                type="button"
                title={x ? x.name : undefined}
                aria-pressed={isActive}
                class={cn(
                  "focus-visible:ring-ring flex min-w-0 flex-col items-center gap-1 rounded-md border px-1.5 pt-2 pb-1.5 text-center transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                  isActive
                    ? "border-primary bg-primary/10"
                    : "bg-background hover:border-zinc-600",
                )}
                onClick$={() => {
                  if (!build.cradle.slots[i] && ctx.value) return openPicker(i);
                  active.value = i;
                }}
              >
                {x ? (
                  <GameIcon
                    key={`${i}:${id}`}
                    name={x.icons}
                    class={cn("size-8", ICON_BOX)}
                  >
                    <CradleGlyph class="size-4" />
                  </GameIcon>
                ) : (
                  <span class="text-muted-foreground/60 flex size-8 items-center justify-center rounded-full border border-dashed border-zinc-600">
                    {id && !c ? (
                      <Skeleton class="size-4 rounded-full" />
                    ) : (
                      <CradleGlyph class="size-4" />
                    )}
                  </span>
                )}
                <span class="text-muted-foreground text-[10px] leading-none font-medium tracking-wide uppercase">
                  {slotText(i + 1)}
                </span>
                <span
                  class={cn(
                    "w-full truncate text-xs leading-tight",
                    x
                      ? cn("font-medium", x.duplicate && "line-through")
                      : "text-muted-foreground/70",
                  )}
                >
                  {x ? x.name : t("cradle.empty@@Empty")}
                </span>
              </button>
            );
          })}
        </div>

        {status.value === "loading" && (
          <div class="flex flex-col gap-2" aria-busy="true">
            <span class="sr-only">
              {t("cradle.loading@@Loading the cradle …")}
            </span>
            <Skeleton class="h-10 w-full" />
          </div>
        )}

        {c && !sv && (
          <div class="bg-background/60 flex items-center gap-3 rounded-md border border-dashed px-4 py-3">
            <span class="text-muted-foreground text-sm">
              {t("cradle.emptyNamed@@No override in slot {{n}}.", {
                n: activeNumber,
              })}
            </span>
            <Button
              size="sm"
              look="outline"
              class="ml-auto h-7 gap-1.5 px-2.5 text-xs"
              onClick$={() => openPicker(active.value)}
            >
              <LuPlus class="size-3.5" />
              {t("cradle.choose@@Choose override")}
            </Button>
          </div>
        )}

        {c && sv && (
          <div class="bg-background/60 flex flex-col rounded-md border">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2.5">
              <div class="flex min-w-0 items-center gap-3">
                <GameIcon
                  key={svKey}
                  name={sv.icons}
                  alt={sv.name}
                  class={cn("size-9", ICON_BOX)}
                >
                  <CradleGlyph class="size-5" />
                </GameIcon>
                <div class="flex min-w-0 flex-col">
                  <span class="truncate text-sm leading-tight font-semibold">
                    {sv.name}
                  </span>
                  <span class="text-muted-foreground text-xs">
                    {slotText(sv.index + 1)} ·{" "}
                    {styleName(sv.styleLabel || sv.styleType)}
                  </span>
                </div>
              </div>
              <div class="ml-auto flex items-center gap-1">
                <Button
                  size="sm"
                  look="outline"
                  class="h-7 gap-1.5 px-2.5 text-xs"
                  onClick$={() => openPicker(active.value)}
                >
                  <LuReplace class="size-3.5" />
                  {t("cradle.change@@Change")}
                </Button>
                <Button
                  size="sm"
                  look="ghost"
                  class="text-muted-foreground size-7 p-0"
                  aria-label={t("cradle.remove@@Remove")}
                  title={t("cradle.remove@@Remove")}
                  onClick$={() => setSlot(active.value, null)}
                >
                  <LuTrash2 class="size-3.5" />
                </Button>
              </div>
            </div>
            <ul class="flex flex-col divide-y px-3">
              <li class={rowClass}>
                <div class="flex flex-col items-start gap-1.5">
                  <span class="text-muted-foreground text-xs font-medium">
                    {t("cradle.effect@@Effect")}
                  </span>
                  {!sv.duplicate && <KindBadge key={svKey} kind={svKind} />}
                </div>
                <div class="flex min-w-0 flex-col gap-1">
                  <GameText
                    key={svKey}
                    view={svRich}
                    class="text-muted-foreground text-sm"
                  />
                  {sv.duplicate && (
                    <p class="text-alert text-xs">
                      {t(
                        "cradle.duplicate@@This override (or its effect) is already in another slot: it counts once.",
                      )}
                    </p>
                  )}
                  {sv.effects.some((e) => e.inModel && !e.otherWeapon) && (
                    <ul class="mt-0.5 flex flex-col">
                      {effectRows(
                        sv.effects.filter((e) => e.inModel && !e.otherWeapon),
                        (e) => e.effect,
                      ).map(effectRow)}
                    </ul>
                  )}
                  {sv.effects.some((e) => e.inModel && e.otherWeapon) && (
                    <p class="text-muted-foreground/80 text-xs">
                      {t(
                        "cradle.otherWeapon@@For another weapon type (not counted):",
                      )}{" "}
                      {Array.from(
                        new Set(
                          sv.effects
                            .filter((e) => e.inModel && e.otherWeapon)
                            .map(
                              (e) =>
                                `${bucketLabel(e.effect.bucket)} ${pv(e.effect.bucket, e.effect.value || e.effect.perStack)} (${conditionLabels(condLabel, e.effect.conditions).join(", ")})`,
                            ),
                        ),
                      ).join("; ")}
                    </p>
                  )}
                  {sv.effects.some((e) => !e.inModel) && (
                    <p class="text-muted-foreground/80 text-xs">
                      {t("armor.notInModel@@Not in the damage model:")}{" "}
                      {Array.from(
                        new Set(
                          sv.effects
                            .filter((e) => !e.inModel)
                            .map(
                              (e) =>
                                `${e.attrName}${e.effect.target === "enemy" ? ` (${t("armor.onTarget@@on the target")})` : ""}`,
                            ),
                        ),
                      ).join(", ")}
                    </p>
                  )}
                </div>
              </li>
              {!sv.duplicate && (
                <li class={rowClass}>
                  <span class="text-muted-foreground text-xs font-medium">
                    {t("cradle.own@@Own bonuses")}
                  </span>
                  <div class="flex flex-col gap-1.5">
                    <CustomBonuses
                      list={state.custom[sv.source] ?? []}
                      labels={labels ?? {}}
                      onAdd$={$(() => {
                        const custom = build.cradle.custom;
                        const key = sv.source;
                        if (!custom[key]) custom[key] = [];
                        custom[key].push({ bucket: "weaponDmg", value: "0" });
                      })}
                    />
                    {(sv.kind === "text" ||
                      sv.effects.some((e) => !e.inModel)) &&
                      !(state.custom[sv.source] ?? []).length && (
                        <p class="text-muted-foreground/80 text-xs">
                          {t(
                            "cradle.customHint@@For effects the calculator cannot read you can add the bonus yourself.",
                          )}
                        </p>
                      )}
                  </div>
                </li>
              )}
            </ul>
          </div>
        )}

        {/* totals of all overrides */}
        <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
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
                <span class="text-emerald-300 tabular-nums">{pv(b, x)}</span>
              </span>
            ))}
          {Object.values(totals).every((x) => x === 0) && (
            <span class="text-muted-foreground">
              {t("cradle.totalNone@@no bonuses yet")}
            </span>
          )}
        </div>

        <PickerDialog
          show={picking}
          title={t("cradle.pickTitle@@Choose override: slot {{n}}", {
            n: activeNumber,
          })}
          search={search}
          placeholder={t("cradle.search@@Search override or effect")}
          count={t("cradle.matches@@Matches: {{n}}", { n: count })}
          closeLabel={t("cradle.close@@Close")}
        >
          {picking.value && styles.value.length > 1 && (
            <div q:slot="filters" class="flex flex-wrap gap-1.5">
              <button
                type="button"
                class={chipClass(!style.value)}
                onClick$={() => (style.value = "")}
              >
                {t("cradle.filterAll@@All")}
              </button>
              {styles.value.map((x) => (
                <button
                  key={x}
                  type="button"
                  class={chipClass(style.value === x)}
                  onClick$={() => (style.value = style.value === x ? "" : x)}
                >
                  {styleName(x)}
                </button>
              ))}
            </div>
          )}
          {picking.value && (
            <PickerGroup
              title={t("cradle.pickAll@@All overrides")}
              empty={count ? "" : t("cradle.none@@No override found.")}
            >
              {list.value.map((x) => {
                const taken =
                  used.has(x.id) && state.slots[active.value] !== x.id;
                return (
                  <button
                    key={x.id}
                    type="button"
                    disabled={taken}
                    class={cn(
                      pickRowClass,
                      x.id === state.slots[active.value] &&
                        "border-primary bg-primary/10",
                      taken && "cursor-not-allowed opacity-45",
                    )}
                    onClick$={async () => {
                      await setSlot(active.value, x.id);
                      picking.value = false;
                    }}
                  >
                    <GameIcon name={x.icons} class={cn("size-8", ICON_BOX)}>
                      <CradleGlyph class="size-4" />
                    </GameIcon>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="flex min-w-0 items-center gap-2">
                        <span class="truncate text-sm font-medium">
                          {x.name}
                        </span>
                        {x.kind === "auto" && (
                          <span class="size-1.5 shrink-0 rounded-full bg-emerald-400" />
                        )}
                      </span>
                      <span
                        class="text-muted-foreground line-clamp-2 text-xs"
                        title={x.text}
                      >
                        {x.text}
                      </span>
                    </span>
                  </button>
                );
              })}
            </PickerGroup>
          )}
        </PickerDialog>
      </Section>
    );
  },
);
