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
import {
  englishTranslator,
  getTable,
  haveGameData,
  languageTranslator,
} from "./game-tables";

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
  it("keeps text, badge and effects of a hide together per slot", async () => {
    // Regression: the same hide family in two slots. After a switch of the slot tab the panel
    // showed the text and badge of the other slot's hide next to the effects of this slot.
    // The view model must give every slot the text, kind and effects of its own slot; the panel
    // passes them to the child components as plain values with a key per slot (armor-panel.tsx).
    const ctx = armorContext(
      await loadArmor(getTable, new BuffEvaluator(getTable)),
      languageTranslator("en"),
    );
    const state = defaultArmorState();
    const put = (slotName: string, hideId: string) => {
      const slot = state.slots.find((s) => s.slot === slotName)!;
      slot.id = ctx.items.find((x) => x.slot === slotName)!.id;
      slot.hide = hideId;
    };
    put("helmet", "30310107"); // Dreamy Rabbit Fur: DMG Reduction while vaulting (text only)
    put("mask", "30310133"); // Starfall Cowhide: Weapon DMG (calculated)
    // the same after a reload
    for (const st of [
      state,
      restoreArmorState(JSON.parse(JSON.stringify(state))),
    ]) {
      const view = armorView(ctx, st);
      for (const part of view.parts) {
        if (!part?.hide) continue;
        const item = ctx.hideItems.find(
          (x) => x.id === part.hide!.id && x.slot === part.slot,
        )!;
        const text = part.hide.rich.paragraphs
          .map((p) => p.map((s) => s.text).join(""))
          .join(" ");
        expect(text).toBe(item.text);
        expect(part.hide.kind).toBe(item.kind);
        expect(part.hide.title).toBe(item.title);
        for (const e of part.hide.effects)
          expect(e.key.startsWith(`hide:${part.slot}:`)).toBe(true);
      }
      const helmet = view.parts.find((p) => p?.slot === "helmet")!.hide!;
      const mask = view.parts.find((p) => p?.slot === "mask")!.hide!;
      expect(helmet.kind).toBe("text");
      expect(
        helmet.rich.paragraphs
          .flat()
          .map((s) => s.text)
          .join(""),
      ).toContain("vaulting");
      expect(mask.kind).toBe("auto");
      expect(mask.effects.length).toBeGreaterThan(0);
      expect(
        mask.rich.paragraphs
          .flat()
          .map((s) => s.text)
          .join(""),
      ).toContain("Stamina");
    }
  });
});
