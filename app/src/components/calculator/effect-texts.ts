/**
 * Texts of the effect rows shared by the mod, armor and cradle panels: the course of an effect
 * ("−1 % / −2.5 % every 1 s, 6×, to +4 % / +10 %"), the stack decay of a buff, the activity of
 * a simulated effect in the last run and the mark of an additional effect.
 */
import { inlineTranslate } from "qwik-speak";
import type { AttrEffect } from "../../lib/buff-effects";
import { courseSummary } from "./effect-rows";
import type { EffectInfo } from "./sim-calc";

export interface EffectTexts {
  /** Course of the members of a row; `value` formats a value of a member. */
  course(
    members: AttrEffect[],
    value: (e: AttrEffect, x: number) => string,
  ): string;
  /** Stack decay of a stacked buff ("then −1 stack every 8 s"), "" without one. */
  stackDecay(e: AttrEffect): string;
  /**
   * Activity of a simulated effect in the last run ("Ø 3.2 stacks · 78 % active"); `mean`: the
   * mean value over the fight for a course ("Ø +10.9 % · 100 % active"). An effect bound to a
   * shot or hit (EffectInfo.eventBound, rule: isEventBound in simulation.ts) gets its events
   * instead of the uptime: "Activations: 2 (on 2 of 6 last bullets), Ø 3 stacks"; without
   * activation counts (older results) the uptime as before.
   */
  simulated(
    info: EffectInfo | undefined,
    maxStacks: number,
    mean?: string,
  ): string;
  /** Mark of an effect that adds its value again under more conditions. */
  extra: string;
}

/** Number formatting of the component (useFormatNumber). */
export type FormatNumber = (
  value: number,
  options?: Intl.NumberFormatOptions,
) => string;

/**
 * The texts in the current language. Call it in a component (it uses inlineTranslate: the
 * texts are inlined at build time); `fn` is the component's useFormatNumber().
 */
export function effectTexts(fn: FormatNumber): EffectTexts {
  const t = inlineTranslate();
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 1 });
  return {
    course(members, value) {
      const c = courseSummary(members);
      if (!c) return "";
      const secs = n1(c.seconds);
      const finals = members.map((e, i) => value(e, c.finals[i])).join(" / ");
      if (c.kind === "ends")
        return t("calc.effect.courseEnds@@ends after {{secs}} s", {
          secs: secs,
        });
      if (c.kind === "steps") {
        const delta = members.map((e, i) => value(e, c.deltas[i])).join(" / ");
        const count = c.count;
        return t(
          "calc.effect.courseSteps@@{{delta}} every {{secs}} s, {{count}}×, to {{finals}}",
          {
            delta: delta,
            secs: secs,
            count: count,
            finals: finals,
          },
        );
      }
      return t(
        "calc.effect.courseChanges@@changes within {{secs}} s to {{finals}}",
        {
          secs: secs,
          finals: finals,
        },
      );
    },
    stackDecay(e) {
      const d = e.stackDecay;
      if (!d) return "";
      const secs = n1(d.every);
      if (d.percent > 0) {
        const pct = n1(d.percent * 100);
        return t(
          "calc.effect.decayPercent@@then −{{pct}} % of the stacks every {{secs}} s",
          { pct: pct, secs: secs },
        );
      }
      const count = d.stacks;
      return count === 1
        ? t("calc.effect.decayOne@@then −1 stack every {{secs}} s", {
            secs: secs,
          })
        : t(
            "calc.effect.decayStacks@@then −{{count}} stacks every {{secs}} s",
            {
              count: count,
              secs: secs,
            },
          );
    },
    // (the parameters have at least 2 letters: the inlining of one-letter parameters fails when the
    // minifier gives a variable the same name)
    simulated(info, maxStacks, mean) {
      if (info?.mode === "scenario") {
        const share = info.active ?? 0;
        if (info.stacks !== undefined && share > 0) {
          const count = n1(Math.min(maxStacks, info.stacks));
          return t("calc.effect.scenarioStacks@@{{count}} stacks", {
            count: count,
          });
        }
        if (share >= 1 - 1e-9) return t("calc.effect.scenarioOn@@on");
        if (share <= 1e-9) return t("calc.effect.scenarioOff@@off");
        const pct = n1(share * 100);
        return t("calc.effect.scenarioShare@@{{pct}} %", { pct: pct });
      }
      if (!info || info.active === undefined)
        return t("calc.effect.simPending@@from the next run");
      const pct = n1(info.active * 100);
      if (!mean && info.eventBound && info.activations !== undefined) {
        const count = n1(info.activations);
        const onLast = info.onLastBullet ?? 0;
        const bullets = info.lastBullets ?? 0;
        const withStacks = maxStacks > 1 && (info.startStacks ?? 0) > 0;
        const stacks = n1(info.startStacks ?? 0);
        // most activations on the last bullet of a magazine: say on how many of them
        if (bullets > 0 && onLast >= info.activations / 2) {
          const last = n1(onLast);
          const mags = n1(bullets);
          return withStacks
            ? t(
                "calc.effect.simLastStacks@@Activations: {{count}} (on {{last}} of {{mags}} last bullets), Ø {{stacks}} stacks",
                { count: count, last: last, mags: mags, stacks: stacks },
              )
            : t(
                "calc.effect.simLast@@Activations: {{count}} (on {{last}} of {{mags}} last bullets)",
                { count: count, last: last, mags: mags },
              );
        }
        return withStacks
          ? t(
              "calc.effect.simEventStacks@@Activations: {{count}}, Ø {{stacks}} stacks",
              { count: count, stacks: stacks },
            )
          : t("calc.effect.simEvent@@Activations: {{count}}", {
              count: count,
            });
      }
      if (mean)
        return t("calc.effect.simMean@@Ø {{mean}} · {{pct}} % active", {
          mean: mean,
          pct: pct,
        });
      if (maxStacks > 1 && info.active > 0) {
        const count = n1(info.stacks ?? 0);
        return t(
          "calc.effect.simStacks@@Ø {{count}} stacks · {{pct}} % active",
          {
            count: count,
            pct: pct,
          },
        );
      }
      return t("calc.effect.simActive@@{{pct}} % active", { pct: pct });
    },
    extra: t("calc.effect.extra@@additional"),
  };
}
