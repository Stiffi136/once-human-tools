import {
  LuBookOpen,
  LuBox,
  LuCastle,
  LuCrosshair,
  LuFileText,
  LuFunctionSquare,
  LuGauge,
  LuGhost,
  LuLayers,
  LuPackage,
  LuPawPrint,
  LuPuzzle,
  LuSettings2,
  LuShirt,
  LuSkull,
  LuSlidersHorizontal,
  LuSparkles,
  LuTarget,
  LuUtensils,
} from "@qwikest/icons/lucide";
import type { KbDocKind } from "../../content/kb";

/**
 * The glyph of a kind (navigation, start page, page heads). Inline component; `kind` "home" is the
 * start page of the knowledge base.
 */
export const KbKindIcon = (props: {
  kind: KbDocKind | "home";
  class?: string;
}) => {
  const c = props.class ?? "size-4";
  switch (props.kind) {
    case "home":
      return <LuBookOpen class={c} />;
    case "articles":
      return <LuFileText class={c} />;
    case "weapon":
      return <LuCrosshair class={c} />;
    case "armor":
      return <LuShirt class={c} />;
    case "set":
      return <LuLayers class={c} />;
    case "mod":
      return <LuPuzzle class={c} />;
    case "calibration":
      return <LuGauge class={c} />;
    case "ammo":
      return <LuTarget class={c} />;
    case "buff":
      return <LuSparkles class={c} />;
    case "food":
      return <LuUtensils class={c} />;
    case "hide":
      return <LuPawPrint class={c} />;
    case "deviation":
      return <LuGhost class={c} />;
    case "enemy":
      return <LuSkull class={c} />;
    case "dungeon":
      return <LuCastle class={c} />;
    case "item":
      return <LuPackage class={c} />;
    case "unit":
      return <LuBox class={c} />;
    case "attr":
      return <LuSlidersHorizontal class={c} />;
    case "formula":
      return <LuFunctionSquare class={c} />;
    case "param":
      return <LuSettings2 class={c} />;
  }
};
