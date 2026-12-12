import {
  $,
  component$,
  useComputed$,
  useSignal,
  useVisibleTask$,
  type Signal,
} from "@builder.io/qwik";
import { Link } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import { LuGitCompare, LuSearch } from "@qwikest/icons/lucide";
import {
  inlineTranslate,
  useFormatDate,
  useFormatNumber,
  useSpeakLocale,
} from "qwik-speak";
import type { DataDiff, DiffEntity } from "../../lib/data-diff";
import type { KbSource } from "../../lib/kb/types";
import {
  cachedDiff,
  diffPair,
  runDiff,
  type DiffPair,
} from "../../lib/run-diff";
import type { StoredMeta } from "../../lib/store";
import { gameLang } from "../../speak-config";
import { DATA_REF_CLASS } from "../common/semantic-colors";
import { Section } from "../common/section";
import { kbLabels } from "../kb/labels";
import { kbEntityPath } from "../kb/paths";
import { Button, Progress } from "../ui";

const PAGE = 50;
const TEXT_PAGE = 100;

/** "table · row · column": the tooltip of a value from the game data. */
const sourceText = (s: KbSource | null): string =>
  s ? [s.table, s.row, s.column].filter(Boolean).join(" · ") : "";

/**
 * The changes between two data versions: the snapshot of the site and the own data (else the
 * previous and the active own version). An overview per area (kinds of the knowledge base, game
 * texts) and, per entity, the changed values and texts, with links to the knowledge base.
 * Computed on demand in a worker (lib/run-diff.ts), the last result is kept in IndexedDB.
 */
export const DiffPanel = component$<{ meta: Signal<StoredMeta | null> }>(
  ({ meta }) => {
    const t = inlineTranslate();
    const fd = useFormatDate();
    const fn = useFormatNumber();
    const locale = useSpeakLocale();

    const pair = useSignal<DiffPair | null>(null);
    const diff = useSignal<DataDiff | null>(null);
    const busy = useSignal<{ done: number; total: number } | null>(null);
    const error = useSignal("");
    const area = useSignal("all");
    const status = useSignal("all");
    const query = useSignal("");
    const shown = useSignal(PAGE);
    const textsShown = useSignal(TEXT_PAGE);

    // the pair follows the data (a new reading, a switch); a stored result is shown at once
    // eslint-disable-next-line qwik/no-use-visible-task -- IndexedDB and the snapshot are browser-only
    useVisibleTask$(async ({ track }) => {
      track(() => meta.value?.extractedAt);
      track(() => meta.value?.fingerprint);
      error.value = "";
      try {
        const p = await diffPair();
        pair.value = p;
        diff.value = p ? await cachedDiff(p, gameLang(locale.lang)) : null;
      } catch {
        pair.value = null;
        diff.value = null;
      }
    });

    const compare = $(async () => {
      const p = pair.value;
      if (!p || busy.value) return;
      error.value = "";
      busy.value = { done: 0, total: 1 };
      try {
        diff.value = await runDiff(
          p,
          gameLang(locale.lang),
          (done, total) => (busy.value = { done, total }),
        );
        shown.value = PAGE;
      } catch (e) {
        error.value = String((e as Error).message);
      } finally {
        busy.value = null;
      }
    });

    const filtered = useComputed$(() => {
      const d = diff.value;
      if (!d) return [] as DiffEntity[];
      const q = query.value.trim().toLowerCase();
      return d.entities.filter(
        (e) =>
          (area.value === "all" || area.value === e.kind) &&
          (status.value === "all" || status.value === e.status) &&
          (!q ||
            e.name.toLowerCase().includes(q) ||
            e.id.includes(q) ||
            (e.oldName ?? "").toLowerCase().includes(q)),
      );
    });

    const filteredTexts = useComputed$(() => {
      const d = diff.value;
      if (!d) return [];
      const q = query.value.trim().toLowerCase();
      return d.texts.filter(
        (x) =>
          !q ||
          (x.old ?? "").toLowerCase().includes(q) ||
          (x.new ?? "").toLowerCase().includes(q),
      );
    });

    const p = pair.value;
    if (!p) return null;
    const L = kbLabels();
    const d = diff.value;
    const b = busy.value;
    const percent = b ? Math.round((b.done / Math.max(1, b.total)) * 100) : 0;
    const sideName = (label: "site" | "own" | "previous") =>
      label === "site"
        ? t("diff.site@@Data of this site")
        : label === "own"
          ? t("diff.own@@Your game data")
          : t("diff.previous@@Your previous data version");
    const oldName = sideName(p.old.label);
    const newName = sideName(p.new.label);
    const oldSvn = p.old.svn ?? "?";
    const newSvn = p.new.svn ?? "?";
    const oldDate = fd(p.old.date, { dateStyle: "medium" });
    const newDate = fd(p.new.date, { dateStyle: "medium" });
    const areaName = (a: string) =>
      a === "texts"
        ? t("diff.areaTexts@@Game texts")
        : ((L.kinds as Record<string, string>)[a] ?? a);
    const changedAreas = d
      ? d.areas.filter((a) => a.added + a.changed + a.removed > 0)
      : [];
    const total = changedAreas.reduce(
      (s, a) => s + a.added + a.changed + a.removed,
      0,
    );
    const list = filtered.value;
    const visible = list.slice(0, shown.value);
    const moreCount = list.length - visible.length;
    const textList = filteredTexts.value;
    const visibleTexts = textList.slice(0, textsShown.value);
    const textArea = d?.areas.find((a) => a.area === "texts");
    const textCount = textArea
      ? textArea.added + textArea.changed + textArea.removed
      : 0;
    const showTexts =
      !!d && (area.value === "all" || area.value === "texts") && textCount > 0;
    const errorText = error.value;
    const seconds = d ? fn(d.seconds, { maximumFractionDigits: 1 }) : "";
    const listCount = fn(list.length);
    const more = fn(Math.min(PAGE, moreCount));
    const textTotal = fn(textCount);
    const textListed = fn(d ? d.texts.length : 0);

    const statusBadge = (s: DiffEntity["status"]) => (
      <span
        class={cn(
          "rounded px-1.5 py-0.5 text-[11px] font-medium",
          s === "added" && "bg-emerald-500/10 text-emerald-300",
          s === "changed" && "bg-amber-500/10 text-amber-300",
          s === "removed" && "bg-red-500/10 text-red-300",
        )}
      >
        {s === "added"
          ? t("diff.added@@new")
          : s === "changed"
            ? t("diff.changed@@changed")
            : t("diff.removed@@removed")}
      </span>
    );
    const valueText = (v: string | null) =>
      v === null
        ? "—"
        : v.startsWith("enum:")
          ? L.shown({ text: v.slice(5), enumKey: v.slice(5) })
          : v;

    return (
      <Section
        title={t("diff.heading@@Changes")}
        hint={t(
          "diff.hint@@What differs between two data versions: per area the new, changed and removed entries, per entry its values and game texts. The values are formatted as in the knowledge base.",
        )}
        contentClass="flex flex-col gap-3"
      >
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <span class="text-muted-foreground">
            {t(
              "diff.pair@@{{old}} ({{oldSvn}}, {{oldDate}}) → {{new}} ({{newSvn}}, {{newDate}})",
              {
                old: oldName,
                oldSvn: oldSvn,
                oldDate: oldDate,
                new: newName,
                newSvn: newSvn,
                newDate: newDate,
              },
            )}
          </span>
          <Button
            size="sm"
            look={d ? "outline" : "primary"}
            class="ml-auto h-8 gap-1.5 px-3 text-xs"
            disabled={!!b}
            onClick$={compare}
          >
            <LuGitCompare class="size-3.5" />
            {d ? t("diff.again@@Compare again") : t("diff.compare@@Compare")}
          </Button>
        </div>

        {b && (
          <div class="flex flex-col gap-1.5" aria-busy="true">
            <Progress value={percent} max={100} class="h-1.5" />
            <span class="text-muted-foreground text-xs tabular-nums">
              {t("diff.busy@@Comparing … {{p}} %", { p: percent })}
            </span>
          </div>
        )}
        {error.value && (
          <p class="text-alert text-xs">
            {t("diff.error@@The comparison failed: {{message}}", {
              message: errorText,
            })}
          </p>
        )}
        {!d && !b && (
          <p class="text-muted-foreground text-xs">
            {t(
              "diff.none@@Click “Compare” to see what changed. It takes a few seconds; the result is kept in this browser.",
            )}
          </p>
        )}

        {d && total === 0 && (
          <p class="text-muted-foreground text-sm" data-diff="same">
            {t(
              "diff.same@@No differences: both versions give the same values and texts.",
            )}
          </p>
        )}

        {d && total > 0 && (
          <>
            {/* overview: areas with their counts; a click filters the list */}
            <table class="w-full max-w-2xl text-sm" data-diff="overview">
              <thead>
                <tr class="text-muted-foreground text-left text-xs">
                  <th class="py-1 font-medium">{t("diff.area@@Area")}</th>
                  <th class="py-1 text-right font-medium">
                    {t("diff.colAdded@@New")}
                  </th>
                  <th class="py-1 text-right font-medium">
                    {t("diff.colChanged@@Changed")}
                  </th>
                  <th class="py-1 text-right font-medium">
                    {t("diff.colRemoved@@Removed")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {changedAreas.map((a) => (
                  <tr
                    key={a.area}
                    class={cn(
                      "hover:bg-muted/40 cursor-pointer border-t",
                      area.value === a.area && "bg-muted/60",
                    )}
                    onClick$={() => {
                      area.value = area.value === a.area ? "all" : a.area;
                      shown.value = PAGE;
                    }}
                  >
                    <td class="py-1">{areaName(a.area)}</td>
                    <td class="py-1 text-right tabular-nums">
                      {a.added ? fn(a.added) : "–"}
                    </td>
                    <td class="py-1 text-right tabular-nums">
                      {a.changed ? fn(a.changed) : "–"}
                    </td>
                    <td class="py-1 text-right tabular-nums">
                      {a.removed ? fn(a.removed) : "–"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div class="flex flex-wrap items-center gap-2">
              <label class="relative">
                <LuSearch class="text-muted-foreground absolute top-2 left-2 size-3.5" />
                <input
                  type="search"
                  class="bg-background h-8 w-64 rounded-md border pr-2 pl-7 text-xs"
                  placeholder={t("diff.search@@Search name or id")}
                  value={query.value}
                  onInput$={(_, el) => {
                    query.value = el.value;
                    shown.value = PAGE;
                  }}
                />
              </label>
              <select
                class="bg-background h-8 rounded-md border px-2 text-xs"
                value={area.value}
                aria-label={t("diff.area@@Area")}
                onChange$={(_, el) => {
                  area.value = el.value;
                  shown.value = PAGE;
                }}
              >
                <option value="all">{t("diff.allAreas@@All areas")}</option>
                {changedAreas.map((a) => (
                  <option key={a.area} value={a.area}>
                    {areaName(a.area)}
                  </option>
                ))}
              </select>
              <select
                class="bg-background h-8 rounded-md border px-2 text-xs"
                value={status.value}
                aria-label={t("diff.status@@Change")}
                onChange$={(_, el) => {
                  status.value = el.value;
                  shown.value = PAGE;
                }}
              >
                <option value="all">{t("diff.allChanges@@All changes")}</option>
                <option value="added">{t("diff.onlyAdded@@New")}</option>
                <option value="changed">
                  {t("diff.onlyChanged@@Changed")}
                </option>
                <option value="removed">
                  {t("diff.onlyRemoved@@Removed")}
                </option>
              </select>
              <span class="text-muted-foreground text-xs tabular-nums">
                {t("diff.count@@{{n}} entries · compared in {{s}} s", {
                  n: listCount,
                  s: seconds,
                })}
              </span>
            </div>

            <ul
              class="flex flex-col divide-y rounded-md border"
              data-diff="list"
            >
              {visible.map((e) => {
                const href = kbEntityPath(locale.lang, {
                  kind: e.kind,
                  id: e.id,
                });
                const kindName =
                  (L.kind as Record<string, string>)[e.kind] ?? e.kind;
                const valueCount = e.values.length;
                const entityTexts = e.texts.length;
                const nameBefore = e.oldName ?? "";
                return (
                  <li key={`${e.kind}:${e.id}`} class="px-3 py-1.5">
                    <details class="group" data-entity={`${e.kind}:${e.id}`}>
                      <summary class="flex cursor-pointer items-center gap-2 text-sm select-none">
                        {statusBadge(e.status)}
                        <span class="text-muted-foreground text-xs">
                          {kindName}
                        </span>
                        <Link href={href} class="text-primary hover:underline">
                          {e.name}
                        </Link>
                        {nameBefore && (
                          <span class="text-muted-foreground text-xs">
                            {t("diff.renamed@@before: {{name}}", {
                              name: nameBefore,
                            })}
                          </span>
                        )}
                        {e.status === "changed" && (
                          <span class="text-muted-foreground ml-auto text-xs tabular-nums">
                            {t(
                              "diff.facts@@{{values}} values, {{texts}} texts",
                              {
                                values: valueCount,
                                texts: entityTexts,
                              },
                            )}
                          </span>
                        )}
                      </summary>
                      {e.status === "changed" && (
                        <div class="flex flex-col gap-1.5 py-2 pl-4 text-sm">
                          {e.values.map((v) => {
                            const variantText = L.variants(e.kind, v.variant);
                            const src = sourceText(v.source);
                            return (
                              <div
                                key={`${v.field}|${variantText}`}
                                class="flex flex-wrap items-baseline gap-x-2"
                              >
                                <span>
                                  {L.field(e.kind, v.field)}
                                  {variantText && (
                                    <span class="text-muted-foreground">
                                      {" "}
                                      ({variantText})
                                    </span>
                                  )}
                                </span>
                                <span
                                  class={cn(
                                    DATA_REF_CLASS,
                                    "line-through opacity-70",
                                  )}
                                  title={src}
                                >
                                  {valueText(v.old)}
                                </span>
                                <span class="text-muted-foreground">→</span>
                                <span class={DATA_REF_CLASS} title={src}>
                                  {valueText(v.new)}
                                </span>
                              </div>
                            );
                          })}
                          {e.texts.map((x) => (
                            <div
                              key={x.id}
                              class="flex flex-col gap-1"
                              title={sourceText(x.source)}
                            >
                              <span class="text-muted-foreground text-xs">
                                {L.text(e.kind, x.id)}
                              </span>
                              <p class="rounded border border-red-500/20 bg-red-500/5 px-2 py-1 text-xs text-pretty whitespace-pre-line">
                                <span class="text-muted-foreground mr-1">
                                  {t("diff.old@@old")}
                                </span>
                                {x.old || "—"}
                              </p>
                              <p class="rounded border border-emerald-500/20 bg-emerald-500/5 px-2 py-1 text-xs text-pretty whitespace-pre-line">
                                <span class="text-muted-foreground mr-1">
                                  {t("diff.new@@new")}
                                </span>
                                {x.new || "—"}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </details>
                  </li>
                );
              })}
              {!visible.length && (
                <li class="text-muted-foreground px-3 py-2 text-xs">
                  {t("diff.noMatch@@No entry matches.")}
                </li>
              )}
            </ul>
            {moreCount > 0 && (
              <Button
                size="sm"
                look="ghost"
                class="h-8 self-start px-3 text-xs"
                onClick$={() => (shown.value += PAGE)}
              >
                {t("diff.more@@Show {{n}} more", { n: more })}
              </Button>
            )}

            {showTexts && (
              <details class="rounded-md border px-3 py-2" data-diff="texts">
                <summary class="cursor-pointer text-sm select-none">
                  {t("diff.textsTitle@@Game texts: {{n}} changes", {
                    n: textTotal,
                  })}
                  {d.texts.length < textCount && (
                    <span class="text-muted-foreground text-xs">
                      {" "}
                      {t("diff.textsListed@@(the first {{n}} are listed)", {
                        n: textListed,
                      })}
                    </span>
                  )}
                </summary>
                <ul class="mt-2 flex flex-col gap-2">
                  {visibleTexts.map((x) => (
                    <li
                      key={x.key}
                      class="flex flex-col gap-1 text-xs"
                      title={x.key}
                    >
                      <p class="rounded border border-red-500/20 bg-red-500/5 px-2 py-1 text-pretty">
                        <span class="text-muted-foreground mr-1">
                          {t("diff.old@@old")}
                        </span>
                        {x.old ?? "—"}
                      </p>
                      <p class="rounded border border-emerald-500/20 bg-emerald-500/5 px-2 py-1 text-pretty">
                        <span class="text-muted-foreground mr-1">
                          {t("diff.new@@new")}
                        </span>
                        {x.new ?? "—"}
                      </p>
                    </li>
                  ))}
                </ul>
                {textList.length > visibleTexts.length && (
                  <Button
                    size="sm"
                    look="ghost"
                    class="mt-2 h-8 px-3 text-xs"
                    onClick$={() => (textsShown.value += TEXT_PAGE)}
                  >
                    {t("diff.moreTexts@@Show more texts")}
                  </Button>
                )}
              </details>
            )}
          </>
        )}
      </Section>
    );
  },
);
