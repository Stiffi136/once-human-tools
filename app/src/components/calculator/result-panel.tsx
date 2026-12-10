import { component$, Slot } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuChevronRight, LuCrosshair } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import { Hint } from "../common/hint";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import type { SimSettingsState } from "../../lib/builds";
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
  /** Simulation of the build on screen (null while it is computed or in the average view). */
  sim: SimView | null;
  /** Simulation of build B, null = none. */
  otherSim: SimView | null;
  /** The build's weakspot hit rate in % (default of the simulation). */
  weakspotDefault: string;
}

const summaryClass =
  "text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-1.5 py-2 text-xs font-medium select-none";

/**
 * The result of the build, always in view: total DPS, weapon and keyword share, damage per
 * hit, magazine, keyword values; with a comparison, the difference to build B.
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
  ) => (
    <div class="flex items-baseline justify-between gap-3 py-[3px]">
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
  const kwShare =
    res && kw && res.r.totalBurstDps > 0
      ? kw.burstDps / res.r.totalBurstDps
      : 0;
  const isBuff = p?.kind === "buff";
  const pellets = props.pellets;
  const falloff = res ? p1(res.r.falloffFactor) : "";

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
    <aside class="bg-card sticky top-4 flex max-h-[calc(100vh-2rem)] flex-col rounded-lg border">
      <header class="flex min-h-11 items-center gap-2.5 border-b px-4 py-1.5">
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
      </header>

      <div class="scroll-thin flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
        <Slot name="compare" />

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
          <div
            role="group"
            aria-label={t("calc.sim.viewLabel@@Result")}
            class="bg-background grid grid-cols-2 gap-1 rounded-md border p-0.5 text-xs"
          >
            {(["average", "sim"] as const).map((view) => (
              <button
                key={view}
                type="button"
                aria-pressed={props.simSettings.view === view}
                class={cn(
                  "focus-visible:ring-ring h-7 rounded-sm font-medium focus-visible:ring-1 focus-visible:outline-hidden",
                  props.simSettings.view === view
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
                onClick$={() => (props.simSettings.view = view)}
              >
                {view === "average"
                  ? t("calc.sim.viewAverage@@Average")
                  : t("calc.sim.viewSim@@Simulation")}
              </button>
            ))}
          </div>
        )}

        {res && props.simSettings.view === "sim" && (
          <SimResult
            sim={props.sim}
            settings={props.simSettings}
            weakspotDefault={props.weakspotDefault}
            averageDps={res.r.totalSustainedDps}
            other={props.otherSim}
            keywordName={v?.keywordName ?? ""}
          />
        )}

        {res && (
          <>
            {/* total DPS */}
            {props.simSettings.view !== "sim" && (
              <div class="flex flex-col gap-2">
                <div class="grid grid-cols-2 gap-2">
                  {big(
                    t("calc.burstDps@@Burst DPS"),
                    t(
                      "calc.burstHint@@Damage per second while firing, without reloads. Weapon and keyword together.",
                    ),
                    res.r.totalBurstDps,
                    o?.r.totalBurstDps,
                    true,
                  )}
                  {big(
                    t("calc.sustainedDps@@Sustained DPS"),
                    t(
                      "calc.sustainedHint@@Damage per second over full cycles of magazine and reload. Weapon and keyword together.",
                    ),
                    res.r.totalSustainedDps,
                    o?.r.totalSustainedDps,
                    false,
                  )}
                </div>
                {hasKwDps && kw && (
                  <>
                    <div
                      class="flex h-1.5 gap-px overflow-hidden rounded-full"
                      aria-hidden="true"
                    >
                      <div
                        class="bg-primary"
                        style={{ width: `${(1 - kwShare) * 100}%` }}
                      />
                      <div class="flex-1 bg-sky-400" />
                    </div>
                    <table class="w-full text-xs tabular-nums">
                      <thead>
                        <tr class="text-muted-foreground">
                          <th class="text-left font-normal">
                            {t("calc.split@@Share")}
                          </th>
                          <th class="w-12 text-right font-normal" />
                          <th class="w-20 text-right font-normal">
                            {t("calc.burstShort@@Burst")}
                          </th>
                          <th class="w-20 text-right font-normal">
                            {t("calc.sustainedShort@@Sustained")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td class="py-0.5">
                            <span class="bg-primary mr-1.5 inline-block size-2 rounded-xs" />
                            {t("calc.weapon@@Weapon")}
                          </td>
                          <td class="text-muted-foreground text-right">
                            {p1(1 - kwShare)}
                          </td>
                          <td class="text-right font-medium">
                            {n0(res.r.burstDps)}
                          </td>
                          <td class="text-right font-medium">
                            {n0(res.r.sustainedDps)}
                          </td>
                        </tr>
                        <tr>
                          <td class="py-0.5">
                            <span class="mr-1.5 inline-block size-2 rounded-xs bg-sky-400" />
                            {v?.keywordName || t("calc.keyword@@Keyword")}
                          </td>
                          <td class="text-muted-foreground text-right">
                            {p1(kwShare)}
                          </td>
                          <td class="text-right font-medium">
                            {n0(kw.burstDps)}
                          </td>
                          <td class="text-right font-medium">
                            {n0(kw.sustainedDps)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </>
                )}
              </div>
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
                <div class="flex items-baseline justify-between gap-3 py-[3px]">
                  <dt class="text-muted-foreground text-xs">
                    {t("calc.cycle@@Magazine + reload")}
                  </dt>
                  <dd class="text-sm font-medium tabular-nums">
                    {n1(res.r.magazineTime)} s + {n1(props.reloadSeconds)} s
                  </dd>
                </div>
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

            {/* details */}
            <div class="flex flex-col border-t">
              <details class="group border-b">
                <summary class={summaryClass}>
                  <LuChevronRight class="size-3.5 transition-transform group-open:rotate-90" />
                  {t("calc.effHeading@@Values in the calculation")}
                </summary>
                <dl class="divide-border/60 flex flex-col divide-y pb-2">
                  {row(
                    t("calc.damage@@Damage"),
                    res.eff.attack,
                    n0,
                    o?.eff.attack,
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
                    t("calc.enemyDmg@@DMG vs enemy type"),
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
                      "calc.model@@Hit = attack value × (1 + Weapon DMG or Status DMG) × (1 + keyword DMG) × (1 + Elemental DMG) × (1 + Crit DMG + Weakspot DMG) × (1 + DMG vs enemy type) × falloff × (1 + Vulnerability). Crit and weakspot are additive; Vulnerability is a factor of its own. Bullets: Damage × (1 + Attack %), with Weapon DMG. Mods, armor, hides, the cradle and the weapon trait's keyword are included; the DPS values include the keyword damage.",
                    )}
                  </p>
                  <p>
                    {t(
                      "calc.target@@Target: a training dummy (no damage reduction, no resistances, body part ×1). DMG vs enemy type counts for the enemy class with the highest bonus.",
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
