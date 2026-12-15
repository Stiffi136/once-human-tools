/**
 * The parts of a build that the genes of the build optimizer choose (see lib/optimizer.ts and
 * optimizer-engine.ts): the food places and a key of each gene's part, so that the page can tell
 * which genes a result changed without the options of the workers. Pure and small: the dialog
 * imports it (the engine is only in the workers).
 */
import type { BuildData } from "../../lib/builds";
import { calibKey } from "../../lib/calibration";
import { activeFood, type FoodData, type FoodKind } from "../../lib/food";
import type { OptGene } from "../../lib/optimizer";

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
