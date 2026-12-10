import {
  component$,
  useComputed$,
  useSignal,
  useTask$,
  type QRL,
  type Signal,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuCrosshair } from "@qwikest/icons/lucide";
import { inlineTranslate } from "qwik-speak";
import type { WeaponItem } from "../../lib/builds";
import {
  PickerDialog,
  PickerGroup,
  UpgradeTag,
  chipClass,
  pickRowClass,
} from "../common/picker-dialog";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import { GameIcon } from "../game-icon/game-icon";

/** Weapon pictures are dark grey on transparent: they need a light background. */
export const WEAPON_FRAME = "rounded-sm bg-zinc-300 p-0.5";

/** A weapon in the picker (plain data). */
export interface WeaponOption {
  id: string;
  name: string;
  /** Weapon type, e.g. "Shotgun". */
  kind: string;
  quality: number;
  /** Name of the weapon trait ("" without one). */
  trait: string;
  /** Icon names, the first that exists is shown. */
  icons: string[];
}

/** Whether a weapon matches the search text (lower case) and the filters ("" / 0 = all). */
const matchWeapon = (
  x: WeaponOption,
  q: string,
  kind: string,
  quality: number,
): boolean =>
  (!q ||
    x.name.toLowerCase().includes(q) ||
    x.kind.toLowerCase().includes(q) ||
    x.trait.toLowerCase().includes(q)) &&
  (!kind || x.kind === kind) &&
  (!quality || x.quality === quality);

export interface WeaponPickerProps {
  show: Signal<boolean>;
  items: WeaponOption[];
  /** Weapons of the inventory. */
  owned: WeaponItem[];
  /** The weapon of the build. */
  selected: string | null;
  /** A weapon was chosen; with tier, star and calibration if it comes from the inventory. */
  onPick$: QRL<
    (
      id: string,
      tier?: number,
      star?: number,
      calib?: WeaponItem["calib"],
    ) => void
  >;
  /** Title of the dialog (default: "Choose a weapon"). */
  title?: string;
}

/** Dialog to choose the weapon: inventory first, then all weapons with search and filters. */
export const WeaponPicker = component$<WeaponPickerProps>(
  ({ show, items, owned, selected, onPick$, title }) => {
    const t = inlineTranslate();
    const search = useSignal("");
    const kind = useSignal("");
    const quality = useSignal(0);

    // a fresh search each time the dialog opens
    useTask$(({ track }) => {
      if (track(() => show.value)) search.value = "";
    });

    const kinds = useComputed$(() =>
      [...new Set(items.map((x) => x.kind))].sort((a, b) => a.localeCompare(b)),
    );
    const qualities = useComputed$(() =>
      [...new Set(items.map((x) => x.quality))].sort((a, b) => a - b),
    );
    const list = useComputed$(() => {
      const q = search.value.trim().toLowerCase();
      return items.filter((x) => matchWeapon(x, q, kind.value, quality.value));
    });
    const ownedList = useComputed$(() => {
      const q = search.value.trim().toLowerCase();
      const byId = new Map(items.map((x) => [x.id, x]));
      return owned
        .map((x) => ({ item: x, weapon: byId.get(x.weaponId) }))
        .filter(
          (x) =>
            x.weapon &&
            (matchWeapon(x.weapon, q, kind.value, quality.value) ||
              (!!q && x.item.note.toLowerCase().includes(q))),
        )
        .map((x) => ({ ...x.weapon!, ...x.item }));
    });

    const qualityName: Record<number, string> = {
      1: t("calc.rarity.fine@@Fine"),
      2: t("calc.rarity.rare@@Rare"),
      3: t("calc.rarity.epic@@Epic"),
      4: t("calc.rarity.legendary@@Legendary"),
    };
    const count = list.value.length;

    return (
      <PickerDialog
        show={show}
        size="lg"
        title={title || t("calc.pickWeapon@@Choose a weapon")}
        search={search}
        placeholder={t("calc.searchWeapon@@Search name, type or trait")}
        count={t("calc.matches@@Matches: {{n}}", { n: count })}
        closeLabel={t("calc.close@@Close")}
      >
        {show.value && (
          <div q:slot="filters" class="flex flex-col gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-muted-foreground w-14 text-xs">
                {t("calc.filterRarity@@Rarity")}
              </span>
              <button
                type="button"
                class={chipClass(!quality.value)}
                onClick$={() => (quality.value = 0)}
              >
                {t("calc.filterAll@@All")}
              </button>
              {qualities.value.map((x) => (
                <button
                  key={x}
                  type="button"
                  class={chipClass(quality.value === x)}
                  onClick$={() => (quality.value = quality.value === x ? 0 : x)}
                >
                  <span
                    class={cn(
                      "size-2 rounded-full",
                      qualityOf(ITEM_QUALITY, x).dot,
                    )}
                  />
                  {qualityName[x] ?? String(x)}
                </button>
              ))}
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-muted-foreground w-14 text-xs">
                {t("calc.filterType@@Type")}
              </span>
              <button
                type="button"
                class={chipClass(!kind.value)}
                onClick$={() => (kind.value = "")}
              >
                {t("calc.filterAll@@All")}
              </button>
              {kinds.value.map((x) => (
                <button
                  key={x}
                  type="button"
                  class={chipClass(kind.value === x)}
                  onClick$={() => (kind.value = kind.value === x ? "" : x)}
                >
                  {x}
                </button>
              ))}
            </div>
          </div>
        )}
        {show.value && (
          <div class="flex flex-col gap-4">
            <PickerGroup
              cols={3}
              title={t("calc.pickOwned@@Your inventory")}
              empty={
                ownedList.value.length
                  ? ""
                  : t(
                      "calc.pickOwnedEmpty@@No weapon in your inventory yet (or none matches). Choose a weapon below and add it with the package button.",
                    )
              }
            >
              {ownedList.value.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  class={cn(
                    pickRowClass,
                    "border-l-2",
                    qualityOf(ITEM_QUALITY, x.quality).border,
                  )}
                  onClick$={async () => {
                    await onPick$(x.weaponId, x.tier, x.star, x.calib);
                    show.value = false;
                  }}
                >
                  <GameIcon
                    name={[...x.icons]}
                    class="h-8 w-16"
                    frame={WEAPON_FRAME}
                  >
                    <LuCrosshair class="size-4" />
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
                      {x.note || x.kind}
                    </span>
                  </span>
                  <UpgradeTag text={`T${x.tier} · ★${x.star}`} />
                </button>
              ))}
            </PickerGroup>
            <PickerGroup
              cols={3}
              title={t("calc.pickAll@@All weapons")}
              empty={list.value.length ? "" : t("calc.none@@No weapon found.")}
            >
              {list.value.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  class={cn(
                    pickRowClass,
                    "border-l-2",
                    qualityOf(ITEM_QUALITY, x.quality).border,
                    x.id === selected && "bg-primary/10",
                  )}
                  onClick$={async () => {
                    await onPick$(x.id);
                    show.value = false;
                  }}
                >
                  <GameIcon
                    name={[...x.icons]}
                    class="h-8 w-16"
                    frame={WEAPON_FRAME}
                  >
                    <LuCrosshair class="size-4" />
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
                      {x.kind}
                      {x.trait && ` · ${x.trait}`}
                    </span>
                  </span>
                </button>
              ))}
            </PickerGroup>
          </div>
        )}
      </PickerDialog>
    );
  },
);
