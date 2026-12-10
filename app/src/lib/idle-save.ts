/**
 * Writes to localStorage later: after a short pause and when the browser is idle, so that fast
 * inputs (a slider, typing) write once. Only the last write per key counts; a text that is
 * already stored (or was just read) is not written again. Pending writes are done when the page
 * is hidden or closed. Browser only.
 */
const pending = new Map<string, () => void>();
/** The last text per key: written, waiting, or read at the start (see remember). */
const last = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

/** Do all pending writes now. */
export function flushSaves(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const list = [...pending.values()];
  pending.clear();
  for (const write of list) {
    try {
      write();
    } catch {
      /* storage full or not allowed: the next write tries again */
    }
  }
}

/** The text that the storage holds for a key (read at the start): saveLater skips it. */
export function remember(key: string, text: string): void {
  last.set(key, text);
}

/**
 * Write `text` later (`delay` ms after the last call, then in an idle moment, at most 1 s later);
 * nothing if it is the last text of the key.
 */
export function saveLater(
  key: string,
  text: string,
  write: (text: string) => void,
  delay = 250,
): void {
  if (last.get(key) === text) return;
  last.set(key, text);
  pending.set(key, () => write(text));
  if (!listening && typeof window !== "undefined") {
    listening = true;
    window.addEventListener("pagehide", flushSaves);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushSaves();
    });
  }
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    if (typeof requestIdleCallback === "function")
      requestIdleCallback(flushSaves, { timeout: 1000 });
    else flushSaves();
  }, delay);
}
