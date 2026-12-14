/**
 * The combat scenario of the build (lib/scenario.ts): the player's HP and shield, the time in the
 * air, the height above the target and the hits from behind. One value per quantity: the calculator and the
 * build optimizer count every effect that depends on one of them with this value, so effects for
 * low and for full HP never count at the same time.
 */
import { $, component$, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuRotateCcw } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import {
  DEFAULT_SCENARIO_STATE,
  SCENARIO_FIELDS,
  type ScenarioState,
} from "../../lib/scenario";
import { Hint } from "../common/hint";
import { Section } from "../common/section";
import { Button } from "../ui";
import { fieldClass } from "./effect-controls";
import type { SimView } from "./sim-calc";

/** Id of the section (the optimizer dialog links to it). */
export const SCENARIO_SECTION_ID = "calc-scenario";

export interface ScenarioPanelProps {
  /** The scenario of the build (a store: the inputs change it). */
  scenario: ScenarioState;
  /** The last simulation: how many effects the scenario decides and how many assumptions are left. */
  sim?: Signal<SimView | null>;
}

/** Counts of the effect modes of a simulation (null before the first run). */
export function modeCounts(
  sim: SimView | null | undefined,
): { scenario: number; assumed: number } | null {
  if (!sim) return null;
  let scenario = 0;
  let assumed = 0;
  for (const k in sim.effectInfo) {
    const m = sim.effectInfo[k].mode;
    if (m === "scenario") scenario++;
    else if (m === "assumed") assumed++;
  }
  return { scenario, assumed };
}

/** One number input of the scenario (an inline component: no frozen props). */
function ScenarioField(p: {
  id: string;
  label: string;
  unit: string;
  hint: string;
  scenario: ScenarioState;
  field: keyof ScenarioState;
  min: number;
  max: number;
  step: number;
  decides: string;
}) {
  const value = p.scenario[p.field];
  const changed = value !== DEFAULT_SCENARIO_STATE[p.field];
  const hintText = String(p.hint);
  return (
    <div class="flex min-w-0 flex-col gap-1">
      <div class="flex h-4 items-center gap-1.5">
        <label for={p.id} class="text-muted-foreground truncate text-xs">
          {p.label}
        </label>
        <Hint key={p.id} text={hintText} />
      </div>
      <div class="flex items-center gap-2">
        <input
          type="range"
          aria-hidden="true"
          tabIndex={-1}
          min={p.min}
          max={p.max}
          step={p.step}
          value={Number.parseFloat(value.replace(",", ".")) || 0}
          class="accent-primary h-1 min-w-0 flex-1 cursor-pointer"
          onInput$={(_, el) => (p.scenario[p.field] = el.value)}
        />
        <div class="relative w-20 shrink-0">
          <input
            id={p.id}
            type="number"
            inputMode="decimal"
            step="any"
            min={p.min}
            max={p.max}
            data-scenario={p.field}
            class={cn(
              fieldClass,
              "h-8 w-full pr-7 text-right tabular-nums",
              changed && "border-sky-400/60",
            )}
            value={value}
            onInput$={(_, el) => (p.scenario[p.field] = el.value)}
          />
          <span class="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs">
            {p.unit}
          </span>
        </div>
      </div>
      <p class="text-muted-foreground text-[11px] leading-snug text-pretty">
        {p.decides}
      </p>
    </div>
  );
}

export const ScenarioPanel = component$<ScenarioPanelProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const sc = props.scenario;
  const counts = modeCounts(props.sim?.value);
  const reset = $(() => {
    for (const k of SCENARIO_FIELDS) sc[k] = DEFAULT_SCENARIO_STATE[k];
  });
  const decided = counts ? fn(counts.scenario) : "";
  const left = counts ? fn(counts.assumed) : "";

  return (
    <div id={SCENARIO_SECTION_ID} class="scroll-mt-4">
      <Section
        title={t("calc.scenario.heading@@Combat scenario")}
        hint={t(
          "calc.scenario.hint@@How you fight: one value per quantity. Every effect that depends on it counts with this value, in the result, the simulation, the comparison and the build optimizer: an effect for low HP and one for full HP never count at the same time. An effect that the scenario decides needs no uptime of its own.",
        )}
        contentClass="flex flex-col gap-3"
      >
        <div q:slot="actions" class="flex items-center gap-2">
          {counts && (
            <span
              class="text-muted-foreground text-xs tabular-nums"
              data-scenario-counts
            >
              {t(
                "calc.scenario.counts@@{{decided}} effects set by the scenario · {{left}} assumptions left",
                { decided: decided, left: left },
              )}
            </span>
          )}
          <Button
            size="sm"
            look="ghost"
            class="text-muted-foreground h-7 gap-1.5 px-2.5 text-xs"
            onClick$={reset}
          >
            <LuRotateCcw class="size-3.5" />
            {t("calc.reset@@Reset")}
          </Button>
        </div>
        <div class="grid grid-cols-2 gap-x-4 gap-y-3">
          <ScenarioField
            id="sc-hp"
            label={t("calc.scenario.playerHp@@Your HP")}
            unit="%"
            hint={t(
              "calc.scenario.playerHpHint@@Your HP in % of the maximum, the same for the whole fight. It decides every condition on your own HP: thresholds (“HP above 90 %”, “HP below 30 %”) and effects that grow with lost HP (“the lower your HP …”). The simulation does not change it: healing and HP costs of effects are not followed.",
            )}
            scenario={sc}
            field="playerHp"
            min={0}
            max={100}
            step={5}
            decides={t(
              "calc.scenario.playerHpDecides@@HP thresholds, Lunar, Rush Hour …",
            )}
          />
          <ScenarioField
            id="sc-air"
            label={t("calc.scenario.airborne@@Time in the air")}
            unit="%"
            hint={t(
              "calc.scenario.airborneHint@@Share of the fight in which you shoot while airborne (jumping, falling, gliding). Effects “while airborne” count with this share; at 0 % effects after a jump do not count either.",
            )}
            scenario={sc}
            field="airborne"
            min={0}
            max={100}
            step={5}
            decides={t(
              "calc.scenario.airborneDecides@@Aero, airborne effects of sets, hides and the cradle",
            )}
          />
          <ScenarioField
            id="sc-height"
            label={t("calc.scenario.height@@Height above the target")}
            unit="m"
            hint={t(
              "calc.scenario.heightHint@@How many metres you stand above the target. The Downstar sub-attributes add DMG against enemies standing lower, per metre up to their cap (5 m). 0 m: on the same level, only their base value counts.",
            )}
            scenario={sc}
            field="height"
            min={0}
            max={10}
            step={0.5}
            decides={t(
              "calc.scenario.heightDecides@@Downstar: up to the cap of 5 m",
            )}
          />
          <ScenarioField
            id="sc-behind"
            label={t("calc.scenario.behind@@Hits from behind")}
            unit="%"
            hint={t(
              "calc.scenario.behindHint@@Share of your hits that come from behind the target. Effects “when attacking from behind” count with this share.",
            )}
            scenario={sc}
            field="behind"
            min={0}
            max={100}
            step={5}
            decides={t("calc.scenario.behindDecides@@Mirror")}
          />
          <ScenarioField
            id="sc-shield"
            label={t("calc.scenario.shield@@Your shield")}
            unit="%"
            hint={t(
              "calc.scenario.shieldHint@@Your shield in % of your max HP, the same for the whole fight (0: no shield). It decides every condition on your own shield: “while you have a shield”, thresholds (“Shield above 30 % of Max HP”) and effects that grow with the shield (Crescent: a level per 4 %, the full bonus at 40 %). Effects that create a shield do not change it: set the value that you keep in the fight.",
            )}
            scenario={sc}
            field="shield"
            min={0}
            max={100}
            step={5}
            decides={t(
              "calc.scenario.shieldDecides@@Crescent, effects “while you have a shield”",
            )}
          />
        </div>
        <p class="text-muted-foreground text-[11px] leading-snug text-pretty">
          {t(
            "calc.scenario.rest2@@Not part of the scenario (they stay assumptions with their uptime): kills, stamina, sanity, enemies nearby, the target's HP and shield, weather and time of day. Fortune's Favor needs no setting: it caps your Weakspot DMG at 0 %.",
          )}
        </p>
      </Section>
    </div>
  );
});
