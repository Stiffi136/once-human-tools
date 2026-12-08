/**
 * Keywords (weapon traits) from the game data. Skipped without game files. Expected values:
 * the keyword buff descriptions (buff_level_data) and the English trait texts.
 */
import { describe, expect, it } from "vitest";
import {
  BuffEvaluator,
  entryEffect,
  type BuffEffect,
} from "../src/lib/buff-effects";
import {
  keywordBonusesOf,
  keywordOfStatus,
  loadKeywords,
  modHost,
  traitTrigger,
  type KeywordData,
} from "../src/lib/keywords";
import { emptyTotals, loadMods } from "../src/lib/mods";
import { loadWeapons, rawText, type Weapon } from "../src/lib/weapons";
import { englishTranslator, getTable, haveGameData } from "./game-tables";

describe("keyword bonuses", () => {
  it("adds the keyword buckets and the buckets for all keywords", () => {
    const t = emptyTotals();
    t["kw.burn.dmg"] = 0.2;
    t["kw.all.dmg"] = 0.1;
    t["kw.surge.dmg"] = 0.5;
    t["kw.burn.stacks"] = 2;
    const b = keywordBonusesOf(t, "burn");
    expect(b.dmg).toBeCloseTo(0.3);
    expect(b.stacks).toBe(2);
    expect(b.chance).toBe(0);
  });
});

/** Compact form: [attr, bucket, value, perStack, maxStacks, duration, target]. */
const short = (r: BuffEffect) =>
  r.effects.map((e) => [
    e.attr,
    e.bucket,
    Math.round(e.value * 1e4) / 1e4,
    Math.round(e.perStack * 1e4) / 1e4,
    e.maxStacks,
    e.duration,
    e.target,
  ]);

describe.skipIf(!haveGameData)("keywords from the game data", () => {
  const ev = new BuffEvaluator(getTable);
  const tr = englishTranslator();
  let kw: KeywordData;
  let weapons: Weapon[] = [];
  const weapon = (name: string) =>
    weapons.find((w) => rawText(w.name) && tr(w.name) === name)!;

  it("reads names and base values (keyword buff descriptions)", async () => {
    kw = await loadKeywords(getTable);
    const burn = kw.byId.get("burn")!;
    expect(tr(burn.name)).toBe("Burn");
    // "every 0.5 s 12 % Psi Intensity, 6 s, up to 5 stacks; no crit"
    expect(burn.params).toMatchObject({
      kind: "dot",
      element: "blaze",
      base: 0.12,
      stacks: 5,
      tick: 0.5,
    });
    expect(burn.params.duration).toBe(6);
    expect(burn.params.critEnable).toBe(false);
    // "60 % Attack as weapon DMG to another part; can crit"
    expect(kw.byId.get("shrapnel")!.params).toMatchObject({
      kind: "hit",
      base: 0.6,
      critEnable: true,
    });
    expect(kw.byId.get("bounce")!.params).toMatchObject({
      kind: "hit",
      base: 0.4,
      critEnable: true,
    });
    expect(kw.byId.get("surge")!.params).toMatchObject({
      kind: "burst",
      element: "shock",
      base: 0.5,
    });
    expect(kw.byId.get("bomber")!.params).toMatchObject({
      kind: "burst",
      element: "blast",
      base: 1.2,
    });
    expect(kw.byId.get("vortex")!.params).toMatchObject({
      kind: "dot",
      element: "frost",
      base: 0.5,
      tick: 0.5,
    });
    expect(kw.byId.get("bullseye")!.params).toMatchObject({
      kind: "buff",
      base: 0.08,
      duration: 12,
    });
    expect(kw.byId.get("fastGunner")!.params).toMatchObject({
      base: 0.01,
      stacks: 5,
      duration: 2,
    });
    expect(kw.byStatus.get(301)?.spec.id).toBe("burn");
  });

  it("links weapons to their keyword and reads the trigger chance", async () => {
    weapons = await loadWeapons(getTable);
    const check = async (name: string, id: string, chance: number) => {
      const w = weapon(name);
      expect(w, name).toBeTruthy();
      const k = keywordOfStatus(kw, w.trait?.keywordStatus);
      expect(k?.spec.id).toBe(id);
      const t = await traitTrigger(ev, w.trait!.buffId, k!.buffId);
      expect(t.kind).toBe(chance < 1 ? "chance" : "hit");
      expect(t.chance).toBeCloseTo(chance);
      expect(t.usesChanceBonus).toBe(true);
    };
    // "On hit, 27 % chance to apply Burn"
    await check("ACS12 - Pyroclasm Starter", "burn", 0.27);
    // "When a weapon hits, there is a 80 % chance to trigger Power Surge"
    await check("ACS12 - Corrosion", "surge", 0.8);
    // "On hit, 30 % chance to trigger Shrapnel" (weakspot chance ignored)
    await check("KAM - Pioneer", "shrapnel", 0.3);
  });

  it("evaluates weapon mod effects that live in the keyword trees", async () => {
    const mods = await loadMods(getTable);
    const core = async (entry: number, genre: number) =>
      entryEffect(ev, mods.entry(entry, 5)!, modHost(kw, genre));
    // Shoot Out: "When triggering Fast Gunner, Weapon DMG +1.5 % for 10 s, up to 20 stacks"
    expect(short(await core(10901, 307))).toEqual([
      [
        "attack_type_dam_add_rate_remote",
        "weaponDmg",
        0,
        0.015,
        20,
        10,
        "self",
      ],
    ]);
    // Super Charged: "Unstable Bomber DMG +5 % for 3 s, up to 6 times"
    expect(short(await core(10801, 306))).toEqual([
      [
        "keyword_proc_dam_add_rate_blast",
        "kw.bomber.dmg",
        0,
        0.05,
        6,
        3,
        "self",
      ],
    ]);
    // Static Shock: "Power Surge Status duration -50 %, and Power Surge DMG +20 %"
    expect(short(await core(10303, 302))).toEqual([
      ["keyword_proc_dam_add_rate_surge", "kw.surge.dmg", 0.2, 0, 0, 0, "self"],
      [
        "tag_debuff_time_extend_add_rate_surge",
        "kw.surge.duration",
        -0.5,
        0,
        0,
        0,
        "self",
      ],
    ]);
    // Hunter's Perk lowers the marked enemy's DMG against Metas: not our bonus
    expect((await core(10502, 304)).kind).toBe("text");
  });

  it("counts the weapon core effects in the damage model", async () => {
    const mods = await loadMods(getTable);
    const seen = new Set<number>();
    let auto = 0;
    for (const m of mods.mods) {
      if (m.slot !== "weapon" || seen.has(m.mainEntry)) continue;
      seen.add(m.mainEntry);
      const r = await entryEffect(
        ev,
        mods.entry(m.mainEntry, 5)!,
        modHost(kw, m.genre),
      );
      if (r.kind === "auto") auto++;
    }
    expect(seen.size).toBe(36);
    expect(auto).toBeGreaterThanOrEqual(19);
  });
});
