/**
 * The icons of the snapshot from an icon pack (`oh-icons-<svn>.tar`, src/lib/icon-pack.ts) that the
 * data page of the dev server exported, when the game folder has no resource archives. Checks:
 * the game version of the pack is the one of the other game files and the pack was made by an
 * extraction with the same icons (EXTRACT_SCHEMA from ICON_PACK_EXTRACT_MIN on), every file is a valid PNG with its SHA-256 (readIconPack). Icons
 * that the tables want but the pack lacks are reported, not an error (the game lacks some). The PNGs
 * are encoded again by Node: the browser's deflate gives other bytes for the same pixels, and the
 * snapshot must be the same as one made from the resource archives.
 * With `older` (`--older-icons`), a pack of an older game version stands in when no pack of this
 * version exists: after a game update, until the person exports a new pack (the icons of the new
 * items are then missing, and an icon that the update changed keeps its old picture).
 * See docs/data-snapshot.md, "Icons from the browser".
 */
import fs from "node:fs";
import path from "node:path";
import {
  EXTRACT_SCHEMA,
  ICON_PACK_EXTRACT_MIN,
  type ItemSource,
} from "../../src/lib/extract";
import {
  ICON_PACK_FILE,
  IconPackError,
  packSources,
  readIconPack,
  reencodePng,
  type IconPack,
} from "../../src/lib/icon-pack";

export class IconPackMismatch extends Error {}

/** The icon packs at the top level of a game folder (absolute paths, sorted). */
export function findIconPacks(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => ICON_PACK_FILE.test(f))
    .sort()
    .map((f) => path.join(dir, f));
}

export interface PackIcons {
  file: string;
  pack: IconPack;
  /** The wanted icons of the pack, sorted by key, encoded again by Node (reencodePng). */
  icons: [string, Uint8Array][];
  /** Their .pvr and .pvr.meta entries. */
  sources: ItemSource[];
  /** Wanted icons the pack does not have; icons of the pack nobody wants (left out). */
  missing: string[];
  unused: number;
  /** The game version of the pack (older than the game files with `older`). */
  svn: number | null;
}

/**
 * Read the icon pack for the game version `svn` (several packs: the one of this version) and keep
 * the wanted icons. With `older`, the newest pack of an older game version when no pack of `svn`
 * exists. Throws IconPackMismatch when no pack fits, IconPackError when it is damaged.
 */
export async function takeIconPack(
  files: string[],
  svn: number | null,
  wanted: Set<string>,
  log: (line: string) => void = () => {},
  older = false,
): Promise<PackIcons> {
  const read: { file: string; pack: IconPack }[] = [];
  const olders: { file: string; pack: IconPack }[] = [];
  const others: string[] = [];
  for (const file of files) {
    let pack: IconPack;
    try {
      pack = await readIconPack(new Uint8Array(fs.readFileSync(file)));
    } catch (e) {
      if (e instanceof IconPackError)
        throw new IconPackError(`${path.basename(file)}: ${e.message}`);
      throw e;
    }
    const ps = pack.manifest.game.svn;
    if (svn !== null && ps === svn) read.push({ file, pack });
    else {
      if (svn !== null && ps !== null && ps < svn) olders.push({ file, pack });
      others.push(`${path.basename(file)} (game version ${ps ?? "unknown"})`);
    }
  }
  if (svn === null)
    throw new IconPackMismatch(
      "the game version of the game files is unknown (package__npk__version__bin): an icon pack cannot be checked",
    );
  let stand = false;
  if (!read.length && older && olders.length) {
    // the newest older game version stands in (all its packs; the newest export below)
    const best = Math.max(...olders.map((o) => o.pack.manifest.game.svn!));
    read.push(...olders.filter((o) => o.pack.manifest.game.svn === best));
    stand = true;
    log(
      `no icon pack of game version ${svn}: the icons of game version ${best} stand in (--older-icons). Icons of new items are missing, and an icon that the update changed keeps its old picture, until a new icon pack is exported.`,
    );
  }
  if (!read.length)
    throw new IconPackMismatch(
      `no icon pack of game version ${svn}: ${others.join(", ")}. Read the game folder of version ${svn} on the data page of the dev server, export the icon pack again and put it into the game folder${older ? "" : " (or pass --older-icons to take the icons of an older pack until then)"}.`,
    );
  const left = stand
    ? others.filter(
        (o) => !read.some((r) => o.startsWith(path.basename(r.file) + " ")),
      )
    : others;
  if (left.length)
    log(`icon packs of other game versions are left out: ${left.join(", ")}`);
  // several packs of this version: the newest export
  read.sort((a, b) =>
    a.pack.manifest.createdAt < b.pack.manifest.createdAt ? 1 : -1,
  );
  const { file, pack } = read[0];
  // the icons and their sources are the same since ICON_PACK_EXTRACT_MIN (later versions changed other items)
  const xs = pack.manifest.app.extractSchema;
  if (!(xs >= ICON_PACK_EXTRACT_MIN && xs <= EXTRACT_SCHEMA))
    throw new IconPackMismatch(
      `${path.basename(file)} was made by another extraction (EXTRACT_SCHEMA ${xs}, this app ${EXTRACT_SCHEMA}, icon packs from ${ICON_PACK_EXTRACT_MIN}): read the game folder again on the data page of the dev server and export the icon pack again.`,
    );
  const have = new Set(pack.icons.map(([k]) => k));
  // the same pixels, the bytes of Node's encoder: the same files as from the resource archives
  const icons: [string, Uint8Array][] = [];
  for (const [k, png] of pack.icons)
    if (wanted.has(k)) icons.push([k, await reencodePng(png)]);
  const keep = new Set(icons.map(([k]) => k));
  const sources = packSources(pack.manifest).filter((s) => keep.has(s.keys[0]));
  const missing = [...wanted].filter((k) => !have.has(k)).sort();
  return {
    file,
    pack,
    icons,
    sources,
    missing,
    unused: pack.icons.length - icons.length,
    svn: pack.manifest.game.svn,
  };
}
