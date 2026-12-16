import { component$, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuAlertTriangle, LuListTree } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import type { AttrEffect } from "../../lib/buff-effects";
import type { KeywordResult } from "../../lib/damage";
import {
  isAbsoluteBucket,
  parseKeywordBucket,
  type Bucket,
} from "../../lib/mods";
import { STATUS_OF_KEYWORD } from "../../lib/target";
import { MAIN_ATTR, bucketLabeler } from "./bucket-labels";
import type { TraitView } from "./build-calc";
import { STALE_DIM } from "./calc-status";
import { conditionLabeler, conditionLabels } from "./cond-labels";
import {
  AssumedPill,
  KindBadge,
  ScenarioPill,
  SimulatedPill,
} from "./effect-controls";
import { effectTexts } from "./effect-texts";
import { featureInfoKey } from "./feature-modes";
import type {
  FeatureEffect,
  FeatureSection,
  FeatureView,
} from "./feature-view";
import { GameText, SectionHeading } from "./game-text";
import type { SlotView } from "./mod-view";
import {
  MAIN_MODS,
  modEffectKey,
  type EffectInfo,
  type SimView,
} from "./sim-calc";

export interface TraitInfoProps {
  view: TraitView;
  /** The effects of the weapon's mechanics by section (null: not loaded yet). */
  features?: FeatureView | null;
  /** The last simulation (activity of the effects). */
  sim?: Signal<SimView | null>;
  /** Mod views of the weapon's build (branches of the keyword tree for mods of the build). */
  modViews?: Signal<(SlotView | null)[]>;
  /** Prefix of the mod effect keys (SECONDARY_MODS for the secondary weapon). */
  modPrefix?: string;
  /** Keyword result of the build (values after bonuses), null = not calculated. */
  result: KeywordResult | null;
  /** The user's trigger chance per shot (fraction), null = from the game data. */
  override: number | null;
  /** The build's bonuses (a store): the slider of an assumed trigger chance writes `trigger`. */
  bonuses?: { trigger: string };
  /** Psi Intensity used (status keywords). */
  psi: number;
  /** The weapon of the loadout this trait belongs to (the trigger text says how it runs). */
  loadout?: "secondary" | "melee";
}

type Status = "simulated" | "calculated" | "scenario" | "assumed" | "text";

/** One row of a section: name and value of each part, conditions, the status and its note. */
function FeatureRow(p: {
  /** Name, value (turquoise: a value of the game data) and plain words after it. */
  parts: { label: string; value: string; after?: string }[];
  conditions: string[];
  status: Status;
  note: string;
  /** "data-feature-key": the effect (tests). */
  id: string;
}) {
  return (
    <li
      class="flex flex-wrap items-center gap-x-3 gap-y-1 py-0.5"
      data-feature-row={p.id}
      data-feature-status={p.status}
    >
      <span class="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span>
          {p.parts.map((x, i) => (
            <span key={i}>
              {i > 0 && ", "}
              <span class="font-medium">{x.label}</span>
              {x.value && " "}
              {x.value && (
                <span class="text-data-ref tabular-nums">{x.value}</span>
              )}
              {x.after && " "}
              {x.after && <span>{x.after}</span>}
            </span>
          ))}
        </span>
        {p.conditions.map((c) => (
          <span
            key={c}
            class="bg-muted text-muted-foreground rounded-sm px-1.5 py-px text-[11px] whitespace-nowrap"
          >
            {c}
          </span>
        ))}
      </span>
      <span class="text-muted-foreground flex items-center gap-2 text-xs">
        {p.status === "simulated" && <SimulatedPill />}
        {p.status === "scenario" && <ScenarioPill />}
        {p.status === "assumed" && <AssumedPill />}
        {p.status === "calculated" && <KindBadge kind="auto" />}
        {p.status === "text" && <KindBadge kind="text" />}
        {p.note && (
          <span
            class={cn(
              "text-pretty",
              p.status === "simulated" || p.status === "scenario"
                ? cn("text-foreground tabular-nums", STALE_DIM)
                : "",
            )}
          >
            {p.note}
          </span>
        )}
      </span>
    </li>
  );
}

/**
 * The trait of the selected weapon ("Weapon features"): the keyword title and each paragraph of
 * the trait text, each with the effects that the calculator has for it and how it counts them
 * (simulated, calculated, set by the scenario, an assumption, text only), see feature-view.ts and
 * docs/research.md "Weapon features in the calculator".
 */
export const TraitInfo = component$<TraitInfoProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const v = props.view;
  const f = props.features ?? null;
  const r = props.result;
  const sim = props.sim?.value ?? null;
  const arm = props.loadout ?? "main";
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 1 });
  const n2 = (x: number) => fn(x, { maximumFractionDigits: 2 });
  const p1 = (x: number) => `${fn(x * 100, { maximumFractionDigits: 1 })} %`;
  const sp1 = (x: number) =>
    `${x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
  const bv = (b: Bucket, x: number) =>
    isAbsoluteBucket(b)
      ? `${x > 0 ? "+" : ""}${fn(x, { maximumFractionDigits: 2 })}`
      : sp1(x);
  const bucketLabel = bucketLabeler();
  const condLabel = conditionLabeler();
  const texts = effectTexts(fn);
  const p = v.params;
  const isStatus = p?.kind === "dot" || p?.kind === "burst";

  // ---- texts of the statuses
  const reasonText = (e: FeatureEffect): string => {
    const name = e.attrName;
    switch (e.reason) {
      case "notInModel":
        return t("calc.feat.notInModel@@not in the damage model: {{name}}", {
          name: name,
        });
      case "onTarget":
        return t(
          "calc.feat.onTarget@@a change on the target that the damage model does not have: {{name}}",
          { name: name },
        );
      case "event":
        return t("calc.feat.event@@needs an event buff");
      case "noItem":
        return t("calc.feat.noItem@@needs a buff that no item gives");
      case "noTree":
        return t(
          "calc.feat.noTree@@conditional, and the trait has no logic tree that the simulation runs: not counted (add it as an own bonus)",
        );
      default:
        return "";
    }
  };
  const effectLabel = (e: AttrEffect, attrName: string) =>
    parseKeywordBucket(e.bucket)
      ? attrName
      : e.bucket === "other"
        ? attrName
        : bucketLabel(e.bucket) +
          (MAIN_ATTR.has(e.attr) ? "" : ` (${attrName})`);
  const effectValue = (e: AttrEffect) => {
    // an attribute outside the model: a fraction as percent, a count or a value as it is
    const val = (x: number) =>
      e.bucket !== "other"
        ? bv(e.bucket, x)
        : Math.abs(x) < 1
          ? sp1(x)
          : `${x > 0 ? "+" : ""}${n2(x)}`;
    const maxStacks = e.maxStacks;
    const perStack = val(e.perStack);
    return [
      e.value !== 0 ? val(e.value) : "",
      e.perStack !== 0
        ? t("calc.mod.perStack@@{{v}} per stack, max. {{n}}", {
            v: perStack,
            n: maxStacks,
          })
        : "",
    ]
      .filter(Boolean)
      .join(" ");
  };
  const conditionsOf = (e: AttrEffect) => {
    const list = conditionLabels(condLabel, e.conditions);
    if (e.duration > 0) list.push(`${n1(e.duration)} s`);
    return list;
  };
  const simInfo = (key: string): EffectInfo | undefined => {
    const x = sim?.featureInfo?.[featureInfoKey(arm, key)];
    return x ? { ...x, mode: "simulated" } : undefined;
  };

  /** The row of an effect of the trait or of the keyword's buffs. */
  const effectRow = (key: string) => {
    const e = f!.effects[key];
    const x = e.effect;
    // the plan of the last run decides a followed effect (the same analysis of the tree)
    const mode = sim?.featureInfo?.[featureInfoKey(arm, key)]?.mode ?? e.mode;
    let status: Status = "text";
    let note = "";
    if (mode === "simulated") {
      status = "simulated";
      note = sim
        ? texts.simulated(simInfo(key), x.maxStacks)
        : t("calc.effect.simPending@@from the next run");
    } else if (mode === "calculated") {
      status = "calculated";
      note =
        e.origin === "keyword"
          ? t("calc.feat.formula@@part of the keyword formula")
          : t("calc.feat.always@@always active");
    } else if (mode === "undecided") {
      const info = simInfo(key);
      if (info && (info.active ?? 0) > 0) {
        status = "assumed";
        note =
          t(
            "calc.feat.fixed@@the simulation runs it with a fixed character (full HP, stamina and sanity):",
          ) +
          " " +
          texts.simulated(info, x.maxStacks);
      } else
        note = t(
          "calc.feat.undecided@@not counted: the trait's tree runs, but the simulation cannot decide this branch (a kill, a state, a value it does not follow, a node it cannot run)",
        );
    } else note = reasonText(e);
    return (
      <FeatureRow
        key={`${arm}:${key}`}
        id={key}
        parts={[{ label: effectLabel(x, e.attrName), value: effectValue(x) }]}
        conditions={conditionsOf(x)}
        status={status}
        note={note}
      />
    );
  };

  // ---- the keyword: trigger, formula, activity in the fight
  const trig = v.trigger;
  const hasOverride = props.override !== null && !props.loadout;
  const treeTrigger = !!f?.treeRuns && !!f.treeTrigger && !hasOverride;
  const loadoutRun = !!sim && Object.keys(sim.armNames ?? {}).length > 0;
  const triggerRow = () => {
    if (!p) return null;
    let status: Status = "text";
    let value = "";
    let after = "";
    let note = "";
    let slider = false;
    if (treeTrigger) {
      status = "simulated";
      after = t("calc.feat.byTree@@by the trait's logic tree");
      if (!sim) note = t("calc.effect.simPending@@from the next run");
      else if (!loadoutRun) {
        const count = n1(sim.procs);
        const share = p1(sim.shots > 0 ? sim.procs / sim.shots : 0);
        note = t(
          "calc.feat.procs@@{{count}} triggers in the fight ({{share}} of the shots)",
          { count: count, share: share },
        );
      } else
        note = t(
          "calc.feat.procsLoadout@@in the fight while the weapon is in hand",
        );
    } else if (hasOverride) {
      status = "assumed";
      value = p1(props.override ?? 0);
      after = t("calc.feat.perShotText@@per shot");
      note = t("calc.feat.ownChance@@your chance per shot");
      slider = true;
    } else if (trig.kind === "chance" || trig.kind === "hit") {
      status = "calculated";
      if (trig.kind === "hit") after = t("calc.feat.everyHit@@every hit");
      else {
        value = p1(trig.chance);
        after = t("calc.feat.perShotText@@per shot");
      }
      note = trig.usesChanceBonus
        ? t(
            "calc.feat.chanceData@@from the game data; trigger chance bonuses multiply it",
          )
        : t("calc.feat.chanceDataFixed@@from the game data");
    } else if (!props.loadout) {
      status = "assumed";
      value = p1(0);
      after = t("calc.feat.perShotText@@per shot");
      note = t(
        "calc.feat.chanceSpecial@@the trigger depends on counters, reloads, crits or cooldowns: set your chance per shot (every 3 hits = 33 %)",
      );
      slider = true;
    } else
      note = t(
        "calc.feat.noChance@@the trigger depends on counters, reloads, crits or cooldowns, and the trait's tree does not cast the keyword: not counted",
      );
    const own = Math.round((props.override ?? 0) * 100);
    const kwName = v.keywordName;
    return (
      <>
        <FeatureRow
          key={`${arm}:trigger`}
          id="trigger"
          parts={[
            {
              label: t("calc.feat.trigger@@Trigger: {{kwName}}", {
                kwName: kwName,
              }),
              value,
              after,
            },
          ]}
          conditions={[]}
          status={status}
          note={note}
        />
        {slider && props.bonuses && (
          <li class="text-muted-foreground flex items-center gap-2 pb-1 pl-1 text-xs">
            <label class="flex items-center gap-2">
              {t("calc.feat.chance@@Chance per shot")}
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={own}
                data-feature-chance
                class="accent-primary h-1 w-28 cursor-pointer"
                onInput$={(_, el) => {
                  if (props.bonuses) props.bonuses.trigger = el.value;
                }}
              />
              <span class="text-foreground w-10 text-right tabular-nums">
                {own} %
              </span>
            </label>
          </li>
        )}
      </>
    );
  };

  /** The keyword formula (values after the bonuses of the build for the main weapon). */
  const formulaRow = () => {
    if (!p) return null;
    const base = p1(r?.base ?? p.base);
    const dur = `${n1(r?.duration ?? p.duration)} s`;
    const tick = `${n2(r?.tick || p.tick)} s`;
    const stacks = String(r?.maxStacks ?? p.stacks);
    const parts: { label: string; value: string; after?: string }[] = [];
    if (p.kind === "hit")
      parts.push({
        label: t("calc.feat.hit@@Hit"),
        value: base,
        after: t("calc.feat.ofAttackText@@of Attack (weapon DMG)"),
      });
    else if (p.kind === "dot")
      parts.push(
        {
          label: t("calc.feat.tick@@Tick"),
          value: base,
          after: t("calc.feat.ofPsiText@@of Psi Intensity"),
        },
        { label: t("calc.feat.every@@every"), value: tick },
        { label: t("calc.feat.duration@@duration"), value: dur },
        {
          label:
            p.id === "vortex"
              ? t("calc.feat.maxVortices@@max. vortices")
              : t("calc.feat.maxStacks@@max. stacks"),
          value: stacks,
        },
      );
    else if (p.kind === "burst")
      parts.push({
        label: t("calc.feat.perTrigger@@Per trigger"),
        value: base,
        after: t("calc.feat.ofPsiText@@of Psi Intensity"),
      });
    else if (p.id === "bullseye")
      parts.push(
        { label: t("calc.vulnerability@@Vulnerability"), value: `+${base}` },
        { label: t("calc.feat.duration@@duration"), value: dur },
      );
    else if (p.id === "fortress")
      parts.push(
        { label: t("calc.weaponDmg@@Weapon DMG"), value: `+${base}` },
        { label: t("calc.feat.duration@@duration"), value: dur },
      );
    else if (p.id === "fastGunner")
      parts.push(
        {
          label: t("calc.feat.perStackFire@@Fire rate per stack"),
          value: `+${base}`,
        },
        {
          label: t("calc.feat.perStackAttack@@Attack per stack"),
          value: "+1 %",
        },
        { label: t("calc.feat.maxStacks@@max. stacks"), value: stacks },
        { label: t("calc.feat.duration@@duration"), value: dur },
      );
    return (
      <FeatureRow
        key={`${arm}:formula`}
        id="formula"
        parts={parts}
        conditions={[]}
        status="calculated"
        note={t("calc.feat.formulaNote@@keyword formula of the calculator")}
      />
    );
  };

  /** The keyword in the last fight: triggers, damage, stacks, the share with the status. */
  const activityRow = () => {
    if (!p) return null;
    let note = t("calc.effect.simPending@@from the next run");
    if (sim) {
      const status = STATUS_OF_KEYWORD[p.id];
      const share = status ? (sim.statusShare[status] ?? 0) : null;
      const kw = sim.stacks.find((x) => x.key === "kw");
      const total = sim.total || 1;
      const s = sim.split;
      const dmg = p1((s.keyword + s.extra + s.dot) / total);
      const bits: string[] = [];
      if (!loadoutRun) {
        if (p.kind === "hit" || p.kind === "burst" || p.kind === "dot")
          bits.push(
            t("calc.feat.dmgShare@@{{dmg}} of the damage", { dmg: dmg }),
          );
        if (p.kind === "hit" && sim.procs > 0) {
          const perProc = fn((s.keyword + s.extra) / sim.procs, {
            maximumFractionDigits: 0,
          });
          bits.push(
            t("calc.feat.perProc@@Ø {{perProc}} DMG per trigger", {
              perProc: perProc,
            }),
          );
        }
      } else {
        const armShare = p1((sim.byWeapon?.[arm] ?? 0) / total);
        bits.push(
          t("calc.feat.armShare@@this weapon: {{armShare}} of the damage", {
            armShare: armShare,
          }),
        );
      }
      if (kw && !loadoutRun && kw.values.length) {
        const on = kw.values.filter((x) => x > 0);
        const mean = on.length ? on.reduce((a, b) => a + b, 0) / on.length : 0;
        const count = n1(mean);
        const pct = n1((on.length / kw.values.length) * 100);
        if (p.kind === "dot" || p.id === "fastGunner")
          bits.push(
            t("calc.effect.simStacks@@Ø {{count}} stacks · {{pct}} % active", {
              count: count,
              pct: pct,
            }),
          );
        else
          bits.push(t("calc.effect.simActive@@{{pct}} % active", { pct: pct }));
      }
      if (share !== null && share !== undefined) {
        const statusShare = p1(share);
        bits.push(
          t(
            "calc.feat.statusShare@@target with the status: {{statusShare}} of the fight",
            { statusShare: statusShare },
          ),
        );
      }
      note = bits.join(" · ");
    }
    return (
      <FeatureRow
        key={`${arm}:activity`}
        id="activity"
        parts={[{ label: t("calc.feat.inFight@@In the fight"), value: "" }]}
        conditions={[]}
        status="simulated"
        note={note}
      />
    );
  };

  /** Branches of the keyword tree for the mods of the build: the mod's row and its status. */
  const itemRows = () => {
    if (!f || !f.items.length) return null;
    const views = props.modViews?.value ?? [];
    const prefix = props.modPrefix ?? MAIN_MODS;
    const info = sim?.effectInfo;
    const rows: {
      key: string;
      name: string;
      e: AttrEffect & { attrName: string };
      mode: string | undefined;
      note: string;
    }[] = [];
    const used = new Set<string>();
    const add = (
      sv: SlotView,
      en: SlotView["entries"][number],
      x: SlotView["entries"][number]["effects"][number],
    ) => {
      const id = modEffectKey(sv.slot, x.key, prefix);
      if (used.has(id)) return;
      used.add(id);
      const i = info?.[id];
      rows.push({
        key: id,
        name: en.title || sv.name,
        e: x,
        mode: i?.mode,
        note: i ? texts.simulated(i, x.maxStacks) : "",
      });
    };
    // the weapon mod of this keyword's family: its core effect is a branch of the keyword's tree
    for (const sv of views)
      if (
        sv?.slot === "weapon" &&
        f.keywordStatus &&
        sv.genre === f.keywordStatus
      )
        for (const en of sv.entries)
          if (en.key === "core") for (const x of en.effects) add(sv, en, x);
    // the other branches: the effect of a mod of the build with the same change node
    let matched = 0;
    for (const k of f.items) {
      const it = f.effects[k].effect;
      const src = new Set(it.sources ?? (it.source ? [it.source] : []));
      let found = false;
      for (const sv of views) {
        if (!sv) continue;
        for (const en of sv.entries)
          for (const x of en.effects) {
            const xs = x.sources ?? (x.source ? [x.source] : []);
            if (x.attr !== it.attr || !xs.some((y) => src.has(y))) continue;
            found = true;
            add(sv, en, x);
          }
      }
      if (found) matched++;
    }
    const rest = f.items.length - matched;
    return (
      <>
        {rows.map((x) => (
          <FeatureRow
            key={`${arm}:item:${x.key}`}
            id={`item:${x.key}`}
            parts={[
              {
                label: `${x.name}: ${effectLabel(x.e, x.e.attrName)}`,
                value: effectValue(x.e),
              },
            ]}
            conditions={conditionsOf(x.e)}
            status={
              x.mode === "simulated"
                ? "simulated"
                : x.mode === "scenario"
                  ? "scenario"
                  : x.mode === "assumed"
                    ? "assumed"
                    : "calculated"
            }
            note={
              x.mode === "simulated" || x.mode === "scenario"
                ? x.note
                : x.mode === "assumed"
                  ? t("calc.feat.itemAssumed@@set it on the mod's card")
                  : x.mode
                    ? t("calc.feat.always@@always active")
                    : t("calc.effect.simPending@@from the next run")
            }
          />
        ))}
        {rest > 0 && (
          <li
            class="text-muted-foreground/80 py-0.5 text-xs text-pretty"
            data-feature-items={rest}
          >
            {t(
              "calc.feat.items@@{{rest}} more branches of the keyword's tree belong to items that are not in this build (weapon mods, armor, other weapons' traits): they count only with those items.",
              { rest: rest },
            )}
          </li>
        )}
      </>
    );
  };

  const emptyText = (s: FeatureSection) => {
    switch (s.empty) {
      case "notRun":
        return t(
          "calc.feat.notRun@@no value of the damage model, or a part that the simulation cannot run (own damage hits, areas, orbs …)",
        );
      case "noKeyword":
        return t(
          "calc.feat.noKeyword@@the calculator has no formula for this keyword",
        );
      default:
        return f?.treeRuns
          ? t(
              "calc.feat.noValueTree@@no value of the damage model: the text says how the game behaves (the simulation runs the trait's tree)",
            )
          : t("calc.feat.noValue@@no value of the damage model");
    }
  };

  /** How the effects of the list under the text count (simulated, calculated, not counted). */
  const listStatus = (() => {
    if (!f) return "";
    const modes = new Set(
      f.loose.map(
        (k) =>
          sim?.featureInfo?.[featureInfoKey(arm, k)]?.mode ?? f.effects[k].mode,
      ),
    );
    const out: string[] = [];
    if (modes.has("simulated"))
      out.push(t("calc.feat.listSimulated@@simulated"));
    if (modes.has("calculated"))
      out.push(t("calc.feat.listCalculated@@calculated"));
    if ([...modes].some((m) => m !== "simulated" && m !== "calculated"))
      out.push(t("calc.feat.listNotCounted@@partly not counted"));
    return out.join(" · ");
  })();

  /** The rows of a section, or why it has none. */
  const sectionRows = (s: FeatureSection, header: boolean) => (
    <ul class="mt-1 flex flex-col">
      {header && s.keyword && formulaRow()}
      {header && s.keyword && activityRow()}
      {s.trigger && triggerRow()}
      {s.effects.map(effectRow)}
      {header && itemRows()}
      {s.empty === "seeList" && (
        <li
          class="flex flex-wrap items-center gap-2 py-0.5 text-xs"
          data-feature-empty="seeList"
        >
          <span
            class="text-muted-foreground bg-muted/60 inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium whitespace-nowrap"
            title={t(
              "calc.feat.listHint@@The calculator has these effects, but cannot match them to one sentence of the text.",
            )}
          >
            <LuListTree class="size-3" />
            {t("calc.feat.inList@@Effect in the list below")}
          </span>
          {listStatus && (
            <span class="text-muted-foreground text-pretty">{listStatus}</span>
          )}
        </li>
      )}
      {s.empty && s.empty !== "seeList" && (
        <li
          class="flex flex-wrap items-center gap-2 py-0.5 text-xs"
          data-feature-empty={s.empty}
        >
          <KindBadge kind="text" />
          <span class="text-muted-foreground text-pretty">{emptyText(s)}</span>
        </li>
      )}
    </ul>
  );

  // one view per paragraph; the note "English game text" once, below the last one
  const paraViews = v.traitText.paragraphs.map((x, i, all) => ({
    paragraphs: [x],
    tips: v.traitText.tips,
    fallback: v.traitText.fallback && i === all.length - 1,
  }));
  const blockedText = (f?.blocked ?? []).join(", ");
  const wKey = `${arm}:${v.traitName}`;

  return (
    <div class="flex flex-col gap-3" data-features={arm}>
      <SectionHeading>{t("calc.kw.features@@Weapon features")}</SectionHeading>
      {(v.feature || paraViews.length > 0) && (
        <div class="bg-background/60 overflow-hidden rounded-md border">
          {v.feature && (
            <div
              class="flex flex-col gap-0.5 border-b px-3 py-2"
              data-feature-section="header"
            >
              <span class="text-sm font-medium text-amber-400">
                [{v.feature.name}]
              </span>
              {v.feature.short && (
                <span class="text-sm">{v.feature.short}</span>
              )}
              {f?.header && sectionRows(f.header, true)}
            </div>
          )}
          {!v.feature && f?.header && (
            <div class="border-b px-3 py-2" data-feature-section="header">
              <span class="text-sm font-medium text-amber-400">
                [{v.keywordName}]
              </span>
              {sectionRows(f.header, true)}
            </div>
          )}
          <ul class="flex flex-col px-3 text-sm leading-relaxed">
            {paraViews.map((pv, i) => (
              <li
                key={`${wKey}:${i}`}
                data-feature-section={i}
                class="border-border/70 relative border-b border-dashed py-2 pl-5 before:absolute before:top-[0.95em] before:left-1 before:size-1.5 before:bg-zinc-400 before:content-[''] last:border-b-0"
              >
                <GameText key={`${wKey}:${i}`} view={pv} />
                {f?.sections[i] && sectionRows(f.sections[i], false)}
              </li>
            ))}
          </ul>
          {f && f.loose.length > 0 && (
            <div
              class="flex flex-col gap-0.5 border-t border-dashed px-3 py-2"
              data-feature-section="list"
            >
              <span class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {t("calc.feat.list@@Effects of this mechanic")}
              </span>
              <span class="text-muted-foreground/80 text-xs text-pretty">
                {t(
                  "calc.feat.listHint@@The calculator has these effects, but cannot match them to one sentence of the text.",
                )}
              </span>
              <ul class="flex flex-col">{f.loose.map(effectRow)}</ul>
            </div>
          )}
        </div>
      )}
      {blockedText && (
        <p
          class="text-muted-foreground/80 text-xs text-pretty"
          title={blockedText}
        >
          {t(
            "calc.feat.blocked@@The simulation cannot run some nodes of the trait's trees (what follows them is not counted): {{blockedText}}",
            { blockedText: blockedText },
          )}
        </p>
      )}
      {props.loadout && (
        <p class="text-muted-foreground text-xs text-pretty">
          {props.loadout === "melee"
            ? t(
                "calc.kw.loadoutMelee@@In the simulation the heavy attacks before the fight run the trait's logic tree (Fortress Warfare, buffs on the player); the status or buff stays after the switch.",
              )
            : t(
                "calc.kw.loadoutSecondary@@In the simulation the trait's logic tree runs while this weapon is in hand; a status on the target stays after the switch.",
              )}
        </p>
      )}
      {isStatus && props.psi <= 0 && !props.loadout && (
        <p class="text-alert flex items-center gap-1.5 text-xs">
          <LuAlertTriangle class="size-3.5 shrink-0" />
          {t(
            "calc.kw.needPsi@@Status DMG needs Psi Intensity: choose armor parts with Psi Intensity or enter it under Bonuses.",
          )}
        </p>
      )}
    </div>
  );
});
