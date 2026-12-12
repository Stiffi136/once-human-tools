/**
 * The knowledge base in the browser: one resolver per data version of the data source.
 * KB_SOURCE is the only place that chooses the source (a demo snapshot later replaces it here).
 */
import { KbResolver } from "../../lib/kb/resolve";
import type { KbDataSource } from "../../lib/kb/source";
import { indexedDbSource } from "../../lib/kb/source-app";

export const KB_SOURCE: KbDataSource = indexedDbSource;

let current: { id: string; resolver: KbResolver } | null = null;

/** The resolver of the data in use; null without game data (or without IndexedDB). */
export async function kbResolver(): Promise<KbResolver | null> {
  let info;
  try {
    info = await KB_SOURCE.info();
  } catch {
    return null;
  }
  if (!info) return null;
  if (current?.id !== info.id)
    current = { id: info.id, resolver: new KbResolver(KB_SOURCE, info) };
  return current.resolver;
}
