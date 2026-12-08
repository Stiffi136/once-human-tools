import {
  LuColumns,
  LuCrosshair,
  LuFootprints,
  LuHand,
  LuHardHat,
  LuShirt,
  LuVenetianMask,
} from "@qwikest/icons/lucide";
import type { ModSlot } from "../../lib/mods";

/** A line icon for an equipment slot: shown in empty slots and when the game has no picture. */
export const SlotGlyph = ({
  slot,
  class: cls,
}: {
  slot: ModSlot;
  class?: string;
}) => {
  switch (slot) {
    case "weapon":
      return <LuCrosshair class={cls} />;
    case "helmet":
      return <LuHardHat class={cls} />;
    case "mask":
      return <LuVenetianMask class={cls} />;
    case "top":
      return <LuShirt class={cls} />;
    case "gloves":
      return <LuHand class={cls} />;
    case "bottoms":
      return <LuColumns class={cls} />;
    default:
      return <LuFootprints class={cls} />;
  }
};
