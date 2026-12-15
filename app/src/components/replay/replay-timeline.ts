/**
 * The timeline of the replay, drawn once per size on a canvas: the damage per second as the
 * background, the shots, the triggers, the casts and kills, the weapon in hand with the reloads,
 * and the statuses on the target. The playhead is an element above it. Browser only.
 */
import type { LogBuff, LogHit, LogProc, LogShot } from "../../lib/sim-log";
import type { ReplayIndex } from "../../lib/sim-replay";
import type { ArmKey } from "../../lib/simulation";

/** Colours of the timeline (the weapons and windows as in the result panel). */
export const ARM_FILL: Record<ArmKey | "switch", string> = {
  main: "#f97316",
  secondary: "#38bdf8",
  melee: "#fbbf24",
  switch: "#52525b",
};
export const WINDOW_FILL: Record<string, string> = {
  mark: "#fb7185",
  bullseye: "#fb7185",
  fortress: "#fde047",
  burn: "#ef4444",
  surge: "#a78bfa",
  vortex: "#67e8f9",
  frozen: "#cffafe",
  tearer: "#991b1b",
  fastGunner: "#fdba74",
  skill: "#f9a8d4",
};

/** Heights of the rows in px, from the top. */
export const TIMELINE = {
  height: 92,
  dps: 46,
  shots: { y: 50, h: 8 },
  marks: { y: 66 },
  hand: { y: 74, h: 6 },
  windows: { y: 83, h: 3 },
};

export interface TimelineModel {
  ix: ReplayIndex;
  /** Damage per bin of `bin` s from 0 on. */
  bins: number[];
  bin: number;
  shots: LogShot[];
  procs: LogProc[];
  /** The most hits of a proc. */
  maxProc: number;
  windows: LogBuff[];
}

/** Damage per bin of the fight (hits before the fight are not in it). */
export function damageBins(hits: LogHit[], end: number, bin = 1): number[] {
  const out = new Array<number>(Math.max(1, Math.ceil(end / bin))).fill(0);
  for (const h of hits) {
    if (h.off || h.t < 0) continue;
    out[Math.min(out.length - 1, Math.floor(h.t / bin))] += h.dmg / bin;
  }
  return out;
}

/** x of a time in a timeline of this width. */
export const timeX = (ix: ReplayIndex, width: number, t: number): number =>
  ((Math.min(ix.end, Math.max(ix.start, t)) - ix.start) /
    Math.max(1e-9, ix.end - ix.start)) *
  width;

/** The time at an x. */
export const xTime = (ix: ReplayIndex, width: number, x: number): number =>
  ix.start +
  (Math.min(width, Math.max(0, x)) / Math.max(1, width)) * (ix.end - ix.start);

export function drawTimeline(
  c: CanvasRenderingContext2D,
  m: TimelineModel,
  width: number,
  dpr: number,
): void {
  const { ix } = m;
  const X = (t: number) => timeX(ix, width, t);
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, width, TIMELINE.height);
  // before the fight
  if (ix.start < 0) {
    c.fillStyle = "rgba(255,255,255,0.05)";
    c.fillRect(0, 0, X(0), TIMELINE.height);
  }
  // damage per second
  const peak = Math.max(1, ...m.bins);
  c.fillStyle = "rgba(249,115,22,0.30)";
  m.bins.forEach((v, i) => {
    if (v <= 0) return;
    const x0 = X(i * m.bin);
    const x1 = X(Math.min(ix.end, (i + 1) * m.bin));
    const h = Math.max(1, (v / peak) * (TIMELINE.dps - 2));
    c.fillRect(x0, TIMELINE.dps - h, Math.max(1, x1 - x0 - 0.5), h);
  });
  // seconds
  c.fillStyle = "rgba(255,255,255,0.10)";
  const span = ix.end - ix.start;
  const tick = span > 240 ? 60 : span > 90 ? 30 : span > 30 ? 10 : 5;
  c.font = "10px ui-sans-serif, system-ui, sans-serif";
  c.textBaseline = "top";
  for (let s = Math.ceil(ix.start / tick) * tick; s <= ix.end; s += tick) {
    c.fillStyle = "rgba(255,255,255,0.10)";
    c.fillRect(Math.round(X(s)), 0, 1, TIMELINE.height);
    if (s < ix.end - tick / 3) {
      c.fillStyle = "rgba(255,255,255,0.45)";
      c.fillText(`${s} s`, Math.round(X(s)) + 4, 3);
    }
  }
  // shots
  for (const s of m.shots) {
    c.fillStyle = s.miss ? "rgba(161,161,170,0.5)" : ARM_FILL[s.arm];
    c.globalAlpha = s.clip === 0 ? 1 : 0.6;
    // the last bullet of a magazine is a longer line
    const h = s.clip === 0 ? TIMELINE.shots.h + 4 : TIMELINE.shots.h;
    c.fillRect(X(s.t), TIMELINE.shots.y + TIMELINE.shots.h - h, 1, h);
  }
  c.globalAlpha = 1;
  // triggers: a dot per proc, bigger with more hits
  c.fillStyle = "#7dd3fc";
  for (const p of m.procs) {
    const r = 1.4 + 2.6 * (m.maxProc > 1 ? (p.hits - 1) / (m.maxProc - 1) : 0);
    c.globalAlpha = p.hits > 1 ? 0.95 : 0.6;
    c.beginPath();
    c.arc(X(p.t), TIMELINE.marks.y, r, 0, Math.PI * 2);
    c.fill();
  }
  c.globalAlpha = 1;
  // casts of the deviation skills (diamonds) and kills (triangles)
  for (const e of ix.log.events) {
    if (e.k === "cast") {
      const x = X(e.t);
      c.fillStyle = "#f9a8d4";
      c.beginPath();
      c.moveTo(x, TIMELINE.marks.y - 5);
      c.lineTo(x + 4, TIMELINE.marks.y);
      c.lineTo(x, TIMELINE.marks.y + 5);
      c.lineTo(x - 4, TIMELINE.marks.y);
      c.closePath();
      c.fill();
    } else if (e.k === "kill") {
      const x = X(e.t);
      c.fillStyle = "#a3e635";
      c.beginPath();
      c.moveTo(x, TIMELINE.marks.y - 5);
      c.lineTo(x + 4.5, TIMELINE.marks.y + 4);
      c.lineTo(x - 4.5, TIMELINE.marks.y + 4);
      c.closePath();
      c.fill();
    }
  }
  // the weapon in hand, the reloads darker
  const hand = ix.log.hand;
  for (let i = 0; i < hand.length; i++) {
    const from = hand[i].t;
    const to = i + 1 < hand.length ? hand[i + 1].t : ix.end;
    c.fillStyle = ARM_FILL[hand[i].arm];
    c.fillRect(
      X(from),
      TIMELINE.hand.y,
      Math.max(0.5, X(to) - X(from)),
      TIMELINE.hand.h,
    );
  }
  // the bolt pulls lighter than the reloads
  c.fillStyle = "rgba(9,9,11,0.4)";
  for (const p of ix.log.plugs ?? [])
    c.fillRect(
      X(p.from),
      TIMELINE.hand.y,
      Math.max(1, X(p.to) - X(p.from)),
      TIMELINE.hand.h,
    );
  c.fillStyle = "rgba(9,9,11,0.72)";
  for (const r of ix.log.reloads)
    c.fillRect(
      X(r.from),
      TIMELINE.hand.y,
      Math.max(1, X(r.to) - X(r.from)),
      TIMELINE.hand.h,
    );
  // the enemy (an enemy of the game data): its HP as a line over the damage, the immunity phases as
  // light bands, the kill as a mark (a skull: a white bar with a dot)
  const foe = ix.log.enemy;
  if (foe) {
    for (const p of foe.phases) {
      c.fillStyle =
        p.kind === "lock" ? "rgba(125,211,252,0.16)" : "rgba(196,181,253,0.18)";
      c.fillRect(X(p.from), 0, Math.max(1, X(p.to) - X(p.from)), TIMELINE.dps);
    }
    c.strokeStyle = "rgba(244,63,94,0.85)";
    c.lineWidth = 1.25;
    c.beginPath();
    let left = foe.hp;
    const y = (hp: number) =>
      2 + (1 - hp / Math.max(1, foe.hp)) * (TIMELINE.dps - 4);
    c.moveTo(X(ix.start), y(left));
    for (const h of ix.hits) {
      if (!(h.dmg > 0)) continue;
      c.lineTo(X(h.t), y(left));
      left = Math.max(0, left - h.dmg);
      c.lineTo(X(h.t), y(left));
    }
    c.lineTo(X(ix.end), y(left));
    c.stroke();
    if (foe.killAt !== null) {
      const x = X(foe.killAt);
      c.fillStyle = "#f43f5e";
      c.fillRect(Math.round(x) - 1, 0, 2, TIMELINE.dps);
      c.beginPath();
      c.arc(x, TIMELINE.marks.y, 4.5, 0, Math.PI * 2);
      c.fill();
    }
  }
  // statuses and keyword buffs
  for (const w of m.windows) {
    c.fillStyle = WINDOW_FILL[w.status ?? w.keyword ?? w.kind] ?? "#a1a1aa";
    c.fillRect(
      X(w.from),
      TIMELINE.windows.y,
      Math.max(1, X(w.to) - X(w.from)),
      TIMELINE.windows.h,
    );
  }
}
