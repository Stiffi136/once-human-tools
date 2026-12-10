/**
 * NodeLimitAttr (caps on attributes) and the Shrapnel hit parts: the Gas-tight Helmet limits the
 * hit parts of Shrapnel to 1, so the last bullet of SN700 - Finale B.P. brings 5 hits instead of 25.
 * Crit rate caps of the keyword trees. Needs gamefiles/, else skipped.
 */
import { describe, expect, it } from "vitest";
import {
  armorContext,
  computeArmor,
} from "../src/components/calculator/armor-view";
import {
  traitViewOf,
  type GameContext,
} from "../src/components/calculator/build-calc";
import { modContext, slotView } from "../src/components/calculator/mod-view";
import { simPlan, simSettingsOf } from "../src/components/calculator/sim-calc";
import { loadArmor } from "../src/lib/armor";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { loadKeywords } from "../src/lib/keywords";
import { loadMods } from "../src/lib/mods";
import { simulate, type SimInput } from "../src/lib/simulation";
import {
  analyzeBuff,
  buffKey,
  limitOf,
  loadSimProgram,
  staticLimits,
  TreeRuntime,
} from "../src/lib/sim-tree";
import { loadWeapons } from "../src/lib/weapons";
import { getTable, haveGameData } from "./game-tables";

const FINALE = "13512301";
const GAS_TIGHT = "21011901";
const GAS_TIGHT_BUFF = 361002000;
const heavy = {
  weaponDmg: "50",
  critRate: "50",
  critDmg: "100",
  weakspotDmg: "50",
  keywordDmg: "100",
};

async function setup() {
  const ev = new BuffEvaluator(getTable);
  const [weapons, keywords, mods, armor] = await Promise.all([
    loadWeapons(getTable),
    loadKeywords(getTable),
    loadMods(getTable),
    loadArmor(getTable, ev),
  ]);
  const g: GameContext = {
    weapons: new Map(weapons.map((w) => [w.id, w])),
    weaponNames: new Map(),
    traitNames: new Map(),
    keywords: { data: keywords, ev, tr: null },
    mods: modContext(mods, ev, null, keywords),
    armor: armorContext(armor, null),
    getTable,
  };
  const plan = async (o: { gas?: boolean; heavy?: boolean; weak?: string }) => {
    const b: BuildData = defaultBuild();
    b.weaponId = FINALE;
    b.bonuses.weakspotHitRate = o.weak ?? "30";
    if (o.heavy) Object.assign(b.bonuses, heavy);
    if (o.gas) b.armor.slots.find((s) => s.slot === "helmet")!.id = GAS_TIGHT;
    const w = g.weapons.get(FINALE)!;
    const tv = await traitViewOf(w, g.keywords!, "", getTable);
    const views = await Promise.all(b.mods.map((x) => slotView(g.mods!, x)));
    const arm = computeArmor(g.armor!, b.armor);
    const p = await simPlan(
      { keywords: g.keywords!, mods: g.mods, getTable },
      w,
      b,
      tv,
      views,
      arm,
    );
    return { plan: p, settings: simSettingsOf(b), ev };
  };
  return { plan, ev, g };
}

const peakOf = (r: ReturnType<typeof simulate>) =>
  Math.max(...r.timeline.map((t) => t.weapon + t.keyword + t.dot + t.extra));

describe.skipIf(!haveGameData)("NodeLimitAttr", () => {
  it("reads the Gas-tight Helmet: +150 % Shrapnel base and at most 1 hit part", async () => {
    const ev = new BuffEvaluator(getTable);
    const program = await loadSimProgram(
      ev,
      [{ buffId: GAS_TIGHT_BUFF, level: 1 }],
      new Map(),
      () => 0,
    );
    const key = buffKey(GAS_TIGHT_BUFF, 1);
    expect(analyzeBuff(program, key).unsupported).toEqual([]);
    expect(staticLimits(program, key)).toEqual([
      { attr: "tag_bullet_body_type_num_shrap", value: 1, priority: 5 },
    ]);
    // several caps: the higher priority wins, then the smaller cap
    expect(
      limitOf(
        [
          { attr: "a", value: 3, priority: 0 },
          { attr: "a", value: 7, priority: 5 },
          { attr: "a", value: 6, priority: 5 },
          { attr: "b", value: 1, priority: 9 },
        ],
        "a",
      ),
    ).toBe(6);
  });

  it("Finale + Gas-tight: the last bullet is 5 hits, not 25", async () => {
    const { plan } = await setup();
    for (const weak of ["30", "100"]) {
      const gas = await plan({ gas: true, heavy: true, weak });
      expect(gas.plan.input.limits).toEqual([
        { attr: "tag_bullet_body_type_num_shrap", value: 1, priority: 5 },
      ]);
      expect(
        (await plan({ heavy: true, weak })).plan.input.limits,
      ).toBeUndefined();
      // the same build without the cap (as before): the bonus counts, the hit parts do not
      const rFree = simulate(
        { ...gas.plan.input, limits: undefined },
        gas.settings,
      );
      const rCap = simulate(gas.plan.input, gas.settings);
      // without the cap: 5 triggers x 5 parts at Reverb 4 (every hit on a weakspot)
      if (weak === "100") {
        expect(rFree.procHits).toMatchObject({
          hits: 25,
          count: 5,
          parts: 5,
          cap: 0,
        });
        expect(rCap.procHits).toMatchObject({
          hits: 5,
          count: 5,
          parts: 1,
          uncapped: 5,
          cap: 1,
        });
      }
      expect(rCap.procHits!.parts).toBe(1);
      expect(rCap.procHits!.hits).toBe(rCap.procHits!.count);
      // the peak and the average fall to a fraction (about a third or less)
      expect(peakOf(rCap)).toBeLessThan(peakOf(rFree) * 0.5);
      expect(rCap.dps).toBeLessThan(rFree.dps * 0.5);
    }
  });

  it("Finale without Gas-tight keeps its last bullet mechanic (25 hits at Reverb 4)", async () => {
    const { plan } = await setup();
    const p = await plan({ heavy: true, weak: "100" });
    const r = simulate(p.plan.input, p.settings);
    expect(r.procHits).toMatchObject({ hits: 25, count: 5, parts: 5 });
    expect(r.extraHits).toBeGreaterThan(0);
  });

  it("a crit rate cap of the data is read, and a cap on the keyword's crit rate bonus works", async () => {
    const { plan } = await setup();
    const p = await plan({});
    // buff 110120000 (keyword tree of Shrapnel): keyword_proc_crit_rate_add_rate_shrap at most 1
    const tree = (await getTable("tree/buff_110120000_1")) as {
      node_list: Record<
        string,
        { effect_params: { type: string; params: { cost_attr: unknown[] } } }
      >;
    };
    const caps = Object.values(tree.node_list)
      .filter((n) => n.effect_params.type === "NodeLimitAttr")
      .flatMap((n) => n.effect_params.params.cost_attr);
    expect(caps).toEqual([
      {
        attribute: "keyword_proc_crit_rate_add_rate_shrap",
        priority: 0,
        value: 1,
      },
    ]);
    const input: SimInput = JSON.parse(JSON.stringify(p.plan.input));
    input.base.keyword!.bonuses.critRate = 1;
    const random = { ...p.settings, mode: "expected" as const };
    const free = simulate(input, random).dps;
    // the data's cap (100 %) does not touch a bonus of 100 %
    const atData = simulate(
      {
        ...input,
        limits: [
          {
            attr: "keyword_proc_crit_rate_add_rate_shrap",
            value: 1,
            priority: 0,
          },
        ],
      },
      random,
    ).dps;
    expect(atData).toBeCloseTo(free, 6);
    // a lower cap lowers the Shrapnel hits (the bonus is cut to the cap)
    const low = simulate(
      {
        ...input,
        limits: [
          {
            attr: "keyword_proc_crit_rate_add_rate_shrap",
            value: 0,
            priority: 0,
          },
        ],
      },
      random,
    ).dps;
    expect(low).toBeLessThan(free);
    expect(low).toBeGreaterThan(0);
  });

  it("the interpreter applies a cap of a tree that runs and ends it with the buff", async () => {
    const ev = new BuffEvaluator(getTable);
    const program = await loadSimProgram(
      ev,
      [{ buffId: GAS_TIGHT_BUFF, level: 1 }],
      new Map(),
      () => 0,
    );
    const rt = new TreeRuntime(program, {
      now: () => 0,
      chance: () => false,
      pick: () => 0,
      attr: () => 0,
      property: () => undefined,
      addAmmo: () => {},
      keywordProc: () => {},
      schedule: () => {},
      weaponType: 0,
      switching: false,
    });
    const def = rt.def(GAS_TIGHT_BUFF, 1)!;
    const inst = rt.addBuff(def, "self", "self", 1, 0);
    expect(rt.attrLimit("self", "tag_bullet_body_type_num_shrap")).toBe(1);
    expect(
      rt.attrLimit("enemy", "tag_bullet_body_type_num_shrap"),
    ).toBeUndefined();
    rt.removeBuff(inst);
    expect(
      rt.attrLimit("self", "tag_bullet_body_type_num_shrap"),
    ).toBeUndefined();
  });
});

/** Caps of every NodeLimitAttr in the buff's tree (also behind conditions). */
function staticLimitsAny(
  program: Awaited<ReturnType<typeof loadSimProgram>>,
  id: number,
) {
  const tree = program.buffs[buffKey(id, 1)]?.tree;
  const out: { attr: string; value: number; priority: number }[] = [];
  for (const n of Object.values(tree?.nodes ?? {}))
    if (n.type === "NodeLimitAttr")
      for (const x of n.params.cost_attr as {
        attribute: string;
        value: number;
        priority: number;
      }[])
        out.push({ attr: x.attribute, value: x.value, priority: x.priority });
  return out;
}
