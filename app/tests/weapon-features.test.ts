/**
 * The weapon features of the calculator (components/calculator/feature-view.ts, feature-modes.ts):
 * every section of every weapon's mechanic has a statement (rows, or "text only" with a reason),
 * every effect a status; examples (Shrapnel and its triggers and parts, Finale's last bullet, the
 * mark of The Bull's Eye, Burn stacks, text-only parts, the Kukri's kill effects); the simulation
 * follows the trait's effects without changing the damage. See docs/research.md, "Weapon features
 * in the calculator".
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { AttrEffect } from "../src/lib/buff-effects";
import { defaultBuild, type BuildData } from "../src/lib/builds";
import { loadGameContext } from "../src/components/calculator/calc-engine";
import {
  traitViewOf,
  type GameContext,
  type TraitView,
} from "../src/components/calculator/build-calc";
import {
  classifyFeatureEffects,
  featureInfoKey,
  featureKeys,
} from "../src/components/calculator/feature-modes";
import {
  featureViewOf,
  loadFeatureView,
  matchScore,
  numbersOf,
  type FeatureView,
} from "../src/components/calculator/feature-view";
import { simOfBuild } from "../src/components/calculator/sim-calc";
import { killOf, type TreeSupport } from "../src/lib/sim-tree";
import { simulate } from "../src/lib/simulation";
import type { Weapon } from "../src/lib/weapons";
import { getTable, haveGameData, languageTranslator } from "./game-tables";

const effect = (x: Partial<AttrEffect>): AttrEffect => ({
  attr: "attack",
  bucket: "attackPct",
  value: 0,
  perStack: 0,
  maxStacks: 0,
  duration: 0,
  conditions: [],
  target: "self",
  ...x,
});
const support = (x: Partial<TreeSupport>): TreeSupport => ({
  unsupported: [],
  never: [],
  castsKeyword: true,
  buffs: ["100:1"],
  assumed: [],
  ...x,
});
const para = (text: string) => [{ kind: "text" as const, text }];

describe("weapon features without game data", () => {
  it("reads the numbers of a text", () => {
    expect(numbersOf("Weapon DMG +25% for 10 seconds, 0,9 s")).toEqual([
      { n: 25, pct: true },
      { n: 10, pct: false },
      { n: 0.9, pct: false },
    ]);
    // percent: 3 points, a duration and a stack limit: 1 each
    const e = effect({ perStack: 0.05, maxStacks: 4, duration: 10 });
    expect(matchScore(e, numbersOf("+5% for 10 s, up to 4 stacks"))).toBe(5);
    expect(matchScore(e, numbersOf("up to 4 stacks"))).toBe(1);
    // a base multiplier is written as a factor
    const base = effect({ bucket: "kw.vortex.base", value: 0.3 });
    expect(matchScore(base, numbersOf("Factor +30."))).toBe(3);
    expect(matchScore(base, numbersOf("a 30% chance"))).toBe(2);
  });

  it("classifies: trait, keyword, items, text only, undecided", () => {
    const list = [
      effect({ value: 0.2, source: "100:1" }), // static
      effect({
        value: 0.1,
        duration: 3,
        conditions: [{ id: "hit" }],
        source: "100:2",
      }),
      effect({ value: 0.1, conditions: [{ id: "kill" }], source: "100:3" }),
      effect({
        attr: "weapon_stability",
        bucket: "other",
        value: 0.07,
        source: "100:4",
      }),
      effect({
        value: 0.01,
        perStack: 0.01,
        maxStacks: 5,
        source: "110900100:55",
      }),
      effect({
        value: 0.15,
        conditions: [{ id: "buff", buffs: [580901000] }],
        source: "110900100:131",
      }),
      effect({
        value: 0.1,
        conditions: [{ id: "buff", buffs: [290000210] }],
        source: "110400100:3",
        unavailable: { buff: 290000210, event: true },
      }),
      effect({ value: 0.1, source: "100:2" }), // a repeat of source and attribute
    ];
    const c = classifyFeatureEffects(
      list,
      100,
      support({ assumed: ["100:3"] }),
    );
    expect(c.map((x) => [x.origin, x.mode, x.reason ?? ""])).toEqual([
      ["trait", "calculated", ""],
      ["trait", "simulated", ""],
      ["trait", "undecided", ""],
      ["trait", "text", "notInModel"],
      ["keyword", "calculated", ""],
      ["item", "text", ""],
      ["keyword", "text", "event"],
      ["trait", "calculated", ""],
    ]);
    expect(c.map((x) => x.watch)).toEqual([
      false,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(featureKeys(list)[7]).toBe("100:2|attack#2");
    // no tree: static values count, conditional ones are text only
    const none = classifyFeatureEffects(list.slice(0, 2), 100, null);
    expect(none.map((x) => [x.mode, x.reason ?? ""])).toEqual([
      ["calculated", ""],
      ["text", "noTree"],
    ]);
  });

  it("assigns by numbers, keeps a tie in the list, says why a section is empty", () => {
    const v = featureViewOf({
      arm: "main",
      traitBuff: 100,
      paragraphs: [
        para("On hit, 30% chance to trigger Shrapnel."),
        para("Weapon DMG +25% for 10 seconds."),
        para("Crit Rate +12%. Something +12%."),
        para("Shrapnel no longer ignores hit parts."),
      ],
      hasTitle: true,
      keyword: "shrapnel",
      keywordStatus: 312,
      keywordName: "Shrapnel",
      effects: [
        effect({
          bucket: "weaponDmg",
          value: 0.25,
          duration: 10,
          conditions: [{ id: "hit" }],
          source: "100:1",
        }),
        effect({ bucket: "critRate", value: 0.12, source: "100:2" }),
        effect({ bucket: "critRate", value: 0.12, source: "100:3" }),
        effect({ value: 0.5, source: "100:4" }), // no number of the text
      ],
      attrName: (a) => a,
      support: support({}),
    });
    expect(v.sections[0].trigger).toBe(true);
    expect(v.sections[1].effects).toEqual(["100:1|attack"]);
    // two effects on one "12%" of the paragraph that has it twice: both stay
    expect(v.sections[2].effects).toHaveLength(2);
    expect(v.loose).toEqual(["100:4|attack"]);
    expect(v.sections[3].empty).toBe("seeList");
    expect(v.header?.keyword).toBe(true);
  });
});

describe.skipIf(!haveGameData)("weapon features with the game data", () => {
  let g: GameContext;
  const views = new Map<string, { tv: TraitView; f: FeatureView }>();
  const FINALE = "13512301";
  const PIONEER = "13421201";
  const PYRO = "13234301";
  const WILDFIRE = "13111301";
  const OLD_HUNTSMAN = "13211201";
  const ICEBREAKER = "13631201";
  const DUSTY = "13131201";
  const KUKRI = "13910401";

  beforeAll(async () => {
    g = await loadGameContext(
      getTable,
      languageTranslator("en"),
      async () => [],
    );
    const all: Pick<Weapon, "id" | "trait">[] = [
      ...g.weapons.values(),
      ...(g.melee?.values() ?? []),
    ];
    for (const w of all) {
      if (!w.trait?.buffId) continue;
      const tv = await traitViewOf(
        w,
        g.keywords!,
        g.traitNames.get(w.id) ?? "",
        getTable,
      );
      if (!tv) continue;
      const melee = g.melee?.has(w.id);
      const f = await loadFeatureView(
        g.keywords!,
        w,
        tv,
        melee ? "melee" : "main",
        {
          switching: !!melee,
          getTable,
        },
      );
      if (f) views.set(w.id, { tv, f });
    }
  });

  it("every section of every weapon has a statement, every effect a status", () => {
    const guns = [...g.weapons.values()];
    expect(guns.length).toBeGreaterThanOrEqual(99);
    const count: Record<string, number> = {};
    const add = (k: string) => (count[k] = (count[k] ?? 0) + 1);
    let sections = 0;
    for (const [id, { tv, f }] of views) {
      expect(f.sections, id).toHaveLength(tv.traitText.paragraphs.length);
      const all = [...(f.header ? [f.header] : []), ...f.sections];
      for (const s of all) {
        sections++;
        const rows =
          s.effects.length + (s.trigger ? 1 : 0) + (s.keyword ? 2 : 0);
        // rows or a reason, never both missing
        expect(rows > 0 || s.empty !== null, id).toBe(true);
        expect(rows > 0 && s.empty !== null, id).toBe(false);
        add(s.empty ? `text:${s.empty}` : "rows");
      }
      for (const k in f.effects) {
        const e = f.effects[k];
        expect(["simulated", "calculated", "undecided", "text"], id).toContain(
          e.mode,
        );
        if (e.mode === "text" && e.origin !== "item")
          expect(e.reason, `${id} ${k}`).toBeTruthy();
        add(`effect:${e.origin}:${e.mode}`);
      }
      // each effect once: in a section, in the list or among the items
      const placed = [...all.flatMap((s) => s.effects), ...f.loose, ...f.items];
      expect(placed.sort(), id).toEqual(Object.keys(f.effects).sort());
      if (f.keyword)
        expect(
          all.filter((s) => s.trigger),
          id,
        ).toHaveLength(1);
    }
    // game version svn 2464723 (see docs/research.md "Weapon features in the calculator")
    expect(views.size).toBeGreaterThanOrEqual(75);
    expect(sections).toBeGreaterThanOrEqual(280);
    expect(count.rows).toBeGreaterThan(count["text:seeList"] ?? 0);
  });

  it("the panel and the plan of the simulation classify the trait's effects alike (every gun)", async () => {
    let followed = 0;
    for (const w of g.weapons.values()) {
      const v = views.get(w.id)?.f;
      if (!v) continue;
      const b = defaultBuild();
      b.weaponId = w.id;
      b.sim.duration = "5";
      const sim = (await simOfBuild(g, b))!;
      const want: Record<string, string> = {};
      for (const k in v.effects)
        if (v.effects[k].watch)
          want[featureInfoKey("main", k)] = v.effects[k].mode;
      const got: Record<string, string> = {};
      for (const k in sim.featureInfo) got[k] = sim.featureInfo[k].mode;
      expect(got, w.id).toEqual(want);
      followed += Object.keys(got).length;
    }
    expect(followed).toBeGreaterThan(50);
  });

  it("SN700 - Finale: the trigger, Reverb's hit parts, the last bullet, the extra triggers in the list", () => {
    const { f } = views.get(FINALE)!;
    expect(f.treeTrigger).toBe(true);
    expect(f.sections[0].trigger).toBe(true);
    const attrs = (i: number) =>
      f.sections[i].effects.map((k) => f.effects[k].effect.attr);
    expect(attrs(1)).toContain("tag_bullet_body_type_num_shrap");
    expect(f.effects[f.sections[1].effects[0]].mode).toBe("simulated");
    // stability, recoil: text only
    expect(
      f.sections[1].effects
        .filter((k) => f.effects[k].mode === "text")
        .map((k) => f.effects[k].reason),
    ).toEqual(["notInModel", "notInModel", "notInModel"]);
    // the last bullet: Attack +5 % per Reverb stack
    expect(attrs(2)).toEqual(["attack"]);
    expect(f.effects[f.sections[2].effects[0]].mode).toBe("simulated");
    // "triggers again as often as Reverb has stacks": no number to match, the list
    expect(f.loose.map((k) => f.effects[k].effect.attr)).toEqual([
      "keyword_proc_time_shrap",
    ]);
    expect(f.sections[3].empty).toBe("seeList");
  });

  const build = (id: string, patch: (b: BuildData) => void = () => {}) => {
    const b = defaultBuild();
    b.weaponId = id;
    b.bonuses.weakspotHitRate = "30";
    b.bonuses.psi = "550";
    patch(b);
    return b;
  };

  it("SN700 - Finale in the fight: triggers, parts and the last bullet have their activity; the damage does not change", async () => {
    const sim = (await simOfBuild(g, build(FINALE)))!;
    const { f } = views.get(FINALE)!;
    expect(sim.procs).toBeGreaterThan(0);
    expect(sim.procHits?.parts ?? 0).toBeGreaterThan(1);
    const info = (i: number) =>
      sim.featureInfo[featureInfoKey("main", f.sections[i].effects[0])];
    expect(info(1).mode).toBe("simulated");
    expect(info(1).active).toBeGreaterThan(0.1);
    expect(info(2).active).toBeGreaterThan(0);
    expect(info(2).stacks).toBeGreaterThan(0);
    const extra = sim.featureInfo[featureInfoKey("main", f.loose[0])];
    // the extra triggers of the last bullet: their change lasts only for the hit (the samples of
    // the activity every 0.1 s do not see it), the extra hits show them
    expect(extra.mode).toBe("simulated");
    expect(sim.procHits!.count).toBeGreaterThan(1);
    expect(sim.extraHits).toBeGreaterThan(0);
    // so it is shown by its events: activations on the last bullets (of all the last bullets of
    // the fight), 3 extra triggers each; Reverb builds up stacks over time: a lasting buff
    expect(extra.eventBound).toBe(true);
    expect(extra.activations).toBeGreaterThan(0);
    expect(extra.onLastBullet).toBe(extra.activations);
    expect(extra.lastBullets).toBeGreaterThan(extra.activations!);
    expect(extra.startValue).toBe(3);
    expect(extra.consumed).toBeGreaterThan(0);
    expect(info(1).eventBound).toBe(false);
    // "+5 % per stack on the last bullet" has the tag "on a shot": events as well
    expect(info(2).eventBound).toBe(true);
    expect(info(2).onLastBullet).toBeGreaterThan(0);
    // the followed effects only watch: the same damage without them
    const bare = (await simOfBuild(g, build(FINALE), (input, st) =>
      Promise.resolve(
        simulate(
          {
            ...input,
            watch: (input.watch ?? []).filter((x) => !x.id.startsWith("feat:")),
          },
          st,
        ),
      ),
    ))!;
    expect(
      bare.featureInfo[featureInfoKey("main", f.loose[0])].active,
    ).toBeUndefined();
    expect(bare.total).toBe(sim.total);
  });

  it("KAM - Pioneer: the trigger by chance in the tree, Shrapnel DMG +60 % calculated", () => {
    const { f } = views.get(PIONEER)!;
    expect(f.sections[0].trigger).toBe(true);
    const e = f.effects[f.sections[1].effects[0]];
    expect([e.effect.bucket, e.effect.value, e.mode]).toEqual([
      "kw.shrapnel.dmg",
      0.6,
      "calculated",
    ]);
  });

  it("The Bull's Eye: the mark's share of the fight, DMG against the marked target while it has it", async () => {
    const { f } = views.get(OLD_HUNTSMAN)!;
    const k = f.sections[1].effects[0];
    expect([f.effects[k].effect.bucket, f.effects[k].mode]).toEqual([
      "vs.mark",
      "simulated",
    ]);
    const sim = (await simOfBuild(g, build(OLD_HUNTSMAN)))!;
    const share = sim.statusShare.mark ?? 0;
    expect(share).toBeGreaterThan(0.5);
    // the effect is on all the time; it counts while the target has the mark
    expect(sim.featureInfo[featureInfoKey("main", k)].active).toBeCloseTo(
      share,
      2,
    );
    // DE.50 - Wildfire: its own branches are trait effects, the mod branches items
    const w = views.get(WILDFIRE)!.f;
    expect(w.items.length).toBeGreaterThan(0);
    expect(w.header?.keyword).toBe(true);
  });

  it("Burn: the stacks of the keyword in the fight; the Deviant Particles are text only", async () => {
    const { f } = views.get(PYRO)!;
    expect(f.sections[0].trigger).toBe(true);
    expect(f.sections[1].empty).not.toBeNull();
    expect(f.blocked).toContain("NodeCreateEngineBall");
    const sim = (await simOfBuild(g, build(PYRO)))!;
    const kw = sim.stacks.find((x) => x.key === "kw")!;
    const on = kw.values.filter((x) => x > 0);
    expect(on.reduce((a, b) => a + b, 0) / on.length).toBeGreaterThan(1);
    expect(sim.statusShare.burn ?? 0).toBeGreaterThan(0.5);
    // "Blaze DMG +20 %": always on; "+8 % per stack after consuming charges": undecided, not counted
    const s3 = f.sections[3].effects.map((k) => f.effects[k]);
    expect(s3.map((x) => x.mode)).toEqual(["calculated", "undecided"]);
    const undecided = sim.featureInfo[featureInfoKey("main", s3[1].key)];
    expect(undecided.mode).toBe("undecided");
    expect(undecided.active ?? 0).toBe(0);
  });

  it("text only: a sentence without a value of the model, a keyword effect outside the model", () => {
    const dusty = views.get(DUSTY)!.f;
    expect(dusty.sections[1].empty).toBe("noValue");
    const ice = views.get(ICEBREAKER)!.f;
    expect(ice.sections[0].trigger).toBe(true);
    const temp = ice
      .header!.effects.map((k) => ice.effects[k])
      .find((x) => x.effect.attr === "dynamic_temperature")!;
    expect([temp.mode, temp.reason]).toEqual(["text", "notInModel"]);
  });

  it("Kukri: the kill effects are undecided without kills, simulated with the kill switch", async () => {
    const w = g.melee!.get(KUKRI)!;
    const tv = (await traitViewOf(w, g.keywords!, "", getTable))!;
    const off = (await loadFeatureView(g.keywords!, w, tv, "melee", {
      switching: true,
      getTable,
    }))!;
    const modes = (v: FeatureView) =>
      Object.values(v.effects)
        .filter((x) => x.origin === "trait")
        .map((x) => x.mode);
    expect(modes(off)).toEqual(["undecided", "undecided", "undecided"]);
    const on = (await loadFeatureView(g.keywords!, w, tv, "melee", {
      switching: true,
      kills: [killOf(false), killOf(true)],
      getTable,
    }))!;
    expect(modes(on)).toContain("simulated");
    // the melee weapon of a loadout: its effects in the fight
    const b = build(PIONEER, (x) => {
      x.loadout.melee = {
        ...x.loadout.melee,
        use: true,
        weaponId: KUKRI,
        kill: true,
      };
    });
    const sim = (await simOfBuild(g, b))!;
    const keys = Object.keys(sim.featureInfo).filter((k) =>
      k.startsWith("feat:melee:"),
    );
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.some((k) => (sim.featureInfo[k].active ?? 0) > 0)).toBe(true);
  });
});
