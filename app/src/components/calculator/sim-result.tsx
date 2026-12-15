import {
  component$,
  useSignal,
  useVisibleTask$,
  type QRL,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuChevronRight, LuPlay } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import type { SimSettingsState } from "../../lib/builds";
import type { ArmKey, SimWindow, SourceSplit } from "../../lib/simulation";
import { Hint } from "../common/hint";
import { STALE_DIM } from "./calc-status";
import { chartAxis, highestBars, type ChartScale } from "./sim-chart";
import { fieldClass } from "./effect-controls";
import type { SimStatus, SimView } from "./sim-calc";
import { swapTexts } from "./swap-texts";
import { bucketLabeler } from "./bucket-labels";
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
  deviation: "fill-pink-300 bg-pink-300",
  kill: "fill-lime-400 bg-lime-400",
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
  /** Open the replay of the simulated fight (missing: no button). */
  onReplay$?: QRL<() => void>;
}

const SOURCES: (keyof SourceSplit)[] = [
  "weapon",
  "keyword",
  "dot",
  "extra",
  "tree",
  "deviation",
  "skill",
];

/** Colours of the sources (bar, legend). */
const COLOUR: Record<keyof SourceSplit, string> = {
  weapon: "fill-primary bg-primary",
  keyword: "fill-sky-400 bg-sky-400",
  dot: "fill-rose-400 bg-rose-400",
  extra: "fill-violet-400 bg-violet-400",
  tree: "fill-amber-300 bg-amber-300",
  deviation: "fill-teal-400 bg-teal-400",
  skill: "fill-pink-400 bg-pink-400",
};

/** localStorage key of the chart scale (a setting of the page, not of the build). */
const SCALE_KEY = "oh-chart-scale-v1";

const summaryClass =
  "text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-1.5 py-2 text-xs font-medium select-none";

/**
 * The combat simulation in the result panel: DPS, DPS over time (own SVG chart), damage by
 * source, stacks over time, the settings and which effects are simulated.
 */
export const SimResult = component$<SimResultProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  // chart scale: up to the real peak, or bent above the knee; kept in the browser
  const scaleMode = useSignal<ChartScale>("linear");
  // eslint-disable-next-line qwik/no-use-visible-task -- localStorage is browser-only
  useVisibleTask$(() => {
    try {
      if (localStorage.getItem(SCALE_KEY) === "compress")
        scaleMode.value = "compress";
    } catch {
      /* no storage: the default scale */
    }
  });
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
    k === "fortress"
      ? t("calc.swap.fortress@@Fortress Warfare")
      : k === "deviation"
        ? t("calc.sim.skillBuff@@Buff of a deviation skill")
        : k === "kill"
          ? t("calc.kill.buff@@Buff of a kill")
          : tl.status[k];
  const armName = (k: ArmKey) => sim?.armNames?.[k] || swap.arm(k);

  const sourceName = (k: keyof SourceSplit) =>
    k === "weapon"
      ? t("calc.weapon@@Weapon")
      : k === "keyword"
        ? props.keywordName || t("calc.keyword@@Keyword")
        : k === "dot"
          ? t("calc.sim.dot@@Damage over time")
          : k === "deviation"
            ? t("calc.sim.deviation@@Combat deviation")
            : k === "skill"
              ? t("calc.sim.skill@@Deviation skills")
              : k === "tree"
                ? t("calc.sim.tree@@Effect hits")
                : t("calc.sim.extra@@Extra triggers");

  const statusLabel = (x: SimStatus) =>
    x === "simulated"
      ? t("calc.sim.st.simulated@@Simulated")
      : x === "partial"
        ? t("calc.sim.st.partial@@Partly simulated")
        : x === "average"
          ? t("calc.sim.st.average@@Average")
          : x === "scenario"
            ? t("calc.sim.st.scenario@@Set by the scenario")
            : t("calc.sim.st.missing@@Not modelled");
  const statusClass = (x: SimStatus) =>
    x === "simulated"
      ? "bg-emerald-500/10 text-emerald-300"
      : x === "partial"
        ? "bg-amber-500/10 text-amber-300"
        : x === "average"
          ? "bg-sky-500/10 text-sky-300"
          : x === "scenario"
            ? "bg-indigo-500/10 text-indigo-300"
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
  const reloadTime = sim
    ? fn(sim.reloadSeconds ?? 0, { maximumFractionDigits: 2 })
    : "";
  const secs = sim
    ? sim.kill?.ends
      ? n1(sim.settings.duration)
      : n0(sim.settings.duration)
    : "";
  // the enemy of the target (lib/enemies.ts): time to kill, HP left, the phases
  const kill = sim?.kill ?? null;
  const killAt = kill && kill.at !== null ? n1(kill.at) : "";
  const killHp = kill ? n0(kill.hp) : "";
  const killLeft = kill ? `${n1(kill.left * 100)} %` : "";
  const killLimit = sim ? n0(sim.settings.duration) : "";
  const killImmune = kill ? n1(kill.immune) : "";
  const killLost = kill ? n0(kill.lost) : "";
  const killPhases = kill ? kill.phases.length : 0;
  const killB = o?.kill?.at ?? null;
  const killBText = killB !== null ? n1(killB) : "";
  const killed = kill ? kill.killed : 0;
  const missingList = sim ? notes(sim.missing) : "";

  // ---- chart
  const W = 320;
  const H = 120;
  const line = sim ? sim.timeline : [];
  const totals = line.map((b) => SOURCES.reduce((a, k) => a + (b[k] ?? 0), 0));
  // the scale goes to the real peak (equal heights are equal values); the other scale bends
  // everything above the knee with a logarithm and writes the value on the highest bars
  const mean = Math.max(props.averageDps, sim?.dps ?? 0);
  const axis = chartAxis(totals, mean, scaleMode.value);
  const compressed = axis.scale === "compress";
  const peakText = n0(Math.max(0, ...totals));
  const kneeText = n0(axis.knee);
  const bw = line.length ? W / line.length : W;
  const y = (v: number) => H - axis.frac(v) * H;
  const labelBars = compressed
    ? highestBars(
        totals,
        axis.knee,
        6,
        Math.max(2, Math.ceil(line.length * 0.12)),
      )
    : [];
  const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
  const chartSources = SOURCES.filter((k) => (sim?.split[k] ?? 0) > 0);
  const devHits = sim ? n1(sim.deviationHits ?? 0) : "";
  // hits of a trigger
  const hits = sim?.procHits ?? null;
  const capText =
    hits && hits.cap > 0 && hits.uncapped > hits.cap ? n0(hits.cap) : "";
  const uncappedText = hits ? n0(hits.uncapped) : "";
  const hitsBase = hits ? n0(hits.base) : "";
  const hitsTop = hits ? n0(hits.hits) : "";
  // plan strip: x of a time, windows by kind, switches that ended buffs
  const sx = (time: number) =>
    sim
      ? (Math.min(sim.settings.duration, Math.max(0, time)) /
          sim.settings.duration) *
        W
      : 0;
  const windowKinds = sim
    ? [...new Set(sim.windows.map((x) => x.kind))].filter(
        (k) => k !== "deviation" && k !== "kill",
      )
    : ([] as SimWindow["kind"][]);
  // kills of the melee kill cycle: the kills, a row per buff that they cast (the longest first)
  const bl = bucketLabeler();
  const killBuffs = sim
    ? [...(sim.killBuffs ?? [])].sort((a, b) => b.uptime - a.uptime)
    : [];
  const killLabel = (id: number) => {
    const info = sim?.killInfo?.[id];
    if (!info) return sim?.buffNames?.[id] ?? String(id);
    const fx = info.effects
      .map(
        (e) =>
          `${bl(e.bucket === "psiPct" ? "psiIntensity" : e.bucket)} ${signed(e.value * 100, 1)} %`,
      )
      .join(", ");
    return fx ? `${info.name}: ${fx}` : info.name;
  };
  const kills = sim?.kills ?? [];
  const killCount = kills.filter((k) => k.at >= 0).length;
  const preKillCount = kills.length - killCount;
  const stripRows = windowKinds.length + killBuffs.length;
  // casts of the deviation skills and the windows of their buffs
  const casts = sim?.casts ?? [];
  const skillWindows = sim
    ? sim.windows.filter((w) => w.kind === "deviation")
    : [];
  const battleName = t("calc.sim.battleSkill@@Battle skill");
  const ultimateName = t("calc.sim.ultimate@@Ultimate");
  const timingName = (x: string) =>
    x === "lastBullet"
      ? t("calc.sim.timing.lastBullet@@before the last bullet")
      : x === "reload"
        ? t("calc.sim.timing.reload@@at a reload")
        : t("calc.sim.timing.ready@@as soon as ready");
  const skillPlanText = sim?.skillPlan
    ? sim.skillPlan.timings
        .map(
          (tm, i) =>
            `${sim.skillPlan?.kinds[i] === "ultimate" ? ultimateName : battleName}: ${timingName(tm)}`,
        )
        .join(" · ")
    : "";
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
    key: "duration" | "weakspotRate" | "runs",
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
            <div
              data-testid="sim-total"
              class="text-[1.7rem] leading-9 font-semibold tracking-tight tabular-nums"
            >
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

        {/* the enemy: time to kill */}
        {sim && kill && (
          <div
            class="bg-background rounded-md border px-3 py-2"
            data-testid="sim-kill"
          >
            <div class="text-muted-foreground flex items-center gap-1.5 text-xs">
              {t("calc.sim.killTime@@Time to kill")}
              <Hint
                text={t(
                  "calc.sim.killHint@@The enemy of the target section has the HP of the game data: the fight takes its HP hit by hit (its immunity phases take none) until the kill. With “The fight ends with the kill” the DPS is the damage up to the kill per second.",
                )}
              />
            </div>
            <div class="flex items-baseline gap-3">
              <div
                class="text-[1.7rem] leading-9 font-semibold tracking-tight tabular-nums"
                data-testid="sim-kill-time"
              >
                {kill.at !== null
                  ? `${killAt} s`
                  : t("calc.sim.notKilled@@not killed")}
              </div>
              {o?.kill && (
                <span
                  class={cn(
                    "text-xs tabular-nums",
                    killB === kill.at
                      ? "text-muted-foreground"
                      : kill.at !== null && (killB === null || kill.at < killB)
                        ? "text-emerald-400"
                        : "text-red-400",
                  )}
                >
                  {killB !== null
                    ? t("calc.sim.killB@@B: {{killBText}} s", {
                        killBText: killBText,
                      })
                    : t("calc.sim.killBNone@@B: not killed")}
                </span>
              )}
            </div>
            <div class="text-muted-foreground text-[11px] tabular-nums">
              {kill.at !== null
                ? t("calc.sim.killHp@@HP {{killHp}}", { killHp: killHp })
                : t(
                    "calc.sim.killLeft@@HP {{killHp}}: {{killLeft}} left after {{killLimit}} s (raise the duration or let the fight end with the kill)",
                    {
                      killHp: killHp,
                      killLeft: killLeft,
                      killLimit: killLimit,
                    },
                  )}
              {killPhases > 0 &&
                ` · ${t("calc.sim.killPhases@@{{killImmune}} s in immunity phases, {{killLost}} damage without effect", { killImmune: killImmune, killLost: killLost })}`}
              {runs > 1 &&
                ` · ${t("calc.sim.killRuns@@killed in {{killed}} of {{runs}} runs", { killed: killed, runs: runs })}`}
            </div>
          </div>
        )}

        {/* chart: DPS per second */}
        {sim && (
          <div>
            <div class="text-muted-foreground flex items-baseline justify-between gap-2 pb-1 text-[11px] tabular-nums">
              <span>{t("calc.sim.chart@@DPS over time")}</span>
              <span class="flex items-center gap-2">
                <span>
                  {t("calc.sim.peak@@highest {{peakText}}", {
                    peakText: peakText,
                  })}
                </span>
                {props.onReplay$ && (
                  <button
                    type="button"
                    data-testid="replay-open"
                    class="border-primary/50 text-primary hover:bg-primary/10 focus-visible:ring-ring flex h-6 items-center gap-1 rounded-sm border px-2 text-xs font-medium focus-visible:ring-1 focus-visible:outline-hidden"
                    title={t(
                      "calc.sim.replayHint@@Watch the simulated fight: shots, hits, triggers and buffs in real time.",
                    )}
                    onClick$={props.onReplay$}
                  >
                    <LuPlay class="size-3" />
                    {t("calc.sim.replay@@Replay")}
                  </button>
                )}
              </span>
            </div>
            <div class="relative">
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
                    </g>
                  );
                })}
                {compressed && (
                  <line
                    x1={0}
                    x2={W}
                    y1={y(axis.knee)}
                    y2={y(axis.knee)}
                    class="stroke-muted-foreground"
                    stroke-width={1}
                    stroke-dasharray="1 3"
                    vector-effect="non-scaling-stroke"
                  />
                )}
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
              {compressed && (
                <span
                  class="text-muted-foreground pointer-events-none absolute right-1 -translate-y-full text-[10px] tabular-nums"
                  style={{ top: pct(1 - axis.frac(axis.knee)) }}
                >
                  {`${kneeText} ▲`}
                </span>
              )}
              {labelBars.map((i) => (
                <span
                  key={`peak${i}`}
                  class="text-foreground pointer-events-none absolute -translate-x-1/2 -translate-y-full text-[10px] font-medium tabular-nums"
                  style={{
                    left: pct(
                      Math.min(0.94, Math.max(0.06, (i + 0.5) / line.length)),
                    ),
                    top: pct(1 - axis.frac(totals[i])),
                  }}
                >
                  {n0(totals[i])}
                </span>
              ))}
            </div>
            <div class="text-muted-foreground flex items-center justify-between pt-1 text-[11px] tabular-nums">
              <span>0 s</span>
              {axis.bends && (
                <span
                  class="bg-muted inline-flex rounded-md p-0.5 whitespace-nowrap"
                  role="group"
                  aria-label={t("calc.sim.scale@@Scale of the chart")}
                >
                  {(["linear", "compress"] as ChartScale[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={scaleMode.value === m}
                      title={
                        m === "linear"
                          ? t(
                              "calc.sim.scaleLinearHint@@The axis goes up to the highest bar. Equal heights are equal values.",
                            )
                          : t(
                              "calc.sim.scaleBentHint@@Bars above the marked line are bent with a logarithm, so high peaks do not flatten the rest. The order of the bars stays; the values of the highest bars are written on them.",
                            )
                      }
                      class={cn(
                        "rounded-sm px-1.5 py-0.5 text-[11px] font-medium",
                        scaleMode.value === m
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                      onClick$={() => {
                        scaleMode.value = m;
                        try {
                          localStorage.setItem(SCALE_KEY, m);
                        } catch {
                          /* no storage */
                        }
                      }}
                    >
                      {m === "linear"
                        ? t("calc.sim.scaleLinear@@Linear")
                        : t("calc.sim.scaleBent@@Bend peaks")}
                    </button>
                  ))}
                </span>
              )}
              <span>{n0(sim.settings.duration)} s</span>
            </div>
            <div class="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-0.5 text-[11px]">
              {chartSources.map((k) => (
                <span key={k} class="flex items-center gap-1">
                  <span
                    class={cn(
                      "inline-block size-2 rounded-xs",
                      COLOUR[k].split(" ")[1],
                    )}
                  />
                  {sourceName(k)}
                </span>
              ))}
              <span class="flex items-center gap-1">
                <span class="bg-foreground inline-block h-px w-3" />
                {t("calc.sim.mean@@mean")}
              </span>
              <span class="flex items-center gap-1">
                <span class="inline-block w-3 border-t border-dashed border-amber-300" />
                {t("calc.sim.avgLine2@@without special mechanics")}
              </span>
            </div>
            {compressed && (
              <p class="text-muted-foreground pt-1 text-[11px] text-pretty">
                {t(
                  "calc.sim.bentAxis@@The axis is not linear above {{kneeText}}: heights there only show the order of the bars. The values of the highest bars are written on them.",
                  { kneeText: kneeText },
                )}
              </p>
            )}
          </div>
        )}

        {/* deviation skills: casts and the windows of their buffs */}
        {sim && casts.length > 0 && (
          <div class="flex flex-col gap-1" data-sim-skills>
            <div class="text-muted-foreground text-[11px]">
              {t("calc.sim.skillTimeline@@Deviation skills")}
            </div>
            <svg
              viewBox={`0 0 ${W} 14`}
              preserveAspectRatio="none"
              class="bg-background w-full rounded-md border"
              style={{ height: "16px" }}
              role="img"
              aria-label={t("calc.sim.skillTimeline@@Deviation skills")}
            >
              {skillWindows.map((w, i) => (
                <rect
                  key={`sw${i}`}
                  x={sx(w.from)}
                  y={8}
                  width={Math.max(0.3, sx(w.to) - sx(w.from))}
                  height={5}
                  class={WINDOW_COLOUR.deviation.split(" ")[0]}
                >
                  <title>{`${windowName("deviation")}: ${n1(w.from)}–${n1(w.to)} s`}</title>
                </rect>
              ))}
              {casts
                .filter((c) => c.at >= 0)
                .map((c, i) => (
                  <rect
                    key={`cast${i}`}
                    x={Math.max(0, sx(c.at) - 1.5)}
                    y={1}
                    width={3}
                    height={6}
                    data-sim-cast={c.kind}
                    class={
                      c.kind === "ultimate" ? "fill-pink-200" : "fill-pink-500"
                    }
                  >
                    <title>{`${c.kind === "ultimate" ? ultimateName : battleName}: ${n1(c.at)} s`}</title>
                  </rect>
                ))}
            </svg>
            <div class="text-muted-foreground flex flex-wrap items-center gap-x-3 text-[11px]">
              <span class="flex items-center gap-1">
                <span class="inline-block h-2 w-1 rounded-xs bg-pink-500" />
                {battleName}
              </span>
              <span class="flex items-center gap-1">
                <span class="inline-block h-2 w-1 rounded-xs bg-pink-200" />
                {ultimateName}
              </span>
              {skillWindows.length > 0 && (
                <span class="flex items-center gap-1">
                  <span class="inline-block h-1.5 w-3 rounded-xs bg-pink-300" />
                  {windowName("deviation")}
                </span>
              )}
            </div>
            {skillPlanText && (
              <p class="text-muted-foreground text-[11px]" data-sim-skill-plan>
                {sim.skillPlan && sim.skillPlan.tried > 0
                  ? t(
                      "calc.sim.skillPlanAuto@@Best timing: {{skillPlanText}}",
                      {
                        skillPlanText: skillPlanText,
                      },
                    )
                  : t("calc.sim.skillPlan@@Timing: {{skillPlanText}}", {
                      skillPlanText: skillPlanText,
                    })}
              </p>
            )}
          </div>
        )}

        {/* plan of the weapon switches: weapon in hand, switches, statuses and Fortress Warfare */}
        {sim?.plan && (
          <div class="flex flex-col gap-1">
            <div class="text-muted-foreground text-[11px]">
              {t("calc.swap.timeline@@Weapons and switches")}
            </div>
            <svg
              viewBox={`0 0 ${W} ${12 + 8 * stripRows}`}
              preserveAspectRatio="none"
              class="bg-background w-full rounded-md border"
              style={{ height: `${14 + 9 * stripRows}px` }}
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
              {kills
                .filter((k) => k.at >= 0)
                .map((k, i) => (
                  <rect
                    key={`kill${i}`}
                    x={Math.max(0, sx(k.at) - 0.6)}
                    y={0}
                    width={1.2}
                    height={10}
                    data-sim-kill={k.heavy ? "heavy" : "light"}
                    class="fill-lime-300"
                  >
                    <title>{`${t("calc.kill.mark@@Kill")}: ${n1(k.at)} s`}</title>
                  </rect>
                ))}
              {killBuffs.map((kb, row) =>
                sim.windows
                  .filter((w) => w.kind === "kill" && w.buff === kb.id)
                  .map((w, i) => (
                    <rect
                      key={`kw${kb.id}-${i}`}
                      x={sx(w.from)}
                      y={12 + (windowKinds.length + row) * 8}
                      width={Math.max(0.3, sx(w.to) - sx(w.from))}
                      height={6}
                      data-sim-kill-window={kb.id}
                      class={WINDOW_COLOUR.kill.split(" ")[0]}
                    >
                      <title>{`${killLabel(kb.id)}: ${n1(w.from)}–${n1(w.to)} s`}</title>
                    </rect>
                  )),
              )}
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
                {killCount > 0 && (
                  <span class="flex items-center gap-1">
                    <span class="inline-block h-2.5 w-0.5 bg-lime-300" />
                    {t("calc.kill.mark@@Kill")}
                  </span>
                )}
                {killBuffs.length > 0 && (
                  <span class="flex items-center gap-1">
                    <span class="inline-block h-1.5 w-3 rounded-xs bg-lime-400" />
                    {t("calc.kill.buff@@Buff of a kill")}
                  </span>
                )}
              </div>
            }
            {kills.length > 0 && (
              <div
                data-sim-kills
                class="text-muted-foreground flex flex-col gap-0.5 text-[11px] text-pretty tabular-nums"
              >
                <span>
                  {t(
                    "calc.kill.summary@@Kills of ice cubes: {{killCount}} in the fight, {{preKillCount}} before it.",
                    { killCount: killCount, preKillCount: preKillCount },
                  )}
                </span>
                {killBuffs.map((kb) => {
                  const label = killLabel(kb.id);
                  const uptime = p1(kb.uptime);
                  return (
                    <span key={kb.id} data-sim-kill-uptime={kb.id}>
                      <span class="mr-1.5 inline-block h-1.5 w-3 rounded-xs bg-lime-400" />
                      {t(
                        "calc.kill.uptime@@{{label}}: active {{uptime}} of the fight.",
                        { label: label, uptime: uptime },
                      )}
                    </span>
                  );
                })}
              </div>
            )}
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
            {(sim.reloadSeconds ?? 0) > 0 &&
              " " +
                t(
                  "calc.sim.reloadTime@@A reload takes {{reloadTime}} s on average (with the Reload Efficiency at its start).",
                  { reloadTime: reloadTime },
                )}
          </p>
        )}
        {sim && (sim.deviationHits ?? 0) > 0 && (
          <p
            class="text-muted-foreground text-[11px] tabular-nums"
            data-sim-deviation-hits
          >
            {t(
              "calc.sim.deviationHits@@Combat deviation: {{devHits}} own hits (one every few seconds: an assumption, see the deviation section).",
              { devHits: devHits },
            )}
          </p>
        )}

        {hits && hits.hits > hits.base && (
          <p class="text-muted-foreground text-[11px] tabular-nums">
            {t(
              "calc.sim.hitsPerTrigger@@Hits per trigger: {{hitsBase}} up to {{hitsTop}}.",
              { hitsBase: hitsBase, hitsTop: hitsTop },
            )}
            {capText &&
              " " +
                t(
                  "calc.sim.partsCapped@@Hit parts per trigger are limited to {{capText}} (otherwise {{uncappedText}}).",
                  { capText: capText, uncappedText: uncappedText },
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
