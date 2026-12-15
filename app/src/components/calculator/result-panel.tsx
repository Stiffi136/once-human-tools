import { component$, Slot, type QRL, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import {
  LuAlertTriangle,
  LuChevronRight,
  LuCrosshair,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import { Hint } from "../common/hint";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import type { SimSettingsState } from "../../lib/builds";
import type { JobProgress } from "../../lib/calc-jobs";
import { CalcStatus } from "./calc-status";
import type { BuildEval, BuildNumbers, TraitView } from "./build-calc";
import type { SimView } from "./sim-calc";
import { SimResult } from "./sim-result";

export interface ResultPanelProps {
  /** Name and rarity of the weapon ("" without a weapon). */
  weaponName: string;
  quality: number;
  pellets: number;
  reloadSeconds: number;
  /** Numbers of the build on screen, null without a weapon. */
  numbers: BuildNumbers | null;
  /** Trait of the weapon (keyword). */
  view: TraitView | null;
  /** Build B of the comparison, null = no comparison (or B has no weapon). */
  other: BuildEval | null;
  /** Settings of the simulation of the build (a store: the toggle and the inputs change it). */
  simSettings: SimSettingsState;
  /** Simulation of the build on screen (null while it is computed). */
  sim: SimView | null;
  /** The simulation cannot run (no keyword data): the result shows the averages. */
  simUnavailable: boolean;
  /** Simulation of build B, null = none. */
  otherSim: SimView | null;
  /** The build's weakspot hit rate in % (default of the simulation). */
  weakspotDefault: string;
  /** The calculation worker is busy with the build on screen or build B. */
  busy: Signal<boolean>;
  /** Progress of the job of the build on screen. */
  progress: Signal<JobProgress | null>;
  /** Message of the last failed calculation ("" = none). */
  error: Signal<string>;
  /** Open the replay of the simulation (missing: no button). */
  onReplay$?: QRL<() => void>;
}

const summaryClass =
  "text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-1.5 py-2 text-xs font-medium select-none";

/**
 * The result of the build, always in view: the combat simulation (DPS, DPS over time, damage
 * by source), damage per hit from the formula, magazine, keyword values, and in the details
 * the average model without special mechanics; with a comparison, the difference to build B.
 * Slot "compare": the controls of the comparison (above the numbers).
 */
export const ResultPanel = component$<ResultPanelProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const n0 = (x: number) => fn(Math.round(x));
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 1 });
  const n2 = (x: number) => fn(x, { maximumFractionDigits: 2 });
  const p1 = (x: number) => `${fn(x * 100, { maximumFractionDigits: 1 })} %`;
  const signed = (x: number, digits = 0) =>
    `${x > 0 ? "+" : x < 0 ? "−" : "±"}${fn(Math.abs(x), { maximumFractionDigits: digits })}`;

  const res = props.numbers;
  const v = props.view;
  const failed = props.error.value;
  const o = props.other?.numbers ?? null;
  const titleB = t("calc.cmp.valueB@@Build B:");

  /** Difference to build B in percent, coloured (better: green, worse: red). */
  const delta = (
    a: number,
    b: number | undefined,
    fmt: (x: number) => string,
  ) => {
    if (b === undefined) return null;
    const d = a - b;
    // equal values (as shown) get no mark: the list stays calm
    if (fmt(a) === fmt(b)) return null;
    return (
      <span
        title={`${titleB} ${fmt(b)}`}
        class={cn(
          "text-[11px] whitespace-nowrap tabular-nums",
          d > 0 ? "text-emerald-400" : "text-red-400",
        )}
      >
        {b !== 0 ? `${signed((d / b) * 100, 1)} %` : signed(d)}
      </span>
    );
  };

  const row = (
    label: string,
    a: number,
    fmt: (x: number) => string,
    b?: number,
    strong = false,
    /** Mark of the row for the browser check (`data-eff`). */
    mark?: string,
  ) => (
    <div
      class="flex items-baseline justify-between gap-3 py-[3px]"
      data-eff={mark}
    >
      <dt class="text-muted-foreground text-xs">{label}</dt>
      <dd class="flex items-baseline gap-2">
        {delta(a, b, fmt)}
        <span
          class={cn(
            "text-sm tabular-nums",
            strong ? "text-primary font-semibold" : "font-medium",
          )}
        >
          {fmt(a)}
        </span>
      </dd>
    </div>
  );

  const heading = (text: string, note?: string) => (
    <h3 class="flex items-baseline gap-2 pb-1 text-xs font-semibold tracking-wide uppercase">
      {text}
      {note && (
        <span class="text-muted-foreground font-normal tracking-normal normal-case">
          {note}
        </span>
      )}
    </h3>
  );

  const kw = res?.r.keyword ?? null;
  const okw = o?.r.keyword ?? null;
  const p = v?.params ?? null;
  const formulaVersion = res?.r.formula.version ?? 0;
  const hasKwDps = !!kw && kw.burstDps > 0;
  const isBuff = p?.kind === "buff";
  const pellets = props.pellets;
  const kwName = v?.keywordName || t("calc.keyword@@Keyword");
  const devInterval = n1(res?.input.deviation?.interval ?? 0);
  // what the special mechanics of the simulation add to the average model
  const mechanics =
    props.sim && res && res.r.totalSustainedDps > 0
      ? `${signed(((props.sim.dps - res.r.totalSustainedDps) / res.r.totalSustainedDps) * 100, 1)} %`
      : "";
  const falloff = res ? p1(res.r.falloffFactor) : "";
  const weakspotCap = p1(res?.input.caps?.weakspotDmg ?? 0);
  // Reload Efficiency of the build: the reload time / (1 + sum), see damage.ts reloadTime
  const reloadEff = `${signed((res?.input.reloadEff ?? 0) * 100, 1)} %`;
  const reloadBase = n2(res?.r.reloadBase ?? 0);
  const reloadNow = n2(res?.r.reloadSeconds ?? 0);
  // the shot cycle of a weapon with a bolt pull (damage.ts shotCycle)
  const shot = res?.r.shot;
  const plugs = shot && shot.shotsPerPlug > 0 ? shot : null;
  const shotFire = n2(plugs?.fire ?? 0);
  const shotPlug = n2(plugs?.plug ?? 0);
  const shotTime = n2(plugs?.plugged ?? 0);
  const shotInterval = n2(plugs?.interval ?? 0);

  const big = (
    label: string,
    hint: string,
    a: number,
    b: number | undefined,
    primary: boolean,
  ) => (
    <div class="bg-background rounded-md border px-3 py-2">
      <div class="text-muted-foreground flex items-center gap-1.5 text-xs">
        {label}
        <Hint text={hint} />
      </div>
      <div
        class={cn(
          "text-[1.7rem] leading-9 font-semibold tracking-tight tabular-nums",
          primary && "text-primary",
        )}
      >
        {n0(a)}
      </div>
      {b !== undefined && (
        <div
          title={`${titleB} ${n0(b)}`}
          class={cn(
            "text-xs tabular-nums",
            Math.round(a) === Math.round(b)
              ? "text-muted-foreground"
              : a > b
                ? "text-emerald-400"
                : "text-red-400",
          )}
        >
          {Math.round(a) === Math.round(b)
            ? t("calc.cmp.same@@same as B")
            : `${signed(a - b)}${b !== 0 ? ` · ${signed(((a - b) / b) * 100, 1)} %` : ""}`}
        </div>
      )}
    </div>
  );

  return (
    <aside
      class="bg-card sticky top-4 flex max-h-[calc(100vh-2rem)] flex-col rounded-lg border"
      aria-busy={props.busy.value}
    >
      <header class="relative flex min-h-11 items-center gap-2.5 border-b px-4 py-1.5">
        <h2 class="text-sm font-semibold tracking-tight">
          {t("calc.results@@Results")}
        </h2>
        {props.weaponName && res && (
          <span class="flex min-w-0 items-baseline gap-2 text-xs">
            <span
              class={cn(
                "truncate font-medium",
                qualityOf(ITEM_QUALITY, props.quality).text,
              )}
            >
              {props.weaponName}
            </span>
            <span class="text-muted-foreground whitespace-nowrap tabular-nums">
              T{res.tier} · ★{res.star}
            </span>
          </span>
        )}
        <CalcStatus busy={props.busy} progress={props.progress} />
      </header>

      <div class="scroll-thin flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
        <Slot name="compare" />

        {failed && (
          <div
            role="alert"
            class="flex gap-2 rounded-md border border-red-400/40 bg-red-400/5 px-2.5 py-2 text-xs text-pretty text-red-300"
          >
            <LuAlertTriangle class="mt-0.5 size-3.5 shrink-0" />
            <span>
              {t(
                "calc.status.failed@@The calculation failed: {{message}}. The numbers below are from the last calculation; change an input to try again.",
                { message: failed },
              )}
            </span>
          </div>
        )}

        {!res && (
          <div class="flex flex-col items-center gap-2 px-4 py-8 text-center">
            <span class="bg-primary/10 text-primary flex size-10 items-center justify-center rounded-full">
              <LuCrosshair class="size-5" />
            </span>
            <p class="text-sm font-medium">
              {t("calc.resultEmpty@@No result yet")}
            </p>
            <p class="text-muted-foreground text-xs text-pretty">
              {t(
                "calc.resultEmptyHint@@Choose a weapon on the left. The damage appears here and follows every change.",
              )}
            </p>
          </div>
        )}

        {res && (
          <>
            {props.simUnavailable ? (
              <div class="flex flex-col gap-2">
                <div class="grid grid-cols-2 gap-2">
                  {big(
                    t("calc.burstDps@@Burst DPS"),
                    t(
                      "calc.burstHint2@@Damage per second while firing, without reloads. Weapon, keyword and combat deviation together.",
                    ),
                    res.r.totalBurstDps,
                    o?.r.totalBurstDps,
                    true,
                  )}
                  {big(
                    t("calc.sustainedDps@@Sustained DPS"),
                    t(
                      "calc.sustainedHint2@@Damage per second over full cycles of magazine and reload. Weapon, keyword and combat deviation together.",
                    ),
                    res.r.totalSustainedDps,
                    o?.r.totalSustainedDps,
                    false,
                  )}
                </div>
                <p class="text-xs text-pretty text-amber-300/90">
                  {t(
                    "calc.sim.unavailable@@The simulation needs the keyword data, which could not be read: these are the averages without special mechanics.",
                  )}
                </p>
              </div>
            ) : (
              <SimResult
                sim={props.sim}
                settings={props.simSettings}
                weakspotDefault={props.weakspotDefault}
                averageDps={res.r.totalSustainedDps}
                other={props.otherSim}
                keywordName={v?.keywordName ?? ""}
                onReplay$={props.onReplay$}
              />
            )}
            {/* damage per hit */}
            <div>
              {heading(
                t("calc.hits@@Damage per hit"),
                pellets > 1
                  ? t("calc.perPellet@@per pellet, {{n}} pellets per shot", {
                      n: pellets,
                    })
                  : t("calc.perBullet@@Per bullet"),
              )}
              <dl class="divide-border/60 flex flex-col divide-y">
                {row(
                  t("calc.normal@@Normal hit"),
                  res.r.normal,
                  n0,
                  o?.r.normal,
                )}
                {row(t("calc.crit@@Crit"), res.r.crit, n0, o?.r.crit)}
                {row(
                  t("calc.weakspot@@Weakspot"),
                  res.r.weakspot,
                  n0,
                  o?.r.weakspot,
                )}
                {row(
                  t("calc.critWeakspot@@Crit + weakspot"),
                  res.r.critWeakspot,
                  n0,
                  o?.r.critWeakspot,
                )}
                {row(
                  t("calc.average@@Average"),
                  res.r.averageHit,
                  n0,
                  o?.r.averageHit,
                  true,
                )}
              </dl>
              {res.r.falloffFactor < 1 && (
                <p class="text-xs text-amber-300/90">
                  {t("calc.falloff@@falloff {{p}}", { p: falloff })}
                </p>
              )}
              {res.input.caps?.weakspotDmg !== undefined && (
                <p class="text-xs text-amber-300/90" data-weakspot-cap>
                  {t(
                    "calc.weakspotCap@@Weakspot DMG is capped at {{cap}} (Fortune's Favor: cannot deal Weakspot DMG): a weakspot hit deals the damage of a normal hit.",
                    { cap: weakspotCap },
                  )}
                </p>
              )}
            </div>

            {/* magazine */}
            <div>
              {heading(t("calc.magazine@@Magazine"))}
              <dl class="divide-border/60 flex flex-col divide-y">
                {row(
                  t("calc.magDamage@@Magazine damage"),
                  res.r.magazineDamage,
                  n0,
                  o?.r.magazineDamage,
                  true,
                )}
                {row(
                  t("calc.magSize@@Rounds"),
                  res.r.magazine,
                  n0,
                  o?.r.magazine,
                )}
                {row(
                  t("calc.fireRate@@Fire rate"),
                  res.r.rpm,
                  (x) => `${n0(x)} RPM`,
                  o?.r.rpm,
                )}
                {plugs && (
                  <div
                    class="flex items-baseline justify-between gap-3 py-[3px]"
                    data-shot-cycle
                  >
                    <dt class="text-muted-foreground flex items-center gap-1.5 text-xs">
                      {plugs.cancel
                        ? t("calc.shotCycleCancel@@Bolt pull (canceled)")
                        : t("calc.shotCycle@@Bolt pull")}
                      <Hint
                        text={t(
                          "calc.shotCycleHint@@A shot with a bolt pull after it: the fire step, then the bolt pull (or pump); the next shot waits at least the shot interval ({{interval}} s). Fire rate shortens only the shot interval, Bolt-pulling Speed the bolt pull, Reduced Post-Fire Delay the fire step. Animation canceling (combat scenario) replaces the fire step by your reaction time. No bolt pull after the last round of the magazine.",
                          { interval: shotInterval },
                        )}
                      />
                    </dt>
                    <dd class="text-sm font-medium tabular-nums">
                      {t(
                        "calc.shotCycleValue@@{{fire}} s + {{plug}} s → {{time}} s",
                        { fire: shotFire, plug: shotPlug, time: shotTime },
                      )}
                    </dd>
                  </div>
                )}
                <div class="flex items-baseline justify-between gap-3 py-[3px]">
                  <dt class="text-muted-foreground text-xs">
                    {t("calc.cycle@@Magazine + reload")}
                  </dt>
                  <dd class="text-sm font-medium tabular-nums">
                    {n1(res.r.magazineTime)} s + {n2(props.reloadSeconds)} s
                  </dd>
                </div>
                {!!res.input.reloadEff && (
                  <div
                    class="flex items-baseline justify-between gap-3 py-[3px]"
                    data-reload-eff
                  >
                    <dt class="text-muted-foreground text-xs">
                      {t("calc.reloadEff@@Reload Efficiency")}
                    </dt>
                    <dd class="text-sm font-medium tabular-nums">
                      {t(
                        "calc.reloadEffValue@@{{eff}}: {{base}} s → {{time}} s",
                        { eff: reloadEff, base: reloadBase, time: reloadNow },
                      )}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            {/* keyword */}
            {kw && p && (
              <div>
                {heading(
                  v?.keywordName || t("calc.keyword@@Keyword"),
                  t("calc.kw.heading@@Weapon trait"),
                )}
                <dl class="divide-border/60 flex flex-col divide-y">
                  {row(
                    t("calc.kw.chancePerShot@@Chance per shot"),
                    kw.chancePerShot,
                    p1,
                    okw?.chancePerShot,
                  )}
                  {row(
                    t("calc.kw.procs@@Triggers per second"),
                    kw.procsPerSecond,
                    n2,
                    okw?.procsPerSecond,
                  )}
                  {!isBuff &&
                    row(
                      p.kind === "dot"
                        ? t("calc.kw.perTick@@DMG per tick")
                        : t("calc.kw.perProc@@DMG per trigger"),
                      kw.perTick,
                      n0,
                      okw?.perTick,
                    )}
                  {p.kind === "dot" &&
                    row(
                      p.id === "vortex"
                        ? t("calc.kw.perVortex@@DMG per vortex")
                        : t("calc.kw.perStack@@DMG per stack"),
                      kw.perProc,
                      n0,
                      okw?.perProc,
                    )}
                  {(p.kind === "dot" || p.id === "fastGunner") &&
                    row(
                      t("calc.kw.avgStacks@@Average stacks"),
                      kw.stacks,
                      (x) => `${n1(x)} / ${kw.maxStacks}`,
                      okw?.stacks,
                    )}
                  {isBuff &&
                    p.id !== "fastGunner" &&
                    row(
                      t("calc.kw.uptime@@Uptime"),
                      kw.uptime,
                      p1,
                      okw?.uptime,
                    )}
                  {p.id === "bullseye" &&
                    row(
                      t("calc.vulnerability@@Vulnerability"),
                      kw.buff.vulnerability,
                      (x) => `+${p1(x)}`,
                    )}
                  {p.id === "fortress" &&
                    row(
                      t("calc.weaponDmg@@Weapon DMG"),
                      kw.buff.weaponDmg,
                      (x) => `+${p1(x)}`,
                    )}
                  {p.id === "fastGunner" &&
                    row(
                      t("calc.fireRate@@Fire rate"),
                      kw.buff.fireRate,
                      (x) => `+${p1(x)}`,
                    )}
                  {p.id === "fastGunner" &&
                    row(
                      t("calc.bucket.attackPct@@Attack"),
                      kw.buff.attackPct,
                      (x) => `+${p1(x)}`,
                    )}
                </dl>
              </div>
            )}

            {/* the combat deviation's own hits (formula, average model) */}
            {res.r.deviation && (
              <div data-result-deviation>
                {heading(
                  t("deviation.heading@@Combat deviation"),
                  t("deviation.ownHits@@own hits"),
                )}
                <dl class="divide-border/60 flex flex-col divide-y">
                  {row(
                    t("deviation.hitAverage@@DMG per hit"),
                    res.r.deviation.average,
                    n0,
                    o?.r.deviation?.average,
                  )}
                  {row(
                    t("deviation.dps@@DPS (one hit every {{s}} s)", {
                      s: devInterval,
                    }),
                    res.r.deviation.dps,
                    n0,
                    o?.r.deviation?.dps,
                  )}
                </dl>
              </div>
            )}

            {/* details */}
            <div class="flex flex-col border-t">
              {!props.simUnavailable && (
                <details class="group border-b">
                  <summary class={summaryClass}>
                    <LuChevronRight class="size-3.5 transition-transform group-open:rotate-90" />
                    {t("calc.avg.heading@@Without special mechanics")}
                    <span class="text-muted-foreground/80 font-normal tabular-nums">
                      · {n0(res.r.totalSustainedDps)} DPS
                      {mechanics && ` · ${mechanics}`}
                    </span>
                  </summary>
                  <dl class="divide-border/60 flex flex-col divide-y pb-2">
                    {row(
                      t("calc.burstDps@@Burst DPS"),
                      res.r.totalBurstDps,
                      n0,
                      o?.r.totalBurstDps,
                    )}
                    {row(
                      t("calc.sustainedDps@@Sustained DPS"),
                      res.r.totalSustainedDps,
                      n0,
                      o?.r.totalSustainedDps,
                      true,
                    )}
                    {hasKwDps &&
                      row(
                        t("calc.avg.weaponSustained@@Weapon (sustained)"),
                        res.r.sustainedDps,
                        n0,
                        o?.r.sustainedDps,
                      )}
                    {hasKwDps &&
                      row(
                        t("calc.avg.keywordSustained@@{{kwName}} (sustained)", {
                          kwName: kwName,
                        }),
                        kw?.sustainedDps ?? 0,
                        n0,
                        okw?.sustainedDps,
                      )}
                  </dl>
                  <p class="text-muted-foreground pb-2 text-xs text-pretty">
                    {mechanics
                      ? t(
                          "calc.avg.mechanics@@Special mechanics bring {{mechanics}}: the simulation runs stacks, durations, last bullets, reloads and counters of the logic trees; the average model counts effects with their stacks and uptime settings and keyword procs as averages.",
                          { mechanics: mechanics },
                        )
                      : t(
                          "calc.avg.hint@@The average model counts effects with their stacks and uptime settings and keyword procs as averages, without the course of the fight.",
                        )}
                  </p>
                </details>
              )}
              <details class="group border-b">
                <summary class={summaryClass}>
                  <LuChevronRight class="size-3.5 transition-transform group-open:rotate-90" />
                  {t("calc.effHeading@@Values in the calculation")}
                </summary>
                <dl class="divide-border/60 flex flex-col divide-y pb-2">
                  {row(
                    t("calc.attackStat@@Attack"),
                    res.eff.attack,
                    n0,
                    o?.eff.attack,
                    false,
                    "attack",
                  )}
                  {row(
                    t("calc.weaponDmg@@Weapon DMG"),
                    res.eff.weaponDmg,
                    p1,
                    o?.eff.weaponDmg,
                  )}
                  {row(
                    t("calc.critRate@@Crit rate"),
                    res.eff.critRate,
                    p1,
                    o?.eff.critRate,
                  )}
                  {row(
                    t("calc.critDmg@@Crit DMG"),
                    res.eff.critDmg,
                    p1,
                    o?.eff.critDmg,
                  )}
                  {row(
                    t("calc.weakspotDmg@@Weakspot DMG"),
                    res.eff.weakspotDmg,
                    p1,
                    o?.eff.weakspotDmg,
                  )}
                  {row(
                    t("calc.enemyDmgTarget@@DMG vs this target"),
                    res.eff.enemyDmg,
                    p1,
                    o?.eff.enemyDmg,
                  )}
                  {row(
                    t("calc.vulnerability@@Vulnerability"),
                    res.eff.vulnerability,
                    p1,
                    o?.eff.vulnerability,
                  )}
                  {row(
                    t("calc.kw.psi@@Psi Intensity"),
                    res.eff.psi,
                    n0,
                    o?.eff.psi,
                  )}
                  {row(
                    t("calc.kw.statusDmg@@Status DMG"),
                    res.eff.statusDmg,
                    p1,
                    o?.eff.statusDmg,
                  )}
                  {row(
                    t("calc.kw.elementalDmg@@Elemental DMG"),
                    res.eff.elementalDmg,
                    p1,
                    o?.eff.elementalDmg,
                  )}
                  {row(
                    t("calc.kw.keywordDmg@@Keyword DMG"),
                    res.eff.keywordDmg,
                    p1,
                    o?.eff.keywordDmg,
                  )}
                  {row(
                    t("calc.bucket.finalDmg@@Final DMG"),
                    res.eff.finalDmg,
                    p1,
                    o?.eff.finalDmg,
                  )}
                  {row(
                    t("calc.vsStatusDmg@@DMG vs status (by uptime)"),
                    res.eff.vsStatusDmg,
                    p1,
                    o?.eff.vsStatusDmg,
                  )}
                </dl>
                <p class="text-muted-foreground pb-2 text-xs text-pretty">
                  {t(
                    "calc.effHint@@Sums of the weapon, the mods, the armor, the weapon trait and your bonuses.",
                  )}
                </p>
              </details>
              <details class="group">
                <summary class={summaryClass}>
                  <LuChevronRight class="size-3.5 transition-transform group-open:rotate-90" />
                  {t("calc.modelHeading@@How it is calculated")}
                  <span class="text-muted-foreground/80 font-normal">
                    ·{" "}
                    {res.r.formula.source === "game"
                      ? t("calc.formulaGame@@game formula v{{version}}", {
                          version: formulaVersion,
                        })
                      : t(
                          "calc.formulaBuiltin@@built-in formula v{{version}}",
                          {
                            version: formulaVersion,
                          },
                        )}
                  </span>
                </summary>
                <div class="text-muted-foreground flex flex-col gap-2 pb-1 text-xs text-pretty">
                  <p>
                    {res.r.formula.source === "game"
                      ? t(
                          "calc.formulaGameHint@@The damage formula comes from the game data (formula_data/damage_formula, version {{version}}): the calculator evaluates the game's formula graph.",
                          { version: formulaVersion },
                        )
                      : t(
                          "calc.formulaBuiltinHint@@The game data has no usable damage formula (extracted with an older app version?): the calculator uses its built-in copy of the game formula (version {{version}}). Read the game files again to use the formula of your game version.",
                          { version: formulaVersion },
                        )}
                  </p>
                  <p>
                    {t(
                      "calc.model2@@Hit = attack value × (1 + Weapon DMG or Status DMG) × (1 + keyword DMG) × body part × (1 + Crit DMG + Weakspot DMG) × (1 + Elemental DMG) × (1 + DMG vs the target: enemy class, species, status) × falloff × (1 + Final DMG) × (1 + Vulnerability − DMG reduction) × (1 − resistance of the element) × (1 − resistance of the attack type) × (1 − crit / weakspot DMG reduction). Crit and weakspot are additive; Vulnerability is a factor of its own. Bullets: Damage × (1 + calibration roll) × (1 + Attack %), with Weapon DMG; the Attack % of the bullet, the style, mods, sets, cradle and food are one sum. Mods, armor, hides, the cradle and the weapon trait's keyword are included.",
                    )}
                  </p>
                  <p>
                    {t(
                      "calc.targetModel@@The target (section 4) decides which bonuses against an enemy class, a species or a status count. DPS, the split by source and the comparison come from the simulation; the damage per hit comes from the formula.",
                    )}
                  </p>
                  {p && (
                    <p>
                      {t(
                        "calc.kw.model@@Keyword values come from the game data (keyword buffs, character attributes, weapon trait). Status damage (Burn, Power Surge, Frost Vortex, Unstable Bomber): attack value = Psi Intensity × base, with Status DMG and Elemental DMG, no weakspot, crit only if the keyword can crit. Shrapnel and Bounce: attack value = Attack × base, with Weapon DMG, crit and weakspot. Stacks and uptime are averages. Not verified in the game.",
                      )}
                    </p>
                  )}
                </div>
              </details>
            </div>
          </>
        )}
      </div>
    </aside>
  );
});
