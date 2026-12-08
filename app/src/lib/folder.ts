/**
 * Choosing the game folder.
 * Chrome/Edge: File System Access API; the folder handle is kept in IndexedDB,
 *   so a later visit can read the folder again after a game update.
 * Firefox (and others): <input type="file" webkitdirectory>; the folder must be
 *   chosen again after a game update.
 */
import { NEEDED_FILES } from "./extract";
import { RES_ARCHIVE } from "./icons";
import { getKV, setKV } from "./store";

type PermissionMode = { mode: "read" | "readwrite" };
interface DirHandle extends FileSystemDirectoryHandle {
  queryPermission(d: PermissionMode): Promise<PermissionState>;
  requestPermission(d: PermissionMode): Promise<PermissionState>;
}
declare global {
  interface Window {
    showDirectoryPicker?: (o?: { id?: string; mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
  }
}

export type GameFiles = Record<string, File>;

export function hasDirectoryPicker(): boolean {
  return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
}

async function fileAt(dir: FileSystemDirectoryHandle, rel: string): Promise<File | null> {
  const parts = rel.split("/");
  try {
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    return await (await dir.getFileHandle(parts[parts.length - 1])).getFile();
  } catch {
    return null;
  }
}

/** Needed files plus the resource archives (top-level res_*_pack_N.npk, for the icons). */
export async function filesFromHandle(handle: FileSystemDirectoryHandle): Promise<GameFiles> {
  const out: GameFiles = {};
  for (const rel of NEEDED_FILES) {
    const f = await fileAt(handle, rel);
    if (f) out[rel] = f;
  }
  const entries = (handle as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
  try {
    for await (const [name, h] of entries) {
      if (h.kind !== "file" || !RES_ARCHIVE.test(name)) continue;
      try {
        out[name] = await (h as FileSystemFileHandle).getFile();
      } catch {
        // unreadable archive: no icons from it
      }
    }
  } catch {
    // folder cannot be listed: extraction works without icons
  }
  return out;
}

/** From an <input webkitdirectory> file list. */
export function filesFromInput(list: Iterable<File>): GameFiles {
  const out: GameFiles = {};
  for (const f of list) {
    const rel = f.webkitRelativePath.split("/").slice(1).join("/"); // drop the chosen folder's name
    // the list has every file of the game folder: keep only what is needed
    if (NEEDED_FILES.includes(rel) || RES_ARCHIVE.test(rel)) out[rel] = f;
  }
  return out;
}

export async function pickWithHandle(): Promise<FileSystemDirectoryHandle> {
  const handle = await window.showDirectoryPicker!({ id: "once-human", mode: "read" });
  await setKV("dirHandle", handle);
  return handle;
}

/** The saved handle and its permission state, or null. */
export async function savedHandle(): Promise<{ handle: FileSystemDirectoryHandle; state: PermissionState } | null> {
  if (!hasDirectoryPicker()) return null;
  const handle = await getKV<DirHandle>("dirHandle");
  if (!handle) return null;
  return { handle, state: await handle.queryPermission({ mode: "read" }) };
}

/** Needs a user gesture (click). */
export async function requestAccess(handle: FileSystemDirectoryHandle): Promise<boolean> {
  return (await (handle as DirHandle).requestPermission({ mode: "read" })) === "granted";
}
