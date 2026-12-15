/**
 * Labels of the parts that the build optimizer changes (dialog "Optimize build"): name, a line
 * below it, the rarity colour and the icons as in the calculator's panels, for every kind of gene
 * (mods, armor parts, hides, cradle overrides, calibrations, food, the secondary weapon's mod).
 * Page side: it reads the contexts of the panels (translated names).
 */
import type { BuildData } from "../../lib/builds";
import { coreLevelOf } from "../../lib/mods";
import type { OptGene } from "../../lib/optimizer";
import { ITEM_QUALITY, MOD_QUALITY, qualityOf } from "../common/quality";
import type { ArmorContext } from "./armor-view";
import { calibView, type CalibContext } from "./calibration-view";
import type { CradleContext } from "./cradle-view";
import type { FoodContext } from "./food-view";
import type { ModContext } from "./mod-view";
import { foodPlaces } from "./optimizer-axes";
import type { FoodKind } from "../../lib/food";

/** An item of a slot for display. */
export interface ItemLabel {
  name: string;
  sub: string;
  /** Class of the rarity colour (empty slot: none). */
  quality: string;
  empty: boolean;
  /** Icon names of the game (fallbacks after the first). */
  icons: string[];
  /** The icon is a mod silhouette (tinted as in the mod panel). */
  tint: boolean;
  /** A round icon (cradle override) and its letters when the icon is missing. */
  round: boolean;
  initials: string;
}

export interface OptLabelContexts {
  mods: ModContext | undefined;
  armor: ArmorContext | undefined;
  cradle: CradleContext | undefined;
  calib: CalibContext | undefined;
  food: FoodContext | undefined;
}

export interface OptLabelTexts {
  /** An empty slot. */
  empty: string;
  /** No calibration, no dish. */
  none: string;
  level: (n: number) => string;
  /** The Attack roll of a calibration ("Attack +50 %"). */
  attack: (v: string) => string;
  /** A fraction as a percentage ("12.5 %"). */
  pct: (v: number) => string;
}

const blank = (name: string): ItemLabel => ({
  name,
  sub: "",
  quality: "",
  empty: true,
  icons: [],
  tint: false,
  round: false,
  initials: "",
});

/** The label of the part that a gene chooses in a build. */
export function optLabels(c: OptLabelContexts, tx: OptLabelTexts) {
  const modItems = new Map((c.mods?.items ?? []).map((x) => [x.code, x]));
  const armorItems = new Map((c.armor?.items ?? []).map((x) => [x.id, x]));
  const hideItems = new Map(
    (c.armor?.hideItems ?? []).map((x) => [`${x.id}|${x.slot}`, x]),
  );
  const hideNames = new Map(
    (c.armor?.hideItems ?? []).map((x) => [x.id, x.name]),
  );
  const modLabel = (
    m: { code: string | null; level: number; shiny: boolean } | undefined,
  ): ItemLabel => {
    const item = m?.code ? modItems.get(m.code) : undefined;
    if (!m?.code || !item || !c.mods) return blank(tx.empty);
    return {
      name: item.name,
      sub: [item.variant, tx.level(m.level) + (m.shiny ? " ✦" : "")]
        .filter(Boolean)
        .join(" · "),
      quality: qualityOf(MOD_QUALITY, coreLevelOf(c.mods.data, m.level)).text,
      empty: false,
      icons: item.icon ? [item.icon] : [],
      tint: true,
      round: false,
      initials: "",
    };
  };
  return (b: BuildData, gene: Pick<OptGene, "kind" | "slot">): ItemLabel => {
    switch (gene.kind) {
      case "mod":
        return modLabel(b.mods.find((x) => x.slot === gene.slot));
      case "secMod":
        return modLabel(b.loadout.secondary.mods[0]);
      case "armor": {
        const a = b.armor.slots.find((x) => x.slot === gene.slot);
        const item = a?.id ? armorItems.get(a.id) : undefined;
        if (!a?.id || !item) return blank(tx.empty);
        const hide = a.hide ? hideNames.get(a.hide) : "";
        return {
          name: item.name,
          sub: [item.setName, `T${a.tier} · ★${a.star}`, hide]
            .filter(Boolean)
            .join(" · "),
          quality: qualityOf(ITEM_QUALITY, item.quality).text,
          empty: false,
          icons: [...item.icons],
          tint: false,
          round: false,
          initials: "",
        };
      }
      case "hide": {
        const a = b.armor.slots.find((x) => x.slot === gene.slot);
        const h = a?.hide ? hideItems.get(`${a.hide}|${gene.slot}`) : undefined;
        if (!h)
          return blank(a?.hide ? (hideNames.get(a.hide) ?? a.hide) : tx.none);
        return {
          name: h.name,
          sub: [h.title, h.family].filter(Boolean).join(" · "),
          quality: qualityOf(ITEM_QUALITY, h.quality).text,
          empty: false,
          icons: [...h.icons],
          tint: false,
          round: false,
          initials: "",
        };
      }
      case "cradle": {
        const id = b.cradle.slots[Number(gene.slot)];
        const o = id ? c.cradle?.byId.get(id) : undefined;
        if (!o) return blank(tx.empty);
        return {
          name: o.name,
          sub: o.styleLabel,
          quality: "text-foreground",
          empty: false,
          icons: [...o.icons],
          tint: false,
          round: true,
          initials: o.initials,
        };
      }
      case "calib": {
        const main = gene.slot === "main";
        const state = main ? b.calib : b.loadout.secondary.calib;
        const tier = main ? b.tier : b.loadout.secondary.tier;
        const star = main ? b.star : b.loadout.secondary.star;
        const v = c.calib ? calibView(c.calib, state) : null;
        if (!v) return { ...blank(tx.none), sub: `T${tier} · ★${star}` };
        const sub = v.subs.find((x) => x.id === v.sub);
        return {
          name: v.style,
          sub: [
            v.attack
              ? tx.attack(tx.pct(v.attack.value).replace(/\s*%$/, ""))
              : "",
            sub ? `${sub.name} +${tx.pct(v.subValue)}` : "",
            `T${tier} · ★${star}`,
          ]
            .filter(Boolean)
            .join(" · "),
          quality: qualityOf(ITEM_QUALITY, v.quality).text,
          empty: false,
          icons: [...v.icons],
          tint: false,
          round: false,
          initials: "",
        };
      }
      case "food": {
        const [kind, p] = gene.slot.split(":") as [FoodKind, string];
        const id = c.food ? foodPlaces(b, c.food.data)[kind][Number(p)] : null;
        const f = id ? c.food?.byId.get(id) : undefined;
        if (!f) return blank(tx.none);
        return {
          name: f.name,
          sub: f.buffName,
          quality: qualityOf(ITEM_QUALITY, f.quality).text,
          empty: false,
          icons: [...f.icons],
          tint: false,
          round: false,
          initials: "",
        };
      }
    }
  };
}
