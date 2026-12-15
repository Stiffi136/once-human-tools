/**
 * Controls shared by the mod panel and the armor panel: the switch, stacks and uptime (or the
 * simulated activity) of one evaluated effect, the mark "calculated / text only", and the list
 * of own bonuses.
 */
import { component$, type QRL } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import {
  LuActivity,
  LuCheck,
  LuCompass,
  LuPenLine,
  LuPlus,
  LuType,
  LuX,
} from "@qwikest/icons/lucide";
import { inlineTranslate } from "qwik-speak";
import type { EffectSetting } from "../../lib/buff-effects";
import { isAbsoluteBucket, type ModelBucket } from "../../lib/mods";
import { Switch } from "../ui";
import { STALE_DIM } from "./calc-status";
import { CUSTOM_BUCKETS } from "./bucket-labels";
import type { CustomBonus } from "./mod-view";
import type { EffectMode } from "./sim-calc";

export const fieldClass =
  "border-input bg-background focus-visible:ring-ring h-7 rounded-md border px-2 text-sm focus-visible:ring-1 focus-visible:outline-hidden";

/** Says whether the calculator reads an effect from the game data or shows only its text. */
export const KindBadge = component$<{ kind: "auto" | "text" | "own" }>(
  ({ kind }) => {
    const t = inlineTranslate();
    const base =
      "inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium whitespace-nowrap";
    if (kind === "auto")
      return (
        <span
          class={cn(base, "bg-emerald-500/10 text-emerald-300")}
          title={t(
            "calc.kind.autoHint@@The calculator reads this effect from the game data and adds it to the result.",
          )}
        >
          <LuCheck class="size-3" />
          {t("calc.kind.auto@@Calculated")}
        </span>
      );
    if (kind === "own")
      return (
        <span
          class={cn(base, "bg-primary/10 text-primary")}
          title={t(
            "calc.kind.ownHint@@A bonus you entered yourself. It is added to the result.",
          )}
        >
          <LuPenLine class="size-3" />
          {t("calc.kind.own@@Own value")}
        </span>
      );
    return (
      <span
        class={cn(
          base,
          "text-muted-foreground border border-dashed border-zinc-600",
        )}
        title={t(
          "calc.kind.textHint@@The calculator cannot read this effect: it shows only the text. Add the bonus as an own value if it matters for your build.",
        )}
      >
        <LuType class="size-3" />
        {t("calc.kind.text@@Text only")}
      </span>
    );
  },
);

/** Mark of a simulated effect (inline: the effect rows of every panel and the weapon features). */
export function SimulatedPill() {
  const t = inlineTranslate();
  return (
    <span class="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-sky-500/10 px-2 text-[11px] font-medium whitespace-nowrap text-sky-300">
      <LuActivity class="size-3" />
      {t("calc.effect.simulated@@Simulated")}
    </span>
  );
}

/** Mark of an effect that the combat scenario decides. */
export function ScenarioPill() {
  const t = inlineTranslate();
  return (
    <span class="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-indigo-500/10 px-2 text-[11px] font-medium whitespace-nowrap text-indigo-300">
      <LuCompass class="size-3" />
      {t("calc.effect.scenario@@Scenario")}
    </span>
  );
}

/** Mark of an assumption (the user's uptime, stacks or chance). */
export function AssumedPill() {
  const t = inlineTranslate();
  return (
    <span
      class="inline-flex h-5 shrink-0 items-center rounded-full border border-dashed border-zinc-600 px-2 text-[11px] whitespace-nowrap"
      title={t(
        "calc.effect.assumedHint2@@The simulation cannot tell when this effect is active (for example a kill or stamina). It counts the effect with your stacks for this share of the time; a condition of the combat scenario (HP, airborne) multiplies it.",
      )}
    >
      {t("calc.effect.assumed@@Assumption")}
    </span>
  );
}

export interface EffectRowProps {
  /** Name and value of each effect of the row, e.g. "Weapon DMG" "+10 %" (a course group has several). */
  parts: { label: string; value: string }[];
  /** Conditions, duration and course as short texts ("on hit", "10 s"). */
  conditions: string[];
  setting: EffectSetting;
  maxStacks: number;
  /** The effect holds only part of the time (a condition, a duration, stacks or a course). */
  conditional: boolean;
  /**
   * How the simulation counts it (see sim-calc.ts EffectMode); undefined before the first run.
   * "simulated": no stacks or uptime control, the activity of the last run instead.
   */
  mode?: EffectMode;
  /** Simulated: the activity of the last run ("Ø 3.2 stacks · 78 % active"). */
  simText?: string;
  /** The combat scenario decides the stacks (Crescent: the shield): no stacks control. */
  fixedStacks?: boolean;
  onChange$: QRL<(next: EffectSetting) => void>;
}

/** One evaluated effect: switch, name and value, conditions, and stacks and uptime or the simulated activity. */
export const EffectRow = component$<EffectRowProps>(
  ({
    parts,
    conditions,
    setting,
    maxStacks,
    conditional,
    mode,
    simText,
    fixedStacks,
    onChange$,
  }) => {
    const t = inlineTranslate();
    const uptime = Math.round(setting.uptime * 100);
    const simulated = mode === "simulated";
    const scenario = mode === "scenario";
    const showStacks = !simulated && !fixedStacks && maxStacks > 1;
    const showUptime = !simulated && !scenario && conditional;
    return (
      <li class="flex flex-wrap items-center gap-x-4 gap-y-1 py-1">
        <label class="flex min-w-0 flex-1 basis-64 cursor-pointer items-center gap-2.5">
          <Switch
            checked={setting.on}
            onInput$={(_, el) => onChange$({ ...setting, on: el.checked })}
          />
          <span
            class={cn(
              "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm",
              !setting.on && "opacity-50",
            )}
          >
            <span>
              {parts.map((x, i) => (
                <span key={i}>
                  {i > 0 && ", "}
                  <span class="font-medium">{x.label}</span>{" "}
                  <span class="text-data-ref tabular-nums">{x.value}</span>
                </span>
              ))}
            </span>
            {conditions.map((c) => (
              <span
                key={c}
                class="bg-muted text-muted-foreground rounded-sm px-1.5 py-px text-[11px] whitespace-nowrap"
              >
                {c}
              </span>
            ))}
          </span>
        </label>
        {setting.on && simulated && conditional && (
          <span
            class="text-muted-foreground flex items-center gap-2 text-xs"
            title={t(
              "calc.effect.simulatedHint@@The simulation runs this effect from the game logic: trigger, stacks, duration and course come from the fight. There is no uptime to set.",
            )}
          >
            <SimulatedPill />
            <span class={cn("text-foreground tabular-nums", STALE_DIM)}>
              {simText}
            </span>
          </span>
        )}
        {setting.on && scenario && (
          <span
            class="text-muted-foreground flex items-center gap-2 text-xs"
            title={t(
              "calc.effect.scenarioHint4@@The combat scenario decides this effect (your HP and shield, time in the air, height, hits from behind, distance to the target) or the weapon in hand (an effect for the buff of another weapon's trait is off): it counts on, off, with the share or with the stacks of the scenario. There is no uptime to set; change the scenario instead.",
            )}
            data-effect-mode="scenario"
          >
            <ScenarioPill />
            <span class={cn("text-foreground tabular-nums", STALE_DIM)}>
              {simText}
            </span>
          </span>
        )}
        {setting.on && (showStacks || showUptime) && (
          <div class="text-muted-foreground flex items-center gap-4 text-xs">
            {mode === "assumed" && <AssumedPill />}
            {showStacks && (
              <label class="flex items-center gap-2">
                {t("calc.effect.stacks@@Stacks")}
                <input
                  type="range"
                  min={0}
                  max={maxStacks}
                  step={1}
                  value={setting.stacks}
                  class="accent-primary h-1 w-20 cursor-pointer"
                  onInput$={(_, el) =>
                    onChange$({ ...setting, stacks: Number(el.value) })
                  }
                />
                <span class="text-foreground w-9 tabular-nums">
                  {setting.stacks}/{maxStacks}
                </span>
              </label>
            )}
            {showUptime && (
              <label class="flex items-center gap-2">
                {t("calc.effect.uptime@@Uptime")}
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={uptime}
                  class="accent-primary h-1 w-20 cursor-pointer"
                  onInput$={(_, el) =>
                    onChange$({ ...setting, uptime: Number(el.value) / 100 })
                  }
                />
                <span class="text-foreground w-10 text-right tabular-nums">
                  {uptime} %
                </span>
              </label>
            )}
          </div>
        )}
      </li>
    );
  },
);

export interface CustomBonusesProps {
  /** The own bonuses of one source (a store list: it is changed in place). */
  list: CustomBonus[];
  /** Names of the buckets (key = bucket id). */
  labels: Record<string, string>;
  /** Add a new bonus to the list (the owner creates the list if it is missing). */
  onAdd$: QRL<() => void>;
}

/** Own bonuses for effects that the calculator cannot read: bucket, value, remove; add. */
export const CustomBonuses = component$<CustomBonusesProps>(
  ({ list, labels, onAdd$ }) => {
    const t = inlineTranslate();
    return (
      <div class="flex flex-col items-start gap-1.5">
        {list.map((x, i) => (
          <div key={i} class="flex items-center gap-2">
            <KindBadge kind="own" />
            <select
              class={cn(fieldClass, "max-w-56")}
              aria-label={t("calc.custom.bucket@@Bonus type")}
              value={x.bucket}
              onChange$={(_, el) => (x.bucket = el.value as ModelBucket)}
            >
              {CUSTOM_BUCKETS.map((b) => (
                <option key={b} value={b} selected={b === x.bucket}>
                  {labels[b] ?? b}
                </option>
              ))}
            </select>
            <div class="relative">
              <input
                type="number"
                inputMode="decimal"
                step="any"
                aria-label={t("calc.custom.value@@Value")}
                class={cn(fieldClass, "w-24 pr-6 text-right tabular-nums")}
                value={x.value}
                onInput$={(_, el) => (x.value = el.value)}
              />
              <span class="text-muted-foreground pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs">
                {isAbsoluteBucket(x.bucket) ? "" : "%"}
              </span>
            </div>
            <button
              type="button"
              class="text-muted-foreground hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-sm"
              aria-label={t("calc.custom.remove@@Remove bonus")}
              title={t("calc.custom.remove@@Remove bonus")}
              onClick$={() => list.splice(i, 1)}
            >
              <LuX class="size-3.5" />
            </button>
          </div>
        ))}
        <button
          type="button"
          class="text-muted-foreground hover:border-primary/60 hover:text-foreground inline-flex h-7 items-center gap-1.5 rounded-md border border-dashed border-zinc-600 px-2.5 text-xs transition-colors"
          onClick$={() => onAdd$()}
        >
          <LuPlus class="size-3.5" />
          {t("calc.custom.add@@Add own bonus")}
        </button>
      </div>
    );
  },
);
