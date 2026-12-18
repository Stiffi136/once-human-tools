/**
 * The steps and the bar of the data page while the game data is read (pure functions).
 *
 * An incremental reading starts with the step "index" (it compares the indexes with the snapshot).
 * When it cannot go on (another ONCE_HUMAN.exe, an old snapshot) the worker reads everything and
 * reports "exe" next: the list of steps must change back then, else the shown step is not in the list
 * and the bar gets a negative value, which the Progress component rejects while it renders (the page
 * shows the old state until it is reloaded).
 */
import type { Progress } from "./extract";

export type ReadStep = Progress["step"];

const FULL_STEPS: readonly ReadStep[] = ["exe", "tables", "icons", "check", "save"];
const INCREMENTAL_STEPS: readonly ReadStep[] = ["index", "tables", "icons", "check", "save"];

/** The steps of a reading: incremental (indexes) or full (the executable's dictionaries). */
export function readingSteps(incremental: boolean): readonly ReadStep[] {
  return incremental ? INCREMENTAL_STEPS : FULL_STEPS;
}

/** Whether the reading is incremental after a progress report: "index" starts it, "exe" (a fallback to the full reading) ends it. */
export function isIncremental(was: boolean, step: ReadStep): boolean {
  if (step === "index") return true;
  if (step === "exe") return false;
  return was;
}

export interface ReadingPosition {
  /** 1-based; a step that is not in the list counts as the first one. */
  stepNumber: number;
  stepCount: number;
  /** The whole reading, 0..100: each step is an equal part. */
  overall: number;
  /** The progress of the step, 0..100. */
  percent: number;
}

export function readingPosition(steps: readonly ReadStep[], step: ReadStep, done: number): ReadingPosition {
  const d = Number.isFinite(done) ? Math.min(1, Math.max(0, done)) : 0;
  const at = Math.max(0, steps.indexOf(step));
  return {
    stepNumber: at + 1,
    stepCount: steps.length,
    overall: Math.round(((at + d) / steps.length) * 100),
    percent: Math.round(d * 100),
  };
}
