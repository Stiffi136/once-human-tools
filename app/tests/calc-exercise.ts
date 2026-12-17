/**
 * Builds that touch every part of the calculator's game data: every gun alone, every melee weapon
 * with the kill switch, every mod, the armor parts by set (with hides), every cradle override, every
 * combat deviation with its traits, every food, every calibration blueprint, every bullet, enemies
 * with immunity phases, and a few full builds with weapon switches. The comparison of the
 * precomputed game context with the one from the tables (tests/calc-pack.test.ts) runs them.
 */
import type { GameContext } from "../src/components/calculator/build-calc";
import { restoreBuild, type BuildData } from "../src/lib/builds";

const ARMOR_SLOTS = ["helmet", "mask", "top", "gloves", "bottoms", "shoes"];

/** Every n-th item of a list (all with n = 1). */
const every = <T>(list: T[], n: number): T[] =>
  list.filter((_, i) => i % n === 0);

/**
 * The builds of the exercise. `step` thins the long lists (mods, armor parts, food …): 1 takes all,
 * 4 every fourth.
 */
export function exerciseBuilds(g: GameContext, step = 1): BuildData[] {
  const out: BuildData[] = [];
  const guns = [...g.weapons.values()].sort((a, b) => a.id.localeCompare(b.id));
  const main = g.weapons.get("13512301") ?? guns[0];
  const typeGun = new Map<number, string>();
  for (const w of guns)
    if (!typeGun.has(w.weaponType)) typeGun.set(w.weaponType, w.id);
  // every gun alone, with a weakspot rate
  for (const w of guns)
    out.push(
      restoreBuild({ weaponId: w.id, bonuses: { weakspotHitRate: "30" } }),
    );
  // every melee weapon with the kill switch, beside the main gun
  for (const m of g.melee?.values() ?? [])
    out.push(
      restoreBuild({
        weaponId: main.id,
        loadout: {
          melee: { use: true, weaponId: m.id, kill: true },
          plan: { mode: "auto" },
        },
      }),
    );
  // every mod in its slot at the highest level, shiny when it has one
  for (const m of every(g.mods?.data.mods ?? [], step))
    out.push(
      restoreBuild({
        weaponId: main.id,
        mods: [{ slot: m.slot, code: m.code, level: 17, shiny: !!m.shinyCode }],
      }),
    );
  // armor: the parts of each set together, with a hide in each slot that has one
  const bySet = new Map<number, Map<string, string>>();
  for (const p of g.armor?.data.parts ?? []) {
    const set = bySet.get(p.suit) ?? new Map<string, string>();
    if (!set.has(p.slot)) set.set(p.slot, p.id);
    bySet.set(p.suit, set);
  }
  const hides = g.armor?.data.hides?.hides ?? [];
  let h = 0;
  for (const [suit, slots] of every([...bySet], step)) {
    void suit;
    out.push(
      restoreBuild({
        weaponId: main.id,
        armor: {
          slots: ARMOR_SLOTS.map((slot) => {
            const hide = hides.length ? hides[h++ % hides.length] : null;
            return {
              slot,
              id: slots.get(slot) ?? null,
              tier: 5,
              star: 1,
              hide:
                hide && hide.effects[slot as keyof typeof hide.effects]
                  ? hide.id
                  : null,
            };
          }),
        },
      }),
    );
  }
  // every cradle override, eight at a time
  const overrides = g.cradle?.data.overrides ?? [];
  for (let i = 0; i < overrides.length; i += 8)
    out.push(
      restoreBuild({
        weaponId: main.id,
        cradle: { on: true, slots: overrides.slice(i, i + 8).map((o) => o.id) },
      }),
    );
  // every deviation with its first traits, the skills in use
  const dev = g.deviation?.data;
  for (const d of every(dev?.list ?? [], step)) {
    const traits = (dev?.traits ?? [])
      .filter((t) => t.only === null || t.only === d.id)
      .slice(0, 3)
      .map((t) => t.id);
    out.push(
      restoreBuild({
        weaponId: main.id,
        deviation: { on: true, id: d.id, rating: 5, level: 50, traits },
      }),
    );
  }
  // food, two at a time
  const food = every(g.food?.data.items ?? [], step);
  for (let i = 0; i < food.length; i += 2)
    out.push(
      restoreBuild({
        weaponId: main.id,
        food: {
          on: true,
          chef: true,
          items: food.slice(i, i + 2).map((f) => f.id),
        },
      }),
    );
  // every calibration blueprint on a gun of its type
  for (const p of every(g.calibration?.data.prints ?? [], step)) {
    const gun = p.weaponTypes.map((t) => typeGun.get(t)).find((x) => !!x);
    if (gun) out.push(restoreBuild({ weaponId: gun, calib: { print: p.id } }));
  }
  // every bullet on a gun of its caliber
  const ammo = g.ammo?.data;
  for (const [caliber, items] of ammo?.calibers ?? []) {
    const gun = guns.find(
      (w) => ammo?.gunCaliber.get(String(w.gunNo)) === caliber,
    );
    if (gun)
      for (const a of items)
        out.push(restoreBuild({ weaponId: gun.id, ammo: { item: a.id } }));
  }
  // enemies with immunity phases (the time to kill), and a few others
  const enemies = g.enemies?.catalog.enemies ?? [];
  const phased = enemies.filter(
    (e) => e.phases?.length || e.floor !== undefined,
  );
  for (const e of [
    ...every(phased, Math.max(1, step * 2)),
    ...every(enemies, 50 * step),
  ])
    out.push(
      restoreBuild({
        weaponId: main.id,
        target: { enemy: { id: e.id, mode: String(e.modes[0]?.[0] ?? "01") } },
      }),
    );
  // full builds with weapon switches
  out.push(
    restoreBuild({
      weaponId: "13512301",
      bonuses: { weakspotHitRate: "30" },
      mods: [{ slot: "weapon", code: "2400314", level: 17 }],
      loadout: {
        secondary: { use: true, weaponId: "13521401" },
        melee: { use: true, weaponId: "13931301" },
        plan: { mode: "auto" },
      },
    }),
    restoreBuild({
      weaponId: "13234301",
      mods: [{ slot: "weapon", code: "2400314", level: 17 }],
      armor: {
        slots: [
          { slot: "helmet", id: "21001201", tier: 5, star: 1 },
          { slot: "mask", id: "26001201", tier: 5, star: 1 },
          { slot: "top", id: "22001201", tier: 5, star: 1 },
          { slot: "gloves", id: "25001201", tier: 5, star: 1 },
          { slot: "bottoms", id: "23000701", tier: 5, star: 1 },
        ],
      },
    }),
  );
  return out;
}
