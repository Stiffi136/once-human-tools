/*
 * Browser check of the slot panels (Mods, Armor, Cradle): after a switch of the slot tab, or of the
 * item in a slot, every part of the panel must show the values of that slot: effect texts, the
 * "Calculated / Text only" marks, hide text, icons (aria-label), tier and star buttons, the shiny
 * switch, effect switches, stacks and uptime.
 *
 * Why: Qwik passes a store value or a computed object member (`part.tier`, `s.shiny`, `e.rich`) as
 * a prop of a child component$ as an immutable prop. The child keeps the value it got first, while
 * other parts of the panel are updated. This broke the armor tiers, the mod shiny switch, the hide
 * texts (commits 27bf795, f2e3e64, 914c18f) and the core effect text of the mods. See
 * "Qwik pitfalls in this project" in the README.
 *
 * How it works: the check fills the slots with different items (picked from the dialogs), sets
 * different tiers, stars, shiny and switches, then visits the slots in the order 0 1 2 ... 2 1 0 and
 * reads a signature of the visible panel (text, controls, icon labels). The expected signature of a
 * slot comes from a fresh copy of the page (hidden iframe) whose build has only this slot filled:
 * its first view of the slot cannot be stale.
 *
 *   1. Serve a production build, open <base>/data/?devtest and load the game data
 *      (tests/browser/load-game.js), then open <base>/ in the same tab (same origin, own port).
 *   2. Start with an empty build (the check replaces the build in localStorage of the origin).
 *   3. Run this body in the page; the last line calls it and returns [{ name, ok, detail }].
 *      A call with a step name runs only that step ("setup", "switch", "replace"), in this order.
 *
 * Use a test origin (own port): the check overwrites the current build.
 */
async function slotPanelsCheck(step = "all") {
  const KEY = "oh-current-v2";
  const results = [];
  const check = (name, ok, detail = "") =>
    results.push({ name, ok: !!ok, detail: String(detail) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, what, ms = 15000) => {
    const t0 = Date.now();
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error("timeout: " + what);
      await sleep(50);
    }
  };
  const norm = (s) => s.replace(/\s+/g, " ").trim();

  // panels: title of the section and the label of the button that opens the picker
  const PANELS = [
    { title: "Mods", choose: /^(Choose mod|Change)$/ },
    { title: "Armor", choose: /^(Choose part|Change)$/ },
    { title: "Cradle", choose: /^(Choose override|Change)$/ },
  ];
  const section = (doc, title) =>
    [...doc.querySelectorAll("section")].find(
      (s) => s.querySelector("h2")?.textContent.trim() === title,
    );
  const tiles = (doc, title) => [
    ...section(doc, title).querySelectorAll("button[aria-pressed]"),
  ];
  const box = (doc, title) =>
    section(doc, title).querySelector("div.bg-background\\/60");
  const buttonByText = (root, re) =>
    [...root.querySelectorAll("button")].find((b) =>
      re.test(b.textContent.trim()),
    );

  /** What the panel of the active slot shows: texts, controls, icon labels. */
  const signature = (doc, title) => {
    const b = box(doc, title);
    if (!b) return null;
    return {
      text: norm(b.innerText),
      controls: [...b.querySelectorAll("input,select")].map((x) =>
        x.type === "checkbox"
          ? `${x.type}:${x.checked}`
          : `${x.type}:${x.value}`,
      ),
      selected: [...b.querySelectorAll("[aria-checked=true]")].map((x) =>
        norm(x.innerText),
      ),
      icons: [...b.querySelectorAll("[role=img]")].map((x) =>
        x.getAttribute("aria-label"),
      ),
    };
  };
  const diff = (a, b) => {
    if (!a || !b) return "no panel";
    const out = [];
    for (const k of Object.keys(b)) {
      const x = JSON.stringify(a[k]);
      const y = JSON.stringify(b[k]);
      if (x === y) continue;
      if (k === "text") {
        const wa = a.text.split(" ");
        const wb = b.text.split(" ");
        let i = 0;
        while (i < wa.length && wa[i] === wb[i]) i++;
        out.push(
          `text differs at "…${wb.slice(Math.max(0, i - 3), i + 6).join(" ")}": shown "${wa.slice(i, i + 6).join(" ")}"`,
        );
      } else out.push(`${k}: shown ${x}, expected ${y}`);
    }
    return out.join("; ");
  };

  const openPicker = async (p, i) => {
    tiles(document, p.title)[i].click();
    await sleep(300);
    let dlg = document.querySelector("dialog[open]");
    if (!dlg) {
      const btn = buttonByText(section(document, p.title), p.choose);
      if (!btn) throw new Error(`${p.title} ${i}: no picker button`);
      btn.click();
      dlg = await waitFor(
        () => document.querySelector("dialog[open]"),
        "dialog",
      );
    }
    await sleep(300);
    return dlg;
  };
  const pickRow = async (dlg, n) => {
    // the rows are in the groups ("Your inventory", "All mods"); the filter chips are not
    const rows = [...dlg.querySelectorAll("section")]
      .filter((g) => g.querySelector(":scope > h3"))
      .flatMap((g) => [...g.querySelectorAll("button")]);
    if (rows.length === 0) throw new Error("picker without rows");
    rows[n % rows.length].click();
    await waitFor(
      () => !document.querySelector("dialog[open]"),
      "dialog closes",
    );
    await sleep(400);
  };
  const choose = async (p, i, n) => pickRow(await openPicker(p, i), n);
  const clickSwitch = async (re) => {
    const lbl = [...document.querySelectorAll("label")].find((l) =>
      re.test(l.textContent),
    );
    if (!lbl) return false;
    lbl.querySelector("input")?.click();
    await sleep(250);
    return true;
  };

  /** Fills the slots: different items, tiers, stars, shiny, effect switches. */
  const setup = async () => {
    // mods: items far apart in the list; shiny and the first effect switch by slot
    for (let i = 0; i < 7; i++) {
      await choose(PANELS[0], i, 3 + 17 * i);
      if (i % 2 === 0) await clickSwitch(/Shiny/);
      if (i % 3 === 1) {
        const sw = box(document, "Mods").querySelector(
          "ul ul input[type=checkbox]",
        );
        if (sw) {
          sw.click();
          await sleep(250);
        }
      }
    }
    // armor: parts, tier and star, hides in the first three slots
    for (let i = 0; i < 6; i++) {
      await choose(PANELS[1], i, 2 + 5 * i);
      for (const [label, k] of [
        ["Tier", i + 1],
        ["Stars", 2 * i + 2],
      ]) {
        const g = box(document, "Armor")?.querySelector(
          `[role=radiogroup][aria-label=${label}]`,
        );
        const radios = g ? [...g.querySelectorAll("[role=radio]")] : [];
        if (radios.length) {
          radios[k % radios.length].click();
          await sleep(200);
        }
      }
      if (i < 3) {
        const hb = buttonByText(section(document, "Armor"), /^Choose hide$/);
        if (hb) {
          hb.click();
          const dlg = await waitFor(
            () => document.querySelector("dialog[open]"),
            "hide dialog",
          );
          await sleep(300);
          await pickRow(dlg, 1 + 4 * i);
        }
      }
    }
    // cradle: three overrides
    for (let i = 0; i < 3; i++) await choose(PANELS[2], i, 1 + 9 * i);
  };

  const filled = (build) => ({
    Mods: build.mods.map((x) => !!x.code),
    Armor: build.armor.slots.map((x) => !!x.id),
    Cradle: build.cradle.slots.map((x) => !!x),
  });
  /** The stored build with only slot i filled in every panel. */
  const onlySlot = (stored, i) => {
    const s = JSON.parse(JSON.stringify(stored));
    s.build.mods.forEach((x, j) => j !== i && (x.code = null));
    s.build.armor.slots.forEach((x, j) => {
      if (j !== i) {
        x.id = null;
        x.hide = null;
      }
    });
    s.build.cradle.slots = s.build.cradle.slots.map((x, j) =>
      j === i ? x : null,
    );
    return s;
  };

  /** Expected signatures per panel and slot, read from a fresh page with only that slot filled. */
  const truth = async (stored) => {
    const f = filled(stored.build);
    const out = {};
    const frame = document.createElement("iframe");
    // in the viewport, but invisible: the page loads its data when it is visible (useVisibleTask$)
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      for (let i = 0; i < 8; i++) {
        const wanted = PANELS.filter((p) => f[p.title][i]);
        if (!wanted.length) continue;
        localStorage.setItem(KEY, JSON.stringify(onlySlot(stored, i)));
        await new Promise((r) => {
          frame.onload = r;
          frame.src = location.href;
        });
        const doc = frame.contentDocument;
        for (const p of wanted) {
          // the tile has its title when the game data and the view are ready
          await waitFor(
            () => section(doc, p.title) && tiles(doc, p.title)[i]?.title,
            `${p.title} ${i} loaded in the fresh page`,
          );
          tiles(doc, p.title)[i].click();
          await sleep(500);
          (out[p.title] ??= {})[i] = signature(doc, p.title);
        }
      }
    } finally {
      frame.remove();
      localStorage.setItem(KEY, JSON.stringify(stored));
    }
    return out;
  };

  /** Visits the slots 0 1 2 ... 2 1 0 and compares each panel with the fresh page. */
  const visit = async (label) => {
    const stored = JSON.parse(localStorage.getItem(KEY));
    const expected = await truth(stored);
    const f = filled(stored.build);
    for (const p of PANELS) {
      const slots = f[p.title].flatMap((x, i) => (x ? [i] : []));
      check(
        `${label}: ${p.title}: at least 3 slots filled`,
        slots.length >= 3,
        slots,
      );
      const order = [
        ...slots,
        ...[...slots].reverse().slice(1),
        ...slots.slice(1),
      ];
      const texts = new Set(
        slots.map((i) => expected[p.title]?.[i]?.text).filter(Boolean),
      );
      check(
        `${label}: ${p.title}: the slots show different texts`,
        texts.size === slots.length,
        `${texts.size} of ${slots.length}`,
      );
      const bad = [];
      for (const i of order) {
        tiles(document, p.title)[i].click();
        await sleep(450);
        const d = diff(signature(document, p.title), expected[p.title]?.[i]);
        if (d) bad.push(`slot ${i}: ${d}`);
      }
      check(
        `${label}: ${p.title}: ${order.length} visits match a fresh page`,
        !bad.length,
        bad.slice(0, 3).join(" | "),
      );
    }
  };

  try {
    if (step === "all" || step === "setup") await setup();
    if (step === "all" || step === "switch") await visit("switch");
    if (step === "all" || step === "replace") {
      // another item in the slot that is shown: same tab, new content
      for (const p of PANELS)
        for (const i of [1, 0, 2]) await choose(p, i, 40 + 7 * i);
      await visit("replace");
    }
  } catch (e) {
    check("the check ran without an error", false, e && e.stack ? e.stack : e);
  }
  return results;
}
slotPanelsCheck();
