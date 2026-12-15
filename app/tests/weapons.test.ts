/**
 * Weapon data from the Python reference JSON (gamefiles/json). Skipped without game files.
 * Expected values are from the Fextralife wiki (datamined) and the game.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Value } from "../src/lib/bindict";
import {
  loadMeleeWeapons,
  loadWeapons,
  rawText,
  type Weapon,
} from "../src/lib/weapons";

const JSON_DIR = path.resolve(__dirname, "../../gamefiles/json");
const have = fs.existsSync(
  path.join(JSON_DIR, "game_common/data/gun_blueprint_data.json"),
);

async function getTable(key: string): Promise<Value> {
  const [kind, name] = key.split("/");
  const dir = { data: "game_common/data", client: "client_data" }[kind]!;
  return JSON.parse(
    fs.readFileSync(path.join(JSON_DIR, dir, name + ".json"), "utf8"),
  );
}

describe.skipIf(!have)("weapons", () => {
  let weapons: Weapon[] = [];
  const byId = (id: string) => weapons.find((w) => w.id === id)!;

  it("loads the ranged weapons", async () => {
    weapons = await loadWeapons(getTable);
    expect(weapons.length).toBeGreaterThan(90);
    expect(new Set(weapons.map((w) => rawText(w.name))).size).toBe(
      weapons.length,
    );
  });

  it("reads tiers, fire rate, magazine, range and reload (M82A1)", () => {
    const w = byId("13531101");
    expect(rawText(w.name)).toBe("M82A1");
    expect(w.tiers.map((t) => t.attack)).toEqual([152, 234, 374, 584, 888]);
    expect([w.rpm, w.magazine, w.range, w.reloadStat]).toEqual([85, 8, 55, 24]);
    // the reload of the template reload_sr with reload_loop_affix_value 24 (the table: 4 s)
    expect(w.reloadSeconds).toBeCloseTo(
      0.00012 * 24 * 24 - 0.034 * 24 + 4.85,
      9,
    );
    expect(w.reload).toEqual({
      loop: w.reloadSeconds,
      front: 0,
      back: 0,
      emptyRate: 1,
      perRound: false,
    });
    expect(w.falloff).toEqual({
      fullRange: 55,
      minRange: 100.1,
      minFactor: 0.1,
    });
    expect(w.pellets).toBe(1);
  });

  it("reads crit, weakspot and stars (AWS.338 - Bullseye)", () => {
    const w = byId("13521401");
    expect(w.tiers.map((t) => t.attack)).toEqual([316, 486, 778, 1216, 1848]);
    expect(w.stars).toHaveLength(6);
    expect(w.stars[0]).toMatchObject({
      star: 1,
      attackRatio: 1,
      critRate: 0.02,
      critDmg: 0.26,
      weakspotDmg: 0.95,
    });
    expect(w.stars[5].attackRatio).toBe(1.25);
    expect(w.trait?.code).toBe("WS15503");
  });

  it("reads pellets (ACS12 - Corrosion)", () => {
    const w = byId("13231301");
    expect(w.pellets).toBe(5);
    expect(w.tiers.map((t) => t.attack)).toEqual([36, 55, 88, 138, 210]);
    expect([w.rpm, w.magazine]).toEqual([180, 8]);
  });
  it("reads the switch times of a gun (SN700 - Finale)", () => {
    const w = byId("13512301");
    // gun_base_params_data: equip_gun_time, unequip_gun_time, shoot_back_swing_time
    expect(w.equipTime).toBeCloseTo(0.55265, 5);
    expect(w.unequipTime).toBeCloseTo(0.2271, 5);
    expect(w.recovery).toBeCloseTo(0.3, 5);
  });

  it("loads the melee weapons (Long Axe: Fortress Warfare)", async () => {
    const melee = await loadMeleeWeapons(getTable);
    // 22 melee weapons without the test items
    expect(melee.length).toBe(22);
    expect(melee.some((m) => /测试/.test(rawText(m.name)))).toBe(false);
    const axe = melee.find((m) => m.id === "13931301")!;
    expect(axe.tiers.map((x) => x.attack)).toEqual([216, 332, 531, 830, 1262]);
    expect(axe.stars.map((x) => x.attackRatio)).toEqual([
      1, 1.05575, 1.1115, 1.16725, 1.223,
    ]);
    expect(axe.stars[0]).toMatchObject({
      critRate: 0.05,
      critDmg: 0.25,
      weakspotDmg: 0.2,
    });
    // close_weapon_type 4: light combo 1.2 / 1.2 / 1.3 / 1.5, heavy 2.5
    expect(axe.closeType).toBe(4);
    expect(axe.comboRates).toEqual([1.2, 1.2, 1.3, 1.5]);
    expect(axe.heavyRate).toBe(2.5);
    expect(axe.trait).toMatchObject({
      buffId: 590001900,
      keywordStatus: 305,
      keywordBuffId: 110600000,
    });
    // equip_posture_data "heavyaxe": change_take_out_time / change_take_in_time
    expect([axe.equipTime, axe.unequipTime]).toEqual([0.5, 0.36]);
    expect(axe.weaponType).toBe(9);
    // Warning Sign: The Bull's Eye with the light combo
    expect(melee.find((m) => m.id === "13930301")?.trait?.keywordStatus).toBe(
      304,
    );
  });
});
