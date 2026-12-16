/**
 * Rarity colours of weapons, mods and armor parts, the same in the whole app.
 *
 * The colours are the game's own (tokens `--color-quality-N` and `--color-quality-frame-N` in
 * global.css; source and table rows are documented there and in docs/knowledge-base.md,
 * "Rarity"). N is the game's `Quality` enum: 0 normal, 1 green, 2 blue, 3 purple, 4 gold,
 * 5 red. The quality numbers come from the game tables and differ per item kind.
 */
export interface QualityStyle {
  /** Text colour of the item name. */
  text: string;
  /** Background of a small dot or bar. */
  dot: string;
  /** Border colour of a tile with this rarity. */
  border: string;
}

/** Normal: names stay in the normal text colour (the game shows white), as before. */
const PLAIN: QualityStyle = {
  text: "text-foreground",
  dot: "bg-quality-0",
  border: "border-l-quality-frame-0",
};
const GREEN: QualityStyle = {
  text: "text-quality-1",
  dot: "bg-quality-1",
  border: "border-l-quality-frame-1",
};
const BLUE: QualityStyle = {
  text: "text-quality-2",
  dot: "bg-quality-2",
  border: "border-l-quality-frame-2",
};
const PURPLE: QualityStyle = {
  text: "text-quality-3",
  dot: "bg-quality-3",
  border: "border-l-quality-frame-3",
};
const GOLD: QualityStyle = {
  text: "text-quality-4",
  dot: "bg-quality-4",
  border: "border-l-quality-frame-4",
};

const RED: QualityStyle = {
  text: "text-quality-5",
  dot: "bg-quality-5",
  border: "border-l-quality-frame-5",
};

/**
 * Weapons, armor parts and items (item_data quality): 1 fine, 2 rare, 3 epic, 4 legendary, 5 the
 * game's red (a few items); 0 (common) is the plain style.
 */
export const ITEM_QUALITY: Record<number, QualityStyle> = {
  1: GREEN,
  2: BLUE,
  3: PURPLE,
  4: GOLD,
  5: RED,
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
