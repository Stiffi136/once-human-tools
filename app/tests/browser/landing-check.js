/*
 * Browser check of the landing page, the routes and the footer.
 *
 *   1. Serve a production build (own port, see docs/development.md "Browser checks") and open
 *      <base>/ in a fresh tab (the landing page, English). Do not move the mouse over the page:
 *      a link under the pointer loads the code of its page ahead.
 *   2. Run the body of this file in the page; the last line calls it. It returns
 *      [{ name, ok, detail }]; all must have `ok: true`.
 *
 * What it checks:
 * - load: the landing page loaded no file of the data snapshot, no worker, no wasm, no script over
 *   60 kB and under 400 kB in all (sizes without compression; the calculator page loads megabytes).
 * - landing: the main actions and the cards point to <base>/calculator/, <base>/kb/ and
 *   <base>/data/; the notes "Early version" and "Made with AI" are on the page.
 * - redirect: <base>/#b=… and <base>/de/#b=… (a shared build with the old address of the
 *   calculator) go to <base>/calculator/#b=… and <base>/de/calculator/#b=…; another fragment stays.
 * - pages: landing page, calculator, knowledge base and data page, English and German: the page
 *   is the right one, the header marks its section, and the footer has the three notes and the
 *   three links in the language of the page.
 *
 * It opens the pages in hidden frames of the same origin and removes them. It changes no stored data.
 */
async function landingCheck() {
  const results = [];
  const check = (name, ok, detail = "") =>
    results.push({ name, ok: !!ok, detail: String(detail) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // <base>/ or <base>/de/ -> <base>
  const base = location.pathname.replace(/(\/de)?\/(index\.html)?$/, "");
  if (!document.querySelector("[data-home]")) {
    check("start", false, `not the landing page: ${location.pathname}`);
    return results;
  }

  // ---- load: what the landing page itself fetched
  {
    const entries = performance.getEntriesByType("resource");
    const size = (e) => e.decodedBodySize || e.transferSize || 0;
    const name = (e) => e.name.replace(location.origin, "");
    const scripts = entries.filter((e) => /\.m?js(\?|$)/.test(e.name));
    const total = entries.reduce((a, e) => a + size(e), 0);
    const snapshot = entries.filter((e) => e.name.includes("/snapshot/"));
    const heavy = entries.filter((e) =>
      /worker|\.wasm(\?|$)|\.bin\.gz|\.npk/i.test(e.name),
    );
    const big = scripts.filter((e) => size(e) > 60_000);
    check(
      "load: no file of the data snapshot",
      snapshot.length === 0,
      snapshot.map(name).join(", "),
    );
    check(
      "load: no worker, wasm or game data",
      heavy.length === 0,
      heavy.map(name).join(", "),
    );
    check(
      "load: no script over 60 kB",
      scripts.length > 0 && big.length === 0,
      big.map((e) => `${name(e)} ${size(e)}`).join(", ") ||
        `${scripts.length} scripts, largest ${Math.max(0, ...scripts.map(size))}`,
    );
    check(
      "load: under 400 kB in all",
      total > 0 && total < 400_000,
      `${entries.length} requests, ${total} bytes (without the document)`,
    );
  }

  // ---- landing: actions, cards, notes
  {
    const href = (sel) =>
      document.querySelector(sel)?.getAttribute("href") ?? "(missing)";
    const want = {
      '[data-home-cta="calculator"]': `${base}/calculator/`,
      '[data-home-cta="kb"]': `${base}/kb/`,
      '[data-home-card="calculator"]': `${base}/calculator/`,
      '[data-home-card="kb"]': `${base}/kb/`,
      '[data-home-card="data"]': `${base}/data/`,
    };
    const lang = location.pathname.endsWith("/de/") ? "/de" : "";
    for (const [sel, path] of Object.entries(want)) {
      const expected = path.replace(base, base + lang);
      check(
        `landing: ${sel}`,
        href(sel) === expected,
        `${href(sel)} (expected ${expected})`,
      );
    }
    const parts = [...document.querySelectorAll("[data-home-part]")].map(
      (e) => e.dataset.homePart,
    );
    check(
      "landing: the parts of the calculator",
      ["simulation", "optimizer", "replay", "enemies"].every((p) =>
        parts.includes(p),
      ),
      parts.join(", "),
    );
    for (const note of ["early", "ai"])
      check(
        `landing: note "${note}"`,
        (document.querySelector(`[data-home-note="${note}"]`)?.innerText ?? "")
          .length > 40,
      );
    check(
      "landing: one h1",
      document.querySelectorAll("h1").length === 1,
      document.querySelector("h1")?.innerText,
    );
  }

  // ---- frames
  const open = async (path, until, timeout = 20_000) => {
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position:fixed;left:-99999px;top:0;width:1440px;height:900px;visibility:hidden";
    frame.src = path;
    document.body.append(frame);
    const t0 = performance.now();
    for (;;) {
      await sleep(100);
      let done = false;
      try {
        done =
          frame.contentDocument?.readyState === "complete" &&
          until(frame.contentWindow, frame.contentDocument);
      } catch {
        done = false; // the frame is between two documents
      }
      if (done || performance.now() - t0 > timeout) return { frame, done };
    }
  };

  // ---- redirect of a shared build
  for (const [from, to] of [
    [
      `${base}/#b=1.landing-check_AbC-123`,
      `${base}/calculator/#b=1.landing-check_AbC-123`,
    ],
    [
      `${base}/de/#b=1.landing-check_AbC-123`,
      `${base}/de/calculator/#b=1.landing-check_AbC-123`,
    ],
  ]) {
    const { frame, done } = await open(from, (w) =>
      w.location.pathname.endsWith("/calculator/"),
    );
    const at = frame.contentWindow.location;
    check(
      `redirect: ${from.replace(base, "<base>")}`,
      done && at.pathname + at.hash === to,
      `${at.pathname}${at.hash}`,
    );
    check(
      `redirect: ${from.replace(base, "<base>")} shows no landing page`,
      !frame.contentDocument.querySelector("[data-home]"),
    );
    frame.remove();
  }
  {
    const { frame, done } = await open(
      `${base}/#early-version`,
      (w, d) => !!d.querySelector("[data-home]"),
    );
    await sleep(500);
    const at = frame.contentWindow.location;
    check(
      "redirect: another fragment stays on the landing page",
      done && at.pathname === `${base}/` && at.hash === "#early-version",
      `${at.pathname}${at.hash}`,
    );
    frame.remove();
  }

  // ---- pages: the right page, the header, the footer (English and German)
  const pages = [
    { id: "landing", path: "/", is: "[data-home]", nav: null },
    {
      id: "calculator",
      path: "/calculator/",
      // the skeleton (a hidden frame does not start the calculator) or the calculator
      is: "main [aria-busy], main h1",
      nav: "/calculator/",
    },
    { id: "kb", path: "/kb/", is: "[data-kb-home]", nav: "/kb/" },
    { id: "data", path: "/data/", is: "main h1", nav: "/data/" },
  ];
  const footerWords = {
    en: { fan: /Fan project/, early: /Early version/, ai: /Made with AI/ },
    de: { fan: /Fan-Projekt/, early: /Frühe Version/, ai: /Mit KI erstellt/ },
  };
  for (const lang of ["en", "de"]) {
    const root = base + (lang === "de" ? "/de" : "");
    for (const p of pages) {
      const { frame, done } = await open(
        root + p.path,
        (w, d) =>
          !!d.querySelector(p.is) && !!d.querySelector("footer[data-footer]"),
      );
      const d = frame.contentDocument;
      const label = `${p.id} (${lang})`;
      check(
        `page: ${label} opens`,
        done,
        frame.contentWindow.location.pathname,
      );
      if (done) {
        check(
          `page: ${label} is ${p.id === "landing" ? "" : "not "}the landing page`,
          !!d.querySelector("[data-home]") === (p.id === "landing"),
        );
        check(
          `page: ${label} language`,
          d.documentElement.lang === lang,
          d.documentElement.lang,
        );
        // header: the logo goes to the landing page, the three sections to their pages
        const links = [...d.querySelectorAll("header a")].map((a) =>
          a.getAttribute("href"),
        );
        const wantLinks = [
          `${root}/`,
          `${root}/calculator/`,
          `${root}/kb/`,
          `${root}/data/`,
        ];
        check(
          `header: ${label} links`,
          wantLinks.every((l) => links.includes(l)),
          links.join(" "),
        );
        const active = [...d.querySelectorAll("header nav a")]
          .filter((a) => /\bborder-primary\b/.test(a.className))
          .map((a) => a.getAttribute("href"));
        check(
          `header: ${label} marks its section`,
          p.nav
            ? active.length === 1 && active[0] === root + p.nav
            : active.length === 0,
          active.join(" ") || "(none)",
        );
        // footer
        const words = footerWords[lang];
        for (const [note, re] of Object.entries(words)) {
          const text =
            d.querySelector(`[data-footer-note="${note}"]`)?.innerText ?? "";
          check(
            `footer: ${label} note "${note}"`,
            re.test(text) && text.length > 30,
            text.slice(0, 60),
          );
        }
        const hrefs = Object.fromEntries(
          [...d.querySelectorAll("[data-footer-link]")].map((a) => [
            a.dataset.footerLink,
            a.href,
          ]),
        );
        check(
          `footer: ${label} links`,
          /github\.com\/Stiffi136\/once-human-tools$/.test(hrefs.repo ?? "") &&
            /\/blob\/main\/LICENSE$/.test(hrefs.license ?? "") &&
            /\/blob\/main\/docs\/in-game-checks\.md$/.test(hrefs.checks ?? ""),
          JSON.stringify(hrefs),
        );
      }
      frame.remove();
    }
  }
  return results;
}
landingCheck();
