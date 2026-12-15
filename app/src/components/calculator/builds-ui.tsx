/**
 * Saved builds in the calculator: the bar above the build (name, save, dialogs) and the
 * dialog that lists the saved builds (load, rename, duplicate, delete, export, import).
 * The data and its storage are in lib/builds.ts; the calculator owns the state.
 */
import { component$, useSignal, type QRL, type Signal } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import {
  LuBackpack,
  LuCopy,
  LuDownload,
  LuFilePlus,
  LuFolders,
  LuSave,
  LuScale,
  LuShare2,
  LuTrash2,
  LuUpload,
  LuWand2,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatDate } from "qwik-speak";
import { Dialog } from "../common/dialog";
import { Button } from "../ui";
import { fieldClass } from "./effect-controls";

const iconButton =
  "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring flex size-7 shrink-0 items-center justify-center rounded-sm focus-visible:ring-1 focus-visible:outline-hidden";

export interface BuildBarProps {
  /** Name of the build (the name field). */
  name: Signal<string>;
  /** The build on screen belongs to a saved build. */
  saved: boolean;
  /** It differs from the saved build (or is not saved and not empty). */
  dirty: boolean;
  buildCount: number;
  itemCount: number;
  showBuilds: Signal<boolean>;
  showInventory: Signal<boolean>;
  showCompare: Signal<boolean>;
  /** The dialog of the build optimizer. */
  showOptimizer: Signal<boolean>;
  /** Save under the name: overwrite the saved build, or create it. */
  onSave$: QRL<() => void>;
  /** Save as a new build (keeps the saved build as it is). */
  onSaveAs$: QRL<() => void>;
  /** Make a link of the build on screen (lib/share.ts). */
  onShare$: QRL<() => void>;
}

/** The bar above the build: name, save state and the dialogs for builds, inventory, comparison, optimizer. */
export const BuildBar = component$<BuildBarProps>((props) => {
  const t = inlineTranslate();
  const count = (n: number) =>
    n > 0 && (
      <span class="bg-muted text-muted-foreground rounded-full px-1.5 text-[11px] leading-4 tabular-nums">
        {n}
      </span>
    );
  return (
    <div class="bg-card flex items-center gap-3 rounded-lg border px-3 py-2">
      <label
        for="build-name"
        class="text-muted-foreground pl-1 text-xs font-medium tracking-wide uppercase"
      >
        {t("calc.build.label@@Build")}
      </label>
      <input
        id="build-name"
        type="text"
        autoComplete="off"
        spellcheck={false}
        maxLength={60}
        placeholder={t("calc.build.namePlaceholder@@Name of this build")}
        class={cn(fieldClass, "h-8 w-44 min-w-0 font-medium xl:w-60")}
        bind:value={props.name}
        onKeyDown$={(e) => {
          if (e.key === "Enter") return props.onSave$();
        }}
      />
      <span
        class={cn(
          "flex items-center gap-1.5 text-xs whitespace-nowrap",
          props.dirty
            ? "text-amber-300"
            : props.saved
              ? "text-emerald-400"
              : "text-muted-foreground",
        )}
      >
        <span
          class={cn(
            "size-1.5 rounded-full",
            props.dirty
              ? "bg-amber-300"
              : props.saved
                ? "bg-emerald-400"
                : "bg-zinc-500",
          )}
        />
        {props.dirty
          ? props.saved
            ? t("calc.build.changed@@Unsaved changes")
            : t("calc.build.unsaved@@Not saved")
          : props.saved
            ? t("calc.build.saved@@Saved")
            : t("calc.build.empty@@Empty build")}
      </span>
      <Button
        size="sm"
        look={props.dirty ? "primary" : "outline"}
        class="h-8 gap-1.5 px-3 text-xs"
        disabled={props.saved && !props.dirty}
        onClick$={() => props.onSave$()}
      >
        <LuSave class="size-3.5" />
        {t("calc.build.save@@Save")}
      </Button>
      {props.saved && (
        <Button
          size="sm"
          look="ghost"
          class="text-muted-foreground h-8 gap-1.5 px-2.5 text-xs whitespace-nowrap"
          title={t(
            "calc.build.saveAsHint@@Save the build on screen as a new build; the saved build stays as it is.",
          )}
          onClick$={() => props.onSaveAs$()}
        >
          <LuCopy class="size-3.5" />
          {t("calc.build.saveAs@@Save as new")}
        </Button>
      )}
      <Button
        size="sm"
        look="ghost"
        class="text-muted-foreground h-8 gap-1.5 px-2.5 text-xs whitespace-nowrap"
        title={t(
          "calc.share.buttonHint@@Copy a link of the build on screen: whoever opens it gets this build.",
        )}
        data-share-open
        onClick$={() => props.onShare$()}
      >
        <LuShare2 class="size-3.5" />
        {t("calc.share.button@@Share link")}
      </Button>
      <div class="ml-auto flex items-center gap-1.5">
        <Button
          size="sm"
          look="outline"
          class="h-8 gap-1.5 px-2.5 text-xs"
          onClick$={() => (props.showBuilds.value = true)}
        >
          <LuFolders class="size-3.5" />
          {t("calc.build.builds@@Builds")}
          {count(props.buildCount)}
        </Button>
        <Button
          size="sm"
          look="outline"
          class="h-8 gap-1.5 px-2.5 text-xs"
          onClick$={() => (props.showInventory.value = true)}
        >
          <LuBackpack class="size-3.5" />
          {t("calc.inv.title@@Inventory")}
          {count(props.itemCount)}
        </Button>
        <Button
          size="sm"
          look="outline"
          class="h-8 gap-1.5 px-2.5 text-xs"
          onClick$={() => (props.showCompare.value = true)}
        >
          <LuScale class="size-3.5" />
          {t("calc.cmp.open@@Compare")}
        </Button>
        <Button
          size="sm"
          look="outline"
          class="h-8 gap-1.5 px-2.5 text-xs"
          title={t(
            "opt.openHint@@Find the best mods and armor parts for this weapon.",
          )}
          data-opt-open
          onClick$={() => (props.showOptimizer.value = true)}
        >
          <LuWand2 class="size-3.5" />
          {t("opt.open@@Optimize")}
        </Button>
      </div>
    </div>
  );
});

/** A saved build in the list (plain data). */
export interface BuildRow {
  id: string;
  name: string;
  updatedAt: number;
  /** Name of the weapon ("" = none) and the number of mods and armor parts. */
  weapon: string;
  mods: number;
  armor: number;
}

export interface BuildsDialogProps {
  show: Signal<boolean>;
  builds: BuildRow[];
  /** The saved build that is on screen. */
  activeId: string | null;
  /** Build B of the comparison (id of a saved build). */
  compare: string | null;
  /** Result of the last import or export ("" = none). */
  message: string;
  onLoad$: QRL<(id: string) => void>;
  onRename$: QRL<(id: string, name: string) => void>;
  onDuplicate$: QRL<(id: string) => void>;
  onDelete$: QRL<(id: string) => void>;
  /** Use the build as B of the comparison. */
  onCompare$: QRL<(id: string) => void>;
  /** Start an empty build. */
  onNew$: QRL<() => void>;
  onExport$: QRL<() => void>;
  /** Text of a file that the user chose for the import. */
  onImport$: QRL<(text: string) => void>;
}

/** The saved builds: load, rename, duplicate, delete, compare; export and import as a file. */
export const BuildsDialog = component$<BuildsDialogProps>((props) => {
  const t = inlineTranslate();
  const fd = useFormatDate();
  const fileRef = useSignal<HTMLInputElement>();

  return (
    <Dialog
      show={props.show}
      title={t("calc.build.dialogTitle@@Saved builds")}
      description={t(
        "calc.build.dialogHint@@Builds are kept in this browser. Export them to a file as a backup or to share them with friends.",
      )}
      closeLabel={t("calc.close@@Close")}
    >
      {props.show.value && (
        <div class="flex flex-col gap-2">
          {props.builds.length === 0 && (
            <p class="text-muted-foreground rounded-md border border-dashed px-4 py-6 text-center text-sm text-pretty">
              {t(
                "calc.build.none@@No saved build yet. Give the build on screen a name and click “Save”.",
              )}
            </p>
          )}
          {props.builds.map((b) => {
            const active = b.id === props.activeId;
            const mods = b.mods;
            const armor = b.armor;
            const summary = [
              b.weapon || t("calc.build.sumNoWeapon@@no weapon"),
              t("calc.build.sumMods@@Mods: {{n}}", { n: mods }),
              t("calc.build.sumArmor@@Armor parts: {{n}}", { n: armor }),
            ].join(" · ");
            return (
              <div
                key={b.id}
                class={cn(
                  "flex items-center gap-3 rounded-md border px-3 py-2",
                  active ? "border-primary/60 bg-primary/5" : "bg-background",
                )}
              >
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <input
                    type="text"
                    aria-label={t("calc.build.rename@@Name of the build")}
                    title={t("calc.build.rename@@Name of the build")}
                    maxLength={60}
                    spellcheck={false}
                    class="hover:border-input focus-visible:border-input focus-visible:bg-background -ml-1.5 h-7 w-full truncate rounded-sm border border-transparent bg-transparent px-1.5 text-sm font-medium focus-visible:outline-hidden"
                    value={b.name}
                    onChange$={(_, el) => props.onRename$(b.id, el.value)}
                  />
                  <span class="text-muted-foreground truncate text-xs">
                    {summary}
                    {b.updatedAt > 0 &&
                      ` · ${fd(b.updatedAt, { dateStyle: "medium", timeStyle: "short" })}`}
                  </span>
                </div>
                {active && (
                  <span class="text-primary text-xs whitespace-nowrap">
                    {t("calc.build.loaded@@on screen")}
                  </span>
                )}
                {b.id === props.compare && (
                  <span class="rounded-sm bg-sky-400/15 px-1.5 py-0.5 text-[11px] font-semibold text-sky-300">
                    B
                  </span>
                )}
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    size="sm"
                    look="outline"
                    class="h-7 px-2.5 text-xs"
                    onClick$={() => props.onLoad$(b.id)}
                  >
                    {t("calc.build.load@@Load")}
                  </Button>
                  <button
                    type="button"
                    class={iconButton}
                    aria-label={t("calc.build.asB@@Compare: use as build B")}
                    title={t("calc.build.asB@@Compare: use as build B")}
                    onClick$={() => props.onCompare$(b.id)}
                  >
                    <LuScale class="size-3.5" />
                  </button>
                  <button
                    type="button"
                    class={iconButton}
                    aria-label={t("calc.build.duplicate@@Duplicate")}
                    title={t("calc.build.duplicate@@Duplicate")}
                    onClick$={() => props.onDuplicate$(b.id)}
                  >
                    <LuCopy class="size-3.5" />
                  </button>
                  <button
                    type="button"
                    class={cn(iconButton, "hover:text-red-400")}
                    aria-label={t("calc.build.delete@@Delete")}
                    title={t("calc.build.delete@@Delete")}
                    onClick$={() => props.onDelete$(b.id)}
                  >
                    <LuTrash2 class="size-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div
        q:slot="footer"
        class="flex flex-wrap items-center gap-2 border-t px-4 py-3"
      >
        <Button
          size="sm"
          look="outline"
          class="h-8 gap-1.5 px-2.5 text-xs"
          onClick$={() => props.onNew$()}
        >
          <LuFilePlus class="size-3.5" />
          {t("calc.build.new@@New empty build")}
        </Button>
        {props.message && (
          <span class="text-muted-foreground text-xs" role="status">
            {props.message}
          </span>
        )}
        <div class="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            look="ghost"
            class="text-muted-foreground h-8 gap-1.5 px-2.5 text-xs"
            title={t(
              "calc.build.exportHint@@Save all builds and the inventory as a JSON file.",
            )}
            onClick$={() => props.onExport$()}
          >
            <LuDownload class="size-3.5" />
            {t("calc.build.export@@Export file")}
          </Button>
          <Button
            size="sm"
            look="ghost"
            class="text-muted-foreground h-8 gap-1.5 px-2.5 text-xs"
            title={t(
              "calc.build.importHint@@Add the builds and items of an exported file. Nothing is overwritten.",
            )}
            onClick$={() => fileRef.value?.click()}
          >
            <LuUpload class="size-3.5" />
            {t("calc.build.import@@Import file")}
          </Button>
          <input
            type="file"
            accept="application/json,.json"
            hidden
            ref={fileRef}
            onChange$={async (_, el) => {
              const file = el.files?.[0];
              el.value = "";
              if (file) await props.onImport$(await file.text());
            }}
          />
        </div>
      </div>
    </Dialog>
  );
});
