# Share links

A build can travel as a link: "Share link" in the build bar of the calculator makes it, and whoever
opens it gets a dialog to take the build over. The code is in `app/src/lib/share.ts` (format, no
framework code) and `app/src/components/calculator/share-ui.tsx` (the two dialogs); the calculator
(`calculator.tsx`) owns the state and the actions.

## Address

```
https://<site>/<base>/[de/]calculator/#b=<version>.<payload>
```

- The build is in the hash fragment: browsers do not send it to the server, and the static site
  needs no route for it.
- `shareUrl(build, lang)` makes the whole link: the calculator page (`routes.calculator(lang)` of
  `app/src/site-routes.ts`, so with the base path and the language of the page that made it) and the
  hash. `site-routes.ts` is the one place of the path of the calculator page and of the prefix `#b=`.
- A link with the address of the landing page (`/<base>/[de/]#b=…`, where the calculator was at
  first) still works: the landing page sends it on to the calculator with the same hash
  (`shareRedirectScript`, see [development guide](development.md#pages-and-routes)).
- The calculator page reads the hash when it starts and on `hashchange` (a link pasted into the
  address bar of an open tab only changes the hash). The dialog shows when the calculator has its
  game data. After a choice (or Escape) the hash leaves the address (`history.replaceState`), so a
  reload does not ask again.
- The payload has no texts: the dialog and the names are in the language of the page that opens it
  (`/` English, `/de/` German).

## Payload (version 1)

1. **Compact JSON** of the build (`packBuild`):
   - short keys (`w` weapon, `m` mods, `a` armor, `c` cradle, `d` deviation, `l` loadout,
     `k` calibration, `am` ammunition, `f` food, `g` target, `x` simulation, `sc` scenario,
     `b` bonuses, `wc` wildcards; the tables `TOP`, `MOD`, `ARMOR_SLOT`, … in `share.ts`);
   - every value that equals the default of `defaultBuild()` is left out (an empty build is `{}`);
   - slot lists in the fixed slot order (`MOD_SLOTS`, `ARMOR_SLOTS`, 8 cradle slots), `0` or `null`
     for an empty slot, the empty slots at the end left out;
   - a string that is a number and gives back the same string (`"13234301"`, `"60"`, `"0.5"`) is a
     number; `"01"`, `"-0"`, `""` and `"12,5"` stay strings;
   - booleans are `1` / `0`; effect settings `[stacks]`, `[stacks, uptime]` or
     `[stacks, uptime, 0]` (off); own bonuses `[bucket, value]`.
2. **deflate-raw** (`CompressionStream`).
3. **base64url** without padding.

Not in the link: the name of the build, the time of the save, the inventory, the saved builds and the
comparison.

Lengths of the hash (`tests/share.test.ts`): an empty build 11 characters; a typical build (weapon,
7 mods, 6 armor parts with hides, 8 cradle overrides, deviation with 2 traits, calibration, 2 foods)
279; a full build (also every effect setting, own bonuses, an enemy target, the secondary and melee
weapon with a manual plan, scenario, simulation, wildcards) 1,309. A build made in the browser check
(weapon, secondary and melee weapon, 8 mods, 5 armor parts, 3 overrides, deviation, food) was about
400 characters with the address.

## Reading a link

`decodeShare(hash)` throws a `ShareError`:

| Code | When | Message |
|---|---|---|
| `broken` | no `<version>.<payload>`, version 0, characters outside base64url, a broken deflate stream, no UTF-8, no JSON, JSON that is no object | "This link cannot be read …" |
| `newer` | a version above `SHARE_VERSION` | "This link comes from a newer version of the app …" |
| `too-large` | a payload of more than 16,000 characters (`MAX_SHARE_CHARS`), or more than 64 KB unpacked (`MAX_SHARE_BYTES`; the stream stops there: a "zip bomb" of 8 MB costs nothing) | "This link is too large …" |

A readable payload goes through `unpackBuild` (any JSON: wrong types are skipped) and then
`restoreBuild`, the same checks as a stored build (ranges, enums, each override once, the marks of
the wildcards that hold). A changed link can give another build, never a broken one.

**Other data versions.** `dropUnknown(build, knownIds)` checks the ids against the game data in use
(weapons, melee weapons, mods, armor parts, hides, cradle overrides, deviations and traits, food,
calibration blueprints, bullets, enemies). An unknown id leaves its place empty (an unknown
calibration or bullet: the default), and the dialog says "Parts unknown: n". Data that is not loaded
yet (or failed) checks nothing.

## Versions

`SHARE_VERSION` is the version of the payload. Keep it while a change only adds fields with a
default (an older link leaves them out, so it gets the default). Raise it when the meaning of a key
changes, and add the step from the older form to `migrate(raw, version)`; a link of a newer version
is refused with `newer`. The test "keeps every single setting of the build data" changes every leaf
of the build data and checks the round trip: a new field of `BuildData` that `packBuild` does not
know fails it.

## Dialogs

- **Share this build**: the link in a field, its length, "Copy". The link is copied at once with
  `navigator.clipboard`; without a secure context (plain `http` on another host) or without
  permission the field is selected and the text asks for Ctrl+C.
- **Shared build**: weapon (tier, stars), secondary and melee weapon, the number of mods, armor
  parts, overrides and foods, the deviation, and the unknown parts. "Save as a new build and load
  it" (asks first when the build on screen has unsaved changes; the name is the weapon's),
  "Compare as B" (a copy as build B, the comparison opens, the build on screen stays), "Discard".
  A link that cannot be read shows its message and "Close".

Browser check: step "share" of `app/tests/browser/slot-panels-check.js`.
