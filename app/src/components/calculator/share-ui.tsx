/**
 * Builds as links (lib/share.ts, docs/sharing.md): the dialog with the link of the build on screen
 * (copied to the clipboard, or a field to copy it by hand), and the dialog for a link that was
 * opened (a short summary of the shared build; save and load it, compare it as B, or discard it).
 * The calculator owns the state and the actions.
 */
import {
  component$,
  useSignal,
  useVisibleTask$,
  type QRL,
  type Signal,
} from "@builder.io/qwik";
import {
  LuCheck,
  LuCopy,
  LuFilePlus,
  LuScale,
  LuTrash2,
  LuAlertTriangle,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import { Dialog } from "../common/dialog";
import { Button } from "../ui";
import { fieldClass } from "./effect-controls";
import { cn } from "@qwik-ui/utils";

export interface ShareLinkDialogProps {
  show: Signal<boolean>;
  /** The whole link ("" while it is made). */
  link: string;
  /** "copied": in the clipboard; "manual": the browser does not allow it (no secure context). */
  copied: "" | "copied" | "manual";
  onCopy$: QRL<() => void>;
}

/** The link of the build on screen: the field, its length and the copy button. */
export const ShareLinkDialog = component$<ShareLinkDialogProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const field = useSignal<HTMLInputElement>();
  const count = fn(props.link.length);
  // without the clipboard: the link is selected, ready for Ctrl+C
  // eslint-disable-next-line qwik/no-use-visible-task -- selects the text of the field
  useVisibleTask$(({ track }) => {
    const how = track(() => props.copied);
    track(() => props.show.value);
    if (how === "manual" && props.show.value)
      setTimeout(() => field.value?.select(), 50);
  });
  return (
    <Dialog
      show={props.show}
      title={t("calc.share.title@@Share this build")}
      description={t(
        "calc.share.hint@@The link holds the build on screen (without its name and without your inventory). Whoever opens it can load it or compare it.",
      )}
      closeLabel={t("calc.close@@Close")}
    >
      {props.show.value && (
        <div class="flex flex-col gap-2" data-share-link-dialog>
          <div class="flex items-center gap-2">
            <input
              ref={field}
              type="text"
              readOnly
              spellcheck={false}
              aria-label={t("calc.share.field@@Link of the build")}
              data-share-link
              class={cn(fieldClass, "h-8 min-w-0 flex-1 font-mono text-xs")}
              value={props.link}
              onFocus$={(_, el) => el.select()}
            />
            <Button
              size="sm"
              look="outline"
              class="h-8 gap-1.5 px-2.5 text-xs"
              disabled={!props.link}
              onClick$={() => props.onCopy$()}
            >
              <LuCopy class="size-3.5" />
              {t("calc.share.copy@@Copy")}
            </Button>
          </div>
          <p
            class="text-muted-foreground flex items-center gap-1.5 text-xs"
            role="status"
            data-share-status={props.copied}
          >
            {props.copied === "copied" && (
              <LuCheck class="size-3.5 text-emerald-400" />
            )}
            {props.copied === "copied"
              ? t("calc.share.copied@@The link is in the clipboard.")
              : props.copied === "manual"
                ? t(
                    "calc.share.manual@@This browser does not let the page copy: select the link and press Ctrl+C.",
                  )
                : ""}{" "}
            {props.link &&
              t("calc.share.length@@Length: {{count}} characters.", {
                count: count,
              })}
          </p>
        </div>
      )}
    </Dialog>
  );
});

/** What the dialog of a shared build shows (plain data). */
export interface SharedInfo {
  weapon: string;
  tier: number;
  star: number;
  secondary: string;
  melee: string;
  mods: number;
  armor: number;
  cradle: number;
  deviation: string;
  food: number;
  /** Parts that the game data in use does not have (left empty). */
  unknown: number;
}

export interface SharedBuildDialogProps {
  show: Signal<boolean>;
  /** The shared build (null: the link could not be read). */
  info: SharedInfo | null;
  /** Why the link could not be read ("broken", "newer", "too-large"). */
  error: string;
  /** Save it as a new build and load it. */
  onSave$: QRL<() => void>;
  /** Use it as build B of the comparison. */
  onCompare$: QRL<() => void>;
  onDiscard$: QRL<() => void>;
}

/** A shared build that was opened: its summary and the choices. */
export const SharedBuildDialog = component$<SharedBuildDialogProps>((props) => {
  const t = inlineTranslate();
  const info = props.info;
  // the params of the texts: plain variables
  const weaponName = info?.weapon ?? "";
  const tierNo = info?.tier ?? 0;
  const starNo = info?.star ?? 0;
  const modCount = info?.mods ?? 0;
  const armorCount = info?.armor ?? 0;
  const cradleCount = info?.cradle ?? 0;
  const foodCount = info?.food ?? 0;
  const unknownCount = info?.unknown ?? 0;
  const row = (label: string, value: string) => (
    <div class="flex items-baseline justify-between gap-3 border-b border-dashed py-1 text-sm">
      <dt class="text-muted-foreground">{label}</dt>
      <dd class="font-medium">{value}</dd>
    </div>
  );
  const errorText =
    props.error === "newer"
      ? t(
          "calc.share.errNewer@@This link comes from a newer version of the app. Reload the page and open the link again.",
        )
      : props.error === "too-large"
        ? t("calc.share.errLarge@@This link is too large to be a build.")
        : t(
            "calc.share.errBroken@@This link cannot be read: it is incomplete or changed. Ask for the link again.",
          );
  return (
    <Dialog
      show={props.show}
      title={t("calc.share.openedTitle@@Shared build")}
      description={
        info
          ? t(
              "calc.share.openedHint@@Someone shared this build with you. Your builds and the build on screen stay as they are until you choose.",
            )
          : undefined
      }
      closeLabel={t("calc.close@@Close")}
    >
      {props.show.value && (
        <div class="flex flex-col gap-3" data-shared-dialog>
          {!info && (
            <p
              class="flex items-start gap-2 text-sm text-red-300"
              role="alert"
              data-shared-error={props.error}
            >
              <LuAlertTriangle class="mt-0.5 size-4 shrink-0" />
              {errorText}
            </p>
          )}
          {info && (
            <dl class="flex flex-col" data-shared-info>
              {row(
                t("calc.share.weapon@@Weapon"),
                info.weapon
                  ? t(
                      "calc.share.weaponTier@@{{name}} · Tier {{tier}} · ★{{star}}",
                      { name: weaponName, tier: tierNo, star: starNo },
                    )
                  : t("calc.build.sumNoWeapon@@no weapon"),
              )}
              {info.secondary &&
                row(
                  t("calc.share.secondary@@Secondary weapon"),
                  info.secondary,
                )}
              {info.melee &&
                row(t("calc.share.melee@@Melee weapon"), info.melee)}
              {row(
                t("calc.share.parts@@Parts"),
                [
                  t("calc.share.sumMods@@Mods: {{count}}", { count: modCount }),
                  t("calc.share.sumArmor@@Armor parts: {{count}}", {
                    count: armorCount,
                  }),
                  t("calc.share.sumCradle@@Cradle: {{count}}", {
                    count: cradleCount,
                  }),
                  t("calc.share.sumFood@@Food: {{count}}", {
                    count: foodCount,
                  }),
                ].join(" · "),
              )}
              {info.deviation &&
                row(t("calc.share.deviation@@Deviation"), info.deviation)}
            </dl>
          )}
          {info && info.unknown > 0 && (
            <p
              class="flex items-start gap-2 text-xs text-amber-300"
              data-shared-unknown={info.unknown}
            >
              <LuAlertTriangle class="mt-0.5 size-3.5 shrink-0" />
              {t(
                "calc.share.unknown@@Parts unknown: {{count}}. The game data in use does not have them (another game version); their places stay empty.",
                { count: unknownCount },
              )}
            </p>
          )}
        </div>
      )}
      <div
        q:slot="footer"
        class="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3"
      >
        {info && (
          <>
            <Button
              size="sm"
              look="primary"
              class="h-8 gap-1.5 px-3 text-xs"
              data-shared-save
              onClick$={() => props.onSave$()}
            >
              <LuFilePlus class="size-3.5" />
              {t("calc.share.save@@Save as a new build and load it")}
            </Button>
            <Button
              size="sm"
              look="outline"
              class="h-8 gap-1.5 px-2.5 text-xs"
              data-shared-compare
              onClick$={() => props.onCompare$()}
            >
              <LuScale class="size-3.5" />
              {t("calc.share.compare@@Compare as B")}
            </Button>
          </>
        )}
        <Button
          size="sm"
          look="ghost"
          class="text-muted-foreground h-8 gap-1.5 px-2.5 text-xs"
          data-shared-discard
          onClick$={() => props.onDiscard$()}
        >
          <LuTrash2 class="size-3.5" />
          {info ? t("calc.share.discard@@Discard") : t("calc.close@@Close")}
        </Button>
      </div>
    </Dialog>
  );
});
