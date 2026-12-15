/**
 * The damage numbers of the replay scene: which style a hit gets, where its numbers sit and how
 * they move. All of it is a pure function of the log and the time, so a pause, a jump or a single
 * step shows the same picture as the running replay.
 *
 * The rules follow the game (see docs/research.md, "Simulation replay"):
 *   - style: `FlapNode._init_ori` of `ui/PanelFlapNumber`: a crit wins over a weakspot hit; status
 *     damage has the icon of its element, also when it crits;
 *   - movement: `client_data/flap_number_data` (a pop, a short flight to the side, a fade);
 *   - limits: at most 80 numbers at once (`FLAP_CULL_PARAMS`, PC), and the merged number above the
 *     head bar (`UIDamageStackMgr`: hits at most 0.3 s apart add up, then it fades for 0.7 s).
 * The colours are not in the script data (font styles of a UI prefab): see DAMAGE_COLOURS.
 */
import type { Element } from "../../lib/keywords";
import type { LogHit } from "../../lib/sim-log";

/** State of the game's number prefab: "nml", "strike" (crit), "weakness", an element. */
export type NumberStyle = "normal" | "crit" | "weak" | "status";

/**
 * Colours of the numbers. The game sets a font style per state (`dm_hurt_font.uiprefab`: nml
 * `bb3`, strike `b30`, weakness `b31`, the elements and "reduce" `b112`); the colours of these
 * font styles are in the UI resources, not in the script data. So these are the colours as players
 * see them: white for a normal hit, orange for a crit, red for a weakspot hit, and a light blue
 * with the icon of the element for status damage (the app keeps turquoise for values of the game
 * data, so the status numbers are sky blue).
 */
export const DAMAGE_COLOURS: Record<NumberStyle, string> = {
  normal: "#ffffff",
  crit: "#ffa41c",
  weak: "#ff4b3e",
  status: "#7cc8ff",
};

/** Colours of the element icons next to a status number. */
export const ELEMENT_COLOURS: Record<Element, string> = {
  blaze: "#ff7a3d",
  frost: "#9be7ff",
  shock: "#c9a2ff",
  blast: "#ffd166",
};

/** The style of a hit as the game picks it: crit, else weakspot, else status, else normal. */
export function styleOf(
  crit: boolean,
  weak: boolean,
  element: Element | null,
): NumberStyle {
  return crit ? "crit" : weak ? "weak" : element ? "status" : "normal";
}

/**
 * Movement of a number, rows of `client_data/flap_number_data` (key: jump_word_sub_no, is_crit):
 * the base size SCALE, the pop from S1 to S2 in T_SCALE s and down to S3 while it fades, T1 s
 * until the fade and T5 s of fade, and the offset from the hit in px (DELTA_X, DELTA_Y).
 * `shoot_const.WEAPON_TYPE_JUMP_WORD_MAP`: damage over time is 97, a status burst 98, melee 99; the
 * guns have their own numbers (100 here).
 */
export interface FlapRow {
  SCALE: number;
  S1: number;
  S2: number;
  S3: number;
  T_SCALE: number;
  T1: number;
  T5: number;
  DELTA_X: number;
  DELTA_Y: number;
}
const row = (
  SCALE: number,
  S1: number,
  S2: number,
  S3: number,
  T_SCALE: number,
  T1: number,
  T5: number,
  DELTA_X: number,
  DELTA_Y: number,
): FlapRow => ({ SCALE, S1, S2, S3, T_SCALE, T1, T5, DELTA_X, DELTA_Y });

export type FlapKind = "gun" | "dot" | "burst" | "melee";
/** [normal, crit] per kind. */
export const FLAP: Record<FlapKind, [FlapRow, FlapRow]> = {
  gun: [
    row(1.4, 1.1, 0.85, 0.6, 0.1, 0.7, 0.2, 75, -30),
    row(1.4, 1.4, 1.0, 0.8, 0.15, 0.75, 0.2, 80, -35),
  ],
  dot: [
    row(1.2, 1.0, 0.8, 0.64, 0.1, 0.7, 0.2, -75, -25),
    row(1.3, 1.4, 1.0, 0.8, 0.1, 0.75, 0.2, -70, -25),
  ],
  burst: [
    row(1.5, 1.2, 1.0, 0.9, 0.15, 0.7, 0.2, 60, -7),
    row(1.5, 1.6, 1.4, 1.0, 0.15, 0.75, 0.2, 60, -7),
  ],
  melee: [
    row(1.5, 1.4, 1.2, 0.96, 0.15, 0.7, 0.2, 55, -7),
    row(1.7, 1.8, 1.5, 1.2, 0.15, 0.9, 0.2, 55, -7),
  ],
};

/** The merged number of the head bar (flap_number_data MERGE_*; UIDamageStackMgr). */
export const MERGE = {
  /** Seconds after a hit in which the next hit adds to the number. */
  TIME: 0.3,
  /** Seconds of the fade after that. */
  FADE: 0.7,
  /** Size at the start and at most. */
  S1: 1.55,
  S2: 2.015,
  /** Pixels that it rises while it fades (MAX_DAMAGE_HUD_OFFSET_Y). */
  RISE: 36,
};

/** At most this many numbers at once (the game's FLAP_CULL_PARAMS for the PC). */
export const SCREEN_CAP = 80;
/** At most this many numbers for the equal parts of one event (the merged number has the sum). */
export const NUMBER_CAP = 30;
/** Seconds between the numbers of one keyword proc (they pop one after the other). */
export const STAGGER = 0.012;

/** One number of the scene. */
export interface SceneNumber {
  /** Index of its hit in the list given to layoutNumbers, and of the part in the hit. */
  hit: number;
  part: number;
  /** Time of the hit in the fight, and seconds of display time that the number waits after it. */
  t: number;
  delay: number;
  value: number;
  style: NumberStyle;
  /** Icon of the element (status damage). */
  element: Element | null;
  crit: boolean;
  /** It sits at the head of the target (a weakspot hit), else at the body. */
  head: boolean;
  kind: FlapKind;
  /** Place in px from the head or the body. */
  x: number;
  y: number;
}

/** A number from a seed, evenly in 0..1 (the same for the same seed). */
export function unit(seed: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** What the scene knows of a hit besides the log: the element of status damage, a small number (a tick). */
export type HitLook = (
  h: LogHit,
  index: number,
) => {
  status: Element | null;
  small: boolean;
  melee?: boolean;
};

/**
 * The numbers of the hits: one per equal part of a hit, at most NUMBER_CAP per event. A single
 * number sits near the hit point with a small offset; the numbers of one moment at the same place
 * (the head or the body) spread on a spiral, so a weapon hit and 25 Shrapnel hits do not cover
 * each other.
 */
export function layoutNumbers(hits: LogHit[], look: HitLook): SceneNumber[] {
  const out: SceneNumber[] = [];
  // numbers of the same moment and place so far: [first index in `out`, count]
  let group = { t: NaN, head: false, body: 0, atHead: 0 };
  hits.forEach((h, i) => {
    const l = look(h, i);
    const shown = Math.min(NUMBER_CAP, h.n);
    const value = h.dmg / h.n;
    const kind: FlapKind = l.melee
      ? "melee"
      : l.small
        ? "dot"
        : l.status
          ? "burst"
          : "gun";
    // keyword hits pop one after the other; the pellets of a shot come at once
    const stagger = h.src === "keyword" || h.src === "extra" ? STAGGER : 0;
    if (h.t !== group.t) group = { t: h.t, head: false, body: 0, atHead: 0 };
    const head = !!h.weak;
    for (let p = 0; p < shown; p++) {
      out.push({
        hit: i,
        part: p,
        t: h.t,
        delay: p * stagger,
        value,
        style: styleOf(!!h.crit, !!h.weak, l.status),
        element: l.status,
        crit: !!h.crit,
        head,
        kind,
        // the place in the group of this moment (set below)
        x: head ? group.atHead++ : group.body++,
        y: 0,
      });
    }
  });
  // places: alone, a small offset; several of one moment and place, a sunflower spiral
  const counts = new Map<string, number>();
  for (const n of out) {
    const key = `${n.t}/${n.head}`;
    counts.set(key, Math.max(counts.get(key) ?? 0, n.x + 1));
  }
  out.forEach((n, k) => {
    const total = counts.get(`${n.t}/${n.head}`) ?? 1;
    const p = n.x;
    if (total === 1) {
      // each one at another angle than the one before: fast fire does not stack its numbers
      const a = k * 2.399963;
      const r = 12 + 22 * unit(k * 31 + 1);
      n.x = Math.cos(a) * r * 1.5;
      n.y = Math.sin(a) * r * 0.7;
      return;
    }
    const phase =
      unit(Math.round(n.t * 1000) * 7919 + (n.head ? 13 : 29)) * Math.PI * 2;
    // even spacing for any count; wider than high (numbers are wide)
    const r = 22 * Math.sqrt(p + 0.35);
    const a = phase + p * 2.399963;
    n.x = Math.cos(a) * r * 1.7;
    n.y = Math.sin(a) * r * 0.8;
  });
  return out;
}

/** Where a number is and how it looks at an age (seconds of display time since it appeared). */
export interface NumberPose {
  x: number;
  y: number;
  scale: number;
  alpha: number;
}

const easeOut = (x: number) => 1 - (1 - x) * (1 - x) * (1 - x);
const lerp = (a: number, b: number, x: number) => a + (b - a) * x;

/** Seconds that a number of this kind is on screen. */
export const lifeOf = (n: Pick<SceneNumber, "kind" | "crit">): number => {
  const f = FLAP[n.kind][n.crit ? 1 : 0];
  return f.T1 + f.T5;
};

/** The longest life of a number (to find the numbers of a moment). */
export const MAX_LIFE = Math.max(
  ...Object.values(FLAP).flatMap((x) => x.map((f) => f.T1 + f.T5)),
);

/**
 * The pose of a number at an age (null: not on screen). `still`: reduced motion: no pop and no
 * flight, the number stands next to the hit and fades.
 */
export function numberPose(
  n: SceneNumber,
  age: number,
  still = false,
): NumberPose | null {
  const f = FLAP[n.kind][n.crit ? 1 : 0];
  const life = f.T1 + f.T5;
  if (age < 0 || age >= life) return null;
  const fade = age <= f.T1 ? 1 : 1 - (age - f.T1) / f.T5;
  if (still)
    return {
      x: n.x + f.DELTA_X * 0.6,
      y: n.y + f.DELTA_Y,
      scale: f.SCALE * f.S2,
      alpha: fade,
    };
  const scale =
    age < f.T_SCALE
      ? lerp(f.S1, f.S2, easeOut(age / f.T_SCALE))
      : age <= f.T1
        ? f.S2
        : lerp(f.S2, f.S3, (age - f.T1) / f.T5);
  // a quick flight to the side of the hit, then a slow rise
  const fly = easeOut(Math.min(1, age / 0.25));
  const rise = age / life;
  return {
    x: n.x + f.DELTA_X * 0.6 * fly,
    y: n.y + f.DELTA_Y * fly - 60 * rise,
    scale: f.SCALE * scale,
    alpha: Math.min(1, age / 0.04) * fade,
  };
}

/** A number as text: whole, with thousands separators of the locale's formatter. */
export function numberText(value: number, fmt: (x: number) => string): string {
  return fmt(Math.max(1, Math.round(value)));
}
