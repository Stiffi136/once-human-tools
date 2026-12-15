/**
 * The secondary and the melee weapon of a build (tabs of the weapon section) and the plan of the
 * weapon switches (see docs/research.md, "Weapon swap").
 *
 * Qwik pitfall (docs/development.md): the panels get plain copies of the weapon data, and the children that
 * show a weapon get a `key` with the weapon and its upgrade state.
 */
import {
  $,
  component$,
  type NoSerialize,
  type QRL,
  type Signal,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuCrosshair, LuReplace, LuSwords } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import {
  addInventoryItem,
  inInventory,
  weaponItem,
  type InventoryItem,
  type MeleeState,
  type SecondaryState,
  type SwapPlanState,
} from "../../lib/builds";
import type { KillCycle, SimPlanResult } from "../../lib/simulation";
import { DEFAULT_SWING_TIMES } from "../../lib/builds";
import type { MeleeWeapon, Weapon } from "../../lib/weapons";
import { EmptyState } from "../common/empty-state";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import { Segmented } from "../common/segmented";
import { GameIcon } from "../game-icon/game-icon";
import { Badge, Button, Switch } from "../ui";
import { STALE_DIM } from "./calc-status";
import type { TraitView } from "./build-calc";
import { fieldClass } from "./effect-controls";
import type { KillCheck } from "./kill-calc";
import { SectionHeading } from "./game-text";
import { InventoryButton } from "./inventory-button";
import { ModPanel } from "./mod-panel";
import type { ModContext, SlotView } from "./mod-view";
import { SECONDARY_MODS, type SimView } from "./sim-calc";
import { swapTexts } from "./swap-texts";
import { TraitInfo } from "./trait-info";
import type { FeatureView } from "./feature-view";
import { WEAPON_FRAME } from "./weapon-picker";
import type { WildcardMark } from "../../lib/wildcards";

/** A smaller value: label left, value right. */
const StatRow = component$<{ label: string; value: string }>(
  ({ label, value }) => (
    <div class="flex items-baseline justify-between gap-3 border-b border-dashed py-1.5 text-sm">
      <dt class="text-muted-foreground">{label}</dt>
      <dd class="font-medium tabular-nums">{value}</dd>
    </div>
  ),
);

/** Display names of a weapon (translated). */
export interface ArmNames {
  name: string;
  kind: string;
  trait: string;
  icons: string[];
}

export interface SecondaryPanelProps {
  /** The build's secondary weapon (a store: the panel changes it). */
  state: SecondaryState;
  /** A plain copy of the chosen weapon (null: none). */
  weapon: Weapon | null;
  names: ArmNames;
  traitView: TraitView | null;
  /** The effects of the weapon's mechanics by section (feature-view.ts). */
  features: FeatureView | null;
  inventory: { list: InventoryItem[] };
  modCtx: Signal<NoSerialize<ModContext> | undefined>;
  modStatus: Signal<"loading" | "ready" | "error">;
  modViews: Signal<(SlotView | null)[]>;
  sim: Signal<SimView | null>;
  /** The wildcard of its weapon mod ("any", lib/wildcards.ts) by slot. */
  modWildcards?: Record<string, WildcardMark>;
  onPick$: QRL<() => void>;
}

/** The secondary weapon: switch, weapon, tier and stars, its trait and its own weapon mod. */
export const SecondaryPanel = component$<SecondaryPanelProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const s = props.state;
  const w = props.weapon;
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 2 });
  const useOn = !!s.use;
  const tier = s.tier;
  const star = s.star;
  const tierRow = w
    ? (w.tiers.find((x) => x.tier === tier) ?? w.tiers[w.tiers.length - 1])
    : null;
  const starRow = w
    ? (w.stars.find((x) => x.star === star) ?? w.stars[0])
    : null;
  const damage =
    tierRow && starRow ? Math.round(tierRow.attack * starRow.attackRatio) : 0;
  // plain copies for the Segmented buttons: a member of a const (`tierRow.tier`) would be an
  // immutable prop, and the buttons would not follow a click (docs/development.md, Qwik pitfalls)
  const tierShown = tierRow ? Number(tierRow.tier) : 0;
  const starShown = starRow ? Number(starRow.star) : 0;
  const tierList = w ? w.tiers.map((x) => x.tier) : [];
  const starList = w ? w.stars.map((x) => x.star) : [];
  const weaponKey = `${w?.id}:${tierShown}:${starShown}`;
  return (
    <div class="flex flex-col gap-3">
      <label class="flex cursor-pointer items-center gap-2 text-sm">
        <Switch
          key="secondary-use"
          checked={useOn}
          onInput$={(_, el) => (s.use = el.checked)}
        />
        {t("calc.loadout.useSecondary@@Use the secondary weapon")}
      </label>
      <p class="text-muted-foreground text-xs text-pretty">
        {t(
          "calc.loadout.secondaryHint@@A second gun, for example a sniper rifle with The Bull's Eye that marks the target before you switch back. Each gun has its own magazine and its own weapon mod; the plan of the switches is below.",
        )}
      </p>
      {!w ? (
        <EmptyState
          class="py-4"
          title={t("calc.loadout.noSecondary@@No secondary weapon chosen")}
        >
          <span q:slot="icon">
            <LuCrosshair />
          </span>
          <Button
            size="sm"
            class="h-8 gap-2 px-3"
            onClick$={() => props.onPick$()}
          >
            {t("calc.loadout.pickSecondary@@Choose a secondary weapon")}
          </Button>
        </EmptyState>
      ) : (
        <>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
            <button
              type="button"
              class="focus-visible:ring-ring rounded-sm focus-visible:ring-1 focus-visible:outline-hidden"
              title={t("calc.changeWeapon@@Change weapon")}
              onClick$={() => props.onPick$()}
            >
              <GameIcon
                key={`sec-icon-${w.id}`}
                name={props.names.icons}
                alt={props.names.name}
                class="h-12 w-24"
                frame={WEAPON_FRAME}
              >
                <LuCrosshair class="size-5" />
              </GameIcon>
            </button>
            <div class="flex min-w-0 flex-col gap-1">
              <span
                class={cn(
                  "truncate text-base leading-tight font-semibold",
                  qualityOf(ITEM_QUALITY, w.quality).text,
                )}
              >
                {props.names.name}
              </span>
              <span class="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                {props.names.kind}
                {props.names.trait && (
                  <Badge look="outline" class="px-2 font-medium">
                    {props.names.trait}
                  </Badge>
                )}
              </span>
            </div>
            <div class="ml-auto flex flex-col items-end gap-1.5">
              <div class="flex items-center gap-1">
                <InventoryButton
                  key={`sec-inv-${weaponKey}`}
                  inInventory={inInventory(
                    props.inventory.list,
                    weaponItem(w.id, tier, star, s.calib),
                  )}
                  onAdd$={$(() => {
                    if (!s.weaponId) return;
                    props.inventory.list = addInventoryItem(
                      props.inventory.list,
                      // with the calibration of the secondary weapon (lib/calibration.ts)
                      weaponItem(s.weaponId, s.tier, s.star, s.calib),
                    ).list;
                  })}
                />
                <Button
                  size="sm"
                  look="outline"
                  class="h-7 gap-1.5 px-2.5 text-xs"
                  onClick$={() => props.onPick$()}
                >
                  <LuReplace class="size-3.5" />
                  {t("calc.changeWeapon@@Change weapon")}
                </Button>
              </div>
              <Segmented
                key={`sec-tier-${w.id}`}
                label={t("calc.tier@@Tier")}
                values={tierList}
                value={tierShown}
                onChange$={$((x: number) => {
                  s.tier = x;
                })}
              />
              <Segmented
                key={`sec-star-${w.id}`}
                label={t("calc.star@@Stars")}
                values={starList}
                value={starShown}
                onChange$={$((x: number) => {
                  s.star = x;
                })}
              />
            </div>
          </div>
          <dl class="grid grid-cols-2 gap-x-6 px-1">
            <StatRow
              label={t("calc.damage@@Damage")}
              value={
                w.pellets > 1 ? `${damage} × ${w.pellets}` : String(damage)
              }
            />
            <StatRow
              label={t("calc.fireRate@@Fire rate")}
              value={`${w.rpm} RPM`}
            />
            <StatRow
              label={t("calc.magazine@@Magazine")}
              value={String(w.magazine)}
            />
            <StatRow
              label={t("calc.reload@@Reload")}
              value={`${n1(w.reloadSeconds)} s`}
            />
            <StatRow
              label={t("calc.loadout.drawTime@@Draw / put away")}
              value={`${n1(w.equipTime)} s / ${n1(w.unequipTime)} s`}
            />
          </dl>
          {props.traitView && (
            <div class="border-t pt-3">
              <TraitInfo
                key={`sec-trait-${w.id}`}
                view={props.traitView}
                features={props.features}
                sim={props.sim}
                modViews={props.modViews}
                modPrefix={SECONDARY_MODS}
                result={null}
                override={null}
                psi={0}
                loadout="secondary"
              />
            </div>
          )}
          <div class="flex flex-col gap-2 border-t pt-3">
            <SectionHeading>
              {t(
                "calc.loadout.secondaryMod@@Weapon mod of the secondary weapon",
              )}
            </SectionHeading>
            <ModPanel
              ctx={props.modCtx}
              status={props.modStatus}
              build={s}
              inventory={props.inventory}
              views={props.modViews}
              sim={props.sim}
              embedded
              effectPrefix={SECONDARY_MODS}
              wildcards={props.modWildcards}
            />
          </div>
        </>
      )}
    </div>
  );
});

export interface MeleePanelProps {
  state: MeleeState;
  /** A plain copy of the chosen melee weapon (null: none). */
  weapon: MeleeWeapon | null;
  names: ArmNames & { speed: string; reach: string };
  traitView: TraitView | null;
  /** The effects of the weapon's mechanics by section (feature-view.ts). */
  features: FeatureView | null;
  /** The last simulation (activity of the trait's effects). */
  sim: Signal<SimView | null>;
  inventory: { list: InventoryItem[] };
  /** The hits on an ice cube with the build's values (a plain copy; null: no weapon or no build). */
  killCheck: KillCheck | null;
  onPick$: QRL<() => void>;
}

/** The melee weapon: switch, weapon, tier and stars, its trait (heavy attacks before the fight). */
export const MeleePanel = component$<MeleePanelProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const s = props.state;
  const w = props.weapon;
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 2 });
  const useOn = !!s.use;
  const tier = s.tier;
  const star = s.star;
  const tierRow = w
    ? (w.tiers.find((x) => x.tier === tier) ?? w.tiers[w.tiers.length - 1])
    : null;
  const starRow = w
    ? (w.stars.find((x) => x.star === star) ?? w.stars[0])
    : null;
  const damage =
    tierRow && starRow ? Math.round(tierRow.attack * starRow.attackRatio) : 0;
  // plain copies for the Segmented buttons: a member of a const (`tierRow.tier`) would be an
  // immutable prop, and the buttons would not follow a click (docs/development.md, Qwik pitfalls)
  const tierShown = tierRow ? Number(tierRow.tier) : 0;
  const starShown = starRow ? Number(starRow.star) : 0;
  const tierList = w ? w.tiers.map((x) => x.tier) : [];
  const starList = w ? w.stars.map((x) => x.star) : [];
  const weaponKey = `${w?.id}:${tierShown}:${starShown}`;
  // the kill of an ice cube (the melee kill switch): plain values for the texts
  const killOn = !!s.kill;
  const kc = props.killCheck;
  const cubeHp = kc ? fn(Math.round(kc.cubeHp)) : "";
  const psi = kc ? fn(Math.round(kc.psi)) : "";
  const lightHit = kc ? fn(Math.round(kc.light)) : "";
  const heavyHit = kc ? fn(Math.round(kc.heavy)) : "";
  const lightSwings = kc ? kc.lightSwings : 1;
  const heavySwings = kc ? kc.heavySwings : 1;
  const lightPlaceholder = n1(DEFAULT_SWING_TIMES.light);
  const heavyPlaceholder = n1(DEFAULT_SWING_TIMES.heavy);
  return (
    <div class="flex flex-col gap-3">
      <label class="flex cursor-pointer items-center gap-2 text-sm">
        <Switch
          key="melee-use"
          checked={useOn}
          onInput$={(_, el) => (s.use = el.checked)}
        />
        {t("calc.loadout.useMelee@@Use the melee weapon")}
      </label>
      <p class="text-muted-foreground text-xs text-pretty">
        {t(
          "calc.loadout.meleeHint@@Heavy attacks before the fight, for example with the Long Axe for Fortress Warfare. Then the switch to the gun; the fight starts when the gun is in hand. The melee damage before the fight is shown apart, not in the DPS.",
        )}
      </p>
      {!w ? (
        <EmptyState
          class="py-4"
          title={t("calc.loadout.noMelee@@No melee weapon chosen")}
        >
          <span q:slot="icon">
            <LuSwords />
          </span>
          <Button
            size="sm"
            class="h-8 gap-2 px-3"
            onClick$={() => props.onPick$()}
          >
            {t("calc.loadout.pickMelee@@Choose a melee weapon")}
          </Button>
        </EmptyState>
      ) : (
        <>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
            <button
              type="button"
              class="focus-visible:ring-ring rounded-sm focus-visible:ring-1 focus-visible:outline-hidden"
              title={t("calc.loadout.changeMelee@@Change melee weapon")}
              onClick$={() => props.onPick$()}
            >
              <GameIcon
                key={`melee-icon-${w.id}`}
                name={props.names.icons}
                alt={props.names.name}
                class="h-12 w-24"
                frame={WEAPON_FRAME}
              >
                <LuSwords class="size-5" />
              </GameIcon>
            </button>
            <div class="flex min-w-0 flex-col gap-1">
              <span
                class={cn(
                  "truncate text-base leading-tight font-semibold",
                  qualityOf(ITEM_QUALITY, w.quality).text,
                )}
              >
                {props.names.name}
              </span>
              <span class="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                {props.names.kind}
                {props.names.trait && (
                  <Badge look="outline" class="px-2 font-medium">
                    {props.names.trait}
                  </Badge>
                )}
              </span>
            </div>
            <div class="ml-auto flex flex-col items-end gap-1.5">
              <div class="flex items-center gap-1">
                <InventoryButton
                  key={`melee-inv-${weaponKey}`}
                  inInventory={inInventory(props.inventory.list, {
                    kind: "melee",
                    weaponId: w.id,
                    tier: tier,
                    star: star,
                  })}
                  onAdd$={$(() => {
                    if (!s.weaponId) return;
                    props.inventory.list = addInventoryItem(
                      props.inventory.list,
                      {
                        kind: "melee",
                        weaponId: s.weaponId,
                        tier: s.tier,
                        star: s.star,
                      },
                    ).list;
                  })}
                />
                <Button
                  size="sm"
                  look="outline"
                  class="h-7 gap-1.5 px-2.5 text-xs"
                  onClick$={() => props.onPick$()}
                >
                  <LuReplace class="size-3.5" />
                  {t("calc.loadout.changeMelee@@Change melee weapon")}
                </Button>
              </div>
              <Segmented
                key={`melee-tier-${w.id}`}
                label={t("calc.tier@@Tier")}
                values={tierList}
                value={tierShown}
                onChange$={$((x: number) => {
                  s.tier = x;
                })}
              />
              <Segmented
                key={`melee-star-${w.id}`}
                label={t("calc.star@@Stars")}
                values={starList}
                value={starShown}
                onChange$={$((x: number) => {
                  s.star = x;
                })}
              />
            </div>
          </div>
          <dl class="grid grid-cols-2 gap-x-6 px-1">
            <StatRow label={t("calc.damage@@Damage")} value={String(damage)} />
            <StatRow
              label={t("calc.loadout.heavy@@Heavy attack")}
              value={`× ${n1(w.heavyRate)} = ${Math.round(damage * w.heavyRate)}`}
            />
            <StatRow
              label={t("calc.loadout.speed@@Attack speed")}
              value={props.names.speed || "–"}
            />
            <StatRow
              label={t("calc.loadout.reach@@Reach")}
              value={props.names.reach || "–"}
            />
            <StatRow
              label={t("calc.loadout.drawTime@@Draw / put away")}
              value={`${n1(w.equipTime)} s / ${n1(w.unequipTime)} s`}
            />
          </dl>
          {props.traitView && (
            <div class="border-t pt-3">
              <TraitInfo
                key={`melee-trait-${w.id}`}
                view={props.traitView}
                features={props.features}
                sim={props.sim}
                result={null}
                override={null}
                psi={0}
                loadout="melee"
              />
            </div>
          )}
          <div data-melee-kill class="flex flex-col gap-2 border-t pt-3">
            <label class="flex cursor-pointer items-center gap-2 text-sm">
              <Switch
                key="melee-kill"
                checked={killOn}
                onInput$={(_, el) => (s.kill = el.checked)}
              />
              {t(
                "calc.loadout.killSwitch@@Trigger the kill effects (e.g. ice cubes)",
              )}
            </label>
            <p class="text-muted-foreground text-xs text-pretty">
              {t(
                "calc.loadout.killHint@@An assumption: you place your own ice cubes (Sticky Ice Crystal) and break them with this weapon. That counts as a kill: the kill effects of the build (the trait of this weapon, mods, sets) start and also work for the gun. The cube is not the target: its hits deal no damage to the target. The plan of the switches decides when (before the fight, every few seconds, at an empty magazine).",
              )}
            </p>
            {killOn && (
              <>
                <div class="grid grid-cols-2 gap-x-3 gap-y-2">
                  <label class="flex flex-col gap-1 text-xs">
                    <span class="text-muted-foreground">
                      {t("calc.loadout.lightTime@@Light attack until it hits")}
                    </span>
                    <span class="flex items-center gap-1">
                      <input
                        id="melee-light-time"
                        class={cn(fieldClass, "w-full min-w-0 tabular-nums")}
                        inputMode="decimal"
                        value={s.lightTime}
                        placeholder={lightPlaceholder}
                        onInput$={(_, el) => (s.lightTime = el.value)}
                      />
                      <span class="text-muted-foreground w-4 shrink-0">s</span>
                    </span>
                  </label>
                  <label class="flex flex-col gap-1 text-xs">
                    <span class="text-muted-foreground">
                      {t("calc.loadout.heavyTime@@Heavy attack until it hits")}
                    </span>
                    <span class="flex items-center gap-1">
                      <input
                        id="melee-heavy-time"
                        class={cn(fieldClass, "w-full min-w-0 tabular-nums")}
                        inputMode="decimal"
                        value={s.heavyTime}
                        placeholder={heavyPlaceholder}
                        onInput$={(_, el) => (s.heavyTime = el.value)}
                      />
                      <span class="text-muted-foreground w-4 shrink-0">s</span>
                    </span>
                  </label>
                </div>
                {kc && (
                  <p
                    data-kill-check
                    class="text-muted-foreground text-xs text-pretty tabular-nums"
                  >
                    {t(
                      "calc.loadout.cubeCheck@@An ice cube has 2.5 × Psi Intensity = {{cubeHp}} HP (Psi Intensity {{psi}}). One hit breaks it only if it deals at least that much: light hit {{lightHit}}, heavy hit {{heavyHit}} (no crit).",
                      {
                        cubeHp: cubeHp,
                        psi: psi,
                        lightHit: lightHit,
                        heavyHit: heavyHit,
                      },
                    )}
                  </p>
                )}
                {kc && (lightSwings > 1 || heavySwings > 1) && (
                  <p
                    data-kill-warning
                    class="text-alert text-xs font-medium text-pretty"
                  >
                    {heavySwings > 1
                      ? t(
                          "calc.loadout.cubeWarnBoth@@One hit is not enough: a kill takes {{lightSwings}} light or {{heavySwings}} heavy hits. The simulation counts these hits.",
                          {
                            lightSwings: lightSwings,
                            heavySwings: heavySwings,
                          },
                        )
                      : t(
                          "calc.loadout.cubeWarnLight@@One light hit is not enough: a kill takes {{lightSwings}} light hits (a heavy hit is enough). The simulation counts these hits.",
                          { lightSwings: lightSwings },
                        )}
                  </p>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
});

export interface SwapPlanPanelProps {
  /** The build's plan (a store). */
  plan: SwapPlanState;
  hasSecondary: boolean;
  hasMelee: boolean;
  /** The melee kill switch is on (kills of ice cubes in the plan). */
  hasKill: boolean;
  /** Names for the steps of the plan. */
  main: string;
  secondary: string;
  melee: string;
  /** Status of the secondary weapon's keyword on the target ("" without one). */
  status: string;
  /** The plan of the last simulation (a plain copy; null while it runs). */
  result: SimPlanResult | null;
}

/** The plan of the weapon switches: automatic (the optimizer) or manual. */
export const SwapPlanPanel = component$<SwapPlanPanelProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 1 });
  const p = props.plan;
  const texts = swapTexts();
  const auto = p.mode === "auto";
  const r = props.result;
  const steps = r
    ? texts.steps(
        r.plan,
        {
          main: props.main,
          secondary: props.secondary,
          melee: props.melee,
          status: props.status,
        },
        {
          secondary: props.hasSecondary,
          melee: props.hasMelee,
          kill: props.hasKill,
        },
        n1,
      )
    : [];
  const tried = r?.tried ?? 0;
  const ms = r ? Math.round(r.searchMs) : 0;
  const field = (
    id: string,
    label: string,
    key:
      | "meleeHeavies"
      | "openShots"
      | "refreshBelow"
      | "refreshShots"
      | "preKills"
      | "killEvery",
    unit: string,
    placeholder = "",
  ) => (
    <label key={id} class="flex flex-col gap-1 text-xs">
      <span class="text-muted-foreground">{label}</span>
      <span class="flex items-center gap-1">
        <input
          id={id}
          class={cn(fieldClass, "w-full min-w-0 tabular-nums")}
          inputMode="decimal"
          value={p[key]}
          placeholder={placeholder}
          onInput$={(_, el) => (p[key] = el.value)}
        />
        <span class="text-muted-foreground w-4 shrink-0">{unit}</span>
      </span>
    </label>
  );
  const untilOn = !!p.untilStatus;
  const emptyOn = !!p.onEmpty;
  const killHeavyOn = !!p.killHeavy;
  const cycle = p.killCycle;
  const cycleName = (c: KillCycle) =>
    c === "off"
      ? t("calc.swap.killOff@@no kills")
      : c === "every"
        ? t("calc.swap.killEvery@@every x s")
        : t("calc.swap.killReload@@at an empty magazine");
  return (
    <div data-swap-plan class="flex flex-col gap-3 rounded-md border px-3 py-3">
      <div class="flex flex-wrap items-center gap-3">
        <SectionHeading>
          {t("calc.swap.heading@@Plan of the switches")}
        </SectionHeading>
        <div
          role="radiogroup"
          aria-label={t("calc.swap.heading@@Plan of the switches")}
          class="bg-background ml-auto inline-flex rounded-md border p-0.5"
        >
          {(["auto", "manual"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={p.mode === m}
              class={cn(
                "focus-visible:ring-ring h-6 rounded-sm px-2 text-xs font-medium transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                p.mode === m
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
              onClick$={() => (p.mode = m)}
            >
              {m === "auto"
                ? t("calc.swap.auto@@Automatic (best)")
                : t("calc.swap.manual@@Manual")}
            </button>
          ))}
        </div>
      </div>
      <p class="text-muted-foreground text-xs text-pretty">
        {auto
          ? t(
              "calc.swap.autoHint@@The simulation tries a small set of plans (shots of the secondary weapon at the start, again before the status ends, heavy attacks before the fight, the secondary weapon instead of reloading) with expected values and takes the one with the most damage.",
            ) +
            (props.hasMelee && props.hasKill
              ? " " +
                t(
                  "calc.swap.autoKillHint@@With the kill switch it also tries kills: before the fight (0–3), in the fight every few seconds or at an empty magazine, with a light or a heavy attack.",
                )
              : "")
          : t(
              "calc.swap.manualHint@@Your plan: the simulation switches as set here.",
            )}
      </p>
      {!auto && (
        <div class="grid grid-cols-3 gap-x-3 gap-y-2.5">
          {props.hasMelee &&
            field(
              "plan-melee",
              t("calc.swap.meleeHeavies@@Heavy attacks before the fight"),
              "meleeHeavies",
              "",
              "1",
            )}
          {props.hasSecondary &&
            field(
              "plan-open",
              t("calc.swap.openShots@@Secondary: shots at the start"),
              "openShots",
              "",
              "0",
            )}
          {props.hasSecondary &&
            field(
              "plan-below",
              t(
                "calc.swap.refreshBelow@@Again when the status ends in less than",
              ),
              "refreshBelow",
              "s",
              t("calc.swap.never@@never"),
            )}
          {props.hasSecondary &&
            field(
              "plan-shots",
              t("calc.swap.refreshShots@@Shots per phase"),
              "refreshShots",
              "",
              "1",
            )}
          {props.hasSecondary && (
            <label class="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs">
              <Switch
                key="plan-until"
                checked={untilOn}
                onInput$={(_, el) => (p.untilStatus = el.checked)}
              />
              {t("calc.swap.untilStatus@@Back as soon as the status is on")}
            </label>
          )}
          {props.hasSecondary && (
            <label class="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs">
              <Switch
                key="plan-empty"
                checked={emptyOn}
                onInput$={(_, el) => (p.onEmpty = el.checked)}
              />
              {t("calc.swap.onEmpty@@Secondary instead of reloading")}
            </label>
          )}
        </div>
      )}
      {!auto && props.hasMelee && props.hasKill && (
        <div data-plan-kill class="grid grid-cols-3 gap-x-3 gap-y-2.5">
          {field(
            "plan-prekills",
            t("calc.swap.preKills@@Kills before the fight"),
            "preKills",
            "",
            "0",
          )}
          <div class="col-span-2 flex flex-col gap-1 text-xs">
            <span class="text-muted-foreground">
              {t("calc.swap.killCycle@@Kills in the fight")}
            </span>
            <div
              role="radiogroup"
              aria-label={t("calc.swap.killCycle@@Kills in the fight")}
              class="bg-background inline-flex self-start rounded-md border p-0.5"
            >
              {(["off", "every", "reload"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  data-kill-cycle={c}
                  aria-checked={cycle === c}
                  class={cn(
                    "focus-visible:ring-ring h-6 rounded-sm px-2 text-xs font-medium transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                    cycle === c
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                  onClick$={() => (p.killCycle = c)}
                >
                  {cycleName(c)}
                </button>
              ))}
            </div>
          </div>
          {cycle === "every" &&
            field(
              "plan-killevery",
              t("calc.swap.killEveryField@@A kill every"),
              "killEvery",
              "s",
              "10",
            )}
          <label class="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs">
            <Switch
              key="plan-killheavy"
              checked={killHeavyOn}
              onInput$={(_, el) => (p.killHeavy = el.checked)}
            />
            {t("calc.swap.killHeavy@@Kills with a heavy attack")}
          </label>
        </div>
      )}
      {r && (
        <div
          class={cn(
            "bg-background/60 flex flex-col gap-1 rounded-md border px-3 py-2 text-xs",
            STALE_DIM,
          )}
        >
          <span class="font-medium">
            {auto
              ? t("calc.swap.chosen@@Best plan of the simulation")
              : t("calc.swap.yourPlan@@Your plan")}
          </span>
          <ol class="text-muted-foreground list-decimal pl-4">
            {steps.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ol>
          {auto && (
            <span class="text-muted-foreground/80 text-[11px]">
              {t(
                "calc.swap.searched@@{{tried}} plans tried in {{ms}} ms (expected values).",
                { tried: tried, ms: ms },
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
});
