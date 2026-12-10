/**
 * Rows of the effect lists (mod, armor and cradle panels): effects of one course share a row
 * ("Fire Rate +10 %, Weapon DMG +25 %"), and an effect that adds the same value again under one
 * more condition is marked ("doubles while airborne"). No Qwik code here, so it can be tested.
 */
import type { AttrEffect, Condition } from "../../lib/buff-effects";

export interface EffectRowModel<T> {
  /** The effects of the row (one, or the members of a course group). */
  items: T[];
  /**
   * The row adds the same value as another row under more conditions (the game text says
   * "doubles while …"): both count, this one only while its extra condition holds.
   */
  extra: boolean;
}

const condKey = (c: Condition) => `${c.id}/${c.value ?? ""}`;

/** Group the effects of one source into rows (the order of the list is kept). */
export function effectRows<T>(
  list: T[],
  effectOf: (x: T) => AttrEffect,
): EffectRowModel<T>[] {
  const rows: EffectRowModel<T>[] = [];
  const byGroup = new Map<string, EffectRowModel<T>>();
  for (const x of list) {
    const g = effectOf(x).group;
    const prev = g ? byGroup.get(g) : undefined;
    if (prev) {
      prev.items.push(x);
      continue;
    }
    const row = { items: [x], extra: false };
    if (g) byGroup.set(g, row);
    rows.push(row);
  }
  for (const r of rows) {
    if (r.items.length !== 1) continue;
    const e = effectOf(r.items[0]);
    const mine = new Set(e.conditions.map(condKey));
    r.extra = rows.some((o) => {
      if (o === r || o.items.length !== 1) return false;
      const q = effectOf(o.items[0]);
      if (q.attr !== e.attr || q.value !== e.value || q.perStack !== e.perStack)
        return false;
      const theirs = q.conditions.map(condKey);
      return theirs.length < mine.size && theirs.every((k) => mine.has(k));
    });
  }
  return rows;
}

/** A course as numbers for the text: equal steps at equal times, or a single end. */
export interface CourseSummary {
  kind: "steps" | "ends" | "changes";
  /** Seconds between steps (steps), time of the end (ends) or of the last change. */
  seconds: number;
  /** Number of steps. */
  count: number;
  /** Change per step of each member (steps). */
  deltas: number[];
  /** Value after the last step of each member. */
  finals: number[];
}

/** Summary of the course of a row (null without a course). */
export function courseSummary(members: AttrEffect[]): CourseSummary | null {
  const c = members[0]?.course;
  if (!c?.length) return null;
  const finals = members.map(
    (e) => e.value + (e.course ?? []).reduce((a, s) => a + s.delta, 0),
  );
  const last = c[c.length - 1].at;
  if (c.length === 1 && finals.every((x) => Math.abs(x) < 1e-9))
    return { kind: "ends", seconds: c[0].at, count: 1, deltas: [], finals };
  const every = c[0].at;
  const even = c.every((s, i) => Math.abs(s.at - every * (i + 1)) < 1e-6);
  const equal = members.every((e) =>
    (e.course ?? []).every(
      (s) => Math.abs(s.delta - (e.course ?? [])[0].delta) < 1e-9,
    ),
  );
  if (even && equal)
    return {
      kind: "steps",
      seconds: every,
      count: c.length,
      deltas: members.map((e) => e.course![0].delta),
      finals,
    };
  return {
    kind: "changes",
    seconds: last,
    count: c.length,
    deltas: [],
    finals,
  };
}
