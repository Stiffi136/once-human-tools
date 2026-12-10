/**
 * Texts of the weapon switch plan (the plan settings and the result), so each text exists once.
 * Call swapTexts() in a component (inlineTranslate).
 */
import { inlineTranslate } from "qwik-speak";
import type { ArmKey, SwapPlan } from "../../lib/simulation";

export interface PlanNames {
  main: string;
  secondary: string;
  melee: string;
  /** Name of the status of the secondary weapon's keyword ("" without one). */
  status: string;
}

export function swapTexts() {
  const t = inlineTranslate();
  const arm = (k: ArmKey | "switch") =>
    k === "main"
      ? t("calc.swap.main@@Main weapon")
      : k === "secondary"
        ? t("calc.swap.secondary@@Secondary weapon")
        : k === "melee"
          ? t("calc.swap.melee@@Melee weapon")
          : t("calc.swap.switching@@Switch");

  /** The plan as readable steps (`fmt`: number format). */
  const steps = (
    p: SwapPlan,
    n: PlanNames,
    has: { secondary: boolean; melee: boolean },
    fmt: (x: number) => string,
  ): string[] => {
    const out: string[] = [];
    const main = n.main;
    const sec = n.secondary;
    const melee = n.melee;
    const status = n.status;
    const first = has.secondary && p.openShots > 0 ? sec : main;
    if (has.melee && p.meleeHeavies > 0) {
      const count = p.meleeHeavies;
      out.push(
        t(
          "calc.swap.stepMelee@@Before the fight: {{count}} heavy attack(s) with {{melee}}, then switch to {{first}}.",
          { count: count, melee: melee, first: first },
        ),
      );
    }
    if (has.secondary && p.openShots > 0) {
      const shots = p.openShots;
      out.push(
        p.untilStatus && status
          ? t(
              "calc.swap.stepOpenStatus@@Start with {{sec}} until {{status}} is on the target (at most {{shots}} shot(s)), then {{main}}.",
              { sec: sec, status: status, shots: shots, main: main },
            )
          : t(
              "calc.swap.stepOpen@@Start with {{shots}} shot(s) of {{sec}}, then {{main}}.",
              { shots: shots, sec: sec, main: main },
            ),
      );
    }
    if (has.secondary && status && p.refreshBelow !== null) {
      const below = fmt(p.refreshBelow);
      const shots = p.refreshShots;
      const ended = p.refreshBelow <= 0;
      out.push(
        ended
          ? p.untilStatus
            ? t(
                "calc.swap.stepRefreshEndedStatus@@Again {{sec}} as soon as {{status}} has ended: until it is on the target (at most {{shots}} shot(s)), then back.",
                { sec: sec, status: status, shots: shots },
              )
            : t(
                "calc.swap.stepRefreshEnded@@Again {{sec}} as soon as {{status}} has ended: {{shots}} shot(s), then back.",
                { sec: sec, status: status, shots: shots },
              )
          : p.untilStatus
            ? t(
                "calc.swap.stepRefreshStatus@@Again {{sec}} when {{status}} ends in less than {{below}} s: until it is on the target (at most {{shots}} shot(s)), then back.",
                { sec: sec, status: status, below: below, shots: shots },
              )
            : t(
                "calc.swap.stepRefresh@@Again {{sec}} when {{status}} ends in less than {{below}} s: {{shots}} shot(s), then back.",
                { sec: sec, status: status, below: below, shots: shots },
              ),
      );
    }
    if (has.secondary && p.onEmpty)
      out.push(
        t(
          "calc.swap.stepEmpty@@Main magazine empty: first the magazine of {{sec}}, then reload {{main}}.",
          { sec: sec, main: main },
        ),
      );
    if (!out.length)
      out.push(
        t("calc.swap.stepMainOnly@@Only {{main}}, no switch.", {
          main: main,
        }),
      );
    return out;
  };

  return { arm, steps };
}
