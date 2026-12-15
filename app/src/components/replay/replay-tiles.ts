/**
 * The buff tiles of the replay (the buffs on the player and on the target): one tile per buff of the
 * log, with its name, colour, the icon files of the game and a glyph per kind as the fallback.
 * replay-view.tsx renders them once (GameIcon with the glyph as its fallback); the player shows,
 * hides and fills them. No framework code.
 */
import type { LogBuff } from "../../lib/sim-log";
import type { ReplayData } from "./replay-calc";
import { buffName, buffSource, fill, type ReplayLabels } from "./replay-rows";
import { WINDOW_FILL } from "./replay-timeline";

/** Glyphs of the tiles without a game icon (inner SVG of a 24 px box, stroke icons). */
export const TILE_GLYPH: Record<LogBuff["kind"], string> = {
  buff: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  keyword: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  status: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  skill:
    '<path d="m12 3 2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/>',
};

export interface ReplayTile {
  /** LogBuff.key (all spans of the buff share the tile). */
  key: string;
  unit: LogBuff["unit"];
  kind: LogBuff["kind"];
  name: string;
  /** Tooltip: the name and where the buff comes from. */
  title: string;
  colour: string;
  /** Icon files of the game, best first (empty: the glyph). */
  icons: string[];
}

/** The icon files of a buff span: the buff's own icon, else the ones of its keyword or status. */
export function buffIcons(d: ReplayData, b: LogBuff): string[] {
  if (b.kind === "buff") {
    const icon = d.buffs[b.id ?? 0]?.icon;
    return icon ? [icon] : [];
  }
  if (b.kind === "keyword")
    return [...((b.keyword && d.keywordIcons?.[b.keyword]) || [])];
  if (b.kind === "status")
    return [...((b.status && d.statusIcons?.[b.status]) || [])];
  return [];
}

/** One tile per buff of the log, in the order of the first appearance. */
export function replayTiles(d: ReplayData, l: ReplayLabels): ReplayTile[] {
  const out = new Map<string, ReplayTile>();
  for (const b of [...d.log.buffs].sort((a, c) => a.from - c.from)) {
    if (out.has(b.key)) continue;
    const name = buffName(d, l, b);
    const source = buffSource(d, b);
    out.set(b.key, {
      key: b.key,
      unit: b.unit,
      kind: b.kind,
      name,
      title: source ? `${name} · ${fill(l.from, { name: source })}` : name,
      colour:
        b.kind === "buff"
          ? b.unit === "enemy"
            ? "#fca5a5"
            : "#6ee7b7"
          : (WINDOW_FILL[b.status ?? b.keyword ?? b.kind] ?? "#7dd3fc"),
      icons: buffIcons(d, b),
    });
  }
  return [...out.values()];
}
