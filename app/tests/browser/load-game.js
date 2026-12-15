/*
 * Browser test helper: reads the game data from a test copy of the game folder into the
 * database of the origin (the page must be open at <base>/data/?devtest, see docs/development.md "Browser checks").
 *
 * The test folder is served next to the build: app/dist/<base>/_testgame holds symlinks to
 * script.npk, ONCE_HUMAN.exe, package__npk__version__bin, Documents/script.npk and
 * Documents/patch.npk (never put them under app/public). Run the body in the page; the last
 * line calls it and returns the outcome.
 */
async function loadGame(baseUrl = "../_testgame/") {
  const names = [
    "script.npk",
    "ONCE_HUMAN.exe",
    "package__npk__version__bin",
    "Documents/script.npk",
    "Documents/patch.npk",
  ];
  const files = {};
  for (const n of names) {
    const r = await fetch(new URL(baseUrl + n, location.href));
    if (!r.ok) throw new Error(`${n}: HTTP ${r.status}`);
    files[n] = new File([await r.blob()], n.split("/").pop());
  }
  if (typeof window.__ohRun !== "function")
    throw new Error("open the page with ?devtest");
  await window.__ohRun(files);
  // the data panel shows its state; the data is ready when the version is listed
  return "done";
}
loadGame();
