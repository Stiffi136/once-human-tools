import {
  component$,
  useComputed$,
  type NoSerialize,
  type Signal,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuPackage } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import type { AmmoState } from "../../lib/ammo";
import { Hint } from "../common/hint";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import { GameIcon } from "../game-icon/game-icon";
import { ammoView, type AmmoContext } from "./ammo-view";
import { unavailableNoter } from "./cond-labels";
import { KindBadge, fieldClass } from "./effect-controls";
import { GameText, SectionHeading } from "./game-text";
import type { RichView } from "./rich-view";

export interface AmmoPanelProps {
  /** Game data of the ammunition (ammoContext(await loadAmmo(...))). */
  ctx: Signal<NoSerialize<AmmoContext> | undefined>;
  status: Signal<"loading" | "ready" | "error">;
  /** The ammunition of the gun (a store: the panel changes it). */
  state: AmmoState;
  /** gun_no of the weapon (Weapon.gunNo): its caliber decides the bullets. */
  gunNo: string;
  /** "main" or "secondary": marks of the panel for the browser check. */
  slot: string;
  /** Display names of the buckets (see bucketLabels in bucket-labels.ts). */
  labels?: Record<string, string>;
}

/**
 * The ammunition of a gun: the bullets of its caliber, the best one by default (the user can only
 * choose a lower one), with the bonuses of the bullet and the effects of its passive buff. The
 * values count only for this weapon (see lib/ammo.ts); the inventory keeps no ammunition.
 */
export const AmmoPanel = component$<AmmoPanelProps>(
  ({ ctx, status, state, gunNo, slot, labels }) => {
    const t = inlineTranslate();
    const fn = useFormatNumber();
    const unNote = unavailableNoter();
    const view = useComputed$(() =>
      ctx.value ? ammoView(ctx.value, state, { gunNo }) : null,
    );
    const p1 = (x: number) =>
      `${x > 0 ? "+" : ""}${fn(x * 100, { maximumFractionDigits: 1 })} %`;
    const qualityName = (q: number) =>
      q >= 4
        ? t("calc.rarity.legendary@@Legendary")
        : q === 3
          ? t("calc.rarity.epic@@Epic")
          : q === 2
            ? t("calc.rarity.rare@@Rare")
            : q === 1
              ? t("calc.rarity.fine@@Fine")
              : t("ammo.common@@Common");
    const bucketLabel = (b: string, name: string) => labels?.[b] || name;

    const v = view.value;
    const chosen = v ? v.chosen : "";
    const itemId = v ? v.id : "";
    const quality = v ? Number(v.quality) : 0;
    const icons = v ? [...v.icons] : [];
    const kind = v ? (v.kind === "auto" ? "auto" : "text") : "text";
    const rich: RichView | null =
      v && v.rich.paragraphs.length
        ? {
            paragraphs: v.rich.paragraphs,
            tips: v.rich.tips,
            fallback: v.rich.fallback,
          }
        : null;
    // the effects of the passive buff outside the model: by name; many (AP ammo: the shield DMG
    // of 8 species) as one entry that points to the text
    const buffOutside = v
      ? Array.from(
          new Set(
            v.effects
              .filter((e) => !e.inModel)
              .map((e) => `${e.attrName}${unNote(e.effect)}`),
          ),
        )
      : [];
    const textCount = buffOutside.length;
    const outside = v
      ? [
          ...v.otherAffixes.map((x) => x.name),
          ...(rich && buffOutside.length > 3
            ? [
                t("ammo.textEffects@@the {{count}} effects of the text", {
                  count: textCount,
                }),
              ]
            : buffOutside),
        ]
      : [];

    return (
      <div
        class="flex flex-col gap-2 border-t pt-3"
        data-ammo-panel={slot}
        data-ammo-item={itemId}
      >
        <div class="flex flex-wrap items-center gap-2">
          <SectionHeading>{t("ammo.heading@@Ammunition")}</SectionHeading>
          <Hint
            text={t(
              "ammo.hint@@The bullets of the weapon's caliber from the game data. The best one is the default; choose a lower one if you do not use it. The bullet's Attack and Psi Intensity bonuses add up with the other Attack % and Psi Intensity % of the build and count only for this weapon. The inventory keeps no ammunition: it belongs to the build.",
            )}
          />
          {status.value === "error" && (
            <span class="text-alert text-xs">
              {t("ammo.loadError@@The ammunition could not be read.")}
            </span>
          )}
          {v && (
            <select
              class={cn(fieldClass, "ml-auto max-w-96 min-w-72")}
              data-ammo-select={slot}
              aria-label={t("ammo.choose@@Ammunition")}
              value={chosen}
              onChange$={(_, el) => {
                state.item = el.value;
              }}
            >
              {v.options.map((o) => {
                const optName = o.name;
                const rarity = qualityName(o.quality);
                return (
                  <option
                    key={o.id}
                    value={o.best ? "" : o.id}
                    selected={o.best ? !chosen : o.id === chosen}
                  >
                    {o.best
                      ? t("ammo.best@@{{name}} · {{rarity}} (best, default)", {
                          name: optName,
                          rarity: rarity,
                        })
                      : `${optName} · ${rarity}`}
                  </option>
                );
              })}
            </select>
          )}
        </div>

        {!v ? (
          <p class="text-muted-foreground text-xs">
            {ctx.value
              ? t("ammo.none@@This weapon has no ammunition to choose.")
              : status.value === "loading"
                ? t("ammo.loading@@Loading the ammunition …")
                : ""}
          </p>
        ) : (
          <div
            key={`${slot}:${itemId}`}
            class="bg-background/60 flex flex-col rounded-md border"
            data-ammo-card={slot}
          >
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-2">
              <GameIcon
                key={`${slot}:${itemId}:icon`}
                name={icons}
                class="size-9 shrink-0"
              >
                <LuPackage class="size-4" />
              </GameIcon>
              <div class="flex min-w-36 flex-1 flex-col">
                <span
                  class={cn(
                    "text-sm leading-tight font-semibold",
                    qualityOf(ITEM_QUALITY, quality).text,
                  )}
                  data-ammo-name={slot}
                >
                  {v.name}
                </span>
                <span class="text-muted-foreground text-xs">
                  {qualityName(quality)}
                  {v.best && ` · ${t("ammo.bestShort@@best of the caliber")}`}
                </span>
              </div>
              <KindBadge key={`${slot}:${itemId}:kind`} kind={kind} />
            </div>
            <div class="flex flex-col gap-2 px-3 py-2.5">
              {v.desc && (
                <p class="text-muted-foreground text-xs whitespace-pre-line">
                  {v.desc}
                </p>
              )}
              {rich && (
                <GameText
                  key={`${slot}:${itemId}:text`}
                  view={rich}
                  class="text-muted-foreground text-sm"
                />
              )}
              {v.affixes.length > 0 ? (
                <ul class="flex flex-col" data-ammo-affixes={slot}>
                  {v.affixes.map((x) => (
                    <li
                      key={`${slot}:${itemId}:${x.affix}`}
                      class="flex items-center gap-2 py-0.5 text-sm"
                    >
                      <span class="font-medium">
                        {bucketLabel(x.bucket, x.name)}
                      </span>
                      <span class="text-data-ref tabular-nums">
                        {p1(x.value)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p class="text-muted-foreground text-xs">
                  {t(
                    "ammo.noBonus@@This bullet has no bonus in the damage model.",
                  )}
                </p>
              )}
              {outside.length > 0 && (
                <p class="text-muted-foreground/80 text-xs">
                  {t("armor.notInModel@@Not in the damage model:")}{" "}
                  {Array.from(new Set(outside)).join(", ")}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    );
  },
);
