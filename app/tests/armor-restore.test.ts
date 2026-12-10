/**
 * Restoring a stored armor state (page reload) must give the same hide view and the same
 * bonuses as choosing the hide again (game data in gamefiles/json; skipped without them).
 */
import { describe, expect, it } from "vitest";
import { BuffEvaluator } from "../src/lib/buff-effects";
import { defaultArmorState, restoreArmorState } from "../src/lib/builds";
import { loadArmor } from "../src/lib/armor";
import {
  armorView,
  armorContext,
  armorResult,
} from "../src/components/calculator/armor-view";
import { englishTranslator, getTable, haveGameData } from "./game-tables";

describe.skipIf(!haveGameData)("armor state after a reload", () => {
  it("keeps the hide as calculated, with the same bonuses", async () => {
    const ev = new BuffEvaluator(getTable);
    const ctx = armorContext(
      await loadArmor(getTable, ev),
      englishTranslator(),
    );
    const mask = ctx.items.find((x) => x.slot === "mask")!;
    const hide = ctx.hideItems.find(
      (x) => x.slot === "mask" && x.kind === "auto" && x.id === "30310133", // Starfall Cowhide
    )!;
    expect(hide).toBeTruthy();

    const fresh = defaultArmorState();
    const slot = fresh.slots.find((s) => s.slot === "mask")!;
    slot.id = mask.id;
    slot.hide = hide.id;

    // what the page does: JSON in localStorage, then restoreArmorState
    const restored = restoreArmorState(JSON.parse(JSON.stringify(fresh)));
    const a = armorView(ctx, fresh);
    const b = armorView(ctx, restored);
    const part = b.parts.find((p) => p?.hide)!;
    expect(part.hide!.kind).toBe("auto");
    expect(part.hide!.effects.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
    const sum = (v: typeof a) =>
      armorResult(v, v === a ? fresh : restored).totals;
    expect(sum(b)).toEqual(sum(a));
    expect(sum(b).weaponDmg).toBeGreaterThan(0);
  });
});
