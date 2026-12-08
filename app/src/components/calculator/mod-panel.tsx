import {
  component$,
  useComputed$,
  useSignal,
  useTask$,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import { defaultSetting, type Condition } from "../../lib/buff-effects";
import {
  GENERAL_BUCKETS,
  KEYWORD_IDS,
  MODEL_BUCKETS,
  isAbsoluteBucket,
  keywordBucket,
  parseKeywordBucket,
  type Bucket,
  type GeneralBucket,
  type KeywordStat,
  type ModSlot,
  type ModelBucket,
} from "../../lib/mods";
import { GameIcon } from "../game-icon/game-icon";
import { Badge, Button, Card, Checkbox, Input } from "../ui";
import {
  isModelEffect,
  modTotals,
  slotView,
  type EffectView,
  type ModContext,
  type ModSlotState,
  type SlotView,
} from "./mod-view";

const LIST_MAX = 40;

/** Colours of the mod quality (1 common … 5 legendary). */
const QUALITY_CLASS: Record<number, string> = {
  1: "text-foreground",
  2: "text-emerald-400",
  3: "text-sky-400",
  4: "text-violet-400",
  5: "text-amber-400",
};

/** The plain attribute of each bucket; other attributes (enemy class, target status) are named. */
const MAIN_ATTR = new Set([
  "attack_type_dam_add_rate_remote",
  "crit_rate",
  "crit_dam_rate",
  "weak_dam_rate",
  "attack",
  "weapon_rpm_add_rate",
  "weapon_magazine_size",
  "skill_power",
  "attack_type_dam_add_rate_dot",
  "element_type_dam_add_rate_fire",
  "element_type_dam_add_rate_ice",
  "element_type_dam_add_rate_lightning",
  "element_type_dam_add_rate_explode",
]);

/** Buckets for own bonuses: the general ones and DMG / trigger chance per keyword. */
const CUSTOM_BUCKETS: ModelBucket[] = [
  ...GENERAL_BUCKETS,
  ...KEYWORD_IDS.flatMap((id) => [
    keywordBucket(id, "dmg"),
    keywordBucket(id, "chance"),
  ]),
];

const selectClass =
  "border-input bg-background rounded-base h-9 border px-2 text-sm focus-visible:outline-none focus-visible:ring-2";

export interface ModPanelProps {
  ctx: Signal<NoSerialize<ModContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  slots: { list: ModSlotState[] };
  views: Signal<(SlotView | null)[]>;
}

export const ModPanel = component$<ModPanelProps>(
  ({ ctx, status, slots, views }) => {
    const t = inlineTranslate();
    const fn = useFormatNumber();
    const active = useSignal(0);
    const search = useSignal("");
    const picking = useSignal(false);

    // build the view models when the mod, level or shiny state of a slot changes
    useTask$(async ({ track }) => {
      const c = track(() => ctx.value);
      track(() =>
        slots.list.map((s) => `${s.code}|${s.level}|${s.shiny}`).join(","),
      );
      if (!c) return;
      views.value = await Promise.all(slots.list.map((s) => slotView(c, s)));
    });

    const list = useComputed$(() => {
      const c = ctx.value;
      const slot = slots.list[active.value]?.slot;
      if (!c || !slot) return [];
      const q = search.value.trim().toLowerCase();
      return c.items
        .filter((x) => x.slot === slot && (!q || x.search.includes(q)))
        .map((x) => ({ ...x }));
    });

    const totals = useComputed$(() => modTotals(views.value, slots.list));

    const p1 = (x: number, sign = true) =>
      `${sign && x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
    /** Value of a bucket: percent, or a plain number (stacks, Psi Intensity). */
    const bv = (b: Bucket, x: number) =>
      isAbsoluteBucket(b)
        ? `${x > 0 ? "+" : ""}${fn(x, { maximumFractionDigits: 2 })}`
        : p1(x);

    const slotLabel: Record<ModSlot, string> = {
      weapon: t("calc.mod.slot.weapon@@Weapon"),
      helmet: t("calc.mod.slot.helmet@@Helmet"),
      mask: t("calc.mod.slot.mask@@Mask"),
      top: t("calc.mod.slot.top@@Top"),
      gloves: t("calc.mod.slot.gloves@@Gloves"),
      bottoms: t("calc.mod.slot.bottoms@@Bottoms"),
      shoes: t("calc.mod.slot.shoes@@Shoes"),
    };
    const generalLabel: Record<GeneralBucket, string> = {
      weaponDmg: t("calc.weaponDmg@@Weapon DMG"),
      critRate: t("calc.critRate@@Crit rate"),
      critDmg: t("calc.critDmg@@Crit DMG"),
      weakspotDmg: t("calc.weakspotDmg@@Weakspot DMG"),
      enemyDmg: t("calc.enemyDmg@@DMG vs enemy type"),
      vulnerability: t("calc.vulnerability@@Vulnerability"),
      attackPct: t("calc.bucket.attackPct@@Attack"),
      fireRate: t("calc.fireRate@@Fire rate"),
      magazinePct: t("calc.magazine@@Magazine"),
      psiIntensity: t("calc.kw.psi@@Psi Intensity"),
      psiPct: t("calc.bucket.psiPct@@Psi Intensity %"),
      statusDmg: t("calc.kw.statusDmg@@Status DMG"),
      blazeDmg: t("calc.bucket.blazeDmg@@Blaze DMG"),
      frostDmg: t("calc.bucket.frostDmg@@Frost DMG"),
      shockDmg: t("calc.bucket.shockDmg@@Shock DMG"),
      blastDmg: t("calc.bucket.blastDmg@@Blast DMG"),
    };
    const statLabel: Record<KeywordStat, string> = {
      dmg: t("calc.kwStat.dmg@@DMG"),
      chance: t("calc.kwStat.chance@@trigger chance"),
      critRate: t("calc.kwStat.critRate@@crit rate"),
      critDmg: t("calc.kwStat.critDmg@@crit DMG"),
      weakspotDmg: t("calc.kwStat.weakspotDmg@@weakspot DMG"),
      base: t("calc.kwStat.base@@base multiplier"),
      stacks: t("calc.kwStat.stacks@@max stacks"),
      duration: t("calc.kwStat.duration@@duration"),
      frequency: t("calc.kwStat.frequency@@tick rate"),
      critEnable: t("calc.kwStat.critEnable@@can crit"),
      count: t("calc.kwStat.count@@trigger count"),
    };
    const allKeywords = t("calc.kw.all@@All keywords");
    const bucketLabel = (b: ModelBucket): string => {
      const k = parseKeywordBucket(b);
      if (!k) return generalLabel[b as GeneralBucket] ?? b;
      const name =
        k.id === "all" ? allKeywords : (ctx.value?.keywordNames[k.id] ?? k.id);
      return `${name} ${statLabel[k.stat]}`;
    };
    const condLabel = (c: Condition): string => {
      switch (c.id) {
        case "hit":
          return t("calc.mod.cond.hit@@on hit");
        case "hurt":
          return t("calc.mod.cond.hurt@@when hit");
        case "kill":
          return t("calc.mod.cond.kill@@on kill");
        case "death":
          return t("calc.mod.cond.death@@on death");
        case "reload":
          return t("calc.mod.cond.reload@@after reload");
        case "magazine":
          return t("calc.mod.cond.magazine@@magazine ammo");
        case "hp":
          return t("calc.mod.cond.hp@@HP threshold");
        case "hpLow":
          return t("calc.mod.cond.hpLow@@lower HP");
        case "combat":
          return t("calc.mod.cond.combat@@combat state");
        case "state":
          return t("calc.mod.cond.state@@special state");
        case "buff":
          return t("calc.mod.cond.buff@@buff active");
        case "targetStatus":
          return t("calc.mod.cond.targetStatus@@target status");
        case "keyword":
          return t("calc.mod.cond.keyword@@keyword trigger");
        case "counter":
          return t("calc.mod.cond.counter@@counter");
        case "item":
          return t("calc.mod.cond.item@@item use");
        case "nearby":
          return t("calc.mod.cond.nearby@@enemies within {{n}} m", {
            n: c.value ?? "?",
          });
        case "distance":
          return t("calc.mod.cond.distance@@distance up to {{n}} m", {
            n: c.value ?? "?",
          });
        case "shield":
          return t("calc.mod.cond.shield@@shield");
        case "behind":
          return t("calc.mod.cond.behind@@from behind");
        case "weaponType":
          return t("calc.mod.cond.weaponType@@weapon type");
        case "attribute":
        case "property":
        case "scaling":
          return t("calc.mod.cond.attribute@@attribute value");
        default:
          return c.id;
      }
    };

    const s = slots.list[active.value];
    const v = views.value[active.value] ?? null;
    const c = ctx.value;

    const effectRow = (e: EffectView) => {
      const key = e.key;
      const set = s.effects[key] ?? defaultSetting(e);
      const conditional = e.conditions.length > 0 || e.duration > 0;
      return (
        <li key={e.key} class="flex flex-col gap-1.5 py-1.5">
          <label class="flex items-start gap-2">
            <Checkbox
              class="mt-0.5"
              checked={set.on}
              onInput$={(_, el) =>
                (s.effects[key] = { ...set, on: el.checked })
              }
            />
            <span class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span class="font-medium">
                {parseKeywordBucket(e.bucket)
                  ? e.attrName
                  : bucketLabel(e.bucket as ModelBucket)}
                {!parseKeywordBucket(e.bucket) &&
                  !MAIN_ATTR.has(e.attr) &&
                  ` (${e.attrName})`}{" "}
                {e.value !== 0 && bv(e.bucket, e.value)}
                {e.perStack !== 0 && (
                  <>
                    {e.value !== 0 && " "}
                    {t("calc.mod.perStack@@{{v}} per stack, max. {{n}}", {
                      v: bv(e.bucket, e.perStack),
                      n: e.maxStacks,
                    })}
                  </>
                )}
              </span>
              {e.conditions.map((x) => (
                <Badge key={x.id} look="outline" class="text-xs font-normal">
                  {condLabel(x)}
                </Badge>
              ))}
              {e.duration > 0 && (
                <Badge look="outline" class="text-xs font-normal">
                  {fn(e.duration, { maximumFractionDigits: 1 })} s
                </Badge>
              )}
            </span>
          </label>
          {set.on && (e.maxStacks > 1 || conditional) && (
            <div class="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 pl-6 text-xs">
              {e.maxStacks > 1 && (
                <label class="flex items-center gap-2">
                  {t("calc.mod.stacks@@Stacks")}
                  <input
                    type="range"
                    min={0}
                    max={e.maxStacks}
                    step={1}
                    value={set.stacks}
                    class="accent-primary w-28"
                    onInput$={(_, el) =>
                      (s.effects[key] = { ...set, stacks: Number(el.value) })
                    }
                  />
                  <span class="w-10 tabular-nums">
                    {set.stacks}/{e.maxStacks}
                  </span>
                </label>
              )}
              {conditional && (
                <label class="flex items-center gap-2">
                  {t("calc.mod.uptime@@Uptime")}
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(set.uptime * 100)}
                    class="accent-primary w-28"
                    onInput$={(_, el) =>
                      (s.effects[key] = {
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

    return (
      <Card.Root class="lg:col-span-2">
        <Card.Header class="pb-3">
          <Card.Title>{t("calc.mod.heading@@Mods")}</Card.Title>
          <Card.Description>
            {t(
              "calc.mod.hint@@Effects that the calculator can read from the game data are added to the bonuses. Conditional effects are on by default with all stacks: set them to your situation.",
            )}
          </Card.Description>
        </Card.Header>
        <Card.Content class="flex flex-col gap-4">
          {/* slot tabs */}
          <div class="flex flex-wrap gap-1.5">
            {slots.list.map((x, i) => {
              const sv = views.value[i];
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
                  {sv && (
                    <GameIcon
                      name={sv.icon}
                      class="h-5 w-5"
                      tint={
                        i === active.value
                          ? "currentColor"
                          : "var(--color-primary)"
                      }
                    />
                  )}
                  <span>{slotLabel[x.slot]}</span>
                </Button>
              );
            })}
          </div>

          {status.value === "loading" && (
            <p class="text-muted-foreground text-sm">
              {t("calc.mod.loading@@Loading the mods …")}
            </p>
          )}
          {status.value === "error" && (
            <p class="text-alert text-sm">
              {t("calc.mod.loadError@@The mods could not be read.")}
            </p>
          )}

          {c && s && (
            <div class="flex flex-col gap-3">
              {/* selected mod */}
              <div class="flex flex-wrap items-center gap-3">
                {v ? (
                  <>
                    <GameIcon
                      name={v.icon}
                      class="h-10 w-10"
                      tint="var(--color-primary)"
                    />
                    <div class="flex min-w-0 flex-col">
                      <span
                        class={cn(
                          "font-semibold",
                          QUALITY_CLASS[v.quality] ?? "",
                        )}
                      >
                        {v.name}
                        {v.shiny && " ✦"}
                      </span>
                      <span class="text-muted-foreground text-xs">
                        {v.variant || v.frameName}
                      </span>
                    </div>
                  </>
                ) : (
                  <span class="text-muted-foreground text-sm">
                    {t("calc.mod.empty@@No mod in this slot.")}
                  </span>
                )}
                <div class="ml-auto flex items-center gap-2">
                  <Button
                    size="sm"
                    look="outline"
                    class="px-3"
                    onClick$={() => (picking.value = !picking.value)}
                  >
                    {v
                      ? t("calc.mod.change@@Change")
                      : t("calc.mod.choose@@Choose mod")}
                  </Button>
                  {v && (
                    <Button
                      size="sm"
                      look="ghost"
                      class="text-muted-foreground px-3"
                      onClick$={() => {
                        s.code = null;
                        s.effects = {};
                        s.custom = [];
                      }}
                    >
                      {t("calc.mod.remove@@Remove")}
                    </Button>
                  )}
                </div>
              </div>

              {/* picker */}
              {(picking.value || !v) && (
                <div class="flex flex-col gap-2">
                  <Input
                    type="search"
                    class="h-9"
                    placeholder={t(
                      "calc.mod.search@@Search mod name or variant",
                    )}
                    autoComplete="off"
                    bind:value={search}
                  />
                  <ul class="rounded-base max-h-64 overflow-auto border text-sm">
                    {list.value.slice(0, LIST_MAX).map((x) => (
                      <li
                        key={x.code}
                        class={cn(
                          "hover:bg-accent flex cursor-pointer items-center gap-2 border-b px-3 py-1.5 last:border-b-0",
                          x.code === s.code && "bg-accent",
                        )}
                        onClick$={() => {
                          if (s.code !== x.code) {
                            s.code = x.code;
                            s.effects = {};
                            s.custom = [];
                          }
                          picking.value = false;
                        }}
                      >
                        <GameIcon
                          name={x.icon}
                          class="h-6 w-6"
                          tint="var(--color-primary)"
                        />
                        <span>{x.name}</span>
                        <span class="text-muted-foreground ml-auto shrink-0 text-xs">
                          {x.variant}
                        </span>
                      </li>
                    ))}
                    {list.value.length > LIST_MAX && (
                      <li class="text-muted-foreground px-3 py-1.5">
                        {t("calc.more@@… {{n}} more, refine the search", {
                          n: list.value.length - LIST_MAX,
                        })}
                      </li>
                    )}
                    {!list.value.length && (
                      <li class="text-muted-foreground px-3 py-1.5">
                        {t("calc.mod.none@@No mod found.")}
                      </li>
                    )}
                  </ul>
                </div>
              )}

              {v && (
                <>
                  <div class="flex flex-wrap items-center gap-4">
                    <label class="flex items-center gap-2 text-sm">
                      <span class="text-muted-foreground text-xs">
                        {t("calc.mod.level@@Mod level")}
                      </span>
                      <select
                        class={selectClass}
                        value={String(s.level)}
                        onChange$={(_, el) => (s.level = Number(el.value))}
                      >
                        {Array.from(
                          { length: c.data.maxLevel },
                          (_, i) => i + 1,
                        ).map((l) => (
                          <option
                            key={l}
                            value={String(l)}
                            selected={l === s.level}
                          >
                            {String(l)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <span class="text-muted-foreground text-xs">
                      {t("calc.mod.coreLevel@@Core effect level {{n}}", {
                        n: v.coreLevel,
                      })}
                    </span>
                    {v.hasShiny && (
                      <label class="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={s.shiny}
                          onInput$={(_, el) => (s.shiny = el.checked)}
                        />
                        {t("calc.mod.shiny@@Shiny")}
                      </label>
                    )}
                  </div>

                  <ul class="rounded-base flex flex-col divide-y border px-3 text-sm">
                    {v.entries.map((e) => (
                      <li key={e.key} class="flex flex-col gap-1 py-2">
                        <div class="flex flex-wrap items-baseline gap-2">
                          <span class="font-medium">
                            {e.key === "core"
                              ? t("calc.mod.core@@Core effect")
                              : e.key === "shiny"
                                ? t("calc.mod.shinyEffect@@Shiny effect")
                                : t("calc.mod.sub@@Attribute {{n}}", {
                                    n: Number(e.key.slice(3)) + 1,
                                  })}
                          </span>
                          {e.locked ? (
                            <span class="text-muted-foreground text-xs">
                              {t("calc.mod.locked@@locked at this level")}
                            </span>
                          ) : (
                            <span class="text-muted-foreground text-xs">
                              {e.title}
                            </span>
                          )}
                          {!e.locked &&
                            (e.kind === "auto" ? (
                              <Badge class="text-xs">
                                {t("calc.mod.auto@@calculated")}
                              </Badge>
                            ) : (
                              <Badge look="outline" class="text-xs">
                                {t("calc.mod.textOnly@@not calculated")}
                              </Badge>
                            ))}
                        </div>
                        {!e.locked && <p>{e.text}</p>}
                        {e.effects.some(isModelEffect) && (
                          <ul class="flex flex-col">
                            {e.effects.filter(isModelEffect).map(effectRow)}
                          </ul>
                        )}
                        {e.effects.some((x) => !isModelEffect(x)) && (
                          <p class="text-muted-foreground text-xs">
                            {t("calc.mod.notInModel@@Not in the damage model:")}{" "}
                            {e.effects
                              .filter((x) => !isModelEffect(x))
                              .map(
                                (x) =>
                                  `${x.attrName} ${p1(x.value || x.perStack)}${x.target === "enemy" ? ` (${t("calc.mod.onTarget@@on the target")})` : ""}`,
                              )
                              .join(", ")}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>

                  {/* own bonuses for effects the calculator cannot read */}
                  <div class="flex flex-col gap-2">
                    <span class="text-muted-foreground text-xs">
                      {t(
                        "calc.mod.customHint@@For effects marked as not calculated you can add the bonus yourself:",
                      )}
                    </span>
                    {s.custom.map((x, i) => (
                      <div key={i} class="flex items-center gap-2">
                        <select
                          class={selectClass}
                          value={x.bucket}
                          onChange$={(_, el) =>
                            (x.bucket = el.value as typeof x.bucket)
                          }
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
                          aria-label={t("calc.mod.remove@@Remove")}
                          onClick$={() => s.custom.splice(i, 1)}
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
                        onClick$={() =>
                          s.custom.push({ bucket: "weaponDmg", value: "0" })
                        }
                      >
                        {t("calc.mod.addBonus@@Add bonus")}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* totals of all slots */}
          <div class="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-sm">
            <span class="text-muted-foreground">
              {t("calc.mod.total@@All mods:")}
            </span>
            {MODEL_BUCKETS.filter((b) => totals.value[b] !== 0).map((b) => (
              <span key={b} class="tabular-nums">
                {bucketLabel(b)} {bv(b, totals.value[b])}
              </span>
            ))}
            {MODEL_BUCKETS.every((b) => totals.value[b] === 0) && (
              <span class="text-muted-foreground">–</span>
            )}
          </div>
        </Card.Content>
      </Card.Root>
    );
  },
);
