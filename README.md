# Once Human Tools

Tools for [Once Human](https://www.oncehuman.game/) players: a damage calculator that
uses the real game data, and a browser for the game tables.

The game data is not shipped with this project. The web app reads it from your own
game installation, directly in your browser: nothing is uploaded. When the game gets
an update, the app reads the new data, so the tool stays current without changes. A game update that the app
cannot read completely does not break it: the app keeps the last working version and says so
(see [Updates and fallback](docs/data-format.md#8-updates-and-fallback)).

Fan project. Not affiliated with Starry Studio or NetEase.

## Repository

| Path | Content |
|---|---|
| `app/` | Web app (Qwik + TypeScript, static site for GitHub Pages) |
| `tools/` | Python reference tools: extract the game data to JSON |
| `wasm/` | Build of the zstd decoder (`zstd.wasm`) from the official zstd source |
| `docs/` | [Data format](docs/data-format.md), [research notes](docs/research.md) |
| `gamefiles/` | Local copy of game files for development (not in git) |

## Web app

Supported browsers: Chrome/Edge (the folder is remembered; updates are detected on the
next visit) and Firefox (choose the folder again after a game update).

Languages: English (default) and German. Game texts follow the app language.

```bash
cd app
npm install
npm run dev            # development server
npm run build          # static site in app/dist (BASE_PATH=/repo-name/ for GitHub Pages)
npm test               # unit tests (the data test needs gamefiles/, see below)
npm run i18n.extract   # update the translation files in app/i18n
```

Stack: [Qwik](https://qwik.dev/) 1.x with the static site adapter, TypeScript,
[qwik-speak](https://github.com/robisim74/qwik-speak) for i18n, Tailwind CSS v4 and the
[Qwik UI](https://qwikui.com/) styled kit (shadcn-style components in
`app/src/components/ui`). Pages: calculator at `/`, game data at `/data/`; German at
`/de/...`. The app is made for desktop screens (1024 px and wider): the game runs on a
desktop PC.

The calculator page goes from left to right: weapon, mods, armor (with the hide of each
part), cradle overrides, the target and manual bonuses in the left column, the result in the right column (always in view). A build can be saved under a
name, and two builds can be compared (the result shows the difference to build B). The
target (training dummy, normal, elite, leader, boss; species; status; DMG reduction and
resistances) decides which bonuses count (see [research notes](docs/research.md#target)).
The result is a combat simulation: a fight shot by shot (default 60 s) that
runs the logic trees of the weapon trait, the mods, the armor and the cradle (stacks, durations, last
bullet, reloads, counters), with DPS over time and the damage by source (see
[research notes](docs/research.md#simulation)); the damage per hit comes from the game's
formula, and the details show the averages without special mechanics. The inventory holds the player's own
weapons, mods and armor parts: when a slot is filled, the picker shows them first. Builds and
inventory stay in the browser (`localStorage`); they can be exported to a JSON file and
imported from one.

The data code in `app/src/lib/` has no framework dependency:

| File | Purpose |
|---|---|
| `npk.ts`, `zstd.ts`, `marshal.ts`, `bindict.ts` | file formats |
| `extract.ts`, `extract.worker.ts`, `run-extract.ts` | extraction in a web worker |
| `store.ts` | IndexedDB cache with a fingerprint of the game files; two versions (active and previous) in two slots |
| `versions.ts` | which version becomes active after an update, switching, fallback notices (pure functions) |
| `validate.ts` | checks freshly extracted data (decode all tables, run the loaders, minimum counts) before it is stored |
| `folder.ts` | folder access (File System Access API or `webkitdirectory`) |
| `data.ts` | `table(name)`, `translator(lang)`, `localize()`, `iconUrl(name)` for the UI |
| `icons.ts` | weapon and mod icons from the resource archives (PVR/DXT5 to PNG) |
| `weapons.ts` | ranged weapons: tiers, stars, fire rate, magazine, falloff, pellets |
| `damage.ts` | damage model: hits, keyword damage, averages, burst and sustained DPS |
| `target.ts` | the target: enemy classes, species, statuses, presets, which bonuses count |
| `sim-tree.ts`, `simulation.ts`, `run-sim.ts`, `sim.worker.ts` | combat simulation: logic tree interpreter, a fight shot by shot, Monte Carlo runs in a worker |
| `mods.ts` | mods: slots, levels, sub-attributes, core effects, shiny effects |
| `buff-effects.ts` | mod effects evaluated from the buff logic trees |
| `keywords.ts` | weapon trait keywords (Shrapnel, Burn, ...): base values, triggers |
| `armor.ts` | armor parts, sets and their effects; Psi Intensity and HP of the parts |
| `hides.ts` | hides in armor parts: effect per slot, HP / Psi Intensity bonus by quality (assumed) |
| `cradle.ts` | cradle overrides (8 slots): texts, effects, weapon-type checks |
| `text.ts` | `cleanText`: removes the game's text markup (plain texts) |
| `rich-text.ts` | `parseRichText`: the markup as paragraphs and segments (numbers, keywords, terms) for the trait, mod and armor texts |
| `builds.ts` | builds, saved builds and inventory: data, `localStorage` (with migration), export / import |

Deployment: `.github/workflows/deploy.yml` builds and publishes the site on every push
to `main` (repository settings: Pages, source "GitHub Actions").

## Python tools

Needs Python 3.11 and `zstandard`:

```bash
python3 -m venv .venv && .venv/bin/pip install zstandard
.venv/bin/python tools/extract_scripts.py   # gamefiles/*.npk -> gamefiles/scripts_out
.venv/bin/python tools/dump_json.py         # bindict tables and Python data modules -> gamefiles/json
.venv/bin/python tools/opcode_map.py --verify app/src/lib/opcode-map.json   # opcode table still current?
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
