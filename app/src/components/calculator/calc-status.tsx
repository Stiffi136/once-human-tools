import { component$, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuLoader2 } from "@qwikest/icons/lucide";
import { inlineTranslate } from "qwik-speak";
import type { JobProgress } from "../../lib/calc-jobs";

/**
 * Classes of a part that shows a result of the calculation worker: it dims while a new result is
 * calculated or the calculation failed (`data-stale` on the calculator, group "calc"); after
 * 150 ms, so a fast answer does not flicker.
 */
export const STALE_DIM =
  "transition-opacity duration-200 group-data-stale/calc:opacity-50 group-data-stale/calc:delay-150";

export interface CalcStatusProps {
  /** The build on screen or build B is being calculated. */
  busy: Signal<boolean>;
  /** Progress of the job of the build on screen (null: none reported). */
  progress: Signal<JobProgress | null>;
}

/**
 * "Calculating …" while the worker runs, with the progress of the search for the best plan or
 * of the random runs: a small label on the lower edge of the result header and a thin bar along
 * it. It floats over the edge (no layout change) and shows only after 150 ms, so a fast answer
 * does not flicker. Only this component reads the progress: a progress message renders nothing else.
 */
export const CalcStatus = component$<CalcStatusProps>(({ busy, progress }) => {
  const t = inlineTranslate();
  const on = busy.value;
  const p = progress.value;
  const done = p?.done ?? 0;
  const total = p?.total ?? 0;
  const text =
    p?.phase === "load"
      ? t("calc.status.load@@Loading the game data …")
      : p?.phase === "plans" && total > 0
        ? t(
            "calc.status.plans@@Searching the best switch plan … {{done}}/{{total}}",
            {
              done: done,
              total: total,
            },
          )
        : p?.phase === "runs" && total > 1
          ? t("calc.status.runs@@Simulating … run {{done}}/{{total}}", {
              done: done,
              total: total,
            })
          : t("calc.status.calc@@Calculating …");
  const share = on && total > 0 ? Math.min(1, done / total) : 0;
  return (
    <div
      aria-hidden={!on}
      class={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 z-10 transition-opacity duration-200",
        on ? "opacity-100 delay-150" : "opacity-0",
      )}
    >
      {/* thin bar on the lower edge of the header: the share done, else a running stripe */}
      <div class="bg-primary/15 absolute inset-x-0 -bottom-px h-0.5 overflow-hidden">
        {share > 0 ? (
          <div
            class="bg-primary h-full transition-[width] duration-150"
            style={{ width: `${Math.round(share * 100)}%` }}
          />
        ) : (
          <div class="bg-primary/70 h-full w-1/3 animate-pulse" />
        )}
      </div>
      <div class="absolute top-0 left-1/2 flex -translate-x-1/2 -translate-y-1/2 justify-center">
        <span
          role="status"
          class="bg-card text-muted-foreground flex h-5 items-center gap-1.5 rounded-full border px-2.5 text-[11px] whitespace-nowrap tabular-nums shadow-sm"
        >
          <LuLoader2 class="text-primary size-3 animate-spin" />
          {on ? text : ""}
        </span>
      </div>
    </div>
  );
});
