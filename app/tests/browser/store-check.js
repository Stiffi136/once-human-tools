/*
 * Browser check of the database layer (src/lib/store.ts): versions, switching, icons per version,
 * rejected updates and the migration of a database of the previous format (version 2).
 * No fake-indexeddb in Node, so this runs in the browser against a production build.
 *
 *   1. Serve a build and open <base>/data/?devtest (this exposes window.__ohStore).
 *   2. Run the body of this file in the page (browser tool "evaluate", or the console):
 *      the last line calls it. It returns [{ name, ok, detail }].
 *
 * It deletes the database "once-human-data" of the origin. Use a test origin (own port).
 */
async function storeCheck(store) {
  const results = [];
  const check = (name, ok, detail = "") =>
    results.push({ name, ok: !!ok, detail: String(detail) });
  const DB = "once-human-data";
  const bytes = (...n) => new Uint8Array(n);
  const same = (a, b) =>
    !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
  const meta = (svn, extra = {}) => ({
    fingerprint: "fp" + svn,
    svn,
    packageType: "release",
    langs: ["en"],
    tables: 3,
    translations: 1,
    modules: 0,
    failed: [],
    bytes: 10,
    resArchives: 0,
    iconsWanted: 0,
    icons: 0,
    iconBytes: 0,
    seconds: 1,
    extractedAt: new Date(2026, 0, svn).toISOString(),
    ...extra,
  });
  const good = {
    critical: [],
    warnings: [],
    counts: {},
    seconds: 0,
    phases: {},
  };
  const bad = {
    critical: [{ code: "weapons-few", message: "0 found" }],
    warnings: [],
    counts: {},
    seconds: 0,
    phases: {},
  };
  const items = (tag) => [
    ["data/t", bytes(1, tag)],
    ["data/u", bytes(2, tag)],
  ];
  const rawCount = (storeName) =>
    new Promise((res, rej) => {
      const r = indexedDB.open(DB);
      r.onsuccess = () => {
        const db = r.result;
        const q = db.transaction(storeName).objectStore(storeName).count();
        q.onsuccess = () => {
          db.close();
          res(q.result);
        };
        q.onerror = () => rej(q.error);
      };
      r.onerror = () => rej(r.error);
    });
  const dropDb = () =>
    new Promise((res, rej) => {
      const r = indexedDB.deleteDatabase(DB);
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });

  // --- migration: a database of version 2 (stores blobs, kv, icons; no pointer) -------------------
  await dropDb();
  await new Promise((res, rej) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      for (const n of ["blobs", "kv", "icons"]) r.result.createObjectStore(n);
    };
    r.onsuccess = () => {
      const db = r.result;
      const tx = db.transaction(["blobs", "kv", "icons"], "readwrite");
      tx.objectStore("blobs").put(bytes(7, 7, 7), "data/old");
      tx.objectStore("blobs").put(bytes(8), "data/old2");
      tx.objectStore("icons").put(bytes(9, 9), "icon/old");
      tx.objectStore("kv").put(
        { ...meta(1), keys: ["data/old", "data/old2"], icons: 1, iconBytes: 2 },
        "meta",
      );
      tx.objectStore("kv").put({ some: "handle" }, "dirHandle");
      tx.oncomplete = () => {
        db.close();
        res();
      };
      tx.onerror = () => rej(tx.error);
    };
    r.onerror = () => rej(r.error);
  });
  let v = await store.loadVersions();
  check(
    "migration: old version becomes active in slot a",
    v.state.active === "a" && v.state.previous === null && v.active?.svn === 1,
    JSON.stringify(v.state),
  );
  check(
    "migration: blobs kept",
    same(await store.getBlob("data/old"), bytes(7, 7, 7)) &&
      same(await store.getBlob("data/old2"), bytes(8)),
  );
  check(
    "migration: icons kept",
    same((await store.getIcons(["icon/old"]))[0], bytes(9, 9)),
  );
  check(
    "migration: other kv entries kept",
    (await store.getKV("dirHandle"))?.some === "handle",
  );
  check(
    "migration: loadMeta gives the old meta",
    (await store.loadMeta())?.svn === 1 &&
      (await store.loadMeta())?.keys.length === 2,
  );
  check(
    "migration: database is at version 3",
    await new Promise((res) => {
      const r = indexedDB.open(DB);
      r.onsuccess = () => {
        const ok =
          r.result.version === 3 && r.result.objectStoreNames.length === 5;
        r.result.close();
        res(ok);
      };
    }),
  );

  // --- new version: next to the active one --------------------------------------------------------
  let r = await store.saveExtract(meta(2), items(2), [["icon/new", bytes(5)]], {
    report: good,
    appBuild: "t",
  });
  check(
    "update: becomes active, old one is previous",
    r.outcome === "activated" &&
      r.state.active === "b" &&
      r.state.previous === "a",
    JSON.stringify(r.state),
  );
  check(
    "update: reads give the new data",
    same(await store.getBlob("data/t"), bytes(1, 2)) &&
      (await store.getBlob("data/old")) === undefined,
  );
  check(
    "update: icons belong to the version",
    same((await store.getIcons(["icon/new"]))[0], bytes(5)) &&
      (await store.getIcons(["icon/old"]))[0] === undefined,
  );
  check(
    "update: the old version is intact (slot a)",
    (await rawCount("blobs")) === 2 && (await rawCount("icons")) === 1,
  );
  v = await store.loadVersions();
  check(
    "update: meta of both versions",
    v.active?.svn === 2 &&
      v.active?.slot === "b" &&
      v.previous?.svn === 1 &&
      v.previous?.slot === "a" &&
      v.active?.icons === 1,
  );

  // --- switching ----------------------------------------------------------------------------------
  let s = await store.switchVersion();
  check(
    "switch: previous becomes active",
    s.active === "a" && s.previous === "b",
  );
  check(
    "switch: reads give the old data and icons",
    same(await store.getBlob("data/old"), bytes(7, 7, 7)) &&
      (await store.getBlob("data/t")) === undefined &&
      same((await store.getIcons(["icon/old"]))[0], bytes(9, 9)),
  );
  check("switch: loadMeta follows", (await store.loadMeta())?.svn === 1);
  s = await store.switchVersion();
  check("switch back", s.active === "b" && (await store.loadMeta())?.svn === 2);

  // --- rejected update: critical problems ---------------------------------------------------------
  const before = [
    await rawCount("blobs"),
    await rawCount("blobs_b"),
    await rawCount("icons"),
    await rawCount("icons_b"),
  ];
  r = await store.saveExtract(meta(3), items(3), [["icon/x", bytes(1)]], {
    report: bad,
    appBuild: "t",
  });
  const after = [
    await rawCount("blobs"),
    await rawCount("blobs_b"),
    await rawCount("icons"),
    await rawCount("icons_b"),
  ];
  v = await store.loadVersions();
  check(
    "rejected: outcome and failed record",
    r.outcome === "rejected" &&
      v.state.failed?.svn === 3 &&
      v.state.failed?.appBuild === "t" &&
      v.state.failed?.report.critical.length === 1,
  );
  check(
    "rejected: nothing written, both versions intact",
    JSON.stringify(before) === JSON.stringify(after) &&
      v.state.active === "b" &&
      v.state.previous === "a",
    JSON.stringify([before, after]),
  );
  check(
    "rejected: reads still give the active version",
    same(await store.getBlob("data/t"), bytes(1, 2)),
  );

  // --- a good update after a failed one: slot of the old previous version is reused ---------------
  r = await store.saveExtract(meta(4), [["data/t", bytes(1, 4)]], null, {
    report: good,
  });
  v = await store.loadVersions();
  check(
    "third version: active a, previous b, failed record cleared",
    v.state.active === "a" &&
      v.state.previous === "b" &&
      v.state.failed === null,
    JSON.stringify(v.state),
  );
  check(
    "third version: the oldest version is gone",
    (await store.getBlob("data/old")) === undefined &&
      (await rawCount("blobs")) === 1 &&
      same(await store.getBlob("data/t"), bytes(1, 4)),
  );
  check(
    "third version: without resource archives the icons of the active version are copied",
    same((await store.getIcons(["icon/new"]))[0], bytes(5)) &&
      v.active?.icons === 1 &&
      v.previous?.svn === 2,
  );

  // --- delete the previous version ----------------------------------------------------------------
  s = await store.dropPrevious();
  check(
    "drop: previous version deleted",
    s.previous === null &&
      s.active === "a" &&
      (await rawCount("blobs_b")) === 0 &&
      (await rawCount("icons_b")) === 0 &&
      (await store.loadVersions()).previous === undefined,
  );
  let threw = false;
  try {
    await store.switchVersion();
  } catch {
    threw = true;
  }
  check("switch without a previous version fails", threw);

  // --- first version with critical problems: stored so that the page can show it -------------------
  await store.clearAll();
  v = await store.loadVersions();
  check(
    "clearAll: empty state",
    v.state.active === null &&
      !v.active &&
      (await store.loadMeta()) === undefined &&
      (await store.getBlob("data/t")) === undefined,
  );
  r = await store.saveExtract(meta(5), items(5), null, { report: bad });
  v = await store.loadVersions();
  check(
    "first version with critical problems is kept as active",
    r.outcome === "activated" &&
      r.decision === "activate-broken" &&
      v.active?.validation?.critical.length === 1,
  );

  r = await store.saveExtract(meta(6), items(6), null, { report: good });
  v = await store.loadVersions();
  check(
    "a good update replaces a broken version, which is not kept",
    r.outcome === "activated" &&
      v.state.active === "b" &&
      v.state.previous === null &&
      (await rawCount("blobs")) === 0 &&
      v.active?.svn === 6,
  );

  // --- a new empty database ----------------------------------------------------------------------
  await store.clearAll();
  await dropDb();
  v = await store.loadVersions();
  check(
    "new database: no version",
    v.state.active === null && v.state.previous === null,
  );
  await dropDb();
  return results;
}
