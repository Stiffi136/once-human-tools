/*
 * Browser check of the knowledge base lists: sorting, filters, pages, the state in the address, and
 * the sortable tables of an entity page.
 *
 *   1. Serve a production build with the data snapshot (own port, see docs/development.md "Browser
 *      checks") and open <base>/kb/ in a tab. The site's snapshot is enough: no game files needed.
 *   2. Run the body of this file in the page; the last line calls it. It returns
 *      [{ name, ok, detail }]; all must have `ok: true`.
 *
 * What it checks (each list in a frame of the same origin, removed afterwards):
 * - sort: a click on "Attack" sorts the weapons from the highest value, a second click from the
 *   lowest (numbers, not texts); "Rarity" sorts in the game's order; the address gets
 *   `?sort=attack&dir=desc`.
 * - filter: a rarity chip, an option of the "Type" list, both together, the search; the count, the
 *   chips of the active filters and the address follow; "Reset filters" shows all again.
 * - link: the address with the query in a new frame shows the same rows in the same order; the
 *   German page with the same query shows the same entities.
 * - pages: the buffs have pages of 100; "next" shows the next rows and writes `?page=2`.
 * - late filter: the buffs' "Given by" is read after the list; a link with it applies it then. The
 *   language links of the header keep the query.
 * - empty: a search without a match shows the empty state.
 * - navigation: a link of the navigation opens another list without the query of the last one;
 *   "back" shows the first list with its query again.
 * - entity: the tables of an enemy page sort by a click on a column head (numbers).
 * - body parts: the page of The Echo names its parts ("Head (middle)", "Kopf (Mitte)") and has the
 *   identifier of the game data as the tooltip; no Chinese text on the German pages (a game text
 *   without a German translation shows the English one with a note).
 *
 * It changes no stored data.
 */
async function kbCheck() {
  const results = [];
  const check = (name, ok, detail = "") =>
    results.push({ name, ok: !!ok, detail: String(detail) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Polls `fn` until it is true (events, not a fixed time); false after `ms`. */
  const until = async (fn, ms = 15_000) => {
    const t0 = performance.now();
    for (;;) {
      try {
        if (fn()) return true;
      } catch {
        // the frame is between two documents
      }
      if (performance.now() - t0 > ms) return false;
      await sleep(50);
    }
  };
  /** Waits until the DOM of a page has not changed for `quiet` ms (a render after the last event is in). */
  const quiet = async (doc, quiet = 250, ms = 15_000) => {
    const win = doc.defaultView;
    let last = performance.now();
    const observer = new win.MutationObserver(() => (last = performance.now()));
    observer.observe(doc.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    try {
      const t0 = performance.now();
      while (performance.now() - last < quiet && performance.now() - t0 < ms)
        await sleep(25);
    } finally {
      observer.disconnect();
    }
  };
  const base = location.pathname.replace(/(\/de)?\/kb\/.*$/, "");
  if (!/\/kb\//.test(location.pathname)) {
    check("start", false, `not a knowledge base page: ${location.pathname}`);
    return results;
  }

  const frames = [];
  const waitFor = async (frame, until, timeout = 30_000) => {
    const t0 = performance.now();
    for (;;) {
      await sleep(100);
      let done = false;
      try {
        done =
          frame.contentDocument?.readyState === "complete" &&
          !!until(frame.contentWindow, frame.contentDocument);
      } catch {
        done = false; // the frame is between two documents
      }
      if (done || performance.now() - t0 > timeout) return done;
    }
  };
  const listReady = (w, d) =>
    !!d.querySelector(
      '[data-kb-list][data-kb-state="ok"] [data-kb-list-table]',
    );
  const open = async (path, until = listReady) => {
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:-99999px;top:0;width:1440px;height:900px;visibility:hidden";
    frame.src = path;
    document.body.append(frame);
    frames.push(frame);
    const done = await waitFor(frame, until);
    return { frame, done };
  };
  // the state of a list as the page shows it
  const read = (d) => {
    const rows = [...d.querySelectorAll("[data-kb-row]")];
    const cell = (r, c) =>
      r.querySelector(`[data-kb-cell="${c}"]`)?.innerText.trim() ?? "";
    const num = (s) => {
      const n = Number(s.replace(/[^\d.-]/g, ""));
      return s && Number.isFinite(n) ? n : null;
    };
    return {
      ids: rows.map((r) => r.dataset.kbRow),
      quality: rows.map((r) => Number(r.dataset.kbQuality)),
      cell: (c) => rows.map((r) => cell(r, c)),
      nums: (c) => rows.map((r) => num(cell(r, c))),
      count: Number(
        d.querySelector("[data-kb-list-count]")?.dataset.kbListCount,
      ),
      total: Number(
        d.querySelector("[data-kb-list-count]")?.dataset.kbListTotal,
      ),
      sort: d.querySelector("[data-kb-list-table]")?.dataset.kbListSort,
      page: d.querySelector("[data-kb-list-table]")?.dataset.kbListPage,
      range: d.querySelector("[data-kb-list-range]")?.dataset.kbListRange,
      chips: [...d.querySelectorAll("[data-kb-chip]")].map(
        (c) => c.dataset.kbChip,
      ),
    };
  };
  // numbers in order (rows without a value are last in both directions)
  const ordered = (xs, dir) => {
    const v = xs.filter((x) => x !== null);
    const tail = xs.slice(v.length).every((x) => x === null);
    return (
      tail &&
      v.every(
        (x, i) => i === 0 || (dir === "desc" ? v[i - 1] >= x : v[i - 1] <= x),
      )
    );
  };
  // waits until the list shows `sel` state and the address has the query (written after a short pause)
  const settle = async (frame, test) => {
    for (let i = 0; i < 60; i++) {
      await sleep(100);
      try {
        if (test(frame.contentWindow, frame.contentDocument)) return true;
      } catch {
        // between two documents
      }
    }
    return false;
  };
  const query = (w) => w.location.search;
  // switches an option of a filter: a chip, or an entry of the list that the filter's button opens
  const choose = async (frame, facet, key) => {
    const d = frame.contentDocument;
    const box = d.querySelector(`[data-kb-facet="${facet}"]`);
    const button = box?.querySelector("[data-kb-facet-button]");
    if (button && !box.querySelector("[data-kb-facet-options]")) {
      button.click();
      await settle(frame, () => box.querySelector("[data-kb-facet-options]"));
    }
    const option = box?.querySelector(`[data-kb-facet-option="${key}"]`);
    option?.click();
    return !!option;
  };

  // ---- sort
  const { frame, done } = await open(`${base}/kb/weapon/`);
  check("weapons: the list opens", done);
  if (!done) return results;
  const w = frame.contentWindow;
  const d = frame.contentDocument;
  const first = read(d);
  check(
    "weapons: sorted by name at first",
    first.sort === "name:asc" &&
      first.count === first.total &&
      first.total > 100,
    `${first.sort}, ${first.count} of ${first.total}`,
  );
  d.querySelector('[data-kb-sort="attack"]').click();
  await settle(frame, (w) => /sort=attack&dir=desc/.test(query(w)));
  let s = read(d);
  check(
    "sort: Attack, first click from the highest",
    s.sort === "attack:desc" &&
      ordered(s.nums("attack"), "desc") &&
      s.nums("attack")[0] > 1000,
    `${s.sort}: ${s.nums("attack").slice(0, 5).join(", ")} …; ${query(w)}`,
  );
  check(
    "sort: the address has the sorting",
    query(w) === "?sort=attack&dir=desc",
    query(w),
  );
  d.querySelector('[data-kb-sort="attack"]').click();
  await settle(frame, (w) => /dir=asc/.test(query(w)));
  s = read(d);
  check(
    "sort: Attack, second click from the lowest (numbers: 99 before 1,000)",
    s.sort === "attack:asc" && ordered(s.nums("attack"), "asc"),
    `${s.nums("attack").slice(0, 5).join(", ")} … ${s.nums("attack").slice(-3).join(", ")}`,
  );
  d.querySelector('[data-kb-sort="rarity"]').click();
  await settle(frame, (w) => /sort=rarity&dir=desc/.test(query(w)));
  s = read(d);
  check(
    "sort: Rarity in the game's order, legendary first",
    s.sort === "rarity:desc" &&
      s.quality[0] === 4 &&
      ordered(s.quality, "desc") &&
      new Set(s.quality).size >= 3,
    [...new Set(s.quality)].join(" > "),
  );
  check(
    "sort: the head marks the column",
    d.querySelector('th[aria-sort="descending"] [data-kb-sort="rarity"]') &&
      d.querySelectorAll(
        'th[aria-sort="ascending"], th[aria-sort="descending"]',
      ).length === 1,
  );

  // ---- filter
  d.querySelector('[data-kb-sort="attack"]').click();
  await choose(frame, "rarity", "4");
  await settle(
    frame,
    (w) => /rarity=4/.test(query(w)) && /sort=attack/.test(query(w)),
  );
  s = read(d);
  const legendary = s.count;
  check(
    "filter: rarity chip Legendary",
    s.count > 5 &&
      s.count < s.total &&
      s.quality.every((q) => q === 4) &&
      s.chips.includes("rarity:4"),
    `${s.count} of ${s.total}; chips ${s.chips.join(" ")}; ${query(w)}`,
  );
  d.querySelector('[data-kb-facet="type"] [data-kb-facet-button]').click();
  await settle(frame, (w, d) =>
    d.querySelector('[data-kb-facet="type"] [data-kb-facet-options]'),
  );
  const options = [
    ...d.querySelectorAll(
      '[data-kb-facet="type"] [data-kb-facet-options] [data-kb-facet-option]',
    ),
  ];
  check(
    "filter: the Type list opens with its options and counts",
    options.length > 10,
    `${options.length} options`,
  );
  const option = options.find((o) =>
    /^[1-9]/.test(o.lastElementChild.innerText.trim()),
  );
  const typeKey = option?.dataset.kbFacetOption;
  const typeName = option?.children[1].innerText.trim();
  const typeCount = Number(option?.lastElementChild.innerText);
  option?.click();
  await settle(frame, (w) => query(w).includes(`type=${typeKey}`));
  s = read(d);
  check(
    "filter: Type and Rarity together",
    s.count === typeCount &&
      s.count < legendary &&
      s.cell("type").every((x) => x === typeName) &&
      s.quality.every((q) => q === 4) &&
      s.chips.length === 2,
    `${typeName}: ${s.count} (the option said ${typeCount}); chips ${s.chips.join(" ")}; ${query(w)}`,
  );
  check(
    "filter: the address has both filters and the sorting",
    new URLSearchParams(query(w)).get("type") === typeKey &&
      new URLSearchParams(query(w)).get("rarity") === "4" &&
      new URLSearchParams(query(w)).get("sort") === "attack",
    query(w),
  );
  d.body.click();
  await until(() => !d.querySelector("[data-kb-facet-options]"));
  check(
    "filter: a click outside closes the list of options",
    !d.querySelector("[data-kb-facet-options]"),
  );
  // a second type: any of the two
  d.querySelector('[data-kb-facet="type"] [data-kb-facet-button]').click();
  await settle(frame, (w, d) =>
    d.querySelector('[data-kb-facet="type"] [data-kb-facet-options]'),
  );
  const other = [
    ...d.querySelectorAll(
      '[data-kb-facet="type"] [data-kb-facet-options] [data-kb-facet-option]',
    ),
  ].find(
    (o) =>
      o.dataset.kbFacetOption !== typeKey &&
      /^[1-9]/.test(o.lastElementChild.innerText.trim()),
  );
  const otherCount = Number(other?.lastElementChild.innerText);
  other?.click();
  await settle(frame, (w) => query(w).includes(","));
  s = read(d);
  check(
    "filter: two options of one filter show the rows of both",
    s.count === typeCount + otherCount && new Set(s.cell("type")).size === 2,
    `${s.count} = ${typeCount} + ${otherCount}; ${query(w)}`,
  );
  const state = read(d);
  const address = w.location.pathname + w.location.search;

  // ---- link: the same address in a new frame, and the German page
  {
    const { frame: f2, done: ok } = await open(address);
    const r = ok ? read(f2.contentDocument) : null;
    check(
      "link: the address with the query shows the same list",
      ok &&
        r.ids.join() === state.ids.join() &&
        r.sort === state.sort &&
        r.count === state.count &&
        r.chips.join() === state.chips.join(),
      ok
        ? `${r.count} rows, ${r.sort}, chips ${r.chips.join(" ")}`
        : "the list did not open",
    );
    if (ok)
      check(
        "link: the address stays as it is",
        f2.contentWindow.location.search === w.location.search,
        f2.contentWindow.location.search,
      );
    f2.remove();
    const { frame: f3, done: okDe } = await open(
      address.replace(`${base}/kb/`, `${base}/de/kb/`),
    );
    const g = okDe ? read(f3.contentDocument) : null;
    check(
      "link: the German page with the same query shows the same entities",
      okDe &&
        [...g.ids].sort().join() === [...state.ids].sort().join() &&
        g.sort === state.sort &&
        f3.contentDocument.documentElement.lang === "de",
      okDe ? `${g.count} rows, ${g.sort}` : "the list did not open",
    );
    f3.remove();
  }

  // ---- search and reset
  const input = d.querySelector("[data-kb-list-search]");
  input.value = "zzzz-no-such-entry";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle(frame, (w, d) => d.querySelector('[data-kb-empty="no-match"]'));
  s = read(d);
  check(
    "empty: a search without a match shows the empty state",
    s.count === 0 &&
      s.ids.length === 0 &&
      !!d.querySelector('[data-kb-empty="no-match"]') &&
      s.chips.includes("q"),
    `${s.count} rows; chips ${s.chips.join(" ")}`,
  );
  d.querySelector("[data-kb-list-reset]").click();
  await settle(frame, (w) => query(w) === "?sort=attack&dir=desc");
  s = read(d);
  check(
    "reset: all entries again, the sorting stays",
    s.count === s.total &&
      s.chips.length === 0 &&
      s.sort === "attack:desc" &&
      query(w) === "?sort=attack&dir=desc" &&
      input.value === "",
    `${s.count} of ${s.total}; ${query(w)}`,
  );
  input.value = "kuk";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle(frame, (w) => /q=kuk/.test(query(w)));
  s = read(d);
  check(
    "search: by name",
    s.count >= 1 && s.count < 5 && /q=kuk/.test(query(w)),
    `${s.count} rows; ${query(w)}`,
  );

  // ---- navigation: another list has no query of this one; back shows this list again
  const before = { ids: read(d).ids.join(), search: query(w) };
  d.querySelector('[data-kb-nav-item="mod"]').click();
  let ok = await settle(
    frame,
    (w, d) =>
      w.location.pathname.endsWith("/kb/mod/") &&
      listReady(w, d) &&
      d.querySelector('[data-kb-list="mod"]'),
  );
  await quiet(frame.contentDocument);
  {
    const fd = frame.contentDocument;
    const fw = frame.contentWindow;
    const m = ok ? read(fd) : null;
    check(
      "navigation: the mods open without the query of the weapons",
      ok &&
        fw.location.search === "" &&
        m.count === m.total &&
        m.sort === "name:asc" &&
        m.total > 500,
      ok
        ? `${fw.location.pathname}${fw.location.search}: ${m.count} of ${m.total}, ${m.sort}`
        : fw.location.href,
    );
    // a filter of the mods, then back
    await choose(frame, "slot", "weapon");
    await settle(frame, (w) => /slot=weapon/.test(query(w)));
    const mods = read(fd);
    check(
      "mods: filter by slot",
      mods.count > 50 &&
        mods.count < mods.total &&
        fw.location.search === "?slot=weapon",
      `${mods.count} of ${mods.total}; ${fw.location.search}`,
    );
    fw.history.back();
    ok = await settle(
      frame,
      (w, d) =>
        w.location.pathname.endsWith("/kb/weapon/") &&
        listReady(w, d) &&
        d.querySelector('[data-kb-list="weapon"]'),
    );
    await quiet(frame.contentDocument);
    const back = ok ? read(frame.contentDocument) : null;
    check(
      "navigation: back shows the weapons with their query again",
      ok &&
        frame.contentWindow.location.search === before.search &&
        back.ids.join() === before.ids,
      ok
        ? `${frame.contentWindow.location.search}: ${back.count} rows`
        : frame.contentWindow.location.href,
    );
    frame.contentWindow.history.forward();
    ok = await settle(
      frame,
      (w, d) =>
        w.location.pathname.endsWith("/kb/mod/") &&
        listReady(w, d) &&
        d.querySelector('[data-kb-list="mod"]'),
    );
    await quiet(frame.contentDocument);
    const again = ok ? read(frame.contentDocument) : null;
    check(
      "navigation: forward shows the mods with their filter again",
      ok &&
        frame.contentWindow.location.search === "?slot=weapon" &&
        again.count === mods.count,
      ok
        ? `${frame.contentWindow.location.search}: ${again.count} rows`
        : frame.contentWindow.location.href,
    );
  }
  frame.remove();

  // ---- pages
  {
    const { frame: f, done: ok } = await open(
      `${base}/kb/buff/?sort=id&dir=asc`,
    );
    check("pages: the buffs open", ok);
    if (ok) {
      const fd = f.contentDocument;
      const fw = f.contentWindow;
      const p1 = read(fd);
      check(
        "pages: 100 rows of many, sorted by id (numbers)",
        p1.ids.length === 100 &&
          p1.total > 1000 &&
          p1.range === "1-100" &&
          ordered(p1.ids.map(Number), "asc"),
        `${p1.ids.length} rows, ${p1.range} of ${p1.total}`,
      );
      fd.querySelector('[data-kb-page="next"]').click();
      await settle(f, (w) => /page=2/.test(query(w)));
      const p2 = read(fd);
      check(
        "pages: next shows the next rows and writes the page",
        p2.range === "101-200" &&
          p2.page === "2" &&
          Number(p2.ids[0]) > Number(p1.ids[99]) &&
          /page=2/.test(query(fw)),
        `${p2.range}; ${query(fw)}`,
      );
      // a filter goes back to page 1
      await choose(f, "icon", "yes");
      await settle(f, (w) => /icon=yes/.test(query(w)));
      const p3 = read(fd);
      check(
        "pages: a filter starts at page 1 again",
        p3.page === "1" && !/page=/.test(query(fw)) && p3.count < p3.total,
        `${p3.count} of ${p3.total}; ${query(fw)}`,
      );
    }
    f.remove();
    const { frame: f2, done: ok2 } = await open(
      `${base}/kb/item/?page=3&rarity=4`,
    );
    const it = ok2 ? read(f2.contentDocument) : null;
    check(
      "pages: a link to page 3 of the legendary items",
      ok2 &&
        it.page === "3" &&
        it.range === "201-300" &&
        it.quality.every((q) => q === 4) &&
        it.total > 30000,
      ok2
        ? `${it.range} of ${it.count} (${it.total} items)`
        : "the list did not open",
    );
    f2.remove();
  }

  // ---- a filter that is read after the list (the buffs' "Given by") and the language links
  // (type=tcqhg9y: the buff type "Passive"; the key is a hash of the game's source text)
  {
    const { frame: f, done: ok } = await open(
      `${base}/kb/buff/?type=tcqhg9y&source=weapon&sort=duration&dir=desc`,
    );
    // the filter comes after the list; then the address has the query in the order of the filters
    const got = ok
      ? await settle(
          f,
          (w, d) =>
            d.querySelector('[data-kb-chip="source:weapon"]') &&
            query(w).startsWith("?type="),
        )
      : false;
    const b = ok ? read(f.contentDocument) : null;
    check(
      "link: a filter that is read after the list applies when it is there",
      got &&
        b.count > 20 &&
        b.count < 200 &&
        b.chips.join() === "type:tcqhg9y,source:weapon" &&
        b.sort === "duration:desc" &&
        f.contentWindow.location.search ===
          "?type=tcqhg9y&source=weapon&sort=duration&dir=desc",
      ok
        ? `${b.count} of ${b.total}; chips ${b.chips.join(" ")}; ${f.contentWindow.location.search}`
        : "the list did not open",
    );
    if (ok) {
      // the language links keep the query of the list
      const nav = f.contentDocument.querySelector('header a[hreflang="de"]');
      nav.parentElement.dispatchEvent(
        new PointerEvent("pointerenter", { bubbles: false }),
      );
      nav.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      await settle(f, () => nav.getAttribute("href").includes("source=weapon"));
      check(
        "link: the language switch keeps the query",
        nav.getAttribute("href") ===
          `${base}/de/kb/buff/?type=tcqhg9y&source=weapon&sort=duration&dir=desc`,
        nav.getAttribute("href"),
      );
    }
    f.remove();
  }

  // ---- lists of all kinds open, each column head sorts
  for (const kind of [
    "mod",
    "armor",
    "set",
    "calibration",
    "ammo",
    "buff",
    "food",
    "hide",
    "deviation",
    "unit",
    "enemy",
    "dungeon",
    "attr",
    "formula",
    "param",
  ]) {
    const { frame: f, done: ok } = await open(`${base}/kb/${kind}/`);
    let detail = "the list did not open";
    let good = ok;
    if (ok) {
      const fd = f.contentDocument;
      const heads = [...fd.querySelectorAll("[data-kb-sort]")].map(
        (b) => b.dataset.kbSort,
      );
      const r = read(fd);
      detail = `${r.total} entries; columns ${heads.join(", ")}; filters ${[...fd.querySelectorAll("[data-kb-facet]")].map((x) => x.dataset.kbFacet).join(", ") || "none"}`;
      good = r.total > 0 && r.ids.length > 0 && heads.length >= 3;
      const last = heads[heads.length - 2];
      fd.querySelector(`[data-kb-sort="${last}"]`).click();
      await settle(f, (w) => query(w).includes(`sort=${last}`));
      good =
        good &&
        read(fd).sort.startsWith(`${last}:`) &&
        read(fd).ids.length === r.ids.length;
    }
    check(`list: ${kind}`, good, detail);
    f.remove();
  }

  // ---- entity page: the tables sort
  {
    const { frame: f, done: ok } = await open(
      `${base}/kb/enemy/?sort=hpSolo&dir=desc`,
    );
    const id = ok ? read(f.contentDocument).ids[0] : "";
    f.remove();
    const { frame: e, done: okE } = await open(
      `${base}/kb/enemy/?id=${id}`,
      (w, d) =>
        !!d.querySelector('[data-kb-entity][data-kb-state="ok"]') &&
        !!d.querySelector("[data-kb-table], [data-kb-grid]"),
    );
    check(
      "entity: the page of the enemy with the most HP opens",
      okE,
      `enemy:${id}`,
    );
    if (okE) {
      const ed = e.contentDocument;
      const table = ed.querySelector('[data-kb-table="hp"]');
      const col = (i) =>
        [...table.querySelectorAll("tbody tr")].map(
          (r) =>
            Number(r.children[i].innerText.replace(/[^\d.-]/g, "")) || null,
        );
      const start = col(0);
      table.querySelector('[data-kb-sort-col="2"]').click();
      await until(() => table.dataset.kbSort === "2:desc");
      const desc = col(2);
      check(
        "entity: the HP table sorts by a column, from the highest",
        table.dataset.kbSort === "2:desc" &&
          ordered(desc, "desc") &&
          desc.length >= 3,
        `${table.dataset.kbSort}: ${desc.slice(0, 4).join(", ")}`,
      );
      table.querySelector('[data-kb-sort-col="2"]').click();
      await until(() => table.dataset.kbSort === "2:asc");
      check(
        "entity: second click from the lowest",
        table.dataset.kbSort === "2:asc" && ordered(col(2), "asc"),
        col(2).slice(0, 4).join(", "),
      );
      table.querySelector('[data-kb-sort-col="2"]').click();
      await until(() => !table.dataset.kbSort);
      check(
        "entity: third click shows the order of the data again",
        !table.dataset.kbSort && col(0).join() === start.join(),
        col(0).slice(0, 4).join(", "),
      );
      check(
        "entity: the head has the way back to the list",
        [...ed.querySelectorAll("[data-kb-crumbs] a")].some(
          (a) => a.getAttribute("href") === `${base}/kb/enemy/`,
        ),
      );
      check(
        "entity: values as tiles",
        ed.querySelectorAll("[data-kb-stats] [data-kb-field]").length >= 5,
      );
    }
    e.remove();
  }

  // ---- body parts: a readable name, the identifier of the game data as the tooltip
  for (const [lang, want] of [
    ["en", "Head (middle)"],
    ["de", "Kopf (Mitte)"],
  ]) {
    const { frame: e, done: ok } = await open(
      `${base}${lang === "de" ? "/de" : ""}/kb/enemy/the-echo/`,
      (w, d) => !!d.querySelector('[data-kb-grid="parts"] tbody tr'),
    );
    const cells = ok
      ? [
          ...e.contentDocument.querySelectorAll(
            '[data-kb-grid="parts"] tbody tr td:first-child',
          ),
        ]
      : [];
    const names = cells.map((c) => c.innerText.trim());
    const ids = cells.map(
      (c) => c.querySelector("[data-kb-hint]")?.dataset.kbHint ?? "",
    );
    check(
      `body parts (${lang}): readable names with the identifier as the tooltip`,
      ok &&
        names.includes(want) &&
        ids.includes("head_m") &&
        ids.includes("wing") &&
        !names.some((n) => /_/.test(n)) &&
        cells.every(
          (c) => c.title === c.querySelector("[data-kb-hint]")?.dataset.kbHint,
        ),
      ok ? `${names.join(", ")} (${ids.join(", ")})` : "the page did not open",
    );
    if (ok)
      check(
        `game texts (${lang}): no Chinese text on the page`,
        !/[\u4e00-\u9fff]/.test(e.contentDocument.body.innerText),
        (/[^\n]*[\u4e00-\u9fff][^\n]*/.exec(
          e.contentDocument.body.innerText,
        ) ?? [""])[0].slice(0, 80),
      );
    e.remove();
  }
  {
    // the article with quotes by translation key, in German: German or English texts, never Chinese
    const { frame: a, done: ok } = await open(
      `${base}/de/kb/articles/the-echo-war/`,
      (w, d) =>
        d.querySelectorAll('figure[data-kb-quote-state="ok"]').length >= 5 &&
        !d.querySelector('[data-kb-quote-state="loading"]'),
    );
    const text = ok
      ? a.contentDocument.querySelector("[data-kb-page]").innerText
      : "";
    check(
      "game texts (de): the quotes of the Echo War article are German or English, not Chinese",
      ok && !/[\u4e00-\u9fff]/.test(text),
      ok
        ? `${a.contentDocument.querySelectorAll("[data-kb-quote-state=ok]").length} quotes, ${a.contentDocument.querySelectorAll("[data-game-text-fallback]").length} with the note "English game text"; ${(/[^\n]*[\u4e00-\u9fff][^\n]*/.exec(text) ?? [""])[0].slice(0, 80)}`
        : "the article did not open",
    );
    a.remove();
  }

  for (const f of frames) f.remove();
  return results;
}
kbCheck();
