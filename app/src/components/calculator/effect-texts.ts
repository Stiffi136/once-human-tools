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
   * mean value over the fight for a course ("Ø +10.9 % · 100 % active").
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
      const s = n1(c.seconds);
      const finals = members.map((e, i) => value(e, c.finals[i])).join(" / ");
      if (c.kind === "ends")
        return t("calc.effect.courseEnds@@ends after {{s}} s", { s: s });
      if (c.kind === "steps") {
        const d = members.map((e, i) => value(e, c.deltas[i])).join(" / ");
        const n = c.count;
        return t(
          "calc.effect.courseSteps@@{{d}} every {{s}} s, {{n}}×, to {{f}}",
          {
            d: d,
            s: s,
            n: n,
            f: finals,
          },
        );
      }
      return t("calc.effect.courseChanges@@changes within {{s}} s to {{f}}", {
        s: s,
        f: finals,
      });
    },
    stackDecay(e) {
      const d = e.stackDecay;
      if (!d) return "";
      const s = n1(d.every);
      if (d.percent > 0) {
        const p = n1(d.percent * 100);
        return t(
          "calc.effect.decayPercent@@then −{{p}} % of the stacks every {{s}} s",
          { p: p, s: s },
        );
      }
      const n = d.stacks;
      return n === 1
        ? t("calc.effect.decayOne@@then −1 stack every {{s}} s", { s: s })
        : t("calc.effect.decayStacks@@then −{{n}} stacks every {{s}} s", {
            n: n,
            s: s,
          });
    },
    simulated(info, maxStacks, mean) {
      if (info?.mode === "scenario") {
        const share = info.active ?? 0;
        if (info.stacks !== undefined && share > 0) {
          const n = n1(Math.min(maxStacks, info.stacks));
          return t("calc.effect.scenarioStacks@@{{n}} stacks", { n: n });
        }
        if (share >= 1 - 1e-9) return t("calc.effect.scenarioOn@@on");
        if (share <= 1e-9) return t("calc.effect.scenarioOff@@off");
        const a = n1(share * 100);
        return t("calc.effect.scenarioShare@@{{a}} %", { a: a });
      }
      if (!info || info.active === undefined)
        return t("calc.effect.simPending@@from the next run");
      const a = n1(info.active * 100);
      if (mean)
        return t("calc.effect.simMean@@Ø {{v}} · {{a}} % active", {
          v: mean,
          a: a,
        });
      if (maxStacks > 1 && info.active > 0) {
        const n = n1(info.stacks ?? 0);
        return t("calc.effect.simStacks@@Ø {{n}} stacks · {{a}} % active", {
          n: n,
          a: a,
        });
      }
      return t("calc.effect.simActive@@{{a}} % active", { a: a });
    },
    extra: t("calc.effect.extra@@additional"),
  };
}
