/*
 * Browser check of the calculator's response times (see docs/development.md "Main thread and worker"). Run it in
 * the calculator page (<base>/calculator/) of a production build with a build that has mods, armor, a secondary and a
 * melee weapon (the check sets one up with `calcPerf('setup')` and reloads the page).
 *
 * For each input it measures:
 * - react: ms from the input to the first frame after the page changed (the mark, the value),
 * - result: ms from the input to the last change of the result panel (the numbers are final),
 * - longMax / longSum / longN: long tasks (> 50 ms) of the main thread in that time.
 * "burst" inputs (stars, uptime slider) are several inputs in a row: react is the slowest one.
 */
async function calcPerf(step = "measure") {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (step === "setup") {
    const build = {
      weaponId: "13512301", // SN700 - Finale
      tier: 5,
      star: 1,
      bonuses: { weakspotHitRate: "30" },
      mods: [{ slot: "weapon", code: "2400314", level: 17, shiny: false }],
      armor: {
        slots: [
          { slot: "helmet", id: "21001201", tier: 5, star: 1 },
          { slot: "mask", id: "26001201", tier: 5, star: 1 },
          { slot: "top", id: "22001201", tier: 5, star: 1 },
          { slot: "gloves", id: "25001201", tier: 5, star: 1 },
          { slot: "bottoms", id: "23000701", tier: 5, star: 1 },
        ],
      },
      loadout: {
        secondary: { use: true, weaponId: "13521401", tier: 5, star: 1 }, // AWS.338 - Bullseye
        melee: { use: true, weaponId: "13931301", tier: 5, star: 1 }, // Long Axe
        plan: { mode: "auto" },
      },
    };
    const snap = JSON.parse(JSON.stringify(build));
    snap.weaponId = "13421201"; // KAM - Pioneer
    snap.loadout.secondary.use = false;
    snap.loadout.melee.use = false;
    localStorage.setItem(
      "oh-current-v2",
      JSON.stringify({
        build,
        name: "perf",
        activeId: null,
        compare: "snapshot",
        snapshot: { name: "Pioneer", build: snap },
      }),
    );
    location.reload();
    return "reloading";
  }

  const long = [];
  const po = new PerformanceObserver((l) => {
    for (const e of l.getEntries())
      long.push({ start: e.startTime, dur: e.duration });
  });
  po.observe({ type: "longtask" });

  const aside = document.querySelector("aside");
  const sections = [...document.querySelectorAll("section")];
  const sectionOf = (i) => sections[i];
  let lastAny = 0;
  let lastResult = 0;
  const mo = new MutationObserver((list) => {
    const now = performance.now();
    lastAny = now;
    if (list.some((m) => aside.contains(m.target))) lastResult = now;
  });
  mo.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });

  /** Frame after the first change of the page after t0. */
  const reaction = (t0) =>
    new Promise((resolve) => {
      const check = () => {
        if (lastAny > t0)
          requestAnimationFrame(() => resolve(performance.now() - t0));
        else if (performance.now() - t0 > 5000) resolve(NaN);
        else setTimeout(check, 1);
      };
      check();
    });
  /** Wait until the result panel is calm (no change and no long task for 700 ms). */
  const settle = async (t0) => {
    for (;;) {
      await sleep(50);
      const now = performance.now();
      const lastLong = long.length
        ? long[long.length - 1].start + long[long.length - 1].dur
        : 0;
      if (now - Math.max(lastResult, lastLong, t0) > 700 || now - t0 > 15000)
        break;
    }
    const end = Math.max(lastResult, t0);
    const tasks = long.filter((x) => x.start >= t0 - 5 && x.start <= end + 50);
    return {
      result: Math.round(end - t0),
      longN: tasks.length,
      longMax: Math.round(Math.max(0, ...tasks.map((x) => x.dur))),
      longSum: Math.round(tasks.reduce((a, x) => a + x.dur, 0)),
    };
  };
  const one = async (name, act) => {
    await settle(performance.now());
    const t0 = performance.now();
    const reacts = [];
    await act(async (fn) => {
      const t = performance.now();
      fn();
      reacts.push(await reaction(t));
    });
    const s = await settle(t0);
    return {
      name,
      react: Math.round(Math.max(...reacts)),
      reacts: reacts.map(Math.round),
      ...s,
    };
  };
  const radios = (sec, i) =>
    [...sec.querySelectorAll("[role=radiogroup]")][i].querySelectorAll(
      "button",
    );
  const input = (el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };

  const out = [];
  const wSec = sectionOf(0);
  out.push(await one("tier", (go) => go(() => radios(wSec, 0)[3].click())));
  out.push(
    await one("tier back", (go) => go(() => radios(wSec, 0)[4].click())),
  );
  out.push(
    await one("stars burst", async (go) => {
      for (const i of [1, 2, 3, 0]) {
        await go(() => radios(wSec, 1)[i].click());
        await sleep(100);
      }
    }),
  );
  const modSel = [...sectionOf(1).querySelectorAll("select")].find((s) =>
    [...s.options].some((o) => o.value === "17"),
  );
  const change = (el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  if (modSel) {
    out.push(await one("mod level", (go) => go(() => change(modSel, 16))));
    out.push(await one("mod level back", (go) => go(() => change(modSel, 17))));
  }
  const modSwitch = sectionOf(1).querySelector(
    "input[role=switch]:not([disabled])",
  );
  if (modSwitch) {
    out.push(await one("effect switch", (go) => go(() => modSwitch.click())));
    out.push(
      await one("effect switch back", (go) => go(() => modSwitch.click())),
    );
  }
  const range = [
    ...document.querySelectorAll('input[type=range][step="5"]'),
  ][0];
  if (range) {
    out.push(
      await one("uptime slider (drag)", async (go) => {
        for (const v of [90, 80, 70, 60, 50, 60, 80, 100]) {
          await go(() => input(range, v));
          await sleep(30);
        }
      }),
    );
  }
  // section 4 (target): the presets are its first radio group
  const presets = [
    ...(sectionOf(4)
      .querySelector("[role=radiogroup]")
      ?.querySelectorAll("button") ?? []),
  ];
  if (presets.length >= 5) {
    out.push(await one("target boss", (go) => go(() => presets[4].click())));
    out.push(await one("target dummy", (go) => go(() => presets[0].click())));
  }
  // weapon tabs: secondary on / off
  const tabs = [...wSec.querySelectorAll("[role=tab]")];
  tabs[1].click();
  await sleep(300);
  const use = wSec.querySelector("input[role=switch]");
  if (use) {
    out.push(await one("secondary off", (go) => go(() => use.click())));
    out.push(await one("secondary on", (go) => go(() => use.click())));
  }
  tabs[0].click();
  await sleep(300);
  // weapon change through the picker
  const pick = async (name) => {
    // the weapon picture opens the picker
    [...wSec.querySelectorAll("button[title]")]
      .find((b) => b.querySelector(".h-16"))
      ?.click();
    await sleep(500);
    const dialog = document.querySelector("dialog[open]");
    const item =
      dialog &&
      [...dialog.querySelectorAll("button, [role=option], li")].find((b) =>
        b.textContent.includes(name),
      );
    return item;
  };
  const pioneer = await pick("KAM - Pioneer");
  if (pioneer)
    out.push(await one("weapon change", (go) => go(() => pioneer.click())));
  await sleep(300);
  const finale = await pick("SN700 - Finale");
  if (finale)
    out.push(await one("weapon back", (go) => go(() => finale.click())));
  mo.disconnect();
  po.disconnect();
  return out;
}
calcPerf();
