/**
 * Reading the event log of a simulation (sim-log.ts) for the replay: the state of the fight at a
 * time (weapon in hand, magazine, reload, weapon switch, buffs with stacks and remaining time,
 * bonuses of the effects, damage so far), the times that a single step stops at, and the merged
 * damage number of the game's head bar. Pure functions, no framework code.
 */
import type {
  LogBuff,
  LogCast,
  LogEvent,
  LogHand,
  LogHit,
  LogPlug,
  LogReload,
  LogSwap,
  LogUnit,
  SimLog,
} from "./sim-log";

/** Index of the last entry of `times` (ascending) with a time ≤ t; −1: none. */
export function lastAtOrBefore(times: ArrayLike<number>, t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** A log with what the replay looks up often. */
export interface ReplayIndex {
  log: SimLog;
  /** Start and end of the replay in s (the end is the limit of a truncated log). */
  start: number;
  end: number;
  eventTimes: Float64Array;
  /** The hits in time order, their times, and the counted damage up to and with each hit. */
  hits: LogHit[];
  hitTimes: Float64Array;
  hitSum: Float64Array;
  /** The damage before the fight up to and with each hit (not in the total). */
  preSum: Float64Array;
  handTimes: Float64Array;
  swaps: LogSwap[];
  casts: LogCast[];
  /** The times a single step stops at: every time with an event, ascending, without doubles. */
  stops: Float64Array;
}

export function indexLog(log: SimLog): ReplayIndex {
  const hits = log.events.filter((e): e is LogHit => e.k === "hit");
  const hitSum = new Float64Array(hits.length);
  const preSum = new Float64Array(hits.length);
  let sum = 0;
  let pre = 0;
  hits.forEach((h, i) => {
    if (h.off) pre += h.dmg;
    else sum += h.dmg;
    hitSum[i] = sum;
    preSum[i] = pre;
  });
  const stops: number[] = [];
  for (const e of log.events) if (stops[stops.length - 1] !== e.t) stops.push(e.t);
  return {
    log,
    start: log.start,
    end: log.truncatedAt ?? log.end,
    eventTimes: Float64Array.from(log.events, (e) => e.t),
    hits,
    hitTimes: Float64Array.from(hits, (h) => h.t),
    hitSum,
    preSum,
    handTimes: Float64Array.from(log.hand, (h) => h.t),
    swaps: log.events.filter((e): e is LogSwap => e.k === "swap"),
    casts: log.events.filter((e): e is LogCast => e.k === "cast"),
    stops: Float64Array.from(stops),
  };
}

/** The sum of all counted hits of a log: the total damage of its run. */
export function logTotal(log: SimLog): number {
  let sum = 0;
  for (const e of log.events) if (e.k === "hit" && !e.off) sum += e.dmg;
  return sum;
}

/** Counted damage of the hits up to and at `t`. */
export function damageAt(ix: ReplayIndex, t: number): number {
  const i = lastAtOrBefore(ix.hitTimes, t);
  return i < 0 ? 0 : ix.hitSum[i];
}

/**
 * The HP of the enemy at `t` (its max less the hits up to and at `t`, also before the fight); null:
 * the log has no enemy (a training dummy).
 */
export function enemyHpAt(ix: ReplayIndex, t: number): number | null {
  const e = ix.log.enemy;
  if (!e) return null;
  return Math.max(0, e.hp - damageAt(ix, t) - preDamageAt(ix, t));
}

/** The immunity phase of the enemy at `t` (null: none). */
export function phaseAt(ix: ReplayIndex, t: number): NonNullable<SimLog["enemy"]>["phases"][number] | null {
  for (const p of ix.log.enemy?.phases ?? []) if (p.from <= t && t < p.to) return p;
  return null;
}

/** Damage before the fight (melee attacks of the plan) up to and at `t`. */
export function preDamageAt(ix: ReplayIndex, t: number): number {
  const i = lastAtOrBefore(ix.hitTimes, t);
  return i < 0 ? 0 : ix.preSum[i];
}

const NO_HAND: LogHand = { t: 0, arm: "main", clip: 0, mag: 0 };

/** The weapon in hand and its magazine at `t`. */
export function handAt(ix: ReplayIndex, t: number): LogHand {
  const i = lastAtOrBefore(ix.handTimes, t);
  return ix.log.hand[Math.max(0, i)] ?? NO_HAND;
}

/** The reload that runs at `t` (null: none). */
export function reloadAt(ix: ReplayIndex, t: number): LogReload | null {
  for (const r of ix.log.reloads) if (r.from <= t && t < r.to) return r;
  return null;
}

/** The bolt pull that runs at `t` (null: none; logs of older versions have none). */
export function plugAt(ix: ReplayIndex, t: number): LogPlug | null {
  for (const p of ix.log.plugs ?? []) if (p.from <= t && t < p.to) return p;
  return null;
}

/** The weapon switch that runs at `t` (null: none). */
export function swapAt(ix: ReplayIndex, t: number): LogSwap | null {
  for (const s of ix.swaps) if (s.t <= t && t < s.t + s.time) return s;
  return null;
}

/** A buff at a time: its stacks and the seconds left (null: no end). */
export interface BuffNow {
  buff: LogBuff;
  stacks: number;
  left: number | null;
  /** Seconds of the duration that runs (from the last refresh; null: no end). */
  span: number | null;
}

/** Stacks and end of a buff at `t` (null: not there). */
export function buffAt(b: LogBuff, t: number): BuffNow | null {
  if (t < b.from || t >= b.to) return null;
  let k = 0;
  for (let i = 1; i < b.steps.length && b.steps[i][0] <= t; i++) k = i;
  const [since, stacks, until] = b.steps[k];
  // the duration that runs began at the last step that moved the end
  let begin = since;
  for (let i = k; i > 0 && b.steps[i - 1][2] === until; i--) begin = b.steps[i - 1][0];
  return {
    buff: b,
    stacks,
    left: until === null ? null : Math.max(0, until - t),
    span: until === null ? null : Math.max(0, until - begin),
  };
}

/** The buffs on a unit at `t`, in the order they came. */
export function buffsAt(ix: ReplayIndex, t: number, unit: LogUnit): BuffNow[] {
  const out: BuffNow[] = [];
  for (const b of ix.log.buffs) {
    if (b.unit !== unit) continue;
    const now = buffAt(b, t);
    if (now) out.push(now);
  }
  return out;
}

/** The bonuses of the effects at `t`: bucket and fraction (0.25 = +25 %), without zeros. */
export function bonusesAt(ix: ReplayIndex, t: number): { bucket: string; value: number }[] {
  const out: { bucket: string; value: number }[] = [];
  for (const b of ix.log.bonuses) {
    let v = 0;
    for (const [at, value] of b.steps) {
      if (at > t) break;
      v = value;
    }
    if (Math.abs(v) > 1e-9) out.push({ bucket: b.bucket, value: v });
  }
  return out;
}

/** Seconds from `from` to `to` in which the spans of `buffs` overlap that window (each span on its own). */
export function buffSeconds(buffs: LogBuff[], from: number, to: number): number {
  let s = 0;
  for (const b of buffs) s += Math.max(0, Math.min(to, b.to) - Math.max(from, b.from));
  return s;
}

/** Integral of the stacks of a buff span from `from` to `to` (stacks × seconds). */
export function stackSeconds(b: LogBuff, from: number, to: number): number {
  let s = 0;
  for (let i = 0; i < b.steps.length; i++) {
    const a = Math.max(from, b.steps[i][0]);
    const e = Math.min(to, i + 1 < b.steps.length ? b.steps[i + 1][0] : b.to);
    if (e > a) s += b.steps[i][1] * (e - a);
  }
  return s;
}

/** The next time a single step stops at after `t` (the end without one), or the one before it. */
export function stepTime(ix: ReplayIndex, t: number, dir: 1 | -1): number {
  const eps = 1e-6;
  if (dir > 0) {
    const i = lastAtOrBefore(ix.stops, t + eps) + 1;
    return i < ix.stops.length ? Math.min(ix.end, ix.stops[i]) : ix.end;
  }
  const i = lastAtOrBefore(ix.stops, t - eps);
  if (i < 0) return ix.start;
  // on a stop: the one before it
  return ix.stops[i] >= t - eps ? (i > 0 ? ix.stops[i - 1] : ix.start) : ix.stops[i];
}

/** Index of the last event at or before `t` (−1: none). */
export function eventIndexAt(ix: ReplayIndex, t: number): number {
  return lastAtOrBefore(ix.eventTimes, t);
}

/**
 * The merged damage number above the head bar, as the game makes it (`UIDamageStackMgr`, see
 * docs/research.md "Simulation replay"): hits add up while each one comes at most `window` s after
 * the one before; `window` s after the last hit the number fades for `fade` s.
 */
export interface MergedNumber {
  sum: number;
  /** Hits in it, and the last one. */
  count: number;
  last: LogHit;
  /** Seconds since the first and the last hit of it. */
  age: number;
  sinceLast: number;
  /** 1 while it grows, down to 0 over the fade. */
  alpha: number;
}

export function mergedAt(ix: ReplayIndex, t: number, window: number, fade: number): MergedNumber | null {
  const i = lastAtOrBefore(ix.hitTimes, t);
  if (i < 0) return null;
  const sinceLast = t - ix.hitTimes[i];
  if (sinceLast >= window + fade) return null;
  let j = i;
  let parts = ix.hits[i].n;
  while (j > 0 && ix.hitTimes[j] - ix.hitTimes[j - 1] <= window) {
    j--;
    parts += ix.hits[j].n;
  }
  const all = (k: number) => ix.hitSum[k] + ix.preSum[k];
  const sum = all(i) - (j > 0 ? all(j - 1) : 0);
  return {
    sum,
    count: parts,
    last: ix.hits[i],
    age: t - ix.hitTimes[j],
    sinceLast,
    alpha: sinceLast <= window ? 1 : Math.max(0, 1 - (sinceLast - window) / fade),
  };
}

/** The events of a kind (for the markers of the timeline). */
export function eventsOf<K extends LogEvent["k"]>(log: SimLog, kind: K): Extract<LogEvent, { k: K }>[] {
  return log.events.filter((e): e is Extract<LogEvent, { k: K }> => e.k === kind);
}
