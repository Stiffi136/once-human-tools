/**
 * The chart "DPS over time": the scale of the bars and the note on the peaks. No framework
 * code, so tests can run it.
 *
 * Two scales. "linear" goes up to the real peak: equal heights are equal values. "compress"
 * keeps the bars up to the knee linear and bends everything above it with a logarithm, so one
 * spike does not flatten the other bars. The bend is strictly increasing: different values
 * never get the same height, and the order of the bars stays. The chart marks the knee and
 * writes the value on the highest bars.
 */
import type { ProcHits } from "../../lib/simulation";

export type ChartScale = "linear" | "compress";

/** Share of the height below the knee in the compressed scale (the rest holds the peaks). */
export const KNEE_SHARE = 0.62;
/** Share of the height of the highest bar in the compressed scale (room for its value). */
export const PEAK_SHARE = 0.88;
/** Headroom above the highest bar in the linear scale. */
export const LINEAR_HEADROOM = 1.06;

export interface ChartAxis {
  scale: ChartScale;
  /** Value up to which the bars are linear (the compressed scale; else the top value). */
  knee: number;
  /** The highest bar. */
  peak: number;
  /** Whether the compressed scale differs from the linear one (a peak above the knee). */
  bends: boolean;
  /** Height of a value, 0..1 of the chart (1 = top). */
  frac(v: number): number;
}

/**
 * Axis of the chart. `totals` are the DPS values per second, `mean` the larger of the
 * simulated and the average DPS (the lines of the chart stay below the knee).
 */
export function chartAxis(
  totals: number[],
  mean: number,
  scale: ChartScale,
): ChartAxis {
  const sorted = [...totals].sort((a, b) => a - b);
  const p90 = sorted.length ? sorted[Math.floor(sorted.length * 0.9)] : 0;
  const peak = Math.max(1, ...totals, mean);
  // the knee: 3 × the mean, at least the 90th percentile; never above the peak
  const knee = Math.min(peak, Math.max(p90, 3 * mean, 1));
  const bends = peak > knee * 1.15;
  if (scale === "linear" || !bends) {
    const top = peak * LINEAR_HEADROOM;
    return {
      scale: "linear",
      knee: top,
      peak,
      bends,
      frac: (v) => Math.min(1, Math.max(0, v / top)),
    };
  }
  const span = Math.log1p((peak - knee) / knee);
  return {
    scale: "compress",
    knee,
    peak,
    bends,
    frac: (v) => {
      if (v <= knee) return Math.max(0, (KNEE_SHARE * v) / knee);
      return (
        KNEE_SHARE +
        (PEAK_SHARE - KNEE_SHARE) * (Math.log1p((v - knee) / knee) / span)
      );
    },
  };
}

/** Seconds of the highest bars above `above`, highest first, at least `gap` seconds apart. */
export function highestBars(
  totals: number[],
  above: number,
  count: number,
  gap: number,
): number[] {
  const order = totals.map((v, i) => i).filter((i) => totals[i] > above);
  order.sort((a, b) => totals[b] - totals[a] || a - b);
  const out: number[] = [];
  for (const i of order) {
    if (out.length >= count) break;
    if (out.every((j) => Math.abs(i - j) >= gap)) out.push(i);
  }
  return out;
}

/**
 * Thresholds of the note on the peaks. It says where a tall bar comes from; it is no warning
 * (single triggers with many hits are a real mechanic, e.g. the last bullet of the SN700 -
 * Finale B.P.):
 *   - the peak is at least 4 × the mean DPS (a second that is far above the rest; builds
 *     without a mechanic of this kind stay at 1.5–3 ×),
 *   - the extra hits are at least 30 % of the damage (the peak comes from triggers beyond the
 *     base count, not from the weapon),
 *   - one trigger brings at least 4 hits (a bonus of one more hit is no peak).
 */
export const NOTE_PEAK_FACTOR = 4;
export const NOTE_EXTRA_SHARE = 0.3;
export const NOTE_MIN_HITS = 4;

export function peakNote(o: {
  peak: number;
  dps: number;
  extra: number;
  total: number;
  procHits: ProcHits | null;
}): ProcHits | null {
  const h = o.procHits;
  if (!h || !(o.dps > 0) || !(o.total > 0)) return null;
  if (o.peak < NOTE_PEAK_FACTOR * o.dps) return null;
  if (o.extra / o.total < NOTE_EXTRA_SHARE) return null;
  if (h.hits < NOTE_MIN_HITS || h.hits <= h.base) return null;
  return h;
}
