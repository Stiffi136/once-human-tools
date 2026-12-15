/**
 * The dialog "Optimize build": the settings of the build optimizer (mode, preparation, the damage
 * over time after the burst, cradle, assumptions, the axes of phase 2 to optimize too, source of the
 * items with limits, pins, a set rule, time limit), the run with its progress, and the best builds
 * with the difference to the current build, the changed slots (with the icons of the calculator),
 * why they win, and the buttons to take one over, compare it as B or save it.
 * The search is lib/optimizer.ts; the ratings run in the workers of opt-client.ts.
 *
 * The combat scenario of a search is the dialog's own (ScenarioEditor, a copy of the build's when
 * the dialog opens): a change counts only for the next search, so scenarios can be compared
 * without changing the build. "Use in the build" copies it to the build; a result keeps the
 * scenario it was rated with, and "Take over" (compare, save) takes it along.
 */
import {
  $,
  component$,
  noSerialize,
  useSignal,
  useStore,
  useTask$,
  type NoSerialize,
  type QRL,
  type Signal,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import {
  LuAlertTriangle,
  LuArrowDownToLine,
  LuCheck,
  LuCupSoda,
  LuLayers,
  LuLoader2,
  LuPin,
  LuPuzzle,
  LuRuler,
  LuShirt,
  LuUtensils,
  LuPlay,
  LuRotateCcw,
  LuSave,
  LuScale,
  LuSquare,
  LuWand2,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import { ARMOR_SLOTS, type ArmorSlot } from "../../lib/armor";
import {
  cloneBuild,
  MAX_MOD_LEVEL,
  type BuildData,
  type InventoryItem,
} from "../../lib/builds";
import { MOD_SLOTS, type ModSlot } from "../../lib/mods";
import {
  calibFromInventory,
  MAX_BURST_TAIL,
  OPT_BUDGETS,
  OPT_CATEGORIES,
  findWildcards,
  rankCheck,
  restoreOptSettings,
  searchBuilds,
  WILDCARD_TOLERANCE,
  type Genome,
  type OptAxis,
  type OptGene,
  type OptGeneKind,
  type OptSettings,
  type RankCheck,
  type SearchProgress,
  type SearchResult,
  type WildcardResult,
} from "../../lib/optimizer";
import type { SourceSplit } from "../../lib/simulation";
import { Dialog } from "../common/dialog";
import { Hint } from "../common/hint";
import { DATA_REF_CLASS } from "../common/semantic-colors";
import { GameIcon } from "../game-icon/game-icon";
import { Button, Switch } from "../ui";
import type { ArmorContext } from "./armor-view";
import type { CalibContext } from "./calibration-view";
import type { CradleContext } from "./cradle-view";
import type { FoodContext } from "./food-view";
import { applyWildcards, partKey } from "./optimizer-axes";
import { WildcardBadge } from "./wildcard-badge";
import { optLabels, type ItemLabel } from "./optimizer-labels";
import type { EffectiveValues } from "./build-calc";
import { fieldClass } from "./effect-controls";
import type { ModContext } from "./mod-view";
import { OptPool, poolSize } from "./opt-client";
import {
  copyScenario,
  sameScenario,
  ScenarioEditor,
  SCENARIO_SECTION_ID,
} from "./scenario-panel";
import type { GameScenarioOption } from "./deviation-view";
import {
  defaultScenarioState,
  isAutoDistance,
  scenarioOf,
  type ScenarioState,
} from "../../lib/scenario";
import type { OptDetail, OptSpaceInfo } from "./optimizer-engine";

/** localStorage key of the optimizer's settings. */
export const OPT_STORAGE_KEY = "oh-optimizer-v1";

/** Mod icons are white silhouettes: the colour of the mod panel. */
const MOD_TINT = "var(--color-primary)";

interface ChangeView {
  /** Gene key ("mod:helmet"; "cradle": the overrides as one change). */
  key: string;
  slot: string;
  kind: OptGeneKind;
  from: ItemLabel;
  to: ItemLabel;
  /** The cradle: the overrides that leave and the ones that come (the order of the slots does not count). */
  fromList?: ItemLabel[];
  toList?: ItemLabel[];
  /** Share of the score that the change brings (the score with the current item in this slot instead). */
  share: number;
}

interface ResultView {
  rank: number;
  score: number;
  dps: number;
  total: number;
  seconds: number;
  /** Rating "kill": the second of the kill (null: not killed within 600 s). */
  killAt: number | null;
  /** Burst: the damage over time after the last shot (null: not counted). */
  tail: number | null;
  delta: number;
  /** Fraction (0.1 = +10 %). */
  deltaPct: number;
  variants: number;
  /** The lead over the current build depends on assumptions (they count, and without them it is gone or halved). */
  depends: boolean;
  /** Difference without the assumptions (null: they do not count). */
  deltaNoAssumptions: number | null;
  assumed: number;
  changes: ChangeView[];
  values: { key: string; from: number; to: number }[];
  split: { key: keyof SourceSplit; from: number; to: number }[];
  build: BuildData;
  /** Slots whose item differs from result #1, with the item here ("Mod: Helmet: Fortune's Favor"). */
  diff: string[];
  /** The places where the choice makes no difference ("any"), as the build to take over marks them. */
  wildcards: WildcardView[];
}

/** A wildcard of a result: a place where any item gives the same score (lib/optimizer.ts findWildcards). */
interface WildcardView {
  /** Place key of the mark ("mod:helmet", "cradle:5", see lib/wildcards.ts). */
  key: string;
  slot: string;
  kind: OptGeneKind;
  /** The item that stays there (empty: a placeholder). */
  item: ItemLabel;
  /** Armor: only the set counts, its name. */
  setName: string;
}

interface RunInfo {
  current: number;
  currentDps: number;
  currentSeconds: number;
  /** Rating "kill": the second of the current build's kill (null: not killed). */
  currentKill: number | null;
  mode: OptSettings["mode"];
  rank: RankCheck;
  result: Omit<SearchResult, "ranked">;
  workers: number;
  ms: number;
  options: number[];
  before: number[];
  /** The kind of every gene. */
  kinds: OptGeneKind[];
  /** The build (JSON) the results belong to. */
  base: string;
  assumptions: boolean;
  cradle: boolean;
  /** The source of the items per category (as searched). */
  itemSource: OptSettings["itemSource"];
  /** The scenario of the search (the ratings and the current build), as typed. */
  scenario: ScenarioState;
  /** Its distance when the field was empty (the full-damage range of the guns), in m. */
  autoDistance: number;
  /** Its max stamina when the field was empty (the build's, see buildMaxStamina). */
  autoMaxStamina: number;
  /** Builds that the wildcard check rated (full simulation). */
  wildRated: number;
  /** Results whose wildcard check was cut (time limit or stop): they show none. */
  wildCut: number;
}

export interface OptimizerDialogProps {
  show: Signal<boolean>;
  /** The build on screen (a store). */
  build: BuildData;
  /** The automatic distance of the build's guns (an empty distance of the scenario), in m. */
  autoDistance: Signal<number>;
  /** The automatic max stamina of the build (an empty max stamina of the scenario). */
  autoMaxStamina: Signal<number>;
  /** The game scenarios of the data (the select of the scenario; empty: not loaded). */
  games?: Signal<GameScenarioOption[]>;
  inventory: { list: InventoryItem[] };
  modCtx: Signal<NoSerialize<ModContext>>;
  armorCtx: Signal<NoSerialize<ArmorContext>>;
  /** Contexts of the cradle, the calibrations and the food (names and icons of the results). */
  cradleCtx: Signal<NoSerialize<CradleContext>>;
  calibCtx: Signal<NoSerialize<CalibContext>>;
  foodCtx: Signal<NoSerialize<FoodContext>>;
  /** Version of the game data (see calc-client.ts initCalc) and the game language. */
  stamp: Signal<string>;
  lang: string;
  /** Name of the build on screen (for the names of saved results). */
  buildName: string;
  onApply$: QRL<(b: BuildData) => void>;
  onCompare$: QRL<(b: BuildData, name: string) => void>;
  onSave$: QRL<(b: BuildData, name: string) => void>;
}

const EFF_KEYS: (keyof EffectiveValues)[] = [
  "weaponDmg",
  "critRate",
  "critDmg",
  "weakspotDmg",
  "statusDmg",
  "elementalDmg",
  "keywordDmg",
  "psi",
  "attack",
  "fireRate",
  "magazinePct",
  "enemyDmg",
  "vulnerability",
  "finalDmg",
  "vsStatusDmg",
];
const ABSOLUTE = new Set(["psi", "attack"]);
const SPLIT_KEYS: (keyof SourceSplit)[] = [
  "weapon",
  "keyword",
  "dot",
  "extra",
  "tree",
  "deviation",
  "skill",
];

export const OptimizerDialog = component$<OptimizerDialogProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const settings = useStore<OptSettings>(restoreOptSettings(null));
  // the scenario of the search: a copy of the build's when the dialog opens
  const scenario = useStore<ScenarioState>(defaultScenarioState());
  const loaded = useSignal(false);
  const status = useSignal<"idle" | "loading" | "running" | "done" | "error">(
    "idle",
  );
  const error = useSignal("");
  const progress = useSignal<SearchProgress | null>(null);
  const started = useSignal(0);
  const now = useSignal(0);
  const info = useSignal<RunInfo | null>(null);
  const results = useSignal<ResultView[]>([]);
  const pool = useSignal<NoSerialize<OptPool>>();
  const stop = useSignal(false);
  const savedMsg = useSignal("");

  // the settings of the last visit; the workers end when the dialog closes (their game data is large)
  useTask$(({ track }) => {
    const open = track(() => props.show.value);
    if (typeof window === "undefined") return;
    if (open) copyScenario(scenario, props.build.scenario);
    if (open && !loaded.value) {
      try {
        Object.assign(
          settings,
          restoreOptSettings(
            JSON.parse(localStorage.getItem(OPT_STORAGE_KEY) ?? "null"),
          ),
        );
      } catch {
        /* broken settings: the defaults */
      }
      loaded.value = true;
    }
    // the rating "kill" needs an enemy of the game data in the build's target
    if (open && settings.mode === "kill" && !props.build.target.enemy)
      settings.mode = "sustained";
    if (!open) {
      stop.value = true;
      pool.value?.dispose();
      pool.value = undefined;
      if (status.value === "running" || status.value === "loading")
        status.value = "idle";
    }
  });

  const slotNames: Record<string, string> = {
    weapon: t("calc.mod.slot.weapon@@Weapon"),
    helmet: t("calc.mod.slot.helmet@@Helmet"),
    mask: t("calc.mod.slot.mask@@Mask"),
    top: t("calc.mod.slot.top@@Top"),
    gloves: t("calc.mod.slot.gloves@@Gloves"),
    bottoms: t("calc.mod.slot.bottoms@@Bottoms"),
    shoes: t("calc.mod.slot.shoes@@Shoes"),
  };
  const effLabel: Record<string, string> = {
    weaponDmg: t("calc.weaponDmg@@Weapon DMG"),
    critRate: t("calc.critRate@@Crit rate"),
    critDmg: t("calc.critDmg@@Crit DMG"),
    weakspotDmg: t("calc.weakspotDmg@@Weakspot DMG"),
    statusDmg: t("calc.kw.statusDmg@@Status DMG"),
    elementalDmg: t("opt.eff.elementalDmg@@Elemental DMG"),
    keywordDmg: t("opt.eff.keywordDmg@@Keyword DMG"),
    psi: t("calc.kw.psi@@Psi Intensity"),
    attack: t("opt.eff.attack@@Attack per bullet"),
    fireRate: t("calc.fireRate@@Fire rate"),
    magazinePct: t("calc.magazine@@Magazine"),
    enemyDmg: t("calc.enemyDmg@@DMG vs enemy type"),
    vulnerability: t("calc.vulnerability@@Vulnerability"),
    finalDmg: t("calc.bucket.finalDmg@@Final DMG"),
    vsStatusDmg: t("opt.eff.vsStatus@@DMG vs the target's status"),
  };
  const splitLabel: Record<string, string> = {
    weapon: t("calc.weapon@@Weapon"),
    keyword: t("calc.keyword@@Keyword"),
    dot: t("calc.sim.dot@@Damage over time"),
    extra: t("calc.sim.extra@@Extra triggers"),
    tree: t("calc.sim.tree@@Effect hits"),
    deviation: t("calc.sim.deviation@@Combat deviation"),
    skill: t("calc.sim.skill@@Deviation skills"),
  };
  const phaseLabel: Record<SearchProgress["phase"], string> = {
    check: t("opt.phase.check@@Rank check"),
    seeds: t("opt.phase.seeds@@Starts (set combinations)"),
    search: t("opt.phase.search@@Local search"),
    final: t("opt.phase.final@@Full simulation of the best builds"),
    polish: t("opt.phase.polish@@Fine tuning with the full simulation"),
    wildcards: t(
      "opt.phase.wildcards@@Checking the slots that make no difference (wildcards)",
    ),
  };
  const levelLabel: Record<string, string> = {
    fast: t("opt.level.fast@@average model"),
    short: t("opt.level.short@@short simulation"),
    sim: t("opt.level.sim@@simulation"),
    final: t("opt.level.final@@simulation"),
  };

  const save = $(() => {
    try {
      localStorage.setItem(OPT_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      /* storage full or blocked: the settings stay for this visit */
    }
  });

  const run = $(async () => {
    const t = inlineTranslate();
    const s = restoreOptSettings(JSON.parse(JSON.stringify(settings)));
    await save();
    const base = cloneBuild(props.build);
    // the dialog's scenario: the ratings, the current build and the results use it
    const runScenario: ScenarioState = { ...scenario };
    base.scenario = { ...runScenario };
    const runAuto = props.autoDistance.value;
    const runMaxStamina = props.autoMaxStamina.value;
    error.value = "";
    savedMsg.value = "";
    if (!base.weaponId) {
      error.value = t(
        "opt.noWeapon@@Choose a weapon first: the optimizer keeps it and finds its mods and armor.",
      );
      status.value = "error";
      return;
    }
    stop.value = false;
    status.value = "loading";
    progress.value = null;
    started.value = performance.now();
    now.value = started.value;
    const timer = setInterval(() => (now.value = performance.now()), 250);
    let p: OptPool | undefined = pool.value;
    if (!p) {
      p = new OptPool();
      pool.value = noSerialize(p);
    }
    try {
      p.init(props.stamp.value, props.lang);
      const inventory = JSON.parse(
        JSON.stringify(props.inventory.list),
      ) as InventoryItem[];
      const space: OptSpaceInfo = await p.setup(base, s, inventory);
      status.value = "running";
      progress.value = {
        phase: "check",
        evaluated: 0,
        restart: 0,
        restarts: 0,
        best: 0,
        elapsedMs: 0,
      };
      const rank = await rankCheck(space, p, {
        mode: s.mode,
        setMin: s.setMin,
      });
      const deadline = started.value + s.budget * 1000;
      const r = await searchBuilds(space, p, {
        coarse: rank.chosen,
        setMin: s.setMin,
        deadline,
        stop: () => stop.value,
        onProgress: (x) =>
          (progress.value = {
            ...x,
            evaluated: x.evaluated + rank.samples * 2,
          }),
      });
      // the wildcards: the places of each result where the choice makes no difference, the best result
      // first (each check rates its lists at once: the workers share them); a time limit of its own,
      // half the search's (at least 5 s): a result whose check is cut shows none
      const wildDeadline = performance.now() + Math.max(5000, s.budget * 500);
      const wilds: WildcardResult[] = [];
      for (const [k, x] of r.ranked.entries()) {
        progress.value = {
          phase: "wildcards",
          evaluated: progress.value?.evaluated ?? 0,
          restart: k,
          restarts: r.ranked.length,
          best: r.ranked[0]?.final ?? 0,
          elapsedMs: performance.now() - started.value,
        };
        wilds.push(
          await findWildcards(space, p, x.genome, x.final, {
            setMin: s.setMin,
            stop: () => stop.value,
            deadline: wildDeadline,
          }),
        );
      }
      // the details: the current build and the results (with their wildcards); the share of every changed slot
      const cur = space.genes.map(() => -1);
      const [cd, ...ds0] = await Promise.all(
        [cur, ...wilds.map((x) => x.genome)].map((g) => p!.detail(g)),
      );
      const foodData = props.foodCtx.value?.data;
      // the hide of a part is a gene of its own when the hides are optimized
      const hideGenes = new Set(
        space.genes.filter((x) => x.kind === "hide").map((x) => x.slot),
      );
      const armorData = props.armorCtx.value?.data;
      const keyGear = (id: string) => !!armorData?.partById.get(id)?.key;
      // the builds to take over: a wildcard keeps the item of the build on screen and is marked
      const takeOver = ds0.map((d, k) =>
        applyWildcards(
          d.build,
          base,
          space.genes,
          wilds[k].wildcards,
          foodData,
          hideGenes,
          keyGear,
        ),
      );
      // results that are the same build after their wildcards: one result (the others are its variants)
      const firstOf = new Map<string, number>();
      const keepIdx: number[] = [];
      const extra = new Map<number, number>();
      takeOver.forEach((b, k) => {
        const key = JSON.stringify(b);
        const at = firstOf.get(key);
        if (at === undefined) {
          firstOf.set(key, k);
          keepIdx.push(k);
        } else extra.set(at, (extra.get(at) ?? 0) + 1 + r.ranked[k].variants);
      });
      const ranked = keepIdx.map((k) => ({
        ...r.ranked[k],
        genome: wilds[k].genome,
        variants: r.ranked[k].variants + (extra.get(k) ?? 0),
      }));
      const ds = keepIdx.map((k) => ({ ...ds0[k], build: takeOver[k] }));
      const wildGenes = keepIdx.map(
        (k) => new Set(wilds[k].wildcards.map((w) => w.gene)),
      );
      const keyOf = (b: BuildData, gene: OptGene) =>
        partKey(b, gene, foodData, !hideGenes.has(gene.slot));
      // the order of the cradle slots does not count: the overrides are one set
      const cradleSet = (b: BuildData) =>
        [...new Set(b.cradle.slots.filter((x): x is string => !!x))].sort();
      const cradleGenes = space.genes
        .map((gene, i) => (gene.kind === "cradle" ? i : -1))
        .filter((i) => i >= 0);
      /** The changed genes of a result, the cradle as one change (its genes together); not its wildcards. */
      const changed = (genome: Genome, b: BuildData, wild: Set<number>) => {
        const out: { gene: OptGene; genes: number[] }[] = [];
        space.genes.forEach((gene, i) => {
          if (gene.kind === "cradle" || genome[i] === -1 || wild.has(i)) return;
          if (keyOf(base, gene) !== keyOf(b, gene))
            out.push({ gene, genes: [i] });
        });
        const cg = cradleGenes.filter((i) => genome[i] !== -1 && !wild.has(i));
        if (cg.length && cradleSet(base).join() !== cradleSet(b).join())
          out.push({ gene: space.genes[cg[0]], genes: cg });
        return out;
      };
      const loo: Genome[] = [];
      ranked.forEach((x, k) => {
        for (const { genes } of changed(x.genome, ds[k].build, wildGenes[k])) {
          const g = [...x.genome];
          for (const i of genes) g[i] = -1;
          loo.push(g);
        }
      });
      const looScores = await p.score(loo, "final");
      const labels = optLabels(
        {
          mods: props.modCtx.value,
          armor: props.armorCtx.value,
          cradle: props.cradleCtx.value,
          calib: props.calibCtx.value,
          food: props.foodCtx.value,
        },
        {
          empty: t("opt.empty@@empty"),
          none: t("opt.none@@none"),
          level: (n: number) => t("calc.mod.levelTag@@Lv {{n}}", { n: n }),
          attack: (v: string) =>
            t("opt.calibAttack@@Attack +{{value}} %", { value: v }),
          pct: (v: number) => `${Math.round(v * 1000) / 10} %`,
        },
      );
      const slotOf: Record<string, string> = {
        weapon: t("calc.mod.slot.weapon@@Weapon"),
        helmet: t("calc.mod.slot.helmet@@Helmet"),
        mask: t("calc.mod.slot.mask@@Mask"),
        top: t("calc.mod.slot.top@@Top"),
        gloves: t("calc.mod.slot.gloves@@Gloves"),
        bottoms: t("calc.mod.slot.bottoms@@Bottoms"),
        shoes: t("calc.mod.slot.shoes@@Shoes"),
      };
      const slotName = (gene: Pick<OptGene, "kind" | "slot">) => {
        const name = slotOf[gene.slot] ?? gene.slot;
        switch (gene.kind) {
          case "mod":
            return t("opt.slot.mod@@Mod: {{name}}", { name: name });
          case "armor":
            return t("opt.slot.armor@@Armor: {{name}}", { name: name });
          case "hide":
            return t("opt.slot.hide@@Hide: {{name}}", { name: name });
          case "cradle":
            return t("opt.slot.cradle@@Cradle override");
          case "calib":
            return gene.slot === "main"
              ? t("opt.slot.calibMain@@Calibration: main weapon")
              : t("opt.slot.calibSecondary@@Calibration: secondary weapon");
          case "food":
            return gene.slot.startsWith("drink")
              ? t("opt.slot.drink@@Drink")
              : t("opt.slot.food@@Food");
          case "secMod":
            return t("opt.slot.secMod@@Mod: secondary weapon");
        }
      };
      let at = 0;
      const setNames = props.armorCtx.value?.setNames;
      const views: ResultView[] = ranked.map((x, k) => {
        const d: OptDetail = ds[k];
        const wildcards = Object.entries(d.build.wildcards).map(
          ([key, m]): WildcardView => {
            const [kind, ...rest] = key.split(":");
            const place = { kind: kind as OptGeneKind, slot: rest.join(":") };
            return {
              key,
              slot: slotName(place),
              kind: place.kind,
              item: labels(d.build, place),
              setName: m.set ? (setNames?.get(m.set) ?? String(m.set)) : "",
            };
          },
        );
        const ch = changed(x.genome, d.build, wildGenes[k]).map(
          ({ gene }): ChangeView => {
            const share =
              d.score > 0 ? (d.score - looScores[at++]) / d.score : 0;
            if (gene.kind === "cradle") {
              // the overrides that leave and the ones that come
              const before = cradleSet(base);
              const after = cradleSet(d.build);
              const list = (b: BuildData, ids: string[]) =>
                ids.map((id) =>
                  labels(b, {
                    kind: "cradle",
                    slot: String(b.cradle.slots.indexOf(id)),
                  }),
                );
              const fromList = list(
                base,
                before.filter((id) => !after.includes(id)),
              );
              const toList = list(
                d.build,
                after.filter((id) => !before.includes(id)),
              );
              return {
                key: "cradle",
                slot: slotName(gene),
                kind: gene.kind,
                from:
                  fromList[0] ?? labels(base, { kind: "cradle", slot: "-1" }),
                to:
                  toList[0] ?? labels(d.build, { kind: "cradle", slot: "-1" }),
                fromList,
                toList,
                share,
              };
            }
            return {
              key: gene.key,
              slot: slotName(gene),
              kind: gene.kind,
              from: labels(base, gene),
              to: labels(d.build, gene),
              share,
            };
          },
        );
        const lead = d.score - cd.score;
        const leadOff =
          d.scoreNoAssumptions !== null && cd.scoreNoAssumptions !== null
            ? d.scoreNoAssumptions - cd.scoreNoAssumptions
            : null;
        return {
          rank: k + 1,
          score: d.score,
          dps: d.dps,
          total: d.total,
          seconds: d.seconds,
          killAt: d.killAt ?? null,
          tail: d.tail,
          delta: lead,
          deltaPct: cd.score > 0 ? lead / cd.score : 0,
          variants: x.variants,
          depends:
            s.assumptions &&
            lead > 0 &&
            leadOff !== null &&
            (leadOff <= 0 || leadOff < lead * 0.5),
          deltaNoAssumptions: leadOff,
          assumed: d.assumed,
          changes: ch,
          values: EFF_KEYS.map((key) => ({
            key,
            from: cd.eff[key],
            to: d.eff[key],
          })).filter((v) => Math.abs(v.to - v.from) > 1e-9),
          split: SPLIT_KEYS.map((key) => ({
            key,
            from: cd.split[key],
            to: d.split[key],
          }))
            .filter((v) => Math.abs(v.to - v.from) > 1e-6)
            .sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from)),
          build: d.build,
          diff: [],
          wildcards,
        };
      });
      // what the other results do differently from #1
      const first = ds[0]?.build;
      if (first)
        views.forEach((v, k) => {
          if (k === 0) return;
          const b2 = ds[k].build;
          space.genes.forEach((gene, i) => {
            if (
              gene.kind !== "cradle" &&
              !wildGenes[0].has(i) &&
              !wildGenes[k].has(i) &&
              keyOf(b2, gene) !== keyOf(first, gene)
            )
              v.diff.push(`${slotName(gene)}: ${labels(b2, gene).name}`);
          });
          if (
            cradleGenes.length &&
            cradleSet(b2).join() !== cradleSet(first).join()
          )
            v.diff.push(
              `${slotName(space.genes[cradleGenes[0]])}: ${cradleSet(b2)
                .filter((id) => !cradleSet(first).includes(id))
                .map(
                  (id) =>
                    labels(b2, {
                      kind: "cradle",
                      slot: String(b2.cradle.slots.indexOf(id)),
                    }).name,
                )
                .join(", ")}`,
            );
        });
      results.value = views;
      const rest: Omit<SearchResult, "ranked"> = {
        evaluated: r.evaluated,
        ended: r.ended,
        finalRho: r.finalRho,
        elapsedMs: r.elapsedMs,
      };
      info.value = {
        current: cd.score,
        currentDps: cd.dps,
        currentSeconds: cd.seconds,
        currentKill: cd.killAt ?? null,
        mode: s.mode,
        rank,
        result: rest,
        workers: p.size,
        ms: performance.now() - started.value,
        options: space.genes.map((g) => g.size),
        before: space.before,
        kinds: space.genes.map((g) => g.kind),
        base: JSON.stringify(base),
        assumptions: s.assumptions,
        cradle: s.cradle,
        itemSource: { ...s.itemSource },
        scenario: runScenario,
        autoDistance: runAuto,
        autoMaxStamina: runMaxStamina,
        wildRated: wilds.reduce((n, w) => n + w.rated, 0),
        wildCut: wilds.filter((w) => w.cut).length,
      };
      status.value = "done";
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m === "the optimizer was closed") return;
      error.value =
        m === "set-rule"
          ? t(
              "opt.setRuleImpossible@@The set rule cannot be met: the set has too few parts in the slots that are not pinned.",
            )
          : m === "no-weapon"
            ? t(
                "opt.noWeapon@@Choose a weapon first: the optimizer keeps it and finds its mods and armor.",
              )
            : t("opt.failed@@The optimizer stopped with an error: {{m}}", {
                m: m,
              });
      status.value = "error";
    } finally {
      clearInterval(timer);
    }
  });

  const running = status.value === "loading" || status.value === "running";
  const pg = progress.value;
  const elapsed = running ? Math.max(0, now.value - started.value) / 1000 : 0;
  const budget = settings.budget;
  const inf = info.value;
  const current = cloneBuild(props.build);
  current.scenario = { ...scenario };
  const outdated = !!inf && inf.base !== JSON.stringify(current);
  const burst = inf?.mode === "burst";
  // the rating "kill": the time to kill the build's enemy (the score is its HP per second)
  const killMode = inf?.mode === "kill";
  const hasEnemy = !!props.build.target.enemy;
  const curKill =
    inf && inf.currentKill !== null
      ? fn(inf.currentKill, { maximumFractionDigits: 1 })
      : "";
  const scoreText = (x: number) => fn(Math.round(x));
  const pct = (x: number, digits = 1) =>
    `${x >= 0 ? "+" : "−"}${fn(Math.abs(x * 100), { maximumFractionDigits: digits })} %`;
  const effText = (key: string, v: number) =>
    ABSOLUTE.has(key)
      ? fn(Math.round(v))
      : `${fn(v * 100, { maximumFractionDigits: 1 })} %`;
  const sets = [...(props.armorCtx.value?.data.sets ?? [])]
    .map((x) => ({
      id: x.id,
      name: props.armorCtx.value?.setNames.get(x.id) ?? String(x.id),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const ownMods = props.inventory.list.filter((x) => x.kind === "mod").length;
  const ownArmor = props.inventory.list.filter(
    (x) => x.kind === "armor",
  ).length;
  const ownGuns = props.inventory.list.filter(
    (x) =>
      x.kind === "weapon" &&
      (x.weaponId === props.build.weaponId ||
        x.weaponId === props.build.loadout.secondary.weaponId),
  ).length;
  const tailSecs = settings.burstTail;
  const rollPct = Math.round(settings.caps.calibRoll * 100);
  const hasSecondary =
    props.build.loadout.secondary.use &&
    !!props.build.loadout.secondary.weaponId;
  const axisOn = (a: OptAxis) => settings.axes[a];
  const modsBest = settings.itemSource.mods === "best";
  const armorBest = settings.itemSource.armor === "best";
  const inventoryAny = !modsBest || !armorBest;
  /** The calibrations come from the copies of the gun (every category is "inventory"). */
  const calibInv = calibFromInventory(settings.itemSource);
  /** The icon of an item as in the calculator's panels (a line glyph or letters while it is missing). */
  const itemIcon = (l: ItemLabel, key: string, kind: OptGeneKind) => {
    const drink = key.includes(":food:drink:");
    if (l.empty)
      return (
        <span class="inline-block size-6 rounded-full border border-dashed border-zinc-600" />
      );
    const icons = [...l.icons];
    const round = l.round;
    const letters = l.initials;
    const glyph = "size-3.5";
    return (
      <GameIcon
        key={key}
        name={icons}
        class={cn("size-6", round && "overflow-hidden rounded-full")}
        tint={l.tint ? MOD_TINT : undefined}
      >
        {round ? (
          <span class="text-foreground/80 text-[0.5625rem] leading-none font-semibold">
            {letters}
          </span>
        ) : kind === "mod" || kind === "secMod" ? (
          <LuPuzzle class={glyph} />
        ) : kind === "armor" ? (
          <LuShirt class={glyph} />
        ) : kind === "hide" ? (
          <LuLayers class={glyph} />
        ) : kind === "calib" ? (
          <LuRuler class={glyph} />
        ) : kind === "food" && !drink ? (
          <LuUtensils class={glyph} />
        ) : (
          <LuCupSoda class={glyph} />
        )}
      </GameIcon>
    );
  };
  const sectionTitle =
    "text-muted-foreground mb-1.5 text-[11px] font-medium tracking-wide uppercase";
  const optionBtn = (on: boolean) =>
    cn(
      "focus-visible:ring-ring h-7 rounded-sm px-2.5 text-xs font-medium transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
      on
        ? "bg-primary text-primary-foreground"
        : "text-muted-foreground hover:bg-accent hover:text-foreground",
    );
  const workers = poolSize();
  const restartI = pg?.restart ?? 0;
  const restartN = pg?.restarts ?? 0;
  const ratedNow = fn(pg?.evaluated ?? 0);
  const curSecs = inf
    ? fn(inf.currentSeconds, { maximumFractionDigits: 1 })
    : "";
  const ev = inf?.result.evaluated;
  const ratedAll =
    inf && ev
      ? fn(ev.fast + ev.short + ev.sim + ev.final + inf.rank.samples * 2)
      : "";
  const runSecs = inf ? fn(inf.ms / 1000, { maximumFractionDigits: 1 }) : "";
  const wildRatedText = fn(inf?.wildRated ?? 0);
  const wildCutN = inf?.wildCut ?? 0;
  const workersUsed = inf?.workers ?? 0;
  const coarseName = inf ? levelLabel[inf.rank.chosen] : "";
  const coarseCount =
    inf && ev
      ? fn(ev[inf.rank.chosen === "final" ? "sim" : inf.rank.chosen])
      : "";
  const finalCount = fn(ev?.final ?? 0);
  const rankN = inf?.rank.samples ?? 0;
  const rhoFast = inf ? fn(inf.rank.fast, { maximumFractionDigits: 2 }) : "";
  const rhoFastMin = inf
    ? fn(inf.rank.fastMin, { maximumFractionDigits: 2 })
    : "";
  const rhoShort =
    inf?.rank.short != null
      ? fn(inf.rank.short, { maximumFractionDigits: 2 })
      : "";
  const rhoShortMin =
    inf?.rank.shortMin != null
      ? fn(inf.rank.shortMin, { maximumFractionDigits: 2 })
      : "";
  const rhoFinal =
    inf?.result.finalRho != null
      ? fn(inf.result.finalRho, { maximumFractionDigits: 2 })
      : "";
  const kindLabel: Record<OptGeneKind, string> = {
    mod: t("opt.mods@@Mods"),
    armor: t("opt.armor@@Armor"),
    hide: t("opt.axis.hides@@Hides"),
    cradle: t("opt.axis.cradle@@Cradle overrides"),
    calib: t("opt.axis.calib@@Calibrations"),
    food: t("opt.axis.food@@Food and drinks"),
    secMod: t("opt.axis.secMod@@Mod of the secondary weapon"),
  };
  const kindOrder = Object.keys(kindLabel) as OptGeneKind[];
  const optionList = inf
    ? kindOrder
        .map((k) => {
          const list = inf.options
            .map((n, i) => ({ n, b: inf.before[i], k: inf.kinds[i] }))
            .filter((x) => x.k === k)
            .map((x) => (x.n === x.b ? String(x.n) : `${x.n}/${x.b}`));
          return list.length ? `${kindLabel[k]} ${list.join(" · ")}` : "";
        })
        .filter(Boolean)
        .join("; ")
    : "";
  const rhoByKind = inf
    ? kindOrder
        .filter((k) => inf.rank.byKind[k])
        .map((k) => {
          const x = inf.rank.byKind[k]!;
          const f = fn(x.fast, { maximumFractionDigits: 2 });
          const fm = fn(x.fastMin, { maximumFractionDigits: 2 });
          const sh =
            x.short !== null
              ? ` / ${fn(x.short, { maximumFractionDigits: 2 })}`
              : "";
          return `${kindLabel[k]} ${f} (${fm})${sh}`;
        })
        .join(" · ")
    : "";
  const prepOn = settings.prep;
  const cradleOn = settings.cradle;
  const assumptionsOn = settings.assumptions;
  // the scenario of the dialog against the build's
  const ownScenario = !sameScenario(scenario, props.build.scenario);
  // the scenario of the last search, for its results
  const rsc = inf
    ? scenarioOf(inf.scenario, inf.autoDistance, undefined, inf.autoMaxStamina)
    : null;
  const rHp = rsc ? fn(rsc.playerHp, { maximumFractionDigits: 1 }) : "";
  const rAir = rsc ? fn(rsc.airborne * 100, { maximumFractionDigits: 1 }) : "";
  const rHeight = rsc ? fn(rsc.height, { maximumFractionDigits: 1 }) : "";
  const rBehind = rsc ? fn(rsc.behind * 100, { maximumFractionDigits: 1 }) : "";
  const rShield = rsc ? fn(rsc.shield, { maximumFractionDigits: 1 }) : "";
  const rDistance = rsc ? fn(rsc.distance, { maximumFractionDigits: 1 }) : "";
  const rStamina = rsc ? fn(rsc.stamina, { maximumFractionDigits: 1 }) : "";
  const rMaxStamina = rsc
    ? fn(rsc.maxStamina, { maximumFractionDigits: 1 })
    : "";
  // animation canceling of the search (null: off)
  const rCancelOn = rsc?.cancelDelay !== null && rsc?.cancelDelay !== undefined;
  const rCancel = rCancelOn
    ? fn(rsc!.cancelDelay!, { maximumFractionDigits: 2 })
    : "";
  const rAuto = !!inf && isAutoDistance(inf.scenario);
  const rOwn = !!inf && !sameScenario(inf.scenario, props.build.scenario);
  const shinyOn = settings.caps.shiny;
  const wildTol = fn(WILDCARD_TOLERANCE * 100, { maximumFractionDigits: 2 });
  const wildHint = t(
    "opt.wild.hintOpt@@Makes no damage difference (less than {{tol}} % in the full simulation): taking the build over keeps your item there or puts a placeholder “Any”. Put any item there.",
    { tol: wildTol },
  );

  return (
    <Dialog
      show={props.show}
      size="lg"
      title={t("opt.title@@Optimize build")}
      description={t(
        "opt.hint2@@Finds the best mods and armor parts for the weapon of this build, and with the switches below also the hides, the cradle overrides, the calibrations, the food and the secondary weapon's mod. The weapons with their ammunition, the deviation, the target, the bonuses and the settings of the simulation stay as they are.",
      )}
      closeLabel={t("calc.close@@Close")}
    >
      {props.show.value && (
        <div class="flex flex-col gap-4" data-optimizer>
          {/* ---- the combat scenario of the search: the results use only effects that it allows */}
          <div
            class="flex flex-col gap-2 rounded-md border p-3"
            data-opt-scenario
          >
            <div class="flex items-center gap-2">
              <span class="text-xs font-semibold">
                {t("opt.scenario@@Combat scenario")}
              </span>
              <Hint
                text={t(
                  "opt.scenarioHint4@@The search counts every effect that depends on your HP, your shield, your stamina, the time in the air, the height, the hits from behind or the distance with this scenario only: no result mixes effects for low and full HP or stamina. A change here counts only for the search, so you can compare scenarios without changing the build; “Use in the build” copies it to the build, and taking a result over takes its scenario along. The rules of the game hold too: one mod and one armor part per slot (a core effect exists for one slot only), at most one piece of Key Gear, your set rule.",
                )}
              />
              {ownScenario && (
                <span
                  class="rounded-full bg-sky-400/10 px-2 text-[11px] leading-5 font-medium text-sky-300"
                  data-opt-scenario-own
                >
                  {t("opt.scenarioOwn@@differs from the build")}
                </span>
              )}
              <div class="ml-auto flex items-center gap-1.5">
                {ownScenario && (
                  <>
                    <Button
                      size="sm"
                      look="ghost"
                      class="text-muted-foreground h-7 gap-1.5 px-2.5 text-xs"
                      data-opt-scenario-back
                      onClick$={() =>
                        copyScenario(scenario, props.build.scenario)
                      }
                    >
                      <LuRotateCcw class="size-3.5" />
                      {t("opt.scenarioBack@@Back to the build's")}
                    </Button>
                    <Button
                      size="sm"
                      look="outline"
                      class="h-7 gap-1.5 px-2.5 text-xs"
                      data-opt-scenario-apply
                      onClick$={() =>
                        copyScenario(props.build.scenario, scenario)
                      }
                    >
                      <LuArrowDownToLine class="size-3.5" />
                      {t("opt.scenarioApply@@Use in the build")}
                    </Button>
                  </>
                )}
                <button
                  type="button"
                  class="text-primary px-1 text-xs font-medium hover:underline"
                  data-opt-scenario-edit
                  onClick$={() => {
                    props.show.value = false;
                    setTimeout(
                      () =>
                        document
                          .getElementById(SCENARIO_SECTION_ID)
                          ?.scrollIntoView({
                            behavior: "smooth",
                            block: "start",
                          }),
                      80,
                    );
                  }}
                >
                  {t("opt.scenarioSection@@Open in the calculator")}
                </button>
              </div>
            </div>
            <ScenarioEditor
              scenario={scenario}
              autoDistance={props.autoDistance}
              autoMaxStamina={props.autoMaxStamina}
              games={props.games}
              idPrefix="opt-sc"
              columns={3}
            />
          </div>
          {/* ---- settings */}
          <div class="grid grid-cols-3 gap-4 rounded-md border p-3">
            <div class="flex flex-col gap-3">
              <div>
                <p class={sectionTitle}>{t("opt.mode@@Rating")}</p>
                <div
                  role="radiogroup"
                  aria-label={t("opt.mode@@Rating")}
                  class="bg-background inline-flex rounded-md border p-0.5"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={settings.mode === "burst"}
                    class={optionBtn(settings.mode === "burst")}
                    data-opt-mode="burst"
                    onClick$={() => (settings.mode = "burst")}
                  >
                    {t("opt.burst@@Burst: one magazine")}
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={settings.mode === "sustained"}
                    class={optionBtn(settings.mode === "sustained")}
                    data-opt-mode="sustained"
                    onClick$={() => (settings.mode = "sustained")}
                  >
                    {t("opt.sustained@@Sustained: DPS")}
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={settings.mode === "kill"}
                    disabled={!hasEnemy}
                    title={
                      hasEnemy
                        ? ""
                        : t(
                            "opt.killNeedsEnemy@@Choose an enemy of the game data in the target section first.",
                          )
                    }
                    class={cn(
                      optionBtn(settings.mode === "kill"),
                      !hasEnemy && "cursor-not-allowed opacity-50",
                    )}
                    data-opt-mode="kill"
                    onClick$={() => (settings.mode = "kill")}
                  >
                    {t("opt.kill@@Time to kill")}
                  </button>
                </div>
                <p class="text-muted-foreground mt-1 text-[11px] leading-snug text-pretty">
                  {settings.mode === "burst"
                    ? t(
                        "opt.burstHint2@@The damage of the first magazine, from the first to the last shot, and the damage over time that it started (below).",
                      )
                    : settings.mode === "kill"
                      ? t(
                          "opt.killHint@@The time to kill the enemy of the target section (its HP and immunity phases): each fight ends with the kill, at most 600 s. The faster kill wins.",
                        )
                      : t(
                          "opt.sustainedHint@@The DPS of the fight with reloads, over the duration of the simulation settings.",
                        )}
                </p>
              </div>
              {settings.mode === "burst" && (
                <label class="flex items-start gap-2 text-xs">
                  <Switch
                    key="opt-prep"
                    data-opt-prep
                    class="mt-0.5"
                    checked={prepOn}
                    onInput$={(_, el) => (settings.prep = el.checked)}
                  />
                  <span>
                    {t("opt.prep@@Preparation allowed")}
                    <span class="text-muted-foreground block text-[11px] leading-snug text-pretty">
                      {t(
                        "opt.prepHint@@Before the first shot the simulation may prepare as it knows: heavy attacks and kills with the melee weapon (Fortress Warfare, kill buffs), the mark of the secondary weapon, deviation skills. Off: a cold start with the main weapon.",
                      )}
                    </span>
                  </span>
                </label>
              )}
              {settings.mode === "burst" && (
                <div class="flex flex-col gap-1 text-xs" data-opt-tail-box>
                  <label class="flex items-center gap-2">
                    <span>
                      {t("opt.tail@@Damage over time after the last shot")}
                    </span>
                    <span class="text-muted-foreground">
                      {t("opt.tailUpTo@@up to")}
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={MAX_BURST_TAIL}
                      step={1}
                      data-opt-tail
                      class={cn(fieldClass, "w-14 tabular-nums")}
                      value={tailSecs}
                      onChange$={(_, el) =>
                        (settings.burstTail = Math.min(
                          MAX_BURST_TAIL,
                          Math.max(0, Number(el.value) || 0),
                        ))
                      }
                    />
                    <span class="text-muted-foreground">s</span>
                  </label>
                  <span class="text-muted-foreground text-[11px] leading-snug text-pretty">
                    {t(
                      "opt.tailHint@@Burn, Frost Vortex and other damage over time that the magazine started still counts after the last shot, until it ends or for at most this time. No new shots, no new triggers. 0: the burst ends with the last shot.",
                    )}
                  </span>
                </div>
              )}
              <label class="flex items-start gap-2 text-xs">
                <Switch
                  key="opt-cradle"
                  data-opt-cradle
                  class="mt-0.5"
                  checked={cradleOn}
                  onInput$={(_, el) => (settings.cradle = el.checked)}
                />
                <span>
                  {t("opt.cradle@@Use the cradle")}
                  <span class="text-muted-foreground block text-[11px] leading-snug text-pretty">
                    {t(
                      "opt.cradleHint2@@Off: rated without the cradle (not every scenario has it). On: the overrides can be optimized too (below).",
                    )}
                  </span>
                </span>
              </label>
              <label class="flex items-start gap-2 text-xs">
                <Switch
                  key="opt-assumptions"
                  data-opt-assumptions
                  class="mt-0.5"
                  checked={assumptionsOn}
                  onInput$={(_, el) => (settings.assumptions = el.checked)}
                />
                <span>
                  {t("opt.assumptions@@Count assumptions")}
                  <span class="text-muted-foreground block text-[11px] leading-snug text-pretty">
                    {t(
                      "opt.assumptionsHint3@@Off: only what the simulation and the combat scenario decide counts. On: assumptions (kills, sprinting and rolling, the Dream Zone …) count with their uptime; a result whose lead depends on them is marked.",
                    )}
                  </span>
                </span>
              </label>
              {settings.assumptions && (
                <label class="flex items-center gap-2 pl-9 text-xs">
                  <span class="text-muted-foreground">
                    {t("opt.assumedUptime@@Uptime without an own setting")}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    class={cn(fieldClass, "w-16 tabular-nums")}
                    value={Math.round(settings.assumedUptime * 100)}
                    onChange$={(_, el) =>
                      (settings.assumedUptime = Math.min(
                        1,
                        Math.max(0, (Number(el.value) || 0) / 100),
                      ))
                    }
                  />
                  <span class="text-muted-foreground">%</span>
                </label>
              )}
            </div>

            <div class="flex flex-col gap-3">
              <div>
                <p class={sectionTitle}>{t("opt.source@@Items")}</p>
                <div class="flex flex-col gap-1.5">
                  {OPT_CATEGORIES.map((cat) => {
                    const catName =
                      cat === "armor"
                        ? t("opt.armor@@Armor")
                        : t("opt.mods@@Mods");
                    const fromInv = settings.itemSource[cat] === "inventory";
                    const catOwn = cat === "armor" ? ownArmor : ownMods;
                    return (
                      <div key={`source-${cat}`} class="flex flex-col gap-1">
                        <div class="flex items-center gap-2">
                          <span class="text-muted-foreground w-14 text-xs">
                            {catName}
                          </span>
                          <div
                            role="radiogroup"
                            aria-label={catName}
                            class="bg-background inline-flex rounded-md border p-0.5"
                          >
                            <button
                              type="button"
                              role="radio"
                              aria-checked={fromInv}
                              class={optionBtn(fromInv)}
                              data-opt-source={`${cat}:inventory`}
                              onClick$={() =>
                                (settings.itemSource[cat] = "inventory")
                              }
                            >
                              {t("opt.inventoryShort@@Inventory")}
                            </button>
                            <button
                              type="button"
                              role="radio"
                              aria-checked={!fromInv}
                              class={optionBtn(!fromInv)}
                              data-opt-source={`${cat}:best`}
                              onClick$={() =>
                                (settings.itemSource[cat] = "best")
                              }
                            >
                              {t("opt.best@@Best possible")}
                            </button>
                          </div>
                        </div>
                        {fromInv && catOwn === 0 && (
                          <p
                            class="text-[11px] leading-snug text-pretty text-amber-500"
                            data-opt-inventory-empty={cat}
                          >
                            {cat === "armor"
                              ? t(
                                  "opt.emptyArmor@@The inventory has no armor parts: the armor slots stay empty.",
                                )
                              : t(
                                  "opt.emptyMods@@The inventory has no mods: the mod slots stay empty.",
                                )}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              {(modsBest || armorBest) && (
                <div class="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-xs">
                  {modsBest && (
                    <>
                      <span class="text-muted-foreground">
                        {t("calc.mod.level@@Mod level")}
                      </span>
                      <select
                        class={cn(fieldClass, "w-20")}
                        aria-label={t("calc.mod.level@@Mod level")}
                        onChange$={(_, el) =>
                          (settings.caps.modLevel = Number(el.value))
                        }
                      >
                        {Array.from(
                          { length: MAX_MOD_LEVEL },
                          (_, i) => MAX_MOD_LEVEL - i,
                        ).map((n) => (
                          <option
                            key={n}
                            value={n}
                            selected={n === settings.caps.modLevel}
                          >
                            {String(n)}
                          </option>
                        ))}
                      </select>
                      <span class="text-muted-foreground">
                        {t("calc.mod.shiny@@Shiny")}
                      </span>
                      <Switch
                        key="opt-shiny"
                        checked={shinyOn}
                        aria-label={t("calc.mod.shiny@@Shiny")}
                        onInput$={(_, el) => (settings.caps.shiny = el.checked)}
                      />
                    </>
                  )}
                  {armorBest && (
                    <>
                      <span class="text-muted-foreground">
                        {t("opt.armorTier@@Armor tier")}
                      </span>
                      <select
                        class={cn(fieldClass, "w-20")}
                        aria-label={t("opt.armorTier@@Armor tier")}
                        onChange$={(_, el) =>
                          (settings.caps.armorTier = Number(el.value))
                        }
                      >
                        {[5, 4, 3, 2, 1].map((n) => (
                          <option
                            key={n}
                            value={n}
                            selected={n === settings.caps.armorTier}
                          >
                            {`T${n}`}
                          </option>
                        ))}
                      </select>
                      <span class="text-muted-foreground">
                        {t("opt.armorStar@@Armor stars")}
                      </span>
                      <select
                        class={cn(fieldClass, "w-20")}
                        aria-label={t("opt.armorStar@@Armor stars")}
                        onChange$={(_, el) =>
                          (settings.caps.armorStar = Number(el.value))
                        }
                      >
                        {[6, 5, 4, 3, 2, 1].map((n) => (
                          <option
                            key={n}
                            value={n}
                            selected={n === settings.caps.armorStar}
                          >
                            {`★${n}`}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <p class="text-muted-foreground col-span-2 text-[11px] leading-snug text-pretty">
                    {t(
                      "opt.bestHint2@@Every mod and armor part of the game at these limits. The hide of each slot is optimized as an own choice (switch below), else it stays as in the build (it is crafted into the part).",
                    )}
                  </p>
                </div>
              )}
              {inventoryAny && (
                <p
                  class="text-muted-foreground text-[11px] leading-snug text-pretty"
                  data-opt-inventory
                >
                  {t(
                    "opt.inventoryHint3@@Inventory: only your own items with their level, shine, tier, stars and hide ({{mods}} mods, {{armor}} armor parts). A slot without an item of the inventory stays empty; a mod item sits in one place only. The other categories use the best items. The calibrations of the guns come from your copies of the gun ({{guns}}) only when mods and armor are both “Inventory”. The cradle and the food are not items: they are chosen freely.",
                    { mods: ownMods, armor: ownArmor, guns: ownGuns },
                  )}
                </p>
              )}
              <div>
                <p class={sectionTitle}>{t("opt.budget@@Time limit")}</p>
                <select
                  class={cn(fieldClass, "w-24")}
                  aria-label={t("opt.budget@@Time limit")}
                  data-opt-budget
                  onChange$={(_, el) => (settings.budget = Number(el.value))}
                >
                  {OPT_BUDGETS.map((n) => (
                    <option key={n} value={n} selected={n === settings.budget}>
                      {`${n} s`}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div class="flex flex-col gap-3">
              <div>
                <p class={sectionTitle}>{t("opt.pins@@Keep (pin)")}</p>
                <div class="flex flex-col gap-1.5">
                  {(["mod", "armor"] as const).map((kind) => {
                    const slots: string[] =
                      kind === "mod" ? MOD_SLOTS : ARMOR_SLOTS;
                    return (
                      <div key={kind} class="flex flex-wrap items-center gap-1">
                        <span class="text-muted-foreground w-14 text-[11px]">
                          {kind === "mod"
                            ? t("opt.mods@@Mods")
                            : t("opt.armor@@Armor")}
                        </span>
                        {slots.map((slot) => {
                          const list: string[] =
                            kind === "mod"
                              ? settings.pins.mods
                              : settings.pins.armor;
                          const on = list.includes(slot);
                          return (
                            <button
                              key={`${kind}-${slot}`}
                              type="button"
                              aria-pressed={on}
                              data-opt-pin={`${kind}:${slot}`}
                              class={cn(
                                "focus-visible:ring-ring flex h-6 items-center gap-1 rounded-sm border px-1.5 text-[11px] transition-colors focus-visible:ring-1 focus-visible:outline-hidden",
                                on
                                  ? "border-primary/60 bg-primary/15 text-foreground"
                                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
                              )}
                              onClick$={() => {
                                if (kind === "mod") {
                                  const s = slot as ModSlot;
                                  settings.pins.mods = on
                                    ? settings.pins.mods.filter((x) => x !== s)
                                    : MOD_SLOTS.filter(
                                        (x) =>
                                          x === s ||
                                          settings.pins.mods.includes(x),
                                      );
                                } else {
                                  const s = slot as ArmorSlot;
                                  settings.pins.armor = on
                                    ? settings.pins.armor.filter((x) => x !== s)
                                    : ARMOR_SLOTS.filter(
                                        (x) =>
                                          x === s ||
                                          settings.pins.armor.includes(x),
                                      );
                                }
                              }}
                            >
                              {on && <LuPin class="size-3" />}
                              {slotNames[slot]}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
                <p class="text-muted-foreground mt-1 text-[11px] leading-snug text-pretty">
                  {t(
                    "opt.pinsHint@@A pinned slot keeps the item of the build on screen.",
                  )}
                </p>
              </div>
              <div>
                <p class={sectionTitle}>{t("opt.setRule@@Set rule")}</p>
                <div class="flex items-center gap-1.5 text-xs">
                  <select
                    class={cn(fieldClass, "min-w-0 flex-1")}
                    aria-label={t("opt.setRule@@Set rule")}
                    data-opt-set
                    onChange$={(_, el) => {
                      const id = Number(el.value);
                      settings.setMin = id
                        ? { set: id, pieces: settings.setMin?.pieces ?? 4 }
                        : null;
                    }}
                  >
                    <option value="0" selected={!settings.setMin}>
                      {t("opt.noSetRule@@– no rule –")}
                    </option>
                    {sets.map((x) => (
                      <option
                        key={x.id}
                        value={x.id}
                        selected={x.id === settings.setMin?.set}
                      >
                        {x.name}
                      </option>
                    ))}
                  </select>
                  {settings.setMin && (
                    <>
                      <span class="text-muted-foreground">
                        {t("opt.atLeast@@at least")}
                      </span>
                      <select
                        class={cn(fieldClass, "w-14")}
                        aria-label={t("opt.pieces@@Pieces")}
                        onChange$={(_, el) => {
                          if (settings.setMin)
                            settings.setMin = {
                              ...settings.setMin,
                              pieces: Number(el.value),
                            };
                        }}
                      >
                        {[1, 2, 3, 4, 5, 6].map((n) => (
                          <option
                            key={n}
                            value={n}
                            selected={n === settings.setMin?.pieces}
                          >
                            {String(n)}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* ---- phase 2: what the search optimizes too (off: as in the build) */}
          <div class="flex flex-col gap-2 rounded-md border p-3" data-opt-axes>
            <div class="flex items-center gap-2">
              <span class="text-xs font-semibold">
                {t("opt.axes@@Optimize too")}
              </span>
              <Hint
                text={t(
                  "opt.axesHint@@Off: the part stays as in the build. The rules of the game hold: one override, one dish and one drink buff once (the Chef: two dishes and two drinks), the overrides of the cradle list of the build, the calibration blueprints for the gun's type. Only items with an effect of the damage model are tried.",
                )}
              />
            </div>
            <div class="grid grid-cols-5 gap-3">
              {(
                [
                  {
                    a: "hides",
                    name: t("opt.axis.hides@@Hides"),
                    hint: !armorBest
                      ? t(
                          "opt.axis.hidesInv@@Inventory: a hide is crafted into its part, it comes with the part.",
                        )
                      : t(
                          "opt.axis.hidesHint@@The hide of each part, with the hide set bonuses (4 hides of a family).",
                        ),
                    off: !armorBest,
                  },
                  {
                    a: "cradle",
                    name: t("opt.axis.cradle@@Cradle overrides"),
                    hint: settings.cradle
                      ? t(
                          "opt.axis.cradleHint@@The 8 overrides of the build's list: greedy, then swaps. Overrides without an effect for the guns are left out.",
                        )
                      : t("opt.axis.cradleOff@@Needs “Use the cradle”."),
                    off: !settings.cradle,
                  },
                  {
                    a: "calib",
                    name: t("opt.axis.calib@@Calibrations"),
                    hint: calibInv
                      ? t(
                          "opt.axis.calibInv@@Inventory: the calibrations of your copies of the gun.",
                        )
                      : t(
                          "opt.axis.calibHint@@Blueprint and sub-attribute of each gun, the rolls at the limit:",
                        ),
                    off: false,
                  },
                  {
                    a: "food",
                    name: t("opt.axis.food@@Food and drinks"),
                    hint: t(
                      "opt.axis.foodHint@@One dish and one drink (the Chef of the build: two of each) with an effect of the damage model.",
                    ),
                    off: false,
                  },
                  {
                    a: "secMod",
                    name: t("opt.axis.secMod@@Mod of the secondary weapon"),
                    hint: hasSecondary
                      ? t(
                          "opt.axis.secModHint@@Counts only when the plan of the switches uses the secondary weapon.",
                        )
                      : t(
                          "opt.axis.secModOff@@The build has no secondary weapon in use.",
                        ),
                    off: !hasSecondary,
                  },
                ] as { a: OptAxis; name: string; hint: string; off: boolean }[]
              ).map((x) => {
                const on = axisOn(x.a);
                const axis = x.a;
                return (
                  <label
                    key={`axis-${axis}`}
                    class={cn(
                      "flex items-start gap-2 text-xs",
                      x.off && "opacity-60",
                    )}
                  >
                    <Switch
                      key={`opt-axis-${axis}`}
                      data-opt-axis={axis}
                      class="mt-0.5"
                      checked={on}
                      onInput$={(_, el) => (settings.axes[axis] = el.checked)}
                    />
                    <span>
                      {x.name}
                      <span class="text-muted-foreground block text-[11px] leading-snug text-pretty">
                        {x.hint}
                      </span>
                      {axis === "calib" && !calibInv && (
                        <select
                          class={cn(fieldClass, "mt-1 w-28")}
                          aria-label={t(
                            "opt.calibRoll@@Rolls of the calibration",
                          )}
                          data-opt-calib-roll
                          onChange$={(_, el) =>
                            (settings.caps.calibRoll = Number(el.value) / 100)
                          }
                        >
                          {[100, 75, 50, 25, 0].map((n) => (
                            <option key={n} value={n} selected={n === rollPct}>
                              {n === 100
                                ? t("opt.rollMax@@maximum")
                                : n === 0
                                  ? t("opt.rollMin@@minimum")
                                  : `${n} %`}
                            </option>
                          ))}
                        </select>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* ---- run */}
          <div class="flex items-center gap-3">
            {running ? (
              <Button
                size="sm"
                look="outline"
                class="h-8 gap-1.5 px-3 text-xs"
                data-opt-stop
                onClick$={() => (stop.value = true)}
              >
                <LuSquare class="size-3.5" />
                {t("opt.stop@@Stop")}
              </Button>
            ) : (
              <Button
                size="sm"
                class="h-8 gap-1.5 px-3 text-xs"
                data-opt-start
                onClick$={run}
              >
                {status.value === "done" ? (
                  <LuPlay class="size-3.5" />
                ) : (
                  <LuWand2 class="size-3.5" />
                )}
                {status.value === "done"
                  ? t("opt.again@@Search again")
                  : t("opt.start@@Start the search")}
              </Button>
            )}
            {running && (
              <div class="flex min-w-0 flex-1 flex-col gap-1" data-opt-progress>
                <div class="flex items-center gap-2 text-xs">
                  <LuLoader2 class="text-primary size-3.5 animate-spin" />
                  <span>
                    {status.value === "loading"
                      ? t(
                          "opt.loading@@Starting {{n}} workers (each reads the game data) …",
                          { n: workers },
                        )
                      : pg
                        ? phaseLabel[pg.phase] +
                          (pg.phase === "search" && pg.restarts
                            ? ` ${t("opt.restart@@(start {{i}} of {{n}})", { i: restartI, n: restartN })}`
                            : pg.phase === "wildcards" && pg.restarts
                              ? ` ${t("opt.wildProgress2@@({{i}} of {{n}} results checked)", { i: restartI, n: restartN })}`
                              : "")
                        : ""}
                  </span>
                  <span
                    class="text-muted-foreground ml-auto tabular-nums"
                    data-opt-count
                  >
                    {t("opt.evaluated@@{{n}} builds rated", { n: ratedNow })} ·{" "}
                    {fn(elapsed, { maximumFractionDigits: 0 })} / {budget} s
                  </span>
                </div>
                <div class="bg-muted h-1.5 overflow-hidden rounded-full">
                  <div
                    class="bg-primary h-full transition-[width]"
                    style={{
                      width: `${Math.min(100, (elapsed / budget) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}
            {!running && status.value === "idle" && (
              <p class="text-muted-foreground text-xs text-pretty">
                {t(
                  "opt.startHint@@The search runs in {{n}} workers in the background; the page stays usable. A stop gives the best builds so far.",
                  { n: workers },
                )}
              </p>
            )}
          </div>
          {status.value === "error" && (
            <p
              class="text-alert flex items-center gap-1.5 text-xs"
              role="alert"
            >
              <LuAlertTriangle class="size-3.5" />
              {error.value}
            </p>
          )}

          {/* ---- results */}
          {inf && !running && (
            <div class="flex flex-col gap-3" data-opt-results>
              <div class="text-muted-foreground flex flex-col gap-0.5 rounded-md border px-3 py-2 text-[11px] leading-snug">
                <p>
                  {t("opt.currentBuild@@Current build")}:{" "}
                  <span class={DATA_REF_CLASS} data-opt-current>
                    {killMode
                      ? curKill
                        ? `${curKill} s`
                        : t("opt.notKilled@@not killed")
                      : scoreText(inf.current)}
                  </span>{" "}
                  {burst
                    ? t("opt.burstUnit@@damage in {{s}} s (first magazine)", {
                        s: curSecs,
                      })
                    : killMode
                      ? t("opt.killUnit@@to kill")
                      : t("opt.dpsUnit@@DPS")}
                  {" · "}
                  {inf.assumptions
                    ? t("opt.withAssumptions@@assumptions count")
                    : t("opt.noAssumptions@@only simulated effects")}
                  {!inf.cradle && ` · ${t("opt.noCradle@@without the cradle")}`}
                </p>
                <p data-opt-run-sources>
                  {t("opt.runSources@@Items of this search")}:{" "}
                  {OPT_CATEGORIES.map((cat) => {
                    const src =
                      inf.itemSource[cat] === "inventory"
                        ? t("opt.inventoryShort@@Inventory")
                        : t("opt.best@@Best possible");
                    const nm =
                      cat === "armor"
                        ? t("opt.armor@@Armor")
                        : t("opt.mods@@Mods");
                    return `${nm}: ${src}`;
                  }).join(" · ")}
                </p>
                <p data-opt-run-scenario>
                  {t(
                    "opt.runScenario@@Scenario of this search: HP {{hp}} % · shield {{shield}} % · in the air {{air}} % · {{height}} m above the target · from behind {{behind}} % · {{distance}} m to the target",
                    {
                      hp: rHp,
                      shield: rShield,
                      air: rAir,
                      height: rHeight,
                      behind: rBehind,
                      distance: rDistance,
                    },
                  )}
                  {rAuto && ` ${t("opt.runScenarioAuto@@(automatic)")}`}
                  {` · ${t("opt.runStamina@@stamina {{st}} % of {{max}}", { st: rStamina, max: rMaxStamina })}`}
                  {rCancelOn &&
                    ` · ${t("opt.runCancel@@animation canceling ({{secs}} s)", { secs: rCancel })}`}
                  {rOwn &&
                    ` · ${t("opt.runScenarioOwn@@not the build's scenario: taking a result over takes this scenario along")}`}
                </p>
                <p data-opt-stats>
                  {t(
                    "opt.stats2@@{{count}} builds rated in {{secs}} s with {{workers}} workers (search: {{coarse}} {{coarseCount}}, full simulation {{finalCount}}).",
                    {
                      count: ratedAll,
                      secs: runSecs,
                      workers: workersUsed,
                      coarse: coarseName,
                      coarseCount: coarseCount,
                      finalCount: finalCount,
                    },
                  )}
                  {inf.result.ended === "time" &&
                    ` ${t("opt.endedTime@@Stopped at the time limit: the best builds so far.")}`}
                  {inf.result.ended === "stop" &&
                    ` ${t("opt.endedStop@@Stopped: the best builds so far.")}`}
                  {` ${t("opt.wildStats@@Wildcard check: {{n}} builds with the full simulation.", { n: wildRatedText })}`}
                  {inf.wildCut > 0 &&
                    ` ${t("opt.wildCut@@It was cut at its time limit (half the search's): {{n}} results show no wildcards.", { n: wildCutN })}`}
                </p>
                {rankN > 0 ? (
                  <p data-opt-rank>
                    {t(
                      "opt.rank@@Rank check ({{n}} builds, per slot): average model ρ {{f}} (lowest {{fmin}})",
                      { n: rankN, f: rhoFast, fmin: rhoFastMin },
                    )}
                    {inf.rank.short !== null &&
                      `, ${t("opt.rankShort@@short simulation ρ {{f}} (lowest {{fmin}})", { f: rhoShort, fmin: rhoShortMin })}`}
                    {` → ${levelLabel[inf.rank.chosen]}.`}
                    {rhoByKind &&
                      ` ${t("opt.rankKinds@@Per kind (average model, lowest; short simulation): {{list}}.", { list: rhoByKind })}`}
                    {inf.result.finalRho !== null &&
                      ` ${t("opt.finalRho@@Finalists: ρ {{r}}.", { r: rhoFinal })}`}
                  </p>
                ) : (
                  <p data-opt-rank>
                    {t(
                      "opt.complete@@A small space: every build rated with the full simulation (exact optimum).",
                    )}
                  </p>
                )}
                <p>
                  {t(
                    "opt.options@@Options per slot after the prefilter: {{list}}.",
                    { list: optionList },
                  )}
                </p>
                {outdated && (
                  <p class="text-amber-300">
                    {t(
                      "opt.outdated@@The build was changed since this search: search again.",
                    )}
                  </p>
                )}
              </div>
              {savedMsg.value && (
                <p class="text-xs text-emerald-400" role="status">
                  <LuCheck class="mr-1 inline size-3.5" />
                  {savedMsg.value}
                </p>
              )}
              {results.value.length === 0 && (
                <p class="text-muted-foreground text-xs">
                  {t("opt.noResult@@No build found.")}
                </p>
              )}
              {results.value.map((r) => {
                const better = r.delta > Math.abs(inf.current) * 1e-9;
                const rank = String(r.rank);
                const secs = fn(r.seconds, { maximumFractionDigits: 1 });
                const dOff =
                  r.deltaNoAssumptions === null
                    ? "–"
                    : `${r.deltaNoAssumptions >= 0 ? "+" : "−"}${fn(Math.round(Math.abs(r.deltaNoAssumptions)))}`;
                const variants = r.variants;
                const diffList = r.diff.join(" · ");
                const assumed = r.assumed;
                const same = Math.abs(r.delta) <= Math.abs(inf.current) * 1e-9;
                const tailText = r.tail !== null ? fn(Math.round(r.tail)) : "";
                const wildN = r.wildcards.length;
                return (
                  <div
                    key={`${r.rank}-${r.score}`}
                    class="rounded-md border"
                    data-opt-result={r.rank}
                  >
                    <div class="flex items-center gap-2 border-b px-3 py-2">
                      <span class="bg-primary/15 text-primary flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                        {r.rank}
                      </span>
                      <span
                        class={cn(DATA_REF_CLASS, "text-base")}
                        data-opt-score
                      >
                        {killMode
                          ? r.killAt !== null
                            ? `${secs} s`
                            : t("opt.notKilled@@not killed")
                          : scoreText(r.score)}
                      </span>
                      <span class="text-muted-foreground text-xs">
                        {burst
                          ? t(
                              "opt.burstUnit@@damage in {{s}} s (first magazine)",
                              { s: secs },
                            )
                          : killMode
                            ? t("opt.killUnit@@to kill")
                            : t("opt.dpsUnit@@DPS")}
                      </span>
                      <span
                        class={cn(
                          "rounded-full px-2 text-xs leading-5 font-medium tabular-nums",
                          same
                            ? "bg-muted text-muted-foreground"
                            : better
                              ? "bg-emerald-500/10 text-emerald-300"
                              : "bg-red-500/10 text-red-300",
                        )}
                        data-opt-delta
                      >
                        {same
                          ? t("opt.same@@as now")
                          : killMode &&
                              r.killAt !== null &&
                              inf.currentKill !== null
                            ? `${r.killAt <= inf.currentKill ? "−" : "+"}${fn(Math.abs(r.killAt - inf.currentKill), { maximumFractionDigits: 1 })} s`
                            : `${pct(r.deltaPct)} (${r.delta >= 0 ? "+" : "−"}${fn(Math.round(Math.abs(r.delta)))})`}
                      </span>
                      {r.depends && (
                        <span
                          class="flex items-center gap-1 rounded-full bg-amber-400/10 px-2 text-[11px] leading-5 font-medium text-amber-300"
                          title={t(
                            "opt.dependsHint@@Without the assumptions the lead is gone or less than half: {{d}}.",
                            { d: dOff },
                          )}
                          data-opt-depends
                        >
                          <LuAlertTriangle class="size-3" />
                          {t("opt.depends@@depends on assumptions")}
                        </span>
                      )}
                      {r.variants > 0 && (
                        <span
                          class="text-muted-foreground text-[11px]"
                          title={t(
                            "opt.variantsHint@@Other builds with the same score, e.g. the same set pieces in other slots.",
                          )}
                        >
                          {t("opt.variants@@+{{n}} equal variants", {
                            n: variants,
                          })}
                        </span>
                      )}
                      {wildN > 0 && (
                        <WildcardBadge
                          label={t("opt.wildCount@@{{n}} × any", { n: wildN })}
                          title={wildHint}
                          class="text-[11px] leading-5"
                        />
                      )}
                      <div class="ml-auto flex items-center gap-1.5">
                        <Button
                          size="sm"
                          look="primary"
                          class="h-7 gap-1.5 px-2.5 text-xs"
                          data-opt-apply={rank}
                          onClick$={async () => {
                            await props.onApply$(r.build);
                            props.show.value = false;
                          }}
                        >
                          <LuCheck class="size-3.5" />
                          {t("opt.apply@@Take over")}
                        </Button>
                        <Button
                          size="sm"
                          look="outline"
                          class="h-7 gap-1.5 px-2.5 text-xs"
                          data-opt-compare={rank}
                          onClick$={async () => {
                            const t = inlineTranslate();
                            const n = r.rank;
                            await props.onCompare$(
                              r.build,
                              t("opt.resultName@@Optimized #{{n}}", { n: n }),
                            );
                            props.show.value = false;
                          }}
                        >
                          <LuScale class="size-3.5" />
                          {t("opt.compare@@Compare as B")}
                        </Button>
                        <Button
                          size="sm"
                          look="outline"
                          class="h-7 gap-1.5 px-2.5 text-xs"
                          data-opt-save={rank}
                          onClick$={async () => {
                            const t = inlineTranslate();
                            const n = r.rank;
                            const base =
                              props.buildName.trim() ||
                              t("opt.buildDefault@@Build");
                            const name = `${base} – ${t("opt.resultName@@Optimized #{{n}}", { n: n })}`;
                            await props.onSave$(r.build, name);
                            savedMsg.value = t(
                              "opt.saved@@Saved as “{{name}}”.",
                              { name: name },
                            );
                          }}
                        >
                          <LuSave class="size-3.5" />
                          {t("opt.save@@Save as build")}
                        </Button>
                      </div>
                    </div>
                    <details open={r.rank === 1} class="group/details">
                      <summary class="text-muted-foreground hover:text-foreground cursor-pointer px-3 py-1.5 text-[11px] select-none">
                        {r.rank === 1 || !r.diff.length
                          ? t("opt.details@@Changes and why it wins")
                          : t("opt.differs@@Differs from #1: {{list}}", {
                              list: diffList,
                            })}
                      </summary>
                      <div class="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 px-3 py-2 text-xs">
                        <div>
                          <p class={sectionTitle}>
                            {t("opt.changes@@Changes")}
                          </p>
                          {r.changes.length === 0 ? (
                            <p class="text-muted-foreground">
                              {t(
                                "opt.noChanges@@No change: the build on screen is the best one found.",
                              )}
                            </p>
                          ) : (
                            <table class="w-full">
                              <tbody>
                                {r.changes.map((c) => {
                                  const fromIcon = itemIcon(
                                    c.from,
                                    `${r.rank}:${c.key}:from:${c.from.name}`,
                                    c.kind,
                                  );
                                  const toIcon = itemIcon(
                                    c.to,
                                    `${r.rank}:${c.key}:to:${c.to.name}`,
                                    c.kind,
                                  );
                                  // the cradle: the overrides that leave and come, each with its icon
                                  const list = (
                                    l: ItemLabel[] | undefined,
                                    side: string,
                                    gone: boolean,
                                  ) =>
                                    l && (
                                      <span class="flex flex-col gap-1">
                                        {l.map((x) => (
                                          <span
                                            key={`${side}:${x.name}`}
                                            class="flex items-center gap-1.5"
                                          >
                                            {itemIcon(
                                              x,
                                              `${r.rank}:${c.key}:${side}:${x.name}`,
                                              c.kind,
                                            )}
                                            <span
                                              class={cn(
                                                x.quality,
                                                gone
                                                  ? "line-through decoration-zinc-500/60"
                                                  : "font-medium",
                                              )}
                                            >
                                              {x.name}
                                            </span>
                                          </span>
                                        ))}
                                        {!l.length && (
                                          <span class="text-muted-foreground italic">
                                            {t("opt.empty@@empty")}
                                          </span>
                                        )}
                                      </span>
                                    );
                                  const fromList = list(
                                    c.fromList,
                                    "from",
                                    true,
                                  );
                                  const toList = list(c.toList, "to", false);
                                  return (
                                    <tr
                                      key={c.key}
                                      class="border-b border-dashed last:border-0"
                                      data-opt-change={c.slot}
                                      data-opt-change-kind={c.kind}
                                    >
                                      <td class="text-muted-foreground py-1 pr-2 align-top whitespace-nowrap">
                                        {c.slot}
                                      </td>
                                      <td class="w-7 py-1 pr-1 align-top">
                                        {!fromList && fromIcon}
                                      </td>
                                      <td class="py-1 pr-2 align-top">
                                        {fromList || (
                                          <span
                                            class={cn(
                                              c.from.empty
                                                ? "text-muted-foreground italic"
                                                : c.from.quality,
                                              "line-through decoration-zinc-500/60",
                                            )}
                                          >
                                            {c.from.name}
                                          </span>
                                        )}
                                        {!fromList && c.from.sub && (
                                          <span class="text-muted-foreground block text-[11px]">
                                            {c.from.sub}
                                          </span>
                                        )}
                                      </td>
                                      <td class="text-muted-foreground py-1 pr-2 align-top">
                                        →
                                      </td>
                                      <td class="w-7 py-1 pr-1 align-top">
                                        {!toList && toIcon}
                                      </td>
                                      <td class="py-1 pr-2 align-top">
                                        {toList || (
                                          <span
                                            class={cn(
                                              c.to.empty
                                                ? "text-muted-foreground italic"
                                                : c.to.quality,
                                              "font-medium",
                                            )}
                                          >
                                            {c.to.name}
                                          </span>
                                        )}
                                        {!toList && c.to.sub && (
                                          <span class="text-muted-foreground block text-[11px]">
                                            {c.to.sub}
                                          </span>
                                        )}
                                      </td>
                                      <td
                                        class="py-1 text-right align-top whitespace-nowrap tabular-nums"
                                        title={t(
                                          "opt.shareHint@@What the change brings: the score with the current item in this slot instead is lower by this share.",
                                        )}
                                      >
                                        <span class={DATA_REF_CLASS}>
                                          {pct(c.share)}
                                        </span>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          )}
                          {wildN > 0 && (
                            <div class="mt-3" data-opt-wildcards>
                              <p class={sectionTitle}>
                                {t(
                                  "opt.wildTitle@@Any item: no damage difference",
                                )}
                              </p>
                              <table class="w-full">
                                <tbody>
                                  {r.wildcards.map((w) => {
                                    const icon = itemIcon(
                                      w.item,
                                      `${r.rank}:wild:${w.key}:${w.item.name}`,
                                      w.kind,
                                    );
                                    const setName = w.setName;
                                    const itemName = w.item.name;
                                    return (
                                      <tr
                                        key={w.key}
                                        class="border-b border-dashed last:border-0"
                                        data-opt-wild={w.key}
                                      >
                                        <td class="text-muted-foreground py-1 pr-2 align-top whitespace-nowrap">
                                          {w.slot}
                                        </td>
                                        <td class="py-1 pr-2 align-top">
                                          <WildcardBadge
                                            kind={setName ? "set" : "any"}
                                            label={
                                              setName
                                                ? t(
                                                    "opt.wild.anyOfSet@@Any of the set",
                                                  )
                                                : t("opt.wild.any@@Any")
                                            }
                                            title={
                                              setName
                                                ? t(
                                                    "opt.wild.setHint@@Only the set counts here: any part of the set “{{set}}” gives the same damage. Keep yours or put another part of the set there.",
                                                    { set: setName },
                                                  )
                                                : wildHint
                                            }
                                          />
                                        </td>
                                        <td class="w-7 py-1 pr-1 align-top">
                                          {!w.item.empty && icon}
                                        </td>
                                        <td class="py-1 align-top">
                                          {w.item.empty ? (
                                            <span class="text-muted-foreground italic">
                                              {t(
                                                "opt.wildPlaceholder@@placeholder: put any item there",
                                              )}
                                            </span>
                                          ) : (
                                            <>
                                              <span class={w.item.quality}>
                                                {itemName}
                                              </span>
                                              <span class="text-muted-foreground block text-[11px]">
                                                {setName
                                                  ? t(
                                                      "opt.wildKeepSet@@stays: any part of the set “{{set}}”",
                                                      { set: setName },
                                                    )
                                                  : t(
                                                      "opt.wildKeep@@stays: it makes no difference",
                                                    )}
                                              </span>
                                            </>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                        <div class="flex flex-col gap-2">
                          <div>
                            <p class={sectionTitle}>
                              {t("opt.why@@Why it wins")}
                            </p>
                            {r.split.length === 0 && r.values.length === 0 && (
                              <p class="text-muted-foreground">–</p>
                            )}
                            {burst && r.tail !== null && r.tail > 0 && (
                              <p
                                class="text-muted-foreground mb-1 text-[11px]"
                                data-opt-tail-result
                              >
                                {t(
                                  "opt.tailResult@@of it damage over time after the last shot: {{damage}}",
                                  { damage: tailText },
                                )}
                              </p>
                            )}
                            {r.split.length > 0 && (
                              <ul class="flex flex-col gap-0.5">
                                {r.split.slice(0, 4).map((x) => {
                                  const div = burst
                                    ? 1
                                    : Math.max(1, r.seconds);
                                  return (
                                    <li key={x.key} class="flex gap-2">
                                      <span class="text-muted-foreground">
                                        {splitLabel[x.key]}
                                      </span>
                                      <span
                                        class={cn(DATA_REF_CLASS, "ml-auto")}
                                      >
                                        {fn(Math.round(x.from / div))} →{" "}
                                        {fn(Math.round(x.to / div))}
                                      </span>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </div>
                          {r.values.length > 0 && (
                            <div>
                              <p class="text-muted-foreground mb-0.5 text-[11px]">
                                {t(
                                  "opt.values@@Values without the simulation (static effects)",
                                )}
                              </p>
                              <ul class="flex flex-col gap-0.5">
                                {r.values.map((x) => (
                                  <li key={x.key} class="flex gap-2">
                                    <span class="text-muted-foreground">
                                      {effLabel[x.key]}
                                    </span>
                                    <span class={cn(DATA_REF_CLASS, "ml-auto")}>
                                      {effText(x.key, x.from)} →{" "}
                                      {effText(x.key, x.to)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {inf.assumptions && r.assumed > 0 && (
                            <p class="text-muted-foreground text-[11px]">
                              {t(
                                "opt.assumedCount@@{{n}} assumptions count in this build.",
                                { n: assumed },
                              )}
                            </p>
                          )}
                        </div>
                      </div>
                    </details>
                  </div>
                );
              })}
              <p class="text-muted-foreground text-[11px] leading-snug text-pretty">
                {t(
                  "opt.limits2@@Rated with expected values (the random mode of the build is not used). The weapons, the deviation and the settings of the effects are not optimized. Take over or compare a result to see it in the calculator.",
                )}
              </p>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
});
