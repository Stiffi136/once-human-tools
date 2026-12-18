/**
 * The items of a build as keys of the precomputed game context (calc-pack.ts): the chunks of trees
 * that an item reaches are loaded together before a job of the build runs (one round of requests
 * instead of one per level of the trees). Pure.
 */
import type { BuildData } from "../../lib/builds";
import type { GameContext } from "./build-calc";

/** Kinds of items: the prefix of their key ("w:13512301", "m:2400314" …). */
export const ITEM_KINDS = {
  weapon: "w",
  keyword: "k",
  mod: "m",
  set: "s",
  part: "a",
  hide: "h",
  hideSet: "hs",
  cradle: "c",
  deviation: "d",
  trait: "t",
  print: "p",
  food: "f",
  bullet: "b",
} as const;

const K = ITEM_KINDS;

/** The item keys of a build (also of the parts that are switched off: their views read them too). */
export function buildItemKeys(
  b: BuildData,
  g?: Pick<GameContext, "armor">,
): string[] {
  const out = new Set<string>();
  const add = (kind: string, id: string | number | null | undefined) => {
    if (id !== null && id !== undefined && id !== "") out.add(`${kind}:${id}`);
  };
  const l = b.loadout;
  add(K.weapon, b.weaponId);
  add(K.weapon, l?.secondary?.weaponId);
  add(K.weapon, l?.melee?.weaponId);
  for (const m of [...(b.mods ?? []), ...(l?.secondary?.mods ?? [])])
    add(K.mod, m.code);
  for (const s of b.armor?.slots ?? []) {
    add(K.part, s.id);
    add(K.hide, s.hide);
    add(K.set, s.id ? g?.armor?.data.partById.get(s.id)?.suit || null : null);
  }
  for (const c of b.cradle?.slots ?? []) add(K.cradle, c);
  add(K.deviation, b.deviation?.id);
  for (const t of b.deviation?.traits ?? []) add(K.trait, t);
  add(K.print, b.calib?.print);
  add(K.print, l?.secondary?.calib?.print);
  for (const f of b.food?.items ?? []) add(K.food, f);
  add(K.bullet, b.ammo?.item);
  add(K.bullet, l?.secondary?.ammo?.item);
  return [...out];
}
