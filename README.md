# Once Human Tools

Unofficial fan tools for [Once Human](https://www.oncehuman.game/) players. They read the game
data from your own game installation, so the numbers match the game.

> Fan project. Not affiliated with, endorsed by or connected to Starry Studio or NetEase.

> **Early version.** The tools do not cover the whole game yet. Some effects are only shown as text
> or rest on assumptions, and some numbers were never checked in the game
> ([docs/in-game-checks.md](docs/in-game-checks.md)). Treat the results as a guide, not as the truth.

> **Made with AI.** Most of the code, the documentation and the knowledge base texts were written
> with AI assistants, guided and tested by a human. Expect mistakes; reports are welcome.

**Website:** https://stiffi136.github.io/once-human-tools/

## Features

- **Damage calculator** with a combat simulation: a fight shot by shot (weapon traits, mods, armor,
  cradle, food, combat deviations, weapon switches), DPS over time, builds A/B comparison.
- **Build optimizer:** finds the best mods and armor parts (and more) for a weapon, with the
  simulation as the rating.
- **Replay:** plays the simulated fight in real time with damage numbers, buffs and an event log.
- **Enemies:** the enemies of the game data as the target (HP, body parts, immunity phases,
  time to kill).
- **Share links:** a link with a build in its address, to open, save or compare; no server and
  no account.
- **Knowledge base:** a page for every weapon, mod, armor part, set, buff and item, plus articles.
- **Your own game data in the browser:** pick your game folder and the app reads it locally;
  nothing is uploaded. Until then the site uses a built-in snapshot of the game data. English and
  German; made for desktop screens.

The website: a landing page at `/`, the calculator at `/calculator/`, the knowledge base at `/kb/`
and the game data at `/data/` (German under `/de/`).

## Quick start (developers)

Needs Node.js 24.

```bash
cd app
npm install
npm run dev      # development server
npm test         # unit tests
npm run build    # static site in app/dist (BASE_PATH=/repo-name/ for GitHub Pages)
```

More commands (lint, type check, knowledge base checks, snapshot tools, Python tools) and the
browser checks: [docs/development.md](docs/development.md).

## Game data

The `main` branch contains **no game data**. The built-in snapshot lives on the orphan branch
`data-snapshot` and is built into the site by the deploy workflow. How it is made, its format and
the rules: [docs/data-snapshot.md](docs/data-snapshot.md). Without a snapshot the site still
builds; it then works with the visitor's own game data only.

## Documentation

| Document | Content |
|---|---|
| [docs/development.md](docs/development.md) | commands, repository layout, code layout, Qwik pitfalls, browser checks |
| [docs/research.md](docs/research.md) | research notes on the game's mechanics and formulas |
| [docs/data-format.md](docs/data-format.md) | formats of the game files and the extracted data |
| [docs/data-snapshot.md](docs/data-snapshot.md) | the built-in data snapshot |
| [docs/sharing.md](docs/sharing.md) | share links: address, payload format, limits |
| [docs/knowledge-base.md](docs/knowledge-base.md) | writing knowledge base texts |
| [docs/game-data-sources.md](docs/game-data-sources.md) | where the game files hold which logic |
| [docs/in-game-checks.md](docs/in-game-checks.md) | numbers that only the game can confirm |
| [AGENTS.md](AGENTS.md) | rules for AI agents working in this repository |

## License

[MIT](LICENSE). The game data, names and images of Once Human belong to their owners and are not
covered by this license.
