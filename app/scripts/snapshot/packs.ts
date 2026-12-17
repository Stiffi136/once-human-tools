/**
 * How the generator cuts the kept keys into packs: by the pages that read them, so that a page
 * loads only packs whose keys it reads (docs/data-snapshot.md, section 3).
 *
 *  - The texts of a language: one pack "texts-<lang>" (the translator needs all of them at once).
 *  - A large key (BIG_KEY or more, e.g. the item table): a pack of its own, named after it
 *    ("item-data"), so that a page that does not read it does not load it with other keys.
 *  - The other keys by their readers (select.ts traceReads): keys with the same set of readers
 *    share a pack. One reader: the pack has its name ("calc", "entity-item"); several: "shared-"
 *    and a hash of the set. Keys that no page reads at once (trees and behaviours that only the
 *    simulation reaches, literal keys): "rest-<group>" by their prefix (packOf).
 *  - Packs smaller than SMALL_PACK (unpacked) are merged into one pack "small": a page loads at most
 *    that much it does not need, instead of many requests of a few KB.
 */
import crypto from "node:crypto";
import { packOf } from "../../src/lib/snapshot-format";
import type { Reader } from "./select";

/** A key of this size (unpacked bytes) or more gets a pack of its own. */
export const BIG_KEY = 1_000_000;
/** Packs smaller than this (unpacked bytes) go into the pack "small". */
export const SMALL_PACK = 64_000;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * The pack of every key: `sizes` (unpacked bytes) and `readers` per key; the texts keys
 * ("texts/<lang>") go to "texts-<lang>". Deterministic: the same keys and readers give the same
 * packs.
 */
export function planPacks(
  sizes: Map<string, number>,
  readers: Map<string, Set<Reader>>,
): Map<string, string> {
  const groups = new Map<string, string[]>();
  const add = (name: string, key: string) =>
    groups.set(name, [...(groups.get(name) ?? []), key]);
  const fixed = new Set<string>();
  for (const key of [...sizes.keys()].sort()) {
    const who = [...(readers.get(key) ?? [])].sort();
    if (key.startsWith("texts/")) {
      add(packOf(key), key);
      fixed.add(packOf(key));
    } else if (who.length && sizes.get(key)! >= BIG_KEY) {
      const name = slug(key.slice(key.lastIndexOf("/") + 1));
      add(name, key);
      fixed.add(name);
    } else if (!who.length) add(`rest-${packOf(key)}`, key);
    else if (who.length === 1) add(slug(who[0]), key);
    else {
      const sig = crypto
        .createHash("sha256")
        .update(who.join(","))
        .digest("hex")
        .slice(0, 8);
      add(`shared-${sig}`, key);
    }
  }
  const out = new Map<string, string>();
  for (const [name, keys] of groups) {
    const size = keys.reduce((s, k) => s + sizes.get(k)!, 0);
    const pack = !fixed.has(name) && size < SMALL_PACK ? "small" : name;
    for (const k of keys) out.set(k, pack);
  }
  return out;
}

/** The readers of each pack (for the size report): the readers of its keys. */
export function packReaders(
  plan: Map<string, string>,
  readers: Map<string, Set<Reader>>,
): Map<string, Set<Reader>> {
  const out = new Map<string, Set<Reader>>();
  for (const [key, pack] of plan) {
    const s = out.get(pack) ?? new Set<Reader>();
    for (const r of readers.get(key) ?? []) s.add(r);
    out.set(pack, s);
  }
  return out;
}
