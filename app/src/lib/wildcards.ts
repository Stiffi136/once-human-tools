/**
 * Wildcards of a build ("Any"): places where the build optimizer found that the choice makes no
 * damage difference (see docs/research.md, "Build optimizer: wildcards"). A place has the key of
 * its optimizer gene ("mod:helmet", "secMod:weapon", "armor:top", "hide:mask", "cradle:3",
 * "calib:main", "food:drink:0"). The mark holds the item that was at the place when it was marked
 * ("" = empty: a placeholder); it holds while the place has this item. When the user sets another
 * item (or removes it), the mark is gone: `activeWildcards` drops it, `restoreWildcards` (in
 * `restoreBuild`, so in every copy, save and load) removes it.
 *
 * A mark changes no number: a kept item counts as it is (it made no difference when the optimizer
 * marked it), a placeholder is an empty place. The optimizer reads a free mark as an empty place
 * (`stripWildcards` in components/calculator/optimizer-axes.ts); a set mark ("any part of set X")
 * keeps its part, which carries the set.
 *
 * No framework code here.
 */
import type { BuildData } from "./builds";
import { calibKey } from "./calibration";

export interface WildcardMark {
  /** The item at the place when it was marked ("" = empty, a placeholder). */
  item: string;
  /** Armor: only the set counts there (any part of this set, suit id). Missing: any item. */
  set?: number;
}

/** The marks of a build by place key. */
export type Wildcards = Record<string, WildcardMark>;

type Place = Pick<BuildData, "mods" | "armor" | "cradle" | "calib" | "loadout" | "food">;

/**
 * The item at a place of a build, as the key of a mark ("" = empty), or null for a key that is no
 * place. Food: the list of the food items (a food place needs the game data; a change of the food
 * ends the marks of the food places).
 */
export function placeItem(b: Place, key: string): string | null {
  const [kind, slot] = key.split(":");
  switch (kind) {
    case "mod": {
      const m = b.mods.find((x) => x.slot === slot);
      return m ? (m.code ?? "") : null;
    }
    case "secMod":
      return slot === "weapon" ? (b.loadout.secondary.mods[0]?.code ?? "") : null;
    case "armor":
    case "hide": {
      const a = b.armor.slots.find((x) => x.slot === slot);
      if (!a) return null;
      return (kind === "armor" ? a.id : a.hide) ?? "";
    }
    case "cradle": {
      const i = Number(slot);
      return Number.isInteger(i) && i >= 0 && i < b.cradle.slots.length ? (b.cradle.slots[i] ?? "") : null;
    }
    case "calib":
      return slot === "main" ? calibKey(b.calib) : slot === "secondary" ? calibKey(b.loadout.secondary.calib) : null;
    case "food": {
      const p = Number(key.split(":")[2]);
      return (slot === "food" || slot === "drink") && Number.isInteger(p) && p >= 0 && p < 2
        ? b.food.items.join(",")
        : null;
    }
    default:
      return null;
  }
}

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** The marks that hold in the build: the place still has the item of the mark. */
export function activeWildcards(b: Place & { wildcards?: Wildcards }): Wildcards {
  const out: Wildcards = {};
  for (const [k, m] of Object.entries(b.wildcards ?? {}))
    if (m && placeItem(b, k) === m.item) out[k] = m.set ? { item: m.item, set: m.set } : { item: m.item };
  return out;
}

/** The marks of stored data (missing in builds of older versions: none) that still hold in the build. */
export function restoreWildcards(raw: unknown, b: Place): Wildcards {
  if (!isObject(raw)) return {};
  const list: Wildcards = {};
  for (const [k, m] of Object.entries(raw)) {
    if (!isObject(m) || typeof m.item !== "string") continue;
    const set = typeof m.set === "number" && Number.isInteger(m.set) && m.set > 0 ? m.set : undefined;
    // a set mark belongs to an armor part
    if (set && (!k.startsWith("armor:") || !m.item)) continue;
    list[k] = set ? { item: m.item, set } : { item: m.item };
  }
  return activeWildcards({ ...b, wildcards: list });
}

/** The mark of a place that holds in the build (null: none). */
export const wildcardAt = (b: Place & { wildcards?: Wildcards }, key: string): WildcardMark | null =>
  activeWildcards(b)[key] ?? null;

/** The marks of the mod slots of a build ("mod" or the secondary weapon's "secMod") by slot. */
export function modWildcards(b: Place & { wildcards?: Wildcards }, prefix: "mod" | "secMod"): Record<string, WildcardMark> {
  const out: Record<string, WildcardMark> = {};
  for (const [k, m] of Object.entries(activeWildcards(b))) if (k.startsWith(prefix + ":")) out[k.slice(prefix.length + 1)] = m;
  return out;
}

/** The number of marks that hold in a build whose place key starts with `prefix` ("cradle", "food"). */
export const wildcardCount = (b: Place & { wildcards?: Wildcards }, prefix: string): number =>
  Object.keys(activeWildcards(b)).filter((k) => k.startsWith(prefix + ":")).length;
