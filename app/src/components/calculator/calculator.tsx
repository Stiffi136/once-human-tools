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
import { isServer } from "@builder.io/qwik/build";
import { Link } from "@builder.io/qwik-city";
import { cn } from "@qwik-ui/utils";
import {
  LuCrosshair,
  LuDatabase,
  LuPin,
  LuPlay,
  LuReplace,
  LuRotateCcw,
  LuTable2,
  LuX,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber, useSpeakLocale } from "qwik-speak";
import { BuffEvaluator } from "../../lib/buff-effects";
import {
  COMPARE_SNAPSHOT,
  DEFAULT_BONUSES,
  ImportError,
  addBuild,
  addBuildItems,
  addInventoryItem,
  buildItems,
  cloneBuild,
  defaultBuild,
  duplicateBuild,
  exportJson,
  inInventory,
  isEmptyBuild,
  loadBuilds,
  loadCurrent,
  loadInventory,
  mergeImport,
  parseImport,
  removeBuild,
  renameBuild,
  sameBuild,
  saveBuilds,
  saveCurrent,
  saveInventory,
  updateBuild,
  weaponItem,
  type Bonuses,
  type BuildData,
  type CurrentState,
  type InventoryItem,
  type MeleeItem,
  type SavedBuild,
  type WeaponItem,
} from "../../lib/builds";
import {
  activeWildcards,
  modWildcards,
  wildcardCount,
} from "../../lib/wildcards";
import {
  cacheKeys,
  gameText,
  localize,
  tableByKey,
  translator,
  weaponIcons,
} from "../../lib/data";
import { loadKeywords } from "../../lib/keywords";
import { activeData } from "../../lib/data-source";
import { noticeOf } from "../../lib/versions";
import type { WeaponIconNames } from "../../lib/icons";
import { coreLevelOf, loadMods } from "../../lib/mods";
import {
  loadMeleeWeapons,
  loadWeapons,
  type MeleeWeapon,
  type Weapon,
} from "../../lib/weapons";
import { loadArmor } from "../../lib/armor";
import { loadCradle } from "../../lib/cradle";
import {
  calibratedWeapon,
  cardAmmoAttack,
  cardBaseOf,
  defaultCalibState,
  loadCalibrations,
  restoreCalibState,
  type CalibState,
} from "../../lib/calibration";
import { loadFood } from "../../lib/food";
import { ammoOf, ammoWeapon, loadAmmo } from "../../lib/ammo";
import { BEHAVIOR_PREFIX, loadDeviations } from "../../lib/deviations";
import { gameLang, routePath } from "../../speak-config";
import { DataNotice, type DataNoticeInfo } from "../common/data-notice";
import { EmptyState } from "../common/empty-state";
import { Hint } from "../common/hint";
import { ITEM_QUALITY, qualityOf } from "../common/quality";
import { Section } from "../common/section";
import { Segmented } from "../common/segmented";
import { Alert, Badge, Button, Skeleton, buttonVariants } from "../ui";
import { GameIcon } from "../game-icon/game-icon";
import { ArmorPanel } from "./armor-panel";
import {
  armorContext,
  emptyArmorResult,
  type ArmorContext,
  type ArmorResult,
} from "./armor-view";
import { bucketLabeler, bucketLabels } from "./bucket-labels";
import { CradlePanel } from "./cradle-panel";
import {
  cradleContext,
  emptyCradleResult,
  type CradleContext,
  type CradleResult,
} from "./cradle-view";
import { DeviationPanel } from "./deviation-panel";
import { CalibrationPanel } from "./calibration-panel";
import { AmmoPanel } from "./ammo-panel";
import { ammoContext, type AmmoContext } from "./ammo-view";
import { calibContext, calibName, type CalibContext } from "./calibration-view";
import { FoodPanel } from "./food-panel";
import {
  emptyFoodResult,
  foodContext,
  type FoodContext,
  type FoodResult,
} from "./food-view";
import {
  deviationContext,
  emptyDeviationResult,
  type DeviationContext,
  type DeviationResult,
} from "./deviation-view";
import {
  buildAutoDistance,
  buildMaxStamina,
  computeBuild,
  traitViewOf,
  type KeywordContext,
  type TraitView,
} from "./build-calc";
import { calcFailNext, calcRequest, initCalc } from "./calc-client";
import type { CalcChannel } from "./calc-engine";
import type { JobProgress } from "../../lib/calc-jobs";
import { remember, saveLater } from "../../lib/idle-save";
import { BuildBar, BuildsDialog, type BuildRow } from "./builds-ui";
import {
  SharedBuildDialog,
  ShareLinkDialog,
  type SharedInfo,
} from "./share-ui";
import {
  ShareError,
  decodeShare,
  dropUnknown,
  isShareHash,
  shareUrl,
  type KnownIds,
} from "../../lib/share";
import { COMPARE_CURRENT, CompareDialog } from "./compare-dialog";
import { ReplayDialog, type ReplayRequest } from "../replay/replay-dialog";
import { fieldClass } from "./effect-controls";
import { SectionHeading } from "./game-text";
import { InventoryButton } from "./inventory-button";
import { InventoryDialog, type InventoryView } from "./inventory-dialog";
import { ModQuickAddDialog } from "./mod-quickadd-dialog";
import { OptimizerDialog } from "./optimizer-dialog";
import { ModPanel } from "./mod-panel";
import {
  modContext,
  slotBonuses,
  slotCaps,
  type ModContext,
  type SlotView,
} from "./mod-view";
import {
  FALLBACK_DISTANCE,
  scenarioOf,
  traitBuffsOf,
} from "../../lib/scenario";
import { ResultPanel } from "./result-panel";
import { TargetPanel } from "./target-panel";
import { enemyContext, type EnemyContext } from "./enemy-view";
import { loadEnemies } from "../../lib/enemy-target";
import { ScenarioPanel } from "./scenario-panel";
import { STATUS_OF_KEYWORD } from "../../lib/target";
import type { BuildEvalSim, SimView } from "./sim-calc";
import { MeleePanel, SecondaryPanel, SwapPlanPanel } from "./loadout-panel";
import { killCheck } from "./kill-calc";
import { TraitInfo } from "./trait-info";
import { loadFeatureView, type FeatureView } from "./feature-view";
import { killOf } from "../../lib/sim-tree";
import { WEAPON_FRAME, WeaponPicker, type WeaponOption } from "./weapon-picker";

/** Picture first, then the other icons of the weapon as fallbacks. */
const iconNames = (i?: WeaponIconNames) =>
  [i?.icon, i?.forge, i?.equip].filter((x): x is string => !!x);

/** One labelled number input (percent, metres or a plain number) with the unit inside. */
const NumberField = component$<{
  id: string;
  label: string;
  unit: string;
  store: Bonuses;
  field: keyof Bonuses;
  hint?: string;
  placeholder?: string;
}>(({ id, label, unit, store, field, hint, placeholder }) => (
  <div class="flex min-w-0 flex-col gap-1">
    <div class="flex h-4 items-center gap-1.5">
      <label for={id} class="text-muted-foreground truncate text-xs">
        {label}
      </label>
      {hint && <Hint text={hint} />}
    </div>
    <div class="relative">
      <input
        id={id}
        type="number"
        inputMode="decimal"
        step="any"
        placeholder={placeholder}
        class={cn(
          fieldClass,
          "placeholder:text-muted-foreground/50 h-8 w-full text-right tabular-nums",
          unit ? "pr-7" : "pr-2.5",
        )}
        value={store[field]}
        onInput$={(_, el) => (store[field] = el.value)}
      />
      {unit && (
        <span class="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs">
          {unit}
        </span>
      )}
    </div>
  </div>
));

/** The main numbers of the weapon, large and centred (like the game's "Basic Stats"). */
const BigStat = component$<{ label: string; value: string }>(
  ({ label, value }) => (
    <div class="flex flex-col items-center gap-0.5 px-3 py-2.5">
      <dt class="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd class="text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  ),
);

/** A smaller value of the weapon: label left, value right. */
const StatRow = component$<{ label: string; value: string }>(
  ({ label, value }) => (
    <div class="flex items-baseline justify-between gap-3 border-b border-dashed py-1.5 text-sm">
      <dt class="text-muted-foreground">{label}</dt>
      <dd class="font-medium tabular-nums">{value}</dd>
    </div>
  ),
);

/** The calculator state as stored (the text the save task compares). */
const currentText = (
  build: BuildData,
  name: string,
  link: Pick<CurrentState, "activeId" | "compare" | "snapshot">,
): string =>
  JSON.stringify({
    build,
    name,
    activeId: link.activeId,
    compare: link.compare,
    snapshot: link.snapshot,
  } satisfies CurrentState);

interface WeaponData {
  list: Weapon[];
  byId: Map<string, Weapon>;
  names: Map<string, string>;
  kinds: Map<string, string>;
  traits: Map<string, string>;
}

interface MeleeData {
  list: MeleeWeapon[];
  byId: Map<string, MeleeWeapon>;
  names: Map<string, string>;
  kinds: Map<string, string>;
  traits: Map<string, string>;
  speed: Map<string, string>;
  reach: Map<string, string>;
}

/** The game data that the parts of a shared build are checked against (undefined: not loaded). */
interface KnownSources {
  weapons?: WeaponData;
  melees?: MeleeData;
  mods?: ModContext;
  armor?: ArmorContext;
  cradle?: CradleContext;
  deviations?: DeviationContext;
  food?: FoodContext;
  calib?: CalibContext;
  ammo?: AmmoContext;
  enemies?: EnemyContext;
}

/** Which ids the game data in use has (lib/share.ts dropUnknown); data that is not loaded checks nothing. */
function knownIds(x: KnownSources): KnownIds {
  const has =
    (m: { has(id: string): boolean } | undefined) =>
    (id: string): boolean =>
      !m || m.has(id);
  const hides = x.armor?.data.hides;
  return {
    weapon: x.weapons && has(x.weapons.byId),
    melee: x.melees && has(x.melees.byId),
    mod: x.mods && has(x.mods.byCode),
    armor: x.armor && has(x.armor.data.partById),
    hide: hides?.hides.length ? has(hides.byId) : undefined,
    cradle: x.cradle && has(x.cradle.data.byId),
    deviation: x.deviations && has(x.deviations.data.byId),
    trait: x.deviations && has(x.deviations.data.traitById),
    food: x.food && has(x.food.byId),
    calib: x.calib && has(x.calib.data.byId),
    ammo: x.ammo && has(x.ammo.data.byId),
    enemy: x.enemies && has(x.enemies.byId),
  };
}

export const Calculator = component$(() => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const locale = useSpeakLocale();
  const dataPath = routePath(locale.lang, "/data/");

  const state = useSignal<"loading" | "no-data" | "ready" | "error">("loading");
  const error = useSignal("");
  // the game data of the site is loaded (no own data); the site's data cannot be used
  const loadingSnapshot = useSignal(false);
  const snapshotIncompatible = useSignal(false);
  const weapons = useSignal<NoSerialize<WeaponData>>();
  const melees = useSignal<NoSerialize<MeleeData>>();
  const icons = useSignal<Record<string, WeaponIconNames>>({});
  const restored = useSignal(false);
  // fallback version in use, and parts of the game data that could not be read
  const dataNotice = useSignal<DataNoticeInfo | null>(null);
  const unreadable = useSignal<string[]>([]);
  const markUnreadable = $((part: string) => {
    if (!unreadable.value.includes(part))
      unreadable.value = [...unreadable.value, part];
  });

  // the build on screen, the saved builds and the inventory (see lib/builds.ts)
  const build = useStore<BuildData>(defaultBuild());
  const link = useStore<
    Pick<CurrentState, "activeId" | "compare" | "snapshot">
  >({ activeId: null, compare: null, snapshot: null });
  const buildName = useSignal("");
  const saved = useStore<{ list: SavedBuild[] }>({ list: [] });
  const inventory = useStore<{ list: InventoryItem[] }>({ list: [] });

  const picking = useSignal(false);
  const pickingSecondary = useSignal(false);
  const pickingMelee = useSignal(false);
  /** Tab of the weapon section. */
  const weaponTab = useSignal<"main" | "secondary" | "melee">("main");
  const showBuilds = useSignal(false);
  const showInventory = useSignal(false);
  const showQuickAdd = useSignal(false);
  const showCompare = useSignal(false);
  const showOptimizer = useSignal(false);
  /** Version of the game data of the workers (calc-client.ts initCalc; the optimizer's workers too). */
  const calcStamp = useSignal("");
  const transferMessage = useSignal("");
  const compareA = useSignal(COMPARE_CURRENT);
  /** The replay to show (null: the dialog is closed). */
  const replayRequest = useSignal<ReplayRequest | null>(null);
  const evalA = useSignal<BuildEvalSim | null>(null);
  const evalB = useSignal<BuildEvalSim | null>(null);
  const simView = useSignal<SimView | null>(null);
  // the calculation worker (see calc-client.ts): ready after the game data was found; busy while
  // the build on screen or build B is calculated; the progress and the last error
  const calcReady = useSignal(false);
  const mainBusy = useSignal(false);
  const bBusy = useSignal(false);
  const calcProgress = useSignal<JobProgress | null>(null);
  const calcError = useSignal("");
  const calcBusy = useComputed$(() => mainBusy.value || bBusy.value);
  /** The builds (JSON) of the last requests of the comparison. */
  const sentA = useSignal("");
  const sentB = useSignal("");

  const modCtx = useSignal<NoSerialize<ModContext>>();
  const modStatus = useSignal<"loading" | "ready" | "error">("loading");
  const modViews = useSignal<(SlotView | null)[]>([]);
  const armorCtx = useSignal<NoSerialize<ArmorContext>>();
  const armorStatus = useSignal<"loading" | "ready" | "error">("loading");
  const armorResult = useSignal<ArmorResult>(emptyArmorResult());
  const cradleCtx = useSignal<NoSerialize<CradleContext>>();
  const cradleStatus = useSignal<"loading" | "ready" | "error">("loading");
  const cradleResult = useSignal<CradleResult>(emptyCradleResult());
  const deviationCtx = useSignal<NoSerialize<DeviationContext>>();
  // the game scenarios of the data (the combat scenario's select; plain copies)
  const gameOptions = useComputed$(() =>
    (deviationCtx.value?.games ?? []).map((g) => ({ ...g })),
  );
  const deviationStatus = useSignal<"loading" | "ready" | "error">("loading");
  const deviationResult = useSignal<DeviationResult>(emptyDeviationResult());
  const calibCtx = useSignal<NoSerialize<CalibContext>>();
  const calibStatus = useSignal<"loading" | "ready" | "error">("loading");
  const foodCtx = useSignal<NoSerialize<FoodContext>>();
  // the enemies of the game data (lib/enemies.ts): optional, the target works without them
  const enemyCtx = useSignal<NoSerialize<EnemyContext>>();
  const ammoCtx = useSignal<NoSerialize<AmmoContext>>();
  const ammoStatus = useSignal<"loading" | "ready" | "error">("loading");
  const foodStatus = useSignal<"loading" | "ready" | "error">("loading");
  const foodResult = useSignal<FoodResult>(emptyFoodResult());
  const kwCtx = useSignal<NoSerialize<KeywordContext>>();
  const traitView = useSignal<TraitView | null>(null);
  const secTraitView = useSignal<TraitView | null>(null);
  const meleeTraitView = useSignal<TraitView | null>(null);
  // the weapon features: the effects of each weapon's mechanics by section (feature-view.ts)
  const features = useSignal<FeatureView | null>(null);
  const secFeatures = useSignal<FeatureView | null>(null);
  const meleeFeatures = useSignal<FeatureView | null>(null);
  const secModViews = useSignal<(SlotView | null)[]>([]);

  // builds as links (lib/share.ts, share-ui.tsx): the link of the build on screen, and an opened link
  const showShareLink = useSignal(false);
  const shareLink = useSignal("");
  const shareCopied = useSignal<"" | "copied" | "manual">("");
  const showShared = useSignal(false);
  const sharedBuild = useSignal<BuildData | null>(null);
  const sharedError = useSignal("");
  /** Read a shared build from the address ("#b=…"); the dialog shows it. */
  const readShareHash = $(async () => {
    const hash = location.hash;
    if (!isShareHash(hash)) return;
    try {
      sharedBuild.value = await decodeShare(hash);
      sharedError.value = "";
    } catch (e) {
      sharedBuild.value = null;
      sharedError.value = e instanceof ShareError ? e.code : "broken";
    }
    showShared.value = true;
  });

  // eslint-disable-next-line qwik/no-use-visible-task -- IndexedDB and localStorage are browser-only
  useVisibleTask$(async () => {
    try {
      // without the new key this takes over the settings of older versions
      const cur = loadCurrent(localStorage);
      saved.list = loadBuilds(localStorage);
      inventory.list = loadInventory(localStorage);
      const known = (id: string | null) =>
        !!id && saved.list.some((b) => b.id === id);
      Object.assign(build, cur.build);
      link.activeId = known(cur.activeId) ? cur.activeId : null;
      link.snapshot = cur.snapshot;
      link.compare =
        cur.compare === COMPARE_SNAPSHOT || known(cur.compare)
          ? cur.compare
          : null;
      buildName.value = cur.name;
    } catch {
      /* ignore broken settings */
    }
    // what was read is not written back
    remember("current", currentText(build, buildName.value, link));
    remember("builds", JSON.stringify(saved.list));
    remember("inventory", JSON.stringify(inventory.list));
    restored.value = true;
    // a shared build in the address: its dialog shows when the calculator is ready
    void readShareHash();
    // the visitor's own data or the snapshot of the site (see lib/data-source.ts)
    const data = await activeData();
    const meta = data.meta;
    if (!meta) {
      snapshotIncompatible.value = data.snapshot.state === "incompatible";
      state.value = "no-data";
      return;
    }
    loadingSnapshot.value = data.origin === "snapshot";
    // the calculation worker reads the game data itself (once per version and language)
    initCalc(data.stamp, gameLang(locale.lang));
    calcStamp.value = data.stamp;
    if (new URLSearchParams(location.search).has("devtest"))
      (
        window as unknown as { __ohCalcFail?: (m: string) => void }
      ).__ohCalcFail = calcFailNext;
    calcReady.value = true;
    // the source of the data (own data or the site's), else the versions of the own data
    const notice =
      data.notice ??
      (data.origin === "own" && data.own
        ? (noticeOf(data.own.state, meta, data.own.previous)?.kind ?? null)
        : null);
    if (notice)
      dataNotice.value = {
        kind: notice,
        svn: meta.svn,
        date: meta.extractedAt,
        otherSvn:
          (data.origin === "own"
            ? data.snapshotMeta?.svn
            : data.own?.active?.svn) ?? null,
      };
    // Tables that exist but cannot be decoded (a game update changed the format) are reported:
    // the loaders skip such a table, so the calculator would show less without saying why.
    const getTable = (key: string) =>
      tableByKey(key).catch((e: unknown) => {
        if (
          !/is not in the (cache|new data)/.test(String((e as Error)?.message))
        )
          void markUnreadable(key);
        throw e;
      });
    try {
      const [list, tr] = await Promise.all([
        loadWeapons(getTable),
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
      if (list.length === 0) throw new Error("the game data has no weapons"); // see the "error" state below
      list.sort((a, b) => names.get(a.id)!.localeCompare(names.get(b.id)!));
      weapons.value = noSerialize({
        list,
        byId: new Map(list.map((w) => [w.id, w])),
        names,
        kinds,
        traits,
      });
      state.value = "ready";
      // melee weapons: optional (secondary feature of the weapon section)
      void loadMeleeWeapons(getTable)
        .then((ml) => {
          const d: MeleeData = {
            list: ml,
            byId: new Map(ml.map((m) => [m.id, m])),
            names: new Map(),
            kinds: new Map(),
            traits: new Map(),
            speed: new Map(),
            reach: new Map(),
          };
          for (const m of ml) {
            d.names.set(m.id, gameText(m.name, tr));
            d.kinds.set(m.id, String(localize(m.kind, tr)));
            if (m.trait) d.traits.set(m.id, gameText(m.trait.name, tr));
            d.speed.set(m.id, String(localize(m.speed, tr)));
            d.reach.set(m.id, String(localize(m.reach, tr)));
          }
          ml.sort((a, b) =>
            d.names.get(a.id)!.localeCompare(d.names.get(b.id)!),
          );
          melees.value = noSerialize(d);
        })
        .catch(() => void markUnreadable("melee"));
      // icons are optional: without them the placeholders stay
      void weaponIcons()
        .then((x) => (icons.value = x))
        .catch(() => {});
      // keywords, mods and armor load in the background: the weapon part works without them
      const ev = new BuffEvaluator(getTable);
      // the deviations' behaviour trees give buffs too (checks of other buffs, lib/buff-sources.ts)
      ev.useSourceTrees(() => cacheKeys(BEHAVIOR_PREFIX));
      const keywordsLoaded = (async () => {
        try {
          const keywords = await loadKeywords(getTable);
          kwCtx.value = noSerialize({ data: keywords, ev, tr });
          return keywords;
        } catch {
          void markUnreadable("keywords");
          return null; // without keywords the weapon traits are not calculated
        }
      })();
      // the mods need the keywords (weapon mod effects), the armor is independent
      void (async () => {
        try {
          const [data, keywords] = await Promise.all([
            loadMods(getTable),
            keywordsLoaded,
          ]);
          modCtx.value = noSerialize(modContext(data, ev, tr, keywords));
          modStatus.value = "ready";
        } catch {
          modStatus.value = "error";
          void markUnreadable("mods");
        }
      })();
      void (async () => {
        try {
          const [data, keywords] = await Promise.all([
            loadArmor(getTable, ev),
            keywordsLoaded,
          ]);
          armorCtx.value = noSerialize(armorContext(data, tr, keywords));
          armorStatus.value = "ready";
        } catch {
          armorStatus.value = "error";
          void markUnreadable("armor");
        }
      })();
      void (async () => {
        try {
          const [data, keywords] = await Promise.all([
            loadCradle(getTable, ev),
            keywordsLoaded,
          ]);
          cradleCtx.value = noSerialize(cradleContext(data, tr, keywords));
          cradleStatus.value = "ready";
        } catch {
          cradleStatus.value = "error";
          void markUnreadable("cradle");
        }
      })();
      // calibrations and food: optional parts, like the cradle
      void (async () => {
        try {
          const [data, keywords] = await Promise.all([
            loadCalibrations(getTable, ev),
            keywordsLoaded,
          ]);
          calibCtx.value = noSerialize(calibContext(data, tr, keywords));
          calibStatus.value = "ready";
        } catch {
          calibStatus.value = "error";
          void markUnreadable("calibrations");
        }
      })();
      void (async () => {
        try {
          const [data, keywords] = await Promise.all([
            loadAmmo(getTable, ev),
            keywordsLoaded,
          ]);
          ammoCtx.value = noSerialize(ammoContext(data, tr, keywords));
          ammoStatus.value = "ready";
        } catch {
          ammoStatus.value = "error";
          void markUnreadable("ammunition");
        }
      })();
      void (async () => {
        try {
          const [data, keywords] = await Promise.all([
            loadFood(getTable, ev),
            keywordsLoaded,
          ]);
          foodCtx.value = noSerialize(foodContext(data, tr, keywords));
          foodStatus.value = "ready";
        } catch {
          foodStatus.value = "error";
          void markUnreadable("food");
        }
      })();
      void loadEnemies(getTable)
        .then((d) => {
          if (d) enemyCtx.value = noSerialize(enemyContext(d, tr));
        })
        .catch(() => {});
      void (async () => {
        try {
          const [data, keywords] = await Promise.all([
            cacheKeys(BEHAVIOR_PREFIX).then((keys) =>
              loadDeviations(getTable, ev, keys),
            ),
            keywordsLoaded,
          ]);
          deviationCtx.value = noSerialize(
            deviationContext(data, tr, keywords),
          );
          deviationStatus.value = "ready";
        } catch {
          deviationStatus.value = "error";
          void markUnreadable("deviations");
        }
      })();
    } catch (e) {
      error.value = String((e as Error).message);
      state.value = "error";
    }
  });

  // keep the build, the saved builds and the inventory for the next visit
  useTask$(({ track }) => {
    const json = track(() => currentText(build, buildName.value, link));
    track(() => restored.value);
    if (!restored.value || typeof localStorage === "undefined") return;
    // written after a short pause, in an idle moment (a slider writes once)
    saveLater("current", json, (x) =>
      saveCurrent(localStorage, JSON.parse(x) as CurrentState),
    );
  });
  useTask$(({ track }) => {
    const json = track(() => JSON.stringify(saved.list));
    if (!restored.value || typeof localStorage === "undefined") return;
    saveLater("builds", json, (x) =>
      saveBuilds(localStorage, JSON.parse(x) as SavedBuild[]),
    );
  });
  useTask$(({ track }) => {
    const json = track(() => JSON.stringify(inventory.list));
    if (!restored.value || typeof localStorage === "undefined") return;
    saveLater("inventory", json, (x) =>
      saveInventory(localStorage, JSON.parse(x) as InventoryItem[]),
    );
  });

  const selected = useComputed$(
    () => (build.weaponId && weapons.value?.byId.get(build.weaponId)) || null,
  );

  // keyword of the selected weapon: trait text, keyword values, trigger
  useTask$(async ({ track }) => {
    const w = track(() => selected.value);
    const c = track(() => kwCtx.value);
    traitView.value =
      w?.trait && c
        ? await traitViewOf(w, c, weapons.value?.traits.get(w.id) ?? "")
        : null;
  });

  const selectedSecondary = useComputed$(() => {
    const id = build.loadout.secondary.weaponId;
    return (id && weapons.value?.byId.get(id)) || null;
  });
  const selectedMelee = useComputed$(() => {
    const id = build.loadout.melee.weaponId;
    return (id && melees.value?.byId.get(id)) || null;
  });
  useTask$(async ({ track }) => {
    const w = track(() => selectedSecondary.value);
    const c = track(() => kwCtx.value);
    secTraitView.value =
      w?.trait && c
        ? await traitViewOf(w, c, weapons.value?.traits.get(w.id) ?? "")
        : null;
  });
  useTask$(async ({ track }) => {
    const w = track(() => selectedMelee.value);
    const c = track(() => kwCtx.value);
    meleeTraitView.value =
      w?.trait && c
        ? await traitViewOf(w, c, melees.value?.traits.get(w.id) ?? "")
        : null;
  });

  // the weapon features of the three weapons: the same analysis of the trait trees as the plan of
  // the simulation (weapon switches with a secondary or melee weapon, the kills of the kill switch)
  useTask$(async ({ track }) => {
    const c = track(() => kwCtx.value);
    const tvs = track(() => [
      traitView.value,
      secTraitView.value,
      meleeTraitView.value,
    ]);
    const l = track(() => ({
      sec: build.loadout.secondary.use && !!build.loadout.secondary.weaponId,
      mel: build.loadout.melee.use && !!build.loadout.melee.weaponId,
      kill: build.loadout.melee.kill,
    }));
    const ws = [selected.value, selectedSecondary.value, selectedMelee.value];
    const switching = l.sec || l.mel;
    const kills = l.mel && l.kill ? [killOf(false), killOf(true)] : [];
    const arms = ["main", "secondary", "melee"] as const;
    const out = await Promise.all(
      arms.map((arm, i) => {
        const w = ws[i];
        const tv = tvs[i];
        return c && w && tv
          ? loadFeatureView(c, w, tv, arm, {
              switching: arm === "main" ? switching : true,
              kills,
            }).catch(() => null)
          : Promise.resolve(null);
      }),
    );
    features.value = out[0];
    secFeatures.value = out[1];
    meleeFeatures.value = out[2];
  });

  // the distance of the scenario when its field is empty: the full-damage range of the guns
  const autoDistance = useComputed$(() => {
    const byId = weapons.value?.byId;
    if (!byId) return FALLBACK_DISTANCE;
    return buildAutoDistance(
      { weapons: byId, calibration: calibCtx.value ?? null },
      {
        weaponId: build.weaponId,
        calib: build.calib,
        loadout: build.loadout,
      },
    );
  });

  // the trait buffs of the main weapon: checks of a weapon trait's buff hold only with it
  const weaponTraits = useComputed$(() => traitBuffsOf(selected.value));

  // the max stamina of the scenario when its field is empty: 100 and the bonuses of the hides,
  // the food and the deviation traits (the absolute stamina checks: "Stamina at least 120")
  const autoMaxStamina = useComputed$(() =>
    buildMaxStamina(
      {
        armor: armorCtx.value ?? null,
        food: foodCtx.value ?? null,
        deviation: deviationCtx.value ?? null,
      },
      { armor: build.armor, food: build.food, deviation: build.deviation },
    ),
  );

  // the scenario for the calibration panels (the hit rate decides Frugal Style)
  const calibScenario = useComputed$(() => scenarioOf(build.scenario));

  const result = useComputed$(() => {
    const w0 = selected.value;
    if (!w0) return null;
    const sc = scenarioOf(
      build.scenario,
      autoDistance.value,
      weaponTraits.value,
      autoMaxStamina.value,
      build.target.enemyClass,
    );
    // the calibration of the main weapon (only for it; the hit rate decides Frugal Style)
    // and its ammunition (lib/ammo.ts: only for it)
    const w = calibratedWeapon(
      ammoWeapon(w0, ammoCtx.value?.data, build.ammo),
      calibCtx.value?.data,
      build.calib,
      sc,
    );
    return computeBuild(
      w,
      {
        scenario: build.scenario,
        tier: build.tier,
        star: build.star,
        bonuses: build.bonuses,
        target: build.target,
        distance: sc.distance,
      },
      traitView.value,
      [
        ...slotBonuses(modViews.value, build.mods, sc),
        ...cradleResult.value.bonuses,
        ...deviationResult.value.bonuses,
        ...foodResult.value.bonuses,
      ],
      armorResult.value,
      undefined,
      deviationResult.value,
      slotCaps(modViews.value, build.mods),
    );
  });

  // combat simulation of the build on screen, in the calculation worker (calc-client.ts): the
  // inputs and their direct values follow at once; the result panel says "Calculating …" and
  // dims the last result until the answer comes. A short pause after an input lets a slider or
  // fast typing send one job; a newer job replaces an older one (also one that runs).
  useTask$(({ track, cleanup }) => {
    const ready = track(() => calcReady.value);
    const hasWeapon = track(() => !!build.weaponId);
    const json = track(() => JSON.stringify(build));
    if (!ready || isServer) return;
    if (!hasWeapon) {
      simView.value = null;
      mainBusy.value = false;
      calcError.value = "";
      return;
    }
    mainBusy.value = true;
    const timer = setTimeout(() => {
      void calcRequest(
        "main",
        { kind: "sim", build: JSON.parse(json) as BuildData },
        (p) => (calcProgress.value = p),
      ).then((o) => {
        if (o.status === "stale") return;
        if (o.status === "ok") {
          simView.value = o.result.sim;
          calcError.value = "";
        } else calcError.value = o.message;
        mainBusy.value = false;
        calcProgress.value = null;
      });
    }, 60);
    cleanup(() => clearTimeout(timer));
  });

  /** The saved build on screen, and whether the build differs from it. */
  const active = useComputed$(
    () => saved.list.find((b) => b.id === link.activeId) ?? null,
  );
  const dirty = useComputed$(() => {
    const a = active.value;
    return a
      ? !sameBuild(a.build, build) || buildName.value.trim() !== a.name
      : !isEmptyBuild(build);
  });

  // comparison: build B for the result panel; build A too while the dialog is open. Both are
  // calculated in the worker (numbers and simulation), after the build on screen.
  useTask$(({ track, cleanup }) => {
    const ready = track(() => calcReady.value);
    const selB = track(() => link.compare);
    const selA = track(() => (showCompare.value ? compareA.value : ""));
    // the builds as text: the task runs again when one of them changes
    const pick = (sel: string | null): string => {
      if (!sel) return "";
      if (sel === COMPARE_CURRENT) return JSON.stringify(build);
      if (sel === COMPARE_SNAPSHOT)
        return link.snapshot ? JSON.stringify(link.snapshot.build) : "";
      const b = saved.list.find((x) => x.id === sel);
      return b ? JSON.stringify(b.build) : "";
    };
    const jsonA = track(() => pick(selA));
    const jsonB = track(() => pick(selB));
    if (!ready || isServer) return;
    // jobs whose short pause has not ended yet (they are sent again if the task runs again)
    const waiting = new Map<CalcChannel, ReturnType<typeof setTimeout>>();
    const send = (
      channel: CalcChannel,
      json: string,
      sent: typeof sentA,
      target: typeof evalA,
    ) => {
      if (json === sent.value) return;
      sent.value = json;
      if (!json) {
        target.value = null;
        if (channel === "b") bBusy.value = false;
        return;
      }
      if (channel === "b") bBusy.value = true;
      const timer = setTimeout(() => {
        waiting.delete(channel);
        void calcRequest(channel, {
          kind: "eval",
          build: JSON.parse(json) as BuildData,
        }).then((o) => {
          if (o.status === "stale") return;
          if (o.status === "ok") target.value = o.result.eval;
          else calcError.value = o.message;
          if (channel === "b") bBusy.value = false;
        });
      }, 60);
      waiting.set(channel, timer);
    };
    send("b", jsonB, sentB, evalB);
    send("a", jsonA, sentA, evalA);
    cleanup(() => {
      for (const [channel, timer] of waiting) {
        clearTimeout(timer);
        (channel === "b" ? sentB : sentA).value = "";
      }
    });
  });

  /**
   * The calibration of a chosen weapon: the one of the inventory item, else the current one if it
   * fits the weapon type, else none (lib/calibration.ts).
   */
  const calibFor = $(
    (
      cur: CalibState,
      weaponType: number,
      fromInventory: boolean,
      calib?: Omit<CalibState, "effects">,
    ): CalibState => {
      if (fromInventory) return restoreCalibState(calib);
      const p = cur.print ? calibCtx.value?.data.byId.get(cur.print) : null;
      return !cur.print || (p && p.weaponTypes.includes(weaponType))
        ? cur
        : defaultCalibState();
    },
  );

  const chooseSecondary = $(
    async (
      id: string,
      tier?: number,
      star?: number,
      calib?: Omit<CalibState, "effects">,
    ) => {
      const s = build.loadout.secondary;
      s.weaponId = id;
      s.use = true;
      if (tier !== undefined) s.tier = tier;
      if (star !== undefined) s.star = star;
      const w = weapons.value?.byId.get(id);
      if (w)
        s.calib = await calibFor(
          s.calib,
          w.weaponType,
          tier !== undefined,
          calib,
        );
      if (w) {
        if (!w.tiers.some((x) => x.tier === s.tier))
          s.tier = w.tiers[w.tiers.length - 1].tier;
        if (!w.stars.some((x) => x.star === s.star)) s.star = w.stars[0].star;
      }
    },
  );
  const chooseMelee = $((id: string, tier?: number, star?: number) => {
    const s = build.loadout.melee;
    s.weaponId = id;
    s.use = true;
    if (tier !== undefined) s.tier = tier;
    if (star !== undefined) s.star = star;
    const w = melees.value?.byId.get(id);
    if (w) {
      if (!w.tiers.some((x) => x.tier === s.tier))
        s.tier = w.tiers[w.tiers.length - 1].tier;
      if (!w.stars.some((x) => x.star === s.star)) s.star = w.stars[0].star;
    }
  });

  const choose = $(
    async (
      id: string,
      tier?: number,
      star?: number,
      calib?: Omit<CalibState, "effects">,
    ) => {
      build.weaponId = id;
      if (tier !== undefined) build.tier = tier;
      if (star !== undefined) build.star = star;
      const w = weapons.value?.byId.get(id);
      if (w)
        build.calib = await calibFor(
          build.calib,
          w.weaponType,
          tier !== undefined,
          calib,
        );
      if (w) {
        if (!w.tiers.some((x) => x.tier === build.tier))
          build.tier = w.tiers[w.tiers.length - 1].tier;
        if (!w.stars.some((x) => x.star === build.star))
          build.star = w.stars[0].star;
      }
    },
  );

  const resetBonuses = $(() => {
    Object.assign(build.bonuses, DEFAULT_BONUSES);
  });

  /** Name for a build without a typed name: the weapon. */
  const defaultName = $(() => {
    const w = weapons.value;
    return (build.weaponId && w?.names.get(build.weaponId)) || "";
  });

  const saveBuild = $(async () => {
    const name = buildName.value.trim() || (await defaultName());
    if (link.activeId && saved.list.some((b) => b.id === link.activeId)) {
      saved.list = updateBuild(saved.list, link.activeId, build, name);
    } else {
      const r = addBuild(saved.list, name, build);
      saved.list = r.list;
      link.activeId = r.id;
    }
    buildName.value =
      saved.list.find((b) => b.id === link.activeId)?.name ?? name;
  });

  const saveAsNew = $(async () => {
    const name = buildName.value.trim() || (await defaultName());
    const r = addBuild(saved.list, name, build);
    saved.list = r.list;
    link.activeId = r.id;
    buildName.value = r.list.find((b) => b.id === r.id)?.name ?? name;
  });

  /** Ask before unsaved changes of the build on screen are lost. */
  const mayReplace = $(() => {
    const t = inlineTranslate(); // a function cannot be captured by a QRL
    return (
      !dirty.value ||
      confirm(
        t(
          "calc.build.confirmReplace@@The build on screen has unsaved changes. Replace it?",
        ),
      )
    );
  });

  const loadBuild = $(async (id: string) => {
    const b = saved.list.find((x) => x.id === id);
    if (!b || (id !== link.activeId && !(await mayReplace()))) return;
    Object.assign(build, cloneBuild(b.build));
    link.activeId = b.id;
    buildName.value = b.name;
    showBuilds.value = false;
  });

  const newBuild = $(async () => {
    if (!(await mayReplace())) return;
    Object.assign(build, defaultBuild());
    link.activeId = null;
    buildName.value = "";
    showBuilds.value = false;
  });

  const renameSaved = $((id: string, name: string) => {
    saved.list = renameBuild(saved.list, id, name);
    if (id === link.activeId)
      buildName.value = saved.list.find((b) => b.id === id)?.name ?? name;
  });

  const duplicateSaved = $((id: string) => {
    saved.list = duplicateBuild(saved.list, id).list;
  });

  const deleteSaved = $((id: string) => {
    const t = inlineTranslate();
    const name = saved.list.find((b) => b.id === id)?.name ?? "";
    if (
      !confirm(
        t("calc.build.confirmDelete@@Delete the build “{{name}}”?", {
          name: name,
        }),
      )
    )
      return;
    saved.list = removeBuild(saved.list, id);
    if (link.activeId === id) link.activeId = null;
    if (link.compare === id) link.compare = null;
    if (compareA.value === id) compareA.value = COMPARE_CURRENT;
  });

  /** Keep a copy of the build on screen as build B of the comparison. */
  const takeSnapshot = $(async () => {
    link.snapshot = {
      name: buildName.value.trim() || (await defaultName()),
      build: cloneBuild(build),
    };
    link.compare = COMPARE_SNAPSHOT;
  });

  /** A result of the optimizer: on screen (the name and the saved build stay: unsaved changes). */
  const applyOptimized = $((b: BuildData) => {
    Object.assign(build, cloneBuild(b));
  });
  /** A result of the optimizer as build B, the build on screen as A, in the comparison table. */
  const compareOptimized = $((b: BuildData, name: string) => {
    link.snapshot = { name, build: cloneBuild(b) };
    link.compare = COMPARE_SNAPSHOT;
    compareA.value = COMPARE_CURRENT;
    showCompare.value = true;
  });
  const saveOptimized = $((b: BuildData, name: string) => {
    saved.list = addBuild(saved.list, name, b).list;
  });

  const setCompare = $((value: string) => {
    link.compare = value || null;
  });

  /** Open the replay of a build's simulation (replay/replay-dialog.tsx): its weapons with names and icons. */
  const openReplay = $((b: BuildData | null, prefix: string) => {
    if (!b?.weaponId) return;
    const lo = b.loadout;
    const ids = {
      main: b.weaponId,
      secondary: lo?.secondary.use ? lo.secondary.weaponId : null,
      melee: lo?.melee.use ? lo.melee.weaponId : null,
    };
    const of = (id: string | null) =>
      id ? iconNames(icons.value[id]) : undefined;
    const name = weapons.value?.names.get(b.weaponId) ?? "";
    replayRequest.value = {
      build: JSON.stringify(b),
      title: prefix ? `${prefix} · ${name}` : name,
      icons: {
        main: of(ids.main),
        secondary: of(ids.secondary),
        melee: of(ids.melee),
      },
    };
  });
  const replayMain = $(() => openReplay(build, ""));
  const replayB = $(() => {
    const sel = link.compare;
    const b =
      sel === COMPARE_CURRENT
        ? build
        : sel === COMPARE_SNAPSHOT
          ? (link.snapshot?.build ?? null)
          : (saved.list.find((x) => x.id === sel)?.build ?? null);
    return openReplay(b, "B");
  });

  const exportFile = $(() => {
    const t = inlineTranslate();
    const text = exportJson(
      JSON.parse(JSON.stringify(saved.list)) as SavedBuild[],
      JSON.parse(JSON.stringify(inventory.list)) as InventoryItem[],
    );
    const url = URL.createObjectURL(
      new Blob([text], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `once-human-builds-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const builds = saved.list.length;
    const items = inventory.list.length;
    transferMessage.value = t(
      "calc.build.exported@@Exported. Builds: {{builds}}, items: {{items}}.",
      { builds: builds, items: items },
    );
  });

  const importFile = $((text: string) => {
    const t = inlineTranslate();
    try {
      const r = mergeImport(saved.list, inventory.list, parseImport(text));
      saved.list = r.builds;
      inventory.list = r.inventory;
      const builds = r.addedBuilds;
      const items = r.addedItems;
      transferMessage.value = t(
        "calc.build.imported@@Imported. New builds: {{builds}}, new items: {{items}}.",
        { builds: builds, items: items },
      );
    } catch (e) {
      const code = e instanceof ImportError ? e.code : "not-json";
      transferMessage.value =
        code === "newer-version"
          ? t(
              "calc.build.importNewer@@This file comes from a newer version of the app.",
            )
          : t(
              "calc.build.importError@@This is not an export file of Once Human Tools.",
            );
    }
  });

  const addCurrentToInventory = $(() => {
    inventory.list = addBuildItems(inventory.list, cloneBuild(build)).list;
  });

  /** Copy the link of the dialog; without a secure context (no clipboard) the field stays to copy by hand. */
  const copyShareLink = $(async () => {
    const url = shareLink.value;
    if (!url) return;
    try {
      if (!window.isSecureContext || !navigator.clipboard)
        throw new Error("no clipboard");
      await navigator.clipboard.writeText(url);
      shareCopied.value = "copied";
    } catch {
      shareCopied.value = "manual";
    }
  });
  /** The link of the build on screen: the calculator page in the language of this page, the build in the hash. */
  const pageLang = locale.lang;
  const shareBuild = $(async () => {
    shareLink.value = "";
    shareCopied.value = "";
    showShareLink.value = true;
    shareLink.value = await shareUrl(cloneBuild(build), pageLang);
    await copyShareLink();
  });

  // the parts of the shared build that the game data in use has (the rest is left empty)
  const sharedKnown = useComputed$(() => {
    const b = sharedBuild.value;
    if (!b) return null;
    return dropUnknown(
      b,
      knownIds({
        weapons: weapons.value,
        melees: melees.value,
        mods: modCtx.value,
        armor: armorCtx.value,
        cradle: cradleCtx.value,
        deviations: deviationCtx.value,
        food: foodCtx.value,
        calib: calibCtx.value,
        ammo: ammoCtx.value,
        enemies: enemyCtx.value,
      }),
    );
  });
  const sharedInfo = useComputed$((): SharedInfo | null => {
    const r = sharedKnown.value;
    if (!r) return null;
    const x = r.build;
    const lo = x.loadout;
    return {
      weapon: (x.weaponId && weapons.value?.names.get(x.weaponId)) || "",
      tier: x.tier,
      star: x.star,
      secondary:
        (lo.secondary.weaponId &&
          weapons.value?.names.get(lo.secondary.weaponId)) ||
        "",
      melee:
        (lo.melee.weaponId && melees.value?.names.get(lo.melee.weaponId)) || "",
      mods: [...x.mods, ...lo.secondary.mods].filter((m) => m.code).length,
      armor: x.armor.slots.filter((s) => s.id).length,
      cradle: x.cradle.slots.filter(Boolean).length,
      deviation: x.deviation.id
        ? deviationCtx.value?.byId.get(x.deviation.id)?.name || x.deviation.id
        : "",
      food: x.food.items.length,
      unknown: r.unknown,
    };
  });
  /** Close the dialog of the shared build and take the build out of the address. */
  const closeShared = $(() => {
    sharedBuild.value = null;
    sharedError.value = "";
    showShared.value = false;
    if (isShareHash(location.hash))
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search,
      );
  });
  const saveShared = $(async () => {
    const r = sharedKnown.value;
    if (!r || !(await mayReplace())) return;
    const t = inlineTranslate();
    const name =
      (r.build.weaponId && weapons.value?.names.get(r.build.weaponId)) ||
      t("calc.share.defaultName@@Shared build");
    const added = addBuild(saved.list, name, r.build);
    saved.list = added.list;
    Object.assign(build, cloneBuild(r.build));
    link.activeId = added.id;
    buildName.value = added.list.find((b) => b.id === added.id)?.name ?? name;
    await closeShared();
  });
  const compareShared = $(async () => {
    const r = sharedKnown.value;
    if (!r) return;
    const t = inlineTranslate();
    const weapon =
      (r.build.weaponId && weapons.value?.names.get(r.build.weaponId)) || "";
    const label = t("calc.share.defaultName@@Shared build");
    link.snapshot = {
      name: weapon ? `${label}: ${weapon}` : label,
      build: cloneBuild(r.build),
    };
    link.compare = COMPARE_SNAPSHOT;
    compareA.value = COMPARE_CURRENT;
    await closeShared();
    showCompare.value = true;
  });
  // closed with Escape or a click outside: discarded
  useTask$(({ track }) => {
    const open = track(() => showShared.value);
    if (isServer || open) return;
    if (sharedBuild.value || sharedError.value || isShareHash(location.hash))
      void closeShared();
  });
  // a link opened in this tab (only the hash changes: no new page)
  // eslint-disable-next-line qwik/no-use-visible-task -- listens to the address of the window
  useVisibleTask$(({ cleanup }) => {
    const onHash = () => void readShareHash();
    window.addEventListener("hashchange", onHash);
    cleanup(() => window.removeEventListener("hashchange", onHash));
  });

  const bucketLabel = bucketLabeler(modCtx.value?.keywordNames);
  const n0 = (x: number) => fn(Math.round(x));
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 1 });
  const p1 = (x: number) => `${fn(x * 100, { maximumFractionDigits: 1 })} %`;

  if (state.value === "loading") {
    return (
      <div class="flex flex-col gap-4" aria-busy="true">
        {loadingSnapshot.value ? (
          <p class="text-muted-foreground text-sm">
            {t("calc.loadingSnapshot@@Loading the game data of this site …")}
          </p>
        ) : (
          <span class="sr-only">
            {t("calc.loading@@Loading the weapons …")}
          </span>
        )}
        <Skeleton class="h-12 w-full rounded-lg" />
        <div class="grid grid-cols-[minmax(0,1fr)_21rem] gap-4 xl:grid-cols-[minmax(0,1fr)_23rem]">
          <div class="flex flex-col gap-4">
            <Skeleton class="h-56 w-full rounded-lg" />
            <Skeleton class="h-40 w-full rounded-lg" />
            <Skeleton class="h-40 w-full rounded-lg" />
          </div>
          <Skeleton class="h-96 w-full rounded-lg" />
        </div>
      </div>
    );
  }
  if (state.value === "no-data") {
    return (
      <div class="bg-card mx-auto mt-8 w-full max-w-xl rounded-lg border">
        <EmptyState
          title={t("calc.noDataTitle@@The calculator needs your game data")}
          text={t(
            "calc.noData@@Read it once from your game folder. After that the calculator works in this browser, also without the folder.",
          )}
        >
          <span q:slot="icon">
            <LuDatabase />
          </span>
          <Link
            href={dataPath}
            class={cn(buttonVariants({ size: "sm" }), "h-9 gap-2 px-4")}
          >
            <LuDatabase class="size-4" />
            {t("calc.toData@@Read game data")}
          </Link>
          <p class="text-muted-foreground text-xs">
            {t(
              "calc.noDataNote@@It takes a few seconds. Nothing is uploaded: the data stays in your browser.",
            )}
          </p>
          {snapshotIncompatible.value && (
            <p class="text-muted-foreground text-xs">
              {t(
                "calc.snapshotIncompatible@@The game data built into this site was made for another version of the app and cannot be used.",
              )}
            </p>
          )}
        </EmptyState>
      </div>
    );
  }
  if (state.value === "error") {
    const message = error.value;
    return (
      <div class="flex flex-col gap-3">
        {/* the game data cannot be used: say where to switch the version */}
        <DataNotice
          kind="unusable"
          notice={dataNotice.value}
          detail={message}
        />
        <Alert.Root look="alert">
          <Alert.Description>
            {t("calc.error@@Error: {{message}}", { message: message })}
          </Alert.Description>
        </Alert.Root>
      </div>
    );
  }

  // `?? null` on purpose: without it the optimizer inlines the alias into every prop as a derived
  // signal over `selected.value`, which throws when the weapon is gone (new empty build, loading a
  // build without a weapon) and stops the render (docs/development.md, "Nullable alias")
  const w = selected.value ?? null;
  const wd = weapons.value;
  const res = result.value ?? null;
  // plain copies for the Segmented buttons (an immutable prop would not follow a click)
  const mainTierShown = res ? Number(res.tier) : 0;
  const mainStarShown = res ? Number(res.star) : 0;
  const mainTierList = w ? w.tiers.map((x) => x.tier) : [];
  const mainStarList = w ? w.stars.map((x) => x.star) : [];
  const kwName = traitView.value?.keyword ? traitView.value.keywordName : "";
  // target section: DMG vs the target, and the status of the keyword on the target
  const enemyPct = res ? p1(res.eff.enemyDmg) : "";
  const targetSummary =
    res && res.eff.enemyDmg !== 0
      ? t("calc.target.summary@@DMG vs target +{{enemyPct}}", {
          enemyPct: enemyPct,
        })
      : "";
  const kwStatus = traitView.value?.keyword
    ? STATUS_OF_KEYWORD[traitView.value.keyword]
    : undefined;
  const simShare =
    kwStatus && simView.value
      ? p1(simView.value.statusShare[kwStatus] ?? 0)
      : "";
  const avgShare = kwStatus && res ? p1(res.r.statusShare[kwStatus] ?? 0) : "";
  const keywordStatusText = !kwStatus
    ? ""
    : simShare
      ? t(
          "calc.target.kwStatusSim@@{{kwName}} of your weapon: on the target {{simShare}} of the fight (simulation), {{avgShare}} in the average model.",
          { kwName: kwName, simShare: simShare, avgShare: avgShare },
        )
      : t(
          "calc.target.kwStatusAvg@@{{kwName}} of your weapon: on the target {{avgShare}} of the time (average model).",
          { kwName: kwName, avgShare: avgShare },
        );
  const psiArmor = n0(armorResult.value.psiIntensity);
  const psiTotal = n0(res?.psi ?? armorResult.value.psiIntensity);
  const trig = traitView.value?.trigger;
  const triggerPlaceholder =
    trig?.kind === "chance"
      ? fn(trig.chance * 100, { maximumFractionDigits: 1 })
      : trig?.kind === "hit"
        ? "100"
        : "";

  // plain lists for the dialogs
  const weaponOptions: WeaponOption[] = wd
    ? wd.list.map((x) => ({
        id: x.id,
        name: wd.names.get(x.id) ?? x.id,
        kind: wd.kinds.get(x.id) ?? "",
        quality: x.quality,
        trait: wd.traits.get(x.id) ?? "",
        icons: iconNames(icons.value[x.id]),
      }))
    : [];
  const ownedWeapons = inventory.list
    .filter((x): x is WeaponItem => x.kind === "weapon")
    .map((x) => ({ ...x }));
  const md = melees.value;
  const meleeOptions: WeaponOption[] = md
    ? md.list.map((x) => ({
        id: x.id,
        name: md.names.get(x.id) ?? x.id,
        kind: md.kinds.get(x.id) ?? "",
        quality: x.quality,
        trait: md.traits.get(x.id) ?? "",
        icons: iconNames(icons.value[x.id]),
      }))
    : [];
  const ownedMelee: WeaponItem[] = inventory.list
    .filter((x): x is MeleeItem => x.kind === "melee")
    .map((x) => ({ ...x, kind: "weapon" }));

  // secondary and melee weapon: plain copies for the panels (see "Qwik pitfalls" in docs/development.md)
  const secW = selectedSecondary.value ?? null;
  const secCopy = secW ? (JSON.parse(JSON.stringify(secW)) as Weapon) : null;
  // The names for the plan panel are consts of their own, not `secNames.name`: the optimizer
  // inlines a const that only copies a member, and the prop would be immutable (the plan text
  // kept the first secondary and melee weapon)
  const secName = (secW && wd?.names.get(secW.id)) || "";
  const secNames = {
    name: secName,
    kind: (secW && wd?.kinds.get(secW.id)) || "",
    trait: (secW && wd?.traits.get(secW.id)) || "",
    icons: secW ? iconNames(icons.value[secW.id]) : [],
  };
  const melW = selectedMelee.value ?? null;
  const meleeCopy = melW
    ? (JSON.parse(JSON.stringify(melW)) as MeleeWeapon)
    : null;
  const meleeName = (melW && md?.names.get(melW.id)) || "";
  const meleeNames = {
    name: meleeName,
    kind: (melW && md?.kinds.get(melW.id)) || "",
    trait: (melW && md?.traits.get(melW.id)) || "",
    icons: melW ? iconNames(icons.value[melW.id]) : [],
    speed: (melW && md?.speed.get(melW.id)) || "",
    reach: (melW && md?.reach.get(melW.id)) || "",
  };
  const useSecondary = !!build.loadout.secondary.use && !!secW;
  const useMelee = !!build.loadout.melee.use && !!melW;
  const useKill = useMelee && !!build.loadout.melee.kill;
  // the hits of the melee weapon on an ice cube (melee kill switch), with the build's static values
  const mainStarRow = w
    ? (w.stars.find((x) => x.star === build.star) ?? w.stars[0])
    : null;
  const killCheckCopy =
    melW && res && mainStarRow && build.loadout.melee.kill
      ? killCheck(melW, build.loadout.melee, res.input, mainStarRow)
      : null;
  const mainName = (w && wd?.names.get(w.id)) || "";
  const secKw = secTraitView.value?.keyword;
  const secStatusName =
    secKw && STATUS_OF_KEYWORD[secKw]
      ? (secTraitView.value?.keywordName ?? "")
      : "";
  const planResult = simView.value?.plan
    ? (JSON.parse(JSON.stringify(simView.value.plan)) as NonNullable<
        SimView["plan"]
      >)
    : null;
  const weaponTabs = [
    {
      id: "main" as const,
      label: t("calc.swap.main@@Main weapon"),
      on: true,
      name: mainName,
    },
    {
      id: "secondary" as const,
      label: t("calc.swap.secondary@@Secondary weapon"),
      on: useSecondary,
      name: secNames.name,
    },
    {
      id: "melee" as const,
      label: t("calc.swap.melee@@Melee weapon"),
      on: useMelee,
      name: meleeNames.name,
    },
  ];

  const buildRows: BuildRow[] = saved.list.map((b) => ({
    id: b.id,
    name: b.name,
    updatedAt: b.updatedAt,
    weapon: (b.build.weaponId && wd?.names.get(b.build.weaponId)) || "",
    mods: b.build.mods.filter((m) => m.code).length,
    armor: b.build.armor.slots.filter((x) => x.id).length,
  }));

  const snapshotName = link.snapshot?.name ?? "";
  const compareOptions = [
    {
      value: COMPARE_CURRENT,
      label: t("calc.cmp.current@@Build on screen"),
    },
    ...(link.snapshot
      ? [
          {
            value: COMPARE_SNAPSHOT,
            label: t("calc.cmp.snapshotOf@@Copy: {{name}}", {
              name: snapshotName,
            }),
          },
        ]
      : []),
    ...saved.list.map((b) => ({ value: b.id, label: b.name })),
  ];
  const compareName =
    compareOptions.find((o) => o.value === link.compare)?.label ?? "";

  const inventoryViews: Record<string, InventoryView> = {};
  const modItems = modCtx.value
    ? new Map(modCtx.value.items.map((x) => [x.code, x]))
    : null;
  const armorItems = armorCtx.value
    ? new Map(armorCtx.value.items.map((x) => [x.id, x]))
    : null;
  const hideNames = new Map(
    (armorCtx.value?.hideItems ?? []).map((x) => [x.id, x.name]),
  );
  for (const x of inventory.list) {
    if (x.kind === "weapon") {
      const weapon = wd?.byId.get(x.weaponId);
      if (weapon && wd)
        inventoryViews[x.id] = {
          name: wd.names.get(weapon.id) ?? weapon.id,
          sub: [
            wd.kinds.get(weapon.id) ?? "",
            calibName(calibCtx.value, x.calib),
          ]
            .filter(Boolean)
            .join(" · "),
          quality: weapon.quality,
          icons: iconNames(icons.value[weapon.id]),
          slot: "weapon",
        };
    } else if (x.kind === "melee") {
      const m = melees.value?.byId.get(x.weaponId);
      const md = melees.value;
      if (m && md)
        inventoryViews[x.id] = {
          name: md.names.get(m.id) ?? m.id,
          sub: md.kinds.get(m.id) ?? "",
          quality: m.quality,
          icons: iconNames(icons.value[m.id]),
          slot: "weapon",
        };
    } else if (x.kind === "mod") {
      const mod = modItems?.get(x.code);
      if (mod && modCtx.value)
        inventoryViews[x.id] = {
          name: mod.name,
          sub: mod.variant,
          quality: coreLevelOf(modCtx.value.data, x.level),
          icons: [mod.icon],
          slot: mod.slot,
        };
    } else if (x.kind === "deviation") {
      const d = deviationCtx.value?.byId.get(x.deviationId);
      const traitNames = x.traits
        .map((id) => deviationCtx.value?.traitById.get(id)?.name)
        .filter(Boolean)
        .join(", ");
      if (d)
        inventoryViews[x.id] = {
          name: d.name,
          sub: traitNames,
          quality: 0,
          icons: d.icons,
          slot: "weapon",
        };
    } else {
      const part = armorItems?.get(x.partId);
      const hide = x.hide ? hideNames.get(x.hide) : undefined;
      if (part)
        inventoryViews[x.id] = {
          name: part.name,
          sub: [part.setName, hide].filter(Boolean).join(" · "),
          quality: part.quality,
          icons: part.icons,
          slot: part.slot,
        };
    }
  }
  const missingItems = buildItems(build).filter(
    (x) => !inInventory(inventory.list, x),
  ).length;

  return (
    // data-stale: the result is being calculated (or failed): its parts dim (`group-data-stale/calc:`)
    <div
      class="group/calc flex flex-col gap-4"
      data-stale={calcBusy.value || calcError.value ? "" : undefined}
    >
      <h1 class="sr-only">{t("calc.heading@@Damage calculator")}</h1>
      {(dataNotice.value || unreadable.value.length > 0) && (
        <DataNotice
          kind={
            unreadable.value.length > 0
              ? "unreadable"
              : (dataNotice.value?.kind ?? "broken")
          }
          notice={dataNotice.value}
          parts={unreadable.value}
        />
      )}
      <BuildBar
        name={buildName}
        saved={!!active.value}
        dirty={dirty.value}
        buildCount={saved.list.length}
        itemCount={inventory.list.length}
        showBuilds={showBuilds}
        showInventory={showInventory}
        showCompare={showCompare}
        showOptimizer={showOptimizer}
        onSave$={saveBuild}
        onSaveAs$={saveAsNew}
        onShare$={shareBuild}
      />

      <div class="grid grid-cols-[minmax(0,1fr)_21rem] items-start gap-4 xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div class="flex min-w-0 flex-col gap-4">
          {/* 1: weapon */}
          <Section step="1" title={t("calc.weapons@@Weapons")}>
            {w && weaponTab.value === "main" && (
              <div q:slot="actions" class="flex items-center gap-1">
                <InventoryButton
                  inInventory={inInventory(
                    inventory.list,
                    weaponItem(w.id, build.tier, build.star, build.calib),
                  )}
                  onAdd$={$(() => {
                    if (!build.weaponId) return;
                    inventory.list = addInventoryItem(
                      inventory.list,
                      weaponItem(
                        build.weaponId,
                        build.tier,
                        build.star,
                        build.calib,
                      ),
                    ).list;
                  })}
                />
                <Button
                  size="sm"
                  look="outline"
                  class="h-7 gap-1.5 px-2.5 text-xs"
                  onClick$={() => (picking.value = true)}
                >
                  <LuReplace class="size-3.5" />
                  {t("calc.changeWeapon@@Change weapon")}
                </Button>
              </div>
            )}
            <div
              role="tablist"
              aria-label={t("calc.weapons@@Weapons")}
              class="mb-3 flex gap-1 border-b"
            >
              {weaponTabs.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  role="tab"
                  aria-selected={weaponTab.value === x.id}
                  class={cn(
                    "focus-visible:ring-ring -mb-px flex items-center gap-2 border-b-2 px-3 py-1.5 text-sm transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                    weaponTab.value === x.id
                      ? "border-primary text-foreground font-medium"
                      : "text-muted-foreground hover:text-foreground border-transparent",
                  )}
                  onClick$={() => (weaponTab.value = x.id)}
                >
                  {x.label}
                  {x.id !== "main" && (
                    <span
                      class={cn(
                        "rounded-full px-1.5 text-[10px] leading-4 font-medium",
                        x.on
                          ? "bg-primary/15 text-primary"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      {x.on
                        ? t("calc.loadout.on@@on")
                        : t("calc.loadout.off@@off")}
                    </span>
                  )}
                  {x.name && (
                    <span class="text-muted-foreground max-w-36 truncate text-xs">
                      {x.name}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {weaponTab.value === "secondary" && (
              <SecondaryPanel
                key="tab-secondary"
                state={build.loadout.secondary}
                weapon={secCopy}
                names={secNames}
                traitView={secTraitView.value}
                features={secFeatures.value}
                inventory={inventory}
                modCtx={modCtx}
                modStatus={modStatus}
                modViews={secModViews}
                sim={simView}
                modWildcards={modWildcards(build, "secMod")}
                onPick$={$(() => {
                  pickingSecondary.value = true;
                })}
              />
            )}
            {weaponTab.value === "secondary" && secW && (
              <div class="mt-3">
                <CalibrationPanel
                  key={`calib-secondary-${secW.id}`}
                  ctx={calibCtx}
                  status={calibStatus}
                  state={build.loadout.secondary.calib}
                  weaponType={Number(secW.weaponType)}
                  slot="secondary"
                  labels={bucketLabels(bucketLabel)}
                  scenario={calibScenario}
                  sim={simView}
                  card={cardBaseOf(
                    secW,
                    build.loadout.secondary.tier,
                    build.loadout.secondary.star,
                    cardAmmoAttack(
                      ammoOf(
                        ammoCtx.value?.data,
                        build.loadout.secondary.ammo,
                        secW,
                      ),
                    ),
                  )}
                />
                <AmmoPanel
                  key={`ammo-secondary-${secW.id}`}
                  ctx={ammoCtx}
                  status={ammoStatus}
                  state={build.loadout.secondary.ammo}
                  gunNo={String(secW.gunNo)}
                  slot="secondary"
                  labels={bucketLabels(bucketLabel)}
                />
              </div>
            )}
            {weaponTab.value === "melee" && (
              <MeleePanel
                key="tab-melee"
                state={build.loadout.melee}
                weapon={meleeCopy}
                names={meleeNames}
                traitView={meleeTraitView.value}
                features={meleeFeatures.value}
                sim={simView}
                inventory={inventory}
                killCheck={killCheckCopy}
                onPick$={$(() => {
                  pickingMelee.value = true;
                })}
              />
            )}
            {weaponTab.value !== "main" ? null : !(w && wd && res) ? (
              <EmptyState
                class="py-6"
                title={t("calc.noWeapon@@No weapon chosen")}
                text={t(
                  "calc.noWeaponHint@@Start with the weapon. Then add mods and armor; the result on the right follows every change.",
                )}
              >
                <span q:slot="icon">
                  <LuCrosshair />
                </span>
                <Button
                  size="sm"
                  class="h-9 gap-2 px-4"
                  onClick$={() => (picking.value = true)}
                >
                  {t("calc.pickWeapon@@Choose a weapon")}
                </Button>
              </EmptyState>
            ) : (
              <div class="flex flex-col gap-3">
                <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
                  <button
                    type="button"
                    class="focus-visible:ring-ring rounded-sm focus-visible:ring-1 focus-visible:outline-hidden"
                    title={t("calc.changeWeapon@@Change weapon")}
                    onClick$={() => (picking.value = true)}
                  >
                    <GameIcon
                      name={iconNames(icons.value[w.id])}
                      alt={wd.names.get(w.id)}
                      class="h-16 w-32"
                      frame={WEAPON_FRAME}
                    >
                      <LuCrosshair class="size-6" />
                    </GameIcon>
                  </button>
                  <div class="flex min-w-0 flex-col gap-1">
                    <span
                      class={cn(
                        "truncate text-lg leading-tight font-semibold tracking-tight",
                        qualityOf(ITEM_QUALITY, w.quality).text,
                      )}
                    >
                      {wd.names.get(w.id)}
                    </span>
                    <span class="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                      {wd.kinds.get(w.id)}
                      {w.trait && (
                        <Badge look="outline" class="px-2 font-medium">
                          {wd.traits.get(w.id) ?? w.trait.code}
                        </Badge>
                      )}
                    </span>
                  </div>
                  <div class="ml-auto flex flex-col items-end gap-1.5">
                    <Segmented
                      key={`main-tier-${w.id}`}
                      label={t("calc.tier@@Tier")}
                      values={mainTierList}
                      value={mainTierShown}
                      onChange$={$((x: number) => {
                        build.tier = x;
                      })}
                    />
                    <Segmented
                      key={`main-star-${w.id}`}
                      label={t("calc.star@@Stars")}
                      values={mainStarList}
                      value={mainStarShown}
                      onChange$={$((x: number) => {
                        build.star = x;
                      })}
                    />
                  </div>
                </div>

                <div class="flex flex-col gap-2">
                  <SectionHeading>
                    {t("calc.basicStats@@Basic stats")}
                  </SectionHeading>
                  <dl class="bg-background/60 grid grid-cols-3 divide-x divide-dashed rounded-md border">
                    <BigStat
                      label={t("calc.damage@@Damage")}
                      value={
                        w.pellets > 1
                          ? `${n0(res.attack)} × ${w.pellets}`
                          : n0(res.attack)
                      }
                    />
                    <BigStat
                      label={t("calc.fireRate@@Fire rate")}
                      value={`${w.rpm} RPM`}
                    />
                    <BigStat
                      label={t("calc.magazine@@Magazine")}
                      value={String(w.magazine)}
                    />
                  </dl>
                  <dl class="grid grid-cols-2 gap-x-6 px-1">
                    <StatRow
                      label={t("calc.critRate@@Crit rate")}
                      value={p1(res.base.critRate)}
                    />
                    <StatRow
                      label={t("calc.reload@@Reload")}
                      value={`${n1(w.reloadSeconds)} s`}
                    />
                    <StatRow
                      label={t("calc.critDmg@@Crit DMG")}
                      value={p1(res.base.critDmg)}
                    />
                    <StatRow
                      label={t("calc.range@@Range")}
                      value={
                        w.falloff
                          ? `${n1(w.falloff.fullRange)} m`
                          : String(w.range)
                      }
                    />
                    <StatRow
                      label={t("calc.weakspotDmg@@Weakspot DMG")}
                      value={p1(res.base.weakspotDmg)}
                    />
                  </dl>
                </div>

                <CalibrationPanel
                  key={`calib-main-${w.id}`}
                  ctx={calibCtx}
                  status={calibStatus}
                  state={build.calib}
                  weaponType={Number(w.weaponType)}
                  slot="main"
                  labels={bucketLabels(bucketLabel)}
                  scenario={calibScenario}
                  sim={simView}
                  card={cardBaseOf(
                    w,
                    build.tier,
                    build.star,
                    cardAmmoAttack(ammoOf(ammoCtx.value?.data, build.ammo, w)),
                  )}
                />

                <AmmoPanel
                  key={`ammo-main-${w.id}`}
                  ctx={ammoCtx}
                  status={ammoStatus}
                  state={build.ammo}
                  gunNo={String(w.gunNo)}
                  slot="main"
                  labels={bucketLabels(bucketLabel)}
                />

                {traitView.value && (
                  <div class="border-t pt-3">
                    <TraitInfo
                      key={`trait-main-${w.id}`}
                      view={traitView.value}
                      features={features.value}
                      sim={simView}
                      modViews={modViews}
                      bonuses={build.bonuses}
                      result={res?.r.keyword ?? null}
                      override={res?.override ?? null}
                      psi={res?.psi ?? 0}
                    />
                  </div>
                )}
              </div>
            )}
            {(useSecondary || useMelee) && (
              <div class="mt-3">
                <SwapPlanPanel
                  plan={build.loadout.plan}
                  hasSecondary={useSecondary}
                  hasMelee={useMelee}
                  hasKill={useKill}
                  main={mainName}
                  secondary={secName}
                  melee={meleeName}
                  status={secStatusName}
                  result={planResult}
                />
              </div>
            )}
          </Section>

          {/* 2 and 3: equipment */}
          <ModPanel
            autoDistance={autoDistance}
            weaponTraits={weaponTraits}
            autoMaxStamina={autoMaxStamina}
            ctx={modCtx}
            status={modStatus}
            build={build}
            inventory={inventory}
            views={modViews}
            sim={simView}
            wildcards={modWildcards(build, "mod")}
          />
          <ArmorPanel
            autoDistance={autoDistance}
            weaponTraits={weaponTraits}
            autoMaxStamina={autoMaxStamina}
            ctx={armorCtx}
            status={armorStatus}
            build={build}
            inventory={inventory}
            result={armorResult}
            sim={simView}
            labels={bucketLabels(bucketLabel)}
            wildcards={activeWildcards(build)}
          />
          <CradlePanel
            autoDistance={autoDistance}
            weaponTraits={weaponTraits}
            autoMaxStamina={autoMaxStamina}
            ctx={cradleCtx}
            status={cradleStatus}
            build={build}
            weaponType={w?.weaponType ?? 0}
            result={cradleResult}
            sim={simView}
            labels={bucketLabels(bucketLabel)}
            wildcards={wildcardCount(build, "cradle")}
          />

          <DeviationPanel
            autoDistance={autoDistance}
            weaponTraits={weaponTraits}
            autoMaxStamina={autoMaxStamina}
            ctx={deviationCtx}
            status={deviationStatus}
            build={build}
            inventory={inventory}
            result={deviationResult}
            psi={res?.psi ?? 0}
            sim={simView}
            labels={bucketLabels(bucketLabel)}
          />

          <FoodPanel
            autoDistance={autoDistance}
            weaponTraits={weaponTraits}
            autoMaxStamina={autoMaxStamina}
            ctx={foodCtx}
            status={foodStatus}
            build={build}
            result={foodResult}
            sim={simView}
            labels={bucketLabels(bucketLabel)}
            wildcards={wildcardCount(build, "food")}
          />

          {/* 4: target */}
          <TargetPanel
            target={build.target}
            summary={targetSummary}
            keywordStatus={keywordStatusText}
            enemies={enemyCtx}
          />

          {/* the combat scenario: shared by the result, the simulation and the optimizer */}
          <ScenarioPanel
            scenario={build.scenario}
            sim={simView}
            autoDistance={autoDistance}
            autoMaxStamina={autoMaxStamina}
            games={gameOptions}
          />

          {/* 5: manual bonuses */}
          <Section
            step="5"
            title={t("calc.bonuses@@Bonuses")}
            hint={t(
              "calc.bonusHint@@Add bonuses the calculator does not know, such as buffs from teammates or special cases. They add to the values of the weapon, the mods, the armor and the cradle.",
            )}
            contentClass="flex flex-col gap-4"
          >
            <div q:slot="actions">
              <Button
                size="sm"
                look="ghost"
                class="text-muted-foreground h-7 gap-1.5 px-2.5 text-xs"
                onClick$={resetBonuses}
              >
                <LuRotateCcw class="size-3.5" />
                {t("calc.reset@@Reset")}
              </Button>
            </div>
            <fieldset class="flex flex-col gap-2">
              <legend class="pb-2 text-xs font-semibold tracking-wide uppercase">
                {t("calc.group.weapon@@Weapon damage")}
              </legend>
              <div class="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-3 gap-y-2.5">
                <NumberField
                  id="b-wd"
                  label={t("calc.weaponDmg@@Weapon DMG")}
                  unit="%"
                  store={build.bonuses}
                  field="weaponDmg"
                />
                <NumberField
                  id="b-cr"
                  label={t("calc.critRateBonus@@Crit rate +")}
                  unit="%"
                  store={build.bonuses}
                  field="critRate"
                />
                <NumberField
                  id="b-cd"
                  label={t("calc.critDmgBonus@@Crit DMG +")}
                  unit="%"
                  store={build.bonuses}
                  field="critDmg"
                />
                <NumberField
                  id="b-ws"
                  label={t("calc.weakspotBonus@@Weakspot DMG +")}
                  unit="%"
                  store={build.bonuses}
                  field="weakspotDmg"
                />
                <NumberField
                  id="b-en"
                  label={t("calc.enemyDmgTarget@@DMG vs this target")}
                  unit="%"
                  store={build.bonuses}
                  field="enemyDmg"
                  hint={t(
                    "calc.enemyTargetHint@@DMG against the target you chose (its class or species) from sources the calculator cannot read. It always counts: it is meant for the target in section 4.",
                  )}
                />
                <NumberField
                  id="b-vu"
                  label={t("calc.vulnerability@@Vulnerability")}
                  unit="%"
                  store={build.bonuses}
                  field="vulnerability"
                />
              </div>
            </fieldset>
            <fieldset class="flex flex-col gap-2">
              <legend class="pb-2 text-xs font-semibold tracking-wide uppercase">
                {t("calc.group.hits@@Hits")}
              </legend>
              <div class="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-3 gap-y-2.5">
                <NumberField
                  id="b-hr"
                  label={t("calc.weakspotHits@@Weakspot hits")}
                  unit="%"
                  store={build.bonuses}
                  field="weakspotHitRate"
                  hint={t(
                    "calc.weakspotHitsHint@@Share of your hits that land on a weakspot.",
                  )}
                />
              </div>
            </fieldset>
            <fieldset class="flex flex-col gap-2">
              <legend class="pb-2 text-xs font-semibold tracking-wide uppercase">
                {t("calc.kw.inputs@@Keyword and status damage")}
              </legend>
              <div class="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-3 gap-y-2.5">
                <NumberField
                  id="b-psi"
                  label={t("calc.kw.psiMore@@More Psi Intensity")}
                  unit=""
                  store={build.bonuses}
                  field="psi"
                  hint={t(
                    "calc.kw.psiHint@@Psi Intensity from your armor ({{armor}}) and from mod effects is added automatically. Enter other sources here (weapon, character, buffs). In total, with percent bonuses, the calculation uses {{total}}.",
                    { armor: psiArmor, total: psiTotal },
                  )}
                />
                <NumberField
                  id="b-st"
                  label={t("calc.kw.statusDmg@@Status DMG")}
                  unit="%"
                  store={build.bonuses}
                  field="statusDmg"
                />
                <NumberField
                  id="b-el"
                  label={t("calc.kw.elementalDmg@@Elemental DMG")}
                  unit="%"
                  store={build.bonuses}
                  field="elementalDmg"
                  hint={t(
                    "calc.kw.elementalHint@@Counts for the element of the weapon's keyword (Burn: Blaze, Power Surge: Shock, Frost Vortex: Frost, Unstable Bomber: Blast).",
                  )}
                />
                <NumberField
                  id="b-kd"
                  label={
                    kwName
                      ? t("calc.kw.keywordDmgOf@@{{name}} DMG", {
                          name: kwName,
                        })
                      : t("calc.kw.keywordDmg@@Keyword DMG")
                  }
                  unit="%"
                  store={build.bonuses}
                  field="keywordDmg"
                />
                <NumberField
                  id="b-tr"
                  label={t("calc.kw.trigger@@Trigger chance per shot")}
                  unit="%"
                  store={build.bonuses}
                  field="trigger"
                  placeholder={triggerPlaceholder}
                  hint={t(
                    "calc.kw.triggerHint@@Leave it empty to use the chance from the game data (shown in grey, if the game data has one).",
                  )}
                />
              </div>
              <p class="text-muted-foreground text-xs">
                {t(
                  "calc.kw.psiLine@@Psi Intensity in the calculation: {{total}} (armor: {{armor}}).",
                  { armor: psiArmor, total: psiTotal },
                )}
              </p>
            </fieldset>
          </Section>
        </div>

        <ResultPanel
          weaponName={(w && wd?.names.get(w.id)) || ""}
          quality={w?.quality ?? 0}
          pellets={w?.pellets ?? 1}
          reloadSeconds={res ? res.r.reloadSeconds : (w?.reloadSeconds ?? 0)}
          numbers={res}
          view={traitView.value}
          other={link.compare ? evalB.value : null}
          simSettings={build.sim}
          sim={simView.value}
          simUnavailable={unreadable.value.includes("keywords")}
          otherSim={link.compare ? (evalB.value?.sim ?? null) : null}
          weakspotDefault={build.bonuses.weakspotHitRate}
          busy={calcBusy}
          progress={calcProgress}
          error={calcError}
          onReplay$={replayMain}
        >
          <div
            q:slot="compare"
            class={cn(
              "flex flex-col gap-1.5 rounded-md border px-2.5 py-2",
              link.compare ? "border-sky-400/40 bg-sky-400/5" : "bg-background",
            )}
          >
            <div class="flex items-center gap-1.5">
              <span class="flex size-5 shrink-0 items-center justify-center rounded-sm bg-sky-400 text-[11px] font-bold text-zinc-950">
                B
              </span>
              <select
                class={cn(fieldClass, "h-7 min-w-0 flex-1 px-1.5 text-xs")}
                aria-label={t("calc.cmp.with@@Compare with build B")}
                value={link.compare ?? ""}
                onChange$={(_, el) => setCompare(el.value)}
              >
                <option value="" selected={!link.compare}>
                  {t("calc.cmp.none@@– no comparison –")}
                </option>
                {compareOptions
                  .filter((o) => o.value !== COMPARE_CURRENT)
                  .map((o) => (
                    <option
                      key={o.value}
                      value={o.value}
                      selected={o.value === link.compare}
                    >
                      {o.label}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                class="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring flex size-7 shrink-0 items-center justify-center rounded-sm focus-visible:ring-1 focus-visible:outline-hidden"
                aria-label={t("calc.cmp.snapshot@@Current build as B")}
                title={t(
                  "calc.cmp.snapshotHint@@Keep a copy of the build on screen as build B. Then change the build and compare.",
                )}
                onClick$={takeSnapshot}
              >
                <LuPin class="size-3.5" />
              </button>
              <button
                type="button"
                class="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring flex size-7 shrink-0 items-center justify-center rounded-sm focus-visible:ring-1 focus-visible:outline-hidden"
                aria-label={t("calc.cmp.details@@Comparison table")}
                title={t("calc.cmp.details@@Comparison table")}
                onClick$={() => (showCompare.value = true)}
              >
                <LuTable2 class="size-3.5" />
              </button>
              {link.compare && (
                <button
                  type="button"
                  data-testid="replay-open-b"
                  class="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring flex size-7 shrink-0 items-center justify-center rounded-sm focus-visible:ring-1 focus-visible:outline-hidden"
                  aria-label={t("calc.cmp.replay@@Replay of build B")}
                  title={t("calc.cmp.replay@@Replay of build B")}
                  onClick$={replayB}
                >
                  <LuPlay class="size-3.5" />
                </button>
              )}
              {link.compare && (
                <button
                  type="button"
                  class="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring flex size-7 shrink-0 items-center justify-center rounded-sm focus-visible:ring-1 focus-visible:outline-hidden"
                  aria-label={t("calc.cmp.stop@@End the comparison")}
                  title={t("calc.cmp.stop@@End the comparison")}
                  onClick$={() => (link.compare = null)}
                >
                  <LuX class="size-3.5" />
                </button>
              )}
            </div>
            <p class="text-muted-foreground text-[11px] leading-snug text-pretty">
              {link.compare
                ? evalB.value || bBusy.value
                  ? t(
                      "calc.cmp.legend@@Differences: this build compared with B ({{name}}). Green is better.",
                      { name: compareName },
                    )
                  : t(
                      "calc.cmp.noWeaponB@@Build B has no weapon: nothing to compare.",
                    )
                : t(
                    "calc.cmp.intro@@Compare: pin this build as B, then change one thing.",
                  )}
            </p>
          </div>
        </ResultPanel>
      </div>

      <WeaponPicker
        show={picking}
        items={weaponOptions}
        owned={ownedWeapons}
        selected={build.weaponId}
        onPick$={choose}
      />
      <WeaponPicker
        show={pickingSecondary}
        items={weaponOptions}
        owned={ownedWeapons}
        selected={build.loadout.secondary.weaponId}
        onPick$={chooseSecondary}
        title={t("calc.loadout.pickSecondary@@Choose a secondary weapon")}
      />
      <WeaponPicker
        show={pickingMelee}
        items={meleeOptions}
        owned={ownedMelee}
        selected={build.loadout.melee.weaponId}
        onPick$={chooseMelee}
        title={t("calc.loadout.pickMelee@@Choose a melee weapon")}
      />
      <BuildsDialog
        show={showBuilds}
        builds={buildRows}
        activeId={link.activeId}
        compare={link.compare}
        message={transferMessage.value}
        onLoad$={loadBuild}
        onRename$={renameSaved}
        onDuplicate$={duplicateSaved}
        onDelete$={deleteSaved}
        onCompare$={setCompare}
        onNew$={newBuild}
        onExport$={exportFile}
        onImport$={importFile}
      />
      <ShareLinkDialog
        show={showShareLink}
        link={shareLink.value}
        copied={shareCopied.value}
        onCopy$={copyShareLink}
      />
      <SharedBuildDialog
        show={showShared}
        info={sharedInfo.value}
        error={sharedError.value}
        onSave$={saveShared}
        onCompare$={compareShared}
        onDiscard$={closeShared}
      />
      <InventoryDialog
        show={showInventory}
        inventory={inventory}
        views={inventoryViews}
        missing={missingItems}
        onAddCurrent$={addCurrentToInventory}
        onQuickAdd$={$(() => {
          showQuickAdd.value = true;
        })}
      />
      <ModQuickAddDialog
        show={showQuickAdd}
        inventory={inventory}
        ctx={modCtx}
      />
      <OptimizerDialog
        show={showOptimizer}
        build={build}
        autoDistance={autoDistance}
        autoMaxStamina={autoMaxStamina}
        games={gameOptions}
        inventory={inventory}
        modCtx={modCtx}
        armorCtx={armorCtx}
        cradleCtx={cradleCtx}
        calibCtx={calibCtx}
        foodCtx={foodCtx}
        stamp={calcStamp}
        lang={gameLang(locale.lang)}
        buildName={buildName.value}
        onApply$={applyOptimized}
        onCompare$={compareOptimized}
        onSave$={saveOptimized}
      />
      <ReplayDialog request={replayRequest} />
      <CompareDialog
        show={showCompare}
        options={compareOptions}
        selA={compareA}
        selB={link.compare ?? ""}
        onSelectB$={setCompare}
        a={evalA.value}
        b={link.compare ? evalB.value : null}
        onSnapshot$={takeSnapshot}
      />
    </div>
  );
});
