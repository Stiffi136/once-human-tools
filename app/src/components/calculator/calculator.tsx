import {
  $,
  component$,
  noSerialize,
  useComputed$,
  useSignal,
  useStore,
  useTask$,
  useVisibleTask$,
  type NoSerialize,
} from "@builder.io/qwik";
import { Link } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import { inlineTranslate, useFormatNumber, useSpeakLocale } from "qwik-speak";
import { BuffEvaluator } from "../../lib/buff-effects";
import { computeDamage } from "../../lib/damage";
import {
  gameText,
  localize,
  tableByKey,
  translator,
  weaponIcons,
  type Translate,
} from "../../lib/data";
import {
  keywordBonusesOf,
  keywordOfStatus,
  loadKeywords,
  traitText,
  traitTrigger,
  type KeywordData,
} from "../../lib/keywords";
import { loadMeta } from "../../lib/store";
import type { WeaponIconNames } from "../../lib/icons";
import { formatDesc, loadMods, sumBuckets } from "../../lib/mods";
import { loadWeapons, type Weapon } from "../../lib/weapons";
import { loadArmor } from "../../lib/armor";
import { gameLang, routePath } from "../../speak-config";
import { Badge, Button, Card, Input, Label } from "../ui";
import { GameIcon } from "../game-icon/game-icon";
import { ArmorPanel } from "./armor-panel";
import {
  armorContext,
  emptyArmorResult,
  type ArmorContext,
  type ArmorResult,
} from "./armor-view";
import { bucketLabeler, bucketLabels } from "./bucket-labels";
import { KeywordPanel, type TraitView } from "./keyword-panel";
import { ModPanel } from "./mod-panel";
import {
  defaultSlots,
  modContext,
  restoreSlots,
  slotBonuses,
  type ModContext,
  type ModSlotState,
  type SlotView,
} from "./mod-view";

const LIST_MAX = 60;
const SETTINGS_KEY = "oh-calculator-v1";

const QUALITY_CLASS: Record<number, string> = {
  1: "text-emerald-400",
  2: "text-sky-400",
  3: "text-violet-400",
  4: "text-amber-400",
};

/** Bonus inputs in percent (strings, as typed). */
interface Bonuses {
  weaponDmg: string;
  critRate: string;
  critDmg: string;
  weakspotDmg: string;
  enemyDmg: string;
  vulnerability: string;
  weakspotHitRate: string;
  distance: string;
  /** More Psi Intensity (flat) besides armor and mods: weapon, character, buffs. */
  psi: string;
  statusDmg: string;
  /** Elemental DMG of the keyword's element. */
  elementalDmg: string;
  /** DMG bonus of the weapon's keyword (Burn DMG, Shrapnel DMG, ...). */
  keywordDmg: string;
  /** Trigger chance per shot in %, empty = from the game data. */
  trigger: string;
}

const DEFAULT_BONUSES: Bonuses = {
  weaponDmg: "0",
  critRate: "0",
  critDmg: "0",
  weakspotDmg: "0",
  enemyDmg: "0",
  vulnerability: "0",
  weakspotHitRate: "0",
  distance: "",
  psi: "0",
  statusDmg: "0",
  elementalDmg: "0",
  keywordDmg: "0",
  trigger: "",
};

interface Settings {
  weaponId: string | null;
  tier: number;
  star: number;
  bonuses: Bonuses;
  /** Mod slots (weapon + armor); missing in settings from before the mods. */
  mods?: ModSlotState[];
}

/** Weapon pictures are dark grey on transparent: they need a light background. */
const ICON_BG = "rounded bg-zinc-200 p-0.5";

/** Picture first, then the other icons of the weapon as fallbacks. */
const iconNames = (i?: WeaponIconNames) =>
  [i?.icon, i?.forge, i?.equip].filter((x): x is string => !!x);

const pct = (s: string) => (Number.parseFloat(s.replace(",", ".")) || 0) / 100;

/** One labelled number input (percent or metres). */
const NumberField = component$<{
  id: string;
  label: string;
  unit: string;
  store: Bonuses;
  field: keyof Bonuses;
}>(({ id, label, unit, store, field }) => (
  <div class="flex flex-col gap-1">
    <Label for={id} class="text-muted-foreground text-xs">
      {label}
    </Label>
    <div class="flex items-center gap-1.5">
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        step="any"
        class="h-9 text-right"
        value={store[field]}
        onInput$={(_, el) => (store[field] = el.value)}
      />
      <span class="text-muted-foreground w-5 text-xs">{unit}</span>
    </div>
  </div>
));

const Stat = component$<{ label: string; value: string; strong?: boolean }>(
  ({ label, value, strong }) => (
    <div class="rounded-base bg-background flex flex-col px-3 py-2">
      <span class="text-muted-foreground text-xs">{label}</span>
      <span
        class={cn(
          "tabular-nums",
          strong ? "text-primary text-lg font-semibold" : "font-medium",
        )}
      >
        {value}
      </span>
    </div>
  ),
);

export const Calculator = component$(() => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const locale = useSpeakLocale();
  const dataPath = routePath(locale.lang, "/data/");

  const state = useSignal<"loading" | "no-data" | "ready" | "error">("loading");
  const error = useSignal("");
  const weapons = useSignal<
    NoSerialize<{
      list: Weapon[];
      names: Map<string, string>;
      kinds: Map<string, string>;
      traits: Map<string, string>;
    }>
  >();
  const icons = useSignal<Record<string, WeaponIconNames>>({});
  const search = useSignal("");
  const weaponId = useSignal<string | null>(null);
  const tier = useSignal(5);
  const star = useSignal(1);
  const bonuses = useStore<Bonuses>({ ...DEFAULT_BONUSES });
  const restored = useSignal(false);
  const modCtx = useSignal<NoSerialize<ModContext>>();
  const modStatus = useSignal<"loading" | "ready" | "error">("loading");
  const modSlots = useStore<{ list: ModSlotState[] }>({ list: defaultSlots() });
  const modViews = useSignal<(SlotView | null)[]>([]);
  const armorCtx = useSignal<NoSerialize<ArmorContext>>();
  const armorStatus = useSignal<"loading" | "ready" | "error">("loading");
  const armorResult = useSignal<ArmorResult>(emptyArmorResult());
  const kwCtx = useSignal<
    NoSerialize<{
      data: KeywordData;
      ev: BuffEvaluator;
      tr: Translate | null;
    }>
  >();
  const traitView = useSignal<TraitView | null>(null);

  // eslint-disable-next-line qwik/no-use-visible-task -- IndexedDB and localStorage are browser-only
  useVisibleTask$(async () => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const s = JSON.parse(raw) as Settings;
        weaponId.value = s.weaponId;
        tier.value = s.tier;
        star.value = s.star;
        Object.assign(bonuses, { ...DEFAULT_BONUSES, ...s.bonuses });
        modSlots.list = restoreSlots(s.mods);
      }
    } catch {
      /* ignore broken settings */
    }
    restored.value = true;
    const meta = await loadMeta();
    if (!meta) {
      state.value = "no-data";
      return;
    }
    try {
      const [list, tr] = await Promise.all([
        loadWeapons(tableByKey),
        translator(gameLang(locale.lang)),
      ]);
      const names = new Map<string, string>();
      const kinds = new Map<string, string>();
      const traits = new Map<string, string>();
      for (const w of list) {
        if (w.trait) traits.set(w.id, gameText(w.trait.name, tr));
        names.set(w.id, gameText(w.name, tr));
        kinds.set(w.id, String(localize(w.kind, tr)));
      }
      list.sort((a, b) => names.get(a.id)!.localeCompare(names.get(b.id)!));
      weapons.value = noSerialize({ list, names, kinds, traits });
      state.value = "ready";
      // icons are optional: without them the placeholders stay
      void weaponIcons()
        .then((x) => (icons.value = x))
        .catch(() => {});
      // keywords, mods and armor load in the background: the weapon part works without them
      const ev = new BuffEvaluator(tableByKey);
      const keywordsLoaded = (async () => {
        try {
          const keywords = await loadKeywords(tableByKey);
          kwCtx.value = noSerialize({ data: keywords, ev, tr });
          return keywords;
        } catch {
          return null; // without keywords the weapon traits are not calculated
        }
      })();
      // the mods need the keywords (weapon mod effects), the armor is independent
      void (async () => {
        try {
          const [data, keywords] = await Promise.all([
            loadMods(tableByKey),
            keywordsLoaded,
          ]);
          modCtx.value = noSerialize(modContext(data, ev, tr, keywords));
          modStatus.value = "ready";
        } catch {
          modStatus.value = "error";
        }
      })();
      void (async () => {
        try {
          armorCtx.value = noSerialize(
            armorContext(await loadArmor(tableByKey, ev), tr),
          );
          armorStatus.value = "ready";
        } catch {
          armorStatus.value = "error";
        }
      })();
    } catch (e) {
      error.value = String((e as Error).message);
      state.value = "error";
    }
  });

  // keep the settings for the next visit
  useTask$(({ track }) => {
    track(() => [weaponId.value, tier.value, star.value, { ...bonuses }]);
    track(() => JSON.stringify(modSlots.list));
    if (!restored.value || typeof localStorage === "undefined") return;
    const s: Settings = {
      weaponId: weaponId.value,
      tier: tier.value,
      star: star.value,
      bonuses: { ...bonuses },
      mods: JSON.parse(JSON.stringify(modSlots.list)) as ModSlotState[],
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  });

  const filtered = useComputed$(() => {
    const w = weapons.value;
    if (!w)
      return [] as {
        id: string;
        name: string;
        kind: string;
        quality: number;
      }[];
    const q = search.value.trim().toLowerCase();
    return w.list
      .map((x) => ({
        id: x.id,
        name: w.names.get(x.id)!,
        kind: w.kinds.get(x.id)!,
        quality: x.quality,
      }))
      .filter(
        (x) =>
          !q ||
          x.name.toLowerCase().includes(q) ||
          x.kind.toLowerCase().includes(q),
      );
  });

  const selected = useComputed$(
    () => weapons.value?.list.find((w) => w.id === weaponId.value) ?? null,
  );

  // keyword of the selected weapon: trait text, keyword values, trigger
  useTask$(async ({ track }) => {
    const w = track(() => selected.value);
    const c = track(() => kwCtx.value);
    if (!w?.trait || !c) {
      traitView.value = null;
      return;
    }
    const trait = w.trait;
    const k = keywordOfStatus(c.data, trait.keywordStatus);
    const [trigger, txt] = await Promise.all([
      k && trait.buffId
        ? traitTrigger(c.ev, trait.buffId, k.buffId)
        : Promise.resolve({
            kind: "none" as const,
            chance: 0,
            usesChanceBonus: false,
          }),
      trait.buffId ? traitText(tableByKey, trait.buffId) : null,
    ]);
    const tx = (v: Parameters<typeof gameText>[0]) => gameText(v, c.tr);
    // the trait's own attribute changes: static ones count, conditional ones are listed
    const own = trait.buffId ? await c.ev.evaluate(trait.buffId, 1) : null;
    const bonuses: TraitView["bonuses"] = [];
    const notIncluded: string[] = [];
    for (const e of own?.effects ?? []) {
      const name = tx(c.data.attrName(e.attr));
      const static_ =
        !e.conditions.length && !e.duration && e.target === "self";
      if (e.bucket !== "other" && static_)
        bonuses.push({
          bucket: e.bucket,
          attr: e.attr,
          value: e.value + e.perStack * e.maxStacks,
          name,
        });
      else if (e.bucket !== "other" && !notIncluded.includes(name))
        notIncluded.push(name);
    }
    traitView.value = {
      traitName: weapons.value?.traits.get(w.id) ?? trait.code,
      traitText: txt
        ? formatDesc(String(localize(txt.desc, c.tr)), txt.values)
        : "",
      keyword: k?.spec.id ?? null,
      keywordName: k ? tx(k.name) : "",
      params: k ? { ...k.params } : null,
      trigger: { ...trigger },
      bonuses,
      notIncluded,
    };
  });

  const result = useComputed$(() => {
    const w = selected.value;
    if (!w) return null;
    const tierRow =
      w.tiers.find((x) => x.tier === tier.value) ?? w.tiers[w.tiers.length - 1];
    const starRow = w.stars.find((x) => x.star === star.value) ?? w.stars[0];
    const attack = tierRow.attack * starRow.attackRatio;
    const distance = bonuses.distance.trim()
      ? Number.parseFloat(bonuses.distance.replace(",", "."))
      : undefined;
    const tv = traitView.value;
    // mods, armor and the weapon's own trait: one sum (DMG vs enemy class counts once)
    const m = sumBuckets([
      ...slotBonuses(modViews.value, modSlots.list),
      ...armorResult.value.bonuses,
      ...(tv?.bonuses ?? []),
    ]);
    const psiFlat =
      (Number.parseFloat(bonuses.psi.replace(",", ".")) || 0) +
      armorResult.value.psiIntensity +
      m.psiIntensity;
    const kp = tv?.params ?? null;
    const override = bonuses.trigger.trim() ? pct(bonuses.trigger) : null;
    let keyword = null;
    if (kp && tv) {
      const kb = keywordBonusesOf(m, kp.id);
      kb.dmg += pct(bonuses.keywordDmg);
      keyword = {
        params: kp,
        bonuses: kb,
        chance: override ?? tv.trigger.chance,
        usesChanceBonus:
          tv.trigger.usesChanceBonus ||
          (override !== null && tv.trigger.kind !== "hit"),
      };
    }
    const elem = pct(bonuses.elementalDmg);
    const kwElem = kp?.element;
    const r = computeDamage({
      attack,
      pellets: w.pellets,
      rpm: w.rpm,
      magazine: w.magazine,
      reloadSeconds: w.reloadSeconds,
      critRate: starRow.critRate + pct(bonuses.critRate) + m.critRate,
      critDmg: starRow.critDmg + pct(bonuses.critDmg) + m.critDmg,
      weakspotDmg:
        starRow.weakspotDmg + pct(bonuses.weakspotDmg) + m.weakspotDmg,
      weaponDmg: pct(bonuses.weaponDmg) + m.weaponDmg,
      enemyDmg: pct(bonuses.enemyDmg) + m.enemyDmg,
      vulnerability: pct(bonuses.vulnerability) + m.vulnerability,
      weakspotHitRate: pct(bonuses.weakspotHitRate),
      distance: Number.isFinite(distance) ? distance : undefined,
      falloff: w.falloff,
      attackPct: m.attackPct,
      fireRate: m.fireRate,
      magazinePct: m.magazinePct,
      psiIntensity: psiFlat,
      psiPct: m.psiPct,
      statusDmg: pct(bonuses.statusDmg) + m.statusDmg,
      elementalDmg: {
        blaze: m.blazeDmg + (kwElem === "blaze" ? elem : 0),
        frost: m.frostDmg + (kwElem === "frost" ? elem : 0),
        shock: m.shockDmg + (kwElem === "shock" ? elem : 0),
        blast: m.blastDmg + (kwElem === "blast" ? elem : 0),
      },
      keyword,
    });
    const psi = psiFlat * (1 + m.psiPct);
    return {
      attack,
      tier: tierRow.tier,
      starRow,
      r,
      override,
      psi,
    };
  });

  const choose = $((id: string) => {
    weaponId.value = id;
    const w = weapons.value?.list.find((x) => x.id === id);
    if (w) {
      if (!w.tiers.some((x) => x.tier === tier.value))
        tier.value = w.tiers[w.tiers.length - 1].tier;
      if (!w.stars.some((x) => x.star === star.value))
        star.value = w.stars[0].star;
    }
  });

  const resetBonuses = $(() => {
    Object.assign(bonuses, DEFAULT_BONUSES);
  });

  const bucketLabel = bucketLabeler(modCtx.value?.keywordNames);
  const n0 = (x: number) => fn(Math.round(x));
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 1 });
  const p1 = (x: number) => `${fn(x * 100, { maximumFractionDigits: 1 })} %`;

  if (state.value === "loading") {
    return (
      <p class="text-muted-foreground">
        {t("calc.loading@@Loading the weapons …")}
      </p>
    );
  }
  if (state.value === "no-data") {
    return (
      <Card.Root>
        <Card.Header>
          <Card.Title class="text-lg">
            {t("calc.heading@@Damage calculator")}
          </Card.Title>
          <Card.Description>
            {t(
              "calc.noData@@The calculator needs the game data. Read it from your game folder first.",
            )}
          </Card.Description>
        </Card.Header>
        <Card.Content>
          <Link href={dataPath}>
            <Button size="sm" class="px-4">
              {t("calc.toData@@Read game data")}
            </Button>
          </Link>
        </Card.Content>
      </Card.Root>
    );
  }
  if (state.value === "error") {
    return (
      <p class="text-alert">
        {t("calc.error@@Error: {{message}}", { message: error.value })}
      </p>
    );
  }

  const w = selected.value;
  const names = weapons.value?.names;
  const kinds = weapons.value?.kinds;
  const res = result.value;
  const list = filtered.value;
  const psiArmor = n0(armorResult.value.psiIntensity);
  const psiTotal = n0(res?.psi ?? armorResult.value.psiIntensity);
  const kwName = traitView.value?.keyword ? traitView.value.keywordName : "";

  return (
    <div class="grid gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      {/* weapon picker */}
      <Card.Root class="lg:row-span-2">
        <Card.Header class="pb-3">
          <Card.Title>{t("calc.weapon@@Weapon")}</Card.Title>
        </Card.Header>
        <Card.Content class="flex flex-col gap-3">
          <Input
            type="search"
            class="h-9"
            placeholder={t("calc.searchWeapon@@Search name or type")}
            autoComplete="off"
            bind:value={search}
          />
          <ul class="rounded-base max-h-64 overflow-auto border text-sm lg:max-h-[28rem]">
            {list.slice(0, LIST_MAX).map((x) => (
              <li
                key={x.id}
                class={cn(
                  "hover:bg-accent flex cursor-pointer items-center gap-2 border-b px-3 py-1.5 last:border-b-0",
                  x.id === weaponId.value && "bg-accent",
                )}
                onClick$={() => choose(x.id)}
              >
                <GameIcon
                  name={iconNames(icons.value[x.id])}
                  class={ICON_BG + " h-7 w-14 self-center"}
                />
                <span class={cn("min-w-0 flex-1", QUALITY_CLASS[x.quality])}>
                  {x.name}
                </span>
                <span class="text-muted-foreground shrink-0 text-xs">
                  {x.kind}
                </span>
              </li>
            ))}
            {list.length > LIST_MAX && (
              <li class="text-muted-foreground px-3 py-1.5">
                {t("calc.more@@… {{n}} more, refine the search", {
                  n: list.length - LIST_MAX,
                })}
              </li>
            )}
            {!list.length && (
              <li class="text-muted-foreground px-3 py-1.5">
                {t("calc.none@@No weapon found.")}
              </li>
            )}
          </ul>
        </Card.Content>
      </Card.Root>

      {/* weapon stats and bonuses */}
      <Card.Root>
        <Card.Header class="pb-3">
          {w && names && kinds ? (
            <div class="flex items-center justify-between gap-3">
              <div class="flex min-w-0 flex-col gap-1.5">
                <Card.Title class={cn("text-lg", QUALITY_CLASS[w.quality])}>
                  {names.get(w.id)}
                </Card.Title>
                <Card.Description class="flex flex-wrap items-center gap-2">
                  <span>{kinds.get(w.id)}</span>
                  {w.trait && (
                    <Badge look="outline">
                      {weapons.value?.traits.get(w.id) ?? w.trait.code}
                    </Badge>
                  )}
                </Card.Description>
              </div>
              <GameIcon
                name={iconNames(icons.value[w.id])}
                alt={names.get(w.id)}
                class={ICON_BG + " h-16 w-32 sm:h-20 sm:w-40"}
              />
            </div>
          ) : (
            <Card.Title class="text-lg">
              {t("calc.pickWeapon@@Choose a weapon")}
            </Card.Title>
          )}
        </Card.Header>
        {w && res && (
          <Card.Content class="flex flex-col gap-4">
            <div class="flex flex-wrap gap-4">
              <div class="flex flex-col gap-1">
                <span class="text-muted-foreground text-xs">
                  {t("calc.tier@@Tier")}
                </span>
                <div class="flex gap-1">
                  {w.tiers.map((x) => (
                    <Button
                      key={x.tier}
                      size="sm"
                      look={x.tier === res.tier ? "primary" : "outline"}
                      class="w-9"
                      onClick$={() => (tier.value = x.tier)}
                    >
                      {x.tier}
                    </Button>
                  ))}
                </div>
              </div>
              <div class="flex flex-col gap-1">
                <span class="text-muted-foreground text-xs">
                  {t("calc.star@@Stars")}
                </span>
                <div class="flex gap-1">
                  {w.stars.map((x) => (
                    <Button
                      key={x.star}
                      size="sm"
                      look={x.star === res.starRow.star ? "primary" : "outline"}
                      class="w-9"
                      onClick$={() => (star.value = x.star)}
                    >
                      {x.star}
                    </Button>
                  ))}
                </div>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat
                label={t("calc.damage@@Damage")}
                value={
                  w.pellets > 1
                    ? `${n0(res.attack)} × ${w.pellets}`
                    : n0(res.attack)
                }
              />
              <Stat
                label={t("calc.fireRate@@Fire rate")}
                value={`${w.rpm} RPM`}
              />
              <Stat
                label={t("calc.magazine@@Magazine")}
                value={String(w.magazine)}
              />
              <Stat
                label={t("calc.reload@@Reload")}
                value={`${n1(w.reloadSeconds)} s`}
              />
              <Stat
                label={t("calc.critRate@@Crit rate")}
                value={p1(res.starRow.critRate)}
              />
              <Stat
                label={t("calc.critDmg@@Crit DMG")}
                value={p1(res.starRow.critDmg)}
              />
              <Stat
                label={t("calc.weakspotDmg@@Weakspot DMG")}
                value={p1(res.starRow.weakspotDmg)}
              />
              <Stat
                label={t("calc.range@@Range")}
                value={
                  w.falloff ? `${n1(w.falloff.fullRange)} m` : String(w.range)
                }
              />
            </div>
          </Card.Content>
        )}
      </Card.Root>

      <Card.Root>
        <Card.Header class="flex-row items-center justify-between space-y-0 pb-3">
          <Card.Title>{t("calc.bonuses@@Bonuses")}</Card.Title>
          <Button
            size="sm"
            look="ghost"
            class="text-muted-foreground px-3"
            onClick$={resetBonuses}
          >
            {t("calc.reset@@Reset")}
          </Button>
        </Card.Header>
        <Card.Content class="flex flex-col gap-4">
          <p class="text-muted-foreground text-xs">
            {t(
              "calc.bonusHint@@Add your bonuses from calibrations, armor sets, buffs and mod effects the calculator cannot read. They add to the weapon's own values and to the mods below.",
            )}
          </p>
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <NumberField
              id="b-wd"
              label={t("calc.weaponDmg@@Weapon DMG")}
              unit="%"
              store={bonuses}
              field="weaponDmg"
            />
            <NumberField
              id="b-cr"
              label={t("calc.critRateBonus@@Crit rate +")}
              unit="%"
              store={bonuses}
              field="critRate"
            />
            <NumberField
              id="b-cd"
              label={t("calc.critDmgBonus@@Crit DMG +")}
              unit="%"
              store={bonuses}
              field="critDmg"
            />
            <NumberField
              id="b-ws"
              label={t("calc.weakspotBonus@@Weakspot DMG +")}
              unit="%"
              store={bonuses}
              field="weakspotDmg"
            />
            <NumberField
              id="b-en"
              label={t("calc.enemyDmg@@DMG vs enemy type")}
              unit="%"
              store={bonuses}
              field="enemyDmg"
            />
            <NumberField
              id="b-vu"
              label={t("calc.vulnerability@@Vulnerability")}
              unit="%"
              store={bonuses}
              field="vulnerability"
            />
            <NumberField
              id="b-hr"
              label={t("calc.weakspotHits@@Weakspot hits")}
              unit="%"
              store={bonuses}
              field="weakspotHitRate"
            />
            <NumberField
              id="b-di"
              label={t("calc.distance@@Distance")}
              unit="m"
              store={bonuses}
              field="distance"
            />
          </div>
          <span class="text-muted-foreground text-xs font-medium">
            {t("calc.kw.inputs@@Keyword and status damage")}
          </span>
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <NumberField
              id="b-psi"
              label={t("calc.kw.psiMore@@More Psi Intensity")}
              unit=""
              store={bonuses}
              field="psi"
            />
            <NumberField
              id="b-st"
              label={t("calc.kw.statusDmg@@Status DMG")}
              unit="%"
              store={bonuses}
              field="statusDmg"
            />
            <NumberField
              id="b-el"
              label={t("calc.kw.elementalDmg@@Elemental DMG")}
              unit="%"
              store={bonuses}
              field="elementalDmg"
            />
            <NumberField
              id="b-kd"
              label={
                kwName
                  ? t("calc.kw.keywordDmgOf@@{{name}} DMG", { name: kwName })
                  : t("calc.kw.keywordDmg@@Keyword DMG")
              }
              unit="%"
              store={bonuses}
              field="keywordDmg"
            />
            <NumberField
              id="b-tr"
              label={t("calc.kw.trigger@@Trigger chance per shot")}
              unit="%"
              store={bonuses}
              field="trigger"
            />
          </div>
          <p class="text-muted-foreground text-xs">
            {t(
              "calc.kw.inputHint@@Psi Intensity from your armor ({{armor}}) is added automatically, as are mod effects. Enter other sources (weapon, character, buffs) in the field. In total, with percent bonuses, the calculation uses {{total}}. Elemental DMG counts for the element of the weapon's keyword (Burn: Blaze, Power Surge: Shock, Frost Vortex: Frost, Unstable Bomber: Blast). Leave the trigger chance empty to use the value from the game data.",
              { armor: psiArmor, total: psiTotal },
            )}
          </p>
        </Card.Content>
      </Card.Root>

      {w && res && (
        <KeywordPanel
          view={traitView.value}
          result={res.r.keyword}
          override={res.override}
          weaponBurstDps={res.r.burstDps}
          weaponSustainedDps={res.r.sustainedDps}
          totalBurstDps={res.r.totalBurstDps}
          totalSustainedDps={res.r.totalSustainedDps}
          psi={res.psi}
        />
      )}

      <ModPanel
        ctx={modCtx}
        status={modStatus}
        slots={modSlots}
        views={modViews}
      />

      <ArmorPanel
        ctx={armorCtx}
        status={armorStatus}
        result={armorResult}
        labels={bucketLabels(bucketLabel)}
      />

      {w && res && (
        <Card.Root class="lg:col-span-2">
          <Card.Header class="pb-3">
            <Card.Title>{t("calc.results@@Results")}</Card.Title>
            <Card.Description>
              {t("calc.perBullet@@Per bullet")}
              {w.pellets > 1 && (
                <>
                  {" "}
                  (
                  {t("calc.perPellet@@per pellet, {{n}} pellets per shot", {
                    n: w.pellets,
                  })}
                  )
                </>
              )}
              {res.r.falloffFactor < 1 && (
                <>
                  {" "}
                  ·{" "}
                  {t("calc.falloff@@falloff {{p}}", {
                    p: p1(res.r.falloffFactor),
                  })}
                </>
              )}
            </Card.Description>
          </Card.Header>
          <Card.Content class="flex flex-col gap-3">
            <div class="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <Stat
                label={t("calc.normal@@Normal hit")}
                value={n0(res.r.normal)}
              />
              <Stat label={t("calc.crit@@Crit")} value={n0(res.r.crit)} />
              <Stat
                label={t("calc.weakspot@@Weakspot")}
                value={n0(res.r.weakspot)}
              />
              <Stat
                label={t("calc.critWeakspot@@Crit + weakspot")}
                value={n0(res.r.critWeakspot)}
              />
              <Stat
                label={t("calc.average@@Average")}
                value={n0(res.r.averageHit)}
              />
            </div>
            <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat
                label={
                  res.r.keyword && res.r.keyword.burstDps > 0
                    ? t("calc.burstDpsTotal@@Burst DPS (with keyword)")
                    : t("calc.burstDps@@Burst DPS")
                }
                value={n0(res.r.totalBurstDps)}
                strong
              />
              <Stat
                label={
                  res.r.keyword && res.r.keyword.sustainedDps > 0
                    ? t("calc.sustainedDpsTotal@@Sustained DPS (with keyword)")
                    : t("calc.sustainedDps@@Sustained DPS")
                }
                value={n0(res.r.totalSustainedDps)}
                strong
              />
              <Stat
                label={t("calc.magDamage@@Magazine damage")}
                value={n0(res.r.magazineDamage)}
              />
              <Stat
                label={t("calc.cycle@@Magazine + reload")}
                value={`${res.r.magazine} × ${n1(res.r.magazineTime)} s + ${n1(w.reloadSeconds)} s`}
              />
            </div>
            <p class="text-muted-foreground text-xs">
              {t(
                "calc.model@@Model: Damage × (1 + Attack %) × (1 + Weapon DMG) × (1 + DMG vs enemy type) × (1 + Crit DMG + Weakspot DMG + Vulnerability). Crit and weakspot are additive. The model is based on community tests, not on the game code. Mods and the weapon trait's keyword are included (see above); the DPS values include the keyword damage.",
              )}
            </p>
          </Card.Content>
        </Card.Root>
      )}
    </div>
  );
});
