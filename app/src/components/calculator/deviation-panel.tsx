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
import { LuReplace, LuSparkles, LuX } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import {
  defaultSetting,
  type AttrEffect,
  type EffectSetting,
} from "../../lib/buff-effects";
import {
  addInventoryItem,
  deviationItem,
  inInventory,
  type DeviationItem as OwnedDeviation,
  type InventoryItem,
} from "../../lib/builds";
import {
  DEFAULT_HIT_INTERVAL,
  DEVIATION_RATINGS,
  OWN_KEY,
  type TargetDeltaKey,
} from "../../lib/deviations";
import { isAbsoluteBucket, type Bucket } from "../../lib/mods";
import { Section } from "../common/section";
import { Button, Skeleton, Switch } from "../ui";
import { Segmented } from "../common/segmented";
import { MAIN_ATTR } from "./bucket-labels";
import { conditionLabeler, conditionLabels } from "./cond-labels";
import {
  DeviationPicker,
  RoleBadges,
  TraitPicker,
  deviationIcon,
} from "./deviation-picker";
import {
  chooseDeviation,
  clearDeviation,
  computeDeviation,
  deviationOn,
  emptyDeviationResult,
  toggleTrait,
  traitsFor,
  type DeviationContext,
  type DeviationEffectView,
  type DeviationResult,
  type DeviationState,
} from "./deviation-view";
import {
  CustomBonuses,
  EffectRow,
  KindBadge,
  fieldClass,
} from "./effect-controls";
import { effectRows, type EffectRowModel } from "./effect-rows";
import { effectTexts } from "./effect-texts";
import { GameText, SectionHeading } from "./game-text";
import { InventoryButton } from "./inventory-button";
import type { SimView } from "./sim-calc";
import type { RichView } from "./rich-view";

export interface DeviationPanelProps {
  /** Game data of the deviations (deviationContext(await loadDeviations(…), translator)). */
  ctx: Signal<NoSerialize<DeviationContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  /** The build: the panel reads and changes its deviation state (`build.deviation`). */
  build: { deviation: DeviationState };
  /** The inventory (a store: the package button adds the deviation). */
  inventory: { list: InventoryItem[] };
  /** Output: the bonuses, the target changes and the own hits for the damage model. */
  result: Signal<DeviationResult>;
  /** Psi Intensity of the build (the base of the deviation's own hits). */
  psi: number;
  /** Display names of the buckets (see bucketLabels in bucket-labels.ts). */
  labels?: Record<string, string>;
  /** The last simulation: how each effect is counted (simulated or an assumption). */
  sim?: Signal<SimView | null>;
}

/**
 * The combat deviation: one companion (as in the game), its Skill Rating, the level of its
 * attack table, its traits and the interval of its own hits. Its debuff on the target, the traits'
 * buffs and its own hits go into the result, the simulation and the comparison.
 */
export const DeviationPanel = component$<DeviationPanelProps>(
  ({ ctx, status, build, inventory, result, psi, labels, sim }) => {
    const t = inlineTranslate();
    const fn = useFormatNumber();
    const condLabel = conditionLabeler();
    const texts = effectTexts(fn);
    const picking = useSignal(false);
    const pickingTraits = useSignal(false);
    const traitMessage = useSignal("");

    const computed = useComputed$(() => {
      const c = ctx.value;
      if (!c) return { view: null, result: emptyDeviationResult() };
      // the view also when the deviation is off (the panel shows it dimmed)
      const on = computeDeviation(c, build.deviation);
      if (on.view || !build.deviation.id) return on;
      const shown = computeDeviation(c, { ...build.deviation, on: true });
      return { view: shown.view, result: on.result };
    });
    useTask$(({ track }) => {
      result.value = track(() => computed.value.result);
    });

    const choose = $((id: string, rating?: number, traits?: string[]) => {
      const c = ctx.value ?? null;
      const d = build.deviation;
      chooseDeviation(c, d, id);
      if (rating !== undefined) d.rating = rating;
      if (traits && c) {
        d.traits = [];
        for (const x of traits) toggleTrait(c, d, x);
      }
    });
    const toggle = $((id: string) => {
      const c = ctx.value;
      if (!c) return;
      const r = toggleTrait(c, build.deviation, id);
      const t2 = inlineTranslate();
      traitMessage.value =
        r === "full"
          ? t2("deviation.traitsFull@@3 traits are chosen: take one off first.")
          : "";
    });

    const p1 = (x: number, sign = true) =>
      `${sign && x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
    const pv = (bucket: string, x: number) =>
      isAbsoluteBucket(bucket as Bucket)
        ? `${x > 0 ? "+" : ""}${fn(x, { maximumFractionDigits: 1 })}`
        : p1(x);
    const bucketLabel = (b: string) => labels?.[b] ?? b;
    /** The player's hits get more damage when a reduction of the target falls. */
    const targetLabel: Record<TargetDeltaKey, string> = {
      damageReduction: t("deviation.taken.all@@DMG taken"),
      physics: t("deviation.taken.physics@@Physical DMG taken"),
      blaze: t("deviation.taken.blaze@@Blaze DMG taken"),
      frost: t("deviation.taken.frost@@Frost DMG taken"),
      shock: t("deviation.taken.shock@@Shock DMG taken"),
      blast: t("deviation.taken.blast@@Blast DMG taken"),
      weaponResist: t("deviation.taken.weapon@@Weapon DMG taken"),
      statusResist: t("deviation.taken.status@@Status DMG taken"),
      critDmgReduction: t("deviation.taken.crit@@Crit DMG taken"),
      weakspotDmgReduction: t("deviation.taken.weakspot@@Weakspot DMG taken"),
    };
    const effectInfo = sim?.value?.effectInfo;
    const state = build.deviation;
    const c = ctx.value;
    const v = computed.value.view;
    const on = deviationOn(state);

    /** One effect row (the same controls as the mod, armor and cradle panels). */
    const effectRow = (
      cardKey: string,
      row: EffectRowModel<DeviationEffectView>,
    ) => {
      const e = row.items[0];
      const key = e.key;
      const keys = row.items.map((r) => r.key);
      const set = state.effects[key] ?? defaultSetting(e.effect);
      const x = e.effect;
      const valueText = (r: DeviationEffectView, y: AttrEffect) => {
        if (r.targetKey) return p1(-y.value);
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
      if (row.extra) conditions.push(texts.extra);
      const info = effectInfo?.[key];
      const maxStacks = x.maxStacks;
      return (
        <EffectRow
          key={`${cardKey}:${key}`}
          parts={row.items.map((r) => ({
            label: r.targetKey
              ? targetLabel[r.targetKey]
              : bucketLabel(r.effect.bucket) +
                (MAIN_ATTR.has(r.effect.attr) ? "" : ` (${r.attrName})`),
            value: valueText(r, r.effect),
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
          mode={info?.mode}
          simText={texts.simulated(info, x.maxStacks)}
          onChange$={$((next: EffectSetting) => {
            for (const k of keys) build.deviation.effects[k] = { ...next };
          })}
        />
      );
    };

    /** Effects of a source: rows of the model, and the names of the others. */
    const effectList = (cardKey: string, list: DeviationEffectView[]) => {
      const counted = list.filter((e) => e.inModel);
      const outside = list.filter((e) => !e.inModel);
      return (
        <>
          {counted.length > 0 && (
            <ul class="mt-0.5 flex flex-col">
              {effectRows(counted, (e) => e.effect).map((row) =>
                effectRow(cardKey, row),
              )}
            </ul>
          )}
          {outside.length > 0 && (
            <p class="text-muted-foreground/80 text-xs">
              {t("armor.notInModel@@Not in the damage model:")}{" "}
              {Array.from(
                new Set(
                  outside.map(
                    (e) =>
                      `${e.attrName}${e.effect.target === "enemy" ? ` (${t("armor.onTarget@@on the target")})` : ""}`,
                  ),
                ),
              ).join(", ")}
            </p>
          )}
        </>
      );
    };

    const custom = (source: string) => (
      <CustomBonuses
        key={source}
        list={state.custom[source] ?? []}
        labels={labels ?? {}}
        onAdd$={$(() => {
          const all = build.deviation.custom;
          if (!all[source]) all[source] = [];
          all[source].push({ bucket: "weaponDmg", value: "0" });
        })}
      />
    );

    // plain copies for the children (see "Qwik pitfalls" in the README)
    const ratingShown = v ? Number(v.rating) : 5;
    const levels = c ? [...c.data.levels] : [];
    const levelShown = Number(state.level);
    const items = c ? c.items.map((x) => ({ ...x, roles: [...x.roles] })) : [];
    const owned: OwnedDeviation[] = inventory.list
      .filter((x): x is OwnedDeviation => x.kind === "deviation")
      .map((x) => ({ ...x, traits: [...x.traits] }));
    const traitItems = c ? traitsFor(c, state.id).map((x) => ({ ...x })) : [];
    const chosenTraits = [...state.traits];
    const item = deviationItem(state);
    const owns = item ? inInventory(inventory.list, item) : false;
    const own = v?.ownFull ?? null;
    const ownSet = state.effects[OWN_KEY] ?? { on: true, stacks: 0, uptime: 1 };
    const ownInfo = effectInfo?.[OWN_KEY];
    const factorText = own
      ? fn(own.attackPerPsi, { maximumFractionDigits: 3 })
      : "";
    const psiText = fn(Math.round(psi));
    const attackText = own ? fn(Math.round(psi * own.attackPerPsi)) : "";
    const inheritText = v ? fn(v.inherit, { maximumFractionDigits: 3 }) : "";
    const assumedText = own?.assumed.length ? own.assumed.join(", ") : "";
    const typeText = own
      ? own.attackType === 4
        ? t("deviation.type.dot@@Status DMG")
        : own.attackType === 2
          ? t("deviation.type.remote@@Weapon DMG")
          : t("deviation.type.skill@@skill DMG")
      : "";
    const skillRich: RichView | null = v
      ? { paragraphs: v.skillRich.paragraphs, tips: v.skillRich.tips }
      : null;
    const controlRich: RichView | null = v
      ? { paragraphs: v.controlRich.paragraphs, tips: v.controlRich.tips }
      : null;
    const devKey = v ? `${v.id}:${ratingShown}` : "";
    const controlName = v?.controlName ?? "";
    // plain copies of the player's skills (keyed by deviation and rating)
    const playerSkills = v
      ? v.playerSkills.map((x) => ({
          kind: x.kind,
          name: x.name,
          rich: { paragraphs: x.rich.paragraphs, tips: x.rich.tips },
        }))
      : [];

    return (
      <Section
        step="3c"
        title={t("deviation.heading@@Combat deviation")}
        hint={t(
          "deviation.hint@@The deviation that fights at your side (one at a time, as in the game). Its automatic attack puts a debuff on the target (the value grows with the Skill Rating), traits can buff you, and some deviations deal damage of their own (from your Psi Intensity). Debuffs and traits count with your uptime; the hit rhythm of its own attack is an assumption you can set.",
        )}
        contentClass="flex flex-col gap-3"
      >
        {status.value === "error" && (
          <p q:slot="actions" class="text-alert text-xs">
            {t("deviation.loadError@@The deviations could not be read.")}
          </p>
        )}
        {v && (
          <div q:slot="actions" class="flex items-center gap-1">
            <InventoryButton
              inInventory={owns}
              onAdd$={$(() => {
                const it = deviationItem(build.deviation);
                if (it)
                  inventory.list = addInventoryItem(inventory.list, it).list;
              })}
            />
          </div>
        )}
        <label
          q:slot="actions"
          class="flex cursor-pointer items-center gap-2 text-xs font-medium whitespace-nowrap"
          title={t(
            "deviation.useHint@@Off: the deviation stays chosen, but it does not count in the result, the simulation and the comparison.",
          )}
        >
          <Switch
            checked={on}
            disabled={!state.id}
            data-deviation-switch
            onInput$={(_, el) => (build.deviation.on = el.checked)}
          />
          {t("deviation.use@@Use deviation")}
        </label>

        {status.value === "loading" && (
          <div class="flex flex-col gap-2" aria-busy="true">
            <span class="sr-only">
              {t("deviation.loading@@Loading the deviations …")}
            </span>
            <Skeleton class="h-10 w-full" />
          </div>
        )}

        {c && !v && (
          <div class="bg-background/60 flex items-center gap-3 rounded-md border border-dashed px-4 py-4">
            <p class="text-muted-foreground flex-1 text-sm">
              {t(
                "deviation.empty@@No combat deviation chosen. Its debuffs, traits and own damage count only with one.",
              )}
            </p>
            <Button
              size="sm"
              class="h-8 gap-2 px-3"
              data-deviation-pick
              onClick$={() => (picking.value = true)}
            >
              {t("deviation.pickShort@@Choose a deviation")}
            </Button>
          </div>
        )}

        {c && v && (
          <div
            class={cn(
              "flex flex-col gap-3 transition-opacity",
              !on && "opacity-50",
            )}
            data-deviation-card={v.id}
          >
            {!on && (
              <p
                data-deviation-off
                class="border-alert/40 bg-alert/10 rounded-md border px-3 py-2 text-xs"
              >
                {t(
                  "deviation.off@@The deviation is off: it does not count. Switch it on to use it again.",
                )}
              </p>
            )}
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
              <button
                type="button"
                class="border-primary/60 focus-visible:ring-ring flex size-14 shrink-0 items-center justify-center rounded-full border focus-visible:ring-1 focus-visible:outline-hidden"
                title={t("deviation.change@@Change deviation")}
                onClick$={() => (picking.value = true)}
              >
                {deviationIcon(v.id, [...v.icons], v.name, "size-12")}
              </button>
              <div class="flex min-w-40 flex-1 flex-col gap-1">
                <span
                  class="text-lg leading-tight font-semibold tracking-tight"
                  data-deviation-name
                >
                  {v.name}
                </span>
                <RoleBadges key={v.id} roles={[...v.roles]} />
              </div>
              <div class="ml-auto flex flex-col items-end gap-1.5">
                <Segmented
                  key={`deviation-rating-${v.id}`}
                  label={t("deviation.rating@@Skill Rating")}
                  values={DEVIATION_RATINGS}
                  value={ratingShown}
                  onChange$={$((x: number) => {
                    build.deviation.rating = x;
                  })}
                />
                <div class="flex items-center gap-1">
                  <Button
                    size="sm"
                    look="outline"
                    class="h-7 gap-1.5 px-2.5 text-xs"
                    onClick$={() => (picking.value = true)}
                  >
                    <LuReplace class="size-3.5" />
                    {t("deviation.change@@Change deviation")}
                  </Button>
                  <Button
                    size="sm"
                    look="ghost"
                    class="text-muted-foreground size-7 p-0"
                    aria-label={t("deviation.remove@@Remove deviation")}
                    title={t("deviation.remove@@Remove deviation")}
                    data-deviation-remove
                    onClick$={() => clearDeviation(build.deviation)}
                  >
                    <LuX class="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>

            {/* automatic attack: text with the numbers of the rating, effects */}
            <div class="bg-background/60 flex flex-col gap-1.5 rounded-md border px-3 py-2.5">
              <div class="flex items-center gap-2">
                <SectionHeading>{v.skillName}</SectionHeading>
                <span class="ml-auto">
                  <KindBadge
                    key={devKey}
                    kind={v.effects.some((e) => e.inModel) ? "auto" : "text"}
                  />
                </span>
              </div>
              {skillRich && (
                <GameText
                  key={devKey}
                  view={skillRich}
                  class="text-muted-foreground text-sm"
                />
              )}
              {effectList(devKey, v.effects)}
              {v.textOnly && (
                <p class="text-muted-foreground/80 text-xs">
                  {t(
                    "deviation.textOnly@@Some rated values of the text have no effect the calculator can read (for example heals or its own damage values): add a bonus yourself if it matters.",
                  )}
                </p>
              )}
              <div class="mt-0.5 flex flex-col gap-1.5">{custom(v.source)}</div>
            </div>

            {/* own hits */}
            <div class="bg-background/60 flex flex-col gap-2 rounded-md border px-3 py-2.5">
              <SectionHeading>
                {t("deviation.ownHits2@@Own damage")}
              </SectionHeading>
              {own ? (
                <>
                  <p class="text-muted-foreground text-xs" data-deviation-own>
                    {t(
                      "deviation.ownText@@Each hit: Psi Intensity {{psiText}} × {{factorText}} = attack {{attackText}}, as {{typeText}} with your bonuses. Level factor {{inheritText}} × the attack factor of the tree.",
                      {
                        psiText: psiText,
                        factorText: factorText,
                        attackText: attackText,
                        typeText: typeText,
                        inheritText: inheritText,
                      },
                    )}
                  </p>
                  <ul class="flex flex-col">
                    <EffectRow
                      key={`${devKey}:own`}
                      parts={[
                        {
                          label: t("deviation.ownRow@@Own hits"),
                          value: typeText,
                        },
                      ]}
                      conditions={[t("deviation.ownCond@@while it attacks")]}
                      setting={{
                        on: ownSet.on,
                        stacks: ownSet.stacks,
                        uptime: ownSet.uptime,
                      }}
                      maxStacks={0}
                      conditional={true}
                      mode={ownInfo?.mode ?? "assumed"}
                      onChange$={$((next: EffectSetting) => {
                        build.deviation.effects[OWN_KEY] = { ...next };
                      })}
                    />
                  </ul>
                  {assumedText && (
                    <p class="text-muted-foreground/80 text-xs">
                      {t(
                        "deviation.ownAssumed@@Values set by the deviation's AI are assumed as 1 (buff stacks as 0): {{assumedText}}.",
                        { assumedText: assumedText },
                      )}
                    </p>
                  )}
                </>
              ) : (
                <p
                  class="text-muted-foreground text-xs"
                  data-deviation-own="none"
                >
                  {v.attacksUnread
                    ? t(
                        "deviation.ownUnread@@It deals damage of its own, but the calculator cannot read the value (a formula of the deviation battles): add it as an own bonus or ignore it.",
                      )
                    : t(
                        "deviation.ownNone@@No own damage that the calculator counts.",
                      )}
                </p>
              )}
              <div class="flex flex-wrap items-end gap-x-4 gap-y-2">
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-muted-foreground">
                    {t("deviation.level@@Level (attack table)")}
                  </span>
                  <select
                    class={cn(fieldClass, "w-24")}
                    data-deviation-level
                    value={String(levelShown)}
                    onChange$={(_, el) =>
                      (build.deviation.level = Number(el.value))
                    }
                  >
                    {levels.map((l) => (
                      <option
                        key={l}
                        value={String(l)}
                        selected={l === levelShown}
                      >
                        {String(l)}
                      </option>
                    ))}
                  </select>
                </label>
                <label class="flex flex-col gap-1 text-xs">
                  <span class="text-muted-foreground">
                    {t("deviation.interval@@Seconds per hit (assumption)")}
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0.1"
                    data-deviation-interval
                    class={cn(fieldClass, "w-24 text-right tabular-nums")}
                    placeholder={String(DEFAULT_HIT_INTERVAL)}
                    value={state.interval}
                    onInput$={(_, el) => (build.deviation.interval = el.value)}
                  />
                </label>
                <p class="text-muted-foreground/80 min-w-48 flex-1 text-[11px] text-pretty">
                  {t(
                    "deviation.levelHint@@The attack of the deviation is a factor of your Psi Intensity; the factor grows with the level (1 … 60). The game data has no hit rhythm (the AI decides it): the default is one hit every 2 s.",
                  )}
                </p>
              </div>
            </div>

            {/* traits */}
            <div class="flex flex-col gap-2">
              <div class="flex items-center gap-2">
                <SectionHeading>{t("deviation.traits@@Traits")}</SectionHeading>
                <span class="text-muted-foreground text-xs tabular-nums">
                  {chosenTraits.length}/3
                </span>
                <Button
                  size="sm"
                  look="outline"
                  class="ml-auto h-7 gap-1.5 px-2.5 text-xs"
                  data-deviation-traits
                  onClick$={() => {
                    traitMessage.value = "";
                    pickingTraits.value = true;
                  }}
                >
                  <LuSparkles class="size-3.5" />
                  {t("deviation.editTraits@@Choose traits")}
                </Button>
              </div>
              {v.traits.length === 0 ? (
                <p class="text-muted-foreground text-xs">
                  {t(
                    "deviation.noTraits@@No trait chosen. Combat traits such as Crack Shot (Weapon DMG +5 %) count while the deviation fights at your side.",
                  )}
                </p>
              ) : (
                <ul class="flex flex-col gap-2">
                  {v.traits.map((tr) => {
                    const id = tr.id;
                    const rich: RichView = {
                      paragraphs: tr.rich.paragraphs,
                      tips: tr.rich.tips,
                    };
                    const cardKey = `${v.id}:${id}:${ratingShown}`;
                    const traitKind = tr.kind;
                    return (
                      <li
                        key={id}
                        data-deviation-trait-card={id}
                        class="bg-background/60 flex flex-col gap-1.5 rounded-md border px-3 py-2"
                      >
                        <div class="flex items-center gap-2">
                          <span class="text-sm font-semibold">{tr.name}</span>
                          <span class="text-muted-foreground text-xs">
                            {tr.typeName}
                          </span>
                          <span class="ml-auto flex items-center gap-1.5">
                            <KindBadge key={cardKey} kind={traitKind} />
                            <Button
                              size="sm"
                              look="ghost"
                              class="text-muted-foreground size-7 p-0"
                              aria-label={t(
                                "deviation.removeTrait@@Remove trait",
                              )}
                              title={t("deviation.removeTrait@@Remove trait")}
                              onClick$={() => toggle(id)}
                            >
                              <LuX class="size-3.5" />
                            </Button>
                          </span>
                        </div>
                        <GameText
                          key={cardKey}
                          view={rich}
                          class="text-muted-foreground text-sm"
                        />
                        {effectList(cardKey, tr.effects)}
                        {custom(tr.source)}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* the player's skills with the deviation and the command skill: text only */}
            {controlRich && (
              <details class="group" data-deviation-skills>
                <summary class="text-muted-foreground hover:text-foreground cursor-pointer text-xs font-medium select-none">
                  {t(
                    "deviation.playerSkills@@Battle skill, ultimate and command skill (text only)",
                  )}
                </summary>
                <div class="flex flex-col gap-2 pt-1.5">
                  {playerSkills.map((x) => {
                    const skillRich = {
                      paragraphs: x.rich.paragraphs,
                      tips: x.rich.tips,
                    };
                    return (
                      <div
                        key={`${devKey}:${x.kind}`}
                        class="flex flex-col gap-0.5"
                      >
                        <span class="text-xs font-medium">
                          {x.kind === "battle"
                            ? t("deviation.battleSkill@@Battle skill")
                            : t("deviation.ultimate@@Ultimate")}
                          : {x.name}
                        </span>
                        <GameText
                          key={`${devKey}:${x.kind}`}
                          view={skillRich}
                          class="text-muted-foreground text-xs"
                        />
                      </div>
                    );
                  })}
                  <div class="flex flex-col gap-0.5">
                    <span class="text-xs font-medium">
                      {t("deviation.control@@Command skill: {{name}}", {
                        name: controlName,
                      })}
                    </span>
                    <GameText
                      key={devKey}
                      view={controlRich}
                      class="text-muted-foreground text-xs"
                    />
                  </div>
                  <p class="text-muted-foreground/80 text-[11px] text-pretty">
                    {t(
                      "deviation.playerSkillsHint@@You use these skills yourself (cooldowns, Deviant Power): the calculator does not count them. Add their effect as an own bonus if you use them in the fight.",
                    )}
                  </p>
                </div>
              </details>
            )}
          </div>
        )}

        <DeviationPicker
          show={picking}
          items={items}
          owned={owned}
          selected={state.id}
          onPick$={choose}
        />
        <TraitPicker
          key={state.id ?? "none"}
          show={pickingTraits}
          items={traitItems}
          chosen={chosenTraits}
          onToggle$={toggle}
          message={traitMessage.value}
        />
      </Section>
    );
  },
);
