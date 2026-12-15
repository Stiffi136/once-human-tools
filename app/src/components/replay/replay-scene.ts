/**
 * The canvas of the replay scene: tracers of the shots, the damage numbers that rise above the
 * target, the merged number of the head bar and the tags of the triggers. Everything is drawn from
 * the time of the fight alone (no animation state), so a pause, a jump and a single step show the
 * frame of that moment. Browser only.
 */
import type { Element } from "../../lib/keywords";
import {
  lastAtOrBefore,
  mergedAt,
  type ReplayIndex,
} from "../../lib/sim-replay";
import {
  DAMAGE_COLOURS,
  ELEMENT_COLOURS,
  MAX_LIFE,
  MERGE,
  NUMBER_CAP,
  numberPose,
  SCREEN_CAP,
  STAGGER,
  styleOf,
  type NumberStyle,
  type SceneNumber,
} from "./replay-numbers";

/** A shot for the scene: where it goes and whether it hits. */
export interface SceneShot {
  t: number;
  miss: boolean;
  head: boolean;
  /** Colour of the tracer. */
  colour: string;
  seed: number;
}

/** A short text next to the target: a trigger, a cast, a kill. */
export interface SceneTag {
  t: number;
  text: string;
  colour: string;
  /** A big trigger (many hits): larger text. */
  big: boolean;
}

/** What the scene draws (made once per log). */
export interface SceneModel {
  ix: ReplayIndex;
  numbers: SceneNumber[];
  numberTimes: Float64Array;
  /** The texts of the numbers. */
  texts: string[];
  shots: SceneShot[];
  shotTimes: Float64Array;
  tags: SceneTag[];
  tagTimes: Float64Array;
  /** Element of each hit of ix.hits (status damage), for the merged number. */
  hitElement: (Element | null)[];
  fmt: (x: number) => string;
  missText: string;
  /**
   * The element icons of the game (ELEMENT_ICONS in lib/icons.ts), set by the player when they are
   * loaded; an element without one is drawn as a glyph.
   */
  elementIcons?: Partial<Record<Element, CanvasImageSource>>;
}

/** Where things are in the scene, in CSS px. */
export interface SceneLayout {
  width: number;
  height: number;
  /** Muzzle of the weapon (the tracers start here). */
  muzzle: { x: number; y: number };
  head: { x: number; y: number };
  body: { x: number; y: number };
  /** The merged number sits here (above the head bar). */
  top: { x: number; y: number };
  /** Size factor of the numbers. */
  scale: number;
}

const FONT_PX = 17;
const FONT = `800 ${FONT_PX}px ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif`;
const TAG_LIFE = 1.3;
const TRACER_LIFE = 0.14;

// glyphs of the elements in a 16 px box (drawn left of a status number without the game's icon)
const ICONS: Record<Element, (c: CanvasRenderingContext2D) => void> = {
  blaze: (c) => {
    c.beginPath();
    c.moveTo(8, 1);
    c.bezierCurveTo(9, 5, 14, 7, 13, 11.5);
    c.bezierCurveTo(12.5, 14, 10.5, 15.5, 8, 15.5);
    c.bezierCurveTo(5.5, 15.5, 3.5, 14, 3, 11.5);
    c.bezierCurveTo(2.6, 9, 4.2, 7.6, 5.2, 6.2);
    c.bezierCurveTo(5.6, 7.6, 6.2, 8.2, 7, 8.4);
    c.bezierCurveTo(6.6, 6, 7, 3, 8, 1);
    c.fill();
  },
  frost: (c) => {
    c.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3;
      c.moveTo(8 + Math.cos(a) * 7, 8 + Math.sin(a) * 7);
      c.lineTo(8 - Math.cos(a) * 7, 8 - Math.sin(a) * 7);
    }
    c.lineWidth = 2.2;
    c.lineCap = "round";
    c.stroke();
  },
  shock: (c) => {
    c.beginPath();
    c.moveTo(9.5, 0.5);
    c.lineTo(3, 9);
    c.lineTo(7.2, 9);
    c.lineTo(6, 15.5);
    c.lineTo(13, 6.5);
    c.lineTo(8.6, 6.5);
    c.closePath();
    c.fill();
  },
  blast: (c) => {
    c.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8;
      const r = i % 2 ? 3.4 : 7.6;
      const x = 8 + Math.cos(a) * r;
      const y = 8 + Math.sin(a) * r;
      if (i) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    c.closePath();
    c.fill();
  },
};

/** Text with a dark edge, centred at 0/0 of the current transform. */
function edgeText(
  c: CanvasRenderingContext2D,
  text: string,
  colour: string,
  x = 0,
) {
  c.lineWidth = 4;
  c.lineJoin = "round";
  c.strokeStyle = "rgba(8,8,10,0.92)";
  c.strokeText(text, x, 0);
  c.fillStyle = colour;
  c.fillText(text, x, 0);
}

/** A number with the icon of its element (if any), centred: the game's icon, else a glyph. */
function drawNumber(
  c: CanvasRenderingContext2D,
  text: string,
  style: NumberStyle,
  element: Element | null,
  icons?: SceneModel["elementIcons"],
) {
  if (!element) {
    edgeText(c, text, DAMAGE_COLOURS[style]);
    return;
  }
  const w = c.measureText(text).width;
  const img = icons?.[element];
  if (img) {
    // the game's icon is a bit larger than the glyph (it has a transparent margin)
    const size = 17;
    const x1 = -(w + size + 2) / 2;
    c.drawImage(img, x1, -size / 2 - 1, size, size);
    edgeText(c, text, DAMAGE_COLOURS[style], x1 + size + 2 + w / 2);
    return;
  }
  const icon = 13;
  const x0 = -(w + icon + 3) / 2;
  c.save();
  c.translate(x0, -icon / 2 - 1);
  c.scale(icon / 16, icon / 16);
  c.fillStyle = ELEMENT_COLOURS[element];
  c.strokeStyle = ELEMENT_COLOURS[element];
  c.shadowColor = "rgba(0,0,0,0.9)";
  c.shadowBlur = 3;
  ICONS[element](c);
  c.restore();
  edgeText(c, text, DAMAGE_COLOURS[style], x0 + icon + 3 + w / 2);
}

/** The highest merged number of the fight for a merge window (the size of the number grows up to it). */
export function mergedPeak(ix: ReplayIndex, window: number): number {
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < ix.hits.length; i++) {
    if (i > 0 && ix.hitTimes[i] - ix.hitTimes[i - 1] > window) sum = 0;
    sum += ix.hits[i].dmg;
    if (sum > peak) peak = sum;
  }
  return peak;
}

export interface DrawOptions {
  /** Speed of the replay: the numbers live in display time (at 4× a number covers 4× the fight time). */
  speed: number;
  /** Reduced motion: no flight, no pop, no tracers. */
  still: boolean;
  /** Highest merged number of the fight at this speed (mergedPeak). */
  peak: number;
  dpr: number;
}

/**
 * Draw the scene of the moment `t`. Returns the numbers on screen (for the performance check of
 * the browser test).
 */
export function drawScene(
  c: CanvasRenderingContext2D,
  m: SceneModel,
  l: SceneLayout,
  t: number,
  o: DrawOptions,
): number {
  const { dpr, speed } = o;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, l.width * dpr, l.height * dpr);
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = FONT;
  const at = (x: number, y: number, s = 1) =>
    c.setTransform(dpr * s, 0, 0, dpr * s, dpr * x, dpr * y);

  // ---- tracers of the shots
  if (!o.still) {
    const last = lastAtOrBefore(m.shotTimes, t);
    for (let i = last; i >= 0 && i > last - 12; i--) {
      const s = m.shots[i];
      const age = (t - s.t) / speed;
      if (age >= TRACER_LIFE) break;
      const k = age / TRACER_LIFE;
      const to = s.miss
        ? { x: l.head.x + 70 + (s.seed % 40), y: l.head.y - 46 }
        : s.head
          ? l.head
          : l.body;
      const dx = to.x - l.muzzle.x;
      const dy = to.y - l.muzzle.y;
      // the bullet flies in the first third, the trail fades after it
      const head = Math.min(1, k * 3);
      const tail = Math.max(0, head - 0.55 + k * 0.5);
      at(0, 0);
      c.globalAlpha = (1 - k) * (s.miss ? 0.45 : 0.9);
      c.lineCap = "round";
      c.strokeStyle = s.colour;
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(l.muzzle.x + dx * tail, l.muzzle.y + dy * tail);
      c.lineTo(l.muzzle.x + dx * head, l.muzzle.y + dy * head);
      c.stroke();
      // the muzzle flash
      if (age < 0.05) {
        c.globalAlpha = 1 - age / 0.05;
        c.fillStyle = "#ffe9b0";
        c.beginPath();
        c.arc(l.muzzle.x, l.muzzle.y, 7 * (1 - age / 0.05) + 2, 0, Math.PI * 2);
        c.fill();
      }
      if (s.miss && age < TRACER_LIFE) {
        at(to.x, to.y - 10 * k, 0.75 * l.scale);
        c.globalAlpha = 1 - k;
        edgeText(c, m.missText, "#9aa0a6");
      }
    }
    c.globalAlpha = 1;
  }

  // ---- the numbers: the newest SCREEN_CAP of the last moments, the oldest first
  const span = (MAX_LIFE + NUMBER_CAP * STAGGER) * speed;
  const hi = lastAtOrBefore(m.numberTimes, t);
  const shown: number[] = [];
  for (let i = hi; i >= 0 && shown.length < SCREEN_CAP; i--) {
    const n = m.numbers[i];
    if (t - n.t > span) break;
    const age = (t - n.t) / speed - (o.still ? 0 : n.delay);
    if (numberPose(n, age, o.still)) shown.push(i);
  }
  for (let k = shown.length - 1; k >= 0; k--) {
    const i = shown[k];
    const n = m.numbers[i];
    const p = numberPose(
      n,
      (t - n.t) / speed - (o.still ? 0 : n.delay),
      o.still,
    )!;
    const a = n.head ? l.head : l.body;
    at(a.x + p.x * l.scale, a.y + p.y * l.scale, p.scale * l.scale);
    c.globalAlpha = p.alpha;
    drawNumber(c, m.texts[i], n.style, n.element, m.elementIcons);
  }
  c.globalAlpha = 1;

  // ---- the merged number above the head bar (hits close in time add up)
  const merged = mergedAt(m.ix, t, MERGE.TIME * speed, MERGE.FADE * speed);
  if (merged && merged.count > 1) {
    const grow = o.peak > 0 ? Math.min(1, merged.sum / o.peak) : 0;
    const sinceLast = merged.sinceLast / speed;
    const pop = o.still ? 0 : 0.14 * Math.max(0, 1 - sinceLast / 0.12);
    const s = (MERGE.S1 + (MERGE.S2 - MERGE.S1) * grow) * (1 + pop);
    const rise = o.still ? 0 : MERGE.RISE * (1 - merged.alpha);
    at(l.top.x, l.top.y - rise * l.scale, s * l.scale);
    c.globalAlpha = merged.alpha;
    const h = merged.last;
    const hitIndex = lastAtOrBefore(m.ix.hitTimes, t);
    const el = m.hitElement[hitIndex] ?? null;
    drawNumber(
      c,
      m.fmt(Math.round(merged.sum)),
      styleOf(!!h.crit, !!h.weak, el),
      null,
    );
    c.globalAlpha = 1;
  }

  // ---- tags of the triggers, left of the target, the newest at the bottom
  const lastTag = lastAtOrBefore(m.tagTimes, t);
  let row = 0;
  for (let i = lastTag; i >= 0 && row < 5; i--) {
    const g = m.tags[i];
    const age = (t - g.t) / speed;
    if (age >= TAG_LIFE) break;
    const k = age / TAG_LIFE;
    const fade = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
    const pop = o.still ? 1 : 1 + 0.25 * Math.max(0, 1 - age / 0.12);
    at(
      l.body.x - 150 * l.scale,
      l.body.y -
        20 * l.scale -
        row * 26 * l.scale -
        (o.still ? 0 : 18 * k * l.scale),
      (g.big ? 1.05 : 0.82) * pop * l.scale,
    );
    c.globalAlpha = fade * (row === 0 ? 1 : 0.75);
    edgeText(c, g.text, g.colour);
    row++;
  }
  c.globalAlpha = 1;
  c.setTransform(1, 0, 0, 1, 0, 0);
  return shown.length;
}
