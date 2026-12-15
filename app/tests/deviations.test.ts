/**
 * Combat deviations: the formulas of the texts, the loader against the raw tables and the logic
 * trees (gamefiles/; skipped without them), the calculation of a chosen deviation (its debuff
 * on the target, traits, own hits), the switch and the migration of older builds.
 */
import { describe, expect, it } from "vitest";
import {
  armorContext,
  emptyArmorResult,
} from "../src/components/calculator/armor-view";
import {
  computeBuild,
  evaluateBuild,
  type GameContext,
} from "../src/components/calculator/build-calc";
import {
  chooseDeviation,
  clearDeviation,
  computeDeviation,
  deviationContext,
  skillText,
  toggleTrait,
} from "../src/components/calculator/deviation-view";
import { modContext } from "../src/components/calculator/mod-view";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { loadArmor } from "../src/lib/armor";
import { BuffEvaluator } from "../src/lib/buff-effects";
import {
  addInventoryItem,
  buildItems,
  cloneBuild,
  defaultBuild,
  defaultDeviationState,
  restoreBuild,
  restoreDeviationState,
  sameBuild,
  type BuildData,
} from "../src/lib/builds";
import { gameText } from "../src/lib/data";
import {
  deviationBonuses,
  formulaParts,
  formulaValue,
  loadDeviations,
  skillEffects,
  targetWith,
  type DeviationData,
} from "../src/lib/deviations";
import { loadKeywords } from "../src/lib/keywords";
import { loadMods } from "../src/lib/mods";
import { richPlain } from "../src/lib/rich-text";
import { DUMMY_TARGET } from "../src/lib/target";
import { loadWeapons } from "../src/lib/weapons";
import {
  getTable,
  haveGameData,
  languageTranslator,
  treeKeys,
} from "./game-tables";

type Rows = Record<string, Record<string, unknown>>;

describe("formulas of the skill texts", () => {
  it("evaluates normal_skill_val_desc at a rating", () => {
    expect(formulaValue("18.9+deviation_degree*6.3", 1)).toBeCloseTo(25.2, 9);
    expect(formulaValue("18.9+deviation_degree*6.3", 5)).toBeCloseTo(50.4, 9);
    expect(formulaValue("5", 3)).toBe(5);
    expect(formulaValue("(2+deviation_degree)/2", 4)).toBe(3);
    expect(formulaValue("2+foo", 1)).toBeNaN();
    expect(formulaParts("7+deviation_degree*1")).toEqual({
      fixed: 7,
      perRating: 1,
    });
    expect(formulaParts("deviation_degree*deviation_degree")).toBeNull();
  });

  it("prefers tree changes with the numbers of the text, else the text's numbers", () => {
    const tree = {
      attr: "element_type_ignore_dam_rate_fire",
      target: "enemy" as const,
      sym: { fixed: -0.147, perRating: -0.049 },
      duration: 5,
      buffId: 1,
    };
    const other = {
      ...tree,
      attr: "attack_type_ignore_dam_rate_dot",
      sym: { fixed: -0.18, perRating: -0.06 },
      buffId: 2,
    };
    // Pyro Dino: the "_pve" tree has other numbers than the text: left out
    const a = skillEffects([tree, other], ["14.7+deviation_degree*4.9"]);
    expect(a.skill.map((s) => s.attr)).toEqual([tree.attr]);
    expect(a.skill[0].matchesText).toBe(true);
    expect(a.textOnly).toBe(false);
    // a battle formula: the numbers of the only rated formula of the text, as a reduction
    const b = skillEffects(
      [{ ...other, sym: "formula" }],
      ["18.75+deviation_degree*6.25"],
    );
    expect(b.skill[0]).toMatchObject({
      from: "text",
      fixed: -0.1875,
      perRating: -0.0625,
    });
    // a reduction cast on the summon's owner does not count for the player
    const c = skillEffects(
      [{ ...tree, target: "self" }],
      ["14.7+deviation_degree*4.9"],
    );
    expect(c.skill).toEqual([]);
    expect(c.textOnly).toBe(true);
  });

  it("adds the changes of the target to the build's target", () => {
    const t = targetWith(DUMMY_TARGET, {
      weakspotDmgReduction: -0.504,
      blaze: -0.392,
      weaponResist: -0.5,
    });
    expect(t.weakspotDmgReduction).toBeCloseTo(-0.504, 9);
    expect(t.resist.blaze).toBeCloseTo(-0.392, 9);
    expect(t.resist.frost).toBe(0);
    expect(t.weaponResist).toBe(-0.5);
    expect(targetWith(DUMMY_TARGET, null)).toBe(DUMMY_TARGET);
  });
});

/** A deviation without game data: a weakspot debuff, own hits, one trait. */
const SYNTHETIC: DeviationData = {
  list: [
    {
      id: "1",
      name: "Moth",
      icons: [],
      model: "01",
      roles: ["damage", "buff"],
      normal: {
        name: "Bite",
        text: "Weakspot DMG taken +{0}% for {1}s.",
        values: ["18.9+deviation_degree*6.3", "5"],
      },
      control: { name: "Go", text: "Attack." },
      skills: [],
      skill: [
        {
          attr: "ignore_weak_dam_rate",
          target: "enemy",
          fixed: -0.189,
          perRating: -0.063,
          duration: 5,
          from: "tree",
          matchesText: true,
          buffId: 9,
        },
      ],
      textOnly: false,
      attacks: [
        {
          tree: "t",
          attackType: 4,
          element: 0,
          keyword: 0,
          multiplier: 2,
          assumed: [],
        },
      ],
      inherit: [
        { level: 1, factor: 2.5 },
        { level: 60, factor: 6.25 },
      ],
      variants: [],
    },
  ],
  byId: new Map(),
  traits: [
    {
      id: "300010",
      name: "Crack Shot",
      text: "Weapon DMG +5%",
      type: 3,
      typeName: "Combat",
      quality: 3,
      group: 3,
      buffId: 5,
      effect: {
        kind: "auto",
        unresolved: false,
        effects: [
          {
            attr: "attack_type_dam_add_rate_remote",
            bucket: "weaponDmg",
            value: 0.05,
            perStack: 0,
            maxStacks: 0,
            duration: 0,
            conditions: [],
            target: "self",
          },
        ],
      },
      only: null,
    },
    {
      id: "300011",
      name: "Psychic Kid",
      text: "Status DMG +5%",
      type: 3,
      typeName: "Combat",
      quality: 3,
      group: 3,
      buffId: 6,
      effect: { kind: "text", unresolved: false, effects: [] },
      only: null,
    },
  ],
  traitById: new Map(),
  levels: [1, 60],
  attrName: (a) => a,
};
SYNTHETIC.byId.set("1", SYNTHETIC.list[0]);
for (const t of SYNTHETIC.traits) SYNTHETIC.traitById.set(t.id, t);

describe("a chosen deviation (synthetic data)", () => {
  const ctx = deviationContext(SYNTHETIC, null);

  it("gives its debuff at the rating, the trait buff and its own hits", () => {
    const s = { ...defaultDeviationState(), id: "1", on: true };
    s.traits = ["300010"];
    const r = deviationBonuses(SYNTHETIC, s);
    expect(r.target.weakspotDmgReduction).toBeCloseTo(-0.504, 9);
    expect(r.bonuses).toEqual([
      {
        bucket: "weaponDmg",
        attr: "attack_type_dam_add_rate_remote",
        value: 0.05,
      },
    ]);
    // level 60: 6.25 × the tree's 2 per point of Psi Intensity, one hit every 2 s
    expect(r.own).toMatchObject({ attackPerPsi: 12.5, interval: 2 });
    s.rating = 1;
    s.level = 30;
    s.interval = "1,5";
    s.effects["deviation:skill:0"] = { on: true, stacks: 0, uptime: 0.5 };
    const r2 = deviationBonuses(SYNTHETIC, s);
    expect(r2.target.weakspotDmgReduction).toBeCloseTo(-0.252 * 0.5, 9);
    expect(r2.own).toMatchObject({ attackPerPsi: 5, interval: 1.5 });
    // own hits half of the fight: half the hits; off: none
    s.effects["deviation:own"] = { on: true, stacks: 0, uptime: 0.5 };
    expect(deviationBonuses(SYNTHETIC, s).own!.interval).toBeCloseTo(3, 9);
    s.effects["deviation:own"] = { on: false, stacks: 0, uptime: 1 };
    expect(deviationBonuses(SYNTHETIC, s).own).toBeNull();
    expect(computeDeviation(ctx, s).view!.ownFull).not.toBeNull();
    delete s.effects["deviation:own"];
    expect(richPlain(computeDeviation(ctx, s).view!.skillRich.paragraphs)).toBe(
      "Weakspot DMG taken +25.2% for 5s.",
    );
  });

  it("counts nothing when it is off or none is chosen", () => {
    const s = { ...defaultDeviationState(), id: "1", on: false };
    const off = computeDeviation(ctx, s);
    expect(off.view).toBeNull();
    expect(off.result).toMatchObject({ bonuses: [], target: {}, own: null });
    s.on = true;
    expect(computeDeviation(ctx, s).result.own).not.toBeNull();
    clearDeviation(s);
    expect(s).toMatchObject({ id: null, on: false, traits: [] });
    expect(computeDeviation(ctx, s).result.own).toBeNull();
  });

  it("chooses: switch on, one trait per group, own bonuses of the deviation", () => {
    const s = defaultDeviationState();
    chooseDeviation(ctx, s, "1");
    expect(s.on).toBe(true);
    expect(toggleTrait(ctx, s, "300010")).toBe("added");
    // same group: replaces
    expect(toggleTrait(ctx, s, "300011")).toBe("added");
    expect(s.traits).toEqual(["300011"]);
    expect(toggleTrait(ctx, s, "300011")).toBe("removed");
    // another deviation starts without the traits of the old one
    toggleTrait(ctx, s, "300010");
    chooseDeviation(ctx, s, "2");
    expect(s.traits).toEqual([]);
    chooseDeviation(ctx, s, "1");
    s.custom["deviation:skill"] = [{ bucket: "critDmg", value: "10" }];
    const r = computeDeviation(ctx, s).result;
    expect(r.totals.critDmg).toBeCloseTo(0.1, 9);
  });
});

describe("builds and the inventory with a deviation", () => {
  it("keeps older builds: no deviation, switched off", () => {
    const old = JSON.parse(JSON.stringify(defaultBuild())) as Record<
      string,
      unknown
    >;
    delete old.deviation;
    const b = restoreBuild(old);
    expect(b.deviation).toEqual(defaultDeviationState());
    expect(b.deviation.on).toBe(false);
    expect(sameBuild(b, defaultBuild())).toBe(true);
    // stored data is cleaned: unknown values get the defaults
    const d = restoreDeviationState({
      id: "99000001",
      on: true,
      rating: 9,
      level: 0,
      traits: ["a", "a", "b", 3, "c", "d"],
      interval: 1.5,
    });
    expect(d).toMatchObject({
      id: "99000001",
      on: true,
      rating: 5,
      level: 1,
      traits: ["a", "b", "c"],
      interval: "1.5",
    });
    expect(restoreDeviationState({ on: true }).on).toBe(false);
  });

  it("puts the deviation into the inventory with rating and traits", () => {
    const b: BuildData = defaultBuild();
    b.deviation = {
      ...defaultDeviationState(),
      id: "99000001",
      rating: 4,
      traits: ["300011", "300010"],
    };
    const items = buildItems(b);
    expect(items).toContainEqual({
      kind: "deviation",
      deviationId: "99000001",
      rating: 4,
      activity: 5,
      traits: ["300010", "300011"],
    });
    const r = addInventoryItem([], items[0]);
    expect(addInventoryItem(r.list, items[0]).added).toBe(false);
    expect(cloneBuild(b).deviation.traits).toEqual(["300011", "300010"]);
  });
});

describe.skipIf(!haveGameData)("combat deviations from the game data", () => {
  let data: DeviationData;
  const tr = languageTranslator("en");
  const en = (v: unknown) => gameText(v as never, tr);

  it("lists one deviation per name of the combat configs", async () => {
    data = await loadDeviations(
      getTable,
      new BuffEvaluator(getTable),
      treeKeys("behavior_sco_me"),
    );
    const configs = (await getTable(
      "data/deviation_combat_config_data",
    )) as Rows;
    const bases = (await getTable("data/deviation_base_data")) as Rows;
    const names = new Set(
      Object.keys(configs)
        .filter((k) => bases[k]?.deviation_type === 3)
        .map((k) => en(bases[k].name)),
    );
    expect(data.list.map((d) => en(d.name)).sort()).toEqual([...names].sort());
    expect(data.list.length).toBeGreaterThan(30); // 35 in svn 2464723
    expect(data.list.every((d) => d.icons.length === 1)).toBe(true);
    expect(data.levels).toContain(60);
  });

  it("Butterfly's Emissary: weakspot debuff by rating and its own hits", async () => {
    const d = data.list.find((x) => en(x.name) === "Butterfly's Emissary")!;
    expect(d.id).toBe("99000001");
    expect(d.roles).toEqual(["damage", "buff"]);
    // tree buff 550000001: ignore_weak_dam_rate −0.189 − 0.063 × rating, 5 s (text: 18.9 + 6.3 × rating)
    expect(d.skill).toEqual([
      expect.objectContaining({
        attr: "ignore_weak_dam_rate",
        target: "enemy",
        fixed: -0.189,
        perRating: -0.063,
        duration: 5,
        matchesText: true,
      }),
    ]);
    expect(d.normal.values).toEqual(["18.9+deviation_degree*6.3", "5"]);
    // behavior_sco_me01_attack_attack: attack × 1.58, dot, physical
    expect(d.attacks[0]).toMatchObject({
      attackType: 4,
      element: 0,
      multiplier: 1.58,
    });
    // combat_inherit_property_data 92000606001: "6.25*skill_power" (level 60)
    const inh = (await getTable("data/combat_inherit_property_data")) as Rows;
    expect(inh["92000606001"].attack).toBe("6.25*skill_power");
    expect(d.inherit.at(-1)).toEqual({ level: 60, factor: 6.25 });
    const r = deviationBonuses(data, {
      ...defaultDeviationState(),
      id: d.id,
      on: true,
    });
    expect(r.target.weakspotDmgReduction).toBeCloseTo(-0.504, 9);
    expect(r.own!.attackPerPsi).toBeCloseTo(9.875, 9);
    const ctx = deviationContext(data, tr);
    expect(
      richPlain(
        computeDeviation(ctx, {
          ...defaultDeviationState(),
          id: d.id,
          on: true,
        }).view!.skillRich.paragraphs,
      ),
    ).toContain("50.4% extra Weakspot DMG for 5s");
    expect(skillText(d, 1, tr)).toContain("25.2");
    // the player's battle skill: Butterfly Swarm (character_active_skill_data, me01_skill01)
    expect(d.skills.map((x) => x.kind)).toEqual(["battle", "ultimate"]);
    expect(en(d.skills[0].name)).toBe("Butterfly Swarm");
  });

  it("Lonewolf's Whisper: Weapon DMG taken from the text, Crack Shot as a trait", () => {
    const d = data.list.find((x) => en(x.name) === "Lonewolf's Whisper")!;
    const remote = d.skill.find(
      (s) => s.attr === "attack_type_ignore_dam_rate_remote",
    )!;
    expect(remote).toMatchObject({ from: "text", target: "enemy" });
    expect(remote.fixed + 5 * remote.perRating).toBeCloseTo(-0.5, 9);
    const crack = data.traitById.get("300010")!;
    expect(en(crack.name)).toBe("Crack Shot");
    // "the deviation is summoned" (summer_checker) holds while it fights: no condition
    expect(crack.effect.effects).toEqual([
      expect.objectContaining({
        attr: "attack_type_dam_add_rate_remote",
        bucket: "weaponDmg",
        value: 0.05,
        conditions: [],
      }),
    ]);
    const own = data.traitById.get("300105")!;
    expect(own.only).toBe(d.id);
    const r = deviationBonuses(data, {
      ...defaultDeviationState(),
      id: d.id,
      on: true,
      traits: ["300010"],
    });
    expect(r.target.weaponResist).toBeCloseTo(-0.5, 9);
    expect(r.bonuses).toContainEqual(
      expect.objectContaining({ bucket: "weaponDmg", value: 0.05 }),
    );
  });

  it("a support deviation has no effect in the model", () => {
    const d = data.list.find((x) => en(x.name) === "Festering Gel")!;
    expect(d.roles).toEqual(["support"]);
    expect(d.skill).toEqual([]);
    expect(d.textOnly).toBe(true);
  });

  it("goes into the result, the simulation and the comparison; off: as without", async () => {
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
      deviation: deviationContext(data, tr, keywords),
      getTable,
    };
    const b = defaultBuild();
    b.weaponId = "13234301"; // ACS12 - Pyroclasm Starter
    b.bonuses.weakspotHitRate = "30";
    b.bonuses.psi = "500";
    const none = (await evaluateBuild(g, b))!;
    const simNone = (await simOfBuild(g, b))!;
    expect(none.deviation).toBe("");
    expect(simNone.split.deviation).toBe(0);
    b.deviation = {
      ...defaultDeviationState(),
      id: "99000001",
      on: true,
      traits: ["300010"],
    };
    const e = (await evaluateBuild(g, b))!;
    expect(e.deviation).toBe("Butterfly's Emissary");
    expect(e.numbers.input.target!.weakspotDmgReduction).toBeCloseTo(-0.504, 9);
    expect(e.numbers.eff.weaponDmg).toBeCloseTo(
      none.numbers.eff.weaponDmg + 0.05,
      9,
    );
    // weakspot hits get more, normal hits only the Weapon DMG of the trait
    expect(e.numbers.r.weakspot / e.numbers.r.normal).toBeGreaterThan(
      none.numbers.r.weakspot / none.numbers.r.normal,
    );
    // own hits: Psi 500 × 9.875 per hit, Status DMG, one every 2 s
    const dev = e.numbers.r.deviation!;
    expect(dev.attack).toBeCloseTo(500 * 9.875, 6);
    expect(dev.dps).toBeCloseTo(dev.average / 2, 9);
    const sim = (await simOfBuild(g, b))!;
    expect(sim.deviationHits).toBe(30); // 60 s, every 2 s
    expect(sim.split.deviation).toBeGreaterThan(0);
    expect(sim.dps).toBeGreaterThan(simNone.dps);
    // the debuff of its hits ("marks the weakspot upon hit … for 5 s"): a window after each hit, from
    // the first one at 1 s on (before: an assumption with the uptime)
    const debuff = sim.effectInfo["deviation:skill:0"];
    expect(debuff?.mode).toBe("simulated");
    expect(debuff?.active).toBeGreaterThan(0.97);
    expect(debuff?.active).toBeLessThan(1);
    // off: the numbers and the simulation of the build without deviation
    b.deviation.on = false;
    const off = (await evaluateBuild(g, b))!;
    expect(off.deviationOff).toBe(true);
    expect(off.numbers.eff).toEqual(none.numbers.eff);
    expect(off.numbers.r.deviation).toBeNull();
    const simOff = (await simOfBuild(g, b))!;
    expect(simOff.dps).toBeCloseTo(simNone.dps, 6);
    // the bare weapon is unchanged by the new code path
    const w = g.weapons.get("13234301")!;
    const plain = computeBuild(w, b, null, [], emptyArmorResult());
    expect(plain.r.deviation).toBeNull();
  });
});
