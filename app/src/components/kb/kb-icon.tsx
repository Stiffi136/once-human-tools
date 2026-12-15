import { cn } from "@qwik-ui/utils";
import { LuBox } from "@qwikest/icons/lucide";
import type { KbEntitySummary } from "../../lib/kb/resolve";
import { ITEM_QUALITY, MOD_QUALITY, qualityOf } from "../common/quality";
import { GameIcon } from "../game-icon/game-icon";

/** Weapon pictures are dark grey on transparent: a light frame (as in the calculator's picker). */
const WEAPON_FRAME = "rounded-sm bg-zinc-300 p-0.5";
/** Mod icons are white silhouettes: tinted in the accent colour (as in the mod panel). */
const MOD_TINT = "var(--color-primary)";

/** Text colour of an entity's name by its rarity. */
export function qualityText(
  s: Pick<KbEntitySummary, "quality" | "qualityScale">,
): string {
  if (!s.qualityScale || !s.quality) return "text-foreground";
  return qualityOf(
    s.qualityScale === "mod" ? MOD_QUALITY : ITEM_QUALITY,
    s.quality,
  ).text;
}

export type KbIconSize = "sm" | "md" | "lg";

const BOX: Record<KbEntitySummary["iconStyle"], Record<KbIconSize, string>> = {
  weapon: { sm: "h-4 w-8", md: "h-8 w-16", lg: "h-20 w-40" },
  mod: { sm: "size-4", md: "size-8", lg: "size-20" },
  plain: { sm: "size-4", md: "size-8", lg: "size-20" },
};

/**
 * The icon of an entity from the visitor's game data (inline component: the parent renders it
 * with its current values). `keyId` must change with the entity (see docs/development.md, Qwik pitfalls).
 */
export const KbIcon = (props: {
  keyId: string;
  icons: string[];
  iconStyle: KbEntitySummary["iconStyle"];
  size: KbIconSize;
  class?: string;
}) => (
  <GameIcon
    key={props.keyId}
    name={[...props.icons]}
    class={cn(BOX[props.iconStyle][props.size], props.class)}
    frame={props.iconStyle === "weapon" ? WEAPON_FRAME : undefined}
    tint={props.iconStyle === "mod" ? MOD_TINT : undefined}
  >
    <LuBox class={props.size === "lg" ? "size-6" : "size-3"} />
  </GameIcon>
);
