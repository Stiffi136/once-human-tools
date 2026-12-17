# Knowledge base: guide for agents

The knowledge base (KB) of the web app lives at `/kb/` (English) and `/de/kb/` (German). Its texts
are MDX files in `app/src/content/kb`. Values and game texts are never written into the text: the
files hold placeholders (`<V>`, `<Quote>` …) that the browser fills from the game data in use: the
visitor's own game data or the snapshot of the site ([data snapshot](data-snapshot.md)).
This guide is for AI agents that write or change KB texts or the KB code. Follow it exactly.

## 1. Rules

- MUST: put every number from the game data into a placeholder (`<V>`, `<Stat>`, `<StatTable>`). MUST NOT
  type a value of the game data into the text ("30 %", "10 s", "1,183").
- MUST: quote the game's own text with `<Quote>` when a statement depends on it. MUST NOT copy or
  translate a game text by hand.
- MUST: refer to entities by stable ids (`weapon:13910401`), never by name. Names come from the data
  (`<EntityLink>`). The id goes only into an attribute (`of`), never into the text.
- MUST: write every text twice, `<slug>.en.mdx` and `<slug>.de.mdx`, with the same placeholders (same
  components, same `of`, `field`, `text`, `table`, `row`, `column`, `tkey`, variants and `format`; the
  order and the prose may differ). `entity` and `related` in the frontmatter MUST be the same.
- MUST: run `npm run kb:check` and `npx vitest run tests/kb.test.ts` in `app/` before a commit. Both
  MUST be green.
- MUST: mark every statement that the game data does not prove with `<Callout kind="assumption">`. Name
  the source of other statements as game data only (game text, table and row, id, logic tree of a buff).
- MUST NOT: refer to the damage calculator, its assumptions, its model or its simulation, and MUST NOT
  name repository docs (`docs/research.md`, "research notes") as a source. The KB stands alone: it
  describes only game data and game mechanics. An uncertainty about the game stays in
  `<Callout kind="assumption">`, worded without the calculator ("Whether one swing is enough depends on
  the HP of the cube"). `kb:check` fails on such words in the running text.
- MUST NOT: write raw ids, internal identifiers or magic numbers into the running text. This covers
  numbers with 4 digits or more ("700011", "1,183"), snake_case names (`buff_599002500`,
  `final_dam_add_rate`, `crit_rate`), names of tables and modules (`char_property_data`,
  `formula_data/damage_formula`) and functions (`get_expect_rate`), also in inline code, code blocks, titles,
  summaries and the fallback text of `<EntityLink>`. Refer to an entity with `<EntityLink of="…">` and its
  game name ("Crit Rate", not `crit_rate`); write a value as a placeholder (`<V of="unit:700011"
  field="hpPsiFactor" />`). The only place for tables, rows and ids as text is `<Sources>` (and the
  attributes of the components). `kb:check` fails on 4-digit numbers and snake_case names in the text.
- MUST NOT: speculate without marking it. MUST NOT invent mechanics, ids, keys or translations.
- Community sources (guides, Reddit, Steam, videos, developer posts outside the game data) MAY be named,
  but only in their own section ("Community observations" / "Community-Beobachtungen") at the end of the
  text, as plain Markdown links (`[Reddit, 2024-09](https://…)`) with the date as `YYYY-MM` or `YYYY-MM-DD`.
  They are not game data: never in `<V>` or turquoise, never the source of a value, and a statement that
  rests only on them is an observation or `<Callout kind="assumption">`. Keep a short quote of such a source
  in quotation marks, unchanged (no `<Quote>`). ISO dates are the only 4-digit numbers that `kb:check` allows
  in the text.
- MUST NOT: copy game data (tables, JSON, translated texts, icons) into the repository or the build.
  `gamefiles/` stays local. The only game data of the site is the snapshot of the branch
  `data-snapshot`, made by its generator ([data snapshot](data-snapshot.md)); never by hand, never on
  `main`.
- MUST NOT: import anything in an MDX file. The components come from `app/src/components/kb/mdx.tsx`.
- MUST NOT: use a `<Quote tkey>` (translation key) when `of`+`text` or `table`+`row`+`column` works.
- Style: English texts in plain technical English (short sentences, active voice, simple tenses). German
  texts in the same plain style, "du" form. An entity text: 150–400 words. An article: 300–900 words.
  Headings `##` and `###` only (the page has the title). No emojis.

## 2. Workflow

1. Find the data. `cd app && npm run kb:find -- <word>` lists the entities whose English or German name
   contains the word, with their reference, fields and values, texts and tables. Add `--kind <kind>` to
   narrow, `--cells` for game texts in the translation tables and the table cells that use them. See
   section 6.
2. Write the values only as placeholders (section 4). Check the default variant (tier, star, level) of
   each value; set it when the text needs another one.
3. Back statements with quotes (`<Quote>`) or sources (`<Sources>`). Mark assumptions about the game.
4. Write the English and the German file with identical placeholders (templates: section 5).
5. Run in `app/`: `npm run kb:check`, `npx vitest run tests/kb.test.ts`. Fix every error (section 7).
   For new components or routes also run `npx tsc --noEmit -p .`, `npx eslint "src/**/*.ts*"`,
   `npx vitest run` and the build.
6. Commit with an English message ("KB: Kukri page"). Do not push unless told.

## 3. Files, addresses, frontmatter

| File | Page | Use |
|---|---|---|
| `app/src/content/kb/articles/<slug>.<lang>.mdx` | `/kb/articles/<slug>/` | topic article (mechanics, formulas) |
| `app/src/content/kb/<kind>/<slug>.<lang>.mdx` | `/kb/<kind>/<slug>/`; `/kb/<kind>/?id=<id>` shows it too | text of an entity page (below the values) |
| — | `/kb/<kind>/?id=<id>` | automatic page of every entity (no file needed) |
| — | `/kb/<kind>/`, `/kb/` | list of a kind, start page |

`<slug>`: lower case letters, digits, `-` (the English name: `kukri`, `ferocious-charge`). `<lang>`:
`en` or `de`. A new file is a new static page at the next build.

Frontmatter (YAML):

| Key | Required | Value |
|---|---|---|
| `title` | yes | page title (in the language of the file) |
| `summary` | yes (warning) | one sentence for lists and the page description |
| `entity` | entity texts only | `<kind>:<id>`; the kind MUST be the folder |
| `tags` | no | list of words, e.g. `[melee, kill effects]` |
| `related` | no | list of references, shown beside the article, e.g. `[buff:590002400, item:30152190]` |

## 4. Syntax reference

References: `<kind>:<id>`. Kinds: `weapon`, `mod`, `armor`, `set`, `calibration`, `buff`, `food`, `hide`,
`deviation`, `item`, `unit`, `enemy`, `dungeon`, `attr`, `formula`, `param`. Numbers in attributes use braces: `tier={5}`.

| Component | Attributes | Shows |
|---|---|---|
| `<V of field [tier] [star] [level] [format] />` | `of` reference, `field` (section 4.2) | a value in the line: `1,183` |
| `<Stat of field [tier] [star] [level] [format] [label] />` | as `<V>`; `label` replaces the field name | a small card with name and value |
| `<StatTable of fields="a, b" [tier] [star] [level] />` | fields as a comma list | name/value list |
| `<StatTable of table="tiers" />` | a table or a list of the kind (section 4.2) | rows per tier, star or level; a list: rows per item (body parts, phases …) |
| `<Quote of text [tier] [star] [level] [inline] [bullets] />` | a text of the kind (section 4.2) | the game text, its highlights and source |
| `<Quote table row column [inline] />` | table without `data/` (`item_data`, `buff/buff_data`), row key, column | a game text from a table cell; `desc_value` of the row fills `{1}` … |
| `<Quote tkey="<Chinese source text>" />` | key of `translate_data_<lang>` | last resort: keys change with updates (kb:check warns) |
| `<EntityLink of [icon={false}]>fallback</EntityLink>` | children: text without game data | icon and current name, link to the entity page |
| `<Callout [kind] [title]>…</Callout>` | `kind`: `note` (default), `tip`, `warning`, `assumption` | a box; `assumption` for unproven statements |
| `<Sources of="ref ref …">[more text]</Sources>` | references, space or comma separated | the tables and rows of the entities |
| `[text](/kb/articles/x/)` | a path that starts with `/` | link in the page language, with the base path |

Formats (`format`): `pct` (0.15 → `15 %`), `pct100` (15 → `15 %`), `s`, `m`, `x` (`×1.25`), `number`
(`1,183`), `id` (no grouping), `text`. Default: the format of the field. Buff values (`value1` …) are
already in percent when the text shows percent: use `format="pct100"`.

Variants: `tier` (1–5), `star` (1–6), `level` (mod level 1–17, buff level, deviation Skill Rating 1–5).
A field uses only the variants listed for it; a variant that is not given takes the default of the
entity (weapons and armor: highest tier, star 1; mods: highest level; buffs: first level; deviations:
rating 5). The tooltip of a value names its variant and source.

States (no setting needed): while the data loads a grey bar; without game data `—` (and a banner with
"Load game data"); an id that is not in the data `—` with the badge "not in your data"; a wrong field
`?field` in red.

Game texts without a translation: when the game has no text in the language of the page (or only a
Chinese one), the page shows the English text with the small note "(English game text)"; only a text
that English does not have either is shown as the source text. This holds for every game text of the
knowledge base and the calculator (`textLookup` of `app/src/lib/game-texts.ts`, the note: `RichView.fallback`
and the `GameText` component). A `<Quote tkey>` whose key is in no translation table shows the key with
the badge "not in your data".

### 4.2 Fields, texts and tables of the registry

Source: `app/src/lib/kb/registry.ts`. `kb:find` prints the values of one entity.

#### `weapon`

| Field | Format | Variants | Value |
|---|---|---|---|
| `attack` | number | tier, star | Attack per bullet or hit (tier × star factor), rounded |
| `attackRatio` | x | star | damage factor of the star |
| `critRate` | pct | star | crit rate of the star |
| `critDmg` | pct | star | crit DMG of the star |
| `weakspotDmg` | pct | star | weakspot DMG of the star |
| `calibrationSlots` | number | star | calibration slots (guns) |
| `rpm` | number | — | fire rate (guns) |
| `magazine` | number | — | magazine (guns) |
| `reload` | s | — | reload time (guns) |
| `range` | m | — | range (guns) |
| `pellets` | number | — | pellets per shot (guns) |
| `falloffFull` | m | — | full damage up to (guns) |
| `falloffMin` | m | — | minimum damage from (guns) |
| `falloffFactor` | pct | — | damage factor at the minimum (guns) |
| `shotInterval` | s | — | fire interval of the default fire mode (guns; burst: bullets × burst interval + single interval) |
| `boltTime` | s | — | time of a bolt pull or pump (guns with a bolt) |
| `shotsPerBolt` | number | — | a bolt pull after every n-th shot (guns with a bolt) |
| `shotCycle` | s | — | mean seconds per shot: fire interval + bolt pull / shots per bolt pull (60 / fire rate) |
| `cycleRpm` | number | — | shots per minute of the cycle (60 / seconds per shot, not rounded like the card) |
| `rapidCycle` | s | level | mean seconds per shot with the Rapid Shot Style of the weapon type (level 1 rare, 2 epic, 3 legendary; see the fire cycle article) |
| `rapidRpm` | number | level | shots per minute with the Rapid Shot Style of the level |
| `cancelRpm` | number | — | shots per minute if the fire step before each bolt pull is skipped: 60 / max(interval, bolt pull) (guns with a bolt) |
| `rapidCancelRpm` | number | level | the same with the Rapid Shot Style of the level |
| `heavyRate` | x | — | heavy attack factor (melee) |
| `comboRates` | text | — | light combo factors (melee) |
| `speed` | text | — | attack speed text (melee) |
| `reach` | text | — | reach text (melee) |
| `equipTime` | s | — | draw time in a switch |
| `unequipTime` | s | — | holster time in a switch |
| `trait` | text | — | trait name (name of the trait buff) |
| `type` | text | — | weapon type |

Texts: `trait`, `flavor`.
Tables: `tiers`, `stars`.

#### `mod`

| Field | Format | Variants | Value |
|---|---|---|---|
| `slot` | text | — | slot (UI label) |
| `frame` | text | — | variant name (<Wild> …) |
| `core` | text | — | name of the core effect (the group of the game's mod overview) |
| `coreLevel` | number | level | core effect level (1–5) at a mod level |
| `maxLevel` | number | — | highest mod level |
| `item` | id | — | item number |

Texts: `core` (level), `shiny`, `sub1` (level), `sub2` (level), `sub3` (level), `sub4` (level).

#### `armor`

| Field | Format | Variants | Value |
|---|---|---|---|
| `slot` | text | — | slot (UI label) |
| `keyGear` | text | — | Key Gear: yes or no (UI label) |
| `set` | text | — | set name |
| `hp` | number | tier, star | HP |
| `psi` | number | tier, star | Psi Intensity |
| `skill` | text | — | name of the unique effect |

Texts: `skill`.
Tables: `tiers`.

#### `set`

| Field | Format | Variants | Value |
|---|---|---|---|
| `pieces` | number | — | number of parts |

Texts: `bonus1`, `bonus2`, `bonus3`, `bonus4`.

#### `calibration`

| Field | Format | Variants | Value |
|---|---|---|---|
| `style` | text | — | style name |
| `attackMin` | pct | — | Attack roll from |
| `attackMax` | pct | — | Attack roll up to |
| `subs` | number | — | sub-attributes in the pool |
| `seasonal` | text | — | seasonal (UI label) |
| `fireRate` | pct | — | Fire Rate of the style (its logic tree; `—` if none) |
| `boltSpeed` | pct | — | Bolt-pulling Speed of the style |
| `postFireDelay` | pct | — | Post-Fire Delay reduction of the style |
| `reloadEff` | pct | — | Reload Efficiency of the style |
| `styleAttack` | pct | — | Attack change of the style (share of the base value) |

Texts: `style`.

#### `ammo`

A bullet that the guns of the game load (the calibers of the guns, not the turrets'). Id: the item
number (the same as of the `item` entity).

| Field | Format | Variants | Value |
|---|---|---|---|
| `attackBonus` | pct | — | Attack bonus of the bullet (affix D0101; `—` if none) |
| `psiBonus` | pct | — | Psi Intensity bonus (affix D4101) |
| `guns` | number | — | guns that can load it |

Texts: `desc` (the item text), `effect` (the text of the passive buff, if any).

#### `buff`

| Field | Format | Variants | Value |
|---|---|---|---|
| `duration` | s | — | life_time (or UI label permanent) |
| `maxStacks` | number | — | max. stacks |
| `levels` | number | — | number of levels |
| `type` | text | — | buff type text |
| `value1` | number | level | display value {1} of the description |
| `value2` | number | level | display value {2} |
| `value3` | number | level | display value {3} |
| `value4` | number | level | display value {4} |
| `value5` | number | level | display value {5} |

Texts: `desc` (level).

#### `food`

| Field | Format | Variants | Value |
|---|---|---|---|
| `kind` | text | — | food or drink (UI label) |
| `duration` | s | — | buff duration |
| `effect` | text | — | name of the buff |

Texts: `effect`.

#### `hide`

| Field | Format | Variants | Value |
|---|---|---|---|
| `statBonus` | pct | — | HP and Psi Intensity bonus on the part |

Texts: `helmet`, `mask`, `top`, `gloves`, `bottoms`, `shoes`.

#### `deviation`

| Field | Format | Variants | Value |
|---|---|---|---|
| `battle` | text | — | name of the battle skill (the player's skill since December 2025) |
| `ultimate` | text | — | name of the ultimate |
| `skill` | text | — | name of the automatic attack (only in "Deviation: Survive, Capture, Preserve") |
| `control` | text | — | name of the control skill (only in "Deviation: Survive, Capture, Preserve") |
| `powerRegen` | number | — | Deviant Power per second |

Texts: `battle` (level), `ultimate` (level), `skill` (level), `control`. The page shows the battle skill
and the ultimate first; the automatic attack and the command skill have labels that name their only
scenario (research.md, "Combat deviations", "Game scenarios").

#### `item`

| Field | Format | Variants | Value |
|---|---|---|---|
| `type` | text | — | item type text |
| `weight` | number | — | weight |
| `stack` | number | — | stack size |
| `durability` | number | — | durability |
| `crateTierLow` | number | — | dish with a random crate: the counter of the weapon and armor crates it gave lately has to be below this value for the first row of chances (the first limit; `—` for other items) |
| `crateTierHigh` | number | — | the second limit of that counter |
| `crateStackMax` | number | — | most stacks of that counter |
| `crateDecay` | s | — | time until the counter loses one stack |
| `crateLists` | number | — | lists of one reward crate in the game data (one per scenario; the grids show the base list) |

Texts: `desc`, `source`.

The data of the recipes, shops and rewards is read only for the page of one item (`KbKindDef.detail`,
`lib/kb/item-extra.ts`), not for the list. An item without it has none of these lists.
Lists (`<StatTable table>`): `recipe` (slot, ingredient, amount: the choices of the formula that makes the item),
`crateOdds` (crate, the chance of each of the three rows of the counter: a dish whose recipe has an ingredient with a random
crate; read from the logic tree of its buff), `lootWeapon`, `lootArmor`, `lootFood`, `lootMedicine`, `lootAmmo` (item, amount:
the base list of that crate; no chances, the client lists have none), `shops` (a recipe item: waystone of the shop,
currency, price, purchase limit; one row per shop and offer) and `found` (a recipe item: the random finds, from the drop pools
that hold it: place, tier, chance per roll of the pool; the place and the tier come from the plain developer note of the gift).

#### `unit`

A unit or object that an item creates (an ice cube, a bait, a light). Id: `combat_prototype_data` key.
Name: the name of the unit in the game ("Ice Cube"); the item that creates it is in `createdBy` and `related`.

| Field | Format | Variants | Value |
|---|---|---|---|
| `hpPsiFactor` | number | — | HP per point of the Psi Intensity of the owner (HP = factor × Psi Intensity); `—` if the HP follow another rule |
| `lifetime` | s | — | life time of one unit |
| `maxCount` | number | — | the most units that exist at once (`—`: no limit) |
| `createdBy` | text | — | name of the item that creates it |

#### `enemy`

An enemy of the game. Id: the `combat_prototype_data` key of the prototype (one enemy can have several
prototypes: elite, leader and boss versions, other dungeons). The records come from the enemy catalog of the
extraction (the loader of the damage tools). Variant `level`: the level of the enemy (default 50, else the
nearest level with HP). The list filters by class, species, immunity phase and weak spot (section 4.4).

| Field | Format | Variants | Value |
|---|---|---|---|
| `class` | text | — | normal, elite, leader or boss (UI label) |
| `species` | text | — | species (UI label) |
| `hpNovice` | number | level | max HP in the novice mode (`—`: no row at this level) |
| `hpSolo` | number | level | max HP solo |
| `hpSquad` | number | level | max HP in a squad |
| `hpRaid` | number | level | max HP in a base raid |
| `hpTeam2` | number | level | max HP in a squad of 2 players: the squad HP of the level × the players factor of the class (the factor that also adjusts the units of a dungeon by team size); no grade, no scenario factor |
| `hpTeam3` | number | level | the same for 3 players |
| `hpTeam4` | number | level | the same for 4 players |
| `levelMin` | number | — | lowest level with HP |
| `levelMax` | number | — | highest level with HP |
| `gradeMax` | x | — | HP factor of the highest dungeon grade (1–9); `—` without grades |
| `grade99` | x | — | HP factor of the special grade 99 |
| `players4` | x | — | HP factor with four players in the open world |
| `weakRate` | x | — | DMG factor of the best weak spot (`—`: no weak spot) |
| `bodyRate` | x | — | DMG factor of the normal body part with the highest factor |
| `damageReduction` | pct | — | DMG reduction of the start buffs (without a condition) |
| `vulnerability` | pct | — | vulnerability of the start buffs (without a condition) |
| `phases` | number | — | immunity phases in the start buffs |
| `phaseAt` | pct | — | HP threshold of the first phase that has a threshold and a duration |
| `phaseLock` | pct | — | HP lock of that phase |
| `phaseSeconds` | s | — | duration of that phase |
| `floor` | pct | — | the HP never fall below this share (a lock without an end) |
| `skillReduction` | pct | — | DMG reduction that the skill buffs of the boss give it (`—` for bosses without a listed skill buff) |
| `skillVulnerability` | pct | — | vulnerability that its skill buffs give it |
| `skillVulnerabilitySeconds` | s | — | life time of that vulnerability |

Texts: `codex` (the codex description, if the enemy has an entry).
Tables: `hp` (rows: the first level, every tenth, the last; columns: the four modes).
Lists (`<StatTable table>`): `parts` (body part, type, DMG factor), `defense` (attribute, value, buff,
condition: every change of the start buffs), `phases` (kind, HP threshold or "cast by a skill", HP lock,
duration or "until a mechanic ends it", buff), `grades` (grade, HP factor), `players` (players, HP factor),
`stages` (scenario difficulty, where it applies, HP factor at the default level), `skills` (skill phase,
attribute, value, duration of the effects that skill buffs have on the boss itself).

Body parts: the game data names a part only with an identifier (`body_name`: `head_m`, `left_leg`,
`weakness_l`), and has no display name for it (no table or translation is keyed by it; `part_hp_bar_name`,
the name on the HP bar of a part with its own HP, exists for 23 of 1,650 parts and is not in the enemy
catalog). The pages show a name that is derived from the identifier ("Head (middle)", "Kopf (Mitte)",
`app/src/lib/enemy-parts.ts`: a small vocabulary, a side, a number; texts in the asset `app`, `part.*`)
with the identifier as a tooltip; an identifier with an unknown word stays as it is. The calculator's part
selection shows the same names. In a text, write about "the three heads" or "the weak spot", not the identifier.

The skill buffs are the one part of the enemy data that is not read from the prototype: the buffs that a boss
skill casts on its caster are listed per prototype in `ENEMY_SKILL_BUFFS` (`lib/kb/registry.ts`, today only the
Hard version of The Echo, 421111) because the AI trees and behaviour files that name them are not read by the
app. Their effects (attribute, value, life time) come from the logic trees of the buffs. Add a prototype there
only with a source in the behaviour files and a test.

#### `dungeon`

A dungeon or instance with a name (`dungeon_config_data`). Id: `dun_no`. The list shows the difficulty text as its
type; it sorts and filters the difficulties in the game's order (`difficulty_val`: Normal, Hard, Pro, Nightmare). The boss and the time limit are not in this table (they are in the level files): name the boss with
`<EntityLink of="enemy:…">` and quote the task text of the fight with `<Quote tkey>`.

| Field | Format | Variants | Value |
|---|---|---|---|
| `difficulty` | text | — | difficulty (game text: Normal, Hard …) |
| `level` | number | — | level of the enemies (`monster_level`; `—` if 0) |
| `recommendedLevel` | number | — | recommended player level |
| `players` | number | — | recommended team size |

Texts: `description`.

#### `attr`

| Field | Format | Variants | Value |
|---|---|---|---|
| `min` | pct or number | — | min_val |
| `max` | pct or number | — | max_val |
| `init` | pct or number | — | init_val |
| `attrId` | id | — | attr_id (E01 …) |
| `key` | id | — | attribute key |

#### `formula`

| Field | Format | Variants | Value |
|---|---|---|---|
| `version` | id | — | version of the module |
| `leaves` | number | — | inputs |
| `attackerLeaves` | number | — | inputs of the attacker |
| `targetLeaves` | number | — | inputs of the target |
| `exprs` | number | — | expressions |
| `targets` | number | — | named results |

#### `param`

| Field | Format | Variants | Value |
|---|---|---|---|
| `value` | number | — | value (number, text or game text) |

### 4.3 Colours

Each text colour has one meaning. The tokens are in `app/src/global.css`, the classes in
`app/src/components/common/semantic-colors.ts`.

| Colour | Token | Meaning | Where |
|---|---|---|---|
| Turquoise | `data-ref` | a value from the game data (in the KB always with its source as a tooltip; in the calculator also values calculated from it) | `<V>`, `<Stat>`, `<StatTable>`, numeric list cells, effect values in the calculator |
| Light pink | `game-highlight` | words and numbers that the game text marks with a colour | `<Quote>`, game texts on entity pages and in the calculator |
| Rose | `game-highlight-warn` | a limit or warning in a game text (the game's reds) | as above |
| Warm grey | `game-highlight-note` | a side note in a game text (the game's sand colour) | as above |
| Gold, underlined | – | a keyword of the game with its explanation | as above |
| Orange | `primary` | links, heading bars, controls | everywhere |
| Grey, green, blue, violet, gold, red | `quality-0` … `quality-5` | the rarity of an item, mod or armor part (name, dot) | item names, pickers, lists (name, rarity column, rarity chips), the rarity badge of an entity page |
| (darker, saturated) | `quality-frame-0` … `quality-frame-5` | border of a tile with this rarity | pickers, lists |

Rules:

- Turquoise = a value from the game data. In the KB it always shows its source (table, row,
  column) as a tooltip; text without a source hint is never turquoise there. In the calculator
  the values calculated from the game data are turquoise too (one colour, no green variant).
  Do not use it for emphasis; write `**bold**`. Status and good/bad marks (green and red deltas,
  state pills) and chart series colours are not values and keep their own colours.
- A highlight of a game text is never turquoise and never orange: the game's colour codes
  (`#c2bfba4`, `#cd1356a`, `#cc4aa80` …) map to the three `game-highlight` tones
  (`toneOfColor` in `app/src/lib/rich-text.ts`). Numbers that the game marks (`30%`, `+20%`) get
  the same pink as marked words: there is no special case for numbers.
- A new component that shows a value from the game data uses `DATA_REF_CLASS` and sets the source as `title`.

#### Rarity colours (the game's own)

The rarity colours are the game's values, fixed in `app/src/global.css` (`--color-quality-N`,
`--color-quality-frame-N`) and used through `app/src/components/common/quality.ts`. Do not use
Tailwind colours (`emerald-400` …) for a rarity.

- Index N = enum `Quality` of `dcs_extend/const/ui_const.pyc`: 0 normal, 1 green, 2 blue, 3 violet,
  4 gold, 5 red. Items: `item_data.quality` is the index (1 fine … 4 legendary). Mods: mod quality − 1
  (`CommonModItemBase.set_mod_part_state` switches the icon to `mod_rarity - 1`; mod quality 1 = normal).
- Name, dot: `client_data/color_style` row `c5` (tint of the mod icons, node `equipment_module_icon`
  and `mods_solt_item`): `9c9f9f`, `7e9e7f`, `5f70a8`, `9987b0`, `d7ba5d`, `aa5e64`. Normal names stay
  in the text colour (the game's `c1[0]` is white).
- Border: row `c2` (frame lines of cards, switch state "rarity" of `achievement_list_item` …):
  `828282`, `20783b`, `4352bb`, `9d42d8`, `d8a449`, `ed434c` (row `c1` is the same with white at 0).
- Other rows, not used here: `c7` (glow, lines and particles of the mod cards, like `c4` a bit darker),
  `c6` (5 steps `5fbc75`, `4387ed`, `8862b3`, `f6b645`, `f55c48`; meme tab), `c8` (pastel; glow of
  the lottery cards), `c3` (monster type icons), `c9` (no user found).
- The rich-text styles for rarity in game texts are `#[k=bb30]` (red) … `#[k=bb35]` (normal), set in
  `ChatHelper` for item links (`RARITY_2_COLOR`). Their RGB values are not in the extracted data, and no
  game text of the data uses them. `#[k=b8]`, `#[k=b9]` … are plain highlights (numbers, names, terms),
  no rarity: they get the `game-highlight` tones.
- Distance (CIEDE2000) of the rarity green `7e9e7f` to the values' turquoise `data-ref` (teal-300): 22.7
  (the old emerald-400: 11.6); to `game-highlight` (pink-300): 48.1. Contrast on `background`
  (zinc-950): 6.7 (green), 4.1 (blue), 6.1 (violet), 10.5 (gold). Do not change the game's colours; if
  turquoise and green still look too similar, move `data-ref` towards blue (cyan-300: 28.4).

### 4.4 Lists: columns, sorting, filters

The list of a kind (`/kb/<kind>/`) comes from the registry: `list` names the columns, `facets` the
filters. The code is in `app/src/lib/kb/list.ts` (sorting, filters, pages, the state in the address; pure
functions with tests) and `app/src/components/kb/kb-list.tsx`.

| Kind | Columns (`list`) | Filters (`facets`) |
|---|---|---|
| `weapon` | type, attack, rpm, magazine, critRate, critDmg, weakspotDmg | type, rarity, keyword (of the trait), ammo (the caliber, named by its plain bullet) |
| `mod` | slot, core, frame | slot, frame (General, Violent …), keyword (weapon mods), core (core effect) |
| `armor` | slot, set, hp, psi | slot, rarity, set, keyGear |
| `set` | pieces | rarity, pieces |
| `calibration` | style, attackMin, attackMax, subs, seasonal | style, rarity, seasonal |
| `ammo` | attackBonus, psiBonus, guns | rarity, weaponType (the guns that load it) |
| `buff` | type, duration, maxStacks, levels | type, source (weapon trait, mod, set bonus, ammunition, food), lasting (a limited time or permanent), icon (yes, no) |
| `food` | kind, effect, duration | kind, rarity, category (what the effect changes) |
| `hide` | statBonus | rarity |
| `deviation` | battle, ultimate | role |
| `item` | type, weight, stack, durability | type, rarity |
| `unit` | createdBy, hpPsiFactor, lifetime, maxCount | — |
| `enemy` | class, species, hpSolo, hpSquad, levelMin, levelMax, weakRate, phases, skillReduction | class, species, phase (has an immunity phase), weak (has a weak spot), skillPhase (a boss skill changes the boss: the list `skills`) |
| `dungeon` | difficulty, recommendedLevel, players, level | difficulty, players (team size), recommendedLevel, level (enemy level) |
| `attr` | attrId, min, max, init | valueKind (rate or number) |
| `formula` | version, leaves, exprs, targets | — |
| `param` | value | valueKind (number, text, list) |

- **Columns.** Every column sorts by a click on its head, also the name, the rarity (kinds with one) and
  the id: numbers by size (first click from the highest), texts by the language of the page (first click
  from A), the rarity in the game's order, rows without a value last. A field can give the order of a UI
  label with `sort` (the slots and the enemy classes in the game's order, "permanent" after every
  duration). The columns are in the order of their importance: a window below 1280 px shows the first
  three, below 1536 px the first five. The list shows 100 rows per page.
- **Filters.** An id of `facets` is a field, a filter of `filters` (a value that is no field: `get`, or
  `load` when it needs other tables; `deferred: true` when it reads other kinds, so the page shows the
  list first and adds the filter then), or `rarity`. A kind with a `quality` gets the rarity filter at the
  end when `facets` does not place it. A filter can have several values per record (the roles of a
  deviation). The list shows a filter that has two or more options and at most one option per two
  records; options with the same text are one option. Seven options or fewer are chips, more are a list
  with a search. Several options of one filter: any of them; several filters: all of them. Each option
  shows how many rows it would give.
- **Option keys.** An option has a key that does not depend on the language: the number, the last part
  of a UI label (`helmet`), an id of the game data (the keyword status `301`, the item number of a
  bullet), else `t` and a hash of the game text's source text. So a link with filters works in English
  and German, and the language switch keeps the query.
- **The address.** The search, the filters, the sorting and the page are in the query of the address:
  `/kb/weapon/?q=kuk&type=tuylh0g&rarity=4,3&sort=attack&dir=desc&page=2` (`q`, one parameter per filter
  with its option keys, `sort` = `name`, `rarity`, `id` or a column, `dir` = `asc` or `desc`, `page`).
  The plain list has no query. The page writes the query with `history.replaceState` (no new history
  entry) and reads it when the list opens: a reload, a link, "back" and the language switch show the
  same list. What a list does not have (an old filter, an unknown option) is left out. A filter id MUST
  NOT be `id`, `q`, `sort`, `dir` or `page`.
- **Large lists.** The items have 34,582 rows. A row of `KbResolver.list` holds only its id, name,
  rarity and filter keys; its icons and cells are made when the row is shown or sorted by a column
  (as JSON a row is plain data with all of them). Game texts of types are translated once per source
  text. A `deferred` filter starts after the rows and their icons are on the page, its loaders one
  after the other. Keep it this way: do not read a field of every record when the list opens.
- **Precomputed lists** (`lib/kb/list-cache.ts`). `KbResolver.fullList` makes the complete list of a kind
  (all filters, as the page has it after the `deferred` ones), `encodeListView` stores it compactly (texts
  and sources once, cells per column), `decodeListView` gives the same view back (rows with lazy cells;
  `lib/kb/list.ts` filters and sorts it). The site build makes every kind in both languages from its
  snapshot with the app's own code (`scripts/kb/site-lists.ts`, plugin `kbLists` in `vite.config.ts`,
  about 5 s; `KB_LISTS=off` leaves them out): a list page with that snapshot loads one file
  (`snapshot/kb-list-<kind>-<lang>-<hash>.json.zst`, `lib/kb/site-lists.ts`) instead of the tables and the
  game texts, for example the weapons 9 kB instead of 7.3 MB, the items 417 kB instead of 3.8 MB. With other
  data (the visitor's own data, the dev server's snapshot) `KbResolver.list` makes the list from the
  tables as before, and the browser keeps the complete list in IndexedDB (`lib/kb/list-store.ts`, kv
  `kb-list:<kind>:<lang>`, with the id of the data version and of the app build; not in the dev server)
  for the next visit. The lists are made by the build, not stored on the branch `data-snapshot`: they
  depend on the code of the registry, which changes more often than the game data. A list may only hold
  plain data: `encodeListView` refuses a cell with fields other than `text`, `enumKey`, `source` and
  `num`. `tests/kb-list-cache.test.ts` checks every kind in both languages against the list of the page
  (rows, cells, filters, sorting, filtering).
- **Tables of an entity page** (`<StatTable table>`, tiers, stars, HP by level, body parts, phases …)
  sort by a click on a column head too (three rows or more): first click, second click the other way,
  third click the order of the game data again. This sorting is not in the address.

## 5. Templates

Entity text, `app/src/content/kb/weapon/<slug>.en.mdx`:

```mdx
---
title: <English name>
summary: <One sentence: what the page explains.>
entity: weapon:<id>
tags: [<tag>]
related: [buff:<id>]
---

## <Trait name>

The <name> has the trait <EntityLink of="buff:<id>"><trait name></EntityLink>. The game describes it like this:

<Quote of="weapon:<id>" text="trait" />

At tier <n> its Attack is <V of="weapon:<id>" field="attack" tier={<n>} />.

<Callout kind="assumption">
<What the data does not prove, and why you think it.>
</Callout>

<Sources of="weapon:<id> buff:<id>" />
```

Entity text, `app/src/content/kb/weapon/<slug>.de.mdx` (same placeholders):

```mdx
---
title: <deutscher Name>
summary: <Ein Satz: was die Seite erklärt.>
entity: weapon:<id>
tags: [<Stichwort>]
related: [buff:<id>]
---

## <Name der Eigenschaft>

Der <Name> hat die Eigenschaft <EntityLink of="buff:<id>"><Name der Eigenschaft></EntityLink>. Das Spiel beschreibt sie so:

<Quote of="weapon:<id>" text="trait" />

Auf Stufe <n> ist sein Angriff <V of="weapon:<id>" field="attack" tier={<n>} />.

<Callout kind="assumption">
<Was die Daten nicht belegen, und warum du es annimmst.>
</Callout>

<Sources of="weapon:<id> buff:<id>" />
```

Article, `app/src/content/kb/articles/<slug>.en.mdx` (German file: same structure and placeholders):

```mdx
---
title: <Title>
summary: <One sentence.>
tags: [mechanics]
related: [formula:damage, attr:crit_rate]
---

<Intro: what the mechanic is, with values: <V of="formula:damage" field="version" />.>

## <Section>

<Statement.> <Quote table="char_property_data" row="crit_rate" column="attr_chs_name" inline />

| Attribute | Maximum |
|---|---|
| <EntityLink of="attr:crit_rate" icon={false}>Crit Rate</EntityLink> | <V of="attr:crit_rate" field="max" /> |

<Sources of="formula:damage attr:crit_rate" />
```

Examples in the repository: `weapon/kukri`, `mod/ferocious-charge`, `enemy/calamity-owl`, `articles/damage-formula`, `articles/enemy-mechanics` (lists of an entity with `<StatTable table>`),
`articles/fire-cycle` (a formula from the game scripts, values of several kinds, community observations).

## 6. Finding ids, fields and quote keys

All commands run in `app/` and need `gamefiles/json` (docs/development.md, "Python tools").

| Goal | Command |
|---|---|
| entity by name (EN or DE) or id, with fields, values, texts, tables, related, sources | `npm run kb:find -- Kukri` |
| only one kind | `npm run kb:find -- "Ferocious Charge" --kind mod` |
| more results | `npm run kb:find -- ice --limit 30` |
| game texts with a word and the table cells that use them (for `<Quote table row column>`) | `npm run kb:find -- "Last-hit" --cells` |
| a table row by hand | `python3 -c "import json;print(json.load(open('../gamefiles/json/game_common/data/item_data.json'))['30152190'])"` |
| research notes on a mechanic (ids, trees; to find ids only, never cite them in the KB) | `grep -n "Wilderness Hunter" ../docs/research.md` |

Ids: `weapon` = blueprint (`gun_blueprint_data`), `mod` = mod code (`new_mod_property_data`), `armor` =
item of the first tier, `set` = `suit_data` key, `buff` = buff id (`buff_level_data`), `item` = `item_data`
key, `unit` = `combat_prototype_data` key of a unit that a throw item creates (`behavior_player_throw_*`),
`food` and `calibration` = item number, `hide` = item number, `deviation` =
`deviation_combat_config_data` key, `enemy` = `combat_prototype_data` key of an enemy, `attr` =
`char_property_data` key (`crit_rate`), `formula` = `damage`,
`param` = key of `global_params_data`.

## 7. Errors and missing data

| Situation | What to do |
|---|---|
| `kb:check` "id not in the game data" | Check the id with `kb:find`. If the game removed it, remove the placeholder or the page, and say so in the commit message. MUST NOT keep a value from memory. |
| `kb:check` "internal identifier" or "magic number" | An id, a snake_case name or a number with 4 digits or more stands in the text. Replace it with `<EntityLink of="…">Name</EntityLink>` (find the name with `kb:find`) or a placeholder. A unit, object or item that the data shows only by its number needs an entity: use a kind (`unit`, `item`) or add one (section 8). Put tables and ids only into `<Sources>`. |
| `kb:check` "has no field / text / table" | Use a field of section 4.2. If the value exists in the data but not in the registry, add the field (section 8); do not hard-code the value. |
| `kb:check` "no value in the game data" | The entity has no value for the field (a melee weapon has no magazine). Remove the placeholder or use another field. |
| `kb:check` "placeholder … missing or different" | Make the EN and DE files use the same placeholders. |
| `kb:check` warning "the game has no German text" | The German page shows the English text of this quote with the note "(English game text)". Fine as it is; quote another cell if one has a German text. |
| `kb:check` "has no German or English translation" | No language of the page has a text for this quote: the page would show the Chinese source text. Quote another cell. |
| `kb:check` "the key is in no translation table" | The `tkey` does not exist (a typo, or a game update changed the source text). Find the new key with `kb:find --cells`. |
| a fact that is not in the data (animation times, server logic) | Write it only with a source (a test in the game) and without a reference to the calculator and inside `<Callout kind="assumption">`. |
| no `gamefiles/json` | `kb:check` runs only the structure checks. Say in the report that the data checks did not run. MUST NOT guess ids. |

## 8. Code: how the KB works

| Path | Content |
|---|---|
| `app/src/lib/kb/types.ts` | kinds, references, formats, the types of the registry |
| `app/src/lib/kb/registry.ts` | per kind: loader (the calculator's loaders), fields, texts, tables, related, sources |
| `app/src/lib/kb/resolve.ts` | `KbResolver`: values, quotes, entity pages, lists (columns, filters with their options), search names as plain data |
| `app/src/lib/kb/list.ts` | lists: sorting, filters, counts of the options, pages, the state in the query of the address (pure functions; section 4.4) |
| `app/src/lib/kb/source.ts`, `source-app.ts` | `KbDataSource`: the data source; in the browser the game data in use (own data in IndexedDB or the snapshot, `lib/data-source.ts`) |
| `app/src/components/kb/` | components: `<V>`, `<Quote>` …, layouts (`kb-layouts.tsx`), entity page, list (`kb-list.tsx`), sortable tables (`kb-sort-table.tsx`), start page and navigation (`kb-home.tsx`, glyphs of the kinds: `kb-kind-icon.tsx`), search, labels (`labels.ts`, asset `kb`) |
| `app/src/content/kb/index.ts` | the MDX files as documents (frontmatter, title, entity) |
| `app/src/routes/[...lang]/kb/` | routes: start page, `[kind]` (list and `?id=`), `[kind]/[slug]` (texts) |
| `app/scripts/kb/` | `kb:check` (`check.ts`, `scan.ts`), `kb:find`, the Node data source (gamefiles/json) |
| `app/tests/kb.test.ts`, `app/tests/kb-list.test.ts` | tests (the second: sorting, filters, pages, the address, the lists of every kind); the data tests skip without `gamefiles/json` |
| `app/tests/browser/kb-check.js` | browser check of the lists and the sortable tables (docs/development.md, "Browser checks") |

A new kind:

1. Add the id to `KB_KINDS` in `lib/kb/types.ts`.
2. Add a `KbKindDef` to `KB_REGISTRY` in `lib/kb/registry.ts`: `load` (reuse a loader of `lib/`),
   `id`, `name`, optional `type`, `icons`, `iconStyle`, `quality`, `defaults`, `ranges`; `fields` (each
   with `format`, `variants`, `get`, `source`, optional `sort`), `texts`, `tables` (rows of a variant),
   `grids` (lists of items that are no variant: rows of cells with a value, its format, a source or a
   link to another entity; `<StatTable table>` shows them too), `main` (fields of the page), `list`
   (columns of the list, the most important first), `facets` and `filters` (the filters of the list,
   section 4.4), `related`, `sources`.
3. Add the names to `components/kb/labels.ts` (kind, kinds, kindInfo, new field, column, filter, text,
   table and list names, UI labels of values and options) and the kind to a group in `KB_GROUPS`
   (`components/kb/kb-home.tsx`: start page and sidebar) and a glyph to `kb-kind-icon.tsx`.
4. `npm run i18n.extract`, then the German texts in `app/i18n/de/kb.json`.
5. Update the tables of this guide (sections 4.2 and 4.4), run `npx vitest run tests/kb.test.ts
   tests/kb-list.test.ts` and the build.

A kind that needs data the cache did not hold yet (the `unit` kind reads the logic trees
`behavior_player_throw_*`) also needs it in `wanted()` of `app/src/lib/extract.ts`. Visitors read their game
data once more to get it; until then the kind is empty. The loader MUST cope with a missing table.

A new field: add it to `fields` of the kind (with a label in `labels.ts` if the name is new) and to
section 4.2. A field returns a number (formatted by `format`), a text, `{ game: <game text> }`, or
`"enum:<key>"` (a UI label of `labels.ts`); `null` when the entity has no value.

Data that only the page of one entity needs (tables the list does not read) goes into `detail` of the kind
(`KbKindDef.detail`, an async function that returns the record with the extra data; `KbResolver.record(ref, true)` runs
it once per entity, for the page and for `<V>`; links and lists use the plain record). Example: the recipes, shops and
rewards of an item (`lib/kb/item-extra.ts`). The tables it reads are part of the snapshot only after the next
`snapshot:update` (the trace of the KB pages reads them).

A new filter of a list: add its id to `facets` of the kind. A field needs nothing more. A value that is
no field goes into `filters` (`get`, or `load` for other tables; an option is `{ key, label, order }`
with a stable key, see section 4.4). Add the name of the filter (`fields` of `labels.ts`, as
`<kind>.<id>` if the name differs by kind) and the UI labels of its options (`enums`), update the table
of section 4.4, and run `npx vitest run tests/kb-list.test.ts` (it checks the filters of every kind).
`npm run snapshot:build` traces what the lists read: a filter that reads a table the snapshot does not
hold yet needs a new snapshot.

The data source: the components get the data only through `KbResolver` and `KB_SOURCE`
(`components/kb/kb-client.ts`) = `appDataSource` (`lib/kb/source-app.ts`). It reads through `data.ts`,
like the calculator: the visitor's own data or the snapshot of the site, whichever is in use
(`lib/data-source.ts`, [data snapshot](data-snapshot.md)); `info().origin` says which. The icons come
from `GameIcon` (`iconUrl`, the same source). A new kind or field that reads data the snapshot does not
hold yet needs a new snapshot (and a higher `SNAPSHOT_SCHEMA`); `npx vitest run tests/snapshot.test.ts`
compares every KB page with the snapshot and with the full data.

Qwik rules (docs/development.md, "Qwik pitfalls"): a `component$` gets plain strings or copies as props, never an MDX
document (`Content` cannot be serialized: pass `kind`/`slug`/`lang`). Links to `?id=` pages are plain
links (`KbLink`): Qwik City drops the query of a client-side navigation to a static page.

The query of a page: a static page knows its query only in the browser, and during a client-side
navigation Qwik City changes its location (`useLocation().url`) before the address of the window.
Read the query with `browserQuery(loc.url)` (`components/kb/paths.ts`: the window's query on the first
load, the location's after a navigation). The list writes its state with `history.replaceState` and
keeps `history.state` (Qwik City's scroll positions), only while the window shows the path of the list.
A link of the navigation to the list that is open reloads the page without the query (the plain list).
The labels of `kbLabels()` are functions: use them in the render function, not inside `useComputed$`
or a task (a QRL cannot capture them).
