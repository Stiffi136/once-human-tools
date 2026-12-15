import { $, component$, type NoSerialize, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuRotateCcw } from "@qwikest/icons/lucide";
import { inlineTranslate } from "qwik-speak";
import {
  DEFAULT_TARGET,
  TARGET_NUMBERS,
  type TargetNumber,
  type TargetState,
} from "../../lib/builds";
import {
  ENEMY_CLASSES,
  PRESET_CLASS,
  SPECIES,
  TARGET_PRESETS,
  TARGET_STATUSES,
  type EnemyClass,
  type Species,
  type TargetPreset,
} from "../../lib/target";
import { Hint } from "../common/hint";
import { Section } from "../common/section";
import { Button } from "../ui";
import { fieldClass } from "./effect-controls";
import { targetLabeler } from "./target-labels";
import { EnemySection } from "./enemy-panel";
import type { EnemyContext } from "./enemy-view";

export interface TargetPanelProps {
  /** The target of the build (a store: the inputs change it). */
  target: TargetState;
  /** Short summary for the header, e.g. "DMG vs target +12 %". */
  summary: string;
  /** Share of time with the status of the weapon's keyword, as text ("" without one). */
  keywordStatus: string;
  /** The enemies of the game data (undefined while they load or when the data has none). */
  enemies: Signal<NoSerialize<EnemyContext> | undefined>;
}

/** One percent input of the target. */
const TargetField = component$<{
  id: string;
  label: string;
  target: TargetState;
  field: TargetNumber;
  hint?: string;
}>(({ id, label, target, field, hint }) => (
  <div class="flex min-w-0 flex-col gap-1">
    <div class="flex h-4 items-center gap-1.5">
      <label
        for={id}
        title={label}
        class="text-muted-foreground truncate text-xs"
      >
        {label}
      </label>
      {hint && <Hint text={hint} />}
    </div>
    <div class="relative">
      <input
        id={id}
        type="number"
        inputMode="decimal"
        step="any"
        class={cn(
          fieldClass,
          "h-8 w-full pr-7 text-right tabular-nums",
          target[field] !== DEFAULT_TARGET[field] && "border-sky-400/60",
        )}
        value={target[field]}
        onInput$={(_, el) => (target[field] = el.value)}
      />
      <span class="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs">
        %
      </span>
    </div>
  </div>
));

/**
 * The target of the build: a preset (training dummy, normal, elite, leader, boss), enemy
 * class and species (which bonuses count), damage reduction and resistances, the body part,
 * and the statuses that the target always has.
 */
export const TargetPanel = component$<TargetPanelProps>((props) => {
  const t = inlineTranslate();
  const tg = props.target;

  const names = targetLabeler();
  const presetName = names.preset;
  const className = names.enemyClass;
  const speciesName = names.species;
  const statusName = names.status;
  const label: Record<TargetNumber, string> = {
    damageReduction: t("calc.target.damageReduction@@DMG reduction"),
    vulnerability: t("calc.target.vulnerability@@Vulnerability (own)"),
    weakPartRate: t("calc.target.weakPartRate@@Weakspot part"),
    physicsResist: t("calc.target.physicsResist@@Physical resistance"),
    blazeResist: t("calc.target.blazeResist@@Blaze resistance"),
    frostResist: t("calc.target.frostResist@@Frost resistance"),
    shockResist: t("calc.target.shockResist@@Shock resistance"),
    blastResist: t("calc.target.blastResist@@Blast resistance"),
    weaponResist: t("calc.target.weaponResist@@Weapon DMG reduction"),
    statusResist: t("calc.target.statusResist@@Status DMG reduction"),
    critDmgReduction: t("calc.target.critDmgReduction@@Crit DMG reduction"),
    weakspotDmgReduction: t(
      "calc.target.weakspotDmgReduction@@Weakspot DMG reduction",
    ),
    partRate: t("calc.target.partRate@@Body part"),
  };
  const hint: Partial<Record<TargetNumber, string>> = {
    damageReduction: t(
      "calc.target.damageReductionHint@@The target's general DMG reduction (ignore_dam_rate): the formula takes (1 + Vulnerability − DMG reduction).",
    ),
    physicsResist: t(
      "calc.target.resistHint@@Less damage of this element (element_type_ignore_dam_rate). Bullets, Shrapnel and Bounce are physical.",
    ),
    weaponResist: t(
      "calc.target.weaponResistHint@@Less weapon damage: bullets, Shrapnel and Bounce.",
    ),
    statusResist: t(
      "calc.target.statusResistHint@@Less status damage: Burn, Power Surge, Frost Vortex, Unstable Bomber.",
    ),
    partRate: t(
      "calc.target.partRateHint@@Damage factor of the body part you hit (100 % = normal). Counts for bullets, Shrapnel and Bounce.",
    ),
    weakPartRate: t(
      "calc.target.weakPartRateHint@@Damage factor of the part that your weakspot hits hit (an enemy's weak part); empty: the same as “Body part”.",
    ),
    vulnerability: t(
      "calc.target.vulnerabilityHint@@The target's own Vulnerability (hurt_deepen_rate of an enemy's buff): added to your Vulnerability.",
    ),
  };

  const isPreset = (p: TargetPreset) =>
    !tg.enemy &&
    tg.enemyClass === PRESET_CLASS[p] &&
    (p !== "dummy" || tg.species === "any");

  const applyPreset = $((p: TargetPreset) => {
    tg.enemyClass = PRESET_CLASS[p];
    for (const k of TARGET_NUMBERS) tg[k] = DEFAULT_TARGET[k];
    // a preset replaces an enemy of the game data
    tg.enemy = null;
    tg.immune = [];
    if (p === "dummy") {
      tg.species = "any";
      tg.statuses = [];
    }
  });

  const selectClass = cn(fieldClass, "text-foreground h-8 w-full");
  const immuneName: Record<string, string> = {
    all: t("calc.target.immuneAll@@all damage"),
    weapon: t("calc.target.immuneWeapon@@weapon damage"),
    status: t("calc.target.immuneStatus@@status damage"),
    physics: t("calc.target.immunePhysics@@physical damage"),
    blaze: t("calc.target.immuneBlaze@@Blaze damage"),
    frost: t("calc.target.immuneFrost@@Frost damage"),
    shock: t("calc.target.immuneShock@@Shock damage"),
    blast: t("calc.target.immuneBlast@@Blast damage"),
  };
  const immuneList = tg.immune.map((x) => immuneName[x]).join(", ");

  return (
    <Section
      step="4"
      title={t("calc.target.heading@@Target")}
      hint={t(
        "calc.target.hint@@Whom you shoot at. Bonuses against an enemy class or a species count only if the target fits. Damage reduction and resistances lower the damage. Everything counts in the result, the simulation and the comparison.",
      )}
      contentClass="flex flex-col gap-4"
    >
      <div q:slot="actions" class="flex items-center gap-2">
        {props.summary && (
          <span class="text-muted-foreground text-xs tabular-nums">
            {props.summary}
          </span>
        )}
        <Button
          size="sm"
          look="ghost"
          class="text-muted-foreground h-7 gap-1.5 px-2.5 text-xs"
          onClick$={() => applyPreset("dummy")}
        >
          <LuRotateCcw class="size-3.5" />
          {t("calc.reset@@Reset")}
        </Button>
      </div>

      {/* presets */}
      <div class="flex flex-col gap-1.5">
        <div
          role="radiogroup"
          aria-label={t("calc.target.presets@@Presets")}
          class="bg-background grid grid-cols-5 gap-1 rounded-md border p-0.5 text-xs"
        >
          {TARGET_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={isPreset(p)}
              class={cn(
                "focus-visible:ring-ring h-7 rounded-sm px-2 font-medium focus-visible:ring-1 focus-visible:outline-hidden",
                isPreset(p)
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
              onClick$={() => applyPreset(p)}
            >
              {presetName[p]}
            </button>
          ))}
        </div>
        <p class="text-muted-foreground text-[11px] leading-snug text-pretty">
          {t(
            "calc.target.presetHint@@Presets set the enemy class of the game data (unit_prototype: normal 1, elite 2, boss 3, leader 5) and reset the numbers. The game data has no DMG reduction or resistances per class (single enemies have their own buffs): enter known values yourself. Training dummy: class not set, your highest enemy-type bonus counts (as in older versions).",
          )}
        </p>
      </div>

      {/* an enemy of the game data */}
      <fieldset class="flex flex-col gap-2">
        <legend class="flex items-center gap-1.5 pb-2 text-xs font-semibold tracking-wide uppercase">
          {t("calc.enemy.heading@@Enemy of the game data")}
          <Hint
            text={t(
              "calc.enemy.hint@@An enemy sets the class, species, DMG reduction, resistances and body parts of its game data (you can change them below), its HP and its immunity phases. The result shows the time to kill. Without an enemy the target is the training dummy of older versions.",
            )}
          />
        </legend>
        <EnemySection target={tg} enemies={props.enemies} />
        {tg.immune.length > 0 && (
          <p class="text-muted-foreground text-[11px]" data-target-immune>
            {t("calc.target.immune@@Immune to: {{list}}", {
              list: immuneList,
            })}
          </p>
        )}
      </fieldset>

      {/* class and species */}
      <div class="grid grid-cols-2 gap-x-3 gap-y-2.5">
        <label class="flex min-w-0 flex-col gap-1 text-xs">
          <span class="text-muted-foreground flex h-4 items-center gap-1.5">
            {t("calc.target.classLabel@@Enemy class")}
            <Hint
              text={t(
                "calc.target.classHint@@DMG bonuses against Normal (E101), Elite (E99), Leader (E102) or Boss (E100) enemies count only for that class. In the game's English text E100 and E102 are both called “Boss Enemies”: E102 is the leader class (chief elites, between elite and boss).",
              )}
            />
          </span>
          <select
            class={selectClass}
            value={tg.enemyClass}
            onChange$={(_, el) => (tg.enemyClass = el.value as EnemyClass)}
          >
            {ENEMY_CLASSES.map((c) => (
              <option key={c} value={c} selected={tg.enemyClass === c}>
                {className[c]}
              </option>
            ))}
          </select>
        </label>
        <label class="flex min-w-0 flex-col gap-1 text-xs">
          <span class="text-muted-foreground flex h-4 items-center gap-1.5">
            {t("calc.target.speciesLabel@@Species")}
            <Hint
              text={t(
                "calc.target.speciesHint@@DMG bonuses against a species (E54–E61) and crit bonuses against it (E80–E95) count only for that species.",
              )}
            />
          </span>
          <select
            class={selectClass}
            value={tg.species}
            onChange$={(_, el) => (tg.species = el.value as Species)}
          >
            {SPECIES.map((x) => (
              <option key={x} value={x} selected={tg.species === x}>
                {speciesName[x]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* statuses */}
      <fieldset class="flex flex-col gap-2">
        <legend class="flex items-center gap-1.5 pb-2 text-xs font-semibold tracking-wide uppercase">
          {t("calc.target.statuses@@Status of the target")}
          <Hint
            text={t(
              "calc.target.statusesHint@@Mark a status that the target always has (e.g. a team mate keeps it burning). The status of your weapon's keyword comes from the fight: the simulation counts the bonus only while the target has it; the average model uses its share of time.",
            )}
          />
        </legend>
        <div class="flex flex-wrap gap-x-4 gap-y-2 text-xs">
          {TARGET_STATUSES.map((s) => (
            <label key={s} class="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                class="accent-primary size-3.5"
                checked={tg.statuses.includes(s)}
                onChange$={(_, el) => {
                  const on = el.checked;
                  const rest = tg.statuses.filter((x) => x !== s);
                  tg.statuses = on
                    ? TARGET_STATUSES.filter((x) => x === s || rest.includes(x))
                    : rest;
                }}
              />
              {statusName[s]}
            </label>
          ))}
        </div>
        {props.keywordStatus && (
          <p class="text-muted-foreground text-[11px]">{props.keywordStatus}</p>
        )}
      </fieldset>

      {/* reduction and resistances */}
      <fieldset class="flex flex-col gap-2">
        <legend class="pb-2 text-xs font-semibold tracking-wide uppercase">
          {t("calc.target.defence@@DMG reduction and resistances")}
        </legend>
        <div class="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-3 gap-y-2.5">
          {TARGET_NUMBERS.map((k) => (
            <TargetField
              key={k}
              id={`t-${k}`}
              label={label[k]}
              target={tg}
              field={k}
              hint={hint[k]}
            />
          ))}
        </div>
      </fieldset>
    </Section>
  );
});
