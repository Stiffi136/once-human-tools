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

## 2. Overview

| Part | Path | What it does |
|---|---|---|
| format | `app/src/lib/snapshot-format.ts` | manifest, index, sources, packs, `SNAPSHOT_SCHEMA`, `checkManifest` |
| generator | `app/scripts/snapshot/build.ts` (`npm run snapshot:build`) | extract, validate, select, pack, write, read back and compare |
| key selection | `app/scripts/snapshot/select.ts` | what the app reads (section 3) |
| check | `app/scripts/snapshot/verify.ts` | the written snapshot read with the browser's reader = the extraction |
| update | `app/scripts/snapshot/update-cli.ts`, `worktree.ts` (`npm run snapshot:update`) | worktree (a symlink is followed), build, commit on `data-snapshot`, `--push` |
| site files | `app/scripts/snapshot/site-files.ts`, `app/vite.config.ts` | copy the snapshot to `<base>snapshot/`; dev server |
| runtime | `app/src/lib/snapshot.ts` | manifest, index and packs in the browser (lazy, page and workers) |
| choice | `app/src/lib/source-choice.ts` (pure), `app/src/lib/data-source.ts` | own data or snapshot; the backend of `data.ts` |
| UI | `components/data-panel/` (`source-view.ts`), `components/common/data-notice.tsx`, `calculator.tsx` | source, version, date, switch, notices |
| incremental reading | `app/src/lib/extract-incremental.ts`, `app/src/lib/tree-closure.ts` | own game files: only what differs from the snapshot is unpacked (section 8) |
| icons | `app/src/lib/icon-cache.ts`, `icon-pack.ts`, `tar.ts`, `icon-export.ts`, `components/data-panel/icon-export-panel.dev.tsx`, `app/scripts/snapshot/icon-pack.ts` | unchanged icons are not decoded again; the icon pack: export (dev server), checks, import by the generator (section 10) |
| diff | `app/src/lib/data-diff.ts`, `blob-source.ts`, `diff.worker.ts`, `run-diff.ts`, `components/data-panel/diff-panel.tsx` | the changes between two data versions on the data page (section 9) |
| tests | `app/tests/snapshot.test.ts`, `app/tests/incremental.test.ts`, `app/tests/icon-pack.test.ts` (fixtures: `game-fixtures.ts`, `npk-fixtures.ts`) | rule, schema, files, generator, roundtrip, simulation, icons; incremental = full, fallbacks, fingerprint, diff; icon pack, lazy icons, icon reuse |
| deploy | `.github/workflows/deploy.yml` | checks out `data-snapshot` to `snapshot/` before the build |

The blobs of the snapshot are the same bytes as in IndexedDB (bindict blobs, `.pyc` of the modules,
PNG icons). `data.ts` reads both through one backend (`DataBackend` in `data-source.ts`), so the
calculator, its worker, the knowledge base (`KB_SOURCE` = `lib/kb/source-app.ts`), the icons and
the table browser need no change for the snapshot.

## 3. Format

The snapshot folder (the root of the branch `data-snapshot`):

| File | Content |
|---|---|
| `manifest.json` | `format`, `schema`, `extractSchema` (`EXTRACT_SCHEMA` of `extract.ts`), `id` (hash of the content), `createdAt`, `game` (svn, package type, content fingerprint), `langs`, `counts`, `extracted`, `validation` (warnings), the files below with SHA-256 and sizes |
| `index-<hash>.json.gz` | per pack: `[key, offset, length, hash]`; `hash` = first 16 hex digits of the SHA-256 of the blob |
| `sources-<hash>.json.gz` | the source entries with their NPK checksums, the dictionaries, the reached buffs (section 8) |
| `<pack>-<hash>.bin.gz` | the blobs of a pack, one after the other (gzip) |
| `icons-<hash>.json.gz` | the icon index: per icon key `[key, hash, bytes]` (`hash` = first 16 hex digits of the SHA-256 of the PNG); in the manifest as `icons` with `count`, `files`, `bytes`, `from` (`archives` or `pack`) and `pack` (file name) |
| `icons/<hash>.png` | one file per icon, PNG, not gzipped (PNG is compressed); equal icons share one file |
| `README.md` | a short note (not copied into the site) |

Packs by key prefix (`packOf`): `data` (also `data/unit_data/…` and the derived items `derived/…`), `client`, `buff`, `tree`, `behavior`,
`module` (`module/` and `pyref/`), `texts-en`, `texts-de`. Icons are no pack (schema 2): one file per
icon, so that a page loads only the icons it shows (section 6). A pack `texts-<lang>` holds one JSON
object `{text key: text}`: the merged translation tables (`translate_data_<lang>` and `_vN`), reduced
to the texts that the kept data uses. The file names carry the hash, so the files never change; the
same game files and the same app give the same files and the same `id` (`createdAt` stays).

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
`sources-*.json.gz` lists no resource archive under `files`: the icon entries name their archives.

The generator validates the full extraction with `validate.ts` (critical problems: no snapshot), then
reads the written snapshot back with `SnapshotData` and compares: every blob, icon and text, the game
context of the calculator and every KB page in both languages. A difference stops it.

Sizes of game version 2464723 (no icons yet), compressed / unpacked:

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

The full extraction is 163 MB in IndexedDB. The icons add about 965 files of 3–40 KB (median
16 KB), 14.8 MB (the pack of game version 2464723), and the 219 buff, keyword and element icons
about 0.4 MB more (most of them 64x64 px, 1–2 KB each; estimate from their PVR sizes in the index
collection).

## 4. Workflow: a new game version

1. Copy the game files to `gamefiles/` (docs/development.md, "Python tools"): `script.npk`, `Documents/script.npk`,
   `Documents/patch.npk`, `ONCE_HUMAN.exe`, `package__npk__version__bin`, and for the icons an icon
   pack `oh-icons-<svn>.tar` of the same game version (section 10) or the resource archives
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
- The dev server serves the same files at `<base>snapshot/` (PNG as `image/png`); it reads the file
  list again when `manifest.json` changes, so a new snapshot needs no restart.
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
- Icons: the first icon loads the icon index (about 30 KB); `iconUrl` (data.ts) then gives the URL of
  the icon file (`SnapshotData.iconUrls`), and the `<img>` loads it. `GameIcon` asks only when it
  becomes visible, so a page loads only the icons it shows (the start page of the calculator: none;
  the weapon list: one request per shown icon, in parallel, 3–40 KB each, cached by name).
  `getIcons` (bytes, checked: size and hash) is for the incremental reading and the tests. Why one
  file per icon and not packs per folder: a list shows icons from several folders, and a folder
  pack (the weapon pictures alone are several MB) would load far more than a list of 50 icons
  needs; with HTTP/2 the many small requests are cheap.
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

`app/tests/icon-pack.test.ts` (about 60 s; with `gamefiles/oh-icons.tar`): tar and PNG checks, the
icon pack (make, read, damaged, other game version), the icon cache, and with the game files:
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
2. Compare each winner with the snapshot's source entry of the same path (`sources-*.json.gz`):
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
the same pixels, and the files must be the same as from the resource archives (test).

The incremental reading of a visitor with the full game folder: the same game version as the
snapshot ("same": the own data is used), the tables from the snapshot, and the icons whose entries
are the same come from the snapshot's icon files, without decoding (`tests/icon-pack.test.ts`).

What only the real game folder can check (here only `gamefiles/oh-icons.tar`, 250 of the wanted
icons cut out of the archives, in one synthetic archive with `crc` = CRC-32 of the stored bytes):
that the `crc` of the resource archives follows the content as in `script.npk`, so that unchanged
icons are found after a game update; the times with 965 icons and 519 archive indexes; the size of
the pack and of the snapshot's icons; that the 8 missing icons are the expected ones.

