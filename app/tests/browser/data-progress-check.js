/*
 * Browser check of the progress display of the data page (components/data-panel/data-panel.tsx):
 * reads the game data the way a user does (the hidden folder input, not window.__ohRun) and watches
 * the page while the worker reports. The display must show a valid step ("Step 1 of 5" … "Step 5 of 5",
 * never "Step 0"), the bar must stay in range, the steps must go on after a fallback from the
 * incremental to the full reading, and when the reading ends the new state must be on the page
 * without a reload (progress gone, "Your game data", the game version of the files).
 *
 *   1. Build with a snapshot (an older game version than the test files makes the incremental reading
 *      fall back to the full one, the case of the bug), serve it, link the test game files in
 *      <dist>/<base>/_testgame as for load-game.js.
 *   2. Open <base>/data/?devtest in a fresh origin (the check deletes the database "once-human-data"),
 *      run the body of this file in the page; the last line calls it. It returns [{ name, ok, detail }].
 */
async function dataProgressCheck(baseUrl = "../_testgame/") {
  const results = [];
  const check = (name, ok, detail = "") =>
    results.push({ name, ok: !!ok, detail: String(detail) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const errors = [];
  const origError = console.error;
  console.error = (...a) => {
    errors.push(a.map(String).join(" ").slice(0, 300));
    origError.apply(console, a);
  };

  // a clean origin: no own data, so the reading is not skipped as "current"
  for (const d of await indexedDB.databases())
    await new Promise((r) => {
      const q = indexedDB.deleteDatabase(d.name);
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });

  const names = [
    "script.npk",
    "ONCE_HUMAN.exe",
    "package__npk__version__bin",
    "Documents/script.npk",
    "Documents/patch.npk",
  ];
  const dt = new DataTransfer();
  for (const n of names) {
    const r = await fetch(new URL(baseUrl + n, location.href));
    if (!r.ok) throw new Error(`${n}: HTTP ${r.status}`);
    const f = new File([await r.blob()], n.split("/").pop());
    Object.defineProperty(f, "webkitRelativePath", { value: "game/" + n }); // as the folder input gives it
    dt.items.add(f);
  }

  const shown = () => {
    const s = [...document.querySelectorAll("span")].find(
      (e) =>
        e.children.length === 0 &&
        /\d+ of \d+:|\d+ von \d+:/.test(e.textContent),
    );
    return s ? s.textContent.replace(/\s+/g, " ").trim() : null;
  };
  const barValue = () =>
    document
      .querySelector('[role="progressbar"]')
      ?.getAttribute("aria-valuenow") ?? null;
  const seen = [];
  const bars = [];
  const note = () => {
    const s = shown();
    if (s && seen[seen.length - 1] !== s) seen.push(s);
    const b = barValue();
    if (b !== null && bars[bars.length - 1] !== Number(b)) bars.push(Number(b));
  };
  const mo = new MutationObserver(note);
  mo.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });

  const input = document.querySelector("input[type=file]");
  check("the folder input exists", !!input);
  input.files = dt.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));

  // wait until the progress display is gone again (the reading ended) or the time is out
  const t0 = Date.now();
  let sawProgress = false;
  while (Date.now() - t0 < 240000) {
    await sleep(100);
    note();
    if (shown()) sawProgress = true;
    else if (sawProgress) break;
  }
  mo.disconnect();
  console.error = origError;

  check("the progress display appeared", sawProgress, seen[0] ?? "");
  const nums = seen.map((s) =>
    Number(/(\d+) (?:of|von) \d+:/.exec(s)?.[1] ?? NaN),
  );
  check(
    "every shown step is a valid step (1 of 5 … 5 of 5, never step 0)",
    nums.length > 0 && nums.every((n) => n >= 1 && n <= 5),
    seen.join(" | "),
  );
  check(
    "the bar stays within 0..100",
    bars.every((b) => b >= 0 && b <= 100),
    bars.join(","),
  );
  check(
    "the last step shown is the saving",
    /(5 of 5|5 von 5)/.test(seen[seen.length - 1] ?? ""),
    seen[seen.length - 1] ?? "none",
  );
  check("the progress display is gone at the end", !shown());
  check(
    "no error was logged (Qwik render errors included)",
    errors.length === 0,
    errors.join(" | "),
  );

  // the new state is on the page without a reload
  const text = document.body.innerText;
  check(
    "the page shows the game data that was read, without a reload",
    /Your game data|Deine Spieldaten/.test(text) &&
      /Active version|Aktive Version/.test(text),
    text.slice(0, 300),
  );
  check(
    "no error alert",
    !/Error while reading|Fehler beim Einlesen/.test(text),
  );
  return results;
}
dataProgressCheck();
