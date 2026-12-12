/**
 * The export of the icon pack on the data page (dev server only: the page imports this module
 * dynamically behind `import.meta.env.DEV`, so it is not in the production bundle). Reads the icons
 * and their NPK entries of the active own version from IndexedDB and makes `oh-icons-<svn>.tar`
 * (icon-pack.ts). See docs/data-snapshot.md, "Icons from the browser".
 */
import { APP_BUILD } from "./app-build";
import { makeIconPack } from "./icon-pack";
import { allIcons, getIconSources, loadMeta } from "./store";

export interface IconExport {
  name: string;
  blob: Blob;
  icons: number;
  bytes: number;
  svn: number | null;
  /** Stored icons without their entries (left out). */
  withoutSource: number;
}

/** What the export would hold: null without own data; `sources` false for icons of an older app. */
export async function iconExportState(): Promise<{ icons: number; bytes: number; svn: number | null; sources: boolean } | null> {
  const [meta, src] = await Promise.all([loadMeta(), getIconSources()]);
  if (!meta) return null;
  return { icons: meta.icons ?? 0, bytes: meta.iconBytes ?? 0, svn: meta.svn, sources: !!src?.sources.length };
}

export async function exportIconPack(): Promise<IconExport> {
  const [meta, icons, src] = await Promise.all([loadMeta(), allIcons(), getIconSources()]);
  if (!meta) throw new Error("no own game data in this browser");
  if (!src) throw new Error("the stored icons have no archive entries: read the game folder again");
  const made = await makeIconPack({
    meta,
    icons,
    sources: src.sources,
    appBuild: APP_BUILD,
    extractSchema: src.extractSchema,
  });
  return {
    name: made.name,
    blob: new Blob(made.parts as BlobPart[], { type: "application/x-tar" }),
    icons: made.manifest.counts.icons,
    bytes: made.manifest.counts.bytes,
    svn: made.manifest.game.svn,
    withoutSource: made.withoutSource.length,
  };
}

/** Save a file with the download of the browser. */
export function downloadFile(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
