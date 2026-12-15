/**
 * Mod effects evaluated from buff logic trees (gamefiles/scripts_out). The data tests
 * are skipped without game files. Expected values: the English effect texts.
 */
import { describe, expect, it } from "vitest";
import {
  BuffEvaluator,
  effectValue,
  entryEffect,
  modelEffects,
  type AttrEffect,
  type BuffEffect,
} from "../src/lib/buff-effects";
import { loadMods } from "../src/lib/mods";
import { getTable, haveGameData } from "./game-tables";

const effect = (e: Partial<AttrEffect>): AttrEffect => ({
  attr: "attack_type_dam_add_rate_remote",
  bucket: "weaponDmg",
  value: 0,
  perStack: 0,
  maxStacks: 0,
  duration: 0,
  conditions: [],
  target: "self",
  ...e,
});

describe("effect values", () => {
  it("uses stacks and uptime", () => {
    const e = effect({ value: 0.05, perStack: 0.04, maxStacks: 5 });
    expect(effectValue(e, { on: true, stacks: 5, uptime: 1 })).toBeCloseTo(
      0.25,
    );
    expect(effectValue(e, { on: true, stacks: 9, uptime: 0.5 })).toBeCloseTo(
      0.125,
    );
    expect(effectValue(e, { on: false, stacks: 5, uptime: 1 })).toBe(0);
  });
});

/** Compact form for comparisons: [attr, value, perStack, maxStacks, duration, conditions]. */
const short = (r: BuffEffect) =>
  r.effects.map((e) => [
    e.attr,
    Math.round(e.value * 1e4) / 1e4,
    Math.round(e.perStack * 1e4) / 1e4,
    e.maxStacks,
    e.duration,
    e.conditions.map((c) => c.id + (c.value ?? "")).join(","),
  ]);

describe.skipIf(!haveGameData)("buff effects from the logic trees", () => {
  const ev = new BuffEvaluator(getTable);

  it("Bullet Siphon: +4 % Weapon DMG per 5 bullets, up to 5; level 5 adds 5 %", async () => {
    const l1 = await ev.evaluate(589313000, 1);
    expect(l1.kind).toBe("auto");
    expect(short(l1)).toEqual([
      ["attack_type_dam_add_rate_remote", 0, 0.04, 5, 0, "magazine"],
    ]);
    const l5 = await ev.evaluate(589313000, 5);
    expect(short(l5)).toEqual([
      ["attack_type_dam_add_rate_remote", 0.05, 0, 0, 0, ""],
      ["attack_type_dam_add_rate_remote", 0, 0.04, 5, 0, "magazine"],
    ]);
  });

  it("Precise Strike: weakspot hit, Weakspot DMG +12 % for 3 s, 3 stacks", async () => {
    const r = await ev.evaluate(589111000, 5);
    expect(short(r)).toEqual([["weak_dam_rate", 0, 0.12, 3, 3, "hit"]]);
  });

  it("First-Move Advantage: after reloading, Crit Rate +10 %, Crit DMG +20 % for 2 s", async () => {
    const r = await ev.evaluate(589113000, 5);
    expect(short(r)).toEqual([
      ["crit_rate", 0.1, 0, 0, 2, "reload"],
      ["crit_dam_rate", 0.2, 0, 0, 2, "reload"],
    ]);
  });

  it("Deadshot: +5 % Crit DMG per crit, up to 9 stacks (45 %)", async () => {
    const r = await ev.evaluate(589314000, 5);
    expect(short(r)).toEqual([["crit_dam_rate", 0, 0.05, 9, 0, "counter"]]);
  });

  it("Against All Odds: stacks are capped by the buff stack limit (3)", async () => {
    const r = await ev.evaluate(589418000, 5);
    expect(
      short(r).filter((e) => e[0] === "attack_type_dam_add_rate_remote"),
    ).toEqual([
      ["attack_type_dam_add_rate_remote", 0.1, 0, 0, 0, ""],
      ["attack_type_dam_add_rate_remote", 0, 0.05, 3, 5, "counter"],
    ]);
  });

  it("Head-on Conflict: DMG reduction only, not in the damage model", async () => {
    const r = await ev.evaluate(589216000, 5);
    expect(r.kind).toBe("text");
    expect(short(r)).toEqual([
      ["ignore_dam_rate", 0.1, 0, 0, 0, "nearby7"],
      ["ignore_dam_rate", 0.1, 0, 0, 5, "hurt"],
    ]);
  });

  it("First Electrocution: special logic, text only", async () => {
    const r = await ev.evaluate(589623000, 5);
    expect(r.kind).toBe("text");
    expect(modelEffects(r)).toEqual([]);
  });

  it("Targeted Strike: crit against marked targets", async () => {
    const r = await ev.evaluate(589617000, 5);
    expect(modelEffects(r).map((e) => [e.bucket, e.value])).toEqual([
      ["vs.mark.critRate", 0.1],
      ["vs.mark.critDmg", 0.25],
    ]);
    // the bucket counts only while the target has the mark (the condition names the status)
    expect(r.effects[0].conditions).toContainEqual({
      id: "targetStatus",
      status: "mark",
    });
  });

  it("DMG Boost sub-attribute: level variant trees (buff (B + L) × 100)", async () => {
    expect(short(await ev.evaluate(589720000, 3))).toEqual([
      ["attack_type_dam_add_rate_remote", 0.036, 0, 0, 0, ""],
      ["attack_type_dam_add_rate_dot", 0.036, 0, 0, 0, ""],
    ]);
  });

  it("evaluates a share of all core effects", async () => {
    const data = await loadMods(getTable);
    const mains = [...new Set(data.mods.map((m) => m.mainEntry))];
    const kinds = await Promise.all(
      mains.map(async (n) => {
        const e = data.entry(n, 5);
        return e ? (await entryEffect(ev, e)).kind : "none";
      }),
    );
    expect(mains.length).toBe(102);
    // 26 of 102 at the time of writing (game version svn 2464723)
    expect(kinds.filter((k) => k === "auto").length).toBeGreaterThanOrEqual(24);
  });
});
