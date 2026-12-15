import { component$, type QRL, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuPin } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import { Dialog } from "../common/dialog";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import { Button } from "../ui";
import { fieldClass } from "./effect-controls";
import type { BuildEvalSim } from "./sim-calc";
import type { SourceSplit } from "../../lib/simulation";
import { targetLabeler } from "./target-labels";

/** Value of the build on screen in the build selection. */
export const COMPARE_CURRENT = "current";

export interface CompareDialogProps {
  show: Signal<boolean>;
  /** Builds to choose from: the build on screen (COMPARE_CURRENT), the snapshot, saved builds. */
  options: { value: string; label: string }[];
  /** Build A (dialog only; the result panel always compares the build on screen). */
  selA: Signal<string>;
  /** Build B ("" = none); it is also the comparison of the result panel. */
  selB: string;
  onSelectB$: QRL<(value: string) => void>;
  a: BuildEvalSim | null;
  b: BuildEvalSim | null;
  /** Keep a copy of the build on screen as build B. */
  onSnapshot$: QRL<() => void>;
}

type Kind = "number" | "percent" | "decimal";

/** Two builds side by side: the main numbers of A and B and the difference A − B. */
export const CompareDialog = component$<CompareDialogProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const a = props.a?.numbers ?? null;
  const b = props.b?.numbers ?? null;
  const sa = props.a?.sim ?? null;
  const sb = props.b?.sim ?? null;
  /** DPS of a source in a simulation. */
  const simDps = (x: typeof sa, k: keyof SourceSplit) =>
    x ? (x.split[k] ?? 0) / x.settings.duration : undefined;
  /** DPS of a weapon of the loadout (one weapon: all of it is the main weapon). */
  const armDps = (x: typeof sa, k: "main" | "secondary") =>
    x
      ? (x.byWeapon?.[k] ?? (k === "main" ? x.total : 0)) / x.settings.duration
      : undefined;
  /** Kills of the melee kill cycle in the fight (before it: not counted). */
  const killCount = (x: typeof sa) =>
    x ? (x.kills ?? []).filter((k) => k.at >= 0).length : undefined;
  /** Share of the fight with the longest-running buff of the kills (0 without kills). */
  const killUptime = (x: typeof sa) =>
    x ? Math.max(0, ...(x.killBuffs ?? []).map((k) => k.uptime)) : undefined;
  const anyKills = !!(sa?.kills?.length || sb?.kills?.length);
  const killsText = (x: BuildEvalSim) => {
    const count = x.sim?.kills?.length ?? 0;
    return count ? t("calc.cmp.kills@@kills: {{count}}", { count: count }) : "";
  };

  const format = (x: number, kind: Kind) =>
    kind === "percent"
      ? `${fn(x * 100, { maximumFractionDigits: 1 })} %`
      : kind === "decimal"
        ? fn(x, { maximumFractionDigits: 2 })
        : fn(Math.round(x));
  const signed = (x: number, digits: number) =>
    `${x > 0 ? "+" : "−"}${fn(Math.abs(x), { maximumFractionDigits: digits })}`;
  const points = t("calc.cmp.points@@pp");
  const tl = targetLabeler();
  const pctText = (x: number) =>
    `${fn(x * 100, { maximumFractionDigits: 1 })} %`;

  /** One line: values of A and B, difference absolute and in percent, coloured. */
  const row = (
    label: string,
    x: number | undefined,
    y: number | undefined,
    kind: Kind = "number",
    strong = false,
    neutral = false,
  ) => {
    const both = x !== undefined && y !== undefined;
    const d = both ? x - y : 0;
    const same =
      !both ||
      (kind === "number"
        ? Math.round(x) === Math.round(y)
        : Math.abs(d) < 5e-5);
    const colour =
      same || neutral
        ? "text-muted-foreground"
        : d > 0
          ? "text-emerald-400"
          : "text-red-400";
    return (
      <tr class={cn("border-border/60 border-t", strong && "font-semibold")}>
        <td class="text-muted-foreground py-1 pr-3 font-normal">{label}</td>
        <td class="py-1 text-right">
          {x === undefined ? "–" : format(x, kind)}
        </td>
        <td class="py-1 text-right">
          {y === undefined ? "–" : format(y, kind)}
        </td>
        <td class={cn("py-1 text-right", colour)}>
          {!both
            ? ""
            : same
              ? "="
              : kind === "percent"
                ? `${signed(d * 100, 1)} ${points}`
                : signed(d, kind === "decimal" ? 2 : 0)}
        </td>
        <td class={cn("py-1 text-right", colour)}>
          {both && !same && kind !== "percent" && y !== 0
            ? `${signed((d / y) * 100, 1)} %`
            : ""}
        </td>
      </tr>
    );
  };

  const group = (title: string) => (
    <tr>
      <th
        colSpan={5}
        class="pt-4 pb-1 text-left text-xs font-semibold tracking-wide uppercase"
      >
        {title}
      </th>
    </tr>
  );

  const card = (letter: string, e: BuildEvalSim | null, chosen: boolean) => (
    <div class="bg-background flex min-h-20 flex-col gap-1 rounded-md border px-3 py-2 text-xs">
      {e ? (
        <>
          <span
            class={cn(
              "text-sm font-semibold",
              qualityOf(ITEM_QUALITY, e.quality).text,
            )}
          >
            {e.weaponName}
            <span class="text-muted-foreground ml-2 text-xs font-normal tabular-nums">
              T{e.numbers.tier} · ★{e.numbers.star}
              {e.keywordName && ` · ${e.keywordName}`}
            </span>
          </span>
          {(e.sim?.armNames?.secondary || e.sim?.armNames?.melee) && (
            <span class="text-muted-foreground text-pretty">
              <span class="text-foreground">
                {t("calc.cmp.loadout@@Switches")}:
              </span>{" "}
              {[
                e.sim?.armNames?.secondary,
                e.sim?.armNames?.melee,
                killsText(e),
                e.sim?.plan?.mode === "auto"
                  ? t("calc.swap.auto@@Automatic (best)")
                  : t("calc.swap.manual@@Manual"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
          <span class="text-muted-foreground text-pretty">
            <span class="text-foreground">{t("calc.mod.heading@@Mods")}:</span>{" "}
            {e.mods.length ? e.mods.join(", ") : "–"}
          </span>
          <span class="text-muted-foreground text-pretty">
            <span class="text-foreground">{t("armor.heading@@Armor")}:</span>{" "}
            {e.armor.length ? e.armor.join(", ") : "–"}
          </span>
          <span class="text-muted-foreground text-pretty">
            <span class="text-foreground">{t("cradle.heading@@Cradle")}:</span>{" "}
            {e.cradleOff && (
              <span
                class="text-alert mr-1 font-medium"
                data-cradle-off={letter}
              >
                {t("cradle.offShort@@off")}
              </span>
            )}
            <span class={cn(e.cradleOff && "line-through opacity-60")}>
              {e.cradle?.length ? e.cradle.join(", ") : "–"}
            </span>
          </span>
          <span class="text-muted-foreground text-pretty">
            <span class="text-foreground">
              {t("deviation.heading@@Combat deviation")}:
            </span>{" "}
            {e.deviationOff && (
              <span
                class="text-alert mr-1 font-medium"
                data-deviation-off={letter}
              >
                {t("cradle.offShort@@off")}
              </span>
            )}
            <span
              class={cn(e.deviationOff && "line-through opacity-60")}
              data-cmp-deviation={letter}
            >
              {e.deviation || "–"}
            </span>
          </span>
          <span class="text-muted-foreground text-pretty">
            <span class="text-foreground">
              {t("calib.heading@@Calibration")}:
            </span>{" "}
            <span data-cmp-calib={letter}>
              {[
                e.calib || "–",
                e.calib2
                  ? `${t("calc.swap.secondary@@Secondary weapon")}: ${e.calib2}`
                  : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <span class="text-muted-foreground text-pretty">
            <span class="text-foreground">
              {t("ammo.heading@@Ammunition")}:
            </span>{" "}
            <span data-cmp-ammo={letter}>
              {[
                e.ammo || "–",
                e.ammo2
                  ? `${t("calc.swap.secondary@@Secondary weapon")}: ${e.ammo2}`
                  : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <span class="text-muted-foreground text-pretty">
            <span class="text-foreground">
              {t("food.heading@@Food and drinks")}:
            </span>{" "}
            {e.foodOff && (
              <span class="text-alert mr-1 font-medium" data-food-off={letter}>
                {t("cradle.offShort@@off")}
              </span>
            )}
            <span
              class={cn(e.foodOff && "line-through opacity-60")}
              data-cmp-food={letter}
            >
              {e.food?.length ? e.food.join(", ") : "–"}
            </span>
          </span>
          <span class="text-muted-foreground text-pretty">
            <span class="text-foreground">
              {t("calc.target.heading@@Target")}:
            </span>{" "}
            {e.numbers.input.target
              ? tl.summary(e.numbers.input.target, pctText)
              : tl.preset.dummy}
          </span>
        </>
      ) : (
        <span class="text-muted-foreground m-auto text-center text-pretty">
          {chosen
            ? t(
                "calc.cmp.noWeapon@@This build has no weapon: nothing to calculate.",
              )
            : letter === "A"
              ? t("calc.cmp.chooseA@@Choose build A.")
              : t(
                  "calc.cmp.chooseB@@Choose build B, or keep a copy of the build on screen as B.",
                )}
        </span>
      )}
    </div>
  );

  const selectClass = cn(fieldClass, "text-foreground h-8 min-w-0 flex-1");

  return (
    <Dialog
      show={props.show}
      size="lg"
      title={t("calc.cmp.title@@Compare builds")}
      description={t(
        "calc.cmp.hint@@The difference is A − B: green means that A is higher, red that A is lower. Tip: keep the build on screen as B, change one thing, and see what it does.",
      )}
      closeLabel={t("calc.close@@Close")}
    >
      {props.show.value && (
        <div class="flex flex-col gap-3">
          <div class="grid grid-cols-2 gap-3">
            <div class="flex flex-col gap-2">
              <label class="flex items-center gap-2 text-xs">
                <span class="bg-primary text-primary-foreground flex size-6 shrink-0 items-center justify-center rounded-sm font-bold">
                  A
                </span>
                <select
                  class={selectClass}
                  aria-label={t("calc.cmp.buildA@@Build A")}
                  value={props.selA.value}
                  onChange$={(_, el) => (props.selA.value = el.value)}
                >
                  {props.options.map((o) => (
                    <option
                      key={o.value}
                      value={o.value}
                      selected={o.value === props.selA.value}
                    >
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              {card("A", props.a, true)}
            </div>
            <div class="flex flex-col gap-2">
              <div class="flex items-center gap-2 text-xs">
                <span class="flex size-6 shrink-0 items-center justify-center rounded-sm bg-sky-400 font-bold text-zinc-950">
                  B
                </span>
                <select
                  class={selectClass}
                  aria-label={t("calc.cmp.buildB@@Build B")}
                  value={props.selB}
                  onChange$={(_, el) => props.onSelectB$(el.value)}
                >
                  <option value="" selected={!props.selB}>
                    {t("calc.cmp.none@@– no comparison –")}
                  </option>
                  {props.options
                    .filter((o) => o.value !== COMPARE_CURRENT)
                    .map((o) => (
                      <option
                        key={o.value}
                        value={o.value}
                        selected={o.value === props.selB}
                      >
                        {o.label}
                      </option>
                    ))}
                </select>
                <Button
                  size="sm"
                  look="outline"
                  class="h-8 shrink-0 gap-1.5 px-2.5 text-xs"
                  title={t(
                    "calc.cmp.snapshotHint@@Keep a copy of the build on screen as build B. Then change the build and compare.",
                  )}
                  onClick$={() => props.onSnapshot$()}
                >
                  <LuPin class="size-3.5" />
                  {t("calc.cmp.snapshot@@Current build as B")}
                </Button>
              </div>
              {card("B", props.b, !!props.selB)}
            </div>
          </div>

          <table class="w-full text-sm tabular-nums">
            <thead>
              <tr class="text-muted-foreground text-xs">
                <th class="text-left font-normal" />
                <th class="w-28 text-right font-semibold">A</th>
                <th class="w-28 text-right font-semibold">B</th>
                <th class="w-28 text-right font-normal">
                  {t("calc.cmp.diff@@A − B")}
                </th>
                <th class="w-24 text-right font-normal">%</th>
              </tr>
            </thead>
            <tbody>
              {group(t("calc.cmp.simDps@@Damage per second (simulation)"))}
              {row(
                t("calc.sim.dps@@Simulated DPS"),
                sa?.dps,
                sb?.dps,
                "number",
                true,
              )}
              {row(
                t("calc.sim.totalDamage@@Total damage"),
                sa?.total,
                sb?.total,
              )}
              {row(
                t("calc.weapon@@Weapon"),
                simDps(sa, "weapon"),
                simDps(sb, "weapon"),
              )}
              {row(
                t("calc.keyword@@Keyword"),
                simDps(sa, "keyword"),
                simDps(sb, "keyword"),
              )}
              {row(
                t("calc.sim.dot@@Damage over time"),
                simDps(sa, "dot"),
                simDps(sb, "dot"),
              )}
              {row(
                t("calc.sim.extra@@Extra triggers"),
                simDps(sa, "extra"),
                simDps(sb, "extra"),
              )}
              {row(
                t("calc.sim.tree@@Effect hits"),
                simDps(sa, "tree"),
                simDps(sb, "tree"),
              )}
              {row(
                t("calc.sim.deviation@@Combat deviation"),
                simDps(sa, "deviation"),
                simDps(sb, "deviation"),
              )}
              {row(
                t("calc.sim.skill@@Deviation skills"),
                simDps(sa, "skill"),
                simDps(sb, "skill"),
              )}
              {(sa?.plan || sb?.plan) &&
                row(
                  t("calc.swap.main@@Main weapon"),
                  armDps(sa, "main"),
                  armDps(sb, "main"),
                )}
              {(sa?.plan || sb?.plan) &&
                row(
                  t("calc.swap.secondary@@Secondary weapon"),
                  armDps(sa, "secondary"),
                  armDps(sb, "secondary"),
                )}
              {(sa?.plan || sb?.plan) &&
                row(
                  t("calc.cmp.mainOnly@@DPS with only the main weapon"),
                  sa ? (sa.plan?.baselineDps ?? sa.dps) : undefined,
                  sb ? (sb.plan?.baselineDps ?? sb.dps) : undefined,
                )}
              {!!(sa?.preFight || sb?.preFight) &&
                row(
                  t("calc.cmp.preFight@@Melee damage before the fight"),
                  sa?.preFight,
                  sb?.preFight,
                )}
              {anyKills &&
                row(
                  t("calc.cmp.killCount@@Kills in the fight (melee)"),
                  killCount(sa),
                  killCount(sb),
                )}
              {anyKills &&
                row(
                  t("calc.cmp.killUptime@@Uptime of the kill buff"),
                  killUptime(sa),
                  killUptime(sb),
                  "percent",
                )}

              {group(t("calc.avg.heading@@Without special mechanics"))}
              {row(
                t("calc.kw.totalBurst@@Total burst DPS"),
                a?.r.totalBurstDps,
                b?.r.totalBurstDps,
              )}
              {row(
                t("calc.kw.totalSustained@@Total sustained DPS"),
                a?.r.totalSustainedDps,
                b?.r.totalSustainedDps,
                "number",
                true,
              )}
              {row(
                t("calc.cmp.weaponBurst@@Weapon burst DPS"),
                a?.r.burstDps,
                b?.r.burstDps,
              )}
              {row(
                t("calc.cmp.weaponSustained@@Weapon sustained DPS"),
                a?.r.sustainedDps,
                b?.r.sustainedDps,
              )}
              {row(
                t("calc.kw.burstDps@@Keyword DPS (burst)"),
                a ? (a.r.keyword?.burstDps ?? 0) : undefined,
                b ? (b.r.keyword?.burstDps ?? 0) : undefined,
              )}
              {row(
                t("calc.kw.sustainedDps@@Keyword DPS (sustained)"),
                a ? (a.r.keyword?.sustainedDps ?? 0) : undefined,
                b ? (b.r.keyword?.sustainedDps ?? 0) : undefined,
              )}
              {row(
                t("calc.cmp.deviationDps@@Combat deviation DPS"),
                a ? (a.r.deviation?.dps ?? 0) : undefined,
                b ? (b.r.deviation?.dps ?? 0) : undefined,
              )}
              {row(
                t(
                  "calc.cmp.mechanics@@Special mechanics (simulation vs. average)",
                ),
                sa && a && a.r.totalSustainedDps > 0
                  ? sa.dps / a.r.totalSustainedDps - 1
                  : undefined,
                sb && b && b.r.totalSustainedDps > 0
                  ? sb.dps / b.r.totalSustainedDps - 1
                  : undefined,
                "percent",
                false,
                true,
              )}

              {group(t("calc.hits@@Damage per hit"))}
              {row(t("calc.normal@@Normal hit"), a?.r.normal, b?.r.normal)}
              {row(t("calc.crit@@Crit"), a?.r.crit, b?.r.crit)}
              {row(t("calc.weakspot@@Weakspot"), a?.r.weakspot, b?.r.weakspot)}
              {row(
                t("calc.critWeakspot@@Crit + weakspot"),
                a?.r.critWeakspot,
                b?.r.critWeakspot,
              )}
              {row(
                t("calc.average@@Average"),
                a?.r.averageHit,
                b?.r.averageHit,
                "number",
                true,
              )}
              {row(
                t("calc.cmp.averageShot@@Average per shot (all pellets)"),
                a?.r.averageShot,
                b?.r.averageShot,
              )}

              {group(t("calc.magazine@@Magazine"))}
              {row(
                t("calc.magDamage@@Magazine damage"),
                a?.r.magazineDamage,
                b?.r.magazineDamage,
                "number",
                true,
              )}
              {row(t("calc.magSize@@Rounds"), a?.r.magazine, b?.r.magazine)}
              {row(t("calc.cmp.rpm@@Fire rate (RPM)"), a?.r.rpm, b?.r.rpm)}

              {group(t("calc.effHeading@@Values in the calculation"))}
              {row(t("calc.attackStat@@Attack"), a?.eff.attack, b?.eff.attack)}
              {row(
                t("calc.weaponDmg@@Weapon DMG"),
                a?.eff.weaponDmg,
                b?.eff.weaponDmg,
                "percent",
              )}
              {row(
                t("calc.critRate@@Crit rate"),
                a?.eff.critRate,
                b?.eff.critRate,
                "percent",
              )}
              {row(
                t("calc.critDmg@@Crit DMG"),
                a?.eff.critDmg,
                b?.eff.critDmg,
                "percent",
              )}
              {row(
                t("calc.weakspotDmg@@Weakspot DMG"),
                a?.eff.weakspotDmg,
                b?.eff.weakspotDmg,
                "percent",
              )}
              {row(
                t("calc.enemyDmgTarget@@DMG vs this target"),
                a?.eff.enemyDmg,
                b?.eff.enemyDmg,
                "percent",
              )}
              {row(
                t("calc.vsStatusDmg@@DMG vs status (by uptime)"),
                a?.eff.vsStatusDmg,
                b?.eff.vsStatusDmg,
                "percent",
              )}
              {row(
                t("calc.bucket.finalDmg@@Final DMG"),
                a?.eff.finalDmg,
                b?.eff.finalDmg,
                "percent",
              )}
              {row(
                t("calc.vulnerability@@Vulnerability"),
                a?.eff.vulnerability,
                b?.eff.vulnerability,
                "percent",
              )}
              {row(t("calc.kw.psi@@Psi Intensity"), a?.eff.psi, b?.eff.psi)}
              {row(
                t("calc.kw.statusDmg@@Status DMG"),
                a?.eff.statusDmg,
                b?.eff.statusDmg,
                "percent",
              )}
              {row(
                t("calc.kw.elementalDmg@@Elemental DMG"),
                a?.eff.elementalDmg,
                b?.eff.elementalDmg,
                "percent",
              )}
              {row(
                t("calc.kw.keywordDmg@@Keyword DMG"),
                a?.eff.keywordDmg,
                b?.eff.keywordDmg,
                "percent",
              )}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
});
