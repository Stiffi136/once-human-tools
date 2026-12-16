# Agents

Instructions for AI agents in this repository. Read the linked documents before you change their area.

- Overview: [README.md](README.md). Commands, stack, code layout, browser checks: [docs/development.md](docs/development.md). The repository is in English.
- Qwik rule for props of child components (lint rule `local/no-member-prop-to-component`):
  [docs/development.md, "Qwik pitfalls in this project"](docs/development.md#qwik-pitfalls-in-this-project).
- Knowledge base texts (`app/src/content/kb`, MDX with placeholders) and KB code: follow
  [docs/knowledge-base.md](docs/knowledge-base.md) (rules, syntax, templates, workflow, `npm run kb:find`,
  `npm run kb:check`).
- Game mechanics: search the game files before you assume anything; the sources and the rules are in
  [docs/game-data-sources.md](docs/game-data-sources.md).
- Game data: research notes in [docs/research.md](docs/research.md), formats in
  [docs/data-format.md](docs/data-format.md). Game data (`gamefiles/`) MUST NOT go into `main` or
  `app/public`. The only game data of the site is the snapshot on the orphan branch `data-snapshot`
  (fallback data, made by `npm run snapshot:update`): follow [docs/data-snapshot.md](docs/data-snapshot.md)
  (rules, format, update, `SNAPSHOT_DIR`, `SNAPSHOT_SCHEMA`). No push without an instruction.
- Texts of the UI: `t("asset.key@@English")`, German in `app/i18n/de/<asset>.json`, then
  `npm run i18n.extract`. Params only as `key: variable`.
- Numbers that jump (about 10 % or more) or rest on an assumption only the game can settle: add a row to
  [docs/in-game-checks.md](docs/in-game-checks.md) in the same commit.
- Before a commit, in `app/`: `npx tsc --noEmit -p .`, `npx eslint "src/**/*.ts*"`, `npx vitest run`;
  for KB texts also `npm run kb:check`. Run prettier only on the files you changed.
- Browser checks: own port (never 5174), no test files under `app/public`.
