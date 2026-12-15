/**
 * Quick add of mods: the view model of the mod collection (tabs, groups, tiles as in the game,
 * lib/mod-collection.ts) with the player's mods of the inventory. No Qwik code here, so the logic
 * can be tested.
 */
import type { InventoryItem } from "../../lib/builds";
import { gameText } from "../../lib/data";
import {
  gameTileOrder,
  ownedMods,
  SHINY_QUALITY,
  type ModCollection,
  type OwnedMod,
} from "../../lib/mod-collection";
import { coreLevelOf, splitModName, type ModSlot } from "../../lib/mods";
import type { ModContext } from "./mod-view";

/** One mod of a group. */
export interface QuickTile {
  code: string;
  /** Full name for the tooltip: "Precise Strike · Violent". */
  title: string;
  /** Family of the mod (frame name): "Violent". */
  variant: string;
  icon: string;
  /** Level of the best copy in the inventory, 0: not in the inventory. */
  level: number;
  shiny: boolean;
  /** Rarity state of the tile: 0 not there, 1 common … 5 legendary, 7 shiny. */
  quality: number;
  /** Inventory entries of this mod (more than 1: the tile shows the best one). */
  copies: number;
  hasShiny: boolean;
}

/** A core effect with its mods. */
export interface QuickGroup {
  entry: number;
  name: string;
  /** Big icon of the core effect (mod_entry_data icon_path), "" without one. */
  emblem: string;
  tiles: QuickTile[];
  owned: number;
}

export interface QuickSection {
  /** genre_lib of the weapon mods, 0 for an armor slot. */
  genre: number;
  /** Keyword name of the genre ("Burn"), "" for an armor slot. */
  label: string;
  groups: QuickGroup[];
  owned: number;
  total: number;
}

export interface QuickTab {
  slot: ModSlot;
  sections: QuickSection[];
  owned: number;
  total: number;
}

export interface QuickAddOptions {
  /**
   * Sort the tiles as the game does for a player with these mods (the player's mods first, by
   * quality and level, see gameTileOrder). The view passes the inventory state of the moment the
   * person asked for the order, so that the tiles stay in place while levels are entered.
   */
  order?: Map<string, OwnedMod> | null;
}

/** The tabs of the quick add view with the state of the inventory. */
export function quickAddTabs(
  ctx: ModContext,
  collection: ModCollection,
  inventory: InventoryItem[],
  options: QuickAddOptions = {},
): QuickTab[] {
  const owned = ownedMods(inventory);
  const items = new Map(ctx.items.map((x) => [x.code, x]));
  const qualityOf = (level: number) => coreLevelOf(ctx.data, level);
  const maxCore = qualityOf(ctx.data.maxLevel);

  return collection.tabs.map((tab) => {
    const sections = tab.sections.map((s): QuickSection => {
      const groups = s.groups.map((g): QuickGroup => {
        const first = ctx.byCode.get(g.codes[0]);
        const core = ctx.data.entry(g.entry, maxCore);
        const codes = options.order
          ? gameTileOrder(
              g.codes,
              options.order,
              qualityOf,
              (c) => ctx.byCode.get(c)?.shinyCode ?? null,
            )
          : g.codes;
        const name =
          gameText(core?.name ?? "", ctx.tr) ||
          (first ? splitModName(gameText(first.name, ctx.tr)).name : "") ||
          String(g.entry);
        const tiles = codes.map((code): QuickTile => {
          const mod = ctx.byCode.get(code);
          const item = items.get(code);
          const o = owned.get(code);
          const shiny = !!o?.shiny && !!mod?.shinyCode;
          return {
            code,
            title: [name, item?.variant].filter(Boolean).join(" · "),
            variant: item?.variant ?? "",
            icon: mod?.icon ?? "",
            level: o?.level ?? 0,
            shiny,
            quality: !o ? 0 : shiny ? SHINY_QUALITY : qualityOf(o.level),
            copies: o?.copies ?? 0,
            hasShiny: !!mod?.shinyCode,
          };
        });
        return {
          entry: g.entry,
          name,
          emblem: core?.icon ?? "",
          tiles,
          owned: tiles.filter((x) => x.level > 0).length,
        };
      });
      const kw = s.genre ? ctx.keywords?.byStatus.get(s.genre) : undefined;
      return {
        genre: s.genre,
        label: kw ? gameText(kw.name, ctx.tr) : s.genre ? String(s.genre) : "",
        groups,
        owned: groups.reduce((n, g) => n + g.owned, 0),
        total: groups.reduce((n, g) => n + g.tiles.length, 0),
      };
    });
    return {
      slot: tab.slot,
      sections,
      owned: sections.reduce((n, s) => n + s.owned, 0),
      total: sections.reduce((n, s) => n + s.total, 0),
    };
  });
}

/**
 * The level that typed digits mean. `typed` holds the digits before this key (for the same tile,
 * typed a moment ago): "1" then "3" is 13. A number above the highest level starts again with the
 * new digit ("1", "9": 9). Returns the new digits and the level (0: no level yet, a lone "0").
 */
export function typedLevel(
  typed: string,
  digit: string,
  maxLevel: number,
): { digits: string; level: number } {
  let digits = typed + digit;
  if (Number(digits) > maxLevel || digits.length > String(maxLevel).length)
    digits = digit;
  const level = Number(digits);
  return { digits: level > 0 ? digits : "", level };
}
