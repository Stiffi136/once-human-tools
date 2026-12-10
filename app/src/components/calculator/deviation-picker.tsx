import {
  component$,
  useComputed$,
  useSignal,
  useTask$,
  type QRL,
  type Signal,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { inlineTranslate } from "qwik-speak";
import type { DeviationItem as OwnedDeviation } from "../../lib/builds";
import type { DeviationRole } from "../../lib/deviations";
import {
  PickerDialog,
  PickerGroup,
  UpgradeTag,
  chipClass,
  pickRowClass,
} from "../common/picker-dialog";
import { GameIcon } from "../game-icon/game-icon";
import { KindBadge } from "./effect-controls";
import type { DeviationItem, DeviationTraitItem } from "./deviation-view";

/** Two letters of a name for a deviation without an icon. */
export const letters = (name: string): string =>
  name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** The icon of a deviation in a round box; without the icon two letters of the name. */
export const deviationIcon = (
  key: string,
  icons: string[],
  name: string,
  size: string,
) => (
  <GameIcon
    key={key}
    name={icons}
    class={cn(size, "overflow-hidden rounded-full")}
  >
    <span class="text-foreground/80 text-[0.6875rem] leading-none font-semibold tracking-wide">
      {letters(name)}
    </span>
  </GameIcon>
);

/** Role badges of a deviation (damage, buff, support). */
export const RoleBadges = component$<{ roles: DeviationRole[] }>(
  ({ roles }) => {
    const t = inlineTranslate();
    const label: Record<DeviationRole, string> = {
      damage: t("deviation.role.damage@@Damage"),
      buff: t("deviation.role.buff@@Buff"),
      support: t("deviation.role.support@@Control / support"),
    };
    const colour: Record<DeviationRole, string> = {
      damage: "bg-rose-500/10 text-rose-300",
      buff: "bg-emerald-500/10 text-emerald-300",
      support: "bg-sky-500/10 text-sky-300",
    };
    return (
      <span class="flex flex-wrap gap-1">
        {roles.map((r) => (
          <span
            key={r}
            data-deviation-role={r}
            class={cn(
              "inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium whitespace-nowrap",
              colour[r],
            )}
          >
            {label[r]}
          </span>
        ))}
      </span>
    );
  },
);

const ROLES: DeviationRole[] = ["damage", "buff", "support"];

export interface DeviationPickerProps {
  show: Signal<boolean>;
  items: DeviationItem[];
  /** Deviations of the inventory. */
  owned: OwnedDeviation[];
  selected: string | null;
  /** A deviation was chosen; with rating and traits if it comes from the inventory. */
  onPick$: QRL<
    (id: string, rating?: number, traits?: string[], activity?: number) => void
  >;
}

/** Dialog to choose the combat deviation: inventory first, then all with search and role filter. */
export const DeviationPicker = component$<DeviationPickerProps>(
  ({ show, items, owned, selected, onPick$ }) => {
    const t = inlineTranslate();
    const search = useSignal("");
    const role = useSignal<DeviationRole | "">("");
    useTask$(({ track }) => {
      if (track(() => show.value)) search.value = "";
    });
    const list = useComputed$(() => {
      const q = search.value.trim().toLowerCase();
      return items.filter(
        (x) =>
          (!q || x.search.includes(q)) &&
          (!role.value || x.roles.includes(role.value)),
      );
    });
    const ownedList = useComputed$(() => {
      const q = search.value.trim().toLowerCase();
      const byId = new Map(items.map((x) => [x.id, x]));
      return owned
        .map((x) => ({ item: x, d: byId.get(x.deviationId) }))
        .filter(
          (x) =>
            x.d &&
            (!q ||
              x.d.search.includes(q) ||
              x.item.note.toLowerCase().includes(q)) &&
            (!role.value || x.d.roles.includes(role.value)),
        )
        .map((x) => ({
          ...x.d!,
          own: { ...x.item, traits: [...x.item.traits] },
        }));
    });
    const roleName: Record<DeviationRole, string> = {
      damage: t("deviation.role.damage@@Damage"),
      buff: t("deviation.role.buff@@Buff"),
      support: t("deviation.role.support@@Control / support"),
    };
    const count = list.value.length;
    return (
      <PickerDialog
        show={show}
        size="lg"
        title={t("deviation.pick@@Choose a combat deviation")}
        search={search}
        placeholder={t("deviation.search@@Search name or skill")}
        count={t("calc.matches@@Matches: {{n}}", { n: count })}
        closeLabel={t("calc.close@@Close")}
      >
        {show.value && (
          <div q:slot="filters" class="flex flex-wrap items-center gap-1.5">
            <span class="text-muted-foreground w-14 text-xs">
              {t("deviation.filterRole@@Role")}
            </span>
            <button
              type="button"
              class={chipClass(!role.value)}
              onClick$={() => (role.value = "")}
            >
              {t("calc.filterAll@@All")}
            </button>
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                data-deviation-filter={r}
                class={chipClass(role.value === r)}
                onClick$={() => (role.value = role.value === r ? "" : r)}
              >
                {roleName[r]}
              </button>
            ))}
          </div>
        )}
        {show.value && (
          <div class="flex flex-col gap-4">
            <PickerGroup
              title={t("calc.pickOwned@@Your inventory")}
              empty={
                ownedList.value.length
                  ? ""
                  : t(
                      "deviation.pickOwnedEmpty@@No deviation in your inventory yet (or none matches). Choose one below and add it with the package button.",
                    )
              }
            >
              {ownedList.value.map((x) => {
                const n = x.own.rating;
                return (
                  <button
                    key={x.own.id}
                    type="button"
                    class={pickRowClass}
                    onClick$={async () => {
                      await onPick$(
                        x.id,
                        x.own.rating,
                        x.own.traits,
                        x.own.activity,
                      );
                      show.value = false;
                    }}
                  >
                    {deviationIcon(x.own.id, x.icons, x.name, "size-8")}
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="truncate text-sm font-medium">{x.name}</span>
                      <span class="text-muted-foreground truncate text-xs">
                        {x.own.note || x.skillName}
                      </span>
                    </span>
                    <UpgradeTag
                      text={t("deviation.ratingTag@@Rating {{n}}", { n: n })}
                    />
                  </button>
                );
              })}
            </PickerGroup>
            <PickerGroup
              title={t("deviation.all@@All combat deviations")}
              empty={
                list.value.length
                  ? ""
                  : t("deviation.none@@No deviation found.")
              }
            >
              {list.value.map((x) => {
                const kindShown = x.kind;
                return (
                  <button
                    key={x.id}
                    type="button"
                    data-deviation-option={x.id}
                    class={cn(
                      pickRowClass,
                      "items-start",
                      x.id === selected && "bg-primary/10",
                    )}
                    onClick$={async () => {
                      await onPick$(x.id);
                      show.value = false;
                    }}
                  >
                    {deviationIcon(x.id, x.icons, x.name, "size-9 shrink-0")}
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="flex items-center gap-2">
                        <span class="truncate text-sm font-medium">
                          {x.name}
                        </span>
                        <span class="ml-auto shrink-0">
                          <KindBadge key={x.id} kind={kindShown} />
                        </span>
                      </span>
                      <RoleBadges key={x.id} roles={[...x.roles]} />
                      <span
                        class="text-muted-foreground line-clamp-2 text-xs text-pretty"
                        title={x.text}
                      >
                        <span class="text-foreground/80">{x.skillName}:</span>{" "}
                        {x.text}
                      </span>
                    </span>
                  </button>
                );
              })}
            </PickerGroup>
          </div>
        )}
      </PickerDialog>
    );
  },
);

export interface TraitPickerProps {
  show: Signal<boolean>;
  /** Traits that the deviation can have. */
  items: DeviationTraitItem[];
  /** Chosen traits. */
  chosen: string[];
  onToggle$: QRL<(id: string) => void>;
  /** The limit is reached ("" = no message). */
  message: string;
}

/** Dialog to choose the traits of the deviation (one per group; a click adds or removes one). */
export const TraitPicker = component$<TraitPickerProps>(
  ({ show, items, chosen, onToggle$, message }) => {
    const t = inlineTranslate();
    const search = useSignal("");
    const onlyCalc = useSignal(false);
    useTask$(({ track }) => {
      if (track(() => show.value)) search.value = "";
    });
    const list = useComputed$(() => {
      const q = search.value.trim().toLowerCase();
      return items.filter(
        (x) =>
          (!q || `${x.name} ${x.text}`.toLowerCase().includes(q)) &&
          (!onlyCalc.value || x.kind === "auto"),
      );
    });
    const types = useComputed$(() => [
      ...new Set(list.value.map((x) => x.typeName)),
    ]);
    const count = list.value.length;
    return (
      <PickerDialog
        show={show}
        title={t("deviation.pickTraits@@Traits of the deviation")}
        search={search}
        placeholder={t("deviation.searchTraits@@Search trait or effect")}
        count={t("calc.matches@@Matches: {{n}}", { n: count })}
        closeLabel={t("calc.close@@Close")}
      >
        {show.value && (
          <div q:slot="filters" class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class={chipClass(onlyCalc.value)}
              onClick$={() => (onlyCalc.value = !onlyCalc.value)}
            >
              {t("deviation.onlyCalculated@@Only calculated ones")}
            </button>
            <span class="text-muted-foreground text-xs">
              {t(
                "deviation.traitRule@@Up to 3 traits, one of each group: a trait of the same group replaces the other.",
              )}
            </span>
            {message && <span class="text-alert text-xs">{message}</span>}
          </div>
        )}
        {show.value && (
          <div class="flex flex-col gap-4">
            {types.value.map((ty) => (
              <PickerGroup key={ty} title={ty || "–"}>
                {list.value
                  .filter((x) => x.typeName === ty)
                  .map((x) => {
                    const on = chosen.includes(x.id);
                    const kindShown = x.kind;
                    return (
                      <button
                        key={x.id}
                        type="button"
                        aria-pressed={on}
                        data-deviation-trait={x.id}
                        class={cn(
                          pickRowClass,
                          "items-start",
                          on && "border-primary bg-primary/10",
                        )}
                        onClick$={() => onToggle$(x.id)}
                      >
                        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span class="flex items-center gap-2">
                            <span class="truncate text-sm font-medium">
                              {x.name}
                            </span>
                            <span class="ml-auto shrink-0">
                              <KindBadge key={x.id} kind={kindShown} />
                            </span>
                          </span>
                          <span class="text-muted-foreground line-clamp-3 text-xs text-pretty">
                            {x.text}
                          </span>
                        </span>
                      </button>
                    );
                  })}
              </PickerGroup>
            ))}
          </div>
        )}
      </PickerDialog>
    );
  },
);
