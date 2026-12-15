/**
 * The parts of a build that the genes of the build optimizer choose (see lib/optimizer.ts and
 * optimizer-engine.ts): the food places and a key of each gene's part, so that the page can tell
 * which genes a result changed without the options of the workers; the wildcards of a build (an
 * input place marked "any" counts as empty, a result takes its wildcards over). Pure and small: the
 * dialog imports it (the engine is only in the workers).
 */
import type { BuildData } from "../../lib/builds";
import { calibKey, defaultCalibState } from "../../lib/calibration";
import { activeFood, type FoodData, type FoodKind } from "../../lib/food";
import type { OptGene, WildcardGene } from "../../lib/optimizer";
import {
  activeWildcards,
  placeItem,
  type Wildcards,
} from "../../lib/wildcards";

/** The food places of a build: per kind the active items, the oldest first (see activeFood). */
export function foodPlaces(
  b: Pick<BuildData, "food">,
  data: FoodData,
): Record<FoodKind, (string | null)[]> {
  const out: Record<FoodKind, (string | null)[]> = { food: [], drink: [] };
  for (const f of activeFood(b.food, data)) out[f.kind].push(f.id);
  return out;
}

/**
 * What a gene holds in a build, as a key ("" = nothing): two builds with the same key have the
 * same item there. `food`: the food data (the food places need it); `withHide`: the hide belongs to
 * the armor part (false when a hide gene chooses it).
 */
export function partKey(
  b: BuildData,
  gene: Pick<OptGene, "kind" | "slot">,
  food: FoodData | null | undefined,
  withHide = true,
): string {
  switch (gene.kind) {
    case "mod": {
      const m = b.mods.find((x) => x.slot === gene.slot);
      return m?.code ? `${m.code}|${m.level}|${m.shiny}` : "";
    }
    case "armor": {
      const a = b.armor.slots.find((x) => x.slot === gene.slot);
      return a?.id
        ? `${a.id}|${a.tier}|${a.star}|${withHide ? (a.hide ?? "") : ""}`
        : "";
    }
    case "hide": {
      const a = b.armor.slots.find((x) => x.slot === gene.slot);
      return a?.hide ?? "";
    }
    case "cradle":
      return b.cradle.slots[Number(gene.slot)] ?? "";
    case "calib": {
      const main = gene.slot === "main";
      const c = main ? b.calib : b.loadout.secondary.calib;
      const tier = main ? b.tier : b.loadout.secondary.tier;
      const star = main ? b.star : b.loadout.secondary.star;
      return `${calibKey(c)}|${tier}|${star}`;
    }
    case "food": {
      if (!food) return "";
      const [kind, p] = gene.slot.split(":") as [FoodKind, string];
      return foodPlaces(b, food)[kind][Number(p)] ?? "";
    }
    case "secMod": {
      const m = b.loadout.secondary.mods[0];
      return m?.code ? `${m.code}|${m.level}|${m.shiny}` : "";
    }
  }
}

/** A copy of a build whose free wildcards (lib/wildcards.ts) are empty places, without marks: the optimizer's input. */
export function stripWildcards(
  b: BuildData,
  food: FoodData | null | undefined,
): BuildData {
  const out = JSON.parse(JSON.stringify(b)) as BuildData;
  const marks = activeWildcards(out);
  // the food places before a change (two marks of one kind refer to the same list)
  const places = food ? foodPlaces(out, food) : null;
  let foodChanged = false;
  for (const [key, m] of Object.entries(marks)) {
    // a set mark keeps its part: it carries the set
    if (m.set) continue;
    const [kind, slot, p] = key.split(":");
    switch (kind) {
      case "mod": {
        const x = out.mods.find((y) => y.slot === slot);
        if (x) x.code = null;
        break;
      }
      case "secMod":
        if (out.loadout.secondary.mods[0])
          out.loadout.secondary.mods[0].code = null;
        break;
      case "armor":
      case "hide": {
        const x = out.armor.slots.find((y) => y.slot === slot);
        if (x && kind === "armor") x.id = null;
        else if (x) x.hide = null;
        break;
      }
      case "cradle":
        out.cradle.slots[Number(slot)] = null;
        break;
      case "calib":
        if (slot === "main") out.calib = defaultCalibState();
        else out.loadout.secondary.calib = defaultCalibState();
        break;
      case "food":
        if (places && places[slot as FoodKind]?.[Number(p)]) {
          places[slot as FoodKind][Number(p)] = null;
          foodChanged = true;
        }
        break;
    }
  }
  if (foodChanged && places)
    out.food.items = [...places.food, ...places.drink].filter(
      (x): x is string => !!x,
    );
  out.wildcards = {};
  return out;
}

/**
 * The build to take over from a result with its wildcards (lib/optimizer.ts findWildcards): a
 * wildcard with the value -1 gets the place of the build the search started from (`original`, with
 * its marks: the item that the user has there stays), and every wildcard is marked; the marks of
 * the original go. The cradle slots of a result are ordered (OptEngine.cleanBuild): a kept override
 * goes back into its slot when it is free, else into a free one; a placeholder marks a free slot.
 * `hideGenes`: the armor slots whose hide is a gene of its own (the part keeps the result's hide);
 * `keyGear`: whether a part is Key Gear (a kept part that would be a second piece leaves).
 */
export function applyWildcards(
  result: BuildData,
  original: BuildData,
  genes: Pick<OptGene, "key" | "kind" | "slot">[],
  wild: Pick<WildcardGene, "gene" | "kind" | "set" | "value">[],
  food: FoodData | null | undefined,
  hideGenes: Set<string> = new Set(),
  keyGear?: (partId: string) => boolean,
): BuildData {
  const b = JSON.parse(JSON.stringify(result)) as BuildData;
  const src = JSON.parse(JSON.stringify(original)) as BuildData;
  const marks: Wildcards = {};
  const cradleMarks: string[] = [];
  const foodMarks: string[] = [];
  let places: Record<FoodKind, (string | null)[]> | null = null;
  for (const w of wild) {
    const gene = genes[w.gene];
    if (!gene) continue;
    const keep = w.value === -1;
    switch (gene.kind) {
      case "mod": {
        const i = b.mods.findIndex((x) => x.slot === gene.slot);
        const from = src.mods.find((x) => x.slot === gene.slot);
        if (keep && i >= 0 && from) b.mods[i] = from;
        break;
      }
      case "secMod":
        if (keep && src.loadout.secondary.mods[0])
          b.loadout.secondary.mods = [src.loadout.secondary.mods[0]];
        break;
      case "armor":
      case "hide": {
        const x = b.armor.slots.find((y) => y.slot === gene.slot);
        const from = src.armor.slots.find((y) => y.slot === gene.slot);
        if (!keep || !x || !from) break;
        if (gene.kind === "hide") x.hide = from.hide;
        else if (
          from.id &&
          keyGear?.(from.id) &&
          b.armor.slots.some(
            (y) => y.slot !== gene.slot && !!y.id && keyGear(y.id),
          )
        ) {
          // one piece of Key Gear (a rule of the game): the place gets a placeholder
          x.id = null;
        } else {
          x.id = from.id;
          x.tier = from.tier;
          x.star = from.star;
          if (!hideGenes.has(gene.slot)) x.hide = from.hide;
        }
        break;
      }
      case "calib":
        if (!keep) break;
        if (gene.slot === "main") {
          b.calib = src.calib;
          b.tier = src.tier;
          b.star = src.star;
        } else {
          b.loadout.secondary.calib = src.loadout.secondary.calib;
          b.loadout.secondary.tier = src.loadout.secondary.tier;
          b.loadout.secondary.star = src.loadout.secondary.star;
        }
        break;
      case "cradle": {
        const own = Number(gene.slot);
        const id = keep ? (src.cradle.slots[own] ?? null) : null;
        const now = id ? b.cradle.slots.indexOf(id) : -1;
        let at: number;
        // in its own slot: it stayed; in another one: the result chose it there (the place gets a placeholder)
        if (id && now === own) at = own;
        else if (id && now < 0) {
          at =
            !b.cradle.slots[own] && !cradleMarks.includes(String(own))
              ? own
              : freeSlot(b, cradleMarks);
          if (at >= 0) b.cradle.slots[at] = id;
        } else at = freeSlot(b, cradleMarks);
        if (at >= 0) cradleMarks.push(String(at));
        continue;
      }
      case "food": {
        if (!food) continue;
        const [kind, p] = gene.slot.split(":") as [FoodKind, string];
        if (keep) {
          places ??= foodPlaces(b, food);
          const list = places[kind];
          while (list.length <= Number(p)) list.push(null);
          list[Number(p)] = foodPlaces(src, food)[kind][Number(p)] ?? null;
          b.food.items = [...places.food, ...places.drink].filter(
            (x): x is string => !!x,
          );
        }
        foodMarks.push(gene.key);
        continue;
      }
    }
    marks[gene.key] = {
      item: "",
      ...(w.kind === "set" && w.set ? { set: w.set } : {}),
    };
  }
  for (const at of cradleMarks) marks[`cradle:${at}`] = { item: "" };
  for (const k of foodMarks) marks[k] = { item: "" };
  // the item that each place holds now
  for (const k of Object.keys(marks)) {
    const item = placeItem(b, k);
    if (item === null) delete marks[k];
    else marks[k].item = item;
  }
  b.wildcards = marks;
  return b;
}

/** The first empty cradle slot that holds no mark yet (-1: none). */
function freeSlot(b: BuildData, taken: string[]): number {
  return b.cradle.slots.findIndex((x, i) => !x && !taken.includes(String(i)));
}
