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
- MUST: increase `SNAPSHOT_SCHEMA` (`app/src/lib/snapshot-format.ts`) when the pack layout or the file format changes, or
  when the app needs data that the snapshot does not hold yet (a new table, a new key prefix, a loader
  that reads more). Then build and commit the snapshot again. An app never reads a snapshot of another
  schema (section 6).
- MUST: run `npx vitest run tests/snapshot.test.ts tests/incremental.test.ts tests/icon-pack.test.ts`
  after changes to the extraction, the loaders, the key selection, the icons or the format. They
  check that the snapshot and the incremental reading give the same values as the full extraction.
- MUST: increase `EXTRACT_SCHEMA` (`app/src/lib/extract.ts`) when `extract` makes other items from the
  same game files. It is part of the content fingerprint (stored own data is read again) and of the
  manifest (an older snapshot is not used for the incremental reading); build the snapshot again.
- The build MUST work without a snapshot (then the site has no fallback, as before).
- MUST: take the icons from the resource archives or from an icon pack of the data page
  (section 10). MUST NOT make icon files by hand or copy PNGs from elsewhere. The icon pack MUST be
  of the same game version as the other game files (the generator stops otherwise).

**Schema 4 (`SNAPSHOT_SCHEMA` 4, `EXTRACT_SCHEMA` 4: the enemy catalog).** An app of schema 4 does not
read a snapshot of schema 3 (no fallback data until the snapshot is built again: `npm run
snapshot:update`). Own data of `EXTRACT_SCHEMA` 3 has another content fingerprint: the app reads the
game folder again at the next visit (Chrome/Edge) or when the visitor chooses it (Firefox); until then
the target has no enemies. Icon packs of `EXTRACT_SCHEMA` 3 stay valid.

**Schema 5 (`SNAPSHOT_SCHEMA` 5: the ammunition).** The snapshot keeps the eight tables of the ammo
slot (`AMMO_TABLES` of `lib/ammo.ts`); an app of schema 5 does not read a snapshot of schema 4 until
`npm run snapshot:update`. `EXTRACT_SCHEMA` stays (the extraction makes the same items; own data has
the tables already). The bullet icons are new wanted icons: they need a new icon pack export
(section 10); until then the ammunition panel shows its glyph.

**Schema 6 (`SNAPSHOT_SCHEMA` 6, `EXTRACT_SCHEMA` 5: the behaviours of the summons).** The extraction keeps
`game_common/data/behavior/sco_me*/*.pyc` (`behavior/<folder>/<name>`, 1,246 files) and
`behavior/ai_behavior_map`; the calculator reads the trees, starts and rhythms of the summons of the deviation
skills from them (`summonRuns` in `deviations.ts`, research.md "Summons of the skills"). The snapshot keeps
`behavior/` completely: the pack `behavior` grows from 103 keys (0.19 MB packed, 0.48 MB unpacked) to 1,350 keys (5.12 MB unpacked,
1.98 MB packed), the closure keeps 31 trees more (7,151). An app of schema 6 does not read a snapshot of schema 5
(it lacks the behaviours, and the summons of Voodoo Doll and Snow Sprite would not count) until `npm run
snapshot:update`. Own data of `EXTRACT_SCHEMA` 4 has another content fingerprint (new wanted keys): the app
reads the game folder again at the next visit (Chrome/Edge) or when the visitor chooses it (Firefox); until then
these two summons are text only. No step like `unpackIconTables` is needed: the snapshot holds every behaviour,
so an incremental reading takes them from it or unpacks the changed and new ones. Icon packs of
`EXTRACT_SCHEMA` 3 and 4 stay valid.

**Schema 7 (`SNAPSHOT_SCHEMA` 7: zstd, packs by page, WebP icons).** Three changes of the files, none of the
content (`EXTRACT_SCHEMA` stays, own data and icon packs stay valid):

1. The files are zstd frames (level 19, no dictionary) instead of gzip (`.bin.zst`, `.json.zst`; manifest
   `compression: "zstd"`). The browser unpacks them with `zstd.wasm`, the decoder of the extraction
   (`DecompressionStream` has no zstd). Game version 2464723: 22.2 MB of gzip become 16.0 MB (−28 %, all files without
   the icons); unpacking the index and all packs in Chromium takes 84 ms instead of 182 ms (about 730 instead
   of 330 MB/s).
2. The packs are cut by the pages that read their keys (section 3, `scripts/snapshot/packs.ts`), no longer by
   key prefix: a page loads only packs whose keys it reads (the calculator not the client tables of the item
   pages, the item list only the item table and the texts).
3. The page shows the icons as WebP (quality 85) in two sizes: the full size (details) and a copy of at most
   96 px (lists, tiles); `GameIcon` takes the one that its box needs. The PNG stays in the snapshot for the
   incremental reading (icon reuse needs the lossless bytes) and as the last fallback.

An app of schema 7 does not read a snapshot of schema 6 until `npm run snapshot:update`. The icon pack export
stays PNG: the generator makes the WebP files (`sharp`, a dev dependency; it was in the tree already through
`vite-imagetools` of Qwik City). No new icon export is needed.

**Game version 2491297 (`EXTRACT_SCHEMA` 6).** Three changes of the game files, found with this update:
`global_params_data` is a bindict table now (`data/global_params_data`; the app reads it and else the old
module, `lib/global-params.ts`); most standard library modules are LPY6 files, so the reference modules of
the opcode check are others (`pyref/…`, `opcode-map.json`); and the bindict type `0x11` is a zigzag int
(the app read −49 for −25 before; data-format.md). The extraction makes other items (other `pyref/` keys,
the enemy catalog with the right negative numbers): own data of `EXTRACT_SCHEMA` 5 is read again, and the
incremental reading does not use a snapshot of 5. Icon packs of 3 to 5 stay valid. The snapshot of 2491297
has the icons of game version 2464723 (`--older-icons`, section 10) until a new icon pack is exported.

## 2. Overview

| Part | Path | What it does |
|---|---|---|
| format | `app/src/lib/snapshot-format.ts` | manifest, index, sources, packs, `SNAPSHOT_SCHEMA`, `checkManifest` |
| generator | `app/scripts/snapshot/build.ts` (`npm run snapshot:build`) | extract, validate, select, pack (zstd), WebP icons, write, read back and compare |
| key selection | `app/scripts/snapshot/select.ts` | what the app reads, and who reads it (section 3) |
| pack plan | `app/scripts/snapshot/packs.ts` | which key goes into which pack (section 3) |
| check | `app/scripts/snapshot/verify.ts` | the written snapshot read with the browser's reader (and `zstd.wasm`) = the extraction; the WebP files |
| update | `app/scripts/snapshot/update-cli.ts`, `worktree.ts` (`npm run snapshot:update`) | worktree (a symlink is followed), build, commit on `data-snapshot`, `--push` |
| site files | `app/scripts/snapshot/site-files.ts`, `app/vite.config.ts` | copy the snapshot to `<base>snapshot/`; dev server |
| runtime | `app/src/lib/snapshot.ts` | manifest, index and packs in the browser (lazy, page and workers; `zstdUnpack`) |
| choice | `app/src/lib/source-choice.ts` (pure), `app/src/lib/data-source.ts` | own data or snapshot; the backend of `data.ts` |
| UI | `components/data-panel/` (`source-view.ts`), `components/common/data-notice.tsx`, `calculator.tsx` | source, version, date, switch, notices |
| incremental reading | `app/src/lib/extract-incremental.ts`, `app/src/lib/tree-closure.ts` | own game files: only what differs from the snapshot is unpacked (section 8) |
| icons | `app/src/lib/icon-cache.ts`, `icon-pack.ts`, `tar.ts`, `icon-export.ts`, `components/data-panel/icon-export-panel.dev.tsx`, `app/scripts/snapshot/icon-pack.ts`, `components/game-icon/game-icon.tsx` (`iconVariantFor` in `lib/icons.ts`) | unchanged icons are not decoded again; the icon pack: export (dev server), checks, import by the generator (section 10); the size of icon file per box |
| diff | `app/src/lib/data-diff.ts`, `blob-source.ts`, `diff.worker.ts`, `run-diff.ts`, `components/data-panel/diff-panel.tsx` | the changes between two data versions on the data page (section 9) |
| tests | `app/tests/snapshot.test.ts`, `app/tests/incremental.test.ts`, `app/tests/icon-pack.test.ts` (fixtures: `game-fixtures.ts`, `npk-fixtures.ts`) | rule, schema, files, generator, roundtrip, simulation, icons; incremental = full, fallbacks, fingerprint, diff; icon pack, lazy icons, icon reuse |
| deploy | `.github/workflows/deploy.yml` | checks out `data-snapshot` to `snapshot/` before the build |

The blobs of the snapshot are the same bytes as in IndexedDB (bindict blobs, `.pyc` of the modules,
PNG icons; the WebP files are extra copies for the page). `data.ts` reads both through one backend (`DataBackend` in `data-source.ts`), so the
calculator, its worker, the knowledge base (`KB_SOURCE` = `lib/kb/source-app.ts`), the icons and
the table browser need no change for the snapshot.

## 3. Format

The snapshot folder (the root of the branch `data-snapshot`):

| File | Content |
|---|---|
| `manifest.json` | `format`, `schema`, `compression` (`zstd`), `extractSchema` (`EXTRACT_SCHEMA` of `extract.ts`), `id` (hash of the content), `createdAt`, `game` (svn, package type, content fingerprint), `langs`, `counts`, `extracted`, `validation` (warnings), the files below with SHA-256 and sizes |
| `index-<hash>.json.zst` | per pack: `[key, offset, length, hash]`; `hash` = first 16 hex digits of the SHA-256 of the blob |
| `sources-<hash>.json.zst` | the source entries with their NPK checksums, the dictionaries, the reached buffs (section 8) |
| `<pack>-<hash>.bin.zst` | the blobs of a pack, one after the other (zstd level 19, one frame, no dictionary) |
| `icons-<hash>.json.zst` | the icon index: per icon key `[key, png, bytes, webp, thumb]` (content hashes: first 16 hex digits of the SHA-256 of the PNG, of its full-size WebP and of its small WebP; `""`: no such file); in the manifest as `icons` with `count`, `files`, `bytes` (the PNG files), `webp` (`files`, `bytes`, `thumbs`, `thumbBytes`), `from` (`archives` or `pack`) and `pack` (file name) |
| `icons/<hash>.webp` | the icons that the page shows: WebP, quality 85, the full size, and for icons larger than 96 px (`ICON_THUMB_PX`) a copy that fits into 96 × 96; a WebP that is not smaller than the file it replaces is left out (the page takes the next one) |
| `icons/<hash>.png` | one file per icon, PNG, not packed (PNG is compressed); equal icons share one file; the incremental reading reuses it, the page only as the last fallback |
| `README.md` | a short note (not copied into the site) |

Packs by reader (`scripts/snapshot/packs.ts`, schema 7). `selectKeys` (`traceReads`) records who reads each
key: `calc` (the calculator's loaders, the same in its worker), per kind of the knowledge base `list:<kind>`
(the list without the filters that read other kinds), `pending:<kind>` (those filters), `entity:<kind>` (its
entity pages), `counts` (the start page), `search` and `articles` (the placeholders of the KB texts). Each
reader runs on a new resolver, so it records every key it needs; a reader of a Python module also reads the
reference modules (`pyref/`). Then:

1. `texts-<lang>`: the game texts of a language, one JSON object `{text key: text}`: the merged translation
   tables (`translate_data_<lang>` and `_vN`), reduced to the texts that the kept data uses (the translator needs
   all of them at once).
2. A key of 1 MB (`BIG_KEY`) or more gets a pack of its own, named after it: `item-data`, `forge-data`,
   `buff-data`, `buff-level-data`, `base-npc-data`, `gift-input-data-client`.
3. The other keys by their set of readers: the same set, one pack. One reader: its name (`calc`, `entity-item`);
   several: `shared-<hash of the set>`. Keys that no page reads at once (trees and behaviours that only the
   simulation reaches, literal keys of the source): `rest-<group>` by prefix (`packOf`: `tree`, `behavior`,
   `module`, …).
4. Packs smaller than 64 kB unpacked (`SMALL_PACK`) go into one pack `small`.

The index says where each key is, so the plan is only about speed: an app that reads other keys than the trace
still works (it loads more packs). After a change of what the app reads, the next `snapshot:update` cuts the
packs again; no schema change is needed for that. Icons are no pack (schema 2): one file per icon and size, so
that a page loads only the icons it shows (section 6). The file names carry the hash, so the files never
change; the same game files and the same app give the same files and the same `id` (`createdAt` stays) with
the same zstd and libwebp (the ones of Node and of `sharp`).

What is kept (`select.ts`), only what the app reads:

1. a trace: `loadGameContext` (the calculator and its worker), every list and entity page of the KB
   in English and German, every placeholder of the KB texts (`kb:check`);
2. keys written literally in `app/src` (`"data/suit_data"`, `table("item_data")`), except
   `validate.ts`, which only names tables, and `enemies.ts`, which names the tables of the enemy
   catalog (the app reads only the catalog);
3. `module/`, `pyref/`, `behavior/` completely;
4. logic trees: the closure over buff ids (the trees that were read; the trees of every buff whose
   id is a number in a kept table or tree, without the catalogs `item_data`, `buff_data`,
   `buff_level_data`); this covers what the simulation reaches at run time;
5. texts: every string of the kept data and every text the trace looked up.

**Derived items** (schema 4): the extraction makes items that are no file of the game, from several
tables: `derived/enemies`, the enemy catalog (`app/src/lib/enemies.ts`, JSON; see research.md,
"Enemies"). The app reads it instead of the enemy tables (the HP rows of `combat_property_inner_*`
are 116,000 rows), so the snapshot keeps the catalog (538 KB, 64 KB gzip) and not the tables. Its
numbers are no reason to keep a tree (`decodeForScan` skips `derived/`). The sources file lists the
keys a derived item was made of in `derived` (as `texts/<lang>`). Game version 2464723 with schema 4:
the pack `data` has 46 keys, 6.88 MB (2 keys and 0.07 MB more: the catalog and the codex table of the
enemy icons). The knowledge base pages of the enemies add the codex texts
(`client/book_collect_model_data`) and the dungeon affixes of the article (`combat_affix_data`, whose buff
ids bring about 160 trees): 7,262 keys, 33.87 MB in all (0.5 MB more).

`game.fingerprint` of the manifest is the content fingerprint of the game files (section 8) without
the part of the resource archives, plus `|icons:<count>:<hash>` of the icon entries (path, `crc`,
size of every `.pvr` and `.pvr.meta`). `counts.resArchives` is the number of archives the icons come
from. So a snapshot made from an icon pack and one made from the resource archives have the same
fingerprint, counts and `id`; the snapshot is not bound to the archives that were at hand.
`sources-*.json.zst` lists no resource archive under `files`: the icon entries name their archives.

The generator validates the full extraction with `validate.ts` (critical problems: no snapshot), then
reads the written snapshot back with `SnapshotData` and compares: every blob, icon and text, the game
context of the calculator and every KB page in both languages. A difference stops it.

Sizes of game version 2464723 with schema 7 (zstd / unpacked; `npm run snapshot:build` prints the table and,
per pack, its readers):

| Pack | Keys | MB | Read by |
|---|---|---|---|
| item-data | 1 | 2.58 / 11.70 | the calculator, most lists and entity pages |
| shared-… (15 packs) | 4,160 | 3.97 / 13.59 | several pages each (the largest: 3,399 trees, 1.74 / 5.89) |
| calc | 1,753 | 1.45 / 5.16 | the calculator only |
| texts-de, texts-en | 1 each | 1.27 / 7.13, 1.10 / 5.65 | the translator of the language |
| rest-tree, rest-behavior, rest-module | 1,427, 1,281, 6 | 2.20 / 8.11 | no page at once (the simulation) |
| the 5 other large keys | 1 each | 2.17 / 7.05 | their pages |
| entity-item, small | 7, 15 | 0.67 / 1.68 | the item pages; nearly every page |
| index, sources | | 0.63 / 4.21 | every page (index), the incremental reading (sources) |
| total without icons | 8,655 keys and 2 text packs | 16.0 / 64.3 | |
| icons | 1,511 | PNG 25.13, WebP 8.62, small copies 3.08 | 1,509 PNG files, 1,505 WebP, 1,174 small copies |

Before (schema 6, gzip, packs by prefix): 22.2 / 64.3 MB without icons; the page showed the PNG files.

What a page loads, cold, with the production build (local server like GitHub Pages; schema 6 → 7; wire bytes of
the snapshot files without the icons, then the icons):

| Page | Snapshot files | Icons |
|---|---|---|
| calculator (a build) | 19.2 → 10.3 MB (data, client, texts-en, module, buff, tree, behavior → 24 packs); with the precomputed game context 0.94 MB (below) | 1.17 → 0.31 MB (119) |
| KB weapons | 17.2 → 7.3 MB | 2.05 → 0.17 MB (99) |
| KB items | 8.9 → 3.8 MB (item-data, texts-en) | – |
| KB mods | 8.9 → 1.8 MB | 0.10 → 0.02 MB (26) |
| KB weapon page (Kukri) | 17.3 → 8.6 MB | 10 → 5 kB |
| data page | 177 → 156 kB (manifest, index) | – |

The list pages of the knowledge base load no pack with the build's own snapshot: the build makes their
lists from it (docs/knowledge-base.md, "Precomputed lists"). The calculator neither: the build makes its game
context from the snapshot (`scripts/calc/site-calc.ts`, files `calc-context-*.json.zst` next to the
snapshot; [development guide, "Main thread and worker"](development.md#main-thread-and-worker)), and the
calculator with a build loads 10.3 → 0.94 MB of snapshot files (the pack 416 kB, the texts 177 kB, the trees
of the build in 10 chunks of about 13 kB, the manifest and the index). The packs `calc`, `buff-data`,
`buff-level-data` … stay in the snapshot: own data is read incrementally from them, and a calculator with
other data than the build's snapshot makes its pack from the tables. These files are made by the build,
not stored on the branch `data-snapshot` (like the lists: they depend on the app's code); a new snapshot
needs no step for them. Schema 7 without → with them: weapons 7.8 →
0.77 MB in all (ready 0.90 → 0.25 s), items 4.2 → 1.0 MB (0.70 → 0.29 s).

The full extraction is 163 MB in IndexedDB.

## 4. Workflow: a new game version

1. Copy the game files to `gamefiles/` (docs/development.md, "Python tools"): `script.npk`, `Documents/script.npk`,
   `Documents/patch.npk`, `ONCE_HUMAN.exe`, `package__npk__version__bin`, and for the icons an icon
   pack `oh-icons-<svn>.tar` of the same game version (section 10; until it exists: `--older-icons`) or the resource archives
   `res_normal_pack_N.npk` / `res_global-normal_pack_N.npk` (15.8 GB for the 48 archives with icons;
   they win over a pack). Without both the snapshot has no icons; that is no error. Or pass the
   game folder: `--game <folder>`.
2. In `app/`: `npm run snapshot:update`. It makes the worktree `snapshot/` of the branch
   `data-snapshot` when it is missing, builds the snapshot into it, prints the sizes, and commits
   "Snapshot: game version <svn> <package type>" (a rebuild of the same version: "… (rebuilt for app
   <commit>)"). No change: no commit.
3. Check: `cd app && BASE_PATH=/once-human-tools/ npm run build` (the log says
   `[snapshot] <id> (schema N) from … -> …/snapshot`), and the browser check (docs/development.md).
4. Only when a person says so: `npm run snapshot:update -- --push`, then run the deploy workflow
   (Actions → "Deploy to GitHub Pages" → Run workflow; a push to `data-snapshot` does not start it).

`npm run snapshot:build [-- --game <folder>] [-- --out <folder>]` only writes the folder (no git).

## 5. How a build finds the snapshot

- `SNAPSHOT_DIR` (absolute path) if set, else `../snapshot` next to `app/` (the worktree). Both the
  generator and `vite.config.ts` use this rule; the game folder is `SNAPSHOT_GAME_DIR` or `--game`,
  else `../gamefiles`.
- On the agent host the real worktree of `data-snapshot` is `work/snapshot` (next to `repo/`, the
  worktrees of the agents and `gamefiles/`, outside the git repository); `repo/snapshot` and
  `gamefiles/` in the other worktrees are symlinks to `work/snapshot` and `work/gamefiles`.
  `snapshot:update` follows such a symlink (it compares the real paths of the folder and of
  `git rev-parse --show-toplevel`, `scripts/snapshot/worktree.ts`); `SNAPSHOT_DIR` is no longer
  needed for it.
- A build in another worktree (a preview of `HEAD`) without a `snapshot` link MUST set
  `SNAPSHOT_DIR` to the snapshot worktree, for example
  `SNAPSHOT_DIR=/workspace/projekte/once-human-tools/work/snapshot`; its own `../snapshot` does not
  exist then.
- The client build copies `manifest.json` and the files it lists (with the icon files of the icon
  index, `site-files.ts`) to `dist/<base>/snapshot/`, and sets
  `__OH_SNAPSHOT__` to the id ("" without a snapshot: the app does not ask for a manifest) and
  `__OH_SNAPSHOT_GAME__` to the game version and date of the manifest (`lib/snapshot-info.ts`: the
  landing page shows them without a request). A missing
  folder, a broken manifest or a missing file: a line in the log, a site without a snapshot.
- The dev server serves the same files at `<base>snapshot/` (PNG as `image/png`, WebP as `image/webp`); it reads the file
  list again when `manifest.json` changes, so a new snapshot needs no restart.
- CI: `deploy.yml` looks for the branch (`git ls-remote`) and checks it out to `snapshot/`.

## 6. Runtime

- `loadSnapshotState()` reads `manifest.json` once (`cache: "no-cache"`): `none` (404 or a build
  without one), `incompatible` (another `schema` or `format`), `error` (network), `ok`.
- `SnapshotData` loads the index on the first access and a pack only when one of its blobs is read;
  each file is checked (size, SHA-256 when `crypto.subtle` exists, unpacked size) and unpacked with
  `zstd.wasm` (`zstdUnpack`: the module is compiled once per page or worker, each file gets a new
  instance, so the decoder's memory goes with the file; Node: `nodeUnpack` of `verify.ts`, the same
  wasm). Each unpacking is a user timing `snapshot unpack <file>` (DevTools, Performance). The calculator
  and its workers read no pack with the build's own snapshot: they load the precomputed game context
  that the build made from it (below); with other data they read the packs through `makeCalcPack`. The packs stay in memory for the
  life of the page or worker. There is no copy in IndexedDB: the files never change (hash in the name).
  GitHub Pages sends them with `max-age=600` (an ETag after that, and new ETags after each deploy), so the
  HTTP cache alone keeps them only 10 minutes; the service worker of the site keeps the files with a hash
  in the name (packs, indexes, icons) in the Cache API (cache first, also offline and after a new deploy;
  see [development guide, "Service worker and caching"](development.md#service-worker-and-caching)). Typical loads: the table above;
  the data page only the manifest and the index; not `texts-de` on an English page, and no icon until an
  icon is shown.
- Icons: the first icon loads the icon index (about 50 kB); `iconUrl(name, variant)` (data.ts) then gives
  the URL of the icon file (`SnapshotData.iconUrls`), and the `<img>` loads it. `GameIcon` asks only when it
  becomes visible, so a page loads only the icons it shows. It takes the size its box needs
  (`iconVariantFor`: the longest side of the box × `devicePixelRatio` × the zoom of the tinted mod icons;
  up to 96 px the small copy `thumb`, else the full size `full`); a variant that the index lacks falls back
  (`thumb` → `full` → `png`, `iconVariantFile`), and an `<img>` whose file does not load asks for the next
  one. Own data has only the PNG (an object URL, whatever the variant). The KB weapon list loads 99 small
  copies (172 kB instead of 2 MB of PNG), the weapon page the full size. `getIcons` (PNG bytes, checked:
  size and hash) is for the incremental reading and the tests. Why one file per icon and not packs per
  folder: a list shows icons from several folders, and a folder pack (the weapon pictures alone are several
  MB) would load far more than a list of 50 icons needs; with HTTP/2 the many small requests are cheap.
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
older and newer, format, compression), `packOf`, `planPacks` (a large key alone, one pack per set of readers,
the rest by prefix, the small pack), `snapshotFiles` (no folder, broken manifest, missing file). With
`gamefiles/`: the generator (validation, manifest against its files, zstd, size limit), the roundtrip with
the browser's reader and `zstd.wasm` (blobs, texts of weapons in both languages, meta data), the sources,
the packs per page (the calculator, the weapon, item and mod lists and the data page load no pack with a key
they do not read, except `small`; no `texts-de`, no `rest-*`), three builds simulated with both (the same
result without the time fields), the same files from a second run, and the icons with a resource archive made
from `gamefiles/oh-icons.tar`. The generator's check (`verify.ts`) also opens every WebP file: the full size
has the size of the PNG, the small copy a longest side of 96 px. The build without a snapshot:
`SNAPSHOT_DIR=/nonexistent BASE_PATH=/once-human-tools/ npm run build`.

`app/tests/icon-pack.test.ts` (about 60 s; with `gamefiles/oh-icons.tar`): tar and PNG checks, the
icon pack (make, read, damaged, other game version), the icon cache, and with the game files (also the URLs
of the icon variants and their fallback):
export -> import gives the same bytes; the generator gives the same snapshot (`id`, files,
fingerprint, counts) from a pack (with other deflate bytes, as the browser makes them) as from the
resource archive; a pack of another game version or a damaged one stops it; resource archives win;
missing icons are only reported; the icons of the snapshot load one by one (index, then only the
asked files; URLs without a read); a full game folder reads such a snapshot incrementally without
decoding an icon; a changed icon is decoded again, the others come from the own data.

`app/tests/snapshot-worktree.test.ts`: the worktree check with a symlink (temporary git repository).
`app/tests/icon-tables.test.ts`: a synthetic `script.npk` with a keyword table that the snapshot lacks;
`unpackIconTables` unpacks it and its icons are wanted.

`app/tests/incremental.test.ts` (about 90 s): incremental = full for the same files, an older state
(snapshot of `script.npk` only) and a newer one, and a changed patch archive (`game-fixtures.ts`:
the Kukri's Attack at tier 5 changed from 1,183 to 1,200 in place, a tree replaced by one that
reaches trees outside the snapshot, a new tree); the fallbacks; the content fingerprint; the diff
("Kukri · Attack (Tier 5 · ★1) 1,183 → 1,200", no difference for the same data, texts old/new).
In the browser: `window.__ohRun(files, undefined, force, full)` on the data page with `?devtest`
(`full`: the full extraction).

## 8. Incremental reading of the own game files

With a usable snapshot the data page reads the visitor's game files incrementally
(`extractIncremental`, called by `extract.worker.ts`; the progress shows the step "Compare" instead
of "Dictionary"):

1. Read the indexes of the three archives (`pickEntries`, the same as `extract`): the winning entry
   of every wanted path (`Documents/patch.npk` over `Documents/script.npk` over `script.npk`).
2. Compare each winner with the snapshot's source entry of the same path (`sources-*.json.zst`):
   the same `crc` and size: same; else changed; no source entry: added; a source entry without a
   winner: removed. `crc` is the checksum of the unpacked data in the NPK index: the same content
   has the same value in every archive, other content another one (checked on 1,474 identical and
   837 changed entries), so the comparison needs no unpacking. A path that now wins in another
   archive is compared by its content, not by its archive.
3. Same entries: their keys come from the snapshot (the same bytes). Changed and added entries are
   unpacked, also the ones the snapshot does not hold.
4. The trees that the changed data reaches: `closeTrees` (`tree-closure.ts`, the same code as the
   generator) starts at the changed entries that the snapshot keeps (what the app reads) and at the
   buffs that the snapshot's closure reached (`reachedBuffs`: a buff that gets another tree);
   trees that are not in the result are unpacked.
5. Texts: no change at all: the snapshot's merged texts (`texts/<lang>`); else all translation
   tables of the languages are unpacked (the snapshot has only the texts it uses, they cannot be
   merged with a changed file).
6. Icons (with resource archives): the located icons whose `.pvr` and `.pvr.meta` entries have the
   same path, `crc` and size as before are not decoded again (`icon-cache.ts`): first the active
   own version (its stored icon sources, IndexedDB), then the snapshot (its sources, its icon
   files); the rest is decoded (PVR -> PNG, the expensive part). The same reuse runs in a full
   reading that the app chose (a fallback), not after "Read everything again".
7. The enemy catalog (`derived/enemies`): the snapshot's when none of the keys it was made of
   (`inputs` of the catalog: its tables, the body part files `data/unit_triggers/…`, the trees of the
   init buffs) changed, was added or removed and no new key has a prefix it reads; else it is made
   again, and the tables it needs are unpacked (they are then part of the own data).
8. Validation as before (`validateExtract`); `gameTables` (the tables of the game files) replaces
   the stored count for the check against the active version.

The result is the own data: the keys of the snapshot plus every changed or new entry, the reached
trees and the texts. The calculator and the knowledge base get the same data as from a full
extraction (`tests/incremental.test.ts`: every KB list and entity page in both languages, the game
context, 871 mods and a build with weapon switches simulated, for the same files, an older and a
newer state, and a changed patch archive). The table browser shows the tables of this data (the
ones the app reads and the changed ones); "Read everything again" (data page) extracts fully.
`meta.mode` is `"incremental"` or `"full"`; `meta.incremental` has the counts and the first 200
changed, added and removed paths; `meta.fallback` says why a full reading happened.

Fallback to the full extraction (`FallbackReason`): `exe` (the dictionaries at the recorded offsets
of `ONCE_HUMAN.exe` have another SHA-256, or no `crypto.subtle`), `extract-schema` (another
`EXTRACT_SCHEMA` or other languages), `no-sources` (a snapshot of an older generator),
`snapshot-error` (the snapshot cannot be loaded), `no-crc`, any other error, and the button "Read
everything again" (`asked`).

**Content fingerprint.** `contentFingerprint` (extract.ts) hashes `EXTRACT_SCHEMA`, the languages,
the version file and, per wanted key, `crc` and size of the winning entry (the indexes, about
10 MB, 0.15 s); the resource archives still count by number, size and date. `updateAction`
(versions.ts) compares it as before: copied or touched files give "current", any changed entry or a
new `EXTRACT_SCHEMA` reads again. Versions stored by an older app have the old fingerprint and are
read again once.

**Times** (browser, local game files from a local server, Chromium; the snapshot already in the HTTP
cache): full reading 5.2–5.4 s; incremental, no change 1.7–1.9 s; incremental with 2 changed and
1 new entry 2.7–2.9 s (the translation tables are unpacked and validated); the check "current"
0.16 s. With the 250 icons of the synthetic resource archive (production build): incremental, icons
from the snapshot 2.05 s, from the own data 1.94 s, without resource archives 1.72 s; "Read
everything again" (every icon decoded) 6.7 s. In the dev server the first reading with a snapshot
without icons (250 icons decoded) took 3.56 s, the next one (icons from the own data) 2.03 s. In Node
the 250 icons take about 1.3 s to decode, so 965 icons take about 5–6 s; their reuse about 0.3 s.

Tables that name icons (`ICON_TABLES` in `extract.ts`: weapons, mods, armor, hides, cradle, deviations,
calibration, food, buffs, keywords, and the ammunition: `equip_data` and the four tables of the ammo
slot, see research.md "Ammunition") are the exception: `unpackIconTables` unpacks them from the game
files when the snapshot does not hold them (a snapshot made before the app read the table), so their
icons are wanted. Before this fix an incremental reading from such a snapshot did not know the
keyword table, did not want its 9 icons, and the exported icon pack lacked them (the pack says
`iconsWanted` 1,183 instead of 1,192).

Stumbling blocks: a game update almost always changes a translation file, so the texts are
unpacked in nearly every real update; a new table that the app starts to read is no reason to keep
it in an incremental reading (the app does not know it yet): increase `SNAPSHOT_SCHEMA` and build
the snapshot again; the `crc` algorithm is unknown (only index values are compared); a new
executable moves the dictionaries (fallback); reading the indexes of the 500+ resource archives
stays a cost of the icons (decoding is skipped for unchanged icons).

## 9. Diff on the data page

The section "Changes" of the data page compares two data versions: the snapshot and the own data
when both exist, else the previous and the active own version (`diffPair`, the older one first;
the same game version: the snapshot first). "Compare" runs `computeDiff` in `diff.worker.ts` (about
6 s in the browser) and keeps the last result per language in IndexedDB (`kv` key `diff:<lang>`).

- Per kind of the knowledge base: the new, changed and removed entities (`KbResolver` on both
  versions, `blob-source.ts` reads the snapshot and any IndexedDB slot). An entity with the same
  record (JSON with maps) and no changed text key is the same.
- Per changed entity: every field at the default variant and every cell of its tables (e.g. each
  tier), formatted by the registry (`KbResolver.value`), with the source; the game texts
  (`KbResolver.text`, plain) as old and new; the name and a link to its KB page.
- Game texts of the language: changed, new and removed keys (the snapshot holds only the texts it
  uses: its missing keys are no removal, and own keys it lacks are not counted as new); at most
  400 are listed.
- UI: overview table (click: filter), search, area and change filters, 50 entities per page,
  details per entity. Values are turquoise (`DATA_REF_CLASS`) with the source as a tooltip, the old
  one struck through; the status badges keep their own colours. Texts: assets `diff` and `data`.

## 10. Icons from the browser (icon pack)

The 51 resource archives with icons are more than 15.8 GB (the 48 archives of the icons before the
buff icons: 15.8 GB). Instead of copying them, the person reads the game folder in the browser once,
and the data page of the **dev server** exports the icons as one file of about 15 MB. The generator takes that file. Prerequisite: the dev server (`npm run dev`, mode
`ssr`); the production build and GitHub Pages have no export (section "Advanced" and its code are
only in the dev server: `icon-export-panel.dev.tsx`, a stub in a build, see `devOnly` in
`vite.config.ts`).

Workflow for an agent (the steps in the browser are the person's):

1. The person opens the data page of the dev server and reads the game folder with its resource
   archives ("Read my own game data"; Chrome or Edge: the folder picker). The section "Icons" shows
   "1,184 of 1,192" or so (before the buff icons: "965 of 973"). Icons stored by an older app have no
   archive entries, and own data read by an app without the buff icons lacks them: then "Read
   everything again" (a full reading; the own data of an app without the keyword table
   `client/effect_keyword_tab_config_data` lacks the 9 keyword icons; the incremental reading now
   unpacks the tables that name icons itself, but stored own data is only read again on request).
2. In "Advanced (dev server only)": "Export icon pack". The browser saves `oh-icons-<svn>.tar`.
3. Put the file into `gamefiles/` next to `script.npk` (the same game version). On a host with
   SELinux give it the label of the other game files:
   `sudo chcon --reference=script.npk gamefiles/oh-icons-<svn>.tar`.
4. In `app/`: `npm run snapshot:update` (section 4). The log says
   `icons from oh-icons-<svn>.tar: N of M wanted icons`, then the wanted icons that the pack lacks
   (the game lacks 8 of them: a report, no error), and the size row `icons`. An older pack (without
   the buff, keyword and element icons) still works: the generator lists the 219 icons it lacks, and
   the app shows its glyphs for them.

**After a game update, before a new export** (`--older-icons`): without an icon pack of the game version,
the generator stops. `npm run snapshot:update -- --older-icons` (also `snapshot:build`, option
`olderIcons` of `buildSnapshot`) takes the newest pack of an older game version instead, never a newer
one. The log says which version stands in; the manifest has `icons.svn` (the game version of the icons),
the commit body and `README.md` say it too. What it costs: the icons of new items are missing (the log
lists them), and an icon that the update changed keeps its old picture until the person exports a new
pack. The `.pvr` entries of the old pack go into the sources, so an incremental reading of a visitor's
own game folder decodes every icon whose entry changed again (section 8). Game version 2491297: the
pack `oh-icons-2464723.tar` stood in (1,511 icons; the file was rebuilt from the PNG files and sources of
the snapshot of 2464723, commit `38d7f70` of `data-snapshot`, after it had been overwritten by an older
export of 1,175 icons).

**After a change of the wanted icons** (new names or folders in `icons.ts`, e.g. the buff, keyword
and element icons): the snapshot's icons come only from a new export.

1. The person starts the dev server of the new app, opens the data page, reads the game folder with
   its resource archives and clicks "Read everything again" (a full reading).
2. "Export icon pack" (Advanced): `oh-icons-<svn>.tar`.
3. The file goes to `gamefiles/` (it replaces the older pack of the same version), then
   `sudo chcon --reference=script.npk gamefiles/oh-icons-<svn>.tar`.
4. The agent runs `npm run snapshot:update` in `app/`: the log line `icons from …: N of M wanted
   icons` must show the new icons (1,184 of 1,192 for game version 2464723).

**The enemy icons** (codex, `boss_icon_*.png` in `ui/dynamic_texpack/book_ui/boss_head/`, from
`book_collect_model_unit_2_no_data`): 210 more wanted icons (1,402 instead of 1,192 for game version
2464723, 129 enemies have one). The pack `oh-icons-2464723.tar` lacks them: the generator lists them,
the app shows the first letters of the enemy's name. They come with a new export (the steps above).

**The icons of the mod collection** (the quick add view of the inventory; research.md, "Mod
collection and quick add"): the big icons of the core effects (`mod_entry_data` `icon_path`, 91
names) and the 7 tile backgrounds by rarity (`MOD_RARITY_BACKGROUNDS`): 98 more wanted icons (1,519
instead of 1,421 for game version 2464723). The pack `oh-icons-2464723.tar` (1,413 icons) lacks them:
the generator lists them, and a group of the view shows its name without the picture. They come with
a new export (the steps above; expected: 1,511 of 1,519). The view also reads three sort tables and a
tab table (`loadModCollection` in `mod-collection.ts`); they are optional (the same arrangement is
derived from the mods), the key selection keeps them from the next `snapshot:update` on, and no
schema changes.

The buff icons needed no `SNAPSHOT_SCHEMA` and no `EXTRACT_SCHEMA` change: the pack layout and the
blobs are the same, and every new icon is optional (a missing one shows the glyph or placeholder).
The replay also reads the client table `client/effect_keyword_tab_config_data` (the keyword icons);
the key selection keeps it from then on (a literal key in `replay-calc.ts`), a snapshot of an older
app lacks it, and the keyword tiles then have only the icons of the buff column.

The pack (`icon-pack.ts`): an uncompressed tar (PNG is compressed already; `tar.ts`, no library)
with `manifest.json` first: `format` `once-human-tools/icon-pack`, `version`, `createdAt`, `app`
(build, `EXTRACT_SCHEMA`), `game` (svn, package type, content fingerprint of the own data),
`counts`, `archives`, and per icon `key`, `file` (`icons/<name>.png`), `bytes`, `sha256`, `pvr` and
`meta` (archive, path, `crc`, size, zsize, flags of the NPK index entries). The stored own data keeps
these entries for this (IndexedDB, record `sources` of the icons store).

What the generator checks (`scripts/snapshot/icon-pack.ts`), and stops with a clear message:
the game version of the pack = the one of `package__npk__version__bin` (several packs: the one of
this version; none: "no icon pack of game version …"); an `EXTRACT_SCHEMA` from `ICON_PACK_EXTRACT_MIN`
(3) to the app's (the icons and their sources are the same since 3; 4 added the enemy catalog); every file: present,
size, SHA-256, a valid PNG (signature, chunk CRCs, IHDR, IEND, inflated size, row filters).
Wanted icons (`collectIconNames`) that the pack lacks are listed, icons nobody wants are left out.
Resource archives in the game folder win; then the pack is not read (a log line). The PNGs are
decoded and encoded again by Node (`reencodePng`): the browser's deflate gives other bytes for
the same pixels, and the files must be the same as from the resource archives (test). From the PNGs
the generator makes the WebP files of the page (`iconWebps` in `build.ts`, `sharp`: quality 85, alpha
quality 90, effort 6; about 18 s for 1,509 icons); the pack itself stays PNG.

The incremental reading of a visitor with the full game folder: the same game version as the
snapshot ("same": the own data is used), the tables from the snapshot, and the icons whose entries
are the same come from the snapshot's icon files, without decoding (`tests/icon-pack.test.ts`).

What only the real game folder can check (here only `gamefiles/oh-icons.tar`, 250 of the wanted
icons cut out of the archives, in one synthetic archive with `crc` = CRC-32 of the stored bytes):
that the `crc` of the resource archives follows the content as in `script.npk`, so that unchanged
icons are found after a game update; the times with 965 icons and 519 archive indexes; the size of
the pack and of the snapshot's icons; that the 8 missing icons are the expected ones.

