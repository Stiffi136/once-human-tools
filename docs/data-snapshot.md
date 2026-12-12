# Data snapshot: guide for agents

The site ships a fixed version of the game data, the **snapshot**. It is the fallback while a
visitor has not read newer game data of their own: without own data the calculator and the knowledge
base work at once with the snapshot. The snapshot lives on the orphan branch `data-snapshot`, never on
`main`. This guide is for AI agents that build, update or change the snapshot or the code around it.
Follow it exactly.

## 1. Rules

- MUST NOT: commit game data to `main` (no snapshot files, no `gamefiles/`, nothing under
  `app/public`). The snapshot goes only to the branch `data-snapshot`.
- MUST: make the snapshot with `npm run snapshot:build` or `npm run snapshot:update` (section 4). They
  use the extraction of the browser (`app/src/lib/extract.ts`, zstd WASM, the module reader). MUST NOT
  make snapshot files with the Python tools or by hand.
- MUST: commit one snapshot per game version on `data-snapshot` (`snapshot:update` does it), with the
  game version in the message. MUST NOT edit or amend old snapshot commits.
- MUST NOT: push `data-snapshot` (or anything) unless a person tells you to (`--push`).
- MUST: increase `SNAPSHOT_SCHEMA` (`app/src/lib/snapshot-format.ts`) when the pack layout changes, or
  when the app needs data that the snapshot does not hold yet (a new table, a new key prefix, a loader
  that reads more). Then build and commit the snapshot again. An app never reads a snapshot of another
  schema (section 6).
- MUST: run `npx vitest run tests/snapshot.test.ts` after changes to the extraction, the loaders, the
  key selection or the format. It checks that the snapshot gives the same values as the extraction.
- The build MUST work without a snapshot (then the site has no fallback, as before).

## 2. Overview

| Part | Path | What it does |
|---|---|---|
| format | `app/src/lib/snapshot-format.ts` | manifest, index, sources, packs, `SNAPSHOT_SCHEMA`, `checkManifest` |
| generator | `app/scripts/snapshot/build.ts` (`npm run snapshot:build`) | extract, validate, select, pack, write, read back and compare |
| key selection | `app/scripts/snapshot/select.ts` | what the app reads (section 3) |
| check | `app/scripts/snapshot/verify.ts` | the written snapshot read with the browser's reader = the extraction |
| update | `app/scripts/snapshot/update-cli.ts` (`npm run snapshot:update`) | worktree, build, commit on `data-snapshot`, `--push` |
| site files | `app/scripts/snapshot/site-files.ts`, `app/vite.config.ts` | copy the snapshot to `<base>snapshot/`; dev server |
| runtime | `app/src/lib/snapshot.ts` | manifest, index and packs in the browser (lazy, page and workers) |
| choice | `app/src/lib/source-choice.ts` (pure), `app/src/lib/data-source.ts` | own data or snapshot; the backend of `data.ts` |
| UI | `components/data-panel/` (`source-view.ts`), `components/common/data-notice.tsx`, `calculator.tsx` | source, version, date, switch, notices |
| tests | `app/tests/snapshot.test.ts` | rule, schema, files, generator, roundtrip, simulation, icons |
| deploy | `.github/workflows/deploy.yml` | checks out `data-snapshot` to `snapshot/` before the build |

The blobs of the snapshot are the same bytes as in IndexedDB (bindict blobs, `.pyc` of the modules,
PNG icons). `data.ts` reads both through one backend (`DataBackend` in `data-source.ts`), so the
calculator, its worker, the knowledge base (`KB_SOURCE` = `lib/kb/source-app.ts`), the icons and
the table browser need no change for the snapshot.

## 3. Format

The snapshot folder (the root of the branch `data-snapshot`):

| File | Content |
|---|---|
| `manifest.json` | `format`, `schema`, `id` (hash of the content), `createdAt`, `game` (svn, package type, fingerprint), `langs`, `counts`, `extracted`, `validation` (warnings), the files below with SHA-256 and sizes |
| `index-<hash>.json.gz` | per pack: `[key, offset, length, hash]`; `hash` = first 16 hex digits of the SHA-256 of the blob |
| `sources-<hash>.json.gz` | the source entries (section 8) |
| `<pack>-<hash>.bin.gz` | the blobs of a pack, one after the other (gzip) |
| `README.md` | a short note (not copied into the site) |

Packs by key prefix (`packOf`): `data` (also `data/unit_data/…`), `client`, `buff`, `tree`, `behavior`,
`module` (`module/` and `pyref/`), `texts-en`, `texts-de`, `icon`. A pack `texts-<lang>` holds one JSON
object `{text key: text}`: the merged translation tables (`translate_data_<lang>` and `_vN`), reduced
to the texts that the kept data uses. The file names carry the hash, so the files never change; the
same game files and the same app give the same files and the same `id` (`createdAt` stays).

What is kept (`select.ts`), only what the app reads:

1. a trace: `loadGameContext` (the calculator and its worker), every list and entity page of the KB
   in English and German, every placeholder of the KB texts (`kb:check`);
2. keys written literally in `app/src` (`"data/suit_data"`, `table("item_data")`), except
   `validate.ts`, which only names tables;
3. `module/`, `pyref/`, `behavior/` completely;
4. logic trees: the closure over buff ids (the trees that were read; the trees of every buff whose
   id is a number in a kept table or tree, without the catalogs `item_data`, `buff_data`,
   `buff_level_data`); this covers what the simulation reaches at run time;
5. texts: every string of the kept data and every text the trace looked up.

The generator validates the full extraction with `validate.ts` (critical problems: no snapshot), then
reads the written snapshot back with `SnapshotData` and compares: every blob, icon and text, the game
context of the calculator and every KB page in both languages. A difference stops it.

Sizes of game version 2464723 (no icons: no resource archives here), compressed / unpacked:

| Pack | Keys | MB |
|---|---|---|
| data | 43 | 6.8 / 20.5 |
| tree | 5,187 | 3.9 / 9.6 |
| texts-de | 1 (62,869 texts) | 1.8 / 6.8 |
| texts-en | 1 (56,743 texts) | 1.5 / 5.4 |
| buff | 1 | 0.5 / 1.1 |
| behavior, module, client | 103, 25, 4 | 0.3 / 1.0 |
| index, sources | | 0.4 / 2.1 |
| total | 5,363 of 16,155 keys, and 2 text packs | 15.3 / 46.5 |

The full extraction is 163 MB in IndexedDB.

## 4. Workflow: a new game version

1. Copy the game files to `gamefiles/` (README, "Python tools"): `script.npk`, `Documents/script.npk`,
   `Documents/patch.npk`, `ONCE_HUMAN.exe`, `package__npk__version__bin`, and for the icons the
   resource archives `res_normal_pack_N.npk` / `res_global-normal_pack_N.npk` (optional: without them
   the snapshot has no icons; that is no error). Or pass the game folder: `--game <folder>`.
2. In `app/`: `npm run snapshot:update`. It makes the worktree `snapshot/` of the branch
   `data-snapshot` when it is missing, builds the snapshot into it, prints the sizes, and commits
   "Snapshot: game version <svn> <package type>" (a rebuild of the same version: "… (rebuilt for app
   <commit>)"). No change: no commit.
3. Check: `cd app && BASE_PATH=/once-human-tools/ npm run build` (the log says
   `[snapshot] <id> (schema N) from … -> …/snapshot`), and the browser check (README).
4. Only when a person says so: `npm run snapshot:update -- --push`, then run the deploy workflow
   (Actions → "Deploy to GitHub Pages" → Run workflow; a push to `data-snapshot` does not start it).

`npm run snapshot:build [-- --game <folder>] [-- --out <folder>]` only writes the folder (no git).

## 5. How a build finds the snapshot

- `SNAPSHOT_DIR` (absolute path) if set, else `../snapshot` next to `app/` (the worktree). Both the
  generator and `vite.config.ts` use this rule; the game folder is `SNAPSHOT_GAME_DIR` or `--game`,
  else `../gamefiles`.
- A build in another worktree (a preview of `HEAD`) MUST set `SNAPSHOT_DIR` to the snapshot worktree,
  for example `SNAPSHOT_DIR=/workspace/projekte/once-human-tools/repo/snapshot`; its own `../snapshot`
  does not exist.
- The client build copies `manifest.json` and the files it lists to `dist/<base>/snapshot/`, and sets
  `__OH_SNAPSHOT__` to the id ("" without a snapshot: the app does not ask for a manifest). A missing
  folder, a broken manifest or a missing file: a line in the log, a site without a snapshot.
- The dev server serves the same files at `<base>snapshot/`.
- CI: `deploy.yml` looks for the branch (`git ls-remote`) and checks it out to `snapshot/`.

## 6. Runtime

- `loadSnapshotState()` reads `manifest.json` once (`cache: "no-cache"`): `none` (404 or a build
  without one), `incompatible` (another `schema` or `format`), `error` (network), `ok`.
- `SnapshotData` loads the index on the first access and a pack only when one of its blobs is read;
  each file is checked (size, SHA-256 when `crypto.subtle` exists, unpacked size) and unpacked with
  `DecompressionStream("gzip")`. The packs stay in memory for the life of the page or worker. There
  is no copy in the Cache API or IndexedDB: the files never change (hash in the name), so the HTTP
  cache keeps them, and the browser does not store 15 MB twice. Typical loads: the data page only
  the manifest and the index; the calculator (English) `data`, `buff`, `tree`, `module`, `behavior`,
  `client`, `texts-en` (about 13 MB), not `texts-de` and not the icons until an icon is shown.
- The choice (`chooseSource`): without own data the snapshot; without a usable snapshot the own data;
  with both the newer game version (`svn` of `package__npk__version__bin`, else the reading time);
  the same version: the own data. The visitor can choose the other one on the data page; the choice is
  stored in IndexedDB (`kv` key `source`) with both ids and counts only while both stay the same.
- `activeData()` (`data-source.ts`) decides once per page or worker; `resetDataCache()` decides again
  (after reading, switching, deleting). The calculation worker gets the stamp of the page
  (`own|<fingerprint>|<date>` or `snapshot|<id>`) and follows its origin (`pinStamp`).
- What the visitor sees: the data page has a source box (badge "Game data of this site" / "Your game
  data", version and date, the switch "Use my game data" / "Use the data of this site", the notices,
  "Read my own game data"), the stats of the data in use and the table browser over its keys; the
  calculator shows "Loading the game data of this site …" while it loads, a notice when the site's
  data is newer than the own data ("snapshot-newer") or the visitor chose the older one, and in the
  "no data" state a line when the site's snapshot is incompatible. Texts: assets `data`, `datastatus`,
  `calc`.

## 7. Tests

`app/tests/snapshot.test.ts`: the source rule (`chooseSource`, choice, pin), `checkManifest` (schema
older and newer, format), `packOf`, `snapshotFiles` (no folder, broken manifest, missing file). With
`gamefiles/`: the generator (validation, manifest against its files, size limit), the roundtrip with
the browser's reader (blobs, texts of weapons in both languages, meta data), the sources, three builds
simulated with both (the same result without the time fields), the same files from a second run, and
the icons with a resource archive made from `gamefiles/oh-icons.tar`. The build without a snapshot:
`SNAPSHOT_DIR=/nonexistent BASE_PATH=/once-human-tools/ npm run build`.

## 8. Phase 2 (planned): incremental reading and a diff

The manifest points to `sources-<hash>.json.gz` (`SnapshotSources`). It records, for every entry that
the extraction read (also the ones that are not in the snapshot):

- `entries`: `[archive, path, crc, size, zsize, flags, keys]`: the winning entry of the archives
  (`Documents/patch.npk` over `Documents/script.npk` over `script.npk`), the fields of the NPK index,
  and the cache keys made from it (`data/…`, `module/…` for data modules that are no bindict,
  `translate/…`, `icon/…` for the `.pvr` and `.pvr.meta` entries of the resource archives);
- `derived`: snapshot keys made from several entries (`texts/en` from `translate/translate_data_en*`);
- `dicts`: offset, dictionary id and SHA-256 of the zstd dictionaries in `ONCE_HUMAN.exe`;
- `files`: sizes, the SHA-256 of `package__npk__version__bin`, and `version` (svn, package type).

The index has a content hash per snapshot key.

What the NPK index gives (checked on game version 2464723): `crc` (the 6th field) is a checksum of
the unpacked data. It is not a plain CRC32, but the same content has the same `crc` in every archive
(1,474 of 1,474 identical entries of `script.npk` and `Documents/script.npk`), other content another
one (837 of 837 changed entries; no two of 20,000 data entries share one). `zcrc` is a checksum of
the stored bytes and changes with the compression (zstd with or without dictionary), so it is no
content id. `sign` is a hash of the path (the same in every archive, not unique). Every entry has a
path in the `NXFN` block.

**Incremental reading** (`size` + `crc` per winning entry):

1. Read the indexes of the three archives (the `script.npk` index is 9 MB of 375 MB; about 0.15 s)
   and `package__npk__version__bin`. With the resource archives: their indexes, as `locateIcons`
   already does.
2. Find the winning entry of every wanted path (as `extract.ts` does) and compare `archive`, `path`,
   `size`, `crc` with `sources`. A path that now wins in another archive, a new path and a removed path
   count as changed.
3. Unpack only the changed entries. The dictionaries: read 256 KiB at the recorded offsets and
   compare the SHA-256; scan the exe only when they differ (and only when a changed entry needs one).
4. Take the rest from the snapshot (same bytes); merge the texts again when a `translate/` entry
   changed (this needs the full translation tables of that language).
5. Validate the merged set (the loaders, about 0.6 s; decode only the changed blobs) and store it.
   Storing only the keys of the snapshot selection plus the changes would also shrink IndexedDB from
   163 MB to about 50 MB.

**Diff** on the data page: changed, new and removed source entries (from `sources`), and per snapshot
key the content hash (own blobs: the same SHA-256 prefix); then per KB entity a diff of the values
(`KbResolver.entity` with the snapshot and with the own data, field by field).

Stumbling blocks: the overlay order (a patch entry can appear or go away; compare the winner, not one
archive), modules that are no bindict (`data/x` becomes `module/x`), the merged texts (one changed file
changes `texts/<lang>`), the selection depends on the app (a new loader needs keys that the snapshot
lacks: increase the schema), the unknown `crc` algorithm (compare only index values, it cannot be
computed from the bytes), the exe (a new build moves the dictionaries), and the 500+ resource archives
(their indexes stay the main cost of the icons).
