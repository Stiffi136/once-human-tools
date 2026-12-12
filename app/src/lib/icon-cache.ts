/**
 * Icons that need not be decoded again (PVR -> PNG is the expensive part of reading the icons):
 * an icon whose `.pvr` and `.pvr.meta` entries have the same path, NPK checksum (`crc`) and size as
 * the entries a cached PNG was made from is taken from that cache. Caches: the active own version
 * (IndexedDB, its icon sources) and the snapshot of the site (its sources). A path that moved to
 * another resource archive is compared by its content, not by its archive.
 */
import type { ItemSource } from "./extract";
import { iconSourcesByKey } from "./icon-pack";
import type { IconLocation } from "./icons";

export interface IconCache {
  /** The entries the cached icons were made from (extract.ts iconSources; keys "icon/<name>"). */
  sources: ItemSource[];
  /** PNG bytes by key; undefined when the cache has no such icon. */
  get(keys: string[]): Promise<(Uint8Array | undefined)[]>;
}

const sig = (e: { path: string; crc?: number | null; size: number }) =>
  e.crc === undefined || e.crc === null ? null : `${e.path.toLowerCase()}:${e.crc}:${e.size}`;

/** The content of a located icon (its .pvr and .pvr.meta entries); null without a checksum. */
export function locationSignature(loc: IconLocation): string | null {
  const a = sig(loc.pvr.entry);
  if (!a) return null;
  if (!loc.meta) return `${a}|-`;
  const b = sig(loc.meta.entry);
  return b ? `${a}|${b}` : null;
}

/** The content signature of every icon key of a list of sources. */
export function sourceSignatures(sources: ItemSource[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, { pvr, meta }] of iconSourcesByKey(sources)) {
    const a = sig(pvr);
    const b = meta ? sig(meta) : "-";
    if (a && b) out.set(key, `${a}|${b}`);
  }
  return out;
}

/**
 * Split the located icons: the ones a cache has with the same entries (PNG bytes), and the rest,
 * which must be decoded. Caches are asked in order; a cache that fails is skipped.
 */
export async function reuseIcons(
  found: Map<string, IconLocation>,
  caches: IconCache[],
): Promise<{ reused: [string, Uint8Array][]; rest: Map<string, IconLocation> }> {
  const rest = new Map(found);
  const reused: [string, Uint8Array][] = [];
  for (const cache of caches) {
    if (!rest.size) break;
    const sigs = sourceSignatures(cache.sources);
    const hit: string[] = [];
    for (const [key, loc] of rest) {
      const s = locationSignature(loc);
      if (s !== null && sigs.get(key) === s) hit.push(key);
    }
    if (!hit.length) continue;
    let got: (Uint8Array | undefined)[];
    try {
      got = await cache.get(hit);
    } catch {
      continue; // e.g. the snapshot cannot be loaded: decode them
    }
    hit.forEach((key, i) => {
      const png = got[i];
      if (!png) return;
      reused.push([key, png.slice()]);
      rest.delete(key);
    });
  }
  return { reused, rest };
}
