/*
 * Browser check of the armor panel: the text and the badge of a hide must belong to the slot
 * that is shown (regression: after a switch of the slot tab the panel showed the text and badge
 * of the hide of the other slot next to the effects of this slot; Qwik store props of child
 * components kept the first value).
 *
 *   1. Serve a production build, load the game data (see store-check.js) and open <base>/calculator/.
 *   2. Put a hide in the helmet (Dreamy Rabbit Fur) and in the mask (Starfall Cowhide).
 *   3. Run this body in the page; it returns [{ tab, ok, text }].
 */
async function armorTabsCheck() {
  const tabs = () =>
    [...document.querySelectorAll("button")]
      .filter((x) => /^(HELMET|MASK)/i.test(x.textContent.trim()))
      .slice(-2);
  const read = () => {
    const li = [...document.querySelectorAll("li")].find(
      (x) => /Hide\b/.test(x.innerText) && /Quality bonus/.test(x.innerText),
    );
    return li ? li.innerText.replace(/\n+/g, " | ") : "";
  };
  const want = [
    ["Text only", "while vaulting"], // helmet
    ["Calculated", "Stamina is 120"], // mask
  ];
  const out = [];
  for (const i of [0, 1, 0, 1, 1, 0]) {
    tabs()[i].click();
    // wait for the text of this slot (a stale panel never shows it: reported after 10 s)
    const t0 = Date.now();
    while (
      !want[i].every((w) => read().includes(w)) &&
      Date.now() - t0 < 10_000
    )
      await new Promise((r) => setTimeout(r, 50));
    const text = read();
    out.push({ tab: i, ok: want[i].every((w) => text.includes(w)), text });
  }
  return out;
}
armorTabsCheck();
