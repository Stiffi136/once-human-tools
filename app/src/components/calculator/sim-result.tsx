import { component$ } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuChevronRight } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import type { SimSettingsState } from "../../lib/builds";
import type { ArmKey, SimWindow, SourceSplit } from "../../lib/simulation";
import { Hint } from "../common/hint";
import { STALE_DIM } from "./calc-status";
import { fieldClass } from "./effect-controls";
import type { SimStatus, SimView } from "./sim-calc";
import { swapTexts } from "./swap-texts";
import { targetLabeler } from "./target-labels";

const ARMS: ArmKey[] = ["main", "secondary", "melee"];

/** Colours of the weapons in the plan strip and the table. */
const ARM_COLOUR: Record<ArmKey | "switch", string> = {
  main: "fill-primary bg-primary",
  secondary: "fill-sky-400 bg-sky-400",
  melee: "fill-amber-400 bg-amber-400",
  switch: "fill-zinc-600 bg-zinc-600",
};

/** Colours of the windows (status on the target, Fortress Warfare). */
const WINDOW_COLOUR: Record<SimWindow["kind"], string> = {
  mark: "fill-rose-400 bg-rose-400",
  fortress: "fill-yellow-300 bg-yellow-300",
  burn: "fill-red-500 bg-red-500",
  surge: "fill-violet-400 bg-violet-400",
  vortex: "fill-cyan-300 bg-cyan-300",
  frozen: "fill-cyan-100 bg-cyan-100",
  tearer: "fill-red-800 bg-red-800",
};

export interface SimResultProps {
  /** Result of the build on screen (null while it is computed). */
  sim: SimView | null;
  /** Settings of the build (a store: the inputs change it). */
  settings: SimSettingsState;
  /** The build's weakspot hit rate (placeholder of the weakspot field). */
  weakspotDefault: string;
  /** Sustained DPS of the average model without special mechanics (line in the chart). */
  averageDps: number;
  /** Simulation of build B, null = no comparison. */
  other: SimView | null;
  keywordName: string;
}

const SOURCES: (keyof SourceSplit)[] = ["weapon", "keyword", "dot", "extra"];

/** Colours of the sources (bar, legend). */
const COLOUR: Record<keyof SourceSplit, string> = {
  weapon: "fill-primary bg-primary",
  keyword: "fill-sky-400 bg-sky-400",
  dot: "fill-rose-400 bg-rose-400",
  extra: "fill-violet-400 bg-violet-400",
};

const summaryClass =
  "text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-1.5 py-2 text-xs font-medium select-none";

/**
 * The combat simulation in the result panel: DPS, DPS over time (own SVG chart), damage by
 * source, stacks over time, the settings and which effects are simulated.
 */
export const SimResult = component$<SimResultProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const n0 = (x: number) => fn(Math.round(x));
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 1 });
  const p1 = (x: number) => `${fn(x * 100, { maximumFractionDigits: 1 })} %`;
  const signed = (x: number, digits = 0) =>
    `${x > 0 ? "+" : x < 0 ? "−" : "±"}${fn(Math.abs(x), { maximumFractionDigits: digits })}`;
  const s = props.settings;
  const sim = props.sim;
  const o = props.other;

  const swap = swapTexts();
  const tl = targetLabeler();
  const windowName = (k: SimWindow["kind"]) =>
    k === "fortress" ? t("calc.swap.fortress@@Fortress Warfare") : tl.status[k];
  const armName = (k: ArmKey) => sim?.armNames?.[k] || swap.arm(k);

  const sourceName = (k: keyof SourceSplit) =>
    k === "weapon"
      ? t("calc.weapon@@Weapon")
      : k === "keyword"
        ? props.keywordName || t("calc.keyword@@Keyword")
        : k === "dot"
          ? t("calc.sim.dot@@Damage over time")
          : t("calc.sim.extra@@Extra triggers");

  const statusLabel = (x: SimStatus) =>
    x === "simulated"
      ? t("calc.sim.st.simulated@@Simulated")
      : x === "partial"
        ? t("calc.sim.st.partial@@Partly simulated")
        : x === "average"
          ? t("calc.sim.st.average@@Average")
          : t("calc.sim.st.missing@@Not modelled");
  const statusClass = (x: SimStatus) =>
    x === "simulated"
      ? "bg-emerald-500/10 text-emerald-300"
      : x === "partial"
        ? "bg-amber-500/10 text-amber-300"
        : x === "average"
          ? "bg-sky-500/10 text-sky-300"
          : "bg-muted text-muted-foreground";

  /** A note of the effect list: what the simulation does not run. */
  const note = (n: string) => {
    if (n === "kill")
      return t("calc.sim.note.kill@@kills (the target does not die)");
    if (n === "state")
      return t("calc.sim.note.state@@character states (aiming, airborne …)");
    if (n === "chance")
      return t(
        "calc.sim.note.chance@@trigger: chance per shot of the average model",
      );
    if (n === "off") return t("calc.sim.note.off@@switched off");
    if (n === "assume")
      return t(
        "calc.sim.note.assume@@assumes full health, stamina and sanity, no shield",
      );
    if (n === "NodeAttack" || n === "NodeAttackBox" || n === "NodeBreakHitInfo")
      return t("calc.sim.note.attack@@own damage of the effect");
    if (n.startsWith("keyword effect"))
      return t("calc.sim.note.keywordEffect@@extra keyword effect");
    if (n === "NodeBuffCreateTrap")
      return t("calc.sim.note.trap@@areas and traps");
    if (n.startsWith("NodeWeaponEffect"))
      return t(
        "calc.sim.note.damageType@@weapon hits with another damage type",
      );
    if (n === "NodeCreateEngineBall")
      return t("calc.sim.note.orb@@orbs to pick up");
    if (n.startsWith("checker:")) {
      const name = n.slice(8);
      return t("calc.sim.note.checker@@condition {{name}}", { name: name });
    }
    return n;
  };
  const notes = (list: string[]) => {
    const out: string[] = [];
    for (const n of list) {
      const x = note(n);
      if (!out.includes(x)) out.push(x);
    }
    return out.join(", ");
  };

  // values for the texts (simple variables for the translations)
  const runs = sim?.runs ?? 0;
  const shots = sim ? n0(sim.shots) : "";
  const procs = sim ? n1(sim.procs) : "";
  const extra = sim ? n1(sim.extraHits) : "";
  const reloads = sim ? n0(sim.reloads) : "";
  const secs = sim ? n0(sim.settings.duration) : "";
  const missingList = sim ? notes(sim.missing) : "";

  // ---- chart
  const W = 320;
  const H = 120;
  const line = sim ? sim.timeline : [];
  const totals = line.map((b) => SOURCES.reduce((a, k) => a + b[k], 0));
  // single spikes (e.g. the last bullet of a magazine) would flatten the rest: the scale ends
  // at 3 × the mean (at least the 90th percentile); higher bars are cut and marked
  const sorted = [...totals].sort((a, b) => a - b);
  const p90 = sorted.length ? sorted[Math.floor(sorted.length * 0.9)] : 0;
  const peak = Math.max(1, ...totals);
  const scale = Math.min(
    peak,
    Math.max(p90, 3 * Math.max(props.averageDps, sim?.dps ?? 0), 1),
  );
  const top = Math.max(scale, props.averageDps, sim?.dps ?? 0) * 1.08;
  const bw = line.length ? W / line.length : W;
  const peakText = n0(peak);
  const y = (v: number) => Math.max(0, H - (v / top) * H);
  // plan strip: x of a time, windows by kind, switches that ended buffs
  const sx = (time: number) =>
    sim
      ? (Math.min(sim.settings.duration, Math.max(0, time)) /
          sim.settings.duration) *
        W
      : 0;
  const windowKinds = sim
    ? [...new Set(sim.windows.map((x) => x.kind))]
    : ([] as SimWindow["kind"][]);
  const resetText = (r: { id: number; before: number; after: number }[]) =>
    r
      .map(
        (x) =>
          `${sim?.buffNames?.[x.id] ?? x.id} ${n1(x.before)} → ${n1(x.after)}`,
      )
      .join(", ");
  const resetSwaps = sim ? sim.swaps.filter((x) => x.reset.length > 0) : [];
  const resetCount = resetSwaps.length;
  const baseDps = sim?.plan ? n0(sim.plan.baselineDps) : "";
  const gain =
    sim?.plan && sim.plan.baselineDps > 0
      ? (sim.dps / sim.plan.baselineDps - 1) * 100
      : 0;
  const gainText = `${signed(gain, 1)} %`;
  const preText = sim ? n0(sim.preFight) : "";

  const field = (
    label: string,
    key: "duration" | "hitRate" | "weakspotRate" | "runs",
    unit: string,
    placeholder = "",
  ) => (
    <label class="flex flex-col gap-1 text-xs">
      <span class="text-muted-foreground">{label}</span>
      <span class="flex items-center gap-1">
        <input
          class={cn(fieldClass, "w-full min-w-0 tabular-nums")}
          inputMode="decimal"
          value={s[key]}
          placeholder={placeholder}
          onInput$={(_, el) => (s[key] = el.value)}
        />
        <span class="text-muted-foreground w-4 shrink-0">{unit}</span>
      </span>
    </label>
  );

  return (
    <div class="flex flex-col gap-3">
      {/* the numbers dim while a new result is calculated (see STALE_DIM) */}
      <div class={cn("flex flex-col gap-3", STALE_DIM)}>
        {/* DPS */}
        <div class="grid grid-cols-2 gap-2">
          <div class="bg-background rounded-md border px-3 py-2">
            <div class="text-muted-foreground flex items-center gap-1.5 text-xs">
              {t("calc.sim.dps@@Simulated DPS")}
              <Hint
                text={t(
                  "calc.sim.dpsHint@@Damage of the whole fight divided by its duration: magazines, reloads and all effects of the logic trees over time.",
                )}
              />
            </div>
            <div class="text-primary text-[1.7rem] leading-9 font-semibold tracking-tight tabular-nums">
              {sim ? n0(sim.dps) : "…"}
            </div>
            {sim && o && (
              <div
                title={`${t("calc.cmp.valueB@@Build B:")} ${n0(o.dps)}`}
                class={cn(
                  "text-xs tabular-nums",
                  Math.round(sim.dps) === Math.round(o.dps)
                    ? "text-muted-foreground"
                    : sim.dps > o.dps
                      ? "text-emerald-400"
                      : "text-red-400",
                )}
              >
                {Math.round(sim.dps) === Math.round(o.dps)
                  ? t("calc.cmp.same@@same as B")
                  : `${signed(sim.dps - o.dps)}${o.dps ? ` · ${signed(((sim.dps - o.dps) / o.dps) * 100, 1)} %` : ""}`}
              </div>
            )}
            {sim && sim.runs > 1 && (
              <div class="text-muted-foreground text-[11px] tabular-nums">
                ± {n0(sim.dpsStd)} · {n0(sim.dpsMin)}–{n0(sim.dpsMax)} ·{" "}
                {t("calc.sim.runsN@@{{runs}} runs", { runs: runs })}
              </div>
            )}
          </div>
          <div class="bg-background rounded-md border px-3 py-2">
            <div class="text-muted-foreground flex items-center gap-1.5 text-xs">
              {t("calc.sim.totalDamage@@Total damage")}
              <Hint
                text={t(
                  "calc.sim.totalHint@@Damage of the whole fight (all sources), in the duration of the simulation settings.",
                )}
              />
            </div>
            <div class="text-[1.7rem] leading-9 font-semibold tracking-tight tabular-nums">
              {sim ? n0(sim.total) : "…"}
            </div>
            {sim && o && Math.round(sim.total) !== Math.round(o.total) && (
              <div
                title={`${t("calc.cmp.valueB@@Build B:")} ${n0(o.total)}`}
                class={cn(
                  "text-xs tabular-nums",
                  sim.total > o.total ? "text-emerald-400" : "text-red-400",
                )}
              >
                {`${signed(sim.total - o.total)}${o.total ? ` · ${signed(((sim.total - o.total) / o.total) * 100, 1)} %` : ""}`}
              </div>
            )}
            {sim && (
              <div class="text-muted-foreground text-[11px] tabular-nums">
                {t("calc.sim.inSeconds@@in {{secs}} s", { secs: secs })}
              </div>
            )}
          </div>
        </div>

        {/* chart: DPS per second */}
        {sim && (
          <div>
            <div class="text-muted-foreground flex items-baseline justify-between pb-1 text-[11px] tabular-nums">
              <span>{t("calc.sim.chart@@DPS over time")}</span>
              <span>
                {peak > top
                  ? t("calc.sim.peak@@highest {{peakText}}", {
                      peakText: peakText,
                    })
                  : n0(top / 1.08)}
              </span>
            </div>
            <svg
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              class="bg-background h-32 w-full rounded-md border"
              role="img"
              aria-label={t("calc.sim.chart@@DPS over time")}
            >
              {line.map((b, i) => {
                let acc = 0;
                return (
                  <g key={i}>
                    <title>{`${i}–${i + 1} s: ${n0(totals[i])} DPS`}</title>
                    {SOURCES.map((k) => {
                      const v = b[k];
                      if (!(v > 0)) return null;
                      const y0 = y(acc + v);
                      const h = y(acc) - y0;
                      acc += v;
                      return (
                        <rect
                          key={k}
                          x={i * bw + bw * 0.08}
                          y={y0}
                          width={bw * 0.84}
                          height={h}
                          class={COLOUR[k].split(" ")[0]}
                        />
                      );
                    })}
                    {totals[i] > top && (
                      <rect
                        x={i * bw}
                        y={0}
                        width={bw}
                        height={3}
                        class="fill-foreground"
                      />
                    )}
                  </g>
                );
              })}
              <line
                x1={0}
                x2={W}
                y1={y(sim.dps)}
                y2={y(sim.dps)}
                class="stroke-foreground"
                stroke-width={1}
                vector-effect="non-scaling-stroke"
              />
              <line
                x1={0}
                x2={W}
                y1={y(props.averageDps)}
                y2={y(props.averageDps)}
                class="stroke-amber-300"
                stroke-width={1}
                stroke-dasharray="4 3"
                vector-effect="non-scaling-stroke"
              />
            </svg>
            <div class="text-muted-foreground flex items-center justify-between pt-1 text-[11px] tabular-nums">
              <span>0 s</span>
              <span class="flex items-center gap-3">
                <span class="flex items-center gap-1">
                  <span class="bg-foreground inline-block h-px w-3" />
                  {t("calc.sim.mean@@mean")}
                </span>
                <span class="flex items-center gap-1">
                  <span class="inline-block w-3 border-t border-dashed border-amber-300" />
                  {t("calc.sim.avgLine2@@without special mechanics")}
                </span>
              </span>
              <span>{n0(sim.settings.duration)} s</span>
            </div>
          </div>
        )}

        {/* plan of the weapon switches: weapon in hand, switches, statuses and Fortress Warfare */}
        {sim?.plan && (
          <div class="flex flex-col gap-1">
            <div class="text-muted-foreground text-[11px]">
              {t("calc.swap.timeline@@Weapons and switches")}
            </div>
            <svg
              viewBox={`0 0 ${W} ${12 + 8 * windowKinds.length}`}
              preserveAspectRatio="none"
              class="bg-background w-full rounded-md border"
              style={{ height: `${14 + 9 * windowKinds.length}px` }}
              role="img"
              aria-label={t("calc.swap.timeline@@Weapons and switches")}
            >
              {sim.segments
                .filter((x) => x.to > 0)
                .map((x, i) => (
                  <rect
                    key={`seg${i}`}
                    x={sx(Math.max(0, x.from))}
                    y={1}
                    width={Math.max(0.3, sx(x.to) - sx(Math.max(0, x.from)))}
                    height={8}
                    class={ARM_COLOUR[x.arm].split(" ")[0]}
                  >
                    <title>{`${n1(Math.max(0, x.from))}–${n1(x.to)} s: ${x.arm === "switch" ? swap.arm("switch") : armName(x.arm)}`}</title>
                  </rect>
                ))}
              {sim.swaps
                .filter((x) => x.reset.length > 0 && x.at >= 0)
                .map((x, i) => (
                  <circle
                    key={`reset${i}`}
                    cx={sx(x.at)}
                    cy={5}
                    r={2.2}
                    class="fill-zinc-100 stroke-zinc-900"
                  >
                    <title>{resetText(x.reset)}</title>
                  </circle>
                ))}
              {windowKinds.map((k, row) =>
                sim.windows
                  .filter((w) => w.kind === k)
                  .map((w, i) => (
                    <rect
                      key={`${k}${i}`}
                      x={sx(w.from)}
                      y={12 + row * 8}
                      width={Math.max(0.3, sx(w.to) - sx(w.from))}
                      height={6}
                      class={WINDOW_COLOUR[k].split(" ")[0]}
                    >
                      <title>{`${windowName(k)}: ${n1(w.from)}–${n1(w.to)} s`}</title>
                    </rect>
                  )),
              )}
            </svg>
            {
              <div class="text-muted-foreground flex flex-wrap items-center gap-x-3 text-[11px]">
                {ARMS.filter((k) =>
                  sim.segments.some((x) => x.arm === k && x.to > 0),
                ).map((k) => (
                  <span key={k} class="flex items-center gap-1">
                    <span
                      class={cn(
                        "inline-block h-1.5 w-3 rounded-xs",
                        ARM_COLOUR[k].split(" ")[1],
                      )}
                    />
                    {armName(k)}
                  </span>
                ))}
                {windowKinds.map((k) => (
                  <span key={k} class="flex items-center gap-1">
                    <span
                      class={cn(
                        "inline-block h-1.5 w-3 rounded-xs",
                        WINDOW_COLOUR[k].split(" ")[1],
                      )}
                    />
                    {windowName(k)}
                  </span>
                ))}
                {sim.swaps.some((x) => x.reset.length > 0) && (
                  <span class="flex items-center gap-1">
                    <span class="inline-block size-2 rounded-full bg-zinc-100" />
                    {t("calc.swap.resetLegend@@switch ends buffs")}
                  </span>
                )}
              </div>
            }
            <table class="mt-1 w-full text-xs tabular-nums">
              <thead>
                <tr class="text-muted-foreground">
                  <th class="text-left font-normal">
                    {t("calc.swap.byWeapon@@By weapon")}
                  </th>
                  <th class="w-12 text-right font-normal" />
                  <th class="w-20 text-right font-normal">DPS</th>
                  {o?.plan && <th class="w-16 text-right font-normal">B</th>}
                </tr>
              </thead>
              <tbody>
                {ARMS.filter(
                  (k) =>
                    sim.byWeapon[k] > 0 || (k !== "melee" && sim.armNames?.[k]),
                ).map((k) => (
                  <tr key={k}>
                    <td class="py-0.5">
                      <span
                        class={cn(
                          "mr-1.5 inline-block size-2 rounded-xs",
                          ARM_COLOUR[k].split(" ")[1],
                        )}
                      />
                      {armName(k)}
                    </td>
                    <td class="text-muted-foreground text-right">
                      {sim.total > 0 ? p1(sim.byWeapon[k] / sim.total) : ""}
                    </td>
                    <td class="text-right font-medium">
                      {n0(sim.byWeapon[k] / sim.settings.duration)}
                    </td>
                    {o?.plan && (
                      <td class="text-muted-foreground text-right">
                        {n0((o.byWeapon?.[k] ?? 0) / o.settings.duration)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <p class="text-muted-foreground text-[11px] text-pretty tabular-nums">
              {t(
                "calc.swap.gain@@Only the main weapon: {{base}} DPS. The plan: {{gain}}.",
                { base: baseDps, gain: gainText },
              )}
              {sim.preFight > 0 &&
                " " +
                  t(
                    "calc.swap.preFight@@Melee damage before the fight (not in the DPS): {{pre}}.",
                    { pre: preText },
                  )}
            </p>
            {resetSwaps.length > 0 && (
              <details class="group">
                <summary class={summaryClass}>
                  <LuChevronRight class="size-3.5 transition-transform group-open:rotate-90" />
                  {t(
                    "calc.swap.resets@@{{count}} switches end buffs of the weapon",
                    { count: resetCount },
                  )}
                </summary>
                <ul class="text-muted-foreground flex flex-col gap-0.5 pb-1 text-[11px]">
                  {resetSwaps.map((x, i) => (
                    <li key={i} class="tabular-nums">
                      {`${n1(x.at)} s · ${armName(x.from)} → ${armName(x.to)}: ${resetText(x.reset)}`}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        {/* damage by source */}
        {sim && (
          <table class="w-full text-xs tabular-nums">
            <thead>
              <tr class="text-muted-foreground">
                <th class="text-left font-normal">{t("calc.split@@Share")}</th>
                <th class="w-12 text-right font-normal" />
                <th class="w-20 text-right font-normal">DPS</th>
                {o && <th class="w-16 text-right font-normal">B</th>}
              </tr>
            </thead>
            <tbody>
              {SOURCES.filter(
                (k) => sim.split[k] > 0 || (o?.split[k] ?? 0) > 0,
              ).map((k) => (
                <tr key={k}>
                  <td class="py-0.5">
                    <span
                      class={cn(
                        "mr-1.5 inline-block size-2 rounded-xs",
                        COLOUR[k].split(" ")[1],
                      )}
                    />
                    {sourceName(k)}
                  </td>
                  <td class="text-muted-foreground text-right">
                    {sim.total > 0 ? p1(sim.split[k] / sim.total) : ""}
                  </td>
                  <td class="text-right font-medium">
                    {n0(sim.split[k] / sim.settings.duration)}
                  </td>
                  {o && (
                    <td class="text-muted-foreground text-right">
                      {n0(o.split[k] / o.settings.duration)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {sim && (
          <p class="text-muted-foreground text-[11px] tabular-nums">
            {t(
              "calc.sim.counts@@{{shots}} shots, {{procs}} keyword triggers, {{extra}} extra hits, {{reloads}} reloads in {{secs}} s.",
              {
                shots: shots,
                procs: procs,
                extra: extra,
                reloads: reloads,
                secs: secs,
              },
            )}
          </p>
        )}

        {/* stacks over time */}
        {sim && sim.stacks.some((x) => x.max > 0) && (
          <div class="flex flex-col gap-1.5">
            <h3 class="text-xs font-semibold tracking-wide uppercase">
              {t("calc.sim.stacks@@Stacks over time")}
            </h3>
            {sim.stacks
              .filter((x) => x.max > 0)
              .map((x) => {
                const m = Math.max(1, x.max);
                const pts = x.values
                  .map(
                    (v, i) =>
                      `${((i + 0.5) / x.values.length) * W},${36 - (v / m) * 32}`,
                  )
                  .join(" ");
                const mean =
                  x.values.reduce((a, v) => a + v, 0) /
                  Math.max(1, x.values.length);
                return (
                  <div key={x.key} class="flex items-center gap-2 text-xs">
                    <span
                      class="w-28 shrink-0 truncate"
                      title={sim.trackNames[x.key] ?? x.key}
                    >
                      {sim.trackNames[x.key] ?? x.key}
                    </span>
                    <svg
                      viewBox={`0 0 ${W} 40`}
                      preserveAspectRatio="none"
                      class="bg-background h-8 min-w-0 flex-1 rounded-sm border"
                    >
                      <polyline
                        points={pts}
                        fill="none"
                        class="stroke-sky-400"
                        stroke-width={1.5}
                        vector-effect="non-scaling-stroke"
                      />
                    </svg>
                    <span
                      class="text-muted-foreground w-20 shrink-0 text-right tabular-nums"
                      title={t(
                        "calc.sim.stackHint@@mean / highest value per second",
                      )}
                    >
                      ⌀ {n1(mean)} / {n1(x.max)}
                    </span>
                  </div>
                );
              })}
          </div>
        )}

        {/* effects */}
        {sim && sim.effects.length > 0 && (
          <div class="flex flex-col gap-1">
            <h3 class="text-xs font-semibold tracking-wide uppercase">
              {t("calc.sim.effects@@Effects in the simulation")}
            </h3>
            <ul class="flex flex-col gap-1 text-xs">
              {sim.effects.map((e, i) => {
                const list = notes(e.notes);
                return (
                  <li key={i} class="flex flex-col gap-0.5">
                    <span class="flex items-center justify-between gap-2">
                      <span class="truncate" title={e.name}>
                        {e.arm && (
                          <span class="text-muted-foreground">
                            {swap.arm(e.arm)} ·{" "}
                          </span>
                        )}
                        {e.name}
                      </span>
                      <span
                        class={cn(
                          "inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[11px] font-medium whitespace-nowrap",
                          statusClass(e.status),
                        )}
                      >
                        {statusLabel(e.status)}
                      </span>
                    </span>
                    {e.notes.length > 0 && (
                      <span class="text-muted-foreground text-[11px] text-pretty">
                        {e.status === "average"
                          ? t(
                              "calc.sim.averageBecause@@Average values, because: {{list}}",
                              { list: list },
                            )
                          : t("calc.sim.limits@@Limits: {{list}}", {
                              list: list,
                            })}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            {sim.missing.length > 0 && (
              <p class="text-muted-foreground text-[11px] text-pretty">
                {t("calc.sim.missing@@Reached but not run: {{missingList}}", {
                  missingList: missingList,
                })}
              </p>
            )}
          </div>
        )}
      </div>

      {/* settings */}
      <details class="group border-t">
        <summary class={summaryClass}>
          <LuChevronRight class="size-3.5 transition-transform group-open:rotate-90" />
          {t("calc.sim.settings@@Simulation settings")}
        </summary>
        <div class="grid grid-cols-2 gap-2 pb-2">
          {field(t("calc.sim.duration@@Duration"), "duration", "s", "60")}
          {field(t("calc.sim.hitRate@@Hit rate"), "hitRate", "%", "100")}
          {field(
            t("calc.sim.weakspotRate@@Weakspot hits"),
            "weakspotRate",
            "%",
            props.weakspotDefault || "0",
          )}
          <label class="flex flex-col gap-1 text-xs">
            <span class="text-muted-foreground">
              {t("calc.sim.mode@@Mode")}
            </span>
            <select
              class={cn(fieldClass, "text-foreground w-full")}
              value={s.mode}
              onChange$={(_, el) =>
                (s.mode = el.value === "random" ? "random" : "expected")
              }
            >
              <option value="expected" selected={s.mode === "expected"}>
                {t("calc.sim.expected@@Expected values")}
              </option>
              <option value="random" selected={s.mode === "random"}>
                {t("calc.sim.random@@Random (Monte Carlo)")}
              </option>
            </select>
          </label>
          {s.mode === "random" &&
            field(t("calc.sim.runs@@Runs"), "runs", "", "50")}
        </div>
        <p class="text-muted-foreground pb-2 text-[11px] text-pretty">
          {t(
            "calc.sim.modelHint@@The simulation fires shot by shot and runs the logic trees of the weapon trait, the mods and the armor (stacks, durations, last bullet, reloads, counters, cooldowns). Expected values: chances are spread evenly, the damage of a hit is its average; the result is the same every time. Random: every shot is drawn, several runs give the mean and the spread. Keyword damage comes from the average model. Not verified in the game.",
          )}
        </p>
      </details>
    </div>
  );
});
