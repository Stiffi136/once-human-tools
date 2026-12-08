/**
 * Rarity colours of weapons, mods and armor parts, the same in the whole app.
 * The quality numbers come from the game tables and differ per item kind.
 */
export interface QualityStyle {
  /** Text colour of the item name. */
  text: string;
  /** Background of a small dot or bar. */
  dot: string;
  /** Border colour of a tile with this rarity. */
  border: string;
}

const PLAIN: QualityStyle = {
  text: "text-foreground",
  dot: "bg-zinc-400",
  border: "border-l-zinc-500",
};
const GREEN: QualityStyle = {
  text: "text-emerald-400",
  dot: "bg-emerald-400",
  border: "border-l-emerald-400",
};
const BLUE: QualityStyle = {
  text: "text-sky-400",
  dot: "bg-sky-400",
  border: "border-l-sky-400",
};
const PURPLE: QualityStyle = {
  text: "text-violet-400",
  dot: "bg-violet-400",
  border: "border-l-violet-400",
};
const GOLD: QualityStyle = {
  text: "text-amber-400",
  dot: "bg-amber-400",
  border: "border-l-amber-400",
};

/** Weapons and armor parts (item_data quality): 1 fine, 2 rare, 3 epic, 4 legendary. */
export const ITEM_QUALITY: Record<number, QualityStyle> = {
  1: GREEN,
  2: BLUE,
  3: PURPLE,
  4: GOLD,
};

/** Mods (quality of the mod level): 1 common … 5 legendary. */
export const MOD_QUALITY: Record<number, QualityStyle> = {
  1: PLAIN,
  2: GREEN,
  3: BLUE,
  4: PURPLE,
  5: GOLD,
};

export const qualityOf = (
  map: Record<number, QualityStyle>,
  quality: number,
): QualityStyle => map[quality] ?? PLAIN;
