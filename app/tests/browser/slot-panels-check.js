/*
 * Browser check of the slot panels (Mods, Armor, Cradle) and of the weapon tabs (main, secondary
 * and melee weapon with the secondary weapon's mod): after a switch of the slot tab, or of the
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
 *      A call with a step name runs only that step ("setup", "switch", "replace", "weapons", "segmented", "armor-segmented"), in
 *      this order. "weapons" chooses the main, secondary and melee weapon (and the secondary's
 *      mod) and visits the weapon tabs.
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

  // ---- weapon tabs (section "Weapons"): main, secondary, melee weapon
  const WEAPONS = "Weapons";
  const weaponTabs = (doc) => [
    ...(section(doc, WEAPONS)?.querySelectorAll("[role=tab]") ?? []),
  ];
  /** The content of the active weapon tab (without the tab bar and the plan of the switches). */
  const weaponSignature = (doc) => {
    const list = section(doc, WEAPONS)?.querySelector("[role=tablist]");
    if (!list) return null;
    const c = list.parentElement.cloneNode(true);
    c.querySelector("[role=tablist]")?.remove();
    // the plan shows the search time of the optimizer: not part of the tab
    c.querySelector("[data-swap-plan]")?.remove();
    return {
      text: norm(c.textContent),
      controls: [...c.querySelectorAll("input,select")].map((x) =>
        x.type === "checkbox"
          ? `${x.type}:${x.checked}`
          : `${x.type}:${x.value}`,
      ),
      selected: [...c.querySelectorAll("[aria-checked=true]")].map((x) =>
        norm(x.textContent),
      ),
      icons: [...c.querySelectorAll("[role=img]")].map((x) =>
        x.getAttribute("aria-label"),
      ),
    };
  };
  const weaponTab = async (i) => {
    weaponTabs(document)[i].click();
    await sleep(400);
  };
  const pickIn = async (root, re, n) => {
    const btn = buttonByText(root, re);
    if (!btn) throw new Error(`no button ${re}`);
    btn.click();
    const dlg = await waitFor(
      () => document.querySelector("dialog[open]"),
      `dialog of ${re}`,
    );
    await sleep(300);
    await pickRow(dlg, n);
  };
  const setRadio = async (label, k) => {
    const g = section(document, WEAPONS)?.querySelector(
      `[role=radiogroup][aria-label=${label}]`,
    );
    const radios = g ? [...g.querySelectorAll("[role=radio]")] : [];
    if (radios.length) {
      radios[k % radios.length].click();
      await sleep(250);
    }
  };
  /** Main, secondary (tier, stars, its weapon mod, shiny) and melee weapon (tier, stars). */
  const setupWeapons = async (n) => {
    const w = () => section(document, WEAPONS);
    await weaponTab(0);
    await pickIn(w(), /^(Choose a weapon|Change weapon)$/, 5 + n);
    await setRadio("Tier", 3);
    await weaponTab(1);
    await pickIn(w(), /^(Choose a secondary weapon|Change weapon)$/, 9 + n);
    await setRadio("Tier", 2);
    await setRadio("Stars", 1);
    await pickIn(w(), /^(Choose mod|Change)$/, 11 + 3 * n);
    await clickSwitch(/Shiny/);
    await weaponTab(2);
    await pickIn(w(), /^(Choose a melee weapon|Change melee weapon)$/, 7 + n);
    await setRadio("Tier", 1);
    await setRadio("Stars", 3);
    // a manual plan: the optimizer would choose another plan for the fresh pages of the slot
    // panels (only one slot filled), and the simulated activity of the effects would differ
    const manual = buttonByText(
      section(document, WEAPONS).querySelector("[data-swap-plan]"),
      /^Manual$/,
    );
    manual?.click();
    await sleep(400);
  };
  /** Secondary and melee weapon on (the tabs show the plan of the switches and the mod effects). */
  const setUse = async (on) => {
    for (const i of [1, 2]) {
      await weaponTab(i);
      const lbl = [
        ...section(document, WEAPONS).querySelectorAll("label"),
      ].find((l) =>
        /^Use the (secondary|melee) weapon$/.test(l.textContent.trim()),
      );
      const box = lbl?.querySelector("input");
      if (box && box.checked !== on) {
        box.click();
        await sleep(300);
      }
    }
    await weaponTab(0);
    await sleep(800);
  };

  /** Expected tab contents from a fresh page: the first view of each tab cannot be stale. */
  const weaponTruth = async (stored) => {
    const out = [];
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      for (let i = 0; i < 3; i++) {
        localStorage.setItem(KEY, JSON.stringify(stored));
        await new Promise((r) => {
          frame.onload = r;
          frame.src = location.href;
        });
        const doc = frame.contentDocument;
        await waitFor(
          () =>
            weaponTabs(doc).length === 3 &&
            weaponTabs(doc)[2].textContent.trim().length > 14,
          `weapon tabs loaded in the fresh page`,
        );
        weaponTabs(doc)[i].click();
        await sleep(1500);
        out[i] = weaponSignature(doc);
      }
    } finally {
      frame.remove();
      localStorage.setItem(KEY, JSON.stringify(stored));
    }
    return out;
  };
  const visitWeapons = async (label) => {
    await setUse(true);
    const stored = JSON.parse(localStorage.getItem(KEY));
    const l = stored.build.loadout;
    check(
      `${label}: ${WEAPONS}: main, secondary and melee weapon chosen`,
      stored.build.weaponId && l?.secondary.weaponId && l?.melee.weaponId,
      JSON.stringify([
        stored.build.weaponId,
        l?.secondary.weaponId,
        l?.melee.weaponId,
      ]),
    );
    const expected = await weaponTruth(stored);
    const texts = new Set(expected.map((x) => x?.text).filter(Boolean));
    check(
      `${label}: ${WEAPONS}: the tabs show different texts`,
      texts.size === 3,
      texts.size,
    );
    const bad = [];
    for (const i of [0, 1, 2, 1, 0, 2, 0, 1]) {
      await weaponTab(i);
      await sleep(600);
      const d = diff(weaponSignature(document), expected[i]);
      if (d) bad.push(`tab ${i}: ${d}`);
    }
    check(
      `${label}: ${WEAPONS}: 8 visits match a fresh page`,
      !bad.length,
      bad.slice(0, 3).join(" | "),
    );
  };

  /**
   * The tier and star buttons of every weapon tab: after each click and after each switch of the
   * tab, exactly ONE button of a group is marked (aria-checked and the primary colors), it is
   * the button of the stored value, and the number shown for the clicked button is the one stored.
   * Why: a Segmented that got its value as an immutable prop kept the old mark after a click.
   */
  const checkSegmented = async (label) => {
    const groupOf = (name) =>
      section(document, WEAPONS)?.querySelector(
        `[role=radiogroup][aria-label=${name}]`,
      );
    const stateOf = (i, name) => {
      const b = JSON.parse(localStorage.getItem(KEY)).build;
      const o = [b, b.loadout?.secondary, b.loadout?.melee][i];
      return o?.[name === "Tier" ? "tier" : "star"];
    };
    const marks = (g) => {
      const radios = [...g.querySelectorAll("[role=radio]")];
      const text = (b) => b.textContent.trim();
      return {
        all: radios.map(text),
        checked: radios
          .filter((b) => b.getAttribute("aria-checked") === "true")
          .map(text),
        primary: radios
          .filter((b) => /(^| )bg-primary( |$)/.test(b.className))
          .map(text),
      };
    };
    const bad = [];
    const verify = (where, i, name, expectShown) => {
      const g = groupOf(name);
      if (!g) return bad.push(`${where}: no ${name} group`);
      const m = marks(g);
      if (m.checked.length !== 1 || m.primary.length !== 1)
        bad.push(
          `${where} ${name}: checked [${m.checked}], highlighted [${m.primary}] of [${m.all}]`,
        );
      else if (m.checked[0] !== m.primary[0])
        bad.push(
          `${where} ${name}: checked ${m.checked[0]} but highlighted ${m.primary[0]}`,
        );
      const stored = stateOf(i, name);
      // the stored value is a number of the list, or a value the weapon does not have (then the
      // first or last button is shown): compare when the list has it
      if (m.all.includes(String(stored)) && m.checked[0] !== String(stored))
        bad.push(`${where} ${name}: shows ${m.checked[0]}, stored ${stored}`);
      if (expectShown !== undefined && m.checked[0] !== String(expectShown))
        bad.push(
          `${where} ${name}: clicked ${expectShown}, shows ${m.checked[0]}`,
        );
    };
    // tabs back and forth; on every visit click a button (first, last, middle, ...) per group
    let n = 0;
    for (const i of [0, 1, 2, 1, 0, 2, 0, 1, 2]) {
      await weaponTab(i);
      await sleep(400);
      for (const name of ["Tier", "Stars"]) verify(`tab ${i} (visit)`, i, name);
      for (const name of ["Tier", "Stars"]) {
        const radios = [
          ...(groupOf(name)?.querySelectorAll("[role=radio]") ?? []),
        ];
        if (!radios.length) continue;
        const pick = [0, radios.length - 1, 1, radios.length >> 1][n++ % 4];
        const want = radios[pick].textContent.trim();
        radios[pick].click();
        await sleep(500);
        verify(`tab ${i} (click ${name} ${want})`, i, name, want);
        // the other group keeps its single mark
        const other = name === "Tier" ? "Stars" : "Tier";
        verify(`tab ${i} (after ${name} ${want})`, i, other);
      }
    }
    // after the clicks: the visits show the stored values on every tab
    for (const i of [2, 0, 1, 0, 2, 1]) {
      await weaponTab(i);
      await sleep(400);
      for (const name of ["Tier", "Stars"])
        verify(`tab ${i} (revisit)`, i, name);
    }
    check(
      `${label}: ${WEAPONS}: tier and star buttons: one mark, the stored value`,
      !bad.length,
      bad.slice(0, 4).join(" | "),
    );
  };

  /** Tier and star buttons of the armor slots: one mark, clicked value stored. */
  const checkArmorSegmented = async (label) => {
    const bad = [];
    const slots = JSON.parse(localStorage.getItem(KEY)).build.armor.slots;
    const filledSlots = slots.flatMap((x, i) => (x.id ? [i] : []));
    let n = 0;
    for (const i of [...filledSlots, ...filledSlots.slice().reverse()]) {
      tiles(document, "Armor")[i].click();
      await sleep(450);
      for (const name of ["Tier", "Stars"]) {
        const g = box(document, "Armor")?.querySelector(
          `[role=radiogroup][aria-label=${name}]`,
        );
        const radios = [...(g?.querySelectorAll("[role=radio]") ?? [])];
        if (!radios.length) continue;
        const pick = [0, radios.length - 1, 1][n++ % 3];
        const want = radios[pick].textContent.trim();
        radios[pick].click();
        await sleep(450);
        const now = [...g.querySelectorAll("[role=radio]")];
        const on = now.filter((b) => b.getAttribute("aria-checked") === "true");
        const hi = now.filter((b) => /(^| )bg-primary( |$)/.test(b.className));
        const stored = JSON.parse(localStorage.getItem(KEY)).build.armor.slots[
          i
        ][name === "Tier" ? "tier" : "star"];
        if (
          on.length !== 1 ||
          hi.length !== 1 ||
          on[0] !== hi[0] ||
          on[0].textContent.trim() !== want ||
          String(stored) !== want
        )
          bad.push(
            `slot ${i} ${name}: clicked ${want}, checked [${on.map((b) => b.textContent.trim())}], highlighted [${hi.map((b) => b.textContent.trim())}], stored ${stored}`,
          );
      }
    }
    check(
      `${label}: Armor: tier and star buttons: one mark, the clicked value`,
      filledSlots.length >= 3 && !bad.length,
      filledSlots.length < 3
        ? `only ${filledSlots.length} slots filled`
        : bad.slice(0, 4).join(" | "),
    );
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
    if (step === "all" || step === "switch") await checkArmorSegmented("armor");
    if (step === "all" || step === "replace") {
      // another item in the slot that is shown: same tab, new content
      for (const p of PANELS)
        for (const i of [1, 0, 2]) await choose(p, i, 40 + 7 * i);
      await visit("replace");
    }
    // the weapon tabs last: the slot panels are checked without a weapon (with a weapon, the
    // simulated activity of an effect depends on the other slots, which their fresh pages leave out)
    if (step === "all" || step === "weapons") {
      await setupWeapons(0);
      await visitWeapons("weapons");
      await checkSegmented("weapons");
      // other weapons in the tabs that are shown
      await setupWeapons(4);
      await visitWeapons("weapons replaced");
      await checkSegmented("weapons replaced");
    }
    // the buttons only (about 20 s): with the weapons of the last "weapons" step
    if (step === "segmented") await checkSegmented("segmented");
    if (step === "armor-segmented") await checkArmorSegmented("segmented");
  } catch (e) {
    check("the check ran without an error", false, e && e.stack ? e.stack : e);
  }
  return results;
}
slotPanelsCheck();
