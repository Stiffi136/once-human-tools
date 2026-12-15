import type { EnemyClass } from "../../lib/target";
import {
  $,
  component$,
  useComputed$,
  useSignal,
  useTask$,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { scenarioOf, type ScenarioState } from "../../lib/scenario";
import { cn } from "@qwik-ui/utils";
import { LuPlus, LuReplace, LuTrash2 } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import {
  defaultSetting,
  type AttrEffect,
  type EffectSetting,
} from "../../lib/buff-effects";
import { HP_AFFIX, PSI_INTENSITY, type ArmorSlot } from "../../lib/armor";
import {
  addInventoryItem,
  inInventory,
  type ArmorItem as InventoryArmor,
  type InventoryItem,
} from "../../lib/builds";
import { isAbsoluteBucket, type Bucket } from "../../lib/mods";
import {
  PickerDialog,
  PickerGroup,
  UpgradeTag,
  chipClass,
  pickRowClass,
} from "../common/picker-dialog";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import { Section } from "../common/section";
import { Segmented } from "../common/segmented";
import { GameIcon } from "../game-icon/game-icon";
import { Button, Skeleton } from "../ui";
import { MAIN_ATTR } from "./bucket-labels";
import {
  conditionLabeler,
  selfStatusOffNoter,
  conditionLabels,
  unavailableNoter,
} from "./cond-labels";
import {
  CustomBonuses,
  EffectRow,
  KindBadge,
  fieldClass,
} from "./effect-controls";
import {
  armorResult,
  armorView,
  emptyArmorResult,
  type ArmorContext,
  type ArmorResult,
  type ArmorState,
  type EffectView,
} from "./armor-view";
import { effectRows, type EffectRowModel } from "./effect-rows";
import { effectTexts } from "./effect-texts";
import { GameText } from "./game-text";
import type { RichView } from "./rich-view";
import { armorEffectKey, type SimView } from "./sim-calc";
import { InventoryButton } from "./inventory-button";
import { SlotGlyph } from "./slot-glyph";
import { WildcardBadge } from "./wildcard-badge";
import type { Wildcards } from "../../lib/wildcards";

/** Flat values (Psi Intensity, stacks) are shown as numbers, the rest as percent. */
const isAbsolute = (bucket: string) => isAbsoluteBucket(bucket as Bucket);

/** Box of an armor picture (the pictures are coloured, on transparent). */
const ICON_BOX = "bg-muted/60 rounded-sm";

export interface ArmorPanelProps {
  /** Game data of the armor (armorContext(await loadArmor(tableByKey), translator)). */
  ctx: Signal<NoSerialize<ArmorContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  /** The build: the panel reads and changes its armor state (`build.armor`). */
  build: {
    armor: ArmorState;
    scenario?: ScenarioState;
    /** The target (its class decides checks of a unit's class). */
    target?: { enemyClass: EnemyClass };
  };
  /** The player's own items: the picker offers the armor parts first; the panel adds parts. */
  inventory: { list: InventoryItem[] };
  /**
   * Output: the bonuses of the worn armor for the damage model. Set by the panel whenever
   * the armor, a switch or an own bonus changes.
   */
  result: Signal<ArmorResult>;
  /**
   * Display names of the buckets (key = bucket id, e.g. "statusDmg", "kw.burn.dmg"), see
   * bucketLabels in bucket-labels.ts. A bucket without a name shows its id.
   */
  labels?: Record<string, string>;
  /** The last simulation: how each effect is counted (simulated or an assumption) and its activity. */
  sim?: Signal<SimView | null>;
  /** The automatic distance of the build's guns (the scenario's distance is empty), in m. */
  autoDistance?: Signal<number>;
  /** The trait buffs of the main weapon (checks of weapon trait buffs), see traitBuffsOf. */
  weaponTraits?: Signal<number[]>;
  /** The automatic max stamina of the build (the scenario's max stamina is empty), see buildMaxStamina. */
  autoMaxStamina?: Signal<number>;
  /** The wildcards of the build that hold ("armor:top", "hide:mask"; lib/wildcards.ts activeWildcards). */
  wildcards?: Wildcards;
}

export const ArmorPanel = component$<ArmorPanelProps>(
  ({
    ctx,
    status,
    build,
    inventory,
    result,
    labels,
    sim,
    autoDistance,
    weaponTraits,
    autoMaxStamina,
    wildcards,
  }) => {
    const t = inlineTranslate();
    const unNote = unavailableNoter();
    // text helpers: the inline plugin wants params as `key: variable` pairs
    const wildLabel = t("opt.wild.any@@Any");
    const wildSetLabel = t("opt.wild.anyOfSet@@Any of the set");
    const wildHint = t(
      "opt.wild.hint@@Makes no damage difference (found by the optimizer): keep your item there or put any one in. The mark ends when you set another item.",
    );
    const wildSetHint = (set: string) =>
      t(
        "opt.wild.setHint@@Only the set counts here: any part of the set “{{set}}” gives the same damage. Keep yours or put another part of the set there.",
        { set: set },
      );
    const piecesText = (n: number, m: number) =>
      t("armor.pieces@@{{n}} of {{m}} pieces", { n: n, m: m });
    const hidesText = (n: number, m: number) =>
      t("armor.hidesCount@@{{n}} of {{m}} hides", { n: n, m: m });
    const piecesBadge = (n: number) =>
      t("armor.piecesBadge@@{{n}} pcs", { n: n });
    const fn = useFormatNumber();
    const active = useSignal(0);
    const search = useSignal("");
    const setFilter = useSignal("");
    const picking = useSignal(false);
    const pickingHide = useSignal(false);
    const hideSearch = useSignal("");
    const hideFamily = useSignal(0);
    /** Name of the Key Gear that a new piece replaced (the game lets you wear one), "" for none. */
    const keyReplaced = useSignal("");

    const view = useComputed$(() => {
      const c = ctx.value;
      return c
        ? armorView(
            c,
            build.armor,
            scenarioOf(
              build.scenario,
              autoDistance?.value,
              weaponTraits?.value,
              autoMaxStamina?.value,
              build.target?.enemyClass,
            ),
          )
        : null;
    });

    // hand the bonuses to the calculator
    const res = useComputed$(() =>
      view.value ? armorResult(view.value, build.armor) : emptyArmorResult(),
    );
    useTask$(({ track }) => {
      result.value = track(() => res.value);
    });

    /** Parts of the active slot, and their sets for the filter. */
    const slotItems = useComputed$(() => {
      const c = ctx.value;
      const slot = build.armor.slots[active.value]?.slot;
      if (!c || !slot) return { items: [], sets: [] as string[] };
      const items = c.items
        .filter((x) => x.slot === slot)
        .map((x) => ({ ...x }));
      const sets = [
        ...new Set(items.map((x) => x.setName).filter(Boolean)),
      ].sort((a, b) => a.localeCompare(b));
      return { items, sets };
    });

    const list = useComputed$(() => {
      const q = search.value.trim().toLowerCase();
      const set = setFilter.value;
      return slotItems.value.items.filter(
        (x) => (!q || x.search.includes(q)) && (!set || x.setName === set),
      );
    });

    /** Inventory parts for the active slot, with the display data of the part. */
    const owned = useComputed$(() => {
      const c = ctx.value;
      const slot = build.armor.slots[active.value]?.slot;
      if (!c || !slot) return [];
      const q = search.value.trim().toLowerCase();
      const byId = new Map(c.items.map((x) => [x.id, x]));
      const hideNames = new Map(c.hideItems.map((x) => [x.id, x.name]));
      return inventory.list
        .filter((x): x is InventoryArmor => x.kind === "armor")
        .map((x) => ({
          item: { ...x, hideName: (x.hide && hideNames.get(x.hide)) || "" },
          part: byId.get(x.partId),
        }))
        .filter(
          (x) =>
            x.part?.slot === slot &&
            (!q ||
              x.part.search.includes(q) ||
              x.item.note.toLowerCase().includes(q)),
        )
        .map((x) => ({ ...x.item, ...x.part!, id: x.item.id }));
    });

    /** Hides for the active slot (effect for this slot), damage effects first. */
    const hideList = useComputed$(() => {
      const c = ctx.value;
      const slot = build.armor.slots[active.value]?.slot;
      if (!c || !slot) return [];
      const q = hideSearch.value.trim().toLowerCase();
      const fam = hideFamily.value;
      return c.hideItems
        .filter(
          (x) =>
            x.slot === slot &&
            (!q || x.search.includes(q)) &&
            (!fam || x.tag === fam),
        )
        .map((x) => ({ ...x }));
    });

    /** Families with a set bonus among the hides of the active slot, for the filter. */
    const hideFamilies = useComputed$(() => {
      const c = ctx.value;
      const slot = build.armor.slots[active.value]?.slot;
      const out = new Map<number, string>();
      if (c && slot)
        for (const x of c.hideItems)
          if (x.slot === slot && x.tag) out.set(x.tag, x.family);
      return [...out].sort((a, b) => a[1].localeCompare(b[1]));
    });

    /**
     * Hides per family in the OTHER parts (the hide of the active slot is left out: the hide
     * chosen now replaces it). Key: family tag.
     */
    const hideOthers = useComputed$(() => {
      const c = ctx.value;
      const out: Record<number, number> = {};
      if (!c) return out;
      build.armor.slots.forEach((sl, i) => {
        if (i === active.value || !sl.hide || !sl.id) return;
        const part = c.data.partById.get(sl.id);
        if (!part || part.slot !== sl.slot) return;
        const tag = c.data.hides?.byId.get(sl.hide)?.effects[part.slot]?.tag;
        if (tag) out[tag] = (out[tag] ?? 0) + 1;
      });
      return out;
    });

    /**
     * Key Gear: the game lets you wear one piece (lib/armor.ts KEY_GEAR_LIMIT). A new piece in the
     * active slot replaces the Key Gear of another slot (that slot is emptied), with a note, as a new
     * food replaces the oldest one.
     */
    const keepOneKey = $(() => {
      const c = ctx.value;
      keyReplaced.value = "";
      if (!c) return;
      const cur = build.armor.slots[active.value];
      if (!cur?.id || !c.data.partById.get(cur.id)?.key) return;
      const names: string[] = [];
      build.armor.slots.forEach((sl, i) => {
        if (i === active.value || !sl.id) return;
        const other = c.data.partById.get(sl.id);
        if (!other?.key) return;
        names.push(c.items.find((x) => x.id === sl.id)?.name ?? sl.id);
        sl.id = null;
        sl.hide = null;
      });
      keyReplaced.value = names.join(", ");
    });

    /** Put a hide into the part of the active slot (null = none); a new hide starts with default settings. */
    const setHide = $((id: string | null) => {
      const x = build.armor.slots[active.value];
      if (!x || x.hide === id) return;
      x.hide = id;
      const prefix = `hide:${x.slot}`;
      for (const k of Object.keys(build.armor.effects))
        if (k.startsWith(prefix + ":")) delete build.armor.effects[k];
      delete build.armor.custom[prefix];
    });

    /** Short name of a hide family (buff sub tags 201..208); the game's name as fallback. */
    const familyNames: Record<number, string> = {
      201: t("armor.family.deer@@Deer"),
      202: t("armor.family.wolf@@Wolf"),
      203: t("armor.family.rabbit@@Rabbit"),
      204: t("armor.family.sheep@@Sheep"),
      205: t("armor.family.bear@@Bear"),
      206: t("armor.family.crocodile@@Crocodile"),
      207: t("armor.family.fox@@Fox"),
      208: t("armor.family.cow@@Cow"),
    };
    const familyName = (tag: number, game: string) => familyNames[tag] || game;

    const openPicker = $((i: number) => {
      active.value = i;
      search.value = "";
      setFilter.value = "";
      picking.value = true;
    });

    const p1 = (x: number, sign = true) =>
      `${sign && x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
    const n0 = (x: number) => fn(Math.round(x));
    /** "(+120 hide)": the part of a base value that comes from the hide. */
    const hideTag = (x: number) => {
      const v = fn(Math.round(x));
      return t("armor.fromHide@@(+{{v}} hide)", { v: v });
    };
    /** Effect value: percent for rates, number for flat values. */
    const pv = (bucket: string, x: number) =>
      isAbsolute(bucket)
        ? `${x > 0 ? "+" : ""}${fn(x, { maximumFractionDigits: 1 })}`
        : p1(x);

    const slotLabel: Record<ArmorSlot, string> = {
      helmet: t("armor.slot.helmet@@Helmet"),
      mask: t("armor.slot.mask@@Mask"),
      top: t("armor.slot.top@@Top"),
      gloves: t("armor.slot.gloves@@Gloves"),
      bottoms: t("armor.slot.bottoms@@Bottoms"),
      shoes: t("armor.slot.shoes@@Shoes"),
    };
    /** What a hide gives a part of each slot (the effect groups of the game). */
    const slotHideHint: Record<ArmorSlot, string> = {
      helmet: t("armor.hideFor.helmet@@damage reduction"),
      mask: t("armor.hideFor.mask@@damage"),
      top: t("armor.hideFor.top@@temperature resistance"),
      gloves: t("armor.hideFor.gloves@@gathering yield"),
      bottoms: t("armor.hideFor.bottoms@@temperature resistance"),
      shoes: t("armor.hideFor.shoes@@movement"),
    };
    /** Name of a bucket (from the calculator); without a name the id is shown. */
    const bucketLabel = (b: string) => labels?.[b] ?? b;
    const condLabel = conditionLabeler();
    const selfOff = selfStatusOffNoter();
    const texts = effectTexts(fn);

    const state = build.armor;
    const s = state.slots[active.value];
    const v = view.value;
    const part = v?.parts[active.value] ?? null;
    // plain copies: `part.tier` in JSX would be wrapped as a store prop and not update the child
    const partTiers = part ? [...part.tiers] : [];
    const partStars = part ? [...part.stars] : [];
    const partTier = part?.tier ?? 0;
    const partStar = part?.star ?? 0;
    const c = ctx.value;
    const activeSlotName = s ? slotLabel[s.slot] : "";
    const count = list.value.length;
    const hideCount = hideList.value.length;
    /** The wildcard of an armor slot: its badge texts (null: none). */
    const wildOf = (slot: string) => {
      const m = wildcards?.[`armor:${slot}`];
      if (!m) return null;
      const setName = m.set ? (c?.setNames.get(m.set) ?? String(m.set)) : "";
      return setName
        ? {
            kind: "set" as const,
            label: wildSetLabel,
            title: wildSetHint(setName),
          }
        : { kind: "any" as const, label: wildLabel, title: wildHint };
    };
    const activeWild = s ? wildOf(s.slot) : null;
    const hideWild = !!s && !!wildcards?.[`hide:${s.slot}`];
    // Plain copies for props of child components: `part.hide.rich` in JSX is a store prop that
    // keeps the value of the slot that was shown first when the slot tab changes (the text and the
    // badge of another slot's hide appeared next to the effects of this one).
    const skillKind = part?.skill?.kind ?? "text";
    const skillRich = part?.skill?.rich as RichView; // only used where part.skill exists
    const hideKind = part?.hide?.kind ?? "text";
    const hideRich = part?.hide?.rich as RichView; // only used where part.hide exists
    const hideIcons = part?.hide ? [...part.hide.icons] : [];
    const hideName = part?.hide?.name ?? "";
    const partIcons = part ? [...part.icons] : [];
    // Key Gear in another slot (the picker says that a new piece replaces it)
    const keyOther = v?.parts.find((p, i) => !!p?.key && i !== active.value);
    const keyOtherName = keyOther?.name ?? "";
    const keyOtherSlot = keyOther?.slot ?? "";
    // Key Gear beyond the first (an older build): its key effect does not count
    const keyInactive = v?.parts.filter((p) => !!p?.keyInactive) ?? [];
    const keyInactiveNames = keyInactive.map((p) => p!.name).join(", ");
    const keyReplacedName = keyReplaced.value;
    const keyActiveName =
      v?.parts.find((p) => !!p?.key && !p.keyInactive)?.name ?? "";
    const partName = part?.name ?? "";
    const rowKey = `${s?.slot}:${s?.id}`;
    const hideBonusText = part?.hide ? p1(part.hide.statBonus) : "";
    const hp = res.value.hp ?? 0;
    const hpHide = res.value.hideStats?.[HP_AFFIX] ?? 0;
    const psiHide = res.value.hideStats?.[PSI_INTENSITY] ?? 0;

    const effectInfo = sim?.value?.effectInfo;
    /** One row: an effect, or the effects of one course (same controls as in the mod panel). */
    const effectRow = (row: EffectRowModel<EffectView>) => {
      const e = row.items[0];
      const key = e.key;
      const keys = row.items.map((r) => r.key);
      const set = state.effects[key] ?? defaultSetting(e.effect);
      const x = e.effect;
      // plain copy (docs/development.md, Qwik pitfalls): `x.maxStacks` in JSX would be an immutable prop
      const stackCap = x.maxStacks;
      const valueText = (y: AttrEffect) => {
        const perStack = pv(y.bucket, y.perStack);
        const maxStacks = y.maxStacks;
        return [
          y.value !== 0 ? pv(y.bucket, y.value) : "",
          y.perStack !== 0
            ? t("armor.perStack@@{{v}} per stack, max. {{n}}", {
                v: perStack,
                n: maxStacks,
              })
            : "",
        ]
          .filter(Boolean)
          .join(" ");
      };
      const conditions = conditionLabels(condLabel, x.conditions);
      if (x.duration > 0)
        conditions.push(`${fn(x.duration, { maximumFractionDigits: 1 })} s`);
      const course = texts.course(
        row.items.map((r) => r.effect),
        (y, n) => pv(y.bucket, n),
      );
      if (course) conditions.push(course);
      const decay = texts.stackDecay(x);
      if (decay) conditions.push(decay);
      if (row.extra) conditions.push(texts.extra);
      const info = effectInfo?.[armorEffectKey(key)];
      const mean = x.course
        ? row.items
            .map((r) =>
              pv(
                r.effect.bucket,
                effectInfo?.[armorEffectKey(r.key)]?.value ?? 0,
              ),
            )
            .join(" / ")
        : undefined;
      return (
        <EffectRow
          key={`${rowKey}:${key}`}
          parts={row.items.map((r) => ({
            label:
              bucketLabel(r.effect.bucket) +
              (MAIN_ATTR.has(r.effect.attr) ? "" : ` (${r.attrName})`),
            value: valueText(r.effect),
          }))}
          conditions={conditions}
          setting={{ on: set.on, stacks: set.stacks, uptime: set.uptime }}
          maxStacks={stackCap}
          conditional={
            x.conditions.length > 0 ||
            x.duration > 0 ||
            x.perStack !== 0 ||
            !!x.course?.length
          }
          mode={info?.mode}
          simText={
            (info?.mode === "scenario" && !(info.active ?? 0)
              ? selfOff(x)
              : null) ?? texts.simulated(info, x.maxStacks, mean)
          }
          fixedStacks={info?.mode === "scenario" && info.stacks !== undefined}
          onChange$={$((next: EffectSetting) => {
            // the members of a course row share the setting
            for (const k of keys) build.armor.effects[k] = { ...next };
          })}
        />
      );
    };

    /** Effects of one source: the ones in the damage model with controls, the rest as text. */
    const effectList = (effects: EffectView[]) => (
      <>
        {effects.some((e) => e.inModel) && (
          <ul class="mt-0.5 flex flex-col">
            {effectRows(
              effects.filter((e) => e.inModel),
              (e) => e.effect,
            ).map(effectRow)}
          </ul>
        )}
        {effects.some((e) => !e.inModel) && (
          <p class="text-muted-foreground/80 text-xs">
            {t("armor.notInModel@@Not in the damage model:")}{" "}
            {Array.from(
              new Set(
                effects
                  .filter((e) => !e.inModel)
                  .map(
                    (e) =>
                      `${e.attrName}${unNote(e.effect)}${e.effect.target === "enemy" ? ` (${t("armor.onTarget@@on the target")})` : ""}`,
                  ),
              ),
            ).join(", ")}
          </p>
        )}
      </>
    );

    /** Own bonuses for a source whose effect the calculator cannot read. */
    const customList = (source: string) => (
      <div class="mt-1">
        <CustomBonuses
          list={state.custom[source] ?? []}
          labels={labels ?? {}}
          onAdd$={$(() => {
            const custom = build.armor.custom;
            if (!custom[source]) custom[source] = [];
            custom[source].push({ bucket: "weaponDmg", value: "0" });
          })}
        />
      </div>
    );

    const totals = res.value.totals;
    const psi = res.value.psiIntensity;
    const rowClass = "grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 py-2.5";

    return (
      <Section
        step="3"
        title={t("armor.heading@@Armor")}
        hint={t(
          "armor.hint@@Choose the armor parts. Set bonuses follow from the number of pieces of each set. Effects that the calculator can read from the game data are added to the bonuses; conditional effects are on by default with all stacks: set them to your situation.",
        )}
        contentClass="flex flex-col gap-3"
      >
        {status.value === "error" && (
          <p q:slot="actions" class="text-alert text-xs">
            {t("armor.loadError@@The armor could not be read.")}
          </p>
        )}
        {psi > 0 && (
          <span
            q:slot="actions"
            class="text-muted-foreground text-xs whitespace-nowrap"
          >
            {t("armor.hp@@HP")}{" "}
            <span class="text-foreground font-medium tabular-nums">
              {n0(hp)}
            </span>
            {" · "}
            {t("armor.psi@@Psi Intensity of the parts")}{" "}
            <span class="text-primary font-medium tabular-nums">{n0(psi)}</span>
          </span>
        )}

        {/* slots: one tile per slot, the active one shows its details below */}
        <div class="grid grid-cols-6 gap-1.5">
          {state.slots.map((x, i) => {
            const pv = v?.parts[i];
            const pvIcons = pv ? [...pv.icons] : [];
            const isActive = i === active.value;
            const wild = wildOf(x.slot);
            return (
              <button
                key={x.slot}
                type="button"
                title={
                  pv
                    ? `${pv.name} · ${pv.setName}${wild ? ` · ${wild.title}` : ""}`
                    : wild?.title
                }
                aria-pressed={isActive}
                data-armor-wild={wild ? `${x.slot}:${wild.kind}` : undefined}
                class={cn(
                  "focus-visible:ring-ring relative flex min-w-0 flex-col items-center gap-1 rounded-md border px-1.5 pt-2 pb-1.5 text-center transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                  wild && !isActive && "border-sky-400/40",
                  isActive
                    ? "border-primary bg-primary/10"
                    : "bg-background hover:border-zinc-600",
                )}
                onClick$={() => {
                  if (!build.armor.slots[i].id && ctx.value)
                    return openPicker(i);
                  active.value = i;
                }}
              >
                {wild && (
                  <WildcardBadge
                    kind={wild.kind}
                    label={wildLabel}
                    title={wild.title}
                    class="absolute top-1 right-1"
                  />
                )}
                {pv ? (
                  <GameIcon
                    key={`${x.slot}:${x.id}`}
                    name={pvIcons}
                    class={cn("size-8", ICON_BOX)}
                  >
                    <SlotGlyph slot={x.slot} class="size-4" />
                  </GameIcon>
                ) : (
                  <span class="text-muted-foreground/60 flex size-8 items-center justify-center rounded-full border border-dashed border-zinc-600">
                    {x.id && !c ? (
                      <Skeleton class="size-4 rounded-full" />
                    ) : (
                      <SlotGlyph slot={x.slot} class="size-4" />
                    )}
                  </span>
                )}
                <span class="text-muted-foreground text-[10px] leading-none font-medium tracking-wide uppercase">
                  {slotLabel[x.slot]}
                </span>
                <span
                  class={cn(
                    "w-full truncate text-xs leading-tight",
                    pv
                      ? cn(
                          "font-medium",
                          qualityOf(ITEM_QUALITY, pv.quality).text,
                        )
                      : wild
                        ? "font-medium text-sky-300"
                        : "text-muted-foreground/70",
                  )}
                >
                  {pv
                    ? pv.name
                    : wild
                      ? wildLabel
                      : t("armor.emptySlot@@Empty")}
                </span>
              </button>
            );
          })}
        </div>

        {status.value === "loading" && (
          <div class="flex flex-col gap-2" aria-busy="true">
            <span class="sr-only">
              {t("armor.loading@@Loading the armor …")}
            </span>
            <Skeleton class="h-10 w-full" />
          </div>
        )}

        {c && s && !part && (
          <div
            class={cn(
              "bg-background/60 flex items-center gap-3 rounded-md border border-dashed px-4 py-3",
              activeWild && "border-sky-400/40",
            )}
            data-armor-wild-empty={activeWild ? s.slot : undefined}
          >
            {activeWild && (
              <WildcardBadge label={wildLabel} title={activeWild.title} />
            )}
            <span class="text-muted-foreground text-sm">
              {activeWild
                ? t(
                    "armor.wildEmpty@@Any part: the slot “{{slot}}” makes no damage difference (found by the optimizer). Put any part there.",
                    { slot: activeSlotName },
                  )
                : t("armor.emptyNamed@@No part in the slot “{{slot}}”.", {
                    slot: activeSlotName,
                  })}
            </span>
            <Button
              size="sm"
              look="outline"
              class="ml-auto h-7 gap-1.5 px-2.5 text-xs"
              onClick$={() => openPicker(active.value)}
            >
              <LuPlus class="size-3.5" />
              {t("armor.choose@@Choose part")}
            </Button>
          </div>
        )}

        {keyInactiveNames && (
          <p
            class="rounded-md border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs text-amber-200"
            data-armor-key-warning
          >
            {t(
              "armor.keyTwo@@Only one piece of Key Gear can be worn (only one key effect is active). This build has more: the key effect of {{inactive}} does not count, only the one of {{active}}. Remove one of them.",
              { inactive: keyInactiveNames, active: keyActiveName },
            )}
          </p>
        )}
        {keyReplaced.value && (
          <p
            class="text-muted-foreground rounded-md border px-3 py-2 text-xs"
            data-armor-key-replaced
          >
            {t(
              "armor.keyReplaced@@Only one piece of Key Gear can be worn: {{name}} was taken off.",
              { name: keyReplacedName },
            )}
          </p>
        )}
        {c && s && part && (
          <div class="bg-background/60 flex flex-col rounded-md border">
            {/* selected part */}
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2.5">
              <div class="flex min-w-0 items-center gap-3">
                <GameIcon
                  key={rowKey}
                  name={partIcons}
                  alt={partName}
                  class={cn("size-9", ICON_BOX)}
                >
                  <SlotGlyph slot={part.slot} class="size-5" />
                </GameIcon>
                <div class="flex min-w-0 flex-col">
                  <span
                    class={cn(
                      "truncate text-sm leading-tight font-semibold",
                      qualityOf(ITEM_QUALITY, part.quality).text,
                    )}
                  >
                    {part.name}
                  </span>
                  <span class="text-muted-foreground flex items-center gap-1.5 text-xs">
                    {activeSlotName} ·{" "}
                    {part.key
                      ? t("armor.keyGear@@Key Gear")
                      : part.setName || t("armor.noSet@@No set")}
                    {activeWild && (
                      <WildcardBadge
                        kind={activeWild.kind}
                        label={activeWild.label}
                        title={activeWild.title}
                      />
                    )}
                  </span>
                </div>
              </div>
              <div class="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2">
                <Segmented
                  key={`${rowKey}:tier`}
                  label={t("armor.tier@@Tier")}
                  values={partTiers}
                  value={partTier}
                  onChange$={$((x: number) => {
                    build.armor.slots[active.value].tier = x;
                  })}
                />
                <Segmented
                  key={`${rowKey}:star`}
                  label={t("armor.star@@Stars")}
                  values={partStars}
                  value={partStar}
                  onChange$={$((x: number) => {
                    build.armor.slots[active.value].star = x;
                  })}
                />
                <div class="flex items-center gap-1">
                  <InventoryButton
                    inInventory={inInventory(inventory.list, {
                      kind: "armor",
                      partId: part.id,
                      tier: part.tier,
                      star: part.star,
                      ...(part.hide ? { hide: part.hide.id } : {}),
                    })}
                    onAdd$={$(() => {
                      const x = build.armor.slots[active.value];
                      if (!x.id) return;
                      inventory.list = addInventoryItem(inventory.list, {
                        kind: "armor",
                        partId: x.id,
                        tier: x.tier,
                        star: x.star,
                        ...(x.hide ? { hide: x.hide } : {}),
                      }).list;
                    })}
                  />
                  <Button
                    size="sm"
                    look="outline"
                    class="h-7 gap-1.5 px-2.5 text-xs"
                    onClick$={() => openPicker(active.value)}
                  >
                    <LuReplace class="size-3.5" />
                    {t("armor.change@@Change")}
                  </Button>
                  <Button
                    size="sm"
                    look="ghost"
                    class="text-muted-foreground size-7 p-0"
                    aria-label={t("armor.remove@@Remove")}
                    title={t("armor.remove@@Remove")}
                    onClick$={() => {
                      build.armor.slots[active.value].id = null;
                      build.armor.slots[active.value].hide = null;
                    }}
                  >
                    <LuTrash2 class="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>

            <ul class="flex flex-col divide-y px-3">
              <li class={rowClass}>
                <span class="text-muted-foreground text-xs font-medium">
                  {t("armor.stats@@Base values")}
                </span>
                <dl class="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                  {part.stats.map((x) => (
                    <div key={x.affix} class="flex items-baseline gap-1.5">
                      <dt class="text-muted-foreground text-xs">{x.name}</dt>
                      <dd
                        class={cn(
                          "font-medium tabular-nums",
                          x.affix === PSI_INTENSITY && "text-primary",
                        )}
                      >
                        {n0(x.value)}
                        {x.hide > 0 && (
                          <span
                            class="text-data-ref ml-1 text-xs font-normal"
                            title={
                              part.hide?.statBonusAssumed
                                ? t(
                                    "armor.hideStatHintAssumed@@Bonus of the hide's quality on the base HP and Psi Intensity. The game data module with the numbers is missing: values reported by players are used instead (assumption). Read the game data again.",
                                  )
                                : t(
                                    "armor.hideStatHint@@Bonus of the hide's quality on the base HP and Psi Intensity (from the game data).",
                                  )
                            }
                          >
                            {hideTag(x.hide)}
                          </span>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
              {part.skill && (
                <li class={rowClass}>
                  <div class="flex flex-col items-start gap-1.5">
                    <span class="text-muted-foreground text-xs font-medium">
                      {t("armor.skill@@Part effect")}
                    </span>
                    <KindBadge key={`${rowKey}:skill`} kind={skillKind} />
                  </div>
                  <div class="flex min-w-0 flex-col gap-1">
                    {part.skill.name && (
                      <span class="text-sm font-medium">{part.skill.name}</span>
                    )}
                    <GameText
                      key={`${rowKey}:skill`}
                      view={skillRich}
                      class="text-muted-foreground text-sm"
                    />
                    {effectList(part.skill.effects)}
                    {(part.skill.kind === "text" ||
                      part.skill.effects.some((e) => !e.inModel)) &&
                      customList(part.skill.source)}
                  </div>
                </li>
              )}
              {/* the hide crafted into the part */}
              <li class={rowClass}>
                <div class="flex flex-col items-start gap-1.5">
                  <span class="text-muted-foreground text-xs font-medium">
                    {t("armor.hide@@Hide")}
                  </span>
                  {hideWild && (
                    <span data-armor-hide-wild>
                      <WildcardBadge label={wildLabel} title={wildHint} />
                    </span>
                  )}
                  {part.hide && (
                    <KindBadge
                      key={`${rowKey}:${part.hide.id}`}
                      kind={hideKind}
                    />
                  )}
                </div>
                {part.hide ? (
                  <div class="flex min-w-0 flex-col gap-1">
                    <div class="flex min-w-0 items-center gap-2">
                      <GameIcon
                        key={`${rowKey}:${part.hide.id}`}
                        name={hideIcons}
                        alt={hideName}
                        class={cn("size-7 shrink-0", ICON_BOX)}
                      >
                        <SlotGlyph slot={part.slot} class="size-4" />
                      </GameIcon>
                      <span
                        class={cn(
                          "truncate text-sm font-medium",
                          qualityOf(ITEM_QUALITY, part.hide.quality).text,
                        )}
                      >
                        {part.hide.name}
                      </span>
                      <span class="text-muted-foreground truncate text-xs">
                        {part.hide.title}
                      </span>
                      <div class="ml-auto flex shrink-0 items-center gap-1">
                        <Button
                          size="sm"
                          look="outline"
                          class="h-7 gap-1.5 px-2.5 text-xs"
                          onClick$={() => {
                            hideSearch.value = "";
                            hideFamily.value = 0;
                            pickingHide.value = true;
                          }}
                        >
                          <LuReplace class="size-3.5" />
                          {t("armor.change@@Change")}
                        </Button>
                        <Button
                          size="sm"
                          look="ghost"
                          class="text-muted-foreground size-7 p-0"
                          aria-label={t("armor.removeHide@@Remove hide")}
                          title={t("armor.removeHide@@Remove hide")}
                          onClick$={() => setHide(null)}
                        >
                          <LuTrash2 class="size-3.5" />
                        </Button>
                      </div>
                    </div>
                    <GameText
                      key={`${rowKey}:${part.hide.id}`}
                      view={hideRich}
                      class="text-muted-foreground text-sm"
                    />
                    {part.hide.statBonus > 0 && (
                      <p class="text-muted-foreground text-xs">
                        {part.hide.statBonusAssumed
                          ? t(
                              "armor.hideStatsAssumed@@Quality bonus: HP and Psi Intensity of the part {{v}} (assumed: the game data module with the numbers is missing, read the game data again).",
                              { v: hideBonusText },
                            )
                          : t(
                              "armor.hideStats@@Quality bonus: HP and Psi Intensity of the part {{v}}.",
                              { v: hideBonusText },
                            )}
                      </p>
                    )}
                    {effectList(part.hide.effects)}
                    {(part.hide.kind === "text" ||
                      part.hide.effects.some((e) => !e.inModel)) &&
                      customList(part.hide.source)}
                  </div>
                ) : (
                  <div class="flex flex-wrap items-center gap-3">
                    <span class="text-muted-foreground text-sm">
                      {t(
                        "armor.noHide@@No hide. A hide crafted into the part gives it one effect; for this slot:",
                      )}{" "}
                      <span class="text-foreground">
                        {slotHideHint[part.slot]}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      look="outline"
                      class="ml-auto h-7 gap-1.5 px-2.5 text-xs"
                      onClick$={() => {
                        hideSearch.value = "";
                        hideFamily.value = 0;
                        pickingHide.value = true;
                      }}
                    >
                      <LuPlus class="size-3.5" />
                      {t("armor.chooseHide@@Choose hide")}
                    </Button>
                  </div>
                )}
              </li>
            </ul>
          </div>
        )}

        {/* sets */}
        {v && v.sets.length > 0 && (
          <div class="flex flex-col gap-2">
            <h3 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {t("armor.sets@@Set bonuses")}
            </h3>
            {v.sets.map((set) => (
              <div
                key={set.id}
                class="bg-background/60 flex flex-col rounded-md border"
              >
                <div class="flex items-center gap-3 border-b px-3 py-2">
                  <span class="text-sm font-semibold">{set.name}</span>
                  <span class="flex items-center gap-0.5" aria-hidden="true">
                    {Array.from({ length: set.total }, (_, i) => (
                      <span
                        key={i}
                        class={cn(
                          "h-1.5 w-3 rounded-full",
                          i < set.count ? "bg-primary" : "bg-zinc-700",
                        )}
                      />
                    ))}
                  </span>
                  <span class="text-muted-foreground text-xs tabular-nums">
                    {piecesText(set.count, set.total)}
                  </span>
                </div>
                <ul class="flex flex-col divide-y px-3">
                  {set.bonuses.map((b) => {
                    // plain copies (docs/development.md, Qwik pitfalls)
                    const bonusKind = b.kind;
                    const bonusRich = b.rich;
                    return (
                      <li
                        key={`${set.id}:${b.pieces}`}
                        class={cn(rowClass, !b.active && "opacity-45")}
                      >
                        <div class="flex flex-col items-start gap-1.5">
                          <span
                            class={cn(
                              "inline-flex h-5 items-center rounded-sm px-1.5 text-[11px] font-semibold tabular-nums",
                              b.active
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground border",
                            )}
                          >
                            {piecesBadge(b.pieces)}
                          </span>
                          {b.active && <KindBadge kind={bonusKind} />}
                        </div>
                        <div class="flex min-w-0 flex-col gap-1">
                          <GameText
                            view={bonusRich}
                            class={cn(
                              "text-sm",
                              b.active && "text-muted-foreground",
                            )}
                          />
                          {b.active && effectList(b.effects)}
                          {b.active &&
                            (b.kind === "text" ||
                              b.effects.some((e) => !e.inModel)) &&
                            customList(b.source)}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}

        {/* set bonuses of the hide families */}
        {v && v.hideSets.length > 0 && (
          <div class="flex flex-col gap-2">
            <h3 class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {t("armor.hideSets@@Hide set bonuses")}
            </h3>
            {v.hideSets.map((h) => {
              // plain copies (docs/development.md, Qwik pitfalls)
              const hideSetKind = h.kind;
              const hideSetRich = h.rich;
              return (
                <div
                  key={h.tag}
                  class="bg-background/60 flex flex-col rounded-md border"
                >
                  <div class="flex items-center gap-3 border-b px-3 py-2">
                    <span class="text-sm font-semibold">{h.name}</span>
                    <span class="text-muted-foreground text-xs">
                      {h.family}
                    </span>
                    <span class="text-muted-foreground ml-auto text-xs tabular-nums">
                      {hidesText(h.count, h.need)}
                    </span>
                  </div>
                  <div class={cn(rowClass, "px-3", !h.active && "opacity-45")}>
                    <div class="flex flex-col items-start gap-1.5">
                      <span
                        class={cn(
                          "inline-flex h-5 items-center rounded-sm px-1.5 text-[11px] font-semibold tabular-nums",
                          h.active
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground border",
                        )}
                      >
                        {piecesBadge(h.need)}
                      </span>
                      {h.active && <KindBadge kind={hideSetKind} />}
                    </div>
                    <div class="flex min-w-0 flex-col gap-1">
                      <GameText
                        view={hideSetRich}
                        class={cn(
                          "text-sm",
                          h.active && "text-muted-foreground",
                        )}
                      />
                      {h.active && effectList(h.effects)}
                      {h.active &&
                        (h.kind === "text" ||
                          h.effects.some((e) => !e.inModel)) &&
                        customList(h.source)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* totals of all parts */}
        <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
          <span class="text-muted-foreground mr-1">
            {t("armor.total@@All armor:")}
          </span>
          {Object.entries(totals)
            .filter(([, x]) => x !== 0)
            .map(([b, x]) => (
              <span
                key={b}
                class="bg-muted rounded-sm px-1.5 py-0.5 whitespace-nowrap"
              >
                {bucketLabel(b)}{" "}
                <span class="text-data-ref tabular-nums">{pv(b, x)}</span>
              </span>
            ))}
          {Object.values(totals).every((x) => x === 0) && (
            <span class="text-muted-foreground">
              {t("armor.totalNone@@no bonuses yet")}
            </span>
          )}
        </div>
        {(hp > 0 || psi > 0) && (
          <div class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
            <span class="text-muted-foreground mr-1">
              {t("armor.baseTotal@@Base values of the parts:")}
            </span>
            <span class="bg-muted rounded-sm px-1.5 py-0.5 whitespace-nowrap">
              {t("armor.hp@@HP")} <span class="tabular-nums">{n0(hp)}</span>
              {hpHide > 0 && (
                <span class="text-data-ref ml-1 tabular-nums">
                  {hideTag(hpHide)}
                </span>
              )}
            </span>
            <span class="bg-muted rounded-sm px-1.5 py-0.5 whitespace-nowrap">
              {t("calc.kw.psi@@Psi Intensity")}{" "}
              <span class="text-primary tabular-nums">{n0(psi)}</span>
              {psiHide > 0 && (
                <span class="text-data-ref ml-1 tabular-nums">
                  {hideTag(psiHide)}
                </span>
              )}
            </span>
          </div>
        )}

        <PickerDialog
          show={picking}
          title={t("armor.pickTitle@@Choose armor: {{slot}}", {
            slot: activeSlotName,
          })}
          search={search}
          placeholder={t("armor.search@@Search part or set name")}
          count={t("armor.matches@@Matches: {{n}}", { n: count })}
          closeLabel={t("armor.close@@Close")}
        >
          {picking.value && slotItems.value.sets.length > 1 && (
            <label
              q:slot="filters"
              class="text-muted-foreground flex items-center gap-2 text-xs"
            >
              {t("armor.setFilter@@Set")}
              <select
                class={cn(fieldClass, "text-foreground")}
                value={setFilter.value}
                onChange$={(_, el) => (setFilter.value = el.value)}
              >
                <option value="" selected={!setFilter.value}>
                  {t("armor.setAll@@All sets")}
                </option>
                {slotItems.value.sets.map((x) => (
                  <option key={x} value={x} selected={x === setFilter.value}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
          )}
          {picking.value && (
            <div class="flex flex-col gap-4">
              <PickerGroup
                title={t("armor.pickOwned@@Your inventory")}
                empty={
                  owned.value.length
                    ? ""
                    : t(
                        "armor.pickOwnedEmpty@@No part for this slot in your inventory yet. Choose a part below and add it with the package button.",
                      )
                }
              >
                {owned.value.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    class={cn(
                      pickRowClass,
                      "border-l-2",
                      qualityOf(ITEM_QUALITY, x.quality).border,
                    )}
                    onClick$={() => {
                      const slot = build.armor.slots[active.value];
                      slot.id = x.partId;
                      slot.tier = x.tier;
                      slot.star = x.star;
                      void setHide(x.hide ?? null);
                      void keepOneKey();
                      picking.value = false;
                    }}
                  >
                    <GameIcon
                      name={[...x.icons]}
                      class={cn("size-8", ICON_BOX)}
                    >
                      <SlotGlyph slot={x.slot} class="size-4" />
                    </GameIcon>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span
                        class={cn(
                          "truncate text-sm font-medium",
                          qualityOf(ITEM_QUALITY, x.quality).text,
                        )}
                      >
                        {x.name}
                      </span>
                      <span class="text-muted-foreground truncate text-xs">
                        {x.note || x.setName || t("armor.noSet@@No set")}
                        {x.hideName && ` · ${x.hideName}`}
                      </span>
                    </span>
                    <UpgradeTag text={`T${x.tier} · ★${x.star}`} />
                  </button>
                ))}
              </PickerGroup>
              <PickerGroup
                title={t("armor.pickAll@@All armor parts")}
                empty={list.value.length ? "" : t("armor.none@@No part found.")}
              >
                {list.value.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    class={cn(
                      pickRowClass,
                      "border-l-2",
                      qualityOf(ITEM_QUALITY, x.quality).border,
                      x.id === s?.id && "bg-primary/10",
                    )}
                    onClick$={() => {
                      build.armor.slots[active.value].id = x.id;
                      void keepOneKey();
                      picking.value = false;
                    }}
                  >
                    <GameIcon
                      name={[...x.icons]}
                      class={cn("size-8", ICON_BOX)}
                    >
                      <SlotGlyph slot={x.slot} class="size-4" />
                    </GameIcon>
                    <span class="flex min-w-0 flex-col">
                      <span
                        class={cn(
                          "truncate text-sm font-medium",
                          qualityOf(ITEM_QUALITY, x.quality).text,
                        )}
                      >
                        {x.name}
                      </span>
                      <span class="text-muted-foreground truncate text-xs">
                        {x.key
                          ? keyOtherName && x.slot !== keyOtherSlot
                            ? t(
                                "armor.keyReplaces@@Key Gear · replaces {{name}}",
                                { name: keyOtherName },
                              )
                            : t("armor.keyGear@@Key Gear")
                          : x.setName || t("armor.noSet@@No set")}
                      </span>
                    </span>
                  </button>
                ))}
              </PickerGroup>
            </div>
          )}
        </PickerDialog>

        <PickerDialog
          show={pickingHide}
          title={t("armor.pickHideTitle@@Choose hide: {{slot}}", {
            slot: activeSlotName,
          })}
          search={hideSearch}
          placeholder={t("armor.searchHide@@Search hide or effect")}
          count={t("armor.matches@@Matches: {{n}}", { n: hideCount })}
          closeLabel={t("armor.close@@Close")}
        >
          {pickingHide.value && hideFamilies.value.length > 1 && (
            <div q:slot="filters" class="flex flex-wrap items-center gap-1.5">
              <span class="text-muted-foreground w-14 text-xs">
                {t("armor.filterFamily@@Family")}
              </span>
              <button
                type="button"
                class={chipClass(!hideFamily.value)}
                onClick$={() => (hideFamily.value = 0)}
              >
                {t("armor.filterAll@@All")}
              </button>
              {hideFamilies.value
                .map(([tag, game]): [number, string] => [
                  tag,
                  familyName(tag, game),
                ])
                .sort((a, b) => a[1].localeCompare(b[1]))
                .map(([tag, name]) => (
                  <button
                    key={tag}
                    type="button"
                    class={chipClass(hideFamily.value === tag)}
                    onClick$={() =>
                      (hideFamily.value = hideFamily.value === tag ? 0 : tag)
                    }
                  >
                    {name}
                  </button>
                ))}
            </div>
          )}
          {pickingHide.value && (
            <div class="flex flex-col gap-4">
              {[true, false].map((auto) => {
                const rows = hideList.value.filter(
                  (x) => (x.kind === "auto") === auto,
                );
                return (
                  <PickerGroup
                    key={String(auto)}
                    title={
                      auto
                        ? t("armor.hidesAuto@@Effects in the damage model")
                        : t("armor.hidesText@@Other effects")
                    }
                    empty={
                      rows.length ? "" : t("armor.noHides@@No hide found.")
                    }
                  >
                    {rows.map((x) => {
                      const others = hideOthers.value[x.tag] ?? 0;
                      const completes = x.tag > 0 && others + 1 >= x.need;
                      return (
                        <button
                          key={x.id}
                          type="button"
                          class={cn(
                            pickRowClass,
                            "border-l-2",
                            qualityOf(ITEM_QUALITY, x.quality).border,
                            x.id === s?.hide && "bg-primary/10",
                            completes && "border-primary/60 bg-primary/5",
                          )}
                          onClick$={async () => {
                            await setHide(x.id);
                            pickingHide.value = false;
                          }}
                        >
                          <GameIcon
                            name={[...x.icons]}
                            class={cn("size-8", ICON_BOX)}
                          >
                            <SlotGlyph slot={x.slot} class="size-4" />
                          </GameIcon>
                          <span class="flex min-w-0 flex-1 flex-col">
                            <span
                              class={cn(
                                "truncate text-sm font-medium",
                                qualityOf(ITEM_QUALITY, x.quality).text,
                              )}
                            >
                              {x.name}
                              <span class="text-muted-foreground ml-2 text-xs font-normal">
                                {x.title}
                              </span>
                            </span>
                            <span
                              class="text-muted-foreground truncate text-xs"
                              title={x.text}
                            >
                              {x.text}
                            </span>
                            {x.tag > 0 && (
                              <span
                                class="flex min-w-0 items-center gap-1.5 text-xs"
                                title={x.setText}
                              >
                                <span
                                  class={cn(
                                    "shrink-0 font-medium tabular-nums",
                                    completes
                                      ? "text-primary"
                                      : "text-muted-foreground",
                                  )}
                                >
                                  {familyName(x.tag, x.family)} {others}/
                                  {x.need}
                                </span>
                                <span class="text-muted-foreground truncate">
                                  – {x.setName}: {x.setText}
                                </span>
                              </span>
                            )}
                          </span>
                          <span class="ml-auto flex shrink-0 flex-col items-end gap-1">
                            {x.label && <UpgradeTag text={x.label} />}
                            {completes && (
                              <span class="bg-primary/15 text-primary rounded-sm px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap">
                                {x.id === s?.hide
                                  ? t("armor.setActive@@Set active")
                                  : t("armor.setCompletes@@Completes set")}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </PickerGroup>
                );
              })}
            </div>
          )}
        </PickerDialog>
      </Section>
    );
  },
);
