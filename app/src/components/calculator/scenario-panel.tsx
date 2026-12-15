/**
 * The combat scenario of the build (lib/scenario.ts): the player's HP, shield and stamina, the time
 * in the air, the height above the target, the hits from behind, the distance to the target and the
 * hit rate. One
 * value per quantity: the calculator and the build optimizer count every effect that depends on one
 * of them with this value, so effects for low and for full HP (or stamina) never count at the same
 * time.
 *
 * ScenarioEditor (the inputs) is shared: the calculator's section and the optimizer dialog (a
 * scenario of its own for the search) use it.
 */
import { $, component$, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuRotateCcw } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import {
  DEFAULT_CANCEL_DELAY,
  DEFAULT_SCENARIO_STATE,
  isAutoDistance,
  isCancelOn,
  isAutoMaxStamina,
  SCENARIO_FIELDS,
  scenarioOf,
  type ScenarioState,
} from "../../lib/scenario";
import { Hint } from "../common/hint";
import { Section } from "../common/section";
import { Button, Switch } from "../ui";
import { fieldClass } from "./effect-controls";
import type { GameScenarioOption } from "./deviation-view";
import type { SimView } from "./sim-calc";
import { DEFAULT_GAME_SCENARIO } from "../../lib/deviations";

/** Id of the section (the optimizer dialog links to it). */
export const SCENARIO_SECTION_ID = "calc-scenario";

export interface ScenarioPanelProps {
  /** The scenario of the build (a store: the inputs change it). */
  scenario: ScenarioState;
  /** The last simulation: how many effects the scenario decides and how many assumptions are left. */
  sim?: Signal<SimView | null>;
  /** The automatic distance of the build's guns (an empty distance field), in m. */
  autoDistance: Signal<number>;
  /** The automatic max stamina of the build (an empty max stamina field), see buildMaxStamina. */
  autoMaxStamina: Signal<number>;
  /** The game scenarios of the data (empty: not loaded, the select is hidden). */
  games?: Signal<GameScenarioOption[]>;
}

export interface ScenarioEditorProps {
  /** The scenario to edit (a store: the inputs change it). */
  scenario: ScenarioState;
  /** The automatic distance of the build's guns (an empty distance field), in m. */
  autoDistance: Signal<number>;
  /** The automatic max stamina of the build (an empty max stamina field), see buildMaxStamina. */
  autoMaxStamina: Signal<number>;
  /** Prefix of the input ids (unique on the page: the calculator and the optimizer dialog). */
  idPrefix: string;
  /** Columns of the grid (the dialog has room for three). */
  columns?: 2 | 3;
  /** The game scenarios of the data (empty: not loaded, the select is hidden). */
  games?: Signal<GameScenarioOption[]>;
}

/**
 * The game scenario (an inline component: no frozen props): a select of the scenarios of the data.
 * The default (empty value) is Manibus; it decides how a combat deviation fights.
 */
function ScenarioGame(p: {
  id: string;
  label: string;
  hint: string;
  scenario: ScenarioState;
  games: GameScenarioOption[];
  decides: string;
}) {
  const typed = p.scenario.game.trim();
  const current = typed || String(DEFAULT_GAME_SCENARIO);
  const known = p.games.some((g) => String(g.id) === current);
  const hintText = String(p.hint);
  return (
    <div class="flex min-w-0 flex-col gap-1" data-scenario-game>
      <div class="flex h-4 items-center gap-1.5">
        <label for={p.id} class="text-muted-foreground truncate text-xs">
          {p.label}
        </label>
        <Hint key={p.id} text={hintText} />
      </div>
      <select
        id={p.id}
        data-scenario="game"
        class={cn(fieldClass, "h-8 w-full", typed && "border-sky-400/60")}
        value={current}
        onChange$={(_, el) =>
          (p.scenario.game =
            el.value === String(DEFAULT_GAME_SCENARIO) ? "" : el.value)
        }
      >
        {!known && (
          <option value={current} selected>
            {current}
          </option>
        )}
        {p.games.map((g) => (
          <option
            key={g.id}
            value={String(g.id)}
            selected={String(g.id) === current}
          >
            {g.name}
          </option>
        ))}
      </select>
      <p class="text-muted-foreground text-[11px] leading-snug text-pretty">
        {p.decides}
      </p>
    </div>
  );
}

/** Set every value of a scenario to the default. */
export function resetScenario(sc: ScenarioState): void {
  for (const k of SCENARIO_FIELDS) sc[k] = DEFAULT_SCENARIO_STATE[k];
}

/** Copy the values of one scenario into another (stores stay the same objects). */
export function copyScenario(to: ScenarioState, from: ScenarioState): void {
  for (const k of SCENARIO_FIELDS) to[k] = from[k];
}

/** Do two scenarios have the same inputs? */
export function sameScenario(a: ScenarioState, b: ScenarioState): boolean {
  return SCENARIO_FIELDS.every((k) => a[k] === b[k]);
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
  /** Value of an empty field (an automatic value): the slider's position and the placeholder. */
  auto?: string;
}) {
  const value = p.scenario[p.field];
  const changed = value !== DEFAULT_SCENARIO_STATE[p.field];
  const hintText = String(p.hint);
  const shown = p.auto !== undefined && !value.trim() ? p.auto : value;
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
          value={Number.parseFloat(shown.replace(",", ".")) || 0}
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
            placeholder={p.auto}
            class={cn(
              fieldClass,
              "h-8 w-full pr-7 text-right tabular-nums",
              changed && "border-sky-400/60",
            )}
            value={value}
            onInput$={(_, el) => (p.scenario[p.field] = el.value)}
          />
          {p.unit && (
            <span class="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs">
              {p.unit}
            </span>
          )}
        </div>
      </div>
      <p class="text-muted-foreground text-[11px] leading-snug text-pretty">
        {p.decides}
      </p>
    </div>
  );
}

/**
 * Animation canceling: a switch and the reaction time δ (an inline component: no frozen props).
 * Off: the fields keep their values, the delay does not count.
 */
function ScenarioCancel(p: {
  id: string;
  label: string;
  hint: string;
  delayLabel: string;
  scenario: ScenarioState;
  decides: string;
}) {
  const on = isCancelOn(p.scenario);
  const value = p.scenario.cancelDelay;
  const changed = on || value !== DEFAULT_SCENARIO_STATE.cancelDelay;
  const hintText = String(p.hint);
  const shown = value.trim() ? value : String(DEFAULT_CANCEL_DELAY);
  return (
    <div class="flex min-w-0 flex-col gap-1" data-scenario-cancel>
      <div class="flex h-4 items-center gap-1.5">
        <label
          for={`${p.id}-on`}
          class="text-muted-foreground flex cursor-pointer items-center gap-1.5 truncate text-xs"
        >
          <Switch
            id={`${p.id}-on`}
            checked={on}
            data-scenario="cancel"
            onInput$={(_, el) => (p.scenario.cancel = el.checked ? "1" : "")}
          />
          {p.label}
        </label>
        <Hint key={p.id} text={hintText} />
      </div>
      <div class="flex items-center gap-2">
        <input
          type="range"
          aria-hidden="true"
          tabIndex={-1}
          min={0}
          max={0.5}
          step={0.01}
          disabled={!on}
          value={Number.parseFloat(shown.replace(",", ".")) || 0}
          class="accent-primary h-1 min-w-0 flex-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
          onInput$={(_, el) => (p.scenario.cancelDelay = el.value)}
        />
        <div class="relative w-20 shrink-0">
          <input
            id={p.id}
            type="number"
            inputMode="decimal"
            step="any"
            min={0}
            max={1}
            disabled={!on}
            aria-label={p.delayLabel}
            title={p.delayLabel}
            data-scenario="cancelDelay"
            placeholder={String(DEFAULT_CANCEL_DELAY)}
            class={cn(
              fieldClass,
              "h-8 w-full pr-7 text-right tabular-nums disabled:opacity-40",
              changed && "border-sky-400/60",
            )}
            value={value}
            onInput$={(_, el) => (p.scenario.cancelDelay = el.value)}
          />
          <span class="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs">
            s
          </span>
        </div>
      </div>
      <p class="text-muted-foreground text-[11px] leading-snug text-pretty">
        {p.decides}
      </p>
    </div>
  );
}

/** The inputs of a scenario (shared: the calculator's section and the optimizer dialog). */
export const ScenarioEditor = component$<ScenarioEditorProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const sc = props.scenario;
  const pre = props.idPrefix;
  const auto = isAutoDistance(sc);
  const autoText = fn(props.autoDistance.value, { maximumFractionDigits: 1 });
  const autoMax = isAutoMaxStamina(sc);
  const autoMaxText = fn(props.autoMaxStamina.value, {
    maximumFractionDigits: 1,
  });
  // the stamina in points (the absolute checks of the data compare it)
  const st = scenarioOf(sc, undefined, undefined, props.autoMaxStamina.value);
  const points = fn((st.stamina / 100) * st.maxStamina, {
    maximumFractionDigits: 1,
  });
  const maxText = fn(st.maxStamina, { maximumFractionDigits: 1 });
  const games = props.games?.value ?? [];
  const gameNow =
    games.find(
      (g) => String(g.id) === (sc.game.trim() || String(DEFAULT_GAME_SCENARIO)),
    ) ?? null;
  return (
    <div
      class={cn(
        "grid gap-x-4 gap-y-3",
        props.columns === 3 ? "grid-cols-3" : "grid-cols-2",
      )}
    >
      {games.length > 0 && (
        <ScenarioGame
          id={`${pre}-game`}
          label={t("calc.scenario.game@@Game scenario")}
          hint={t(
            "calc.scenario.gameHint@@The scenario of the game you play. It decides how your combat deviation fights: in Manibus and every other scenario since the update of December 2025 you cast its battle skill and ultimate; only in “Deviation: Survive, Capture, Preserve” it follows you and attacks on its own (automatic attack with its debuff, own damage). The list comes from the season templates of the game data.",
          )}
          scenario={sc}
          games={games.map((g) => ({ ...g }))}
          decides={
            gameNow && !gameNow.skills
              ? t(
                  "calc.scenario.gameSummon@@Combat deviation: automatic attack, own damage; no battle skill and ultimate",
                )
              : t(
                  "calc.scenario.gameSkills@@Combat deviation: battle skill and ultimate; no automatic attack, no own damage",
                )
          }
        />
      )}
      <ScenarioField
        id={`${pre}-hp`}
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
        id={`${pre}-air`}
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
        id={`${pre}-height`}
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
        id={`${pre}-behind`}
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
        id={`${pre}-shield`}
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
      <ScenarioField
        id={`${pre}-distance`}
        label={t("calc.scenario.distance@@Distance to the target")}
        unit="m"
        hint={t(
          "calc.scenario.distanceHint@@How far the target is, the same for the whole fight. It decides the falloff of your guns and every effect that depends on the distance: Wild (more DMG close up, less beyond 5 m), Distant Strike (beyond 20 m), “no enemy within 7 m” (Secluded Strike: the target is the enemy), Precision Load (beyond 50 m). Empty: automatic, the farthest distance at which your guns deal full damage. Kills keep their own distance (the ice cube of the melee kill lies at your feet).",
        )}
        scenario={sc}
        field="distance"
        min={0}
        max={100}
        step={1}
        auto={autoText}
        decides={
          auto
            ? t(
                "calc.scenario.distanceAuto@@Automatic: {{m}} m, the full-damage range of your guns. Falloff, Wild, Distant Strike, Secluded Strike, Precision Load",
                { m: autoText },
              )
            : t(
                "calc.scenario.distanceDecides@@Falloff, Wild, Distant Strike, Secluded Strike, Precision Load",
              )
        }
      />
      <ScenarioField
        id={`${pre}-hit-rate`}
        label={t("calc.scenario.hitRate@@Hit rate")}
        unit="%"
        hint={t(
          "calc.scenario.hitRateHint@@Share of your shots that hit the target. A miss deals no damage and triggers no effect “on hit”, but the effects “after a miss” (Frugal Style: a round back, Attack on the next hit). The weakspot hits are a share of the hits. Before this was a setting of the simulation.",
        )}
        scenario={sc}
        field="hitRate"
        min={0}
        max={100}
        step={5}
        decides={t(
          "calc.scenario.hitRateDecides@@Misses, Frugal Style, effects on hit",
        )}
      />
      <ScenarioField
        id={`${pre}-stamina`}
        label={t("calc.scenario.stamina@@Your stamina")}
        unit="%"
        hint={t(
          "calc.scenario.staminaHint@@Your stamina in % of your max stamina, the same for the whole fight. It decides every condition on your stamina: thresholds (Falcon Set “over 90”, hides “at least 120”, “below 60”) and effects that grow with lost stamina (Power of Striving: +2 % per 10 % lost). Thresholds in points compare this share of your max stamina. Sprinting, rolling and dodging are not part of it: effects after them stay assumptions.",
        )}
        scenario={sc}
        field="stamina"
        min={0}
        max={100}
        step={5}
        decides={t(
          "calc.scenario.staminaDecides@@{{p}} of {{max}} stamina. Power of Striving, Falcon Set, stamina hides",
          { p: points, max: maxText },
        )}
      />
      <ScenarioField
        id={`${pre}-max-stamina`}
        label={t("calc.scenario.maxStamina@@Max stamina")}
        unit=""
        hint={t(
          "calc.scenario.maxStaminaHint@@Your max stamina in points. Empty: automatic, 100 and the Max Stamina bonuses without a condition of the hides in your parts, your food and the traits of your deviation. Conditional bonuses (in the Dream Zone, while fishing) do not count: set the value yourself if you fight with them.",
        )}
        scenario={sc}
        field="maxStamina"
        min={100}
        max={200}
        step={5}
        auto={autoMaxText}
        decides={
          autoMax
            ? t(
                "calc.scenario.maxStaminaAuto@@Automatic: {{n}} (100 + Max Stamina of your hides, food and deviation traits). Stamina thresholds in points (“at least 120”)",
                { n: autoMaxText },
              )
            : t(
                "calc.scenario.maxStaminaDecides@@Stamina thresholds in points (“at least 120”)",
              )
        }
      />
      <ScenarioCancel
        id={`${pre}-cancel`}
        label={t("calc.scenario.cancel@@Animation canceling")}
        delayLabel={t("calc.scenario.cancelDelay@@Reaction time")}
        hint={t(
          "calc.scenario.cancelHint@@Community technique, no official value; not measured in the game. After a shot with a bolt pull you cancel the rest of the shot animation (Post-Fire Delay), for example with a short move or a roll: the bolt pull starts at once. The number is your reaction time from the shot to the cancel (default 0.1 s). The bolt pull itself cannot be skipped and the next shot still waits for the shot interval: time per shot = max(shot interval, reaction time + bolt pull). Only weapons with a bolt pull or pump (bolt-action sniper rifles, pump shotguns).",
        )}
        scenario={sc}
        decides={t(
          "calc.scenario.cancelDecides@@Community technique, no official value; not measured in the game. Bolt-action snipers, pump shotguns",
        )}
      />
    </div>
  );
});

export const ScenarioPanel = component$<ScenarioPanelProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const sc = props.scenario;
  const counts = modeCounts(props.sim?.value);
  const reset = $(() => resetScenario(sc));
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
        <ScenarioEditor
          scenario={sc}
          autoDistance={props.autoDistance}
          autoMaxStamina={props.autoMaxStamina}
          games={props.games}
          idPrefix="sc"
        />
        <p class="text-muted-foreground text-[11px] leading-snug text-pretty">
          {t(
            "calc.scenario.rest4@@Not part of the scenario (they stay assumptions with their uptime): kills, sprinting, rolling and dodging, sanity, more enemies than the target, the target's HP and shield, weather and time of day. Fortune's Favor needs no setting: it caps your Weakspot DMG at 0 %.",
          )}
        </p>
      </Section>
    </div>
  );
});
