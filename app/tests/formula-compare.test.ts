/**
 * The game's damage formula against the community model of the earlier app versions, on
 * real builds (needs gamefiles/, else skipped). The old model is written out here.
 *
 * Differences (docs/research.md, "Damage formula (game data)"):
 * - Vulnerability: old: in the crit / weakspot bucket of weapon hits (1 + CD + WD + V);
 *   game: a factor of its own (1 + CD + WD) × (1 + V). Status damage: a factor in both.
 * - everything else of the calculator's inputs is the same in both.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { armorContext } from "../src/components/calculator/armor-view";
import {
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { modContext } from "../src/components/calculator/mod-view";
import { loadArmor } from "../src/lib/armor";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { defaultBuild, migrateLegacy, type BuildData } from "../src/lib/builds";
import type { DamageInput, DamageResult } from "../src/lib/damage";
import { activeFormula, setActiveFormula } from "../src/lib/formula";
import { loadKeywords } from "../src/lib/keywords";
import { loadMods } from "../src/lib/mods";
import { loadWeapons } from "../src/lib/weapons";
import { getTable, haveGameData } from "./game-tables";

const MODULES = path.resolve(__dirname, "../../gamefiles/json/modules");
const haveModules = fs.existsSync(
  path.join(MODULES, "formula_data/damage_formula.json"),
);

/** The community model of the earlier versions (damage.ts before the game formula). */
function oldModel(i: DamageInput, r: DamageResult) {
  const k = i.keyword;
  const v = i.vulnerability + (r.keyword?.buff.vulnerability ?? 0);
  const base =
    i.attack *
    (1 + (i.attackPct ?? 0)) *
    r.falloffFactor *
    (1 + i.weaponDmg) *
    (1 + i.enemyDmg);
  const cr = Math.min(1, Math.max(0, i.critRate));
  const ws = i.weakspotHitRate;
  const out = {
    normal: base * (1 + v),
    critWeakspot: base * (1 + i.critDmg + i.weakspotDmg + v),
    averageHit: base * (1 + cr * i.critDmg + ws * i.weakspotDmg + v),
    kwPerTick: 0,
  };
  if (k && r.keyword) {
    const b = k.bonuses;
    const kb = Math.max(0, k.params.base + b.base);
    const canCrit = k.params.critEnable || b.critEnable >= 1;
    const kcr = canCrit ? Math.min(1, Math.max(0, i.critRate + b.critRate)) : 0;
    const kcd = i.critDmg + b.critDmg;
    if (k.params.kind === "hit")
      out.kwPerTick =
        base *
        kb *
        (1 + b.dmg) *
        (1 + kcr * kcd + ws * (i.weakspotDmg + b.weakspotDmg) + v);
    else {
      const psi = (i.psiIntensity ?? 0) * (1 + (i.psiPct ?? 0));
      const el = k.params.element
        ? (i.elementalDmg?.[k.params.element] ?? 0)
        : 0;
      out.kwPerTick =
        psi *
        kb *
        (1 + (i.statusDmg ?? 0)) *
        (1 + el) *
        (1 + b.dmg) *
        (1 + i.enemyDmg) *
        (1 + v) *
        (1 + kcr * kcd);
    }
  }
  return out;
}

const ACS12 = migrateLegacy(
  JSON.stringify({
    weaponId: "13234301",
    tier: 5,
    star: 1,
    bonuses: {},
    mods: [{ slot: "weapon", code: "2400314", level: 17, shiny: false }],
  }),
  JSON.stringify({
    slots: [
      { slot: "helmet", id: "21001201", tier: 5, star: 1 },
      { slot: "mask", id: "26001201", tier: 5, star: 1 },
      { slot: "top", id: "22001201", tier: 5, star: 1 },
      { slot: "gloves", id: "25001201", tier: 5, star: 1 },
      { slot: "bottoms", id: "23000701", tier: 5, star: 1 },
    ],
  }),
)!;

const plain = (weaponId: string, patch: (b: BuildData) => void) => {
  const b = defaultBuild();
  b.weaponId = weaponId;
  b.tier = 5;
  patch(b);
  return b;
};

describe.skipIf(!haveGameData || !haveModules)(
  "game formula vs the old model",
  () => {
    let g: GameContext;

    it("loads the game data and the formula graph", async () => {
      const ev = new BuffEvaluator(getTable);
      const [weapons, keywords, mods, armor] = await Promise.all([
        loadWeapons(getTable),
        loadKeywords(getTable),
        loadMods(getTable),
        loadArmor(getTable, ev),
      ]);
      expect(keywords.formula?.version).toBe(14);
      expect(activeFormula()).toBe(keywords.formula);
      g = {
        weapons: new Map(weapons.map((w) => [w.id, w])),
        weaponNames: new Map(),
        traitNames: new Map(),
        keywords: { data: keywords, ev, tr: null },
        mods: modContext(mods, ev, null, keywords),
        armor: armorContext(armor, null),
        getTable,
      };
    });

    const rows: string[] = [];
    const compare = async (label: string, b: BuildData) => {
      const e = (await evaluateBuild(g, b))!;
      const { r, input } = e.numbers;
      expect(r.formula.source).toBe("game");
      const old = oldModel(input, r);
      const pct = (a: number, b: number) =>
        `${(((a - b) / b) * 100).toFixed(1)} %`;
      rows.push(
        `${label}: hit ${old.normal.toFixed(0)} -> ${r.normal.toFixed(0)}, crit+weak ${old.critWeakspot.toFixed(0)} -> ${r.critWeakspot.toFixed(0)}, average ${old.averageHit.toFixed(1)} -> ${r.averageHit.toFixed(1)} (${pct(r.averageHit, old.averageHit)})` +
          (r.keyword
            ? `, keyword per tick/hit ${old.kwPerTick.toFixed(1)} -> ${r.keyword.perTick.toFixed(1)} (${pct(r.keyword.perTick, old.kwPerTick)})`
            : ""),
      );
      return { e, r, input, old };
    };

    it("no vulnerability: the same numbers (ACS12 - Pyroclasm Starter, Burn)", async () => {
      const { r, old } = await compare(
        "ACS12 Pyroclasm Starter, Bastille",
        ACS12,
      );
      expect(r.normal).toBeCloseTo(old.normal, 6);
      expect(r.critWeakspot).toBeCloseTo(old.critWeakspot, 6);
      expect(r.averageHit).toBeCloseTo(old.averageHit, 6);
      expect(r.keyword!.perTick).toBeCloseTo(old.kwPerTick, 6);
    });

    it("vulnerability multiplies the crit / weakspot bucket (AKM, SN700 - Finale, ACS12)", async () => {
      const vuln = (b: BuildData) => {
        b.bonuses.vulnerability = "10";
        b.bonuses.weakspotHitRate = "30";
      };
      const akm = await compare(
        "AKM, 10 % Vulnerability, 30 % weakspot",
        plain("13421101", vuln),
      );
      const v = 0.1;
      const B = (o: typeof akm) =>
        o.input.critRate * o.input.critDmg + 0.3 * o.input.weakspotDmg;
      expect(akm.r.averageHit / akm.old.averageHit).toBeCloseTo(
        ((1 + B(akm)) * (1 + v)) / (1 + B(akm) + v),
        9,
      );
      expect(akm.r.normal).toBeCloseTo(akm.old.normal, 6); // without crit and weakspot: the same

      const finale = await compare(
        "SN700 Finale, 10 % Vulnerability, 30 % weakspot",
        plain("13512301", vuln),
      );
      expect(finale.r.averageHit).toBeGreaterThan(finale.old.averageHit);
      expect(finale.r.keyword!.perTick).toBeGreaterThan(finale.old.kwPerTick); // Shrapnel: weapon damage

      const b = structuredClone(ACS12);
      vuln(b);
      const acs = await compare(
        "ACS12 Pyroclasm Starter, 10 % Vulnerability, 30 % weakspot",
        b,
      );
      expect(acs.r.keyword!.perTick).toBeCloseTo(acs.old.kwPerTick, 6); // Burn: the same
      expect(acs.r.averageHit).toBeGreaterThan(acs.old.averageHit);
      console.log(rows.join("\n"));
    });

    it("forgets the graph for the other tests", () => {
      setActiveFormula(null);
      expect(activeFormula()).toBeNull();
    });
  },
);
