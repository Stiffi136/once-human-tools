import {
  component$,
  noSerialize,
  useSignal,
  useTask$,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { isServer } from "@builder.io/qwik/build";
import { cn } from "@qwik-ui/utils";
import { LuX } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import type { BuildData } from "../../lib/builds";
import type { ArmKey } from "../../lib/simulation";
import { calcRequest } from "../calculator/calc-client";
import { Hint } from "../common/hint";
import { Modal } from "../ui";
import type { ReplayData } from "./replay-calc";
import { ReplayView } from "./replay-view";

/** What to replay: a build (as JSON), its name for the title and the icons of its weapons. */
export interface ReplayRequest {
  build: string;
  title: string;
  icons: Partial<Record<ArmKey, string[]>>;
}

export interface ReplayDialogProps {
  /** Set it to open the dialog; the dialog sets it to null when it closes. */
  request: Signal<ReplayRequest | null>;
}

const modeButton =
  "text-muted-foreground hover:bg-accent hover:text-foreground aria-checked:bg-primary aria-checked:text-primary-foreground focus-visible:ring-ring h-6 rounded-sm px-2 text-xs font-medium focus-visible:ring-1 focus-visible:outline-hidden";

/**
 * The replay of a build's simulation in a large dialog. It asks the calculation worker for the
 * logged fight of the build (the fight of the result, or one random fight) and shows it in a
 * ReplayView.
 */
export const ReplayDialog = component$<ReplayDialogProps>(({ request }) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const show = useSignal(false);
  const random = useSignal(false);
  const data = useSignal<NoSerialize<ReplayData> | null>(null);
  const state = useSignal<"loading" | "ready" | "error" | "none">("loading");
  const message = useSignal("");
  /** Changes with each answer: a new view (and player) per logged fight. */
  const stamp = useSignal(0);
  const icons = useSignal<Partial<Record<ArmKey, string[]>>>({});
  const title = useSignal("");

  useTask$(({ track }) => {
    const r = track(() => request.value);
    const rnd = track(() => random.value);
    if (isServer) return;
    if (!r) {
      show.value = false;
      data.value = null;
      return;
    }
    icons.value = r.icons;
    title.value = r.title;
    show.value = true;
    state.value = "loading";
    void calcRequest("replay", {
      kind: "replay",
      build: JSON.parse(r.build) as BuildData,
      random: rnd,
    }).then((o) => {
      if (o.status === "stale") return;
      if (o.status === "error") {
        state.value = "error";
        message.value = o.message;
        return;
      }
      const d = o.result.replay ?? null;
      data.value = d ? noSerialize(d) : null;
      state.value = d ? "ready" : "none";
      stamp.value++;
    });
  });
  // closed (button, Escape, a click outside): the request ends
  useTask$(({ track }) => {
    const open = track(() => show.value);
    if (isServer || open) return;
    request.value = null;
    random.value = false;
  });

  const d = data.value ?? null;
  const n0 = (x: number) => fn(Math.round(x));
  const kind = d ? d.kind : "result";
  const resultTotal = d ? n0(d.result.total) : "";
  const resultDps = d ? n0(d.result.dps) : "";
  const fightTotal = d ? n0(d.log.summary.total) : "";
  const fightSeconds = d ? d.log.end : 1;
  const fightDps = d
    ? n0(d.log.summary.total / Math.max(1e-6, fightSeconds))
    : "";
  const runs = d ? d.result.runs : 1;
  const expected = !!d && d.result.mode === "expected";
  const cutAt =
    d && d.log.truncatedAt !== null
      ? fn(d.log.truncatedAt, { maximumFractionDigits: 1 })
      : "";
  const viewKey = `replay-${stamp.value}`;
  const viewIcons = { ...icons.value };
  const name = title.value;
  const failure = message.value;
  const heading = name
    ? t("replay.titleOf@@Replay: {{name}}", { name: name })
    : t("replay.title@@Replay");

  return (
    <Modal.Root bind:show={show} class="contents">
      <Modal.Panel
        data-testid="replay-dialog"
        // a plain dark backdrop: a blur of the page behind is painted again with every frame of the scene
        class="bg-card flex h-[min(58rem,calc(100vh-2rem))] w-[min(100rem,calc(100vw-2rem))] max-w-none flex-col overflow-hidden rounded-lg border p-0 shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-none"
      >
        <div class="flex items-center gap-3 border-b px-4 py-2.5">
          <Modal.Title class="text-base">{heading}</Modal.Title>
          {d && (
            <div
              role="radiogroup"
              aria-label={t("replay.mode@@Which fight")}
              class="bg-background inline-flex rounded-md border p-0.5"
            >
              <button
                type="button"
                role="radio"
                data-testid="replay-mode-result"
                aria-checked={kind === "result" ? "true" : "false"}
                class={modeButton}
                onClick$={() => (random.value = false)}
              >
                {t("replay.mode.result@@Fight of the result")}
              </button>
              <button
                type="button"
                role="radio"
                data-testid="replay-mode-random"
                aria-checked={kind === "random" ? "true" : "false"}
                class={modeButton}
                onClick$={() => (random.value = true)}
              >
                {t("replay.mode.random@@One random fight")}
              </button>
            </div>
          )}
          {d && (
            <div
              data-testid="replay-summary"
              class="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs"
            >
              {kind === "random" ? (
                <span class="truncate">
                  {t(
                    "replay.sum.random@@This fight: {{fightTotal}} damage, {{fightDps}} DPS · result: {{resultTotal}}, {{resultDps}} DPS",
                    {
                      fightTotal: fightTotal,
                      fightDps: fightDps,
                      resultTotal: resultTotal,
                      resultDps: resultDps,
                    },
                  )}
                </span>
              ) : expected ? (
                <span class="truncate">
                  {t(
                    "replay.sum.expected@@Expected values: {{resultTotal}} damage, {{resultDps}} DPS",
                    { resultTotal: resultTotal, resultDps: resultDps },
                  )}
                </span>
              ) : (
                <span class="truncate">
                  {t(
                    "replay.sum.firstRun@@Run 1 of {{runs}}: {{fightTotal}} damage · mean of the result: {{resultTotal}}, {{resultDps}} DPS",
                    {
                      runs: runs,
                      fightTotal: fightTotal,
                      resultTotal: resultTotal,
                      resultDps: resultDps,
                    },
                  )}
                </span>
              )}
              <Hint
                text={
                  kind === "random"
                    ? t(
                        "replay.hint.random@@One fight with drawn chances: every hit is a normal hit, a crit or a weakspot hit with its own damage, as in the game. Its total is not the result: the result is the expected value (or the mean of the random runs).",
                      )
                    : expected
                      ? t(
                          "replay.hint.expected@@The fight that the result comes from: the sum of all hits is the total damage. In the expected mode each number is the mean damage of its hit (crit and weakspot chances are in it); the colour shows the outcome that the simulation drew for the triggers. “One random fight” shows real crits.",
                        )
                      : t(
                          "replay.hint.firstRun@@The first of the random runs of the result. The result is the mean of all runs.",
                        )
                }
              />
              {cutAt && (
                <span class="text-amber-300/90">
                  {t(
                    "replay.cut@@The log is full at {{cutAt}} s: the replay ends there.",
                    { cutAt: cutAt },
                  )}
                </span>
              )}
            </div>
          )}
          <Modal.Close
            class="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring ml-auto flex size-7 shrink-0 items-center justify-center rounded-sm focus-visible:ring-1 focus-visible:outline-hidden"
            aria-label={t("replay.close@@Close the replay")}
          >
            <LuX class="size-4" />
          </Modal.Close>
        </div>
        <div
          class={cn(
            "relative flex min-h-0 flex-1 flex-col",
            state.value === "loading" && d && "opacity-60",
          )}
        >
          {d ? (
            <ReplayView key={viewKey} data={data.value!} icons={viewIcons} />
          ) : (
            <div
              class="text-muted-foreground flex flex-1 items-center justify-center p-8 text-sm"
              data-testid="replay-state"
            >
              {state.value === "error"
                ? t("replay.error@@The replay could not be made: {{failure}}", {
                    failure: failure,
                  })
                : state.value === "none"
                  ? t(
                      "replay.none@@No replay: the build has no weapon, or the keyword data could not be read.",
                    )
                  : t("replay.loading@@Recording the fight …")}
            </div>
          )}
        </div>
      </Modal.Panel>
    </Modal.Root>
  );
});
