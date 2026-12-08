/**
 * Weapon data from the Python reference JSON (gamefiles/json). Skipped without game files.
 * Expected values are from the Fextralife wiki (datamined) and the game.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Value } from "../src/lib/bindict";
import {
  cleanText,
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
    expect(w.reloadSeconds).toBe(4);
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
});

describe("cleanText", () => {
  it("removes text markup", () => {
    expect(cleanText("#t(武器)SN700")).toBe("SN700");
    expect(cleanText("for #[k=b7]5 minutes#[k].")).toBe("for 5 minutes.");
  });
});
