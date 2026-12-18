/*
 * Browser check of the slot panels (Mods, Armor), of the cradle and of the weapon tabs (main,
 * secondary and melee weapon with the secondary weapon's mod): after a switch of the slot tab, or
 * of the item in a slot, every part of the panel must show the values of that slot: effect texts,
 * the "Calculated / Text only" marks, hide text, icons (aria-label), tier and star buttons, the
 * shiny switch, effect switches, stacks and uptime.
 *
 * The cradle has no slot tabs: it lists the overrides of a scenario in the stages of the game and
 * shows a card for every equipped override. The check clicks overrides on and off and compares
 * every card with a fresh page that has only this override; it also checks the list (stages,
 * "E" marks, counter, tooltip, limit of 8, other scenario list), the switch "Use cradle" and
 * "Unequip all". With the switch off the cards have no simulation info (no Simulated/Assumption
 * line, no sliders), so that step compares the cards without these parts of the effect rows.
 *
 * The combat deviation has one card: the check chooses a deviation with a trait, another one, and
 * the first one again, and compares the card with a fresh page each time; it clicks the Skill Rating
 * (one marked button, the stored value, the numbers of the text), sets the level, and checks the
 * switch "Use deviation", the result row of its own hits and "Remove deviation". The battle skill
 * and the ultimate: their cards (game labels, default keys, numbers), the Activity Rating, the
 * timing, the use switch and (with a weapon) the casts in the result. The game scenario of the
 * combat scenario: Manibus (the default) shows the skills and hides the automatic attack, its own
 * damage and the command skill; "Deviation: Survive, Capture, Preserve" the reverse.
 *
 * Why: Qwik passes a store value or a computed object member (`part.tier`, `s.shiny`, `e.rich`) as
 * a prop of a child component$ as an immutable prop. The child keeps the value it got first, while
 * other parts of the panel are updated. This broke the armor tiers, the mod shiny switch, the hide
 * texts (commits 27bf795, f2e3e64, 914c18f) and the core effect text of the mods. See
 * "Qwik pitfalls in this project" in docs/development.md.
 *
 * How it works: the check fills the slots with different items (picked from the dialogs), sets
 * different tiers, stars, shiny and switches, then visits the slots in the order 0 1 2 ... 2 1 0 and
 * reads a signature of the visible panel (text, controls, icon labels). The expected signature of a
 * slot comes from a fresh copy of the page (hidden iframe) whose build has only this slot filled:
 * its first view of the slot cannot be stale.
 *
 *   1. Serve a production build, open <base>/data/?devtest and load the game data
 *      (tests/browser/load-game.js), then open <base>/calculator/ in the same tab (same origin, own port).
 *   2. Start with an empty build (the check replaces the build in localStorage of the origin).
 *   3. Run this body in the page; the last line calls it and returns [{ name, ok, detail }].
 *      A call with a step name runs only that step ("setup", "switch", "replace", "weapons", "segmented", "armor-segmented", "calib-card", "kill", "plan", "features", "replay", "enemy", "wildcards"), in
 *      this order. "weapons" chooses the main, secondary and melee weapon (and the secondary's
 *      mod) and visits the weapon tabs. "cradle" runs the cradle part alone (about 45 s; it
 *      starts with an empty cradle). "deviation" runs the deviation part alone (about 30 s; with
 *      a weapon in the build it also checks the result row of the deviation's own hits).
 *
 * Calibrations ("calib", also in "all" after "weapons"): a blueprint on the main and the secondary
 * weapon (chooses weapons if the build has none), another sub-attribute and the lowest roll, tab
 * switches, each compared with a fresh page; the inventory item keeps the calibration; "Remove".
 * Ammunition ("ammo", also in "all" after "calib"): the best bullet by default (its values), the
 * lowest bullet on the main weapon (stored, a lower DPS), another one on the secondary weapon, tab
 * switches, each compared with a fresh page; the inventory keeps no ammunition; back to the best.
 * Food ("food"): search, the drink filter, a food and a drink, a second food replaces the first,
 * the Chef switch (two foods), "Use food" off and on; the cards compared with a fresh page.
 * Melee kill trigger ("kill", also in "all" after "food"): the Kukri as the melee weapon, the switch
 * "Trigger the kill effects", the swing times and the ice cube check, the melee tab compared with a
 * fresh page, the kill settings of the manual plan (cycle buttons, interval), the kills and the kill
 * buff in the result (manual and automatic plan), the switch off again.
 *
 * Plan of the switches ("plan", also in "all" after "kill"): chooses weapons if the build has none, takes
 * the automatic plan and changes the secondary weapon (three times), the main weapon, the secondary's
 * mod and calibration, the use switch of the secondary weapon (off and on), the melee weapon, then the
 * manual plan (shots, "instead of reloading") with another secondary weapon, the kill switch (manual
 * and automatic plan, weapons changed under it) and the deviation (skill plan). After each change the
 * text of the plan ("Best plan of the simulation" / "Your plan"), the timeline strip, the DPS, the
 * total damage, the skill plan and the kills must equal a fresh page, and the plan must not name
 * the old weapon. Why: the plan panel got the weapon names as a frozen prop (docs/development.md, "Qwik pitfalls").
 *
 * Weapon features ("features", also in "all" after "plan"): the section "Weapon features" of the three
 * weapon tabs (the keyword title, each paragraph of the trait text, the list "Effects of this
 * mechanic"). It chooses SN700 - Finale, AWS.338 - Bullseye and the Kukri (the Finale's "last bullet
 * triggers again" must show "Activations: x (on x of y last bullets)", not "% active"), then changes the main
 * weapon (KAM - Pioneer, ACS12 - Pyroclasm Starter, KVD - Icebreaker), the secondary weapon (DE.50 -
 * Wildfire) and the kill switch. After each change every section must have rows with a status or a
 * "Text only" reason, and the sections, rows, statuses and texts of all three tabs must equal a fresh
 * page with the stored build.
 *
 * Replay ("replay", also in "all" after "kill"): the button "Replay" of the result opens the replay
 * of the simulated fight (chooses a weapon if the build has none); it plays, pauses, jumps with a
 * click on the timeline, steps to the next event and back, plays 4 × as fast; at the end of the
 * fight the damage so far is the total damage of the result; a click on a row of the event log jumps
 * to its time; "One random fight" shows another fight; the dialog closes; no error is logged.
 *
 * New build ("newbuild"): fills every area, clicks "New empty build", loads a saved build, loads it over
 * another filled build and starts a new build again. After each action every section and the build bar
 * must equal a fresh page that starts with the stored state (no reload), and no error may be logged.
 * Why: a computed that was null made the derived props of the weapon panel throw, the render stopped,
 * and the page stayed full while the stored build was empty (docs/development.md, "Nullable alias"). Needs a build
 * from a clean profile (own port); the step saves a build in it. "newbuild" runs it alone; "all" runs it last.
 *
 * Enemy ("enemy", also in "all" after "replay"): the enemy picker (search, the class filter), Calamity
 * Owl (its card, HP, phase), the players and the level (the HP follows), an own HP: the time to kill in
 * the result with and without its phase (about 40 s), the replay with the enemy (its icon frame, the
 * HP bar, the lock in the middle of the fight, the kill at the end), no weakspot part, another enemy
 * (Gnawer: the card follows), the optimizer's rating "Time to kill" (a search of 10 s), back to the
 * training dummy; each state of the target section compared with a fresh page; no error is logged.
 *
 * Quick add of the mods ("quickadd", also in "all" before "newbuild"): the inventory dialog's "Quick
 * add mods" opens the mod collection (the tabs of the game; Helmet: Precise Strike and Deviation
 * Expert first, 11 tiles, General first). A click on a tile opens the levels: level 13 and the shiny
 * switch go to the tile and to `oh-inventory-v1` (one entry of the mod, also after another level);
 * typed digits ("1", "2": 12), "S" and Del work on the tile with the focus; Escape closes the levels
 * and not the dialog; the right arrow moves the focus; "Sort as in the game" puts the own mods first
 * (shiny, then by level) and keeps the order while a level changes; a tab switch keeps the tiles
 * (no stale level on another tab); the weapon tab has the 9 keywords. Then the mod is in the list of
 * the inventory dialog, in the count of the optimizer's item source "Inventory" of the mods, and on
 * the tile of a fresh page. No error is logged. The step removes the mods of the first helmet group
 * (Precise Strike) from the inventory at its start and the mods it added at its end.
 * Wildcards ("wildcards", also in "all" after "enemy"): a new empty build with a main weapon, an
 * optimizer search of 20 s; result #1 lists its places "any" (badge, the item that stays or a placeholder),
 * "Save as build" and "Take over" write the marks, the mod and armor tiles and the counts of the cradle
 * and the food show them, the page matches a fresh page, an override in a marked cradle slot ends its
 * mark, a second search with marks in the build; no error is logged. It takes the result over.
 *
 * Share links ("share", also in "all" before "newbuild"): fills every area, "Share link" makes the
 * link (the calculator page with "#b=1.…", its length shown, copied or a field to copy), a new empty
 * build; a page with the link shows the dialog of the shared build: "Discard" (nothing stored, the
 * hash gone), "Compare as B" (B is the shared build), a broken link (a message), the German page
 * (German texts), the link with the old address of the calculator (the landing page sends it on to the
 * calculator); then the link in this tab (only the hash changes): "Save as a new build and load
 * it" gives the original build (the stored build and every section), and the page equals a fresh page.
 *
 * Waiting: the check waits for events, not for fixed times. `settle` waits until the page (or a fresh
 * page in a frame) is not loading or calculating (`aria-busy`, `data-stale`) and its DOM was quiet for
 * 150 ms, and then makes the page save its state (the `pagehide` event flushes lib/idle-save.ts);
 * `settledRead` reads a fresh page until two reads agree; `diffSoon` and `soon` poll until the page
 * equals the fresh page (a stale child never does and is reported after 10 s). The replay and a running
 * search never rest: they use `quiet: 0` or wait for their result. The checks of the real time of the
 * replay compare the fight time with the wall clock of the page, so they hold under load.
 *
 * Clean state: "setup" and "cradle" start with a new empty build, "switch" and "replace" build the
 * slots if the stored build has none (or has a weapon), "enemy" and "wildcards" start with a new
 * empty build with AUG, and the optimizer's item sources are set to "Best possible" where the numbers
 * depend on them. "all" starts with a new empty build.
 *
 * Use a test origin (own port): the check overwrites the current build.
 */
async function slotPanelsCheck(step = "all") {
  const KEY = "oh-current-v2";
  const results = [];
  const check = (name, ok, detail = "") =>
    results.push({ name, ok: !!ok, detail: String(detail) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, what, ms = 60000) => {
    const t0 = Date.now();
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error("timeout: " + what);
      await sleep(50);
    }
  };
  const norm = (s) => s.replace(/\s+/g, " ").trim();

  /**
   * Why the page is not settled (empty: it is): the calculator is loading or calculating (`aria-busy`
   * on the loading panels and on the result, `data-stale` while a result is being calculated) or
   * a picture is being loaded.
   */
  const busyWhy = (doc) => {
    if (!doc.querySelector("h1")) return "the page is not shown";
    const busy = doc.querySelector("[aria-busy=true]");
    if (busy) return `aria-busy: ${busy.outerHTML.slice(0, 160)}`;
    if (doc.querySelector("[data-stale]")) return "calculating";
    if ([...doc.images].some((i) => !i.complete)) return "a picture is loading";
    return "";
  };
  /**
   * Waits for an event instead of a fixed time: until the page (this one or the document of a fresh
   * page) shows no loading or calculating state and its DOM has not changed for `quiet` ms, so the
   * render after an action and the answer of the calculation worker are in. The wait grows with the
   * load of the machine by itself. A page that changes all the time (the replay while it plays, a
   * running search) never settles: use `quiet: 0` there (only the loading state counts) or wait for
   * the result you need.
   */
  const settle = async (doc = document, { quiet = 150, ms = 60000 } = {}) => {
    const win = doc.defaultView;
    let last = win.performance.now();
    const touch = () => (last = win.performance.now());
    const observer = new win.MutationObserver(touch);
    observer.observe(doc.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    doc.addEventListener("load", touch, true);
    doc.addEventListener("error", touch, true);
    try {
      const t0 = Date.now();
      for (;;) {
        const why = busyWhy(doc);
        if (!why && win.performance.now() - last >= quiet) {
          // the page saves the build to localStorage a moment after a change (lib/idle-save.ts); a
          // hidden page saves at once: do what the browser does, so the stored state is current
          win.dispatchEvent(new win.Event("pagehide"));
          return;
        }
        if (Date.now() - t0 > ms)
          throw new Error(
            `timeout: the page does not settle (${why || "it keeps changing"})`,
          );
        await sleep(25);
      }
    } finally {
      observer.disconnect();
      doc.removeEventListener("load", touch, true);
      doc.removeEventListener("error", touch, true);
    }
  };
  /**
   * Reads a fresh page (`doc`) when it has settled and two reads, one after the other, agree (a
   * stale read of a part that is still loading would be the expected value of the comparison).
   */
  const settledRead = async (doc, read) => {
    await settle(doc);
    let a = JSON.stringify(read());
    for (let i = 0; i < 40; i++) {
      await settle(doc);
      const b = JSON.stringify(read());
      if (a === b) return read();
      a = b;
    }
    throw new Error("timeout: the fresh page keeps changing");
  };
  /**
   * The difference of what the page shows (`read`) to the expected value, once the page has
   * caught up: a late render or answer of the worker is no difference; a part that stays
   * stale (a frozen prop) never catches up and is reported after `ms`.
   */
  const soon = async (fn, ms = 10000) => {
    const t0 = Date.now();
    for (;;) {
      const d = fn();
      if (!d || Date.now() - t0 > ms) return d;
      await sleep(100);
    }
  };
  const diffSoon = async (read, want, ms = 10000) => {
    const t0 = Date.now();
    for (;;) {
      const d = diff(read(), want);
      if (!d || Date.now() - t0 > ms) return d;
      await sleep(100);
    }
  };

  // panels: title of the section and the label of the button that opens the picker
  const PANELS = [
    { title: "Mods", choose: /^(Choose mod|Change)$/ },
    { title: "Armor", choose: /^(Choose part|Change)$/ },
  ];
  const section = (doc, title) =>
    [...doc.querySelectorAll("section")].find(
      (s) => s.querySelector("h2")?.textContent.trim() === title,
    );
  const tiles = (doc, title) => [
    ...section(doc, title).querySelectorAll("button[aria-pressed]"),
  ];
  /** The lines of a slot tile (mods: slot, name, family of the mod; empty slot: slot, "Empty"). */
  const tileText = (b) =>
    [...b.querySelectorAll("span")]
      .map((x) => norm(x.textContent))
      .filter(Boolean)
      .join(" | ");
  const box = (doc, title) =>
    section(doc, title).querySelector("div.bg-background\\/60");
  const buttonByText = (root, re) =>
    [...root.querySelectorAll("button")].find((b) =>
      re.test(b.textContent.trim()),
    );

  /** What the panel of the active slot shows: texts, controls, icon labels. */
  const signature = (doc, title) => signatureOf(box(doc, title));
  const signatureOf = (b) => {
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
  /** Like signatureOf, but without the simulation info of the effect rows (Simulated/Assumption/Uptime, sliders). */
  const coreSignatureOf = (b) => {
    const hidden = [...b.querySelectorAll("li > :not(label)")];
    const old = hidden.map((x) => x.style.display);
    hidden.forEach((x) => (x.style.display = "none"));
    try {
      const sig = signatureOf(b);
      // the sliders are hidden too: keep only the controls outside of the hidden parts
      sig.controls = [...b.querySelectorAll("input,select")]
        .filter((x) => !hidden.some((h) => h.contains(x)))
        .map((x) =>
          x.type === "checkbox"
            ? `${x.type}:${x.checked}`
            : `${x.type}:${x.value}`,
        );
      return sig;
    } finally {
      hidden.forEach((x, i) => (x.style.display = old[i]));
    }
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
    await settle();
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
    await settle();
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
    await settle();
  };
  const choose = async (p, i, n) => pickRow(await openPicker(p, i), n);
  const clickSwitch = async (re) => {
    const lbl = [...document.querySelectorAll("label")].find((l) =>
      re.test(l.textContent),
    );
    if (!lbl) return false;
    lbl.querySelector("input")?.click();
    await settle();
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
    await settle();
  };
  const pickIn = async (root, re, n) => {
    const btn = buttonByText(root, re);
    if (!btn) throw new Error(`no button ${re}`);
    btn.click();
    const dlg = await waitFor(
      () => document.querySelector("dialog[open]"),
      `dialog of ${re}`,
    );
    await settle();
    await pickRow(dlg, n);
  };
  const setRadio = async (label, k) => {
    const g = section(document, WEAPONS)?.querySelector(
      `[role=radiogroup][aria-label=${label}]`,
    );
    const radios = g ? [...g.querySelectorAll("[role=radio]")] : [];
    if (radios.length) {
      radios[k % radios.length].click();
      await settle();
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
    await settle();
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
        await settle();
      }
    }
    await weaponTab(0);
    await settle();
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
        out[i] = await settledRead(doc, () => weaponSignature(doc));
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
      await settle();
      const d = await diffSoon(() => weaponSignature(document), expected[i]);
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
      await settle();
      for (const name of ["Tier", "Stars"]) verify(`tab ${i} (visit)`, i, name);
      for (const name of ["Tier", "Stars"]) {
        const radios = [
          ...(groupOf(name)?.querySelectorAll("[role=radio]") ?? []),
        ];
        if (!radios.length) continue;
        const pick = [0, radios.length - 1, 1, radios.length >> 1][n++ % 4];
        const want = radios[pick].textContent.trim();
        radios[pick].click();
        await settle();
        verify(`tab ${i} (click ${name} ${want})`, i, name, want);
        // the other group keeps its single mark
        const other = name === "Tier" ? "Stars" : "Tier";
        verify(`tab ${i} (after ${name} ${want})`, i, other);
      }
    }
    // after the clicks: the visits show the stored values on every tab
    for (const i of [2, 0, 1, 0, 2, 1]) {
      await weaponTab(i);
      await settle();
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
      await settle();
      for (const name of ["Tier", "Stars"]) {
        const g = box(document, "Armor")?.querySelector(
          `[role=radiogroup][aria-label=${name}]`,
        );
        const radios = [...(g?.querySelectorAll("[role=radio]") ?? [])];
        if (!radios.length) continue;
        const pick = [0, radios.length - 1, 1][n++ % 3];
        const want = radios[pick].textContent.trim();
        radios[pick].click();
        await settle();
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
          await settle();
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
          await settle();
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
          await settle();
          await pickRow(dlg, 1 + 4 * i);
        }
      }
    }
    await setupCradle();
  };

  const filled = (build) => ({
    Mods: build.mods.map((x) => !!x.code),
    Armor: build.armor.slots.map((x) => !!x.id),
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
          (out[p.title] ??= {})[i] = await settledRead(doc, () => ({
            ...signature(doc, p.title),
            tile: tileText(tiles(doc, p.title)[i]),
          }));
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
        await settle();
        const d = await diffSoon(
          () => ({
            ...signature(document, p.title),
            tile: tileText(tiles(document, p.title)[i]),
          }),
          expected[p.title]?.[i],
        );
        if (d) bad.push(`slot ${i}: ${d}`);
      }
      // the tiles keep one height; a filled mod tile has slot, name and family (3 lines)
      const heights = new Set(
        tiles(document, p.title).map((b) => b.offsetHeight),
      );
      check(
        `${label}: ${p.title}: all slot tiles are equally high`,
        heights.size === 1,
        [...heights],
      );
      if (p.title === "Mods") {
        const lines = slots.map(
          (i) => tileText(tiles(document, p.title)[i]).split(" | ").length,
        );
        check(
          `${label}: Mods: filled tiles show slot, name and family`,
          lines.every((n) => n === 3),
          lines,
        );
      }
      check(
        `${label}: ${p.title}: ${order.length} visits match a fresh page`,
        !bad.length,
        bad.slice(0, 3).join(" | "),
      );
    }
  };

  // ---- cradle (section "Cradle"): the list of a scenario and the cards of the equipped overrides
  const CRADLE = "Cradle";
  const cradle = (doc) => section(doc, CRADLE);
  /** The buttons of the list, stage by stage (without the group "not in this list"). */
  const cradleStages = (doc) =>
    [...cradle(doc).querySelectorAll("[data-cradle-stage]")]
      .filter((g) => g.dataset.cradleStage !== "extra")
      .map((g) => [...g.querySelectorAll("[data-cradle-override]")]);
  const cradleButton = (doc, id) =>
    cradle(doc).querySelector(`[data-cradle-override="${id}"]`);
  const cradleCards = (doc) => [
    ...cradle(doc).querySelectorAll("[data-cradle-card]"),
  ];
  const cradleState = () => JSON.parse(localStorage.getItem(KEY)).build.cradle;
  const cradleIds = () => cradleState().slots.filter(Boolean);
  const clickOverride = async (id) => {
    const b = cradleButton(document, id);
    if (!b) throw new Error(`no override ${id} in the list`);
    b.click();
    await settle();
  };
  /** Equips the overrides at these places of the list (counted over all stages). */
  const equipAt = async (places) => {
    const all = cradleStages(document).flat();
    if (all.length < 20) throw new Error(`only ${all.length} overrides listed`);
    for (const n of places) {
      const b = all[n % all.length];
      if (b.getAttribute("aria-pressed") !== "true")
        await clickOverride(b.dataset.cradleOverride);
    }
  };
  /** Three overrides from different stages. */
  const setupCradle = async () => {
    await waitFor(
      () => cradle(document)?.querySelector("[data-cradle-override]"),
      "the cradle list",
    );
    await equipAt([1, 9, 17]);
  };

  /** Expected cards from fresh pages: each has only one override, so its card cannot be stale. */
  const cradleTruth = async (stored) => {
    const out = {};
    const core = {};
    Object.defineProperty(out, "core", { value: core }); // not enumerable
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      for (const id of stored.build.cradle.slots.filter(Boolean)) {
        const s = JSON.parse(JSON.stringify(stored));
        s.build.cradle.slots = s.build.cradle.slots.map((x) =>
          x === id ? x : null,
        );
        s.build.cradle.on = true;
        localStorage.setItem(KEY, JSON.stringify(s));
        await new Promise((r) => {
          frame.onload = r;
          frame.src = location.href;
        });
        const doc = frame.contentDocument;
        await waitFor(
          () =>
            cradle(doc)?.querySelector(`[data-cradle-card="${id}"]`) &&
            cradleCards(doc).length === 1,
          `cradle card ${id} in the fresh page`,
        );
        // the simulation of the fresh page must have run
        out[id] = await settledRead(doc, () =>
          signatureOf(cradleCards(doc)[0]),
        );
        core[id] = coreSignatureOf(cradleCards(doc)[0]);
      }
    } finally {
      frame.remove();
      localStorage.setItem(KEY, JSON.stringify(stored));
    }
    return out;
  };
  /** Compares the cards on screen with the fresh pages; "" if all match. */
  const cardsDiff = (expected, ids, core = false) => {
    const cards = cradleCards(document);
    const bad = [];
    const shown = cards.map((c) => c.dataset.cradleCard);
    if (JSON.stringify(shown) !== JSON.stringify(ids))
      bad.push(`cards [${shown}], equipped [${ids}]`);
    for (const c of cards) {
      const id = c.dataset.cradleCard;
      const d = core
        ? diff(coreSignatureOf(c), expected.core[id])
        : diff(signatureOf(c), expected[id]);
      if (d) bad.push(`card ${c.dataset.cradleCard}: ${d}`);
    }
    return bad.slice(0, 3).join(" | ");
  };
  /** The marks of the list: pressed buttons, "E" badges and the counter. */
  const marksDiff = (ids) => {
    const sec = cradle(document);
    const pressed = [...sec.querySelectorAll("[data-cradle-override]")]
      .filter((b) => b.getAttribute("aria-pressed") === "true")
      .map((b) => b.dataset.cradleOverride);
    const badges = [...sec.querySelectorAll("[data-cradle-mark=equipped]")].map(
      (m) => m.closest("[data-cradle-override]")?.dataset.cradleOverride,
    );
    const count = sec.querySelector("[data-cradle-count]")?.dataset.cradleCount;
    const want = [...ids].sort().join();
    const bad = [];
    if ([...pressed].sort().join() !== want) bad.push(`pressed [${pressed}]`);
    if ([...badges].sort().join() !== want) bad.push(`"E" on [${badges}]`);
    if (count !== `${ids.length}/8`) bad.push(`counter ${count}`);
    return bad.length ? `${bad.join("; ")}; equipped [${ids}]` : "";
  };

  /** The list, the cards, the tooltip, the limit, the switch and "Unequip all". */
  const visitCradle = async (label) => {
    const name = (s) => `${label}: ${CRADLE}: ${s}`;
    const sec = cradle(document);
    const stored = JSON.parse(localStorage.getItem(KEY));
    const ids = stored.build.cradle.slots.filter(Boolean);
    check(name("at least 3 overrides equipped"), ids.length >= 3, ids);

    // the list as in the game: stages from top to bottom with their headings, rows of overrides
    const stages = cradleStages(document);
    const headings = [...sec.querySelectorAll("[data-cradle-stage] > p")].map(
      (p) => norm(p.textContent),
    );
    check(
      name("the list has the stages of the game with their headings"),
      stages.length === 5 &&
        stages.every((s) => s.length === 5) &&
        headings.length === 4 &&
        headings.every((h) =>
          /^Unlock when your character reaches Lv\. \d+/.test(h),
        ),
      `${stages.map((s) => s.length)} overrides; headings: ${headings.join(" / ")}`,
    );
    // rows: the buttons of a stage are side by side, the stages below each other
    const tops = stages.map((s) =>
      s.map((b) => Math.round(b.getBoundingClientRect().top)),
    );
    const lefts =
      stages[0]?.map((b) => Math.round(b.getBoundingClientRect().left)) ?? [];
    check(
      name("every stage is one row of 5, left to right"),
      tops.every((r) => new Set(r).size === 1) &&
        tops.every((r, i) => i === 0 || r[0] > tops[i - 1][0]) &&
        lefts.every((x, i) => i === 0 || x > lefts[i - 1]),
      JSON.stringify({ tops: tops.map((r) => r[0]), lefts }),
    );
    check(
      name("marks of the equipped overrides"),
      !marksDiff(ids),
      marksDiff(ids),
    );

    // the cards against fresh pages
    const expected = await cradleTruth(stored);
    const texts = new Set(ids.map((id) => expected[id]?.text).filter(Boolean));
    check(
      name("the cards show different texts"),
      texts.size === ids.length,
      `${texts.size} of ${ids.length}`,
    );
    const cardsBad = await soon(() => cardsDiff(expected, ids));
    check(name(`${ids.length} cards match a fresh page`), !cardsBad, cardsBad);

    // tooltip: name and text of the override under the mouse, and what a click does
    const tipBad = [];
    for (const id of [ids[0], stages[4][4].dataset.cradleOverride]) {
      const b = cradleButton(document, id);
      b.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      const tip = document.getElementById(b.getAttribute("aria-describedby"));
      const panel = tip?.querySelector("[popover]") ?? tip;
      try {
        await waitFor(
          () => [...document.querySelectorAll(":popover-open")].length > 0,
          "tooltip",
          10000,
        );
      } catch {
        tipBad.push(`${id}: no tooltip opens`);
      }
      const open = document.querySelector(":popover-open");
      const text = norm(open?.innerText ?? "");
      const action = ids.includes(id) ? "Click: unequip" : "Click: equip";
      if (
        !text.startsWith(b.getAttribute("aria-label")) ||
        !text.endsWith(action) ||
        text.length < 60
      )
        tipBad.push(
          `${id} (${b.getAttribute("aria-label")}): "${text.slice(0, 80)} … ${text.slice(-20)}"`,
        );
      void panel;
      b.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));
      await settle();
    }
    check(
      name("the tooltip shows name, text and the action"),
      !tipBad.length,
      tipBad.join(" | "),
    );

    // a click takes an override off, a second click equips it again (first free slot: the same)
    const bad = [];
    for (const id of [ids[1], ids[0], ids[ids.length - 1]]) {
      await clickOverride(id);
      const rest = ids.filter((x) => x !== id);
      if (cradleIds().includes(id))
        bad.push(`${id} still stored after the click`);
      const m1 = await soon(
        () => marksDiff(rest) || cardsDiff(expected, cradleIds()),
      );
      if (m1) bad.push(`${id} off: ${m1}`);
      await clickOverride(id);
      if (
        JSON.stringify(cradleState().slots) !==
        JSON.stringify(stored.build.cradle.slots)
      )
        bad.push(
          `${id} on again: slots ${JSON.stringify(cradleState().slots)}`,
        );
      const m2 = await soon(() => marksDiff(ids) || cardsDiff(expected, ids));
      if (m2) bad.push(`${id} on again: ${m2}`);
    }
    check(
      name("off and on again: marks and cards follow"),
      !bad.length,
      bad.slice(0, 3).join(" | "),
    );

    // the limit: 8 overrides, a ninth click changes nothing and says why
    const all = stages.flat().map((b) => b.dataset.cradleOverride);
    const more = all.filter((id) => !ids.includes(id));
    for (const id of more.slice(0, 8 - ids.length)) await clickOverride(id);
    const eight = cradleIds();
    await clickOverride(more[8 - ids.length]);
    check(
      name("no more than 8 overrides"),
      eight.length === 8 &&
        JSON.stringify(cradleIds()) === JSON.stringify(eight) &&
        !!sec.querySelector("[data-cradle-full]") &&
        !marksDiff(eight),
      `${cradleIds().length} equipped, note: ${!!sec.querySelector("[data-cradle-full]")}; ${marksDiff(eight)}`,
    );
    for (const id of more.slice(0, 8 - ids.length)) await clickOverride(id);
    check(
      name("back to the first overrides: marks and cards"),
      !marksDiff(ids) &&
        !cardsDiff(expected, ids) &&
        !sec.querySelector("[data-cradle-full]"),
      marksDiff(ids) ||
        cardsDiff(expected, ids) ||
        (sec.querySelector("[data-cradle-full]")
          ? "the note of the limit stays"
          : ""),
    );

    // another scenario list: other overrides; the equipped ones that it lacks stay visible
    const select = sec.querySelector("select[data-cradle-lists]");
    const options = [...select.options].map((o) => o.value);
    const first = select.value;
    const other = options.find((v) => v !== first);
    select.value = options[options.length - 2] ?? other;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    const listed = cradleStages(document)
      .flat()
      .map((b) => b.dataset.cradleOverride);
    const extra = [
      ...sec.querySelectorAll(
        "[data-cradle-stage=extra] [data-cradle-override]",
      ),
    ].map((b) => b.dataset.cradleOverride);
    const missing = ids.filter((id) => !listed.includes(id));
    check(
      name(
        "another scenario list shows its overrides and keeps the equipped ones",
      ),
      options.length >= 2 &&
        listed.join() !== all.join() &&
        missing.length > 0 &&
        [...extra].sort().join() === [...missing].sort().join() &&
        !marksDiff(ids) &&
        !cardsDiff(expected, ids),
      `${options.length} lists; not in the list [${missing}], shown as extra [${extra}]; ${marksDiff(ids)} ${cardsDiff(expected, ids)}`,
    );
    select.value = first;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    check(
      name("back to the first list"),
      cradleStages(document)
        .flat()
        .map((b) => b.dataset.cradleOverride)
        .join() === all.join() && !marksDiff(ids),
      marksDiff(ids),
    );

    // the switch "Use cradle": off keeps the overrides (dimmed, with a note), on again counts them
    const sw = sec.querySelector("input[data-cradle-switch]");
    sw.click();
    await settle();
    const offState = cradleState();
    check(
      name("cradle off: stored, the overrides stay and are dimmed"),
      offState.on === false &&
        JSON.stringify(offState.slots) ===
          JSON.stringify(stored.build.cradle.slots) &&
        !!sec.querySelector("[data-cradle-off]") &&
        /(^| )opacity-50( |$)/.test(
          sec.querySelector("[data-cradle-list]").parentElement.parentElement
            .className,
        ) &&
        !marksDiff(ids) &&
        !cardsDiff(expected, ids, true),
      `on: ${offState.on}; note: ${!!sec.querySelector("[data-cradle-off]")}; ${marksDiff(ids)} ${cardsDiff(expected, ids, true)}`,
    );
    sec.querySelector("input[data-cradle-switch]").click();
    await settle();
    check(
      name("cradle on again"),
      cradleState().on === true &&
        !sec.querySelector("[data-cradle-off]") &&
        !cardsDiff(expected, ids),
      `on: ${cradleState().on}; ${cardsDiff(expected, ids)}`,
    );

    // "Unequip all" asks first; after it the same overrides are equipped again by clicks
    const ask = window.confirm;
    try {
      window.confirm = () => false;
      sec.querySelector("[data-cradle-clear]").click();
      await settle();
      const kept = cradleIds().length === ids.length;
      window.confirm = () => true;
      sec.querySelector("[data-cradle-clear]").click();
      await settle();
      check(
        name("unequip all: asks, then empties the cradle"),
        kept &&
          cradleIds().length === 0 &&
          cradleCards(document).length === 0 &&
          !marksDiff([]),
        `kept after "no": ${kept}; then ${cradleIds().length} equipped, ${cradleCards(document).length} cards; ${marksDiff([])}`,
      );
    } finally {
      window.confirm = ask;
    }
    for (const id of ids) await clickOverride(id);
    check(
      name("equipped again: marks and cards"),
      !marksDiff(ids) && !cardsDiff(expected, ids),
      marksDiff(ids) || cardsDiff(expected, ids),
    );
  };
  /** Other overrides in the places of the first and the second one. */
  const replaceCradle = async () => {
    const ids = cradleIds();
    await clickOverride(ids[1]);
    await clickOverride(ids[0]);
    await equipAt([22, 13]);
  };

  // ---- combat deviation (section "Combat deviation"): one card, the pickers, rating and switch
  const DEVIATION = "Combat deviation";
  const devSec = (doc) => section(doc, DEVIATION);
  const devCard = (doc) => devSec(doc)?.querySelector("[data-deviation-card]");
  const devState = () => JSON.parse(localStorage.getItem(KEY)).build.deviation;
  /** The card without the simulated activity (it depends on the last run of the simulation). */
  const devSignature = (doc) => {
    const c = devCard(doc);
    if (!c) return null;
    const x = c.cloneNode(true);
    for (const n of x.querySelectorAll("[title]"))
      if (/simulation/i.test(n.getAttribute("title") || "")) n.remove();
    // Qwik keeps slot content that is not projected in a hidden <q:template>: not shown (the
    // innerText of a detached copy would count it)
    for (const n of x.querySelectorAll("q\\:template")) n.remove();
    return signatureOf(x);
  };
  const pickDeviation = async (id) => {
    const btn =
      devSec(document).querySelector("[data-deviation-pick]") ||
      buttonByText(devSec(document), /^Change deviation$/);
    if (!btn) throw new Error("no deviation picker button");
    btn.click();
    const dlg = await waitFor(
      () => document.querySelector("dialog[open]"),
      "deviation dialog",
    );
    const row = await waitFor(
      () => dlg.querySelector(`[data-deviation-option="${id}"]`),
      `deviation ${id} in the dialog`,
    );
    row.click();
    await waitFor(
      () => !document.querySelector("dialog[open]"),
      "dialog closes",
    );
    await waitFor(
      () => devCard(document)?.dataset.deviationCard === id,
      `card ${id}`,
    );
    await settle();
  };
  const toggleDeviationTrait = async (id) => {
    devSec(document).querySelector("[data-deviation-traits]").click();
    const dlg = await waitFor(
      () => document.querySelector("dialog[open]"),
      "trait dialog",
    );
    const row = await waitFor(
      () => dlg.querySelector(`[data-deviation-trait="${id}"]`),
      `trait ${id}`,
    );
    row.click();
    await settle();
    dlg.querySelector("button[aria-label=Close]")?.click();
    await waitFor(
      () => !document.querySelector("dialog[open]"),
      "dialog closes",
    );
    await settle();
  };
  /** The card of a fresh page with the stored build (its first view cannot be stale). */
  const devTruth = async () => {
    const stored = localStorage.getItem(KEY);
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      await new Promise((r) => {
        frame.onload = r;
        frame.src = location.href;
      });
      const doc = frame.contentDocument;
      const id = JSON.parse(stored).build.deviation.id;
      await waitFor(
        () => devCard(doc)?.dataset.deviationCard === id,
        `deviation card ${id} in the fresh page`,
      );
      return await settledRead(doc, () => devSignature(doc));
    } finally {
      frame.remove();
      localStorage.setItem(KEY, stored);
    }
  };
  const ratingButtons = (label = "Skill Rating") => [
    ...devSec(document).querySelectorAll(
      `[role=radiogroup][aria-label="${label}"] [role=radio]`,
    ),
  ];
  const skillCard = (kind) =>
    devCard(document)?.querySelector(`[data-deviation-skill="${kind}"]`);
  /** The game scenario of the combat scenario ("" = Manibus, "1007" = the Deviation scenario). */
  const setGame = async (value) => {
    const sel = document.querySelector("#sc-game");
    if (!sel) throw new Error("no game scenario select");
    sel.value = value || "1000";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const devMode = () =>
    devCard(document)?.querySelector("[data-deviation-mode]")?.dataset
      .deviationMode;
  // the battle skill and the ultimate: cards with the game's label, use switch, Activity Rating,
  // timing; the casts in the result; each state matches a fresh page
  const visitDeviationSkills = async (name, hasWeapon) => {
    const battle = skillCard("battle");
    const ult = skillCard("ultimate");
    check(
      name("skill cards: game labels, default keys, numbers, both used"),
      !!battle &&
        !!ult &&
        /Deviation Battle Skill/i.test(battle.innerText) &&
        /Default: E/.test(battle.innerText) &&
        /Butterfly Swarm/.test(battle.innerText) &&
        /cooldown 15 s/.test(battle.innerText) &&
        /5 hits × 120 % Psi Intensity/.test(battle.innerText) &&
        /Deviation Ultimate/i.test(ult.innerText) &&
        /Default: X/.test(ult.innerText) &&
        /every hit on a weakspot/.test(ult.innerText) &&
        devState().skills.battle.use === true &&
        devState().skills.ultimate.use === true,
      `${battle?.innerText}\n---\n${ult?.innerText}`.slice(0, 600),
    );
    const casts = () => [...document.querySelectorAll("[data-sim-cast]")];
    if (hasWeapon) {
      await waitFor(
        () => casts().length > 0,
        "casts in the result",
        15000,
      ).catch(() => null);
      check(
        name("the result shows casts of both skills"),
        casts().some((x) => x.dataset.simCast === "battle") &&
          casts().some((x) => x.dataset.simCast === "ultimate"),
        casts()
          .map((x) => x.dataset.simCast)
          .join(","),
      );
    }
    // Activity Rating 1: cooldown 25 s
    const a1 = ratingButtons("Activity Rating").find(
      (x) => x.textContent.trim() === "1",
    );
    a1.click();
    await settle();
    const markedA = ratingButtons("Activity Rating").filter(
      (x) => x.getAttribute("aria-checked") === "true",
    );
    check(
      name("Activity Rating 1: one marked button, stored, cooldown 25 s"),
      markedA.length === 1 &&
        markedA[0].textContent.trim() === "1" &&
        devState().activity === 1 &&
        /Activity Rating 25 s/.test(skillCard("battle").innerText),
      `marked [${markedA.map((x) => x.textContent.trim())}], stored ${devState().activity}`,
    );
    // timing of the battle skill
    const sel = skillCard("battle").querySelector(
      "select[data-deviation-skill-timing]",
    );
    sel.value = "reload";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    check(
      name("timing 'at a reload' is stored"),
      devState().skills.battle.timing === "reload",
      devState().skills.battle.timing,
    );
    // the ultimate off
    skillCard("ultimate")
      .querySelector("[data-deviation-skill-use] , input[type=checkbox]")
      .click();
    await settle();
    check(
      name("ultimate off: stored, no ultimate cast"),
      devState().skills.ultimate.use === false &&
        !casts().some((x) => x.dataset.simCast === "ultimate"),
      `use ${devState().skills.ultimate.use}; casts ${casts().map((x) => x.dataset.simCast)}`,
    );
    const t = await devTruth();
    check(
      name("skills changed: matches a fresh page"),
      !(await diffSoon(() => devSignature(document), t)),
      await diffSoon(() => devSignature(document), t),
    );
  };
  const visitDeviation = async (label) => {
    const name = (x) => `${label}: ${DEVIATION}: ${x}`;
    await waitFor(
      () =>
        devSec(document)?.querySelector("[data-deviation-pick]") ||
        devCard(document),
      "the deviation section",
    );
    const hasWeapon = !!JSON.parse(localStorage.getItem(KEY) ?? "{}").build
      ?.weaponId;
    const gameState = () =>
      JSON.parse(localStorage.getItem(KEY)).build.scenario.game;
    // the default game scenario: Manibus
    await setGame("");
    // A: Butterfly's Emissary with Crack Shot
    await pickDeviation("99000001");
    if (!devState().traits.includes("300010"))
      await toggleDeviationTrait("300010");
    await settle();
    const a = await devTruth();
    check(
      name("Butterfly's Emissary with a trait matches a fresh page"),
      !(await diffSoon(() => devSignature(document), a)) &&
        !!devCard(document).querySelector(
          '[data-deviation-trait-card="300010"]',
        ),
      await diffSoon(() => devSignature(document), a),
    );
    // Manibus: battle skill and ultimate; no automatic attack, own damage, level or command skill
    const card = () => devCard(document);
    check(
      name("Manibus: skills, no automatic attack, own damage or command skill"),
      gameState() === "" &&
        devMode() === "skills" &&
        !!card().querySelector("[data-deviation-skills]") &&
        !card().querySelector("[data-deviation-own]") &&
        !card().querySelector("select[data-deviation-level]") &&
        !/Autonomous|Command skill/.test(card().innerText) &&
        ratingButtons("Activity Rating").length === 5,
      `mode ${devMode()}, game "${gameState()}"`,
    );
    // the Deviation scenario: the automatic attack and its own damage, no skills
    await setGame("1007");
    const ad = await devTruth();
    check(
      name(
        "Deviation scenario: automatic attack, own damage, no skills; fresh page",
      ),
      gameState() === "1007" &&
        devMode() === "summon" &&
        !card().querySelector("[data-deviation-skills]") &&
        !!card().querySelector("[data-deviation-own]") &&
        !!card().querySelector("select[data-deviation-level]") &&
        /Weakspot DMG/.test(card().innerText) &&
        ratingButtons("Activity Rating").length === 0 &&
        !(await diffSoon(() => devSignature(document), ad)),
      `mode ${devMode()}, game "${gameState()}"; ${await diffSoon(() => devSignature(document), ad)}`,
    );
    // B: Lonewolf's Whisper in the same place
    await pickDeviation("99000011");
    await settle();
    const b = await devTruth();
    check(
      name(
        "Lonewolf's Whisper after Butterfly's Emissary matches a fresh page",
      ),
      !(await diffSoon(() => devSignature(document), b)) &&
        devState().traits.length === 0 &&
        /Lonewolf/.test(
          devCard(document).querySelector("[data-deviation-name]").textContent,
        ),
      await diffSoon(() => devSignature(document), b),
    );
    // the Skill Rating: one marked button, the stored value, the numbers of the text
    const r2 = ratingButtons().find((x) => x.textContent.trim() === "2");
    r2.click();
    await settle();
    const marked = ratingButtons().filter(
      (x) => x.getAttribute("aria-checked") === "true",
    );
    check(
      name("Skill Rating 2: one marked button, stored, text 31.25 %"),
      marked.length === 1 &&
        marked[0].textContent.trim() === "2" &&
        devState().rating === 2 &&
        /31\.25%/.test(devCard(document).innerText),
      `marked [${marked.map((x) => x.textContent.trim())}], stored ${devState().rating}`,
    );
    const r2b = await devTruth();
    check(
      name("rating 2 matches a fresh page"),
      !(await diffSoon(() => devSignature(document), r2b)),
      await diffSoon(() => devSignature(document), r2b),
    );
    // the level of the attack table
    const lvl = devSec(document).querySelector("select[data-deviation-level]");
    lvl.value = "30";
    lvl.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    check(
      name("level 30 is stored"),
      devState().level === 30,
      devState().level,
    );
    // A again: the card follows
    await pickDeviation("99000001");
    await settle();
    const a2 = await devTruth();
    check(
      name("Butterfly's Emissary again matches a fresh page"),
      !(await diffSoon(() => devSignature(document), a2)) &&
        devState().traits.length === 0,
      (await diffSoon(() => devSignature(document), a2)) +
        ` traits ${devState().traits}`,
    );
    // the skills: in Manibus
    await setGame("");
    await visitDeviationSkills(name, hasWeapon);
    // the own hits (a result row): in the Deviation scenario
    await setGame("1007");
    // the switch: off keeps the deviation, the result has no row of its own hits
    const sw = devSec(document).querySelector("input[data-deviation-switch]");
    const row = () => document.querySelector("[data-result-deviation]");
    if (hasWeapon)
      await waitFor(() => row(), "result row of the deviation", 8000).catch(
        () => null,
      );
    const rowOn = !!row();
    sw.click();
    await settle();
    check(
      name("off: stored, the card stays dimmed with a note, no result row"),
      devState().on === false &&
        devState().id === "99000001" &&
        !!devSec(document).querySelector("[data-deviation-off]") &&
        !row() &&
        (!hasWeapon || rowOn),
      `on ${devState().on}; result row before ${rowOn}, after ${!!row()}`,
    );
    devSec(document).querySelector("input[data-deviation-switch]").click();
    await settle();
    check(
      name("on again"),
      devState().on === true &&
        !devSec(document).querySelector("[data-deviation-off]") &&
        (!hasWeapon ||
          !!(await waitFor(() => row(), "row", 8000).catch(() => null))),
      `on ${devState().on}`,
    );
    await setGame("");
    // remove: the empty state with the picker button
    devSec(document).querySelector("[data-deviation-remove]").click();
    await settle();
    check(
      name("remove: none chosen, switch off"),
      devState().id === null &&
        devState().on === false &&
        !!devSec(document).querySelector("[data-deviation-pick]"),
      JSON.stringify(devState()),
    );
  };

  // ---- calibrations (the weapon tabs "Main weapon" and "Secondary weapon")
  const calibState = (slot) => {
    const b = JSON.parse(localStorage.getItem(KEY)).build;
    return slot === "main" ? b.calib : b.loadout.secondary.calib;
  };
  const calibPanel = (doc, slot) =>
    section(doc, WEAPONS)?.querySelector(`[data-calib-panel="${slot}"]`);
  const calibSignature = (doc, slot) => {
    const c = calibPanel(doc, slot);
    if (!c) return null;
    const x = c.cloneNode(true);
    for (const n of x.querySelectorAll("q\\:template")) n.remove();
    // the note of a card field belongs to the last input, not to the build
    for (const n of x.querySelectorAll("[data-calib-card-note]")) n.remove();
    return signatureOf(x);
  };
  const setSelect = async (sel, value) => {
    sel.value = value;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const setRange = async (el, value) => {
    el.value = String(value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  };
  /** The calibration panel of a weapon tab in a fresh page (first view: not stale). */
  const calibTruth = async (tab, slot) => {
    const stored = localStorage.getItem(KEY);
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      await new Promise((r) => {
        frame.onload = r;
        frame.src = location.href;
      });
      const doc = frame.contentDocument;
      await waitFor(
        () => weaponTabs(doc).length === 3,
        "tabs in the fresh page",
      );
      weaponTabs(doc)[tab].click();
      const print =
        JSON.parse(stored).build[slot === "main" ? "calib" : "loadout"];
      const want = slot === "main" ? print.print : print.secondary.calib.print;
      await waitFor(
        () =>
          calibPanel(doc, slot)?.dataset.calibPrint === want &&
          (!want || calibPanel(doc, slot).querySelector("[data-calib-card]")),
        `calibration ${slot} in the fresh page`,
      );
      return await settledRead(doc, () => calibSignature(doc, slot));
    } finally {
      frame.remove();
      localStorage.setItem(KEY, stored);
    }
  };
  const visitCalibrations = async (label) => {
    const name = (x) => `${label}: calibration: ${x}`;
    let b = JSON.parse(localStorage.getItem(KEY)).build;
    if (!b.weaponId || !b.loadout.secondary.weaponId) {
      await setupWeapons(0);
      await setUse(true);
      b = JSON.parse(localStorage.getItem(KEY)).build;
    }
    // main weapon: the first general blueprint, then another sub-attribute and the lowest roll
    await weaponTab(0);
    const sel = await waitFor(
      () =>
        calibPanel(document, "main")?.querySelector(
          "select[data-calib-select]",
        ),
      "calibration select of the main weapon",
    );
    const opts = [...sel.querySelectorAll("optgroup option")].map(
      (o) => o.value,
    );
    check(
      name("the main weapon has blueprints of its type"),
      opts.length > 0,
      opts.length,
    );
    await setSelect(sel, opts[0]);
    const s1 = calibState("main");
    const card = calibPanel(document, "main").querySelector(
      "[data-calib-card]",
    );
    const attack = calibPanel(document, "main").querySelector(
      "input[data-calib-attack]",
    );
    check(
      name("blueprint chosen: stored, card, Attack roll at its maximum"),
      s1.print === opts[0] &&
        !!card &&
        !!attack &&
        attack.value === attack.max &&
        s1.attack === null,
      `${JSON.stringify(s1)} roll ${attack?.value}/${attack?.max}`,
    );
    const t1 = await calibTruth(0, "main");
    check(
      name("main: matches a fresh page"),
      !(await diffSoon(() => calibSignature(document, "main"), t1)),
      await diffSoon(() => calibSignature(document, "main"), t1),
    );
    const subSel = calibPanel(document, "main").querySelector(
      "select[data-calib-sub]",
    );
    const subs = [...subSel.options].map((o) => o.value);
    await setSelect(subSel, subs[subs.length - 1]);
    await setRange(
      calibPanel(document, "main").querySelector("input[data-calib-attack]"),
      calibPanel(document, "main").querySelector("input[data-calib-attack]")
        .min,
    );
    const s2 = calibState("main");
    check(
      name("sub-attribute and roll are stored"),
      s2.sub === subs[subs.length - 1] &&
        Math.abs(
          s2.attack -
            Number(
              calibPanel(document, "main").querySelector(
                "input[data-calib-attack]",
              ).min,
            ),
        ) < 1e-9,
      JSON.stringify(s2),
    );
    const t2 = await calibTruth(0, "main");
    check(
      name("main changed: matches a fresh page"),
      !(await diffSoon(() => calibSignature(document, "main"), t2)),
      await diffSoon(() => calibSignature(document, "main"), t2),
    );
    // secondary weapon: the last blueprint of its list
    await weaponTab(1);
    const sel2 = await waitFor(
      () =>
        calibPanel(document, "secondary")?.querySelector(
          "select[data-calib-select]",
        ),
      "calibration select of the secondary weapon",
    );
    const opts2 = [...sel2.querySelectorAll("optgroup option")].map(
      (o) => o.value,
    );
    await setSelect(sel2, opts2[opts2.length - 1]);
    const t3 = await calibTruth(1, "secondary");
    check(
      name("secondary: stored, matches a fresh page"),
      calibState("secondary").print === opts2[opts2.length - 1] &&
        !(await diffSoon(() => calibSignature(document, "secondary"), t3)),
      await diffSoon(() => calibSignature(document, "secondary"), t3),
    );
    // switch back and forth: each tab shows its own calibration
    const bad = [];
    for (const [tab, slot, t] of [
      [0, "main", t2],
      [1, "secondary", t3],
      [0, "main", t2],
      [1, "secondary", t3],
    ]) {
      await weaponTab(tab);
      await settle();
      const d = await diffSoon(() => calibSignature(document, slot), t);
      if (d) bad.push(`${slot}: ${d}`);
    }
    check(
      name("4 tab switches match a fresh page"),
      !bad.length,
      bad.slice(0, 2).join(" | "),
    );
    // the comparison shows the calibration of build B (the build itself as B)
    // the inventory keeps the calibration of the main weapon
    await weaponTab(0);
    const inv = () =>
      JSON.parse(localStorage.getItem("oh-inventory-v1") ?? "[]");
    const before = inv().length;
    const invBtn = section(document, WEAPONS).querySelector(
      "[q\\:slot=actions] button, header button",
    );
    const addBtn = [
      ...section(document, WEAPONS).querySelectorAll("header button"),
    ].find((x) =>
      /inventory/i.test(x.getAttribute("aria-label") || x.title || ""),
    );
    (addBtn || invBtn)?.click();
    await settle();
    const added = inv().find(
      (x) =>
        x.kind === "weapon" &&
        x.weaponId === JSON.parse(localStorage.getItem(KEY)).build.weaponId &&
        x.calib,
    );
    check(
      name("the inventory keeps the weapon with its calibration"),
      inv().length >= before &&
        !!added &&
        added.calib.print === calibState("main").print,
      JSON.stringify(added ?? inv().slice(-1)),
    );
    // remove
    calibPanel(document, "main").querySelector("[data-calib-remove]").click();
    await settle();
    check(
      name("remove: none stored, no card"),
      calibState("main").print === "" &&
        !calibPanel(document, "main").querySelector("[data-calib-card]"),
      JSON.stringify(calibState("main")),
    );
  };

  /**
   * The card fields of the calibration ("calib-card", also in "all" after "calib"): SN700 - Finale
   * T5 ★6 with Copper Ammo and the legendary Rapid Shot Style, "DMG on card" 1883 sets the roll to
   * 41.6 %, "Crit Rate on card" 23,3 sets the sub-attribute to 13.3 % (base 10 %); a value outside
   * the range sets the bound and shows a note; another star keeps the roll and shows the card value
   * of the new star; another weapon of the same type keeps the roll; the secondary weapon's field
   * sets its own slider; each step compared with a fresh page.
   */
  const visitCalibCard = async (label) => {
    const name = (x) => `${label}: card fields: ${x}`;
    await waitFor(
      () => weaponTabs(document).length === 3,
      "the calculator is loaded",
      90000,
    );
    const panel = () => calibPanel(document, "main");
    const field = (slot, kind) =>
      calibPanel(document, slot)?.querySelector(
        `input[data-calib-card-${kind}="${slot}"]`,
      );
    const typeInto = async (el, text) => {
      el.focus();
      el.value = text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
    };
    const clickRadio = async (group, text) => {
      const g = section(document, WEAPONS)?.querySelector(
        `[role=radiogroup][aria-label=${group}]`,
      );
      const r = [...(g?.querySelectorAll("[role=radio]") ?? [])].find(
        (x) => x.textContent.trim() === text,
      );
      if (!r) throw new Error(`no ${group} ${text}`);
      r.click();
      await settle();
    };
    /** The main weapon from "All weapons" of the picker (an inventory row brings its own calibration). */
    const pickMain = async (weapon) => {
      await weaponTab(0);
      const btn = buttonByText(
        section(document, WEAPONS),
        /^(Choose a weapon|Change weapon)$/,
      );
      if (!btn) throw new Error("no weapon button");
      btn.click();
      const dlg = await waitFor(
        () => document.querySelector("dialog[open]"),
        "weapon dialog",
      );
      await settle();
      const input = dlg.querySelector("input");
      input.value = weapon;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      const all = [...dlg.querySelectorAll("section")].find(
        (g) =>
          g.querySelector(":scope > h3")?.textContent.trim() === "All weapons",
      );
      const row = [...(all?.querySelectorAll("button") ?? [])].find((x) =>
        x.textContent.includes(weapon),
      );
      if (!row) throw new Error(`no weapon ${weapon} in "All weapons"`);
      row.click();
      await waitFor(
        () => !document.querySelector("dialog[open]"),
        "dialog closes",
      );
      await settle();
    };
    const compareFresh = async (tab, slot, what) => {
      const t = await calibTruth(tab, slot);
      const d = await diffSoon(() => calibSignature(document, slot), t);
      check(name(`${what}: matches a fresh page`), !d, d);
    };
    // a secondary weapon first (setupWeapons also changes the main weapon)
    const b = JSON.parse(localStorage.getItem(KEY) ?? "null")?.build;
    if (!b?.loadout?.secondary?.weaponId) {
      await setupWeapons(0);
      await setUse(true);
    }
    // SN700 - Finale, T5 ★6, Copper Ammo, legendary Rapid Shot Style with Crit Rate
    await pickMain("SN700 - Finale");
    await clickRadio("Tier", "5");
    await clickRadio("Stars", "6");
    const ammoSel = section(document, WEAPONS).querySelector(
      'select[data-ammo-select="main"]',
    );
    const copper = [...(ammoSel?.options ?? [])].find((o) =>
      /Copper/.test(o.textContent),
    );
    if (copper) await setSelect(ammoSel, copper.value);
    const sel = await waitFor(
      () => panel()?.querySelector("select[data-calib-select]"),
      "calibration select of the main weapon",
    );
    const rapid = [...sel.querySelectorAll("optgroup option")].find((o) =>
      /Rapid Shot.*Legendary/.test(o.textContent),
    );
    if (!rapid) throw new Error("no legendary Rapid Shot Style");
    await setSelect(sel, rapid.value);
    const subSel = await waitFor(
      () => panel()?.querySelector("select[data-calib-sub]"),
      "sub-attribute select",
    );
    const critOpt = [...subSel.options].find((o) =>
      /^Crit rate/i.test(o.textContent.trim()),
    );
    if (!critOpt) throw new Error("no Crit Rate sub-attribute");
    await setSelect(subSel, critOpt.value);
    const dmg = await waitFor(() => field("main", "dmg"), "DMG on card");
    check(
      name(
        "the field shows the card DMG of the maximum roll (1330 × 1.5 = 1995)",
      ),
      dmg.value === "1995" && !!copper,
      `${dmg.value}, copper ${!!copper}`,
    );
    await typeInto(dmg, "1883");
    let st = calibState("main");
    const slider = () => panel().querySelector("input[data-calib-attack]");
    check(
      name("DMG 1883 sets the roll to 41.6 % (stored, slider, field, no note)"),
      Math.abs(st.attack - 0.416) < 1e-9 &&
        Math.abs(Number(slider().value) - 0.416) < 1e-9 &&
        field("main", "dmg").value === "1883" &&
        !panel().querySelector("[data-calib-card-note]"),
      `${JSON.stringify(st)} slider ${slider().value} field ${field("main", "dmg").value}`,
    );
    const sub = await waitFor(() => field("main", "sub"), "Crit Rate on card");
    await typeInto(sub, "23,3");
    st = calibState("main");
    check(
      name("Crit Rate 23,3 % sets the sub-attribute to 13.3 % (base 10 %)"),
      Math.abs(st.subValue - 0.133) < 1e-9 &&
        field("main", "sub").value === "23.3",
      `${JSON.stringify(st)} field ${field("main", "sub").value}`,
    );
    await compareFresh(0, "main", "Finale 1883 / 23.3 %");
    // the Attack in two levels: 1,330 × 1.416 = 1,883, the style's −10 % on top: 1,695 (as in the game)
    const levels =
      panel().querySelector("[data-calib-attack-sum]")?.textContent ?? "";
    check(
      name(
        "the Attack line: 1,330 × (1 + 41.6 % roll) = 1,883, × (1 − 10 %) = 1,695",
      ),
      /1,330 × \(1 \+ 41\.6 % roll\) = 1,883/.test(levels) &&
        /1,883 × \(1 − 10 %\) = 1,695/.test(levels),
      levels,
    );
    const effAttack = () =>
      document
        .querySelector('[data-eff="attack"] dd > span:last-child')
        ?.textContent.trim() ?? "";
    await waitFor(
      () => effAttack() === "1,695",
      "the result's Attack 1,695",
      90000,
    ).catch(() => null);
    check(
      name("the result's Attack is 1,695 (the game's Attack with Rapid Shot)"),
      effAttack() === "1,695",
      effAttack(),
    );
    // outside the range: the maximum and a note
    await typeInto(field("main", "dmg"), "2100");
    st = calibState("main");
    const note = panel().querySelector("[data-calib-card-note]");
    check(
      name("DMG 2100 needs more than 50 %: the maximum and a note"),
      Math.abs(st.attack - 0.5) < 1e-9 &&
        field("main", "dmg").value === "1995" &&
        !!note &&
        /outside/.test(note.textContent),
      `${JSON.stringify(st)} field ${field("main", "dmg").value} note ${note?.textContent}`,
    );
    await setRange(slider(), 0.45);
    check(
      name("moving the slider removes the note"),
      !panel().querySelector("[data-calib-card-note]"),
      panel().querySelector("[data-calib-card-note]")?.textContent ?? "",
    );
    await typeInto(field("main", "dmg"), "1883");
    // another star: the roll stays, the field shows the card of the new star (1276.8 × 1.416)
    await clickRadio("Stars", "5");
    st = calibState("main");
    check(
      name("star 5: the roll stays 41.6 %, the field shows 1808"),
      Math.abs(st.attack - 0.416) < 1e-9 &&
        field("main", "dmg").value === "1808" &&
        field("main", "sub").value === "23.3",
      `${JSON.stringify(st)} field ${field("main", "dmg").value} / ${field("main", "sub").value}`,
    );
    await compareFresh(0, "main", "star 5");
    await clickRadio("Stars", "6");
    // another weapon of the same type keeps the calibration and shows its own card value
    await pickMain("AWS.338 - Bullseye");
    st = calibState("main");
    check(
      name(
        "AWS.338 - Bullseye: the roll stays, the field shows another card value",
      ),
      st.print === rapid.value &&
        Math.abs(st.attack - 0.416) < 1e-9 &&
        !!field("main", "dmg") &&
        field("main", "dmg").value !== "1883",
      `${JSON.stringify(st)} field ${field("main", "dmg")?.value}`,
    );
    await compareFresh(0, "main", "AWS.338 - Bullseye");
    // the secondary weapon: its field sets its own slider
    await weaponTab(1);
    const sel2 = await waitFor(
      () =>
        calibPanel(document, "secondary")?.querySelector(
          "select[data-calib-select]",
        ),
      "calibration select of the secondary weapon",
    );
    if (!calibState("secondary").print) {
      const o2 = [...sel2.querySelectorAll("optgroup option")];
      await setSelect(sel2, o2[o2.length - 1].value);
    }
    const slider2 = () =>
      calibPanel(document, "secondary").querySelector(
        "input[data-calib-attack]",
      );
    const min2 = Number(slider2().min);
    await setRange(slider2(), min2);
    const atMin = field("secondary", "dmg").value;
    await setRange(slider2(), slider2().max);
    await typeInto(field("secondary", "dmg"), atMin);
    const s2 = calibState("secondary");
    check(
      name(
        "secondary: the card value of the lowest roll sets the slider back to it",
      ),
      s2.attack >= min2 - 1e-9 &&
        s2.attack < min2 + 0.02 &&
        field("secondary", "dmg").value === atMin &&
        Math.abs(calibState("main").attack - 0.416) < 1e-9,
      `${JSON.stringify(s2)} field ${field("secondary", "dmg").value} (${atMin})`,
    );
    const tSec = await calibTruth(1, "secondary");
    const tMain = await calibTruth(0, "main");
    const bad = [];
    for (const [tab, slot, t] of [
      [0, "main", tMain],
      [1, "secondary", tSec],
      [0, "main", tMain],
      [1, "secondary", tSec],
    ]) {
      await weaponTab(tab);
      await settle();
      const d = await diffSoon(() => calibSignature(document, slot), t);
      if (d) bad.push(`${slot}: ${d}`);
    }
    check(
      name("4 tab switches: each field shows its own weapon's card value"),
      !bad.length,
      bad.slice(0, 2).join(" | "),
    );
    await weaponTab(0);
  };

  // ---- ammunition (the weapon tabs "Main weapon" and "Secondary weapon")
  const ammoState = (slot) => {
    const b = JSON.parse(localStorage.getItem(KEY)).build;
    return (
      (slot === "main" ? b.ammo : b.loadout.secondary.ammo) ?? { item: "" }
    );
  };
  const ammoPanel = (doc, slot) =>
    section(doc, WEAPONS)?.querySelector(`[data-ammo-panel="${slot}"]`);
  const ammoSignature = (doc, slot) => {
    const c = ammoPanel(doc, slot);
    if (!c) return null;
    const x = c.cloneNode(true);
    for (const n of x.querySelectorAll("q\\:template")) n.remove();
    return signatureOf(x);
  };
  /** The simulated DPS of the result ("" while there is none). */
  const simDps = (doc) => {
    const label = [...doc.querySelectorAll("div")].find(
      (d) =>
        d.children.length <= 1 && /^Simulated DPS/.test(d.textContent.trim()),
    );
    return label ? norm(label.nextElementSibling?.textContent ?? "") : "";
  };
  const dpsNumber = (x) => Number(String(x).replace(/[^\d.]/g, "")) || 0;
  /** The ammo panel of a weapon tab in a fresh page (first view: not stale). */
  const ammoTruth = async (tab, slot) => {
    const stored = localStorage.getItem(KEY);
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      await new Promise((r) => {
        frame.onload = r;
        frame.src = location.href;
      });
      const doc = frame.contentDocument;
      await waitFor(
        () => weaponTabs(doc).length === 3,
        "tabs in the fresh page",
      );
      weaponTabs(doc)[tab].click();
      await waitFor(
        () => ammoPanel(doc, slot)?.querySelector("[data-ammo-card]"),
        `ammunition ${slot} in the fresh page`,
      );
      return await settledRead(doc, () => ({
        sig: ammoSignature(doc, slot),
        dps: simDps(doc),
      }));
    } finally {
      frame.remove();
      localStorage.setItem(KEY, stored);
    }
  };
  /** Wait until the simulated DPS of the page is another than `old`. */
  const dpsChanged = (old) =>
    waitFor(
      () => {
        const d = simDps(document);
        return d && d !== old && !/…/.test(d) ? d : null;
      },
      "a new simulated DPS",
      90000,
    ).catch(() => simDps(document));
  const visitAmmo = async (label) => {
    const name = (x) => `${label}: ammunition: ${x}`;
    const stored = () =>
      JSON.parse(localStorage.getItem(KEY) ?? "{}").build ?? {
        loadout: { secondary: {} },
      };
    let b = stored();
    if (!b.weaponId || !b.loadout.secondary.weaponId) {
      await setupWeapons(0);
      await setUse(true);
      b = stored();
    }
    await weaponTab(0);
    const sel = await waitFor(
      () =>
        ammoPanel(document, "main")?.querySelector("select[data-ammo-select]"),
      "ammunition select of the main weapon",
    );
    // default: the best bullet ("" in the build), its card with the values
    if (ammoState("main").item) await setSelect(sel, "");
    const opts = [...sel.options].map((o) => o.value);
    const bestName = norm(
      ammoPanel(document, "main").querySelector("[data-ammo-name]")
        ?.textContent ?? "",
    );
    const values = [
      ...ammoPanel(document, "main").querySelectorAll(
        "[data-ammo-affixes] .text-data-ref",
      ),
    ].map((x) => norm(x.textContent));
    check(
      name("default: the best bullet, its values turquoise"),
      opts.length > 1 &&
        opts[0] === "" &&
        sel.value === "" &&
        ammoState("main").item === "" &&
        !!bestName &&
        values.length > 0,
      `${opts.length} options, ${bestName}, ${values.join(" ")}`,
    );
    await settle();
    const dpsBest = simDps(document);
    // the lowest bullet: stored, another card, a lower DPS
    await setSelect(sel, opts[opts.length - 1]);
    const dpsLow = await dpsChanged(dpsBest);
    const lowName = norm(
      ammoPanel(document, "main").querySelector("[data-ammo-name]")
        ?.textContent ?? "",
    );
    check(
      name("the lowest bullet: stored, its card, a lower DPS"),
      ammoState("main").item === opts[opts.length - 1] &&
        lowName &&
        lowName !== bestName &&
        dpsNumber(dpsLow) < dpsNumber(dpsBest),
      `${JSON.stringify(ammoState("main"))} ${lowName} ${dpsBest} -> ${dpsLow}`,
    );
    const t1 = await ammoTruth(0, "main");
    check(
      name("main: panel and DPS match a fresh page"),
      !(await diffSoon(() => ammoSignature(document, "main"), t1.sig)) &&
        t1.dps === simDps(document),
      (await diffSoon(() => ammoSignature(document, "main"), t1.sig)) ||
        `${t1.dps} / ${simDps(document)}`,
    );
    // secondary weapon: the second bullet of its list
    await weaponTab(1);
    const sel2 = await waitFor(
      () =>
        ammoPanel(document, "secondary")?.querySelector(
          "select[data-ammo-select]",
        ),
      "ammunition select of the secondary weapon",
    );
    const opts2 = [...sel2.options].map((o) => o.value);
    await setSelect(sel2, opts2[1]);
    const t2 = await ammoTruth(1, "secondary");
    check(
      name("secondary: stored, matches a fresh page"),
      ammoState("secondary").item === opts2[1] &&
        ammoState("main").item === opts[opts.length - 1] &&
        !(await diffSoon(() => ammoSignature(document, "secondary"), t2.sig)),
      (await diffSoon(() => ammoSignature(document, "secondary"), t2.sig)) ||
        JSON.stringify(ammoState("secondary")),
    );
    // switch back and forth: each tab shows its own bullet
    const bad = [];
    for (const [tab, slot, t] of [
      [0, "main", t1],
      [1, "secondary", t2],
      [0, "main", t1],
      [1, "secondary", t2],
    ]) {
      await weaponTab(tab);
      await settle();
      const d = await diffSoon(() => ammoSignature(document, slot), t.sig);
      if (d) bad.push(`${slot}: ${d}`);
    }
    check(
      name("4 tab switches match a fresh page"),
      !bad.length,
      bad.slice(0, 2).join(" | "),
    );
    // the inventory keeps no ammunition
    const inv = JSON.parse(localStorage.getItem("oh-inventory-v1") ?? "[]");
    check(
      name("the inventory keeps no ammunition"),
      inv.every((x) => !("ammo" in x)),
      inv.length,
    );
    // back to the default (best) on both guns
    await weaponTab(1);
    await setSelect(
      ammoPanel(document, "secondary").querySelector(
        "select[data-ammo-select]",
      ),
      "",
    );
    await weaponTab(0);
    await setSelect(
      ammoPanel(document, "main").querySelector("select[data-ammo-select]"),
      "",
    );
    const dpsBack = await waitFor(
      () => (simDps(document) === dpsBest ? dpsBest : null),
      "the DPS of the start",
      90000,
    ).catch(() => simDps(document));
    check(
      name("back to the best bullet: stored, the DPS of the start"),
      ammoState("main").item === "" &&
        ammoState("secondary").item === "" &&
        dpsBack === dpsBest,
      `${dpsBest} / ${dpsBack}`,
    );
  };

  // ---- food and drinks (section "Food and drinks")
  const FOOD = "Food and drinks";
  const foodSec = (doc) => section(doc, FOOD);
  const foodState = () =>
    JSON.parse(localStorage.getItem(KEY) ?? "{}").build?.food ?? {
      on: true,
      chef: false,
      items: [],
    };
  const foodSignature = (doc) => {
    const list = foodSec(doc)?.querySelectorAll(
      "[data-food-card], [data-food-empty], [data-food-total]",
    );
    if (!list) return null;
    const box = document.createElement("div");
    for (const n of list) box.appendChild(n.cloneNode(true));
    for (const n of box.querySelectorAll("[title]"))
      if (/simulation/i.test(n.getAttribute("title") || "")) n.remove();
    for (const n of box.querySelectorAll("q\\:template")) n.remove();
    document.body.appendChild(box);
    try {
      return signatureOf(box);
    } finally {
      box.remove();
    }
  };
  const foodTruth = async () => {
    const stored = localStorage.getItem(KEY);
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      await new Promise((r) => {
        frame.onload = r;
        frame.src = location.href;
      });
      const doc = frame.contentDocument;
      const want = JSON.parse(stored).build.food.items.length;
      await waitFor(
        () =>
          foodSec(doc)?.querySelector("[data-food-list] [data-food-item]") &&
          foodSec(doc).querySelectorAll("[data-food-card]").length ===
            Math.min(want, 4),
        "food in the fresh page",
      );
      return await settledRead(doc, () => foodSignature(doc));
    } finally {
      frame.remove();
      localStorage.setItem(KEY, stored);
    }
  };
  const eat = async (id) => {
    const btn = await waitFor(
      () => foodSec(document).querySelector(`[data-food-item="${id}"]`),
      `food item ${id}`,
    );
    btn.click();
    await settle();
  };
  const visitFood = async (label) => {
    const name = (x) => `${label}: food: ${x}`;
    await waitFor(
      () =>
        foodSec(document)?.querySelector("[data-food-list] [data-food-item]"),
      "the food list",
    );
    for (const id of [...foodState().items]) {
      const b = foodSec(document).querySelector(`[data-food-item="${id}"]`);
      if (b) b.click();
      await settle();
    }
    // search and filter
    const search = foodSec(document).querySelector("input[data-food-search]");
    search.value = "crumbly";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    const found = [
      ...foodSec(document).querySelectorAll("[data-food-item]"),
    ].map((x) => x.dataset.foodItem);
    check(
      name("search 'crumbly' finds Crumbly Bread"),
      found.includes("30110345"),
      found.join(","),
    );
    search.value = "";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    foodSec(document).querySelector('[data-food-filter="drink"]').click();
    await settle();
    const kinds = new Set(
      [...foodSec(document).querySelectorAll("[data-food-item]")].map(
        (x) => x.dataset.foodItemKind,
      ),
    );
    check(
      name("filter 'drinks' shows only drinks"),
      kinds.size === 1 && kinds.has("drink"),
      [...kinds].join(","),
    );
    foodSec(document).querySelector('[data-food-filter="all"]').click();
    await settle();
    // Crumbly Bread and a Whimsical Drink
    await eat("30110345");
    await eat("30110401");
    check(
      name("bread and drink: stored, two cards"),
      foodState().items.join(",") === "30110345,30110401" &&
        foodSec(document).querySelectorAll("[data-food-card]").length === 2,
      foodState().items.join(","),
    );
    const t1 = await foodTruth();
    check(
      name("two items match a fresh page"),
      !(await diffSoon(() => foodSignature(document), t1)),
      await diffSoon(() => foodSignature(document), t1),
    );
    // a second food replaces the bread
    await eat("30110303");
    check(
      name("a second food replaces the first (one food slot)"),
      foodState().items.join(",") === "30110401,30110303" &&
        !!foodSec(document).querySelector('[data-food-message="replaced"]'),
      foodState().items.join(","),
    );
    const t2 = await foodTruth();
    check(
      name("replaced: matches a fresh page"),
      !(await diffSoon(() => foodSignature(document), t2)),
      await diffSoon(() => foodSignature(document), t2),
    );
    // the Chef class: two food slots
    foodSec(document).querySelector("input[data-food-chef]").click();
    await settle();
    await eat("30110345");
    check(
      name("Chef: two foods and a drink"),
      foodState().chef === true &&
        foodSec(document).querySelectorAll(
          '[data-food-card][data-food-kind="food"]',
        ).length === 2,
      foodState().items.join(","),
    );
    const t3 = await foodTruth();
    check(
      name("Chef: matches a fresh page"),
      !(await diffSoon(() => foodSignature(document), t3)),
      await diffSoon(() => foodSignature(document), t3),
    );
    // the switch "Use food"
    foodSec(document).querySelector("input[data-food-switch]").click();
    await settle();
    check(
      name("off: stored, the note"),
      foodState().on === false &&
        !!foodSec(document).querySelector("[data-food-off]"),
      String(foodState().on),
    );
    foodSec(document).querySelector("input[data-food-switch]").click();
    await settle();
    check(
      name("on again"),
      foodState().on === true &&
        !foodSec(document).querySelector("[data-food-off]"),
      String(foodState().on),
    );
  };

  // ---- the melee kill trigger: the Kukri, the switch, the plan, the kills in the result
  const visitKill = async (label) => {
    const name = (x) => `${label}: kill: ${x}`;
    const w = () => section(document, WEAPONS);
    const stored = () => JSON.parse(localStorage.getItem(KEY)).build;
    // the build is written after a short pause, in an idle moment: wait for it
    const storedSoon = (fn) =>
      waitFor(() => fn(stored()), "stored", 4000).catch(() => false);
    if (!stored().weaponId) {
      await weaponTab(0);
      await pickIn(w(), /^(Choose a weapon|Change weapon)$/, 5);
    }
    // the Kukri (Wilderness Hunter) as the melee weapon
    await weaponTab(2);
    const btn = buttonByText(
      w(),
      /^(Choose a melee weapon|Change melee weapon)$/,
    );
    btn.click();
    const dlg = await waitFor(
      () => document.querySelector("dialog[open]"),
      "melee picker",
    );
    await settle();
    const row = [...dlg.querySelectorAll("section button")].find((b) =>
      /Kukri/.test(b.textContent),
    );
    if (!row) throw new Error("no Kukri in the melee picker");
    row.click();
    await waitFor(() => !document.querySelector("dialog[open]"), "closes");
    await settle();
    await setUse(true);
    check(
      name("Kukri chosen"),
      stored().loadout.melee.weaponId === "13910401",
      stored().loadout.melee.weaponId,
    );
    await weaponTab(2);
    const killBox = () =>
      w().querySelector("[data-melee-kill] label input[type=checkbox]");
    if (!killBox().checked) killBox().click();
    await storedSoon((b) => b.loadout.melee.kill === true);
    await settle();
    check(
      name("switch on: stored, swing times and the ice cube check shown"),
      stored().loadout.melee.kill === true &&
        !!w().querySelector("#melee-light-time") &&
        !!w().querySelector("#melee-heavy-time") &&
        /2\.5 × Psi Intensity/.test(
          w().querySelector("[data-kill-check]")?.textContent ?? "",
        ),
      w().querySelector("[data-kill-check]")?.textContent ?? "no check",
    );
    const light = w().querySelector("#melee-light-time");
    light.value = "0.6";
    light.dispatchEvent(new Event("input", { bubbles: true }));
    await storedSoon((b) => b.loadout.melee.lightTime === "0.6");
    check(
      name("light swing time stored"),
      stored().loadout.melee.lightTime === "0.6",
      stored().loadout.melee.lightTime,
    );
    // the melee tab after tab switches: as a fresh page
    const expected = await weaponTruth(JSON.parse(localStorage.getItem(KEY)));
    const bad = [];
    for (const i of [2, 0, 2, 1, 2]) {
      await weaponTab(i);
      await settle();
      if (i !== 2) continue;
      const d = await diffSoon(() => weaponSignature(document), expected[2]);
      if (d) bad.push(d);
    }
    check(name("melee tab matches a fresh page"), !bad.length, bad[0] ?? "");
    // the manual plan: kill settings
    const plan = () => w().querySelector("[data-swap-plan]");
    buttonByText(plan(), /^Manual$/)?.click();
    await settle();
    const cycle = (c) => plan().querySelector(`[data-kill-cycle="${c}"]`);
    check(
      name("manual plan shows the kill settings"),
      !!plan().querySelector("[data-plan-kill]") && !!cycle("every"),
      "",
    );
    for (const c of ["reload", "off", "every"]) {
      cycle(c).click();
      await storedSoon((b) => b.loadout.plan.killCycle === c);
      const marked = [
        ...plan().querySelectorAll("[data-kill-cycle][aria-checked=true]"),
      ].map((x) => x.dataset.killCycle);
      check(
        name(`cycle ${c}: stored, one button marked`),
        stored().loadout.plan.killCycle === c &&
          marked.length === 1 &&
          marked[0] === c,
        `${stored().loadout.plan.killCycle} / ${marked.join(",")}`,
      );
    }
    const every = plan().querySelector("#plan-killevery");
    every.value = "8";
    every.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    const pre = plan().querySelector("#plan-prekills");
    pre.value = "1";
    pre.dispatchEvent(new Event("input", { bubbles: true }));
    await storedSoon(
      (b) =>
        b.loadout.plan.killEvery === "8" && b.loadout.plan.preKills === "1",
    );
    check(
      name("interval stored"),
      stored().loadout.plan.killEvery === "8",
      stored().loadout.plan.killEvery,
    );
    // the result: kills, the buff window and its uptime
    const kills = () => document.querySelector("[data-sim-kills]");
    await waitFor(
      () => kills() && document.querySelectorAll("[data-sim-kill]").length > 0,
      "kills in the result",
      20000,
    );
    await settle();
    check(
      name("manual: kills, the buff window and the uptime in the result"),
      // a kill every 8 s in 60 s; a refresh of the secondary weapon goes first, so a kill can wait
      // for its phase (with shorter reloads 4 kills in the fight are possible)
      document.querySelectorAll("[data-sim-kill]").length >= 4 &&
        document.querySelectorAll("[data-sim-kill-window]").length > 0 &&
        !!document.querySelector("[data-sim-kill-uptime]") &&
        /a kill every 8 s/.test(plan().textContent),
      norm(kills()?.textContent ?? ""),
    );
    // automatic: the best plan with kills
    buttonByText(plan(), /^Automatic \(best\)$/)?.click();
    await settle();
    await waitFor(
      () => /Best plan of the simulation/.test(plan().textContent),
      "best plan",
      90000,
    );
    // kills before the fight count too: whether kills in the fight pay off depends on the build
    // and its combat scenario (at full HP the best plan of this build kills before the fight only)
    await waitFor(
      () =>
        /kill/i.test(plan().querySelector("ol")?.textContent ?? "") &&
        !!document.querySelector("[data-sim-kill-uptime]"),
      "kills of the best plan",
      90000,
    );
    check(
      name("automatic: the best plan has kills"),
      /kill/i.test(plan().querySelector("ol")?.textContent ?? "") &&
        !!document.querySelector("[data-sim-kill-uptime]"),
      norm(plan().querySelector("ol")?.textContent ?? ""),
    );
    // the switch off: no kills
    await weaponTab(2);
    killBox().click();
    await storedSoon((b) => b.loadout.melee.kill === false);
    await waitFor(
      () => !document.querySelector("[data-sim-kills]"),
      "no kills without the switch",
      90000,
    );
    check(
      name("switch off: stored, no kills in the result, no kill settings"),
      stored().loadout.melee.kill === false &&
        !document.querySelector("[data-sim-kill]") &&
        !w().querySelector("#melee-light-time"),
      "",
    );
  };

  // ---- new build, load a build: everything on screen must follow without a reload
  /** The tab that is open is a view setting, not part of the build: both pages show the first tab. */
  const firstTabs = async (doc) => {
    for (const title of ["Mods", "Armor"]) {
      tiles(doc, title)[0]?.click();
      await settle();
      // the tile of an empty slot opens its picker
      doc.querySelector("dialog[open] button[aria-label=Close]")?.click();
      await settle();
    }
    weaponTabs(doc)[0]?.click();
    await settle();
  };
  /** The whole calculator of a page: build bar and every section (text, controls, marks, icons). */
  const pageSignature = (doc) => {
    const part = (el) => ({
      // a measured time ("12 plans tried in 610 ms") differs on every page
      text: norm(el.innerText ?? el.textContent).replace(
        /\d[\d,.]* ms\b/g,
        "# ms",
      ),
      controls: [...el.querySelectorAll("input,select")].map((x) =>
        x.type === "checkbox" || x.type === "radio"
          ? `${x.type}:${x.checked}`
          : `${x.type}:${x.value}`,
      ),
      selected: [
        ...el.querySelectorAll("[aria-checked=true],[aria-pressed=true]"),
      ].map((x) => norm(x.innerText ?? x.textContent)),
      icons: [...el.querySelectorAll("[role=img]")].map((x) =>
        x.getAttribute("aria-label"),
      ),
    });
    const out = {};
    const bar = doc.querySelector("#build-name")?.parentElement;
    if (bar) out["build bar"] = part(bar);
    for (const s of doc.querySelectorAll("section")) {
      const h = s.querySelector("h2")?.textContent.trim();
      if (h) out[h] = part(s);
    }
    return out;
  };
  /** The page signature of a fresh page that starts with the stored state. */
  const freshPageSignature = async () => {
    const stored = localStorage.getItem(KEY);
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      await new Promise((r) => {
        frame.onload = r;
        frame.src = location.href;
      });
      const doc = frame.contentDocument;
      await waitFor(
        () =>
          weaponTabs(doc).length === 3 &&
          weaponTabs(doc)[2].textContent.trim().length > 14 &&
          section(doc, FOOD) &&
          section(doc, CRADLE)?.querySelector("[data-cradle-override]"),
        "the fresh page is loaded",
        90000,
      );
      await settle(doc);
      await firstTabs(doc);
      return await settledRead(doc, () => pageSignature(doc));
    } finally {
      frame.remove();
      localStorage.setItem(KEY, stored);
    }
  };
  /** Which sections differ: "Mods: text differs at ...". */
  const pageDiff = (a, b) => {
    const out = [];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = diff(a[k], b[k]);
      if (d) out.push(`${k}: ${d}`);
    }
    return out.join(" | ");
  };
  /** Waits until the page equals a fresh page (a stale child never does); returns the difference. */
  const samePage = async () => {
    await firstTabs(document);
    const want = await freshPageSignature();
    let d = "";
    const t0 = Date.now();
    do {
      d = pageDiff(pageSignature(document), want);
      if (!d) return "";
      await sleep(300); // polls until the page equals the fresh one
    } while (Date.now() - t0 < 15000);
    return d;
  };
  const storedBuild = () => JSON.parse(localStorage.getItem(KEY)).build;
  /** The stored build has no weapon, mod, armor part, cradle override, deviation, calibration, food. */
  const storedEmpty = () => {
    const b = storedBuild();
    return (
      !b.weaponId &&
      !b.loadout.secondary.weaponId &&
      !b.loadout.melee.weaponId &&
      b.mods.every((m) => !m.code) &&
      b.armor.slots.every((s) => !s.id && !s.hide) &&
      b.cradle.slots.every((s) => !s) &&
      !b.deviation.id &&
      !b.calib.print &&
      !b.loadout.secondary.calib.print &&
      b.food.items.length === 0
    );
  };
  const buildsButton = () => buttonByText(document, /^Builds\d*$/);
  const openBuilds = async () => {
    buildsButton().click();
    const dlg = await waitFor(
      () => document.querySelector("dialog[open]"),
      "builds dialog",
    );
    await settle();
    return dlg;
  };
  const closedDialog = () =>
    waitFor(() => !document.querySelector("dialog[open]"), "dialog closes");
  /** Fills every area: mods, armor, cradle, weapons, calibration, deviation, food. */
  const fillBuild = async (n) => {
    await waitFor(
      () =>
        section(document, "Mods") &&
        weaponTabs(document).length === 3 &&
        section(document, CRADLE)?.querySelector("[data-cradle-override]"),
      "the calculator is loaded",
      90000,
    );
    // from an empty build: marks of the wildcards, a deviation and the like of an earlier step are
    // not part of the build that the link and the fresh pages are compared with
    await newEmptyBuild();
    await setup();
    await setupWeapons(n);
    await setUse(true);
    // calibration of the main weapon
    await weaponTab(0);
    const sel = await waitFor(
      () =>
        calibPanel(document, "main")?.querySelector(
          "select[data-calib-select]",
        ),
      "calibration select",
    );
    const opts = [...sel.querySelectorAll("optgroup option")].map(
      (o) => o.value,
    );
    await setSelect(sel, opts[n % opts.length]);
    // deviation
    const dsec = section(document, DEVIATION);
    (
      dsec.querySelector("[data-deviation-pick]") ||
      buttonByText(dsec, /^Change deviation$/)
    ).click();
    const dlg = await waitFor(
      () => document.querySelector("dialog[open]"),
      "deviation dialog",
    );
    const row = await waitFor(
      () => dlg.querySelectorAll("[data-deviation-option]")[n],
      "a deviation in the dialog",
    );
    row.click();
    await closedDialog();
    await settle();
    // food: two items
    const fsec = section(document, FOOD);
    await waitFor(
      () => fsec.querySelector("[data-food-item]"),
      "the food list",
    );
    for (const b of [...fsec.querySelectorAll("[data-food-item]")].slice(
      n,
      n + 2,
    )) {
      b.click();
      await settle();
    }
    await settle();
  };
  /** "New empty build" (unless the stored build is empty already). */
  const newEmptyBuild = async () => {
    await settle();
    if (localStorage.getItem(KEY) && !storedEmpty()) {
      const askYes = window.confirm;
      window.confirm = () => true;
      try {
        const dlg = await openBuilds();
        buttonByText(dlg, /New empty build/).click();
        await closedDialog();
        await waitFor(storedEmpty, "stored build is empty", 20000);
      } finally {
        window.confirm = askYes;
      }
      await settle();
    }
  };
  /**
   * The state of the slot panels' steps ("setup", "switch", "replace", "cradle"): no weapon (with a
   * weapon the simulated activity of an effect depends on the other slots, which the fresh pages of
   * a slot leave out) and the slots filled. A step that runs alone, or after another one, gets it.
   */
  const ensureSlots = async () => {
    const b = storedBuild();
    const f = filled(b);
    const ok =
      !b.weaponId &&
      !b.loadout.secondary.weaponId &&
      !b.loadout.melee.weaponId &&
      f.Mods.filter(Boolean).length >= 3 &&
      f.Armor.filter(Boolean).length >= 3 &&
      b.cradle.slots.filter(Boolean).length >= 3;
    if (ok) return;
    await newEmptyBuild();
    await setup();
  };
  /**
   * A clean start for a step whose numbers depend on the build (the earlier steps leave their
   * weapons, mods, ammunition, food and deviation): a new empty build with AUG as the main weapon.
   * The weapon is chosen by its name: the first rows of the picker are the weapons of the inventory,
   * which the earlier steps fill, so a row number is not the same weapon in every run.
   */
  const cleanBuild = async (weapon = "AUGAssault Rifle") => {
    await waitFor(
      () => section(document, WEAPONS) && weaponTabs(document).length === 3,
      "the calculator is loaded",
      90000,
    );
    await newEmptyBuild();
    await weaponTab(0);
    buttonByText(
      section(document, WEAPONS),
      /^(Choose a weapon|Change weapon)$/,
    ).click();
    const dlg = await waitFor(
      () => document.querySelector("dialog[open]"),
      "the weapon picker",
    );
    const row = await waitFor(
      () =>
        [...dlg.querySelectorAll("section")]
          .filter((g) => g.querySelector(":scope > h3"))
          .flatMap((g) => [...g.querySelectorAll("button")])
          .find((b) => norm(b.textContent).startsWith(weapon)),
      `the weapon ${weapon} in the picker`,
    );
    row.click();
    await closedDialog();
    await settle();
  };
  const visitNewBuild = async (label) => {
    const name = (x) => `${label}: ${x}`;
    const askYes = window.confirm;
    window.confirm = () => true;
    // a render error of the framework is logged, and the page stops following the state
    const errors = [];
    const logError = console.error;
    console.error = (...a) => {
      errors.push(a.map(String).join(" ").slice(0, 300));
      logError.apply(console, a);
    };
    try {
      await fillBuild(0);
      check(
        name("filled build: stored build is not empty"),
        !storedEmpty(),
        "",
      );
      // save it as a build, then another filled build on screen
      buttonByText(document, /^Save$/).click();
      await settle();
      // New empty build
      const dlg = await openBuilds();
      buttonByText(dlg, /New empty build/).click();
      await closedDialog();
      const gone = await waitFor(
        storedEmpty,
        "stored build is empty",
        20000,
      ).catch(() => false);
      check(name("new empty build: the stored build is empty"), gone, "");
      const d1 = await samePage();
      check(
        name("new empty build: every area is empty like on a fresh page"),
        !d1,
        d1,
      );
      check(
        name("new empty build: build bar says Empty build, name field empty"),
        /Empty build/.test(
          norm(document.querySelector("#build-name").parentElement.innerText),
        ) && document.querySelector("#build-name").value === "",
        norm(document.querySelector("#build-name").parentElement.innerText),
      );
      // load the saved build
      const dlg2 = await openBuilds();
      const load = buttonByText(dlg2, /^Load$/);
      if (!load) throw new Error("no saved build to load");
      load.click();
      await closedDialog();
      await waitFor(() => !storedEmpty(), "stored build is filled", 20000);
      const d2 = await samePage();
      check(name("load a saved build: every area like a fresh page"), !d2, d2);
      // a different filled build on screen, then load the saved one again, then a new one
      await fillBuild(3);
      const dlg3 = await openBuilds();
      buttonByText(dlg3, /^Load$/).click();
      await closedDialog();
      await settle();
      const d4 = await samePage();
      check(
        name("load over another filled build: every area like a fresh page"),
        !d4,
        d4,
      );
      const dlg4 = await openBuilds();
      buttonByText(dlg4, /New empty build/).click();
      await closedDialog();
      await waitFor(storedEmpty, "stored build is empty again", 20000).catch(
        () => 0,
      );
      const d5 = await samePage();
      check(
        name("new empty build after a load: every area like a fresh page"),
        !d5 && storedEmpty(),
        d5,
      );
      check(
        name("no error was logged"),
        errors.length === 0,
        errors.join(" | "),
      );
    } finally {
      window.confirm = askYes;
      console.error = logError;
    }
  };

  // ---- share links (lib/share.ts, share-ui.tsx): make a link, open it, take it over
  /** JSON with sorted keys: two builds with the same settings give the same text. */
  const canonical = (x) =>
    JSON.stringify(x, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    );
  /** The page signature without the build bar (name and save state differ on purpose). */
  const buildSignature = (doc) => {
    const sig = pageSignature(doc);
    delete sig["build bar"];
    return sig;
  };
  /** A page with a shared link in a hidden frame (same origin: same localStorage). */
  const openFrame = async (url) => {
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    await new Promise((r) => {
      frame.onload = r;
      frame.src = url;
    });
    // the document of the frame, read anew: the landing page sends an old link on to the calculator
    await waitFor(
      () =>
        frame.contentDocument?.querySelector(
          "dialog[open] [data-shared-dialog]",
        ),
      "the dialog of the shared build",
      60000,
    );
    // the game data of the unknown-parts check
    await settle(frame.contentDocument);
    return frame;
  };
  const savedCount = () =>
    JSON.parse(localStorage.getItem("oh-builds-v1") ?? "[]").length;
  const visitShare = async (label) => {
    const name = (x) => `${label}: ${x}`;
    const askYes = window.confirm;
    window.confirm = () => true;
    const errors = [];
    const logError = console.error;
    console.error = (...a) => {
      errors.push(a.map(String).join(" ").slice(0, 300));
      logError.apply(console, a);
    };
    const frames = [];
    try {
      await fillBuild(1);
      await firstTabs(document);
      const original = canonical(storedBuild());
      // from a fresh page: the live page also shows notes of the last clicks (a replaced food)
      const originalSig = await freshPageSignature();
      delete originalSig["build bar"];
      // the link of the build on screen
      document.querySelector("[data-share-open]").click();
      const field = await waitFor(
        () =>
          document.querySelector("dialog[open] [data-share-link]")?.value &&
          document.querySelector("dialog[open] [data-share-link]"),
        "the share link",
      );
      await waitFor(
        () =>
          document.querySelector("[data-share-status]")?.dataset.shareStatus,
        "copied or a field to copy",
      );
      const url = field.value;
      const status = document.querySelector("[data-share-status]");
      check(
        name(
          "link of the calculator page with the build in the hash, its length shown",
        ),
        url.startsWith(location.origin + location.pathname + "#b=1.") &&
          /^#b=1\.[A-Za-z0-9_-]+$/.test(new URL(url).hash) &&
          norm(status.textContent).includes(
            String(url.length).replace(/\B(?=(\d{3})+$)/g, ","),
          ),
        `${url.length} characters, ${status.dataset.shareStatus}: ${norm(status.textContent)}`,
      );
      document.querySelector("dialog[open] button[aria-label=Close]").click();
      await closedDialog();
      // a new empty build on screen
      const dlg = await openBuilds();
      buttonByText(dlg, /New empty build/).click();
      await closedDialog();
      await waitFor(storedEmpty, "stored build is empty", 20000);
      const count0 = savedCount();

      // another page opens the link: discard
      let frame = await openFrame(url);
      frames.push(frame);
      let fdoc = frame.contentDocument;
      const info = norm(
        fdoc.querySelector("[data-shared-info]")?.innerText ?? "",
      );
      check(
        name(
          "opened link: the dialog shows the build (weapon, parts), no unknown parts",
        ),
        /Weapon/.test(info) &&
          /Mods: [1-9]/.test(info) &&
          !fdoc.querySelector("[data-shared-error]") &&
          !fdoc.querySelector("[data-shared-unknown]"),
        info,
      );
      fdoc.querySelector("[data-shared-discard]").click();
      await waitFor(() => !fdoc.querySelector("dialog[open]"), "discarded");
      await settle(fdoc);
      check(
        name("discard: the hash is gone, nothing stored"),
        frame.contentWindow.location.hash === "" &&
          storedEmpty() &&
          savedCount() === count0,
        frame.contentWindow.location.href,
      );
      frame.remove();

      // compare as B
      frame = await openFrame(url);
      frames.push(frame);
      fdoc = frame.contentDocument;
      fdoc.querySelector("[data-shared-compare]").click();
      await settle(fdoc);
      const cur = JSON.parse(localStorage.getItem(KEY));
      check(
        name(
          "compare as B: the shared build is B, the comparison is open, the hash is gone",
        ),
        cur.compare === "snapshot" &&
          canonical(cur.snapshot?.build) === original &&
          storedEmpty() &&
          frame.contentWindow.location.hash === "" &&
          !!fdoc.querySelector("dialog[open]"),
        `${cur.compare} ${cur.snapshot?.name}`,
      );
      frame.remove();

      // a broken link
      frame = await openFrame(url.slice(0, url.indexOf("#")) + "#b=1.AAAA");
      frames.push(frame);
      fdoc = frame.contentDocument;
      check(
        name("broken link: a message, no build"),
        fdoc.querySelector("[data-shared-error]")?.dataset.sharedError ===
          "broken" && !fdoc.querySelector("[data-shared-save]"),
        norm(fdoc.querySelector("[data-shared-dialog]")?.innerText ?? ""),
      );
      frame.remove();

      // the German page: the same link, German texts
      const de = url.replace("/calculator/#", "/de/calculator/#");
      frame = await openFrame(de);
      frames.push(frame);
      fdoc = frame.contentDocument;
      check(
        name("German page: the dialog in German"),
        /Geteilter Build/.test(
          fdoc.querySelector("dialog[open]")?.innerText ?? "",
        ) &&
          /Waffe/.test(
            fdoc.querySelector("[data-shared-info]")?.innerText ?? "",
          ),
        de,
      );
      fdoc.querySelector("[data-shared-discard]").click();
      await settle(fdoc);
      frame.remove();

      // a link with the old address (the landing page, where the calculator was): on to the calculator
      const old = url.replace("/calculator/#", "/#");
      frame = await openFrame(old);
      frames.push(frame);
      fdoc = frame.contentDocument;
      check(
        name(
          "old address: the landing page goes on to the calculator, the dialog shows the build",
        ),
        old !== url &&
          frame.contentWindow.location.pathname === location.pathname &&
          /Weapon/.test(
            fdoc.querySelector("[data-shared-info]")?.innerText ?? "",
          ),
        `${old.slice(0, old.indexOf("#") + 6)}… -> ${frame.contentWindow.location.pathname}`,
      );
      fdoc.querySelector("[data-shared-discard]").click();
      await settle(fdoc);
      frame.remove();

      // this tab: the link in the address (only the hash changes), save and load
      location.hash = new URL(url).hash;
      await waitFor(
        () => document.querySelector("dialog[open] [data-shared-save]"),
        "the dialog in this tab",
        20000,
      );
      await settle();
      document.querySelector("[data-shared-save]").click();
      await closedDialog();
      await waitFor(() => !storedEmpty(), "the shared build is stored", 20000);
      await settle();
      const after = JSON.parse(localStorage.getItem(KEY));
      check(
        name(
          "save and load: the same build as the original, a new saved build, the hash is gone",
        ),
        canonical(after.build) === original &&
          savedCount() === count0 + 1 &&
          !!after.activeId &&
          location.hash === "",
        `${location.href} saved ${savedCount()}`,
      );
      let d = "";
      const t0 = Date.now();
      await firstTabs(document);
      do {
        d = pageDiff(buildSignature(document), originalSig);
        if (!d) break;
        await settle();
      } while (Date.now() - t0 < 20000);
      check(
        name("save and load: every section like the original build"),
        !d,
        d,
      );
      const d2 = await samePage();
      check(name("save and load: the page equals a fresh page"), !d2, d2);
      check(
        name("no error was logged"),
        errors.length === 0,
        errors.join(" | "),
      );
    } finally {
      for (const f of frames) f.remove();
      window.confirm = askYes;
      console.error = logError;
    }
  };

  /**
   * Replay of the simulation (components/replay): open, play, pause, jump, single steps, speed,
   * the damage at the end = the total damage of the result, a click on a row of the log.
   */
  const visitReplay = async (label) => {
    const name = (x) => `${label}: replay: ${x}`;
    const w = () => section(document, WEAPONS);
    const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "{}").build;
    if (!stored()?.weaponId) {
      await weaponTab(0);
      await pickIn(w(), /^(Choose a weapon|Change weapon)$/, 5);
    }
    const errors = [];
    const logError = console.error;
    console.error = (...a) => {
      errors.push(a.map(String).join(" "));
      logError(...a);
    };
    const q = (sel) => document.querySelector(sel);
    const digits = (el) => (el?.textContent ?? "").replace(/\D/g, "");
    const root = () => q("dialog[open] [data-replay]");
    const time = () => Number(root().dataset.time);
    const playing = () => root().dataset.playing === "true";
    const toggle = () => q('[data-testid="replay-toggle"]').click();
    try {
      // the result is there and not being calculated
      await waitFor(
        () => digits(q('[data-testid="sim-total"]')).length > 0,
        "the result of the simulation",
        90000,
      );
      await settle();
      const resultTotal = digits(q('[data-testid="sim-total"]'));
      q('[data-testid="replay-open"]').click();
      await waitFor(root, "the replay dialog", 90000);
      await settle(document, { quiet: 0 }); // it plays by itself: the page never rests
      const line = q('[data-testid="replay-timeline"]');
      const start = Number(line.getAttribute("aria-valuemin"));
      const end = Number(line.getAttribute("aria-valuemax"));
      check(
        name("opens with the fight of the result"),
        end > start &&
          q('[data-testid="replay-mode-result"]').getAttribute(
            "aria-checked",
          ) === "true",
        `${start}..${end}`,
      );
      // it plays (by itself, unless the system asks for reduced motion)
      if (!playing()) toggle();
      // real time: the fight time that passes is measured against the wall clock of the page (the
      // load of the machine stretches both), so the ratio is what counts, not seconds
      const t0 = time();
      const w0 = performance.now();
      await waitFor(
        () => time() - t0 >= 0.5 || performance.now() - w0 > 8000,
        "the replay plays",
      );
      const t1 = time();
      const wall = (performance.now() - w0) / 1000;
      check(
        name("plays in real time"),
        playing() &&
          t1 - t0 > 0.4 &&
          (t1 - t0) / wall > 0.5 &&
          (t1 - t0) / wall < 1.5,
        `${t0} -> ${t1} in ${wall.toFixed(2)} s`,
      );
      toggle();
      await settle();
      const t2 = time();
      await sleep(300); // paused: the time does not move
      check(name("pauses"), !playing() && time() === t2, `${t2} -> ${time()}`);
      // a click in the middle of the timeline jumps there
      const r = line.getBoundingClientRect();
      const at = {
        bubbles: true,
        clientX: r.left + r.width / 2,
        clientY: r.top + 10,
        pointerId: 91,
      };
      line.dispatchEvent(new PointerEvent("pointerdown", at));
      line.dispatchEvent(new PointerEvent("pointerup", at));
      await settle();
      const mid = (start + end) / 2;
      const midTotal = Number(digits(q('[data-testid="replay-total"]')));
      check(
        name("a click on the timeline jumps"),
        Math.abs(time() - mid) < 0.5 && midTotal > 0 && !playing(),
        `${time()} (${mid}), damage ${midTotal}`,
      );
      // single steps: to the next event and back
      const t3 = time();
      q('[data-act="next"]').click();
      await settle();
      const t4 = time();
      q('[data-act="next"]').click();
      await settle();
      const t5 = time();
      q('[data-act="prev"]').click();
      await settle();
      check(
        name("single steps forward and back"),
        t4 > t3 && t5 > t4 && Math.abs(time() - t4) < 1e-6,
        `${t3} -> ${t4} -> ${t5} -> ${time()}`,
      );
      // 4 × as fast
      q('[data-speed="4"]').click();
      await settle();
      const t6 = time();
      const w6 = performance.now();
      toggle();
      await waitFor(
        () => time() - t6 >= 1.5 || performance.now() - w6 > 8000,
        "the replay plays 4 × as fast",
      );
      toggle();
      const wall4 = (performance.now() - w6) / 1000;
      const dt = time() - t6;
      check(
        name("speed 4 ×"),
        root().dataset.rate === "4" &&
          q('[data-speed="4"]').getAttribute("aria-checked") === "true" &&
          dt > 1.2 &&
          dt / wall4 > 2 &&
          dt / wall4 < 6,
        `${dt} s of the fight in ${wall4.toFixed(2)} s`,
      );
      q('[data-speed="1"]').click();
      // the end: the damage so far is the total damage of the result
      q('[data-act="end"]').click();
      await settle();
      const total = digits(q('[data-testid="replay-total"]'));
      check(
        name("the damage at the end is the total damage of the result"),
        time() === end && total === resultTotal && total.length > 0,
        `replay ${total}, result ${resultTotal}`,
      );
      const count = q('[data-rp="log-count"]').textContent.split("/");
      check(
        name("the event log is at its end"),
        Number(count[0]) === Number(count[1]) && Number(count[1]) > 0,
        count.join("/"),
      );
      // a click on a row of the log jumps to its time
      const log = q('[data-testid="replay-log"]');
      log.scrollTop = 0;
      await settle();
      const row = [...log.querySelectorAll("[data-row]")].find(
        (b) => !b.hidden && b.dataset.group === "hit",
      );
      const rowTime = Number(
        row?.querySelector("[data-t]").textContent.replace(",", "."),
      );
      row?.click();
      await settle();
      check(
        name("a click on a row of the log jumps to its time"),
        !!row && Math.abs(time() - rowTime) < 0.006,
        `${time()} (${rowTime})`,
      );
      // one random fight: another log, the result stays
      q('[data-testid="replay-mode-random"]').click();
      await waitFor(
        () =>
          q('[data-testid="replay-mode-random"]')?.getAttribute(
            "aria-checked",
          ) === "true" && root(),
        "the random fight",
        90000,
      );
      await settle(document, { quiet: 0 }); // it may play by itself
      await waitFor(
        () =>
          /This fight/.test(
            q('[data-testid="replay-summary"]')?.textContent ?? "",
          ),
        "the log of the random fight",
        90000,
      );
      if (playing()) toggle();
      q('[data-act="end"]').click();
      // at its end the replay stops (a replay that starts playing late is stopped by the end)
      await waitFor(() => !playing(), "the replay stops at its end", 30000);
      await settle();
      check(
        name("one random fight"),
        /This fight/.test(q('[data-testid="replay-summary"]').textContent) &&
          digits(q('[data-testid="replay-total"]')).length > 0,
        q('[data-testid="replay-summary"]').textContent,
      );
      q('dialog[open] button[aria-label="Close the replay"]').click();
      await waitFor(() => !q("dialog[open]"), "the replay closes");
      check(name("closes"), !q("[data-replay]"), "");
      check(
        name("no error was logged"),
        errors.length === 0,
        errors.join(" | "),
      );
    } finally {
      console.error = logError;
    }
  };

  // ---- the enemy of the target (components/calculator/enemy-panel.tsx)
  const TARGET = "Target";
  const enemyState = () =>
    JSON.parse(localStorage.getItem(KEY) ?? "{}").build?.target ?? {};
  /** The enemy part of the target section and the numbers of the target (without the result). */
  const enemySignature = (doc) => {
    const sec = section(doc, TARGET);
    const box = sec?.querySelector("[data-enemy-section]")?.closest("fieldset");
    if (!box) return null;
    const c = document.createElement("div");
    c.appendChild(box.cloneNode(true));
    for (const n of c.querySelectorAll("dialog, q\\:template")) n.remove();
    // the placeholder of a picture (initials while no picture is found): it depends on whether the
    // icon of the card was looked up already (it loads when it scrolls into view), not on the data
    for (const n of c.querySelectorAll("span.size-full.items-center"))
      n.remove();
    for (const n of sec.querySelectorAll("input[id^=t-]")) {
      const x = document.createElement("input");
      x.type = "text";
      x.value = `${n.id}=${n.value}`;
      c.appendChild(x);
    }
    for (const n of sec.querySelectorAll("select")) {
      if (box.contains(n)) continue;
      const x = document.createElement("input");
      x.type = "text";
      x.value = `select=${n.value}`;
      c.appendChild(x);
    }
    document.body.appendChild(c);
    try {
      return signatureOf(c);
    } finally {
      c.remove();
    }
  };
  const enemyTruth = async () => {
    const stored = localStorage.getItem(KEY);
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      await new Promise((r) => {
        frame.onload = r;
        frame.src = location.href;
      });
      const doc = frame.contentDocument;
      const id = JSON.parse(stored).build.target.enemy?.id;
      await waitFor(
        () =>
          id
            ? doc.querySelector(`[data-enemy-card="${id}"]`)
            : doc.querySelector("[data-enemy-choose]"),
        "the enemy in the fresh page",
        90000,
      );
      return await settledRead(doc, () => enemySignature(doc));
    } finally {
      frame.remove();
      localStorage.setItem(KEY, stored);
    }
  };
  const pickEnemy = async (query, id) => {
    const sec = section(document, TARGET);
    const btn =
      sec.querySelector("[data-enemy-choose]") ??
      buttonByText(sec.querySelector("[data-enemy-section]"), /^Change$/);
    btn.click();
    const dlg = await waitFor(
      () =>
        document.querySelector("dialog[open] input[type=search]")
          ? document.querySelector("dialog[open]")
          : null,
      "the enemy picker",
    );
    const search = dlg.querySelector("input[type=search]");
    search.value = query;
    search.dispatchEvent(new Event("input", { bubbles: true }));
    const row = await waitFor(
      () => dlg.querySelector(`[data-enemy="${id}"]`),
      `the enemy ${id} in the picker`,
    );
    row.click();
    await waitFor(
      () => !document.querySelector("dialog[open]"),
      "picker closes",
    );
    await settle();
  };
  const enemyField = async (field, value) => {
    const el = section(document, TARGET).querySelector(
      `[data-enemy-field="${field}"]`,
    );
    if (el.type === "checkbox") {
      if (el.checked !== value) el.click();
    } else {
      el.value = value;
      el.dispatchEvent(
        new Event(el.tagName === "SELECT" ? "change" : "input", {
          bubbles: true,
        }),
      );
    }
    await settle();
  };
  const killTime = () =>
    norm(
      document.querySelector('[data-testid="sim-kill-time"]')?.textContent ??
        "",
    );
  /**
   * The time to kill of the result after a change: `before` is the time shown before it. The result
   * of the change is there when the time differs (a result that was calculated before the change
   * is not the answer) and the calculation is over.
   */
  const killText = async (before = "") => {
    await waitFor(
      () => /\d/.test(killTime()) && killTime() !== before,
      "the time to kill in the result",
      60000,
    );
    await settle();
    const box = document.querySelector('[data-testid="sim-kill"]');
    return {
      time: norm(
        box.querySelector('[data-testid="sim-kill-time"]').textContent,
      ),
      text: norm(box.innerText),
    };
  };
  /**
   * The enemy of the target: the picker (search, class filter), the card, mode, level, grade,
   * players, own HP, body parts, phases, the time to kill in the result, another enemy, back to the
   * training dummy; each state compared with a fresh page; the replay with the enemy (HP bar, the
   * kill); the optimizer's rating "Time to kill".
   */
  const visitEnemy = async (label) => {
    const name = (x) => `${label}: enemy: ${x}`;
    // the time to kill depends on the whole build: a clean start, not the leftovers of earlier steps
    await cleanBuild();
    const errors = [];
    const logError = console.error;
    console.error = (...a) => {
      errors.push(a.map(String).join(" "));
      logError(...a);
    };
    const compare = async (what) => {
      const want = await enemyTruth();
      const d = await diffSoon(() => enemySignature(document), want);
      check(name(`${what}: matches a fresh page`), !d, d);
    };
    try {
      await waitFor(
        () => section(document, TARGET)?.querySelector("[data-enemy-section]"),
        "the enemy section",
        90000,
      );
      // the class filter of the picker
      section(document, TARGET).querySelector("[data-enemy-choose]")?.click();
      // the picker renders its list after the dialog opens (a loaded machine: later)
      const dlg = await waitFor(
        () =>
          document.querySelector('dialog[open] [data-enemy-filter="boss"]')
            ? document.querySelector("dialog[open]")
            : null,
        "the enemy picker",
      );
      dlg.querySelector('[data-enemy-filter="boss"]').click();
      await settle();
      const rows = [...dlg.querySelectorAll("[data-enemy]")];
      check(
        name("the filter 'Boss' shows bosses"),
        rows.length > 20 && rows.every((r) => /Boss/.test(r.textContent)),
        `${rows.length} rows`,
      );
      dlg.querySelector("button[aria-label=Close]")?.click();
      await waitFor(() => !document.querySelector("dialog[open]"), "closes");
      // Calamity Owl: boss, its phase
      await pickEnemy("Calamity Owl", "911730");
      const t1 = enemyState();
      check(
        name("Calamity Owl: stored with its class and species"),
        t1.enemy?.id === "911730" &&
          t1.enemyClass === "boss" &&
          t1.species === "deviants",
        JSON.stringify(t1.enemy),
      );
      check(
        name("its card, HP and phase"),
        /Calamity Owl/.test(
          section(document, TARGET).querySelector("[data-enemy-name]")
            ?.textContent ?? "",
        ) &&
          /\d/.test(
            section(document, TARGET).querySelector("[data-enemy-hp]")
              ?.textContent ?? "",
          ) &&
          section(document, TARGET).querySelectorAll("[data-enemy-phase]")
            .length === 1,
        section(document, TARGET).querySelector("[data-enemy-hp]")?.textContent,
      );
      await compare("Calamity Owl");
      // mode, level, grade, players: the HP follows
      const hp = () =>
        Number(
          (
            section(document, TARGET).querySelector("[data-enemy-hp]")
              ?.textContent ?? ""
          ).replace(/\D/g, ""),
        );
      const h0 = hp();
      await enemyField("players", "4");
      const h4 = hp();
      check(name("4 players: more HP"), h4 > h0, `${h0} -> ${h4}`);
      await enemyField("players", "1");
      await enemyField("level", "30");
      check(name("level 30: less HP"), hp() < h0, `${h0} -> ${hp()}`);
      await compare("level 30");
      // own HP: a short fight with the lock of 40 s
      const killBefore = killTime();
      await enemyField("hp", "60000");
      check(name("own HP"), hp() === 60000, String(hp()));
      const k1 = await killText(killBefore);
      check(
        name("the time to kill in the result, with the phase"),
        /^[\d.,]+ s$/.test(k1.time) && /immunity phases/.test(k1.text),
        `${k1.time} | ${k1.text}`,
      );
      await enemyField("phases", false);
      const k2 = await killText(k1.time);
      const sec = (x) => Number(x.time.replace(/[^\d.]/g, ""));
      // the lock lasts 40 s; the fight also shifts by its shot and reload timing, and with the best
      // bullets of the ammunition panel (Attack bonus, on by default) the difference is 42.8 s (main
      // too), so the range is 35 s to 50 s
      check(
        name("without the phase: about 40 s faster"),
        sec(k1) - sec(k2) > 35 && sec(k1) - sec(k2) < 50,
        `${k1.time} | ${k2.time}`,
      );
      await enemyField("phases", true);
      await compare("own HP");
      // the replay with the enemy
      document.querySelector('[data-testid="replay-open"]').click();
      const root = await waitFor(
        () => document.querySelector("dialog[open] [data-replay]"),
        "the replay",
        90000,
      );
      const toggle = document.querySelector('[data-testid="replay-toggle"]');
      if (root.dataset.playing === "true") toggle.click();
      await settle();
      check(
        name("replay: the enemy instead of the dummy"),
        root.querySelector('[data-target="enemy"]') &&
          /Calamity Owl/.test(
            root.querySelector('[data-testid="replay-target-name"]')
              .textContent,
          ) &&
          !root.querySelector('[data-testid="replay-hp"]').hidden,
        root.querySelector('[data-testid="replay-target-name"]').textContent,
      );
      // the middle of the fight: in the lock (the bar is light, "immune")
      const line = root.querySelector('[data-testid="replay-timeline"]');
      const end = Number(line.getAttribute("aria-valuemax"));
      const r = line.getBoundingClientRect();
      const at = (x) => ({
        bubbles: true,
        clientX: r.left + r.width * x,
        clientY: r.top + 10,
        pointerId: 92,
      });
      line.dispatchEvent(new PointerEvent("pointerdown", at(0.5)));
      line.dispatchEvent(new PointerEvent("pointerup", at(0.5)));
      await settle();
      const hpText = () =>
        norm(root.querySelector('[data-testid="replay-hp-text"]').textContent);
      check(
        name("replay: the lock in the middle of the fight"),
        /immune/.test(hpText()) &&
          root.querySelector('[data-testid="replay-hp"]').dataset.phase ===
            "true",
        hpText(),
      );
      root.querySelector('[data-act="end"]').click();
      await settle();
      check(
        name("replay: the kill at the end"),
        /Killed at/.test(hpText()) && end > 40,
        `${hpText()} (${end} s)`,
      );
      document
        .querySelector('dialog[open] button[aria-label="Close the replay"]')
        .click();
      await waitFor(() => !document.querySelector("dialog[open]"), "closes");
      // body parts: no weakspot
      await enemyField("weakPart", "");
      check(
        name("no weakspot part: stored"),
        enemyState().enemy?.weakPart === "" && enemyState().weakPartRate === "",
        JSON.stringify(enemyState().enemy),
      );
      await compare("no weakspot");
      // another enemy in the same place: the card follows
      await pickEnemy("Gnawer", "210111");
      check(
        name("Gnawer: stored, the card follows"),
        enemyState().enemy?.id === "210111" &&
          enemyState().enemyClass === "normal" &&
          /Gnawer/.test(
            section(document, TARGET).querySelector("[data-enemy-name]")
              ?.textContent ?? "",
          ),
        JSON.stringify(enemyState().enemy),
      );
      await compare("Gnawer");
      // the optimizer: the rating "Time to kill"
      document.querySelector("[data-opt-open]").click();
      const opt = await waitFor(
        () => document.querySelector('dialog[open] [data-opt-mode="kill"]'),
        "the optimizer",
      );
      check(
        name("optimizer: the rating 'Time to kill' is there"),
        !opt.disabled,
        "",
      );
      opt.click();
      const budget = document.querySelector("dialog[open] [data-opt-budget]");
      budget.value = "10";
      budget.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
      document.querySelector("dialog[open] [data-opt-start]").click();
      await waitFor(
        () => document.querySelector("dialog[open] [data-opt-results]"),
        "the results of the optimizer",
        90000,
      );
      const best = norm(
        document.querySelector("dialog[open] [data-opt-result]")?.textContent ??
          "",
      );
      check(
        name("optimizer: the results rate the time to kill"),
        /\d s ?to kill/.test(best) &&
          /to kill/.test(
            document.querySelector("dialog[open] [data-opt-results]")
              .textContent,
          ),
        best.slice(0, 160),
      );
      // the source of the items per category: armor and mods on their own
      const srcBtn = (cat, v) =>
        document.querySelector(`dialog[open] [data-opt-source="${cat}:${v}"]`);
      const srcOn = (cat, v) =>
        srcBtn(cat, v)?.getAttribute("aria-checked") === "true";
      const runMixed = async (armor, mods, label) => {
        srcBtn("armor", armor).click();
        srcBtn("mods", mods).click();
        await settle();
        const inv = JSON.parse(localStorage.getItem("oh-inventory-v1") ?? "[]");
        const own = { armor: 0, mods: 0 };
        for (const x of inv) {
          if (x.kind === "armor") own.armor++;
          if (x.kind === "mod") own.mods++;
        }
        check(
          name(
            `optimizer ${label}: the switches show armor ${armor}, mods ${mods}`,
          ),
          srcOn("armor", armor) &&
            !srcOn("armor", armor === "best" ? "inventory" : "best") &&
            srcOn("mods", mods) &&
            !srcOn("mods", mods === "best" ? "inventory" : "best"),
          "",
        );
        // the hint for an empty category shows only for a category from the inventory without items
        for (const [cat, src] of [
          ["armor", armor],
          ["mods", mods],
        ]) {
          const hint = !!document.querySelector(
            `dialog[open] [data-opt-inventory-empty="${cat}"]`,
          );
          check(
            name(`optimizer ${label}: the empty-inventory hint of ${cat}`),
            hint === (src === "inventory" && own[cat] === 0),
            `${hint} ${own[cat]}`,
          );
        }
        // the limits of the best possible items show for the category that is "best"
        check(
          name(
            `optimizer ${label}: the limits belong to the categories that are best`,
          ),
          !!document.querySelector(
            'dialog[open] select[aria-label="Armor tier"]',
          ) ===
            (armor === "best") &&
            !!document.querySelector(
              'dialog[open] select[aria-label="Mod level"]',
            ) ===
              (mods === "best"),
          "",
        );
        const want = `${armor === "best" ? "Best possible" : "Inventory"}`;
        document.querySelector("dialog[open] [data-opt-start]").click();
        // the results of the last search stay until the new one runs (they may name the same sources)
        await waitFor(
          () => !document.querySelector("dialog[open] [data-opt-run-sources]"),
          "the search starts",
          20000,
        ).catch(() => {});
        const line = await waitFor(
          () => {
            const el = document.querySelector(
              "dialog[open] [data-opt-run-sources]",
            );
            const text = norm(el?.textContent ?? "");
            return text.includes(
              `Armor: ${want} · Mods: ${mods === "best" ? "Best possible" : "Inventory"}`,
            )
              ? el
              : null;
          },
          `the sources of the search (${label})`,
          90000,
        );
        check(
          name(`optimizer ${label}: the result names the sources`),
          !!line && !!document.querySelector("dialog[open] [data-opt-result]"),
          norm(line?.textContent ?? ""),
        );
      };
      await runMixed("inventory", "best", "mixed 1");
      await runMixed("best", "inventory", "mixed 2");
      // the defaults again (the settings are stored)
      srcBtn("armor", "best").click();
      srcBtn("mods", "best").click();
      await settle();
      document.querySelector("dialog[open] button[aria-label=Close]")?.click();
      await waitFor(
        () => !document.querySelector("dialog[open]"),
        "closes",
        20000,
      ).catch(() => {});
      // back to the training dummy
      buttonByText(section(document, TARGET), /^Training dummy$/).click();
      await settle();
      check(
        name("back to the training dummy"),
        enemyState().enemy === null &&
          enemyState().enemyClass === "any" &&
          !document.querySelector('[data-testid="sim-kill"]'),
        JSON.stringify(enemyState().enemy),
      );
      await compare("training dummy");
      check(
        name("no error was logged"),
        errors.length === 0,
        errors.join(" | "),
      );
    } finally {
      console.error = logError;
    }
  };

  // ---- wildcards of the optimizer: a search (10 s), the places "any" of result #1, "Take over" writes
  // them into the build (the item of the build stays, a placeholder for an empty place), the panels
  // show them as a fresh page does, "Save as build" keeps them, a new item ends a mark, a new search
  const visitWildcards = async (label) => {
    const name = (x) => `${label}: wildcards: ${x}`;
    const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "{}").build;
    // a light build (a new empty build with a main weapon): the search of 10 s and its wildcard check end in time
    await cleanBuild();
    const errors = [];
    const logError = console.error;
    console.error = (...a) => {
      errors.push(a.map(String).join(" "));
      logError(...a);
    };
    /** The item of a place in a stored build, as lib/wildcards.ts placeItem (food: the list). */
    const placeItem = (b, key) => {
      const [kind, slot] = key.split(":");
      if (kind === "mod")
        return b.mods.find((m) => m.slot === slot)?.code ?? "";
      if (kind === "secMod") return b.loadout.secondary.mods[0]?.code ?? "";
      if (kind === "armor")
        return b.armor.slots.find((x) => x.slot === slot)?.id ?? "";
      if (kind === "hide")
        return b.armor.slots.find((x) => x.slot === slot)?.hide ?? "";
      if (kind === "cradle") return b.cradle.slots[Number(slot)] ?? "";
      if (kind === "food") return b.food.items.join(",");
      return null;
    };
    const holding = (b) =>
      Object.entries(b.wildcards ?? {}).filter(
        ([k, m]) => placeItem(b, k) === m.item || k.startsWith("calib:"),
      );
    const runSearch = async (secs) => {
      document.querySelector("[data-opt-open]").click();
      await waitFor(
        () =>
          document.querySelector('dialog[open] [data-opt-mode="sustained"]'),
        "the optimizer",
      );
      document
        .querySelector('dialog[open] [data-opt-mode="sustained"]')
        .click();
      // the settings are stored: an earlier step may have left the items of the inventory
      for (const cat of ["armor", "mods"]) {
        const best = document.querySelector(
          `dialog[open] [data-opt-source="${cat}:best"]`,
        );
        if (best && best.getAttribute("aria-checked") !== "true") best.click();
      }
      const budget = document.querySelector("dialog[open] [data-opt-budget]");
      budget.value = String(secs);
      budget.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
      const before = document.querySelector("dialog[open] [data-opt-results]");
      document.querySelector("dialog[open] [data-opt-start]").click();
      await waitFor(
        () =>
          document.querySelector("dialog[open] [data-opt-progress]") || !before,
        "the search starts",
        20000,
      ).catch(() => {});
      await waitFor(
        () =>
          !document.querySelector("dialog[open] [data-opt-progress]") &&
          document.querySelector(
            "dialog[open] [data-opt-results] [data-opt-result]",
          ),
        "the results of the optimizer",
        120000,
      );
      return document.querySelector('dialog[open] [data-opt-result="1"]');
    };
    try {
      // 20 s on a quiet machine. The search has a time limit, so a loaded machine gets fewer rounds
      // and may end without the wildcards and the mods of a result (the numbers depend on the
      // speed of the machine, not on the app): then the search runs again with a longer limit.
      let r1;
      for (const secs of [20, 45, 120]) {
        r1 = await runSearch(secs);
        if (
          r1.querySelector("[data-opt-wild]") &&
          r1.querySelector("[data-opt-change-kind=mod]")
        )
          break;
        document
          .querySelector("dialog[open] button[aria-label=Close]")
          ?.click();
        await closedDialog();
      }
      const rows = [...r1.querySelectorAll("[data-opt-wild]")];
      const keys = rows.map((x) => x.dataset.optWild).sort();
      check(
        name("result #1 has wildcards with badges and a count"),
        rows.length > 0 &&
          rows.every((x) => x.querySelector("[data-wildcard]")) &&
          new RegExp(`${rows.length} × any`).test(norm(r1.textContent)),
        keys.join(", "),
      );
      check(
        name("every wildcard names the item that stays or a placeholder"),
        rows.every((x) =>
          /stays: |placeholder: put any item there/.test(norm(x.textContent)),
        ),
        rows
          .map((x) => norm(x.textContent))
          .join(" | ")
          .slice(0, 300),
      );
      check(
        name("the wildcard check ran with the full simulation"),
        /Wildcard check: [\d,]+ builds with the full simulation/.test(
          norm(
            document.querySelector("dialog[open] [data-opt-stats]")
              ?.textContent ?? "",
          ),
        ),
        norm(
          document.querySelector("dialog[open] [data-opt-stats]")
            ?.textContent ?? "",
        ),
      );
      // the build on screen before: a wildcard keeps its item
      const old = stored();
      // the result's mods come along (the search starts from a build without mods)
      const modChanges = [...r1.querySelectorAll("[data-opt-change-kind=mod]")]
        .length;
      // save as build: the marks go along
      document.querySelector('dialog[open] [data-opt-save="1"]').click();
      await settle();
      const saved = JSON.parse(localStorage.getItem("oh-builds-v1") ?? "[]").at(
        -1,
      )?.build;
      check(
        name("'Save as build' keeps the marks"),
        !!saved &&
          JSON.stringify(Object.keys(saved.wildcards ?? {}).sort()) ===
            JSON.stringify(keys),
        JSON.stringify(saved?.wildcards ?? null),
      );
      document.querySelector('dialog[open] [data-opt-apply="1"]').click();
      await waitFor(
        () => !document.querySelector("dialog[open]"),
        "closes",
        20000,
      );
      await settle();
      const b = stored();
      check(
        name("'Take over' takes the result's changes"),
        b.mods.filter((m) => m.code).length === modChanges && modChanges > 0,
        `${b.mods.map((m) => m.code)} ${modChanges}`,
      );
      check(
        name("'Take over' writes the wildcards into the build"),
        JSON.stringify(Object.keys(b.wildcards ?? {}).sort()) ===
          JSON.stringify(keys),
        JSON.stringify(b.wildcards),
      );
      const kept = Object.entries(b.wildcards).filter(
        ([k]) => !k.startsWith("cradle:") && !k.startsWith("food:"),
      );
      check(
        name(
          "a wildcard keeps the item of the build or is an empty placeholder",
        ),
        kept.every(
          ([k, m]) => m.item === "" || m.item === placeItem(old, k) || m.set,
        ) && holding(b).length === Object.keys(b.wildcards).length,
        JSON.stringify(kept),
      );
      // the panels: the tiles of the mods and armor, the counts of the cradle and the food
      const modTiles = [...document.querySelectorAll("[data-mod-wild]")].map(
        (x) => `mod:${x.dataset.modWild}`,
      );
      const armorTiles = [
        ...document.querySelectorAll("[data-armor-wild]"),
      ].map((x) => `armor:${x.dataset.armorWild.split(":")[0]}`);
      const cradleN = Number(
        document.querySelector("[data-cradle-wild]")?.dataset.cradleWild ?? 0,
      );
      const foodN = Number(
        document.querySelector("[data-food-wild]")?.dataset.foodWild ?? 0,
      );
      const want = (p) => keys.filter((k) => k.startsWith(p + ":"));
      check(
        name("the mod and armor tiles, the cradle and the food show the marks"),
        JSON.stringify(modTiles.sort()) === JSON.stringify(want("mod")) &&
          JSON.stringify(armorTiles.sort()) === JSON.stringify(want("armor")) &&
          cradleN === want("cradle").length &&
          foodN === want("food").length,
        `${modTiles} ${armorTiles} ${cradleN} ${foodN}`,
      );
      // an empty marked mod or armor slot shows "Any" instead of "Empty"
      for (const [k, m] of Object.entries(b.wildcards)) {
        const [kind, slot] = k.split(":");
        if ((kind !== "mod" && kind !== "armor") || m.item) continue;
        const tile = document.querySelector(
          kind === "mod"
            ? `[data-mod-wild="${slot}"]`
            : `[data-armor-wild^="${slot}:"]`,
        );
        check(
          name(`the empty ${k} shows "Any"`),
          /Any/.test(tile?.textContent ?? "") &&
            !/Empty/.test(tile?.textContent ?? ""),
          tile?.textContent,
        );
      }
      let d = await samePage();
      check(name("the page with the marks matches a fresh page"), !d, d);
      // a new item ends a mark: an override into the cradle (the first free slot)
      const cradleMarks = want("cradle");
      if (cradleMarks.length) {
        const free = b.cradle.slots.findIndex((x) => !x);
        const btn = cradleStages(document)
          .flat()
          .find((x) => x.getAttribute("aria-pressed") !== "true");
        await clickOverride(btn.dataset.cradleOverride);
        await settle();
        const b2 = stored();
        const n2 = Number(
          document.querySelector("[data-cradle-wild]")?.dataset.cradleWild ?? 0,
        );
        const wasMarked = cradleMarks.includes(`cradle:${free}`);
        check(
          name("an override in a marked slot ends its mark"),
          n2 === holding(b2).filter(([k]) => k.startsWith("cradle:")).length &&
            n2 === cradleMarks.length - (wasMarked ? 1 : 0),
          `${n2} of ${cradleMarks.length}, slot ${free} marked: ${wasMarked}`,
        );
        d = await samePage();
        check(name("after the override: matches a fresh page"), !d, d);
      }
      // a new search: a marked place counts as empty; the results show wildcards again
      const r2 = await runSearch(10);
      check(
        name("a new search with marks in the build"),
        !!r2 && /DPS/.test(r2.textContent),
        norm(r2?.textContent ?? "").slice(0, 160),
      );
      document.querySelector("dialog[open] button[aria-label=Close]")?.click();
      await waitFor(
        () => !document.querySelector("dialog[open]"),
        "closes",
        20000,
      ).catch(() => {});
      check(
        name("no error was logged"),
        errors.length === 0,
        errors.join(" | "),
      );
    } finally {
      console.error = logError;
    }
  };

  // ---- the plan of the switches in the result: after a change of a weapon, a mod, a calibration, the
  // deviation or the switches, the text of the plan, the timeline and the DPS must equal a fresh page
  const planStored = () =>
    JSON.parse(localStorage.getItem(KEY) ?? "{}").build ?? {
      loadout: { secondary: {}, melee: {} },
    };
  /** The result of a page: plan text, timeline strip, DPS and total damage, skill plan, kills. */
  const planSignature = (doc) => {
    const box = doc.querySelector("[data-swap-plan]");
    const ol = box?.querySelector("ol");
    const svg = doc.querySelector('svg[aria-label="Weapons and switches"]');
    const label = [...doc.querySelectorAll("div")].find(
      (d) =>
        d.children.length <= 1 && /^Simulated DPS/.test(d.textContent.trim()),
    );
    const text = (el) => (el ? norm(el.textContent) : "");
    return {
      heading: text(ol?.previousElementSibling),
      steps: ol ? [...ol.children].map((x) => norm(x.textContent)) : [],
      timeline: svg
        ? [...svg.children].map((x) =>
            [
              x.tagName,
              ...["x", "width", "cx", "class"].map((a) => x.getAttribute(a)),
              text(x.querySelector("title")),
            ].join("|"),
          )
        : [],
      dps: text(label?.nextElementSibling),
      total: text(doc.querySelector('[data-testid="sim-total"]')),
      skillPlan: text(doc.querySelector("[data-sim-skill-plan]")),
      kills: text(doc.querySelector("[data-sim-kills]")),
    };
  };
  const planDiff = (a, b) => {
    const out = [];
    for (const k of Object.keys(b)) {
      const x = JSON.stringify(a[k]);
      const y = JSON.stringify(b[k]);
      if (x !== y) out.push(`${k}: shown ${x}, expected ${y}`);
    }
    return out.join("; ").slice(0, 700);
  };
  /** Waits until the result of a page is there and the calculation is done. */
  const planSettled = async (doc, what) => {
    await settle();
    await waitFor(
      () =>
        !doc.querySelector("[aria-busy=true]") &&
        /\d/.test(
          doc.querySelector('[data-testid="sim-total"]')?.textContent ?? "",
        ) &&
        !!doc.querySelector("[data-swap-plan] ol"),
      `result of ${what}`,
      40000,
    );
    await settle();
  };
  /** The result of a fresh page that starts with the stored build (its first view cannot be stale). */
  const planTruth = async () => {
    const stored = localStorage.getItem(KEY);
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      await new Promise((r) => {
        frame.onload = r;
        frame.src = location.href;
      });
      await waitFor(
        () => weaponTabs(frame.contentDocument).length === 3,
        "tabs in the fresh page",
        90000,
      );
      await planSettled(frame.contentDocument, "the fresh page");
      return planSignature(frame.contentDocument);
    } finally {
      frame.remove();
      localStorage.setItem(KEY, stored);
    }
  };
  /** The name of the weapon in a tab ("Secondary weapon" and the name). */
  const tabWeapon = (i) =>
    weaponTabs(document)
      [i].textContent.replace(/^(Main|Secondary|Melee) weapon/, "")
      .replace(/^(on|off)(?=[A-Z0-9])/, "")
      .trim();
  const visitPlan = async (label) => {
    const name = (x) => `${label}: plan: ${x}`;
    const w = () => section(document, WEAPONS);
    const plan = () => w().querySelector("[data-swap-plan]");
    await waitFor(
      () => weaponTabs(document).length === 3,
      "the calculator is loaded",
      90000,
    );
    const b0 = planStored();
    if (
      !b0.weaponId ||
      !b0.loadout.secondary.weaponId ||
      !b0.loadout.melee.weaponId
    ) {
      await setupWeapons(0);
    }
    await setUse(true);
    // the build is stored after a short pause: wait for it, then compare with a fresh page
    const storedSoon = (fn) =>
      waitFor(() => fn(planStored()), "stored", 20000).catch(() => false);
    const compare = async (title, extra) => {
      await settle();
      await planSettled(document, title);
      const want = await planTruth();
      // the page catches up with the change (a stale plan panel never does: reported after 15 s)
      let got, d, more;
      const t0 = Date.now();
      for (;;) {
        got = planSignature(document);
        d = planDiff(got, want);
        more = extra ? extra(got) : "";
        if ((!d && !more) || Date.now() - t0 > 15000) break;
        await sleep(200);
      }
      check(name(title), !d && !more && got.steps.length > 0, d || more);
      return got;
    };
    const setAuto = async () => {
      await weaponTab(0);
      buttonByText(plan(), /^Automatic \(best\)$/)?.click();
      await settle();
      await waitFor(
        () => /Best plan of the simulation/.test(plan().textContent),
        "best plan",
        40000,
      );
    };
    const changeSecondary = async (n) => {
      await weaponTab(1);
      await pickIn(w(), /^(Choose a secondary weapon|Change weapon)$/, n);
      await weaponTab(0);
    };
    /** The old name of the secondary weapon must not be in the plan text any more. */
    // A name that is part of the name of another weapon of the build ("AKM" in "AKM - Cinder") cannot
    // be told apart in the text: then the check stays silent (which weapons are chosen depends on the
    // inventory the earlier steps filled).
    const noOld = (old, now) => (got) => {
      const others = [tabWeapon(0), tabWeapon(2), now].filter(Boolean);
      if (!old || old === now || others.some((x) => x.includes(old))) return "";
      return got.steps.join(" ").includes(old)
        ? `the plan still names ${old}`
        : "";
    };

    await setAuto();
    await compare("automatic plan");
    // the weapon switch of the report: another secondary weapon, twice
    for (const n of [14, 3, 20]) {
      const old = tabWeapon(1);
      await changeSecondary(n);
      await storedSoon((b) => b.loadout.secondary.weaponId);
      const now = tabWeapon(1);
      await compare(`secondary weapon ${old} -> ${now}`, noOld(old, now));
    }
    // another main weapon
    {
      const old = tabWeapon(0);
      await weaponTab(0);
      await pickIn(w(), /^(Choose a weapon|Change weapon)$/, 12);
      const now = tabWeapon(0);
      await compare(`main weapon ${old} -> ${now}`, noOld(old, now));
    }
    // the mod and the calibration of the secondary weapon
    await weaponTab(1);
    await pickIn(w(), /^(Choose mod|Change)$/, 4);
    await weaponTab(0);
    await compare("secondary weapon: another mod");
    await weaponTab(1);
    const csel = await waitFor(
      () =>
        calibPanel(document, "secondary")?.querySelector(
          "select[data-calib-select]",
        ),
      "calibration select of the secondary weapon",
    );
    const copts = [...csel.querySelectorAll("optgroup option")].map(
      (o) => o.value,
    );
    await setSelect(csel, copts[0]);
    await weaponTab(0);
    await compare("secondary weapon: a calibration");
    // the secondary weapon off and on (no switches in the plan), and the melee weapon
    await weaponTab(1);
    const useBox = () =>
      [...w().querySelectorAll("label")]
        .find((l) => /^Use the secondary weapon$/.test(l.textContent.trim()))
        ?.querySelector("input");
    useBox().click();
    await storedSoon((b) => b.loadout.secondary.use === false);
    await weaponTab(0);
    const off = await compare("secondary weapon off", (got) =>
      got.steps.join(" ").includes(tabWeapon(1)) &&
      tabWeapon(1) &&
      ![tabWeapon(0), tabWeapon(2)].some((x) => x.includes(tabWeapon(1)))
        ? "the plan still names the secondary weapon"
        : "",
    );
    check(
      name("secondary weapon off: no switch to it in the plan"),
      !/magazine of|Start with/.test(off.steps.join(" ")),
      off.steps.join(" | "),
    );
    await weaponTab(1);
    useBox().click();
    await storedSoon((b) => b.loadout.secondary.use === true);
    await weaponTab(0);
    await compare("secondary weapon on again");
    {
      const old = tabWeapon(2);
      await weaponTab(2);
      await pickIn(w(), /^(Choose a melee weapon|Change melee weapon)$/, 15);
      await weaponTab(0);
      const now = tabWeapon(2);
      await compare(`melee weapon ${old} -> ${now}`, noOld(old, now));
    }
    // the manual plan: its own steps, with another secondary weapon
    buttonByText(plan(), /^Manual$/)?.click();
    await settle();
    for (const [id, v] of [
      ["plan-open", "2"],
      ["plan-below", "3"],
    ]) {
      const f = plan().querySelector(`#${id}`);
      f.value = v;
      f.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
    }
    const empty = [...plan().querySelectorAll("label")].find((l) =>
      /instead of reloading/.test(l.textContent),
    );
    if (!empty.querySelector("input").checked)
      empty.querySelector("input").click();
    await storedSoon((b) => b.loadout.plan.onEmpty === true);
    await compare("manual plan with the secondary weapon steps");
    {
      const old = tabWeapon(1);
      await changeSecondary(8);
      const now = tabWeapon(1);
      const got = await compare(
        `manual plan: secondary weapon ${old} -> ${now}`,
        noOld(old, now),
      );
      check(
        name("manual plan names the new secondary weapon"),
        got.steps.join(" ").includes(now),
        got.steps.join(" | "),
      );
    }
    // the kill plan: the melee kill switch, automatic and manual; the weapons change under it
    await weaponTab(2);
    const killBox = () =>
      w().querySelector("[data-melee-kill] label input[type=checkbox]");
    if (!killBox().checked) killBox().click();
    await storedSoon((b) => b.loadout.melee.kill === true);
    await weaponTab(0);
    await compare("kill plan, manual");
    await setAuto();
    await compare("kill plan, automatic");
    {
      const old = tabWeapon(1);
      await changeSecondary(5);
      const now = tabWeapon(1);
      await compare(
        `kill plan: secondary weapon ${old} -> ${now}`,
        noOld(old, now),
      );
      const oldM = tabWeapon(2);
      await weaponTab(2);
      await pickIn(w(), /^(Choose a melee weapon|Change melee weapon)$/, 3);
      await weaponTab(0);
      const nowM = tabWeapon(2);
      await compare(
        `kill plan: melee weapon ${oldM} -> ${nowM}`,
        noOld(oldM, nowM),
      );
    }
    await weaponTab(2);
    if (killBox().checked) killBox().click();
    await storedSoon((b) => b.loadout.melee.kill === false);
    await weaponTab(0);
    await compare("kill switch off");
    // the skill plan of the deviation (battle skill and ultimate, automatic timing)
    await pickDeviation("99000001");
    await settle();
    const dev = await compare("deviation skill plan");
    check(name("the result has a skill plan"), !!dev.skillPlan, dev.skillPlan);
    await pickDeviation("99000011");
    await compare("deviation skill plan: another deviation");
    {
      const old = tabWeapon(1);
      await changeSecondary(17);
      const now = tabWeapon(1);
      await compare(
        `deviation skill plan: secondary weapon ${old} -> ${now}`,
        noOld(old, now),
      );
    }
    devSec(document).querySelector("[data-deviation-remove]")?.click();
    await settle();
    await compare("deviation removed");
  };

  // ---- the weapon features of the three tabs: sections, rows and their statuses equal a fresh page
  /** The weapon features of the active tab: sections with the ids and statuses of their rows. */
  const featureSignature = (doc) => {
    const el = section(doc, WEAPONS)?.querySelector("[data-features]");
    if (!el) return null;
    return {
      arm: el.dataset.features,
      sections: [...el.querySelectorAll("[data-feature-section]")].map((x) => ({
        id: x.dataset.featureSection,
        rows: [...x.querySelectorAll("[data-feature-row]")].map(
          (r) => `${r.dataset.featureRow}:${r.dataset.featureStatus}`,
        ),
        empty:
          x.querySelector("[data-feature-empty]")?.dataset.featureEmpty ?? null,
      })),
      text: norm(el.textContent),
      controls: [...el.querySelectorAll("input")].map(
        (x) => `${x.type}:${x.value}`,
      ),
    };
  };
  /** Waits until the result of a page is calculated (the activity of the rows comes from it). */
  const featuresSettled = async (doc, what) => {
    await settle(doc);
    await waitFor(
      () =>
        !doc.querySelector("[aria-busy=true]") &&
        /\d/.test(
          doc.querySelector('[data-testid="sim-total"]')?.textContent ?? "",
        ),
      `result of ${what}`,
      40000,
    );
    await settle(doc);
  };
  /** The weapon features of the three tabs of a page. */
  const featureTabs = async (doc) => {
    const out = [];
    for (let i = 0; i < 3; i++) {
      weaponTabs(doc)[i].click();
      await settle(doc);
      await waitFor(
        () => featureSignature(doc),
        `weapon features of tab ${i}`,
        15000,
      ).catch(() => null);
      await settle(doc);
      out[i] = featureSignature(doc);
    }
    weaponTabs(doc)[0].click();
    await settle(doc);
    return out;
  };
  /** The weapon features of a fresh page with the stored build (its first view cannot be stale). */
  const featuresTruth = async () => {
    const stored = localStorage.getItem(KEY);
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(frame);
    try {
      await new Promise((r) => {
        frame.onload = r;
        frame.src = location.href;
      });
      const doc = frame.contentDocument;
      await waitFor(
        () =>
          weaponTabs(doc).length === 3 &&
          weaponTabs(doc)[2].textContent.trim().length > 14,
        "weapon tabs in the fresh page",
        90000,
      );
      await featuresSettled(doc, "the fresh page");
      return await featureTabs(doc);
    } finally {
      frame.remove();
      localStorage.setItem(KEY, stored);
    }
  };
  /** Choose a weapon by its name in the picker of a tab. */
  const pickNamed = async (tab, re, name) => {
    await weaponTab(tab);
    const btn = buttonByText(section(document, WEAPONS), re);
    if (!btn) throw new Error(`no button ${re}`);
    btn.click();
    const dlg = await waitFor(
      () => document.querySelector("dialog[open]"),
      `dialog of ${re}`,
    );
    await settle();
    const input = dlg.querySelector("input");
    input.value = name;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    const rows = [...dlg.querySelectorAll("section")]
      .filter((g) => g.querySelector(":scope > h3"))
      .flatMap((g) => [...g.querySelectorAll("button")]);
    const row = rows.find((x) => x.textContent.includes(name));
    if (!row) throw new Error(`no weapon ${name} in the picker`);
    row.click();
    await waitFor(
      () => !document.querySelector("dialog[open]"),
      "dialog closes",
    );
    await settle();
    await weaponTab(0);
  };
  const visitFeatures = async (label) => {
    const name = (x) => `${label}: weapon features: ${x}`;
    await waitFor(
      () => weaponTabs(document).length === 3,
      "the calculator is loaded",
      90000,
    );
    const compare = async (title) => {
      await settle();
      await featuresSettled(document, title);
      const got = await featureTabs(document);
      const want = await featuresTruth();
      // every section says something: rows with a status, or "text only" with a reason
      const silent = got.flatMap((t, i) =>
        (t?.sections ?? [])
          .filter(
            (x) =>
              (x.rows.length === 0) === (x.empty === null) ||
              x.rows.some(
                (r) =>
                  !/:(simulated|calculated|scenario|assumed|text)$/.test(r),
              ),
          )
          .map((x) => `tab ${i} section ${x.id}`),
      );
      const misleading = (
        document.querySelectorAll('[data-feature-empty="seeList"]').length
          ? [
              ...document.querySelectorAll('[data-feature-empty="seeList"]'),
            ].filter((x) => /Text only|Nur Text/.test(x.textContent))
          : []
      ).length;
      check(
        name(
          `${title}: a paragraph with its effect in the list has no "Text only" mark`,
        ),
        misleading === 0,
        misleading,
      );
      check(
        name(`${title}: every section has rows with a status or a reason`),
        got.every((t) => t && t.sections.length > 0) && !silent.length,
        silent.join(", ") || got.map((t) => t?.arm ?? "none").join(", "),
      );
      const d = got
        .map((t, i) => {
          const x = diff(t ?? {}, want[i] ?? {});
          return x ? `tab ${i}: ${x}` : "";
        })
        .filter(Boolean)
        .join(" | ");
      check(name(`${title}: equal to a fresh page`), !d, d.slice(0, 800));
    };
    await setUse(true);
    await pickNamed(0, /^(Choose a weapon|Change weapon)$/, "SN700 - Finale");
    await pickNamed(
      1,
      /^(Choose a secondary weapon|Change weapon)$/,
      "AWS.338 - Bullseye",
    );
    await pickNamed(
      2,
      /^(Choose a melee weapon|Change melee weapon)$/,
      "Kukri",
    );
    await compare("SN700 - Finale, AWS.338 - Bullseye, Kukri");
    // an effect that lasts for one shot or hit (Finale: "the last bullet triggers again") shows its
    // activations on the last bullets, not "0 % active" (SimResult.effectStats, isEventBound)
    await weaponTab(0);
    // 30 % weakspot hits: Reverb reaches 3 stacks, so the effect activates (stays for the later compares)
    const hits = document.getElementById("b-hr");
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(hits, "30");
    hits.dispatchEvent(new Event("input", { bubbles: true }));
    hits.dispatchEvent(new Event("change", { bubbles: true }));
    await featuresSettled(document, "the Finale with 30 % weakspot hits");
    const finaleRow = await waitFor(
      () =>
        document.querySelector(
          '[data-feature-row="354508020:12|keyword_proc_time_shrap"]',
        ),
      "the extra-trigger row of the Finale",
      15000,
    );
    const finaleText = norm(finaleRow.textContent);
    check(
      name("the Finale's extra triggers show their activations, not % active"),
      /(Activations|Aktivierungen): [\d.,]+ \((on|bei) [\d.,]+ (of|von) [\d.,]+ (last bullets|letzten Kugeln)\)/.test(
        finaleText,
      ) && !/% (active|aktiv)/.test(finaleText),
      finaleText.slice(0, 300),
    );
    for (const w of [
      "KAM - Pioneer",
      "ACS12 - Pyroclasm Starter",
      "KVD - Icebreaker",
    ]) {
      await pickNamed(0, /^(Choose a weapon|Change weapon)$/, w);
      await compare(`main weapon ${w}`);
    }
    await pickNamed(
      1,
      /^(Choose a secondary weapon|Change weapon)$/,
      "DE.50 - Wildfire",
    );
    await compare("secondary weapon DE.50 - Wildfire");
    await weaponTab(2);
    await clickSwitch(/Trigger the kill effects/);
    await weaponTab(0);
    await compare("kill switch on");
    await weaponTab(2);
    await clickSwitch(/Trigger the kill effects/);
    await weaponTab(0);
    await compare("kill switch off");
  };

  /**
   * Quick add of the mods (components/calculator/mod-quickadd-dialog.tsx): the arrangement of the
   * game, levels by click and by keys, shiny, the inventory, the optimizer's count, a fresh page.
   */
  const visitQuickAdd = async (label) => {
    const name = (x) => `${label}: ${x}`;
    const INV = "oh-inventory-v1";
    // Precise Strike (helmet): General, Violent, Precision
    const A = "2400037";
    const B = "2400138";
    const C = "2400239";
    const inv = () => JSON.parse(localStorage.getItem(INV) ?? "[]");
    const modOf = (code) =>
      inv().filter((x) => x.kind === "mod" && x.code === code);
    const view = (doc = document) =>
      doc.querySelector("dialog[open] [data-qa-root]");
    const tile = (code, doc = document) =>
      view(doc)?.querySelector(`[data-qa-tile="${code}"]`);
    const btn = (code, doc = document) =>
      tile(code, doc)?.querySelector("[data-qa-btn]");
    const state = (code, doc = document) => {
      const b = btn(code, doc);
      return b
        ? `${b.dataset.level}${b.dataset.shiny !== undefined ? "*" : ""}`
        : "no tile";
    };
    const key = async (el, k) => {
      const ev = new KeyboardEvent("keydown", {
        key: k,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(ev);
      await settle();
      return ev;
    };
    const openView = async (doc = document) => {
      buttonByText(doc, /^Inventory/).click();
      const open = await waitFor(
        () => doc.querySelector("dialog[open] [data-quickadd-open]"),
        "the inventory dialog",
      );
      open.click();
      await waitFor(
        () => view(doc)?.querySelector("[data-qa-group]"),
        "the quick add view",
        90000,
      );
    };
    const tab = async (slot, doc = document) => {
      view(doc).querySelector(`[data-qa-tab="${slot}"]`).click();
      await waitFor(
        () =>
          view(doc).querySelector(
            `[data-qa-tab="${slot}"][aria-selected=true]`,
          ),
        `the tab ${slot}`,
      );
      await settle();
    };
    const groupCodes = (doc = document) =>
      [
        ...view(doc)
          .querySelector("[data-qa-group]")
          .querySelectorAll("[data-qa-tile]"),
      ].map((x) => x.dataset.qaTile);
    const closeAll = async () => {
      for (let i = 0; i < 3 && document.querySelector("dialog[open]"); i++) {
        const open = [...document.querySelectorAll("dialog[open]")];
        open[open.length - 1]
          .querySelector("button[aria-label=Close]")
          ?.click();
        await settle();
      }
    };
    const errors = [];
    const logError = console.error;
    console.error = (...a) => {
      errors.push(a.map(String).join(" "));
      logError(...a);
    };
    try {
      await waitFor(
        () => buttonByText(document, /^Inventory/),
        "the build bar",
      );
      await openView();
      const tabs = [...view().querySelectorAll("[data-qa-tab]")].map(
        (x) => x.dataset.qaTab,
      );
      check(
        name("the tabs of the game"),
        tabs.join() === "weapon,helmet,top,bottoms,shoes,gloves,mask",
        tabs.join(),
      );
      // the order tables of the game; data of a snapshot made before the app read them has none
      // of them, and the same arrangement is derived from the mods
      const derived = view().dataset.derived;
      check(
        name("the arrangement: the order tables of the game, or derived"),
        derived === "" || derived === "tabs,armorGroups,weaponGroups,tiles",
        derived === "" ? "order tables" : `derived: ${derived}`,
      );
      await tab("weapon");
      const genres = [...view().querySelectorAll("[data-qa-genre]")];
      check(
        name("the weapon tab has the 9 keywords, 4 core effects each"),
        genres.length === 9 &&
          /Burn/.test(genres[0].textContent) &&
          view().querySelectorAll("[data-qa-group]").length === 4,
        genres.map((x) => norm(x.textContent)).join(" | "),
      );
      await tab("helmet");
      const groups = [...view().querySelectorAll("[data-qa-group]")];
      const names = groups.map((g) => norm(g.querySelector("h3").textContent));
      check(
        name(
          "helmet: Precise Strike and Deviation Expert first, 11 tiles, General first",
        ),
        names[0] === "Precise Strike" &&
          names[1] === "Deviation Expert" &&
          groupCodes().length === 11 &&
          groupCodes().slice(0, 3).join() === [A, B, C].join(),
        `${names.slice(0, 3).join(", ")}; ${groupCodes().slice(0, 3).join()}`,
      );
      // a clean start: no mod of the first group in the inventory
      for (const code of groupCodes())
        if (btn(code).dataset.level !== "0") await key(btn(code), "Delete");
      await waitFor(
        () => !groupCodes().some((x) => modOf(x).length),
        "the mods of the group are removed",
      );
      const before = inv().length;

      // a click opens the levels; level 13
      btn(A).click();
      const pop = await waitFor(
        () => tile(A).querySelector("[data-qa-pop]"),
        "the levels",
      );
      check(
        name("a click opens the levels 1–17 and the shiny switch"),
        pop.querySelectorAll("[data-qa-set]").length === 17 &&
          pop.querySelector("[data-qa-shiny]")?.disabled === true,
        String(pop.querySelectorAll("[data-qa-set]").length),
      );
      pop.querySelector('[data-qa-set="13"]').click();
      await waitFor(() => modOf(A)[0]?.level === 13, "level 13 is stored");
      check(
        name("level 13: on the tile (gold) and in the inventory"),
        state(A) === "13" &&
          norm(btn(A).querySelector("[data-qa-level]").textContent) === "13" &&
          /quality-frame-4/.test(btn(A).getAttribute("style")) &&
          modOf(A).length === 1 &&
          modOf(A)[0].shiny === false &&
          inv().length === before + 1,
        `${state(A)} ${btn(A).getAttribute("style")} ${JSON.stringify(modOf(A))}`,
      );
      // the shiny switch
      const sw = tile(A).querySelector("[data-qa-shiny]");
      check(name("the shiny switch is free with a level"), !sw.disabled, "");
      sw.click();
      await waitFor(() => modOf(A)[0]?.shiny === true, "shiny is stored");
      check(
        name("shiny: on the tile and in the inventory"),
        state(A) === "13*" &&
          tile(A).querySelector("[data-qa-shiny]").checked &&
          /quality-shiny/.test(btn(A).getAttribute("style")),
        `${state(A)} ${btn(A).getAttribute("style")}`,
      );
      // another level: still one entry of the mod, with the same id
      const idA = modOf(A)[0].id;
      tile(A).querySelector('[data-qa-set="9"]').click();
      await waitFor(() => modOf(A)[0]?.level === 9, "level 9 is stored");
      check(
        name("another level changes the entry of the mod (one entry)"),
        modOf(A).length === 1 &&
          modOf(A)[0].id === idA &&
          modOf(A)[0].shiny === true &&
          state(A) === "9*",
        JSON.stringify(modOf(A)),
      );
      // Escape closes the levels, not the dialog
      const esc = await key(
        tile(A).querySelector('[data-qa-set="9"]'),
        "Escape",
      );
      check(
        name("Escape closes the levels, not the dialog"),
        esc.defaultPrevented &&
          !view().querySelector("[data-qa-pop]") &&
          !!view(),
        `prevented ${esc.defaultPrevented}, levels ${!!view()?.querySelector("[data-qa-pop]")}, view ${!!view()}`,
      );
      // keys on the tile with the focus: "1", "2" is level 12; S; the right arrow
      btn(B).focus();
      await key(btn(B), "1");
      await key(btn(B), "2");
      await waitFor(() => modOf(B)[0]?.level === 12, "level 12 by keys");
      await key(btn(B), "s");
      await waitFor(() => modOf(B)[0]?.shiny === true, "shiny by key");
      await key(btn(B), "s");
      await waitFor(() => modOf(B)[0]?.shiny === false, "shiny off by key");
      check(
        name("typed digits set the level, S the shine"),
        state(B) === "12" && modOf(B).length === 1,
        `${state(B)} ${JSON.stringify(modOf(B))}`,
      );
      const arrow = await key(btn(B), "ArrowRight");
      check(
        name("the right arrow moves the focus to the next tile"),
        arrow.defaultPrevented && document.activeElement === btn(C),
        document.activeElement?.closest("[data-qa-tile]")?.dataset.qaTile ?? "",
      );
      await key(btn(C), "8");
      await waitFor(() => modOf(C)[0]?.level === 8, "level 8 by key");
      check(
        name("level 8 is purple"),
        /quality-frame-3/.test(btn(C).getAttribute("style")),
        btn(C).getAttribute("style"),
      );
      const head = norm(
        groups[0].querySelector("h3").nextElementSibling.textContent,
      );
      check(name("the group counts its mods"), head === "3/11", head);

      // sort as in the game: the own mods first (shiny, then quality and level)
      view().querySelector("[data-qa-sort]").click();
      await waitFor(
        () =>
          groupCodes().slice(0, 3).join() === [A, B, C].join() &&
          view().querySelector("[data-qa-unsort]"),
        "the game order",
      ).catch(() => {});
      // A is shiny (first), B level 12, C level 8: the same as the data order here; so change B
      await key(btn(B), "3");
      await waitFor(() => modOf(B)[0]?.level === 3, "level 3 by key");
      check(
        name("the order stays while a level changes"),
        groupCodes().slice(0, 3).join() === [A, B, C].join(),
        groupCodes().slice(0, 4).join(),
      );
      view().querySelector("[data-qa-sort]").click();
      await waitFor(
        () => groupCodes().slice(0, 3).join() === [A, C, B].join(),
        "sorted again",
      ).catch(() => {});
      check(
        name("sort as in the game: shiny first, then by quality and level"),
        groupCodes().slice(0, 3).join() === [A, C, B].join() &&
          `${state(A)} ${state(C)} ${state(B)}` === "9* 8 3",
        `${groupCodes().slice(0, 4).join()}: ${state(A)} ${state(C)} ${state(B)}`,
      );
      view().querySelector("[data-qa-unsort]").click();
      await waitFor(
        () => groupCodes().slice(0, 3).join() === [A, B, C].join(),
        "the data order",
      ).catch(() => {});
      check(
        name("back to the order of the game data"),
        groupCodes().slice(0, 3).join() === [A, B, C].join(),
        groupCodes().slice(0, 4).join(),
      );

      // another tab and back: every tile shows its own state
      await tab("top");
      const topLevels = [...view().querySelectorAll("[data-qa-btn]")].filter(
        (x) =>
          x.dataset.level !== "0" &&
          !modOf(x.parentElement.dataset.qaTile).length,
      );
      check(
        name("another tab shows no level of the helmet tiles"),
        topLevels.length === 0 && !tile(A),
        String(topLevels.length),
      );
      await tab("helmet");
      check(
        name("back on the helmet tab the tiles show their levels"),
        `${state(A)} ${state(B)} ${state(C)}` === "9* 3 8",
        `${state(A)} ${state(B)} ${state(C)}`,
      );
      // Del removes a mod
      await key(btn(B), "Delete");
      await waitFor(() => modOf(B).length === 0, "the mod is removed");
      check(
        name("Del removes the mod from the inventory"),
        state(B) === "0" && inv().length === before + 2,
        `${state(B)} ${inv().length - before}`,
      );
      const total = norm(
        document.querySelector("dialog[open] [data-qa-count]").textContent,
      );
      const modCount = inv().filter((x) => x.kind === "mod").length;
      check(
        name("the footer counts the mods of the inventory"),
        total === `Mods in the inventory: ${modCount}`,
        total,
      );

      // the inventory dialog (below the view) lists the mod
      const top = [...document.querySelectorAll("dialog[open]")].find((d) =>
        d.querySelector("[data-qa-root]"),
      );
      top.querySelector("button[aria-label=Close]").click();
      await waitFor(() => !view(), "the view closes");
      await settle();
      const list = norm(
        document.querySelector("dialog[open]")?.innerText ?? "no dialog",
      );
      check(
        name("the inventory dialog lists the mod with its level and shine"),
        /Precise Strike Helmet · General Lv 9 ✦/.test(list) &&
          /Precise Strike Helmet · Precision Lv 8/.test(list),
        list.slice(0, 300),
      );
      await closeAll();

      // the optimizer: the item source "Inventory" of the mods counts them
      document.querySelector("[data-opt-open]").click();
      const optDlg = await waitFor(
        () =>
          document
            .querySelector("dialog[open] [data-opt-start]")
            ?.closest("dialog"),
        "the optimizer",
      );
      const source = (v) =>
        optDlg.querySelector(`[data-opt-source="mods:${v}"]`);
      const wasBest = source("best")?.getAttribute("aria-checked") === "true";
      source("inventory")?.click();
      const hint = await waitFor(
        () => optDlg.querySelector("[data-opt-inventory]"),
        "the inventory hint of the optimizer",
        20000,
      ).catch(() => null);
      const m = /\((\d+) mods\b/.exec(norm(hint?.textContent ?? ""));
      check(
        name("the optimizer's item source 'Inventory' of the mods counts them"),
        source("inventory")?.getAttribute("aria-checked") === "true" &&
          !!m &&
          Number(m[1]) === modCount,
        m ? m[0] : norm(optDlg.innerText).slice(0, 200),
      );
      if (wasBest) source("best").click();
      await settle();
      await closeAll();

      // a fresh page shows the stored mods on the tiles
      const frame = document.createElement("iframe");
      frame.style.cssText =
        "position:fixed;left:0;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none;z-index:-1";
      document.body.appendChild(frame);
      try {
        await new Promise((r) => {
          frame.onload = r;
          frame.src = location.href;
        });
        const doc = frame.contentDocument;
        await waitFor(
          () => buttonByText(doc, /^Inventory/),
          "the fresh page is loaded",
          90000,
        );
        await settle(doc);
        await openView(doc);
        await tab("helmet", doc);
        check(
          name("a fresh page shows the mods of the inventory on the tiles"),
          `${state(A, doc)} ${state(B, doc)} ${state(C, doc)}` === "9* 0 8",
          `${state(A, doc)} ${state(B, doc)} ${state(C, doc)}`,
        );
      } finally {
        frame.remove();
      }

      // clean up: remove the mods of the step
      await openView();
      await tab("helmet");
      for (const code of [A, C]) await key(btn(code), "Delete");
      await waitFor(
        () => ![A, B, C].some((x) => modOf(x).length),
        "the mods are removed",
      );
      check(
        name("the mods of the step are removed"),
        inv().length === before,
        String(inv().length - before),
      );
      check(
        name("no error was logged"),
        errors.length === 0,
        errors.join(" | "),
      );
    } finally {
      console.error = logError;
      await closeAll();
    }
  };

  try {
    // a step may start right after the page was opened: the calculator must be shown, loaded and quiet
    await waitFor(
      () =>
        section(document, "Mods") &&
        weaponTabs(document).length === 3 &&
        section(document, CRADLE)?.querySelector("[data-cradle-override]"),
      "the calculator is loaded",
      60000,
    );
    await settle();
    // the same start for every run: the leftovers of an earlier run or step change the numbers
    if (step === "all") await newEmptyBuild();
    if (step === "deviation" || step === "all")
      await visitDeviation("deviation");
    if (step === "cradle") {
      await newEmptyBuild();
      await setupCradle();
      await visitCradle("cradle");
      await replaceCradle();
      await visitCradle("cradle replaced");
    }
    if (step === "setup") await newEmptyBuild();
    if (step === "all" || step === "setup") await setup();
    if (step === "switch" || step === "replace") await ensureSlots();
    if (step === "all" || step === "switch") await visit("switch");
    if (step === "all" || step === "switch") await visitCradle("switch");
    if (step === "all" || step === "switch") await checkArmorSegmented("armor");
    if (step === "all" || step === "replace") {
      // another item in the slot that is shown: same tab, new content
      for (const p of PANELS)
        for (const i of [1, 0, 2]) await choose(p, i, 40 + 7 * i);
      await visit("replace");
      await replaceCradle();
      await visitCradle("replace");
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
    // calibrations (with the main and the secondary weapon) and the food
    if (step === "all" || step === "calib") await visitCalibrations("calib");
    if (step === "all" || step === "calib-card")
      await visitCalibCard("calib-card");
    if (step === "all" || step === "ammo") await visitAmmo("ammo");
    if (step === "all" || step === "food") await visitFood("food");
    if (step === "all" || step === "kill") await visitKill("kill");
    if (step === "all" || step === "plan") await visitPlan("plan");
    if (step === "all" || step === "features") await visitFeatures("features");
    if (step === "all" || step === "replay") await visitReplay("replay");
    if (step === "all" || step === "enemy") await visitEnemy("enemy");
    if (step === "all" || step === "wildcards")
      await visitWildcards("wildcards");
    if (step === "all" || step === "quickadd") await visitQuickAdd("quickadd");
    if (step === "all" || step === "share") await visitShare("share");
    if (step === "all" || step === "newbuild") await visitNewBuild("new build");
    if (step === "segmented") await checkSegmented("segmented");
    if (step === "armor-segmented") await checkArmorSegmented("segmented");
  } catch (e) {
    check("the check ran without an error", false, e && e.stack ? e.stack : e);
  }
  return results;
}
slotPanelsCheck();
