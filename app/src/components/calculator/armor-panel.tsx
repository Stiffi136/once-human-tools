import {
  component$,
  useComputed$,
  useSignal,
  useStore,
  useTask$,
  useVisibleTask$,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import { defaultSetting, type Condition } from "../../lib/buff-effects";
import { PSI_INTENSITY, type ArmorSlot } from "../../lib/armor";
import { GameIcon } from "../game-icon/game-icon";
import { Badge, Button, Card, Checkbox, Input } from "../ui";
import {
  ARMOR_STORAGE_KEY,
  armorResult,
  armorView,
  defaultArmorState,
  emptyArmorResult,
  restoreArmorState,
  type ArmorContext,
  type ArmorResult,
  type ArmorState,
  type EffectView,
} from "./armor-view";

const LIST_MAX = 40;

/** Colours of the item quality (1 common … 4 legendary), as in the weapon list. */
const QUALITY_CLASS: Record<number, string> = {
  1: "text-foreground",
  2: "text-emerald-400",
  3: "text-sky-400",
  4: "text-amber-400",
};

/** The plain attribute of each bucket; other attributes (enemy class, target status) are named. */
const MAIN_ATTR = new Set([
  "attack_type_dam_add_rate_remote",
  "crit_rate",
  "crit_dam_rate",
  "weak_dam_rate",
]);

/** Buckets for own bonuses (the general damage buckets). */
const CUSTOM_BUCKETS = [
  "weaponDmg",
  "critRate",
  "critDmg",
  "weakspotDmg",
  "enemyDmg",
  "vulnerability",
] as const;

/** Value of an effect for display: a percentage for rates, a plain number for flat values. */
const absolute = (bucket: string, v: number) =>
  bucket === "psiIntensity" ||
  /\.(stacks|count|critEnable)$/.test(bucket) ||
  Math.abs(v) >= 5;

const selectClass =
  "border-input bg-background rounded-base h-9 border px-2 text-sm focus-visible:outline-none focus-visible:ring-2";

export interface ArmorPanelProps {
  /** Game data of the armor (armorContext(await loadArmor(tableByKey), translator)). */
  ctx: Signal<NoSerialize<ArmorContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  /**
   * Output: the bonuses of the worn armor for the damage model. Set by the panel whenever
   * the armor, a switch or an own bonus changes. The panel keeps and restores its own state
   * in localStorage (key ARMOR_STORAGE_KEY).
   */
  result: Signal<ArmorResult>;
  /**
   * Optional display names of buckets (key = bucket id, e.g. "statusDmg"). The panel knows the
   * six general damage buckets; other buckets show their id without a name here.
   */
  labels?: Record<string, string>;
}

export const ArmorPanel = component$<ArmorPanelProps>(
  ({ ctx, status, result, labels }) => {
    const t = inlineTranslate();
    const fn = useFormatNumber();
    const state = useStore<ArmorState>(defaultArmorState());
    const restored = useSignal(false);
    const active = useSignal(0);
    const search = useSignal("");
    const picking = useSignal(false);

    // eslint-disable-next-line qwik/no-use-visible-task -- localStorage is browser-only
    useVisibleTask$(() => {
      try {
        const raw = localStorage.getItem(ARMOR_STORAGE_KEY);
        if (raw) Object.assign(state, restoreArmorState(JSON.parse(raw)));
      } catch {
        /* ignore broken settings */
      }
      restored.value = true;
    });

    // keep the state for the next visit
    useTask$(({ track }) => {
      const json = track(() => JSON.stringify(state));
      track(() => restored.value);
      if (!restored.value || typeof localStorage === "undefined") return;
      localStorage.setItem(ARMOR_STORAGE_KEY, json);
    });

    const view = useComputed$(() => {
      const c = ctx.value;
      return c ? armorView(c, state) : null;
    });

    // hand the bonuses to the calculator
    const res = useComputed$(() =>
      view.value ? armorResult(view.value, state) : emptyArmorResult(),
    );
    useTask$(({ track }) => {
      result.value = track(() => res.value);
    });

    const list = useComputed$(() => {
      const c = ctx.value;
      const slot = state.slots[active.value]?.slot;
      if (!c || !slot) return [];
      const q = search.value.trim().toLowerCase();
      return c.items
        .filter((x) => x.slot === slot && (!q || x.search.includes(q)))
        .map((x) => ({ ...x }));
    });

    const p1 = (x: number, sign = true) =>
      `${sign && x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
    const n0 = (x: number) => fn(Math.round(x));
    /** Effect value: percent for rates, number for flat values. */
    const pv = (bucket: string, x: number) =>
      absolute(bucket, x)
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
    const bucketNames: Record<string, string> = {
      weaponDmg: t("armor.weaponDmg@@Weapon DMG"),
      critRate: t("armor.critRate@@Crit rate"),
      critDmg: t("armor.critDmg@@Crit DMG"),
      weakspotDmg: t("armor.weakspotDmg@@Weakspot DMG"),
      enemyDmg: t("armor.enemyDmg@@DMG vs enemy type"),
      vulnerability: t("armor.vulnerability@@Vulnerability"),
    };
    /** Name of a bucket; buckets added later fall back to their id. */
    const bucketLabel = (b: string) => labels?.[b] ?? bucketNames[b] ?? b;
    const condLabel = (c: Condition): string => {
      switch (c.id) {
        case "hit":
          return t("armor.cond.hit@@on hit");
        case "hurt":
          return t("armor.cond.hurt@@when hit");
        case "kill":
          return t("armor.cond.kill@@on kill");
        case "death":
          return t("armor.cond.death@@on death");
        case "reload":
          return t("armor.cond.reload@@after reload");
        case "magazine":
          return t("armor.cond.magazine@@magazine ammo");
        case "hp":
          return t("armor.cond.hp@@HP threshold");
        case "hpLow":
          return t("armor.cond.hpLow@@lower HP");
        case "combat":
          return t("armor.cond.combat@@combat state");
        case "state":
          return t("armor.cond.state@@special state");
        case "buff":
          return t("armor.cond.buff@@buff active");
        case "targetStatus":
        case "debuff_type_checker":
          return t("armor.cond.targetStatus@@status effect");
        case "keyword":
          return t("armor.cond.keyword@@keyword trigger");
        case "counter":
          return t("armor.cond.counter@@counter");
        case "item":
        case "use_heal_item_pre_effect_check":
          return t("armor.cond.item@@item use");
        case "nearby":
          return t("armor.cond.nearby@@enemies within {{n}} m", {
            n: c.value ?? "?",
          });
        case "distance":
          return t("armor.cond.distance@@distance up to {{n}} m", {
            n: c.value ?? "?",
          });
        case "shield":
          return t("armor.cond.shield@@shield");
        case "behind":
          return t("armor.cond.behind@@from behind");
        case "weaponType":
          return t("armor.cond.weaponType@@weapon type");
        case "skill_checker":
          return t("armor.cond.skill@@skill use");
        case "scene_checker":
          return t("armor.cond.scene@@scene condition");
        case "on_air_dist_trigger":
          return t("armor.cond.air@@while airborne");
        case "unit_prototype_checker":
          return t("armor.cond.enemyType@@enemy type");
        case "attribute":
        case "property":
        case "scaling":
          return t("armor.cond.attribute@@attribute value");
        default:
          return c.id;
      }
    };

    const s = state.slots[active.value];
    const v = view.value;
    const part = v?.parts[active.value] ?? null;
    const c = ctx.value;

    /** Switch, stacks and uptime of one effect (same controls as in the mod panel). */
    const effectRow = (e: EffectView) => {
      const key = e.key;
      const set = state.effects[key] ?? defaultSetting(e.effect);
      const x = e.effect;
      const conditional = x.conditions.length > 0 || x.duration > 0;
      return (
        <li key={key} class="flex flex-col gap-1.5 py-1.5">
          <label class="flex items-start gap-2">
            <Checkbox
              class="mt-0.5"
              checked={set.on}
              onInput$={(_, el) =>
                (state.effects[key] = { ...set, on: el.checked })
              }
            />
            <span class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span class="font-medium">
                {bucketLabel(x.bucket)}
                {!MAIN_ATTR.has(x.attr) && ` (${e.attrName})`}{" "}
                {x.value !== 0 && pv(x.bucket, x.value)}
                {x.perStack !== 0 && (
                  <>
                    {x.value !== 0 && " "}
                    {t("armor.perStack@@{{v}} per stack, max. {{n}}", {
                      v: pv(x.bucket, x.perStack),
                      n: x.maxStacks,
                    })}
                  </>
                )}
              </span>
              {x.conditions.map((cond) => (
                <Badge key={cond.id} look="outline" class="text-xs font-normal">
                  {condLabel(cond)}
                </Badge>
              ))}
              {x.duration > 0 && (
                <Badge look="outline" class="text-xs font-normal">
                  {fn(x.duration, { maximumFractionDigits: 1 })} s
                </Badge>
              )}
            </span>
          </label>
          {set.on && (x.maxStacks > 1 || conditional) && (
            <div class="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 pl-6 text-xs">
              {x.maxStacks > 1 && (
                <label class="flex items-center gap-2">
                  {t("armor.stacks@@Stacks")}
                  <input
                    type="range"
                    min={0}
                    max={x.maxStacks}
                    step={1}
                    value={set.stacks}
                    class="accent-primary w-28"
                    onInput$={(_, el) =>
                      (state.effects[key] = {
                        ...set,
                        stacks: Number(el.value),
                      })
                    }
                  />
                  <span class="w-10 tabular-nums">
                    {set.stacks}/{x.maxStacks}
                  </span>
                </label>
              )}
              {conditional && (
                <label class="flex items-center gap-2">
                  {t("armor.uptime@@Uptime")}
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(set.uptime * 100)}
                    class="accent-primary w-28"
                    onInput$={(_, el) =>
                      (state.effects[key] = {
                        ...set,
                        uptime: Number(el.value) / 100,
                      })
                    }
                  />
                  <span class="w-10 tabular-nums">
                    {Math.round(set.uptime * 100)} %
                  </span>
                </label>
              )}
            </div>
          )}
        </li>
      );
    };

    /** Effects of one source: the ones in the damage model with controls, the rest as text. */
    const effectList = (effects: EffectView[]) => (
      <>
        {effects.some((e) => e.inModel) && (
          <ul class="flex flex-col">
            {effects.filter((e) => e.inModel).map(effectRow)}
          </ul>
        )}
        {effects.some((e) => !e.inModel) && (
          <p class="text-muted-foreground text-xs">
            {t("armor.notInModel@@Not in the damage model:")}{" "}
            {Array.from(
              new Set(
                effects
                  .filter((e) => !e.inModel)
                  .map(
                    (e) =>
                      `${e.attrName}${e.effect.target === "enemy" ? ` (${t("armor.onTarget@@on the target")})` : ""}`,
                  ),
              ),
            ).join(", ")}
          </p>
        )}
      </>
    );

    /** Own bonuses for a source whose effect the calculator cannot read. */
    const customList = (source: string) => {
      const list = state.custom[source] ?? [];
      return (
        <div class="flex flex-col gap-2">
          {list.map((x, i) => (
            <div key={i} class="flex items-center gap-2">
              <select
                class={selectClass}
                value={x.bucket}
                onChange$={(_, el) => (x.bucket = el.value as typeof x.bucket)}
              >
                {CUSTOM_BUCKETS.map((b) => (
                  <option key={b} value={b} selected={b === x.bucket}>
                    {bucketLabel(b)}
                  </option>
                ))}
              </select>
              <Input
                type="number"
                inputMode="decimal"
                step="any"
                class="h-9 w-24 text-right"
                value={x.value}
                onInput$={(_, el) => (x.value = el.value)}
              />
              <span class="text-muted-foreground text-xs">%</span>
              <Button
                size="sm"
                look="ghost"
                class="text-muted-foreground px-2"
                aria-label={t("armor.remove@@Remove")}
                onClick$={() => list.splice(i, 1)}
              >
                ✕
              </Button>
            </div>
          ))}
          <div>
            <Button
              size="sm"
              look="outline"
              class="px-3"
              onClick$={() => {
                if (!state.custom[source]) state.custom[source] = [];
                state.custom[source].push({ bucket: "weaponDmg", value: "0" });
              }}
            >
              {t("armor.addBonus@@Add own bonus")}
            </Button>
          </div>
        </div>
      );
    };

    const totals = res.value.totals;
    const psi = res.value.psiIntensity;

    return (
      <Card.Root class="lg:col-span-2">
        <Card.Header class="pb-3">
          <Card.Title>{t("armor.heading@@Armor")}</Card.Title>
          <Card.Description>
            {t(
              "armor.hint@@Choose the armor parts. Set bonuses follow from the number of pieces of each set. Effects that the calculator can read from the game data are added to the bonuses; conditional effects are on by default with all stacks: set them to your situation.",
            )}
          </Card.Description>
        </Card.Header>
        <Card.Content class="flex flex-col gap-4">
          {/* slot tabs */}
          <div class="flex flex-wrap gap-1.5">
            {state.slots.map((x, i) => {
              const pv = v?.parts[i];
              return (
                <Button
                  key={x.slot}
                  size="sm"
                  look={i === active.value ? "primary" : "outline"}
                  class="h-auto gap-1.5 px-2.5 py-1"
                  onClick$={() => {
                    active.value = i;
                    picking.value = false;
                    search.value = "";
                  }}
                >
                  {pv && <GameIcon name={pv.icons} class="h-6 w-6" />}
                  <span>{slotLabel[x.slot]}</span>
                </Button>
              );
            })}
          </div>

          {status.value === "loading" && (
            <p class="text-muted-foreground text-sm">
              {t("armor.loading@@Loading the armor …")}
            </p>
          )}
          {status.value === "error" && (
            <p class="text-alert text-sm">
              {t("armor.loadError@@The armor could not be read.")}
            </p>
          )}

          {c && s && (
            <div class="flex flex-col gap-3">
              {/* selected part */}
              <div class="flex flex-wrap items-center gap-3">
                {part ? (
                  <>
                    <GameIcon
                      name={part.icons}
                      alt={part.name}
                      class="bg-muted h-12 w-12 rounded p-0.5"
                    />
                    <div class="flex min-w-0 flex-col">
                      <span
                        class={cn(
                          "font-semibold",
                          QUALITY_CLASS[part.quality] ?? "",
                        )}
                      >
                        {part.name}
                      </span>
                      <span class="text-muted-foreground text-xs">
                        {part.setName || t("armor.noSet@@No set")}
                      </span>
                    </div>
                  </>
                ) : (
                  <span class="text-muted-foreground text-sm">
                    {t("armor.empty@@No part in this slot.")}
                  </span>
                )}
                <div class="ml-auto flex items-center gap-2">
                  <Button
                    size="sm"
                    look="outline"
                    class="px-3"
                    onClick$={() => (picking.value = !picking.value)}
                  >
                    {part
                      ? t("armor.change@@Change")
                      : t("armor.choose@@Choose part")}
                  </Button>
                  {part && (
                    <Button
                      size="sm"
                      look="ghost"
                      class="text-muted-foreground px-3"
                      onClick$={() => (s.id = null)}
                    >
                      {t("armor.remove@@Remove")}
                    </Button>
                  )}
                </div>
              </div>

              {/* picker */}
              {(picking.value || !part) && (
                <div class="flex flex-col gap-2">
                  <Input
                    type="search"
                    class="h-9"
                    placeholder={t("armor.search@@Search part or set name")}
                    autoComplete="off"
                    bind:value={search}
                  />
                  <ul class="rounded-base max-h-64 overflow-auto border text-sm">
                    {list.value.slice(0, LIST_MAX).map((x) => (
                      <li
                        key={x.id}
                        class={cn(
                          "hover:bg-accent flex cursor-pointer items-center gap-2 border-b px-3 py-1.5 last:border-b-0",
                          x.id === s.id && "bg-accent",
                        )}
                        onClick$={() => {
                          s.id = x.id;
                          picking.value = false;
                        }}
                      >
                        <GameIcon name={x.icons} class="h-7 w-7" />
                        <span class={QUALITY_CLASS[x.quality] ?? ""}>
                          {x.name}
                        </span>
                        <span class="text-muted-foreground ml-auto shrink-0 text-xs">
                          {x.setName}
                        </span>
                      </li>
                    ))}
                    {list.value.length > LIST_MAX && (
                      <li class="text-muted-foreground px-3 py-1.5">
                        {t("armor.more@@… {{n}} more, refine the search", {
                          n: list.value.length - LIST_MAX,
                        })}
                      </li>
                    )}
                    {!list.value.length && (
                      <li class="text-muted-foreground px-3 py-1.5">
                        {t("armor.none@@No part found.")}
                      </li>
                    )}
                  </ul>
                </div>
              )}

              {part && (
                <>
                  <div class="flex flex-wrap gap-4">
                    <div class="flex flex-col gap-1">
                      <span class="text-muted-foreground text-xs">
                        {t("armor.tier@@Tier")}
                      </span>
                      <div class="flex gap-1">
                        {part.tiers.map((x) => (
                          <Button
                            key={x}
                            size="sm"
                            look={x === part.tier ? "primary" : "outline"}
                            class="w-9"
                            onClick$={() => (s.tier = x)}
                          >
                            {x}
                          </Button>
                        ))}
                      </div>
                    </div>
                    <div class="flex flex-col gap-1">
                      <span class="text-muted-foreground text-xs">
                        {t("armor.star@@Stars")}
                      </span>
                      <div class="flex gap-1">
                        {part.stars.map((x) => (
                          <Button
                            key={x}
                            size="sm"
                            look={x === part.star ? "primary" : "outline"}
                            class="w-9"
                            onClick$={() => (s.star = x)}
                          >
                            {x}
                          </Button>
                        ))}
                      </div>
                    </div>
                    <div class="ml-auto flex flex-wrap gap-2">
                      {part.stats.map((x) => (
                        <div
                          key={x.affix}
                          class="rounded-base bg-background flex flex-col px-3 py-1.5"
                        >
                          <span class="text-muted-foreground text-xs">
                            {x.name}
                          </span>
                          <span
                            class={cn(
                              "font-medium tabular-nums",
                              x.affix === PSI_INTENSITY && "text-primary",
                            )}
                          >
                            {n0(x.value)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {part.skill && (
                    <div class="rounded-base flex flex-col gap-1 border px-3 py-2 text-sm">
                      <div class="flex flex-wrap items-baseline gap-2">
                        <span class="font-medium">
                          {t("armor.skill@@Part effect")}
                        </span>
                        <span class="text-muted-foreground text-xs">
                          {part.skill.name}
                        </span>
                        {part.skill.kind === "auto" ? (
                          <Badge class="text-xs">
                            {t("armor.auto@@calculated")}
                          </Badge>
                        ) : (
                          <Badge look="outline" class="text-xs">
                            {t("armor.textOnly@@not calculated")}
                          </Badge>
                        )}
                      </div>
                      <p>{part.skill.text}</p>
                      {effectList(part.skill.effects)}
                      {(part.skill.kind === "text" ||
                        part.skill.effects.some((e) => !e.inModel)) &&
                        customList(part.skill.source)}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* sets */}
          {v && v.sets.length > 0 && (
            <div class="flex flex-col gap-3">
              <span class="text-sm font-medium">
                {t("armor.sets@@Set bonuses")}
              </span>
              {v.sets.map((set) => (
                <div
                  key={set.id}
                  class="rounded-base flex flex-col gap-1 border px-3 py-2 text-sm"
                >
                  <div class="flex flex-wrap items-baseline gap-2">
                    <span class="font-semibold">{set.name}</span>
                    <span class="text-muted-foreground text-xs">
                      {t("armor.pieces@@{{n}} of {{m}} pieces", {
                        n: set.count,
                        m: set.total,
                      })}
                    </span>
                  </div>
                  <ul class="flex flex-col divide-y">
                    {set.bonuses.map((b) => (
                      <li
                        key={b.pieces}
                        class={cn(
                          "flex flex-col gap-1 py-2",
                          !b.active && "text-muted-foreground opacity-60",
                        )}
                      >
                        <div class="flex flex-wrap items-baseline gap-2">
                          <Badge
                            look={b.active ? "primary" : "outline"}
                            class="text-xs"
                          >
                            {t("armor.piecesBadge@@{{n}} pcs", {
                              n: b.pieces,
                            })}
                          </Badge>
                          {b.active &&
                            (b.kind === "auto" ? (
                              <Badge class="text-xs">
                                {t("armor.auto@@calculated")}
                              </Badge>
                            ) : (
                              <Badge look="outline" class="text-xs">
                                {t("armor.textOnly@@not calculated")}
                              </Badge>
                            ))}
                        </div>
                        <p>{b.text}</p>
                        {b.active && effectList(b.effects)}
                        {b.active &&
                          (b.kind === "text" ||
                            b.effects.some((e) => !e.inModel)) &&
                          customList(b.source)}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {/* totals of all parts */}
          <div class="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-sm">
            <span class="text-muted-foreground">
              {t("armor.total@@All armor:")}
            </span>
            {Object.entries(totals)
              .filter(([, x]) => x !== 0)
              .map(([b, x]) => (
                <span key={b} class="tabular-nums">
                  {bucketLabel(b)} {pv(b, x)}
                </span>
              ))}
            {Object.values(totals).every((x) => x === 0) && (
              <span class="text-muted-foreground">–</span>
            )}
            {psi > 0 && (
              <span class="text-primary ml-auto tabular-nums">
                {t("armor.psi@@Psi Intensity")} {n0(psi)}
              </span>
            )}
          </div>
        </Card.Content>
      </Card.Root>
    );
  },
);
