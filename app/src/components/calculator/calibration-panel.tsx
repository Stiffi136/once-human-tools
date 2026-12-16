import {
  scenarioDecides,
  scenarioRule,
  type Scenario,
} from "../../lib/scenario";
import {
  $,
  component$,
  useComputed$,
  useSignal,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuBan, LuFileCog, LuX } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import {
  cardDamage,
  cardSubBase,
  cardSubValue,
  defaultCalibState,
  rollFromCard,
  subFromCard,
  switchPrint,
  WEAPON_STAT_ATTRS,
  type CardBase,
  type CalibState,
} from "../../lib/calibration";
import type { EffectSetting } from "../../lib/buff-effects";
import { Hint } from "../common/hint";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import { GameIcon } from "../game-icon/game-icon";
import { Button } from "../ui";
import { MAIN_ATTR } from "./bucket-labels";
import {
  calibOptions,
  calibView,
  type CalibContext,
  type CalibEffectView,
} from "./calibration-view";
import {
  conditionLabeler,
  conditionLabels,
  unavailableNoter,
} from "./cond-labels";
import { EffectRow, KindBadge, fieldClass } from "./effect-controls";
import { effectTexts } from "./effect-texts";
import type { SimView } from "./sim-calc";
import { GameText, SectionHeading } from "./game-text";
import type { RichView } from "./rich-view";

export interface CalibrationPanelProps {
  /** Game data of the calibrations (calibContext(await loadCalibrations(...))). */
  ctx: Signal<NoSerialize<CalibContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  /** The calibration of the weapon (a store: the panel changes it). */
  state: CalibState;
  /** weapon_type of the weapon (the blueprints of this type are offered). */
  weaponType: number;
  /** "main" or "secondary": marks of the panel for the browser check. */
  slot: string;
  /** Display names of the buckets (see bucketLabels in bucket-labels.ts). */
  labels?: Record<string, string>;
  /** The combat scenario of the build (the hit rate decides Frugal Style); missing: none. */
  scenario?: Signal<Scenario | null>;
  /** The simulation of the build: the style's effects that it runs (keys "calib:0", secondary "calib2:0"). */
  sim?: Signal<SimView | null>;
  /**
   * The weapon card's base values at the weapon's tier, star and bullet (cardBaseOf): the fields
   * "on card" set the sliders from the card's values. Missing: no fields.
   */
  card?: CardBase | null;
}

/** The note of a card field after an input (shown while the slider keeps the value it set). */
interface CardNote {
  field: "attack" | "sub";
  /** Base values and sub-attribute of the input (another tier, star or bullet: no note). */
  key: string;
  /** The value that the field set. */
  value: number;
  status: "ok" | "below" | "above" | "inexact";
  input: number;
  /** The value that the card needs (roll or sub-attribute) and the rolls that give the card value. */
  need: number;
  lo: number;
  hi: number;
}

/** A number typed in a card field: "1,883", "1.883", "23,3 %" (null: none). */
function cardNumber(text: string, integer: boolean): number | null {
  const s = text.replace(/[%\s]/g, "");
  if (!s) return null;
  if (integer) {
    const d = s.replace(/[^0-9]/g, "");
    return d ? Number(d) : null;
  }
  const x = Number(s.replace(",", "."));
  return Number.isFinite(x) ? x : null;
}

/**
 * The calibration of a gun: the blueprint (style and quality), its Attack roll and its
 * sub-attribute with sliders in the range of the game data (default: the maximum), and the
 * effects of the style. The values count only for this weapon (see lib/calibration.ts).
 */
export const CalibrationPanel = component$<CalibrationPanelProps>(
  ({ ctx, status, state, weaponType, slot, labels, scenario, sim, card }) => {
    const t = inlineTranslate();
    const unNote = unavailableNoter();
    const fn = useFormatNumber();
    const condLabel = conditionLabeler();
    const texts = effectTexts(fn);
    // the keys of the style's effects in the result (sim-calc: "calib", secondary weapon "calib2")
    const simPrefix = slot === "secondary" ? "calib2" : "calib";

    const options = useComputed$(() =>
      ctx.value ? calibOptions(ctx.value, weaponType) : [],
    );
    const view = useComputed$(() =>
      ctx.value
        ? calibView(ctx.value, state, weaponType, scenario?.value ?? null)
        : null,
    );

    // last state before "no calibration": comes back when the same blueprint is chosen again
    // (running state only, not saved in the build)
    const parked = useSignal<CalibState | null>(null);
    // the note of the last input in a card field
    const cardNote = useSignal<CardNote | null>(null);

    const pick = $((id: string) => {
      const byId = ctx.value?.data.byId;
      const next = (id && byId?.get(id)) || null;
      const from = (state.print && byId?.get(state.print)) || null;
      if (!next) {
        if (from) parked.value = { ...state, effects: { ...state.effects } };
        switchPrint(state, null, null);
      } else if (from) {
        switchPrint(state, next, from);
      } else if (parked.value?.print) {
        // restore through the old blueprint, so the rolls follow the new range
        const old = byId?.get(parked.value.print) ?? null;
        Object.assign(state, defaultCalibState(), parked.value);
        switchPrint(state, next, old);
      } else {
        switchPrint(state, next, null);
      }
    });

    const p1 = (x: number, sign = true) =>
      `${sign && x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
    const bucketLabel = (b: string) => labels?.[b] ?? b;
    const qualityName = (q: number) =>
      q === 4
        ? t("calc.rarity.legendary@@Legendary")
        : q === 3
          ? t("calc.rarity.epic@@Epic")
          : q === 2
            ? t("calc.rarity.rare@@Rare")
            : t("calc.rarity.fine@@Fine");
    const subLabel = (kind: string, name: string) =>
      kind === "elementalDmg"
        ? t("calib.elemental@@Elemental DMG (all elements)")
        : labels?.[kind] || name;
    const statLabel = (attr: string) => {
      switch (WEAPON_STAT_ATTRS[attr]) {
        case "range":
          return t("calib.stat.range@@Range");
        case "draw":
          return t("calib.stat.draw@@Draw speed");
        case "holster":
          return t("calib.stat.holster@@Holster speed");
        default:
          return "";
      }
    };

    const v = view.value;
    const opts = options.value;
    const general = opts.filter((o) => !o.seasonal);
    const seasonal = opts.filter((o) => o.seasonal);
    const printId = state.print;
    const known = !!v;

    /** One effect of the style: switch, value, conditions, stacks and uptime (an assumption). */
    const effectRow = (e: CalibEffectView) => {
      const x = e.effect;
      const key = e.key;
      const set = state.effects[key] ?? e.setting;
      const stat = statLabel(x.attr);
      const label = stat
        ? stat
        : bucketLabel(x.bucket) +
          (MAIN_ATTR.has(x.attr) ? "" : ` (${e.attrName})`);
      const perStack = p1(x.perStack);
      const stacksMax = x.maxStacks;
      const value = [
        x.value !== 0 ? p1(x.value) : "",
        x.perStack !== 0
          ? t("armor.perStack@@{{v}} per stack, max. {{n}}", {
              v: perStack,
              n: stacksMax,
            })
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      const conditions = conditionLabels(condLabel, x.conditions);
      if (x.duration > 0)
        conditions.push(`${fn(x.duration, { maximumFractionDigits: 1 })} s`);
      const conditional =
        x.conditions.length > 0 || x.duration > 0 || x.perStack !== 0;
      const maxStacks = x.maxStacks;
      // decided by the scenario (Frugal Style: the share of the misses)
      const sc = scenario?.value ?? null;
      const decided = !!sc && scenarioDecides(x, sc);
      const share = decided ? (scenarioRule(x, sc!)?.share ?? 0) : 0;
      // the simulation runs the style's tree: its mode and activity (before the first run: as before)
      const info = sim?.value?.effectInfo[`${simPrefix}:${key.split(":")[1]}`];
      return (
        <EffectRow
          key={`${slot}:${printId}:${key}`}
          parts={[{ label, value }]}
          conditions={conditions}
          setting={{ on: set.on, stacks: set.stacks, uptime: set.uptime }}
          maxStacks={maxStacks}
          conditional={conditional}
          mode={
            info?.mode ??
            (decided ? "scenario" : conditional ? "assumed" : "static")
          }
          simText={
            info && info.mode !== "scenario"
              ? texts.simulated(info, x.maxStacks)
              : decided
                ? fn(share, { style: "percent", maximumFractionDigits: 1 })
                : undefined
          }
          onChange$={$((next: EffectSetting) => {
            state.effects[key] = { ...next };
          })}
        />
      );
    };

    const counted = v ? v.effects.filter((e) => e.inModel) : [];
    const outside = v ? v.effects.filter((e) => !e.inModel) : [];
    const rich: RichView | null = v
      ? {
          paragraphs: v.rich.paragraphs,
          tips: v.rich.tips,
          fallback: v.rich.fallback,
        }
      : null;
    const icons = v ? [...v.icons] : [];
    const kind = v ? (v.kind === "auto" ? "auto" : "text") : "text";
    const quality = v ? Number(v.quality) : 0;
    // Attack of the calibration (docs/research.md, "Calibrations", "Attack: two levels"): the roll
    // multiplies the weapon's own Attack; the style's Attack is one of the build's Attack % (one sum
    // with the bullet, mods, sets, cradle and food) that multiplies it
    const styleAttack = counted
      .filter((e) => e.effect.bucket === "attackPct" && e.setting.on)
      .reduce((a, e) => a + e.value, 0);
    const attackRoll = v?.attack ? v.attack.value : 0;
    const sub = v?.subs.find((s) => s.id === v.sub) ?? null;
    // the weapon card: its DMG for the roll and the sub-attribute's value with the base
    const base = card ?? null;
    const baseKey = base
      ? `${base.attack}|${base.ammoAttack}|${base.critRate}|${base.critDmg}|${base.weakspotDmg}`
      : "";
    const cardDmg = base && v?.attack ? cardDamage(base, attackRoll) : null;
    const subBase = sub && base ? cardSubBase(sub.kind, base) : null;
    const subCard =
      sub && v && subBase !== null
        ? cardSubValue(sub.kind, base, v.subValue)
        : null;
    const subName = sub ? subLabel(sub.kind, sub.name) : "";
    const subCardText =
      subCard !== null
        ? fn(subCard * 100, {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1,
          })
        : "";
    const note = cardNote.value;
    const attackNote =
      note &&
      v?.attack &&
      note.field === "attack" &&
      note.key === baseKey &&
      Math.abs(note.value - attackRoll) < 5e-4
        ? note
        : null;
    const subNote =
      note &&
      sub &&
      v &&
      note.field === "sub" &&
      note.key === `${baseKey}|${sub.id}` &&
      Math.abs(note.value - v.subValue) < 5e-4
        ? note
        : null;
    const cardHelp = t(
      "calib.cardHelp@@Value from the weapon card in the game. The card shows DMG = base of tier and stars × (1 + roll) × (1 + Attack % of the loaded bullet); the style's Attack, mods and armor are not on it. The slider is set from the value (steps of 0.1 %).",
    );
    // plain copies for the handlers (no view object in their closures)
    const attackRange = v?.attack
      ? { min: v.attack.min, max: v.attack.max }
      : null;
    const subRange = sub
      ? { id: sub.id, kind: sub.kind, min: sub.min, max: sub.max }
      : null;
    const subBaseText = subBase !== null ? p1(subBase, false) : "";
    const subHelp =
      subBase !== null
        ? t(
            "calib.cardSubHelp@@Value from the weapon card in the game. The card adds the weapon's base value ({{base}} at this star) to the sub-attribute. The slider is set from the value.",
            { base: subBaseText },
          )
        : "";
    // the note of the last input (one at a time): the texts of its numbers
    const shownNote = attackNote ?? subNote;
    const noteRange = shownNote?.field === "attack" ? attackRange : subRange;
    const noteCard = String(shownNote?.input ?? "");
    const noteLo = p1(shownNote?.lo ?? 0, false);
    const noteHi = p1(shownNote?.hi ?? 0, false);
    const noteRoll = p1(shownNote?.value ?? 0, false);
    const noteNeed = p1(shownNote?.need ?? 0, false);
    const noteMin = p1(noteRange?.min ?? 0, false);
    const noteMax = p1(noteRange?.max ?? 0, false);
    const noteText = !shownNote
      ? ""
      : shownNote.status === "ok"
        ? shownNote.field === "attack" && shownNote.hi - shownNote.lo > 1e-9
          ? t(
              "calib.cardRollRange@@The card value {{card}} fits the rolls {{lo}} – {{hi}}: set to {{roll}}.",
              { card: noteCard, lo: noteLo, hi: noteHi, roll: noteRoll },
            )
          : ""
        : shownNote.status === "inexact"
          ? t(
              "calib.cardInexact@@No roll gives exactly {{card}}: set to the nearest roll, {{roll}}. Check the tier, the stars and the ammunition.",
              { card: noteCard, roll: noteRoll },
            )
          : t(
              "calib.cardOutside@@The card value needs {{need}}, outside {{min}} – {{max}}: set to {{value}}. Check the tier, the stars and the ammunition.",
              { need: noteNeed, min: noteMin, max: noteMax, value: noteRoll },
            );
    const attackNoteText = attackNote ? noteText : "";
    const subNoteText = !attackNote && subNote ? noteText : "";
    const decimalComma = fn(1.5, { minimumFractionDigits: 1 }).includes(",");
    const setAttackFromCard = $((text: string) => {
      const b = card ?? null;
      const range = attackRange;
      const x = cardNumber(text, true);
      const r = x !== null && range ? rollFromCard(x, b, range) : null;
      if (!r || x === null) return;
      state.attack = r.value;
      cardNote.value = {
        field: "attack",
        key: baseKey,
        value: r.value,
        status: r.status,
        input: x,
        need: r.status === "below" ? r.hi : r.lo,
        lo: r.lo,
        hi: r.hi,
      };
    });
    const setSubFromCard = $((text: string) => {
      const b = card ?? null;
      const s = subRange;
      const x = cardNumber(text, false);
      const r = x !== null && s ? subFromCard(x / 100, s.kind, b, s) : null;
      if (!r || x === null || !s) return;
      state.subValue = r.value;
      cardNote.value = {
        field: "sub",
        key: `${baseKey}|${s.id}`,
        value: r.value,
        status: r.status,
        input: x,
        need: r.raw,
        lo: r.raw,
        hi: r.raw,
      };
    });
    const rollText = p1(attackRoll, false);
    const styleText = p1(styleAttack);
    // with the card's base values: the weapon's Attack and the Attack with the style and the bullet
    const weaponAttack = base ? base.attack * (1 + attackRoll) : 0;
    const ammoText = base ? p1(base.ammoAttack) : "";
    const sumShare = styleAttack + (base?.ammoAttack ?? 0);
    const sumText = `${sumShare < 0 ? "−" : "+"} ${p1(Math.abs(sumShare), false)}`;
    const n0 = (x: number) => fn(Math.round(x));
    const baseText = base ? n0(base.attack) : "";
    const weaponText = n0(weaponAttack);
    const attackText = n0(weaponAttack * (1 + sumShare));

    return (
      <div
        class="flex flex-col gap-2 border-t pt-3"
        data-calib-panel={slot}
        data-calib-print={printId}
      >
        <div class="flex flex-wrap items-center gap-2">
          <SectionHeading>{t("calib.heading@@Calibration")}</SectionHeading>
          <Hint
            text={t(
              "calib.hint@@Since update 2.3.1 a calibration blueprint is added when the weapon is crafted: one per weapon. It has a style (the main effect), an Attack bonus and one sub-attribute. The values count only for this weapon, also when you switch weapons. Rolls: the range of the game data, the maximum by default.",
            )}
          />
          {status.value === "error" && (
            <span class="text-alert text-xs">
              {t("calib.loadError@@The calibrations could not be read.")}
            </span>
          )}
          <select
            class={cn(fieldClass, "ml-auto max-w-72 min-w-48")}
            data-calib-select={slot}
            aria-label={t("calib.choose@@Calibration blueprint")}
            value={printId}
            disabled={!ctx.value}
            onChange$={(_, el) => pick(el.value)}
          >
            <option value="" selected={!printId}>
              {t("calib.none@@– no calibration –")}
            </option>
            {general.length > 0 && (
              <optgroup label={t("calib.general@@General styles")}>
                {general.map((o) => (
                  <option key={o.id} value={o.id} selected={o.id === printId}>
                    {`${o.style} · ${qualityName(o.quality)}`}
                  </option>
                ))}
              </optgroup>
            )}
            {seasonal.length > 0 && (
              <optgroup label={t("calib.seasonal@@Seasonal styles")}>
                {seasonal.map((o) => (
                  <option key={o.id} value={o.id} selected={o.id === printId}>
                    {`${o.style} · ${qualityName(o.quality)}`}
                  </option>
                ))}
              </optgroup>
            )}
            {printId && !known && (
              <option value={printId} selected>
                {t("calib.unknown@@Unknown blueprint ({{id}})", {
                  id: printId,
                })}
              </option>
            )}
          </select>
          {printId && (
            <Button
              size="sm"
              look="ghost"
              class="text-muted-foreground size-7 p-0"
              data-calib-remove={slot}
              aria-label={t("calib.remove@@Remove the calibration")}
              title={t("calib.remove@@Remove the calibration")}
              onClick$={() => pick("")}
            >
              <LuX class="size-3.5" />
            </Button>
          )}
        </div>

        {!v ? (
          <p class="text-muted-foreground text-xs">
            {opts.length
              ? t(
                  "calib.empty@@No calibration. Choose a blueprint of this weapon type: its style, Attack bonus and sub-attribute go into the result.",
                )
              : ctx.value
                ? t(
                    "calib.noneForType@@No calibration blueprint for this weapon type.",
                  )
                : ""}
          </p>
        ) : (
          <div
            key={`${slot}:${printId}`}
            class="bg-background/60 flex flex-col rounded-md border"
            data-calib-card={slot}
          >
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-2">
              <GameIcon
                key={`${slot}:${printId}:icon`}
                name={icons}
                class="size-9 shrink-0"
              >
                <LuFileCog class="size-4" />
              </GameIcon>
              <div class="flex min-w-36 flex-1 flex-col">
                <span
                  class={cn(
                    "text-sm leading-tight font-semibold",
                    qualityOf(ITEM_QUALITY, quality).text,
                  )}
                  data-calib-style={slot}
                >
                  {v.style}
                </span>
                <span class="text-muted-foreground text-xs">
                  {qualityName(quality)}
                  {v.seasonal && ` · ${t("calib.seasonalShort@@seasonal")}`}
                  {` · ${v.name}`}
                </span>
              </div>
              <KindBadge key={`${slot}:${printId}:kind`} kind={kind} />
            </div>
            <div class="flex flex-col gap-2 px-3 py-2.5">
              {rich && (
                <GameText
                  key={`${slot}:${printId}:text`}
                  view={rich}
                  class="text-muted-foreground text-sm"
                />
              )}
              {v.otherWeapon && (
                <p class="text-alert flex items-start gap-1.5 text-xs">
                  <LuBan class="mt-0.5 size-3 shrink-0" />
                  {t(
                    "calib.otherWeapon@@This blueprint is for another weapon type: it does not count.",
                  )}
                </p>
              )}
              {counted.length > 0 && (
                <ul class="flex flex-col">{counted.map(effectRow)}</ul>
              )}
              {outside.length > 0 && (
                <p class="text-muted-foreground/80 text-xs">
                  {t("armor.notInModel@@Not in the damage model:")}{" "}
                  {Array.from(
                    new Set(
                      outside.map((e) => `${e.attrName}${unNote(e.effect)}`),
                    ),
                  ).join(", ")}
                </p>
              )}

              {v.attack && (
                <label class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span class="w-44 font-medium">
                    {t("calib.attack@@Attack (Weapon DMG bonus)")}
                  </span>
                  <input
                    type="range"
                    min={v.attack.min}
                    max={v.attack.max}
                    step={0.001}
                    value={attackRoll}
                    data-calib-attack={slot}
                    class="accent-primary h-1 w-40 cursor-pointer"
                    onInput$={(_, el) => {
                      state.attack = Number(el.value);
                    }}
                  />
                  <span class="text-data-ref w-16 tabular-nums">
                    {p1(attackRoll)}
                  </span>
                  <span class="text-muted-foreground text-xs tabular-nums">
                    {`${p1(v.attack.min, false)} – ${p1(v.attack.max, false)}`}
                  </span>
                </label>
              )}
              {v.attack && cardDmg !== null && (
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span class="text-muted-foreground flex w-44 items-center gap-1.5">
                    {t("calib.cardDmg@@DMG on card")}
                    <Hint text={cardHelp} />
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={String(cardDmg)}
                    data-calib-card-dmg={slot}
                    aria-label={t("calib.cardDmg@@DMG on card")}
                    class={cn(fieldClass, "w-24 tabular-nums")}
                    onChange$={async (_, el) => {
                      await setAttackFromCard(el.value);
                      if (card && attackRange)
                        el.value = String(
                          cardDamage(card, state.attack ?? attackRange.max),
                        );
                    }}
                    onKeyDown$={(e, el) => {
                      if (e.key === "Enter") el.blur();
                    }}
                  />
                  {attackNoteText && (
                    <span
                      class={cn(
                        "text-xs",
                        attackNote?.status === "ok"
                          ? "text-muted-foreground"
                          : "text-alert",
                      )}
                      data-calib-card-note={slot}
                    >
                      {attackNoteText}
                    </span>
                  )}
                </div>
              )}

              {v.subs.length > 0 && (
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <select
                    class={cn(fieldClass, "w-44")}
                    data-calib-sub={slot}
                    aria-label={t("calib.sub@@Sub-attribute")}
                    value={v.sub}
                    onChange$={(_, el) => {
                      state.sub = el.value;
                      state.subValue = null;
                    }}
                  >
                    {v.subs.map((s) => (
                      <option key={s.id} value={s.id} selected={s.id === v.sub}>
                        {subLabel(s.kind, s.name)}
                      </option>
                    ))}
                  </select>
                  {sub && (
                    <>
                      <input
                        type="range"
                        min={sub.min}
                        max={sub.max}
                        step={0.001}
                        value={v.subValue}
                        data-calib-subvalue={slot}
                        aria-label={t(
                          "calib.subValue@@Value of the sub-attribute",
                        )}
                        class="accent-primary h-1 w-40 cursor-pointer"
                        onInput$={(_, el) => {
                          state.subValue = Number(el.value);
                        }}
                      />
                      <span class="text-data-ref w-16 tabular-nums">
                        {p1(v.subValue)}
                      </span>
                      <span class="text-muted-foreground text-xs tabular-nums">
                        {`${p1(sub.min, false)} – ${p1(sub.max, false)}`}
                      </span>
                    </>
                  )}
                </div>
              )}
              {sub && subCard !== null && (
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span class="text-muted-foreground flex w-44 items-center gap-1.5">
                    {t("calib.cardSub@@{{name}} on card", { name: subName })}
                    <Hint text={subHelp} />
                  </span>
                  <span class="flex items-center gap-1">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={subCardText}
                      data-calib-card-sub={slot}
                      aria-label={t("calib.cardSub@@{{name}} on card", {
                        name: subName,
                      })}
                      class={cn(fieldClass, "w-20 tabular-nums")}
                      onChange$={async (_, el) => {
                        await setSubFromCard(el.value);
                        const s = subRange;
                        const c = s
                          ? cardSubValue(
                              s.kind,
                              card ?? null,
                              state.subValue ?? s.max,
                            )
                          : null;
                        if (c === null) return;
                        const txt = (c * 100).toFixed(1);
                        el.value = decimalComma ? txt.replace(".", ",") : txt;
                      }}
                      onKeyDown$={(e, el) => {
                        if (e.key === "Enter") el.blur();
                      }}
                    />
                    <span class="text-muted-foreground text-xs">%</span>
                  </span>
                  {subNoteText && (
                    <span
                      class="text-alert text-xs"
                      data-calib-card-note={slot}
                    >
                      {subNoteText}
                    </span>
                  )}
                </div>
              )}

              {v.attack && (
                <p
                  class="text-muted-foreground text-xs"
                  data-calib-attack-sum={slot}
                >
                  {base
                    ? t(
                        "calib.attackLevels@@Attack of the weapon: {{base}} × (1 + {{roll}} roll) = {{weapon}}. The style's {{style}} and the bullet's {{ammo}} add up with the other Attack % of the build (mods, sets, cradle, food); the sum multiplies the weapon's Attack: {{weapon}} × (1 {{sum}}) = {{attack}} before the other Attack %.",
                        {
                          base: baseText,
                          roll: rollText,
                          weapon: weaponText,
                          style: styleText,
                          ammo: ammoText,
                          sum: sumText,
                          attack: attackText,
                        },
                      )
                    : t(
                        "calib.attackLevelsShort@@Attack of the weapon: × (1 + {{roll}} roll). The style's {{style}} adds up with the other Attack % of the build (bullet, mods, sets, cradle, food); the sum multiplies the weapon's Attack.",
                        { roll: rollText, style: styleText },
                      )}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    );
  },
);
