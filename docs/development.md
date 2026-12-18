# Development guide

How to build, test and extend Once Human Tools (the short overview is the [README](../README.md)).

Tools for [Once Human](https://www.oncehuman.game/) players: a damage calculator that
uses the real game data, a knowledge base, and a browser for the game tables.

The web app reads the game data from your own game installation, directly in your browser:
nothing is uploaded. When the game gets an update, the app reads the new data, so the tool stays
current without changes. A game update that the app cannot read completely does not break it: the
app keeps the last working version and says so
(see [Updates and fallback](data-format.md#8-updates-and-fallback)). Until a visitor reads
their own data, the site uses a built-in snapshot of the game data (the newer game version wins;
see [data snapshot](data-snapshot.md)). The repository's `main` branch holds no game data: the
snapshot lives on the orphan branch `data-snapshot`. With it, reading the own game data is quicker:
the app compares the archive indexes with the snapshot and unpacks only what changed ("Read
everything again" reads all), and the data page shows what changed between the snapshot and the
own data (values per weapon, mod, armor …, game texts old and new).

Fan project. Not affiliated with Starry Studio or NetEase.

## Repository layout

| Path | Content |
|---|---|
| `app/` | Web app (Qwik + TypeScript, static site for GitHub Pages) |
| `tools/` | Python reference tools: extract the game data to JSON |
| `wasm/` | Build of the zstd decoder (`zstd.wasm`) from the official zstd source |
| `docs/` | [Data format](data-format.md), [research notes](research.md), [knowledge base guide](knowledge-base.md), [data snapshot](data-snapshot.md), [share links](sharing.md), [in-game checks](in-game-checks.md) |
| `gamefiles/` | Local copy of game files for development (not in git) |
| `snapshot/` | Worktree of the branch `data-snapshot`: the game data snapshot of the site (not on `main`). May be a symlink to a worktree outside the repository (`../work/snapshot`); the tools follow it |

## Web app

### Commands and stack

Supported browsers: Chrome/Edge (the folder is remembered; updates are detected on the
next visit) and Firefox (choose the folder again after a game update).

Languages: English (default) and German. Game texts follow the app language.

```bash
cd app
npm install
npm run dev            # development server
npm run build          # static site in app/dist (BASE_PATH=/repo-name/ for GitHub Pages)
npm test               # unit tests (the data test needs gamefiles/, see [Python tools](#python-tools))
npm run i18n.extract   # update the translation files in app/i18n
npm run kb:check       # check the knowledge base texts (with gamefiles/json: against the game data)
npm run kb:find -- Kukri   # ids, fields and quote keys for knowledge base texts
npm run snapshot:build     # game data snapshot from gamefiles/ into ../snapshot ($SNAPSHOT_DIR)
npm run snapshot:update    # the same, committed on the branch data-snapshot (--push only when told)
                           # icons: gamefiles/oh-icons-<svn>.tar from the data page of the dev server
```

The build copies the snapshot from `$SNAPSHOT_DIR` (default `../snapshot`) to
`dist/<base>/snapshot/`; without one the site has no built-in data. A build in another worktree
sets `SNAPSHOT_DIR` to the snapshot worktree. The icons of the snapshot come from an icon pack: read
the game folder on the data page of the dev server, "Export icon pack" (section "Advanced", only in
the dev server), put the file into `gamefiles/`, run `npm run snapshot:update`. See
[data snapshot](data-snapshot.md), section 10.

Modules named `*.dev.ts(x)` exist only in the dev server (`devOnly` in `vite.config.ts`): a build
gets an empty stub instead, so their code is not in the bundle. Render them only behind
`import.meta.env.DEV`.

Stack: [Qwik](https://qwik.dev/) 1.x with the static site adapter, TypeScript,
[qwik-speak](https://github.com/robisim74/qwik-speak) for i18n, Tailwind CSS v4 and the
[Qwik UI](https://qwikui.com/) styled kit (shadcn-style components in
`app/src/components/ui`). The app is made for desktop screens (1024 px and wider): the game runs on a
desktop PC.

### Pages and routes

| Address | Page | Route file (`app/src/routes/[...lang]/`) |
|---|---|---|
| `/` | landing page: what the tools are, the ways into them | `index.tsx` (`components/landing/`) |
| `/calculator/` | damage calculator | `calculator/index.tsx` |
| `/kb/`, `/kb/<kind>/`, `/kb/<kind>/<slug>/` | knowledge base | `kb/` |
| `/data/` | game data: reading, versions, changes, table browser | `data/index.tsx` |

German has the same pages under `/de/` (`/de/calculator/` …); on GitHub Pages every address has the
base path (`BASE_PATH`, `/once-human-tools/`).

- **Links:** take the address of a page from `app/src/site-routes.ts` (`routes.home(lang)`,
  `routes.calculator(lang)`, `routes.kb(lang)`, `routes.data(lang)`; the pages inside the knowledge
  base: `components/kb/paths.ts`). Do not write a route as a string in a component. `langPath` of
  `speak-config.ts` gives the same page in another language.
- **The landing page stays small.** It is static text and loads no calculator code, no worker and no
  file of the data snapshot (27 requests, about 320 kB without compression and 95 kB with gzip; the largest
  script is the Qwik core with 53 kB; the calculator page loads megabytes). For this: its module and the layout
  import nothing of `components/calculator`, `components/kb`, `components/data-panel` or `lib/`
  (`tests/routes.test.ts` checks it); the game version of the built-in data is a constant of the
  build (`lib/snapshot-info.ts`), not a request; its links are plain `<a>` and the header links have
  `prefetch={false}` there, because a visible Qwik City `<Link>` loads the code of its page at once.
- **Shared builds with the old address.** The calculator was at `/` before. A link with the fragment
  of a shared build (`#b=…`, see [sharing](sharing.md)) that opens the landing page goes on to the calculator with the same
  fragment (`/#b=…` to `/calculator/#b=…`, also under `/de/`): a small script in the head of the
  landing page (`shareRedirectScript`), before the page is shown. Saved builds and the inventory are
  in `localStorage` of the origin and do not depend on the address.
- **Footer** (every page, `routes/layout.tsx`, texts in the asset `app`): fan project, "Early
  version", "Made with AI" (the short form of the notes in the [README](../README.md)) and links to
  the repository, the license and [in-game checks](in-game-checks.md).
- **Bundle size of every page:** the translation files are not in the client bundle (the pages have
  their texts inline; `speak-functions.ts` bundles them for the server and the dev server only), and
  `vite.config.ts` marks `specificity` and `css-tree` (dependencies of `@qwik-ui/utils` that the app
  does not use) as free of side effects, so they leave the bundle.

### Knowledge base

The knowledge base (`/kb/`) has a page for every weapon, mod, armor part, set, buff, item and more,
made in the browser from the visitor's game data (a start page, a search over names and articles, and
a list per kind), and articles. A list has a search, filters from the game data (weapons: type, rarity,
keyword, ammunition; mods: slot, variant, keyword, core effect; enemies: class, species, immunity
phase, weak spot …; several at once, with the count of each option), sortable columns (numbers by
size, the rarity in the game's order) and pages of 100 rows; the search, the filters, the sorting and
the page are in the query of the address (`/kb/weapon/?rarity=4&sort=attack&dir=desc`), so a link, a
reload and the language switch show the same list. The tables of an entity page sort by a click on a
column head too. Its texts are MDX files in `app/src/content/kb` (English and German) with
placeholders for values and quotes of the game texts; without game data the text and structure stay
readable. The start page shows the number of entities per kind without game data from the network: a
build counts them in the built-in snapshot (`scripts/kb/site-counts.ts`, about 3 s, in a child process of
`vite.config.ts` via `scripts/site-plugins.ts`) and puts them into the page as a constant
(`lib/kb/site-counts.ts`, like the game version in `snapshot-info.ts`). The page keeps them while the
data in use is that snapshot or own data of the same game files (fingerprint); with own data of another
game version it counts that data in idle moments (from IndexedDB, no download), with another snapshot
(an old page after a new deploy) it shows no numbers. The dev server has no constant and counts in the
page. Before: the start page loaded 17.8 MB of snapshot packs for the numbers. Writing texts and adding kinds: [knowledge base guide](knowledge-base.md) (written for
AI agents).

### Calculator

The calculator page goes from left to right: weapons, mods, armor (with the hide of each
part; one piece of Key Gear at a time, as in the game), cradle overrides, the combat deviation, food and drinks, the target and manual bonuses in the left column, the result in the right column (always in view).
Each gun (main and secondary weapon) has a calibration: the blueprint from the game data (its
style, an Attack roll and one sub-attribute, sliders in the range of the data, default the
maximum); it counts only for this gun, also with switches, and stays with the gun in the
inventory. Each gun also has its ammunition: the bullets of its caliber from the game data, the best one
by default (AP Ammo: Attack and Psi Intensity +15 %, one sum with the build's), a lower one to choose; it
belongs to the build, not to the inventory, and the optimizer keeps it
([ammunition](research.md#ammunition)). Food and drinks: one food and one drink effect (the Chef class: two of each), with a
switch "Use food" (see [research notes](research.md#calibrations) and
[food and drinks](research.md#food-and-drinks)).
The combat deviation (one at a time, as in the game) has a Skill Rating, traits and a switch "use": its
debuff on the target (Butterfly's Emissary: Weakspot DMG taken), the traits' buffs and its own hits
(from your Psi Intensity, an estimate) go into the result, the simulation and the comparison (see
[research notes](research.md#combat-deviations)). Its "Deviation Battle Skill" and
"Deviation Ultimate" (default keys E and X) are cards with the numbers of the rating and a switch
"use": the simulation casts them (cooldown with the Activity Rating 1–5, Deviant Power, busy
hands, hits, buff windows; automatic or chosen timing) and shows the casts in the result.
The weapon section has three tabs: the main weapon, a secondary weapon (any gun, with its own
weapon mod) and a melee weapon, each with a switch "use". With them the simulation switches
weapons, automatically with the best plan it finds or with the user's plan (for example: mark the
target with AWS.338 - Bullseye, back to the main weapon; Fortress Warfare with the Long Axe before
the fight), and shows the damage by weapon and the switches (see
[research notes](research.md#weapon-swap)). A switch on the melee weapon ("Trigger the kill
effects", off by default) assumes that the player breaks own ice cubes (Sticky Ice Crystal) for a
kill: the kill effects of the logic trees run (the Kukri's Wilderness Hunter, Ferocious Charge, …),
before the fight and in a kill cycle of the plan; the result shows the kills and the uptime of the
kill buffs (see [research notes](research.md#melee-kill-trigger)). A build can be saved under a
name, and two builds can be compared (the result shows the difference to build B). "Share link"
(build bar) copies a link with the build on screen in the hash of the calculator page
(`/calculator/#b=1.<payload>`, no server); opening it shows the dialog "Shared build" with "Save as a
new build and load it", "Compare as B" and "Discard" (see [sharing](sharing.md)). The
target (training dummy, normal, elite, leader, boss; species; status; DMG reduction and
resistances) decides which bonuses count and which checks of an enemy class hold (see [research notes](research.md#target)).
The target can be an enemy of the game data (775 enemies: search, codex icon, class, species; mode,
level, grade, players, scenario difficulty): it sets the class, species, the defense of its buffs and
its body parts (the weakspot hits hit its weak part with that part's factor), and the simulation takes
its HP hit by hit, with its immunity phases (an HP lock or invincibility at an HP threshold: hits deal
0), until the kill; the result shows the time to kill, the replay the enemy with its HP bar, and the
optimizer has the rating "Time to kill" (see [research notes](research.md#enemies)).
An effect behind a check of a buff that no build can have (an event buff such as "Overclock: Power
Surge", a gun accessory) is text only, with a note (see
[research notes](research.md#checks-of-other-buffs-the-class-and-the-hp-of-the-target)). The combat
scenario below it (your HP, shield and stamina, the time in the air, the height above the target, the hits from
behind, the distance to the target, the hit rate, animation canceling with a reaction time; one value each) decides every effect that depends on one of them, in the result, the simulation, the
comparison and the optimizer (the distance also decides the falloff; empty: the full-damage range of
the guns; the max stamina for checks in points, empty: 100 and the bonuses of the hides, food and
deviation traits): effects for low and for full HP or stamina never count together, and such an effect
needs no uptime of its own (Fortune's Favor caps the Weakspot DMG at 0 %; see
[research notes](research.md#combat-scenario)).
Guns with a bolt pull (bolt-action sniper rifles, pump shotguns) fire with the shot cycle of the game
scripts: the fire rate shortens only the shot interval, Bolt-pulling Speed and Reduced Post-Fire Delay
(Rapid Sniper) the bolt pull, no bolt pull after the last round; animation canceling (a community
technique, off by default) skips the Post-Fire Delay (see
[research notes](research.md#shot-cycle)).
The result is a combat simulation: a fight shot by shot (default 60 s) that
runs the logic trees of the weapon trait, the mods, the armor and the cradle (stacks, durations, last
bullet, reloads, counters), with DPS over time and the damage by source (see
[research notes](research.md#simulation)); the damage per hit comes from the game's
formula, and the details show the averages without special mechanics. "Weapon features" (each
weapon tab) shows the trait text in sections, the keyword title and each paragraph, each with the
effects that the calculator has for it and how it counts them, as on the mod cards: simulated (with
the activity of the fight), calculated, set by the scenario, an assumption (with a slider) or text
only with a reason; effects that no sentence matches are listed under the text (see
[research notes](research.md#weapon-features-in-the-calculator)). "Replay" plays the simulated
fight in real time (pause, speed 0.25 × to 4 ×, a timeline to jump on, single steps): the shots and
the damage numbers above a training dummy (white, orange for a crit, red for a weakspot hit), the
triggers, the buffs on the player and the target with stacks and remaining time, the magazine and the
reloads, and an event log; the sum of the hits is the total damage of the result (see
[research notes](research.md#simulation-replay)). The inventory holds the player's own
weapons, mods, armor parts and combat deviations: when a slot is filled, the picker shows them first.
"Quick add mods" (inventory dialog) shows all mods as the game's mod overview does (a tab per slot, a
group per core effect, a tile per mod, in the order of the game data): a click on a tile and on a
level, or typed digits, and the shiny switch put the mod into the inventory (see
[research notes](research.md#mod-collection-and-quick-add)). Builds and
inventory stay in the browser (`localStorage`); they can be exported to a JSON file and
imported from one. "Optimize" (build optimizer) finds the best mods and armor parts for the
weapon of the build and, each with a switch, the hides, the cradle overrides, the calibrations, the food
and the secondary weapon's mod: burst (the first magazine with the damage over time it started, with or without preparation) or sustained DPS, with or
without the cradle, only simulated effects or also the assumptions, for armor and for mods each: the best items (with limits) or
only the inventory, pins and a set rule, in a combat scenario of its own (at first the build's, changed in the dialog
without changing the build; a result keeps it and takes it along) and with at most one piece of Key Gear (as the game); it rates thousands of builds with the simulation in up to six
workers (the time limit holds for the whole run, the wildcard check included) and shows the best five with the difference to the build, the changes per slot and why they
win (take over, compare as B, save; see [research notes](research.md#build-optimizer)). A place
where the choice makes no damage difference (within 0.1 % in the full simulation: a hide whose bonus does
not count, an empty cradle slot; for armor also "any part of set X") is a wildcard, "Any": taking the
result over keeps the player's item there or puts a placeholder, and the mark stays in the build until
another item is set; the next search treats the place as empty (see
[research notes](research.md#wildcards)).

### Code layout

The data code in `app/src/lib/` has no framework dependency:

| File | Purpose |
|---|---|
| `npk.ts`, `zstd.ts`, `marshal.ts`, `bindict.ts` | file formats |
| `extract.ts`, `extract.worker.ts`, `run-extract.ts` | extraction in a web worker; content fingerprint of the game files |
| `extract-incremental.ts`, `tree-closure.ts` | incremental reading: only what differs from the site's snapshot is unpacked; the logic trees that data reaches |
| `data-diff.ts`, `blob-source.ts`, `diff.worker.ts`, `run-diff.ts` | the changes between two data versions (data page) |
| `store.ts` | IndexedDB cache with a fingerprint of the game files; two versions (active and previous) in two slots |
| `snapshot-format.ts`, `snapshot.ts` | the data snapshot of the site: format, schema, lazy loading of its packs in the browser |
| `snapshot-info.ts` | the game version and date of the site's snapshot as a constant of the build (landing page; no request, no snapshot code) |
| `source-choice.ts`, `data-source.ts` | own data or snapshot (the newer game version, or the visitor's choice); the backend of `data.ts` |
| `game-texts.ts` | translation tables: keys of a language, merging, lookup (a text that the language does not have, or has only in Chinese, comes from the English texts, then from the source text; `origin` says which; the pages mark an English stand-in with "(English game text)") |
| `read-progress.ts` | the steps and the bar of the data page while it reads (the step list follows the worker's reports, also a fallback from the incremental to the full reading; pure functions) |
| `versions.ts` | which version becomes active after an update, switching, fallback notices (pure functions) |
| `validate.ts` | checks freshly extracted data (decode all tables, run the loaders, minimum counts) before it is stored |
| `folder.ts` | folder access (File System Access API or `webkitdirectory`) |
| `data.ts` | `table(name)`, `translator(lang)`, `localize()`, `iconUrl(name)` for the UI, from the data in use (own data or snapshot) |
| `icons.ts` | weapon and mod icons from the resource archives (PVR/DXT5 to PNG) |
| `icon-cache.ts`, `icon-pack.ts`, `icon-export.ts`, `tar.ts` | unchanged icons are not decoded again (NPK `crc`); the icon pack for the snapshot (export only in the dev server) |
| `weapons.ts` | ranged weapons: tiers, stars, fire rate, magazine, falloff, pellets, switch times; melee weapons |
| `damage.ts` | damage model: hits, keyword damage, averages, burst and sustained DPS |
| `target.ts` | the target: enemy classes, species, statuses, presets, which bonuses count |
| `enemy-parts.ts` | readable names of the enemies' body parts from their identifiers ("head_m": head, middle); the texts: `components/common/body-parts.ts` |
| `enemies.ts`, `enemy-target.ts` | the enemy catalog of the extraction (`derived/enemies`: HP curves, grades, players, scenario difficulties, body parts, defense, immunity phases, icons) and an enemy as the target (its HP, the enemy of the simulation) |
| `scenario.ts` | the combat scenario of a build (player HP, shield and stamina, time in the air, height, hits from behind, distance to the target): which effects it decides and with which share or stacks; the automatic distance and max stamina |
| `buff-sources.ts` | which buffs a build can have (the items' buffs and what their trees cast; event buffs): a check of another buff that none gives turns its effect off |
| `sim-tree.ts`, `simulation.ts` | combat simulation: logic tree interpreter, a fight shot by shot (with weapon switches, deviation skills and the search for the best plan and timing), Monte Carlo runs; step by step with progress |
| `sim-log.ts`, `sim-replay.ts` | the event log of one run (only on request: `simulateLog`) and reading it for the replay: the state of the fight at a time, single steps, the merged damage number (the view: `components/replay/`) |
| `calc-jobs.ts` | requests of the calculation worker: running numbers, stale answers, checkpoints, priorities (pure functions) |
| `idle-save.ts` | writes to `localStorage` after a short pause, in an idle moment |
| `mods.ts` | mods: slots, levels, sub-attributes, core effects, shiny effects |
| `buff-effects.ts` | mod effects evaluated from the buff logic trees |
| `keywords.ts` | weapon trait keywords (Shrapnel, Burn, ...): base values, triggers |
| `armor.ts` | armor parts, sets and their effects; Psi Intensity and HP of the parts; Key Gear (one piece at a time) |
| `hides.ts` | hides in armor parts: effect per slot, HP / Psi Intensity bonus by quality (assumed) |
| `cradle.ts` | cradle overrides (8 slots): texts, effects, weapon-type checks |
| `calibration.ts` | calibration blueprints: style, Attack roll, sub-attribute; the calibrated weapon |
| `food.ts` | food and drinks with a buff: effects, slots (food / drink, Chef), rules |
| `ammo.ts`, `ammo-chain.ts` | ammunition: the caliber of a gun, its bullets, the bonus of the chosen one |
| `deviations.ts` | combat deviations: skill debuff by Skill Rating (behaviour trees `behavior_sco_me*`), own hits, traits, battle skill and ultimate (`behavior/player/*`, Activity Rating) |
| `text.ts` | `cleanText`: removes the game's text markup (plain texts) |
| `rich-text.ts` | `parseRichText`: the markup as paragraphs and segments (numbers, keywords, terms) for the trait, mod and armor texts |
| `kb/` | knowledge base: registry of the kinds (loaders, fields, texts, list columns and filters), resolver, lists (`list.ts`: sorting, filters, pages, the state in the address), data source (see [guide](knowledge-base.md)) |
| `optimizer.ts` | build optimizer: settings, the deterministic search over mods, armor and the axes of phase 2 (starts from set combinations, hide families and a greedy cradle, local search with candidate passes, finalists), exclusions, rank check of the rating levels, the wildcard check of the results, a run within its time limit (`optimize`: the search 70 %, the wildcard check and the shares of the changed slots the rest) (the workers and the game data: `components/calculator/optimizer-engine.ts`, `opt-client.ts`) |
| `mod-collection.ts` | the mod collection of the game (tabs, groups per core effect, tiles per mod: the order tables, or derived from the mods), the mods of the inventory for the quick add view (best copy, one entry per mod), the game's tile order |
| `share.ts` | share links: a build as the hash of the calculator's address (`#b=1.<payload>`), reading with limits and migration (see [sharing](sharing.md)) |
| `builds.ts` | builds (with secondary and melee weapon, the plan of the switches and the combat deviation), saved builds and inventory (also melee weapons and deviations): data, `localStorage` (with migration), export / import |
| `wildcards.ts` | the wildcards of a build ("Any", set by the optimizer): the marks, which hold while their place keeps its item |
| `kb/site-counts.ts` | the counts of the knowledge base start page for the build's snapshot, a constant of the build, and when they hold |
| `plain-codec.ts` | a value graph as JSON and back (maps, sets, shared objects, `undefined`, special numbers): the precomputed game context of the calculator |
| `calc-site.ts` | the files of the precomputed game context of the calculator for the build's snapshot, a constant of the build |
| `sw-routes.ts` | the rules of the service worker (`src/sw/sw.ts`): cache first, network first or not its business; the files a new build drops |

### Main thread and worker

The calculator keeps its inputs on the main thread and calculates in a web worker, so every input
answers at once (see [research notes](research.md#main-thread-and-worker)):

| Main thread | Calculation worker (`components/calculator/calc.worker.ts`) |
|---|---|
| the build (a store), the panels with their texts and views (mods, armor, cradle, trait), the numbers of the formula for the build on screen (`computeBuild`: base values, damage per hit), saving to `localStorage` (in an idle moment) | its own copy of the game context (weapons, melee weapons, keywords and formula, mods, armor, cradle, logic trees), made once per version and language from the precomputed game context (below; the same source as the page); the simulation of the build on screen (with the search for the best plan of the switches and the random runs), builds A and B of the comparison (numbers and simulation), the last 24 simulations |

The page sends the build as plain data (`calc-client.ts`); each request has a running number, and
only the answer to the newest one of a channel (build on screen, B, A) counts. A newer build stops
a running calculation at its next checkpoint (between plans and runs). While it calculates, the
result panel shows "Calculating …" (or "Searching the best switch plan … 12/18") on the edge of its
header and dims the last result; an error of the worker is a message in the panel.
`app/tests/browser/calc-perf.js` measures the response times in the browser (served like the slot
check below; `calcPerf('setup')` sets up a build with a secondary and a melee weapon, then
`calcPerf()` returns the times per input).

**Precomputed game context** (`components/calculator/calc-pack.ts`, `calc-source.ts`). The page, the
calculation worker and each optimizer worker build their `GameContext` from a compact pack instead of the
tables: what the loaders make of the tables (weapons, mods, armor, cradle, deviations, calibrations, food,
enemies, ammunition; `loadCalcData`), the tables that the views and the simulation still read at run time
(`buff_data` and `buff_level_data` cut to the buffs that the calculator can reach, `equip_data` cut to the
armor parts, a few small tables whole), the derived data of the buff evaluator (`EvaluatorPresets`: the
buffs a build can have, the sub tags …) and the game texts of one language that all of this uses. The
logic trees are in chunks (about 15 kB each): before a job, `runCalc` loads the chunks of the build's items
in one round (`calc-items.ts`, `GameContext.prefetch`); a tree outside them still loads when it is read. A
table or tree that the pack lacks comes from the data in use, so a reader that the pack does not know only
gets slower. Where the pack comes from:

- the snapshot of this build in use: the build makes the pack from its snapshot with the app's own code
  (`scripts/calc/site-calc.ts`, plugin `calcPack` in `vite.config.ts`, about 10 s, `CALC_PACK=off` leaves it
  out; the files `snapshot/calc-context-<hash>.json.zst`, `calc-context-texts-<lang>-<hash>.json.zst`,
  `calc-context-trees-<hash>.json.zst`, named by `lib/calc-site.ts`). The page starts loading the pack and
  its texts at once (`preloadCalcPack`), before the data in use is decided; a visitor with own data loads
  them for nothing once (then they are in the service worker's cache).
- other data (the visitor's own data, another snapshot, the dev server): `makeCalcPack` makes it in the
  browser from the tables (as long as reading the tables took before) and keeps it in IndexedDB (kv
  `calc-pack:<lang>`, with the id of the data version and of the app build; not in the dev server); the
  trees then come from the data in use.
- the pack cannot be loaded or made: `loadGameContext` from the tables, as before.

The pack holds plain data (`lib/plain-codec.ts`: maps, sets, shared objects, `undefined` and numbers that
JSON lacks); the few functions of the loaders' data (`attrName`, the lookups of `ModData`) are made again on
the kept tables. `tests/calc-pack.test.ts` compares the context and the results (numbers, simulation,
replay) of the pack with the tables for about 550 builds in English and German (`tests/calc-exercise.ts`:
every gun, melee weapon, cradle override and bullet, every third mod, set, deviation, food and blueprint,
enemies, full builds), checks that the prefetch loads every chunk a build's job reads, and the files that
the site build makes from `../snapshot`. A change of a loader or of what the views read at run time shows
up there; a table that the views start to read belongs into `CALC_WHOLE_TABLES` (or it loads from the
snapshot). Bump `CALC_PACK_FORMAT` when the format changes (kept packs are made again).

Game version 2464723: the pack is 416 kB (9.7 MB unpacked), the English texts 177 kB, the 4,811 trees 65
chunks of 9–20 kB (785 kB in all). The calculator with a full build (SN700 - Finale with AWS.338 - Bullseye,
Long Axe, a mod and five armor parts; production build, Chromium, local HTTP/2 server like GitHub Pages,
no service worker), before → after:

| | before (tables) | after (pack) |
|---|---|---|
| snapshot files, cold | 10.3 MB in 24 files | 0.94 MB in 15 (pack, texts, 10 chunks, manifest, index, icon index) |
| first result, Fast 4G, cold / warm | 13.7 s / 2.1 s | 3.0 s / 0.9 s |
| first result, local, cold | 1.6 s | 0.7 s |
| CPU while loading: page / worker | 1.42 s / 1.28 s | 0.52 s / 0.34 s |
| JS heap after GC: page / worker | 186 / 174 MB | 44 / 32 MB |
| optimizer (30 s, 6 workers): heap per worker after GC, peak | 181 MB, 476 MB | 43 MB, 236 MB |
| optimizer: renderer memory, peak | 5.4 GB | 2.6 GB |

### Service worker and caching

A build has a service worker: `src/sw/sw.ts`, bundled by `scripts/site-plugins.ts` (esbuild) to
`<base>sw.js` after the client build, with `<base>sw-keep.json` (the build id and the hashed files of the
build). Every page registers it with a short inline script in the head (`components/router-head`, scope
`BASE_PATH`); the dev server registers none and removes one that a build on the same address left. The
rules are pure functions in `lib/sw-routes.ts` (`swRoute`, tests in `tests/sw-routes.test.ts`):

| Request | Rule |
|---|---|
| a file with a content hash in the name: `build/**`, `assets/**`, `snapshot/<name>-<hash>.<ext>`, `snapshot/icons/<hash>.<ext>` (any compression or image format: 12–64 hex digits) | cache first (Cache API `oh-immutable-v1`): from the cache, else from the network and stored |
| everything else of the site: the pages, `q-data.json`, `snapshot/manifest.json`, `zstd.wasm`, the favicon | network first (the HTTP cache still applies), stored in `oh-pages-v1`; the stored copy when the network fails |
| `sw.js`, `sw-keep.json`, other origins, outside the base path, not GET | not touched |

The cache key is the URL without query (`/kb/weapon/?rarity=4` is the page `/kb/weapon/`).

- **After a new deploy** the pages and the manifest come from the network, every chunk, pack and
  icon whose name did not change from the cache: GitHub Pages gives new ETags to all files on each
  deploy, so without the worker the browser loaded the 21 MB of the calculator again.
- **Offline**: a page that was loaded once and the snapshot packs it read work without network (also
  the calculator's worker, whose requests go through the service worker of its page). Code that a page
  never loaded (a dialog never opened) is not there.
- **Updates**: each build has a new `sw.js` (its build id). The new worker waits until no tab uses the
  old one (no `skipWaiting`: a page that is open keeps the chunks it may still load), then deletes the
  cached hashed files that are not in its `sw-keep.json` and the caches of older rule versions
  (another `oh-` name), and takes the pages that have no worker (`clients.claim`; the first visit).
  The rules of an older worker are the same for a newer build, so a waiting update changes nothing
  that a page sees. A new version of the rules gets new cache names.
- Checking a build: open a page twice, then the cache in DevTools (Application, Cache storage);
  "Offline" in the Network tab; "Update on reload" or "Unregister" under Service workers resets it.

### Deployment

`.github/workflows/deploy.yml` builds and publishes the site on every push
to `main` (repository settings: Pages, source "GitHub Actions"). It checks out the branch
`data-snapshot` (when it exists) to `snapshot/`, so the site has the built-in data; after a new
snapshot, start the workflow by hand (a push to `data-snapshot` does not).

## Qwik pitfalls in this project

**Rule:** in a panel where the user switches between slots, tabs or items (mods, armor, hides,
cradle, dialogs), do not pass a store value or a member of a computed object straight as a prop
of a child `component$` (`part.tier`, `s.shiny`, `e.rich`, `part.hide.kind`, `sv.icons`). Pass a
plain copy and give the child a `key` that holds the slot and the item.

```tsx
// wrong: the child keeps the value of the slot that was shown first
<GameText view={e.rich} />
<Switch checked={s.shiny} />

// right: plain copy in a local `const`, key per slot and item
const shinyOn = !!s.shiny;
const modKey = `${s.slot}:${v.code}`;
<GameText key={`${modKey}:${e.key}`} view={richCopy} />
<Switch key={`shiny-${s.slot}`} checked={shinyOn} />
```

**Why:** the Qwik optimizer marks a prop whose value is only a member access on a `const`
(`part.tier`) as immutable (`_wrapProp` / `_fnSignal` in the output). On a re-render Qwik does
not copy an immutable prop to the child again: a child that stays in the same place shows the
value it got first, while the parent's own text is current. The bug shows only after a switch
(first view: correct), and only in the child (name and title of the same slot are right). A
`key` that changes with the slot makes a new child. A value from a function call, an operator
(`?? ""`, `|| ""`) or a template is a normal prop, which Qwik updates. **A local `const` that only
copies a bare member (`const secName = names.name`) is not a plain copy:** the optimizer inlines
it, and the prop is `_wrapProp(names, "name")` again. Props that a component got itself
(`props.x`) and signals (`sig.value`) are reactive and safe. Items of a list need the item id as
`key`.

History: commits 27bf795 (armor tier and stars), f2e3e64 (mod shiny switch), 914c18f (hide text and
mark), and the core effect text of the mods. Later: the tier and star buttons (`Segmented`) of the
secondary and melee weapon did not follow a click (`value={tierRow.tier}`: a member of a const);
the clicked button only got the hover color, the old one stayed marked. The callers of `Segmented`
now pass plain copies and a `key`.
Last: the plan panel of the weapon switches ("Best plan of the simulation") kept the names of the
first secondary and melee weapon (`secondary={secName}` with `const secName = secNames.name`):
after a change of the secondary weapon it still said "first the magazine of <old weapon>". The
numbers, the timeline and the DPS were right (the worker calculates them from the build); only
the text of the panel was stale. Now `secName` and `meleeName` come from their own expressions.
The lint rule reports such a copy (message `alias`) unless the element or an ancestor has a `key`
(a list item, a block per slot). The step "plan" of the browser check compares the plan text, the
timeline strip and the DPS with a fresh page after changes of the weapons, the mod, the
calibration, the switches, the kill switch and the deviation.

**When the optimizer freezes a prop** (checked with `transformModules` of `@builder.io/qwik/optimizer`,
Qwik 1.20; the tests compare the lint rule with this output). A prop of a child `component$`
whose value is a bare member access `a.b` is emitted as `_wrapProp(a, "b")`. If `a` is a plain
object, the result is the `_IMMUTABLE` marker, and on a re-render Qwik skips the prop
(`setComponentProps`: `!immutableMeta[prop]`). Frozen (the lint rule reports these):

| Prop value | Optimizer output | Result |
| --- | --- | --- |
| `part.tier`, `local.o.z`, `x["tier"]`, `list.length` (root: a `const` that is no store, signal or prop) | `_wrapProp(part, "tier")` | frozen |
| `tierRow!.tier`, `(x as T).a` | the same (`!` and `as` are removed first) | frozen |
| `const n = names.name; <C n={n} />` (a const that copies one member; also a chain of copies) | `_wrapProp(names, "name")` | frozen (the rule reports it unless a `key` is on the element or an ancestor) |
| `it.tier` (loop variable of `.map`), `helper(s).id` (member of a call), `row.a` in a helper function | `_wrapProp` | frozen |
| `const p = v.parts[i]; p.tier` (alias of two member levels), `store.items[i].v` (plain index `i`) | `_wrapProp` | frozen |

Not frozen (the rule is silent):

| Prop value | Optimizer output | Why it is safe |
| --- | --- | --- |
| `props.a.b`, `store.a.b`, `sig.value.a`, `computed.value.a.b`, `useXyz().a` | `_fnSignal` | follows its source |
| `const v = view.value; v.tier` (alias of one member of a reactive source; also `const { o } = store`) | `_fnSignal` (the optimizer inlines the alias) | follows its source |
| `const w = sel.value; w.tier` where `sel.value` can be `null` | `_fnSignal(p => p.value.tier, [sel])` | follows its source, **but throws when the source becomes `null`**: see below |
| imports, module constants, globals (`CONFIG.a.b`, `Math.PI`) | constant | never changes |
| `a?.b`, `a.b?.c`, `a[0]`, `a[i]`, `a.b()`, `fmt(a.b)`, `a.b + 1`, `!!a.b`, `` `${a.b}` ``, `a.b ?? 0`, `[...a.b]`, `Number(a.b)` | normal (mutable) prop | not a bare member: Qwik copies it on each render |
| `class={x.cls}`, `style={...}` | like any prop | `class` is frozen too: no exception for it |
| `key`, `ref`, `children`, `onClick$`, `bind:value` | not data props | |
| a prop of a native element (`<div title={x.a}>`) or of an inline component (a plain function such as `SlotGlyph`, `UpgradeTag`) | | the parent renders them with the current values |

**Nullable alias (`const w = selected.value`).** The optimizer inlines the alias into every prop and
text of the JSX, so `Number(w.weaponType)` becomes `_fnSignal((p) => Number(p.value.weaponType), [selected])`.
When `selected.value` turns `null` (a new empty build, a loaded build without a weapon), Qwik evaluates
these signals before the parent has removed the child; the `TypeError` ("Cannot read properties of null")
aborts the whole render, and the page stays as it was while the stored build is already empty. Write
`const w = selected.value ?? null;` for a nullable source: the alias is no longer inlined, the JSX
reads the current value on each render, and the lint rule reports bare members (`w.tier`), which then get
a plain copy. `calculator.tsx` does this for `w`, `res`, `secW`, `melW`. The step "newbuild" of the
browser check covers it.

The `components/ui` components get no exception: the `Switch` (`checked={s.shiny}`) is one of
the historical bugs. A `key` does not make a member safe either: after a click the child stays
(same `key`) and the value changes (the tier buttons had a `key` per weapon). A `key` that
contains the same member does (`key={s.id}` with `data-id={s.id}`): the value is part of the key.

**Lint rule `local/no-member-prop-to-component`** (`app/eslint-rules/`, enabled for `src/**/*.tsx`
in `app/eslint.config.js`, tests in `app/tests/lint-rule.test.ts`, run by `npm run lint`). It
reports the "frozen" shapes above on JSX attributes of capitalised components, except inline
components (found in the same file or in the imported file; an unknown import counts as a
`component$`). The fix is the rule of this section: a plain copy in a local `const`
(`const tierShown = part.tier`), or an inline copy (`name={[...x.icons]}`, `Number(x.tier)`,
`String(x.icon)`), and a `key` per slot or item. For a deliberate exception write the reason:

```tsx
// eslint-disable-next-line local/no-member-prop-to-component -- the row is keyed by the item id
<GameIcon name={x.icons} />
```

(inside JSX children use `{/* eslint-disable-next-line ... -- reason */}`). The rule cannot know
if a value changes while the child stays, so it does not accept a `key` that is only next to
the prop; copy the value, or write the exception with the reason.

## Browser checks

`app/tests/browser/slot-panels-check.js` fills the slots of the mod and armor
panels with different items, switches back and forth and compares every panel with a fresh page
that has only this slot filled. In the cradle it clicks overrides on and off and compares the
card of every equipped override with a fresh page; it also checks the list (stages and rows of
the game, "E" marks, counter, tooltip, limit of 8, another scenario list), the switch "Use
cradle" (switched off, the cards have no simulation info, so they are compared without the
Simulated/Assumption lines and sliders) and "Unequip all" (step "cradle" runs this alone). For the combat deviation it chooses
deviations and a trait and compares the card with a fresh page, clicks the Skill Rating, sets the
level, checks the cards of the battle skill and the ultimate (labels, numbers, casts in the
result, Activity Rating, timing, use switch), the switch "Use deviation", the result row of its own hits and "Remove", and the game scenario
(Manibus: the skills, no automatic attack, own damage or command skill; "Deviation: Survive, Capture,
Preserve": the reverse, compared with a fresh page; step "deviation" runs this alone). The calibrations (step "calib"): a blueprint on the main and the
secondary weapon, sub-attribute and roll, tab switches, each compared with a fresh page, the
inventory item and "Remove". The card fields of the calibration (step "calib-card"): SN700 - Finale T5 ★6
with Copper Ammo and the legendary Rapid Shot Style, "DMG on card" 1883 sets the roll to 41.6 % and "Crit rate on
card" 23,3 the sub-attribute to 13.3 %; the Attack line shows 1,330 × (1 + 41.6 %) = 1,883 and 1,883 × (1 − 10 %) =
1,695, and the result's row "Attack" (`data-eff="attack"`) is 1,695, as in the game; a value outside the range sets the bound with a note; another star and
another weapon keep the roll and show their own card value; the secondary weapon's field; each compared with a
fresh page. The ammunition (step "ammo"): the best bullet by default, the lowest one on
the main weapon (a lower DPS), another one on the secondary weapon, tab switches, each compared with a fresh
page, no ammunition in the inventory, back to the best. New build (step "newbuild"): fills every area (mods, armor, cradle, weapons, calibration, deviation, food), clicks "New empty build", loads a saved build, loads it over another filled build and starts a new build again; after each action all sections and the build bar must equal a fresh page with the stored state, and no error may be logged. Food (step "food"): search, filter, two items, a replaced food, the
Chef switch, "Use food", compared with a fresh page. Melee kill trigger (step "kill"): the Kukri,
the kill switch, swing times and the ice cube check, the melee tab compared with a fresh page, the kill
settings of the manual plan, the kills and the kill buff in the result (manual and automatic plan). Plan (step "plan"): changes the secondary, main and melee weapon, the secondary's mod and calibration, its use switch, the kill switch and the deviation, with the automatic and the manual plan; after each change the plan text, the timeline strip, the DPS, the skill plan and the kills must equal a fresh page. Weapon features (step "features"): SN700 - Finale (its shot-bound extra triggers show activations, not % active), AWS.338 - Bullseye and the Kukri, then other main weapons, another secondary weapon and the kill switch; every section has rows with a status or a reason, and the three tabs equal a fresh page. Replay (step "replay"): opens the replay of the result, plays, pauses, jumps on the timeline, steps, plays 4 × as fast; the damage at the end is the total damage of the result; a click on a row of the log jumps; one random fight. Enemy (step "enemy"): the picker, Calamity Owl with its phase, players, level, own HP, the time to kill with and without the phase, the replay with the enemy (HP bar, lock, kill), no weakspot part, another enemy, the optimizer's "Time to kill", then two searches with mixed sources (armor from the inventory and mods the best possible, and the reverse: switches, hint for an empty category, limits, the sources in the result), back to the dummy; each compared with a fresh page. Quick add of the mods (step "quickadd"): the inventory dialog's "Quick add mods", the tabs and the first helmet groups of the game, a level by click (13, gold), the shiny switch, another level (one entry of the mod), Escape, typed digits, S, the arrows, Del, "Sort as in the game", a tab switch, the list of the inventory dialog, the optimizer's count of the own mods (mods from the inventory), a fresh page. Wildcards (step "wildcards"): a new empty build with a main weapon, a search of 20 s, the places "Any" of result #1, "Save as build" and "Take over" write the marks, the mod and armor tiles and the counts of the cradle and the food show them, compared with a fresh page, an override in a marked cradle slot ends its mark, a second search. Share links (step "share"): fills every area, "Share link" makes the link (the calculator page with `#b=1.…`, its length shown), a new empty build; a page with the link shows the dialog of the shared build: "Discard", "Compare as B", a broken link, the German page, the link with the old address of the calculator (the landing page sends it on); then the link in this tab: "Save as a new build and load it" gives the original build, compared with a fresh page (see [sharing](sharing.md)). Then it chooses the main, secondary
and melee weapon (and the secondary's mod) and compares the weapon tabs with fresh pages. It also clicks the tier and star
buttons of the weapon tabs and the armor slots and checks that exactly one button of a group is
marked and that it is the stored value (steps "segmented" and "armor-segmented" run this alone). Start it like this (own port, never 5174):

```bash
cd app && BASE_PATH=/once-human-tools/ npm run build
cd dist/once-human-tools && mkdir -p _testgame/Documents    # symlinks to the game files, see below
cp ../../tests/browser/slot-panels-check.js _slot-check.js    # served next to the build, removed with dist
cd .. && python3 -m http.server 5391                            # serves app/dist
```

The symlinks in `_testgame` point to `script.npk`, `ONCE_HUMAN.exe`, `package__npk__version__bin`,
`Documents/script.npk` and `Documents/patch.npk` of `gamefiles/`. Then, in a browser at
`http://localhost:5391/once-human-tools/data/?devtest`, run `tests/browser/load-game.js` (reads the
game data), open `http://localhost:5391/once-human-tools/calculator/`, and run the check in the page:

```js
const code = await (await fetch("/once-human-tools/_slot-check.js")).text();
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('setup');")); // fills the slots, about 30 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('switch');")); // [{ name, ok, detail }], about 35 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('replace');")); // new items in the same slots
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('weapons');")); // weapon tabs, about 60 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('deviation');")); // combat deviation, about 30 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('calib');")); // calibrations, about 20 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('calib-card');")); // card fields of the calibration, about 40 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('ammo');")); // ammunition, about 30 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('food');")); // food and drinks, about 20 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('kill');")); // melee kill trigger, about 30 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('plan');")); // plan of the switches in the result, about 2 min
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('features');")); // weapon features of the three tabs, about 2 min
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('replay');")); // replay of the simulation, about 15 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('enemy');")); // enemy of the target, replay, optimizer, about 60 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('wildcards');")); // optimizer wildcards, take over, about 60 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('quickadd');")); // quick add of the mods (inventory), about 15 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('share');")); // share links: make, open, old address, save, about 60 s
await (0, eval)(code.replace("slotPanelsCheck();", "slotPanelsCheck('newbuild');")); // new build, load a build, about 3 min
```

All results must have `ok: true`. A failed result names the panel, the slot and the first text that
differs. Run it after changes to a slot panel; remove `_testgame` and `_slot-check.js` afterwards.
`tests/browser/armor-tabs-check.js` is a smaller check for the hide text of the armor panel.

`tests/browser/data-progress-check.js` checks the progress display of the data page on the way a user reads the
game data (the folder input, not `__ohRun`): every shown step is "Step 1 of 5" … "Step 5 of 5" (never "Step 0"), the
bar stays in range, no error is logged, and at the end the new data is on the page without a reload. Build with a
snapshot of an older game version than the test files (the incremental reading then falls back to the full one, the
case of an earlier bug), serve the build with `_testgame` as above, copy the file to `_progress-check.js` next to the
build, open `<base>/data/?devtest` and run it in the page (about 10 s; it deletes the database `once-human-data`).

`tests/browser/landing-check.js` checks the landing page, the routes and the footer. It needs no game
files: serve the build, open `http://localhost:5391/once-human-tools/` in a fresh tab and run the
body of the file in the page. It returns `[{ name, ok, detail }]`: the landing page loaded no file of
the data snapshot, no worker and no large script; its actions and cards point to the calculator, the
knowledge base and the data page; `/#b=…` and `/de/#b=…` go on to the calculator with the fragment
and another fragment stays; the landing page, the calculator, the knowledge base and the data page
open in English and German, the header marks their section, and the footer has its notes and links.
Run it after changes to the routes, the layout or the landing page.

`tests/browser/kb-check.js` checks the lists of the knowledge base. It needs no game files (the data
snapshot of the build is enough): serve the build, open `http://localhost:5391/once-human-tools/kb/`
and run the body of the file in the page. It returns `[{ name, ok, detail }]`: the weapons sort by
Attack (first click from the highest, numbers and not texts) and by rarity (the game's order), the
address gets `?sort=attack&dir=desc`; a rarity chip, an option of the "Type" list, two options of one
filter and the search narrow the list, the count, the chips of the active filters and the address
follow, "Reset filters" shows all again; the address with the query in a new frame, and the German page
with the same query, show the same rows; another list of the navigation opens without the query, "back"
and "forward" show each list with its query; the buffs and the items have pages (`?page=2`), a filter
starts at page 1; a search without a match shows the empty state; the list of every other kind opens
and sorts; the HP table of an enemy page sorts by a column (highest first, lowest first, the order of
the data); the page of The Echo names its body parts ("Head (middle)", "Kopf (Mitte)") with the
identifier of the game data as the tooltip, and the German pages show no Chinese text (a game text
without a German translation: the English one with a note). Run it after changes to the lists, the registry's `list`, `facets` and `filters`, or the
knowledge base routes.

## Python tools

Needs Python 3.11 and `zstandard`:

```bash
python3 -m venv .venv && .venv/bin/pip install zstandard
.venv/bin/python tools/extract_scripts.py   # gamefiles/*.npk -> gamefiles/scripts_out
.venv/bin/python tools/dump_json.py         # bindict tables and Python data modules -> gamefiles/json
.venv/bin/python tools/opcode_map.py --verify app/src/lib/opcode-map.json   # opcode table still current?
# from game version 2491297 (LPY6 standard library): --base app/src/lib/opcode-map.json (data-format.md)
```

Copy these files from the game folder (`steamapps/common/Once Human`) to `gamefiles/`:
`script.npk`, `Documents/script.npk`, `Documents/patch.npk`, `ONCE_HUMAN.exe`,
`package__npk__version__bin`.

## zstd decoder

`app/public/zstd.wasm` is built from the official zstd release (checksum verified):

```bash
apt install clang lld     # Debian/Ubuntu
wasm/build.sh
```

The build is reproducible: the same source gives the same file.
