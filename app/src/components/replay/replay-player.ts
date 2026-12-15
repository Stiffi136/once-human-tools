/**
 * The player of the replay: the clock (play, pause, speed, jump, single steps) and everything that
 * follows the time: the scene, the magazine and the reload, the buffs of the player and the
 * target, the bonuses of the effects, the event log and the playhead of the timeline.
 *
 * It works on the elements that replay-view.tsx renders once (found by `data-rp`, `data-act` …)
 * and changes them directly, 60 times per second, without a render of the page framework. The
 * state of every element is a function of the time of the fight, so it is the same after a jump.
 * Browser only.
 */
import { iconUrl } from "../../lib/data";
import { isAbsoluteBucket, type ModelBucket } from "../../lib/mods";
import type { LogBuff, LogShot } from "../../lib/sim-log";
import {
  bonusesAt,
  buffAt,
  damageAt,
  eventsOf,
  handAt,
  indexLog,
  lastAtOrBefore,
  plugAt,
  preDamageAt,
  reloadAt,
  stepTime,
  swapAt,
  type ReplayIndex,
} from "../../lib/sim-replay";
import type { ArmKey } from "../../lib/simulation";
import type { ReplayData } from "./replay-calc";
import { layoutNumbers, MERGE, numberText } from "./replay-numbers";
import {
  buffName,
  buffSource,
  buildRows,
  fill,
  hitElement,
  ROW_GROUPS,
  type LogRow,
  type ReplayLabels,
  type RowGroup,
} from "./replay-rows";
import {
  drawScene,
  mergedPeak,
  type SceneLayout,
  type SceneModel,
  type SceneTag,
} from "./replay-scene";
import type { TargetGeometry } from "./replay-target";
import {
  ARM_FILL,
  damageBins,
  drawTimeline,
  TIMELINE,
  timeX,
  WINDOW_FILL,
  xTime,
  type TimelineModel,
} from "./replay-timeline";

export const SPEEDS = [0.25, 0.5, 1, 2, 4];
/** Height of a row of the event log in px. */
const ROW_H = 24;
/** At most this many pips in the magazine (more rounds: a bar). */
const PIPS = 60;

/** Frame times of the running replay (for the performance check of the browser test). */
export interface ReplayStats {
  frames: number;
  /** Mean and worst milliseconds between two frames, and the share of frames over 20 ms. */
  meanMs: number;
  maxMs: number;
  slow: number;
  /** The most damage numbers in one frame. */
  numbers: number;
  /** Mean and worst milliseconds of the player's own work per frame (script, without the browser's painting). */
  workMs: number;
  workMaxMs: number;
}

const TONE_CLASS: Record<LogRow["tone"], string> = {
  normal: "text-foreground",
  crit: "text-[#ffa41c]",
  weak: "text-[#ff4b3e]",
  status: "text-[#7cc8ff]",
  muted: "text-muted-foreground",
  proc: "text-sky-300",
  buff: "text-emerald-300",
  action: "text-muted-foreground",
};

// glyphs of the buff tiles without a game icon (24 px box, stroke icons)
const GLYPH: Record<LogBuff["kind"], string> = {
  buff: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  keyword: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  status: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  skill:
    '<path d="m12 3 2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/>',
};
const svg = (inner: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4">${inner}</svg>`;

interface Tile {
  el: HTMLElement;
  stacks: HTMLElement;
  left: HTMLElement;
  bar: HTMLElement;
  spans: LogBuff[];
  shown: boolean;
  lastStacks: number;
  lastLeft: string;
  lastBar: string;
}

export interface PlayerOptions {
  target: TargetGeometry;
  /** prefers-reduced-motion: no flight of the numbers, no shake, no start by itself. */
  still: boolean;
}

export class ReplayPlayer {
  readonly ix: ReplayIndex;
  t: number;
  playing = false;
  speed = 1;
  private raf = 0;
  private lastFrame = 0;
  private readonly fmtInt: Intl.NumberFormat;
  private readonly fmt1: Intl.NumberFormat;
  private readonly fmt2: Intl.NumberFormat;
  private readonly scene: SceneModel;
  private readonly timeline: TimelineModel;
  private layout: SceneLayout | null = null;
  private peak = 0;
  private readonly rows: LogRow[];
  private rowTimes: Float64Array;
  private shownRows: LogRow[];
  private filters = new Set<RowGroup>(ROW_GROUPS);
  private follow = true;
  private readonly rowPool: HTMLElement[] = [];
  private readonly tiles = new Map<string, Tile>();
  private readonly bonusRows = new Map<
    string,
    { el: HTMLElement; value: HTMLElement; last: string; shown: boolean }
  >();
  private readonly cleanup: (() => void)[] = [];
  private readonly last: Record<string, string> = {};
  private readonly maxHit: number;
  private frames: number[] = [];
  private work: number[] = [];
  // sizes and the scroll position of the log, read outside of the frames (no layout per frame)
  private lineWidth = 1;
  private logHeight = 300;
  private logScroll = 0;
  private maxNumbers = 0;
  private readonly el: Record<string, HTMLElement>;
  private readonly sceneCtx: CanvasRenderingContext2D;
  private readonly lineCtx: CanvasRenderingContext2D;
  private dpr = 1;

  constructor(
    private readonly root: HTMLElement,
    private readonly data: ReplayData,
    private readonly labels: ReplayLabels,
    private readonly opts: PlayerOptions,
  ) {
    const ix = (this.ix = indexLog(data.log));
    this.t = ix.start;
    this.fmtInt = new Intl.NumberFormat(labels.lang, {
      maximumFractionDigits: 0,
    });
    this.fmt1 = new Intl.NumberFormat(labels.lang, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    this.fmt2 = new Intl.NumberFormat(labels.lang, {
      maximumFractionDigits: 2,
    });
    const fmt = (x: number, digits = 0) =>
      digits === 0
        ? this.fmtInt.format(x)
        : digits === 1
          ? this.fmt1.format(x)
          : this.fmt2.format(x);
    const q = (name: string) =>
      root.querySelector<HTMLElement>(`[data-rp="${name}"]`)!;
    this.el = Object.fromEntries(
      [
        "scene",
        "canvas",
        "target",
        "muzzle",
        "enemy-buffs",
        "self-buffs",
        "bonuses",
        "switching",
        "mag",
        "mag-text",
        "reload",
        "reload-fill",
        "reload-text",
        "time",
        "total",
        "dps",
        "pre",
        "timeline",
        "timeline-canvas",
        "playhead",
        "log",
        "log-inner",
        "log-count",
        "no-self",
        "no-enemy",
        "no-bonus",
        "hand-name",
      ].map((n) => [n, q(n)]),
    );
    this.sceneCtx = (this.el.canvas as HTMLCanvasElement).getContext("2d")!;
    this.lineCtx = (this.el["timeline-canvas"] as HTMLCanvasElement).getContext(
      "2d",
    )!;

    // ---- the scene: numbers, shots, tags
    const hitEl = ix.hits.map((h) => hitElement(data, h));
    const numbers = layoutNumbers(ix.hits, (h, i) => ({
      status: hitEl[i],
      small: h.src === "dot",
      melee: !!h.arm && !!data.arms[h.arm]?.melee,
    }));
    const shotEvents = eventsOf(data.log, "shot");
    // a shot goes to the head when its hit is a weakspot hit
    const weakAt = new Set(
      ix.hits
        .filter((h) => h.src === "weapon" && h.weak)
        .map((h) => `${h.t}/${h.arm}`),
    );
    const tags: SceneTag[] = [];
    for (const e of data.log.events) {
      if (e.k === "proc") {
        const name = data.arms[e.arm]?.keyword?.name ?? "";
        tags.push({
          t: e.t,
          text: e.hits > 1 ? `${name} × ${e.hits}` : name,
          colour: "#7dd3fc",
          big: e.hits >= 4,
        });
      } else if (e.k === "cast")
        tags.push({
          t: e.t,
          text: e.skill === "ultimate" ? labels.ultimate : labels.battle,
          colour: "#f9a8d4",
          big: true,
        });
      else if (e.k === "kill")
        tags.push({
          t: e.t,
          text: e.heavy ? labels.killHeavy : labels.kill,
          colour: "#a3e635",
          big: true,
        });
      else if (e.k === "shot" && e.clip === 0 && e.mag > 1)
        tags.push({
          t: e.t,
          text: labels.lastBullet,
          colour: "#d4d4d8",
          big: false,
        });
    }
    this.scene = {
      ix,
      numbers,
      numberTimes: Float64Array.from(numbers, (n) => n.t),
      texts: numbers.map((n) => numberText(n.value, (x) => fmt(x))),
      shots: shotEvents.map((s: LogShot, i) => ({
        t: s.t,
        miss: !!s.miss,
        head: weakAt.has(`${s.t}/${s.arm}`),
        colour: s.arm === "secondary" ? "#bae6fd" : "#ffe2b8",
        seed: i * 37,
      })),
      shotTimes: Float64Array.from(shotEvents, (s) => s.t),
      tags,
      tagTimes: Float64Array.from(tags, (g) => g.t),
      hitElement: hitEl,
      fmt: (x) => fmt(x),
      missText: labels.miss,
    };
    this.maxHit = Math.max(1, ...ix.hits.map((h) => h.dmg));

    // ---- the timeline
    const procs = eventsOf(data.log, "proc");
    this.timeline = {
      ix,
      bins: damageBins(ix.hits, ix.end, ix.end > 240 ? 2 : 1),
      bin: ix.end > 240 ? 2 : 1,
      shots: shotEvents,
      procs,
      maxProc: Math.max(1, ...procs.map((p) => p.hits)),
      windows: data.log.buffs.filter((b) => b.kind !== "buff"),
    };

    // ---- the event log
    this.rows = buildRows(data, ix, labels, fmt);
    this.shownRows = this.rows;
    this.rowTimes = Float64Array.from(this.rows, (r) => r.t);
    this.el["log-inner"].style.height = `${this.rows.length * ROW_H}px`;

    this.makeTiles();
    this.bind();
    this.resize();
    this.setSpeed(1);
    this.render();
    if (!opts.still) this.play();
  }

  // ------------------------------------------------------------ set up

  /** One tile per buff (all its spans), in the order of the first appearance. */
  private makeTiles() {
    const { data, labels } = this;
    for (const b of [...data.log.buffs].sort((a, c) => a.from - c.from)) {
      const known = this.tiles.get(b.key);
      if (known) {
        known.spans.push(b);
        continue;
      }
      const name = buffName(data, labels, b);
      const source = buffSource(data, b);
      const el = document.createElement("div");
      el.className = "flex w-[4.4rem] flex-col items-center gap-0.5";
      el.hidden = true;
      el.dataset.buff = b.key;
      el.title = source
        ? `${name} · ${fill(labels.from, { name: source })}`
        : name;
      const colour =
        b.kind === "buff"
          ? b.unit === "enemy"
            ? "#fca5a5"
            : "#6ee7b7"
          : (WINDOW_FILL[b.status ?? b.keyword ?? b.kind] ?? "#7dd3fc");
      el.innerHTML =
        `<div class="bg-background relative flex size-10 items-center justify-center overflow-hidden rounded-md border" style="color:${colour};border-color:${colour}55">` +
        `<span data-i class="flex size-full items-center justify-center">${svg(GLYPH[b.kind])}</span>` +
        `<span data-b class="absolute inset-x-0 bottom-0 h-[3px] origin-left" style="background:${colour}"></span>` +
        `<span data-s class="bg-background/90 text-foreground absolute top-0 right-0 rounded-bl-sm px-1 text-[11px] leading-4 font-semibold tabular-nums"></span>` +
        `</div>` +
        `<div data-n class="text-foreground/90 w-full truncate text-center text-[10px] leading-3"></div>` +
        `<div data-l class="text-muted-foreground text-[10px] leading-3 tabular-nums"></div>`;
      el.querySelector<HTMLElement>("[data-n]")!.textContent = name;
      const tile: Tile = {
        el,
        stacks: el.querySelector<HTMLElement>("[data-s]")!,
        left: el.querySelector<HTMLElement>("[data-l]")!,
        bar: el.querySelector<HTMLElement>("[data-b]")!,
        spans: [b],
        shown: false,
        lastStacks: -1,
        lastLeft: "",
        lastBar: "",
      };
      this.tiles.set(b.key, tile);
      this.el[b.unit === "self" ? "self-buffs" : "enemy-buffs"].append(el);
      // the icon of the buff in the game, when the game data of the page has it
      const icon = b.kind === "buff" ? data.buffs[b.id ?? 0]?.icon : "";
      if (icon)
        void iconUrl(icon).then((url) => {
          if (!url) return;
          const img = document.createElement("img");
          img.src = url;
          img.alt = "";
          img.className = "size-8 object-contain";
          el.querySelector<HTMLElement>("[data-i]")!.replaceChildren(img);
        });
    }
  }

  private on<K extends keyof HTMLElementEventMap>(
    target: HTMLElement | Window | Document,
    type: K,
    fn: (ev: HTMLElementEventMap[K]) => void,
    opts?: AddEventListenerOptions,
  ) {
    target.addEventListener(type, fn as EventListener, opts);
    this.cleanup.push(() =>
      target.removeEventListener(type, fn as EventListener, opts),
    );
  }

  private bind() {
    const { root } = this;
    this.on(root, "click", (ev) => {
      const tgt = ev.target as HTMLElement;
      const act = tgt.closest<HTMLElement>("[data-act]")?.dataset.act;
      if (act) return this.action(act);
      const speed = tgt.closest<HTMLElement>("[data-speed]")?.dataset.speed;
      if (speed) return this.setSpeed(Number(speed));
      const filter = tgt.closest<HTMLElement>("[data-filter]")?.dataset
        .filter as RowGroup | undefined;
      if (filter) return this.toggleFilter(filter);
      const row = tgt.closest<HTMLElement>("[data-row]");
      if (row) {
        const r = this.shownRows[Number(row.dataset.row)];
        if (r) this.seek(r.t, false);
      }
    });
    // keys: space, arrows (single step; with shift 5 s), home / end, up / down (speed)
    this.on(document, "keydown", (ev) => {
      if (!root.isConnected || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const tag = (ev.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      const done = () => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      if (ev.key === " " || ev.key === "k") {
        // a focused button gets the click of the space key: do not toggle twice
        if (ev.key === " " && tag === "BUTTON")
          (ev.target as HTMLElement).blur();
        this.toggle();
        done();
      } else if (ev.key === "ArrowRight") {
        this.pause();
        this.seek(ev.shiftKey ? this.t + 5 : stepTime(this.ix, this.t, 1));
        done();
      } else if (ev.key === "ArrowLeft") {
        this.pause();
        this.seek(ev.shiftKey ? this.t - 5 : stepTime(this.ix, this.t, -1));
        done();
      } else if (ev.key === "Home") {
        this.seek(this.ix.start);
        done();
      } else if (ev.key === "End") {
        this.pause();
        this.seek(this.ix.end);
        done();
      } else if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
        const i = SPEEDS.indexOf(this.speed) + (ev.key === "ArrowUp" ? 1 : -1);
        this.setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, i))]);
        done();
      }
    });
    // the timeline: click and drag jump
    const line = this.el.timeline;
    const jump = (ev: PointerEvent) => {
      const r = line.getBoundingClientRect();
      this.seek(xTime(this.ix, r.width, ev.clientX - r.left));
    };
    let dragging = false;
    this.on(line, "pointerdown", (ev) => {
      dragging = true;
      try {
        line.setPointerCapture(ev.pointerId);
      } catch {
        // a pointer event made by a script has no pointer to capture
      }
      jump(ev);
    });
    this.on(line, "pointermove", (ev) => {
      if (dragging) jump(ev);
    });
    this.on(line, "pointerup", () => (dragging = false));
    this.on(line, "pointercancel", () => (dragging = false));
    // the log: the user scrolls: do not follow the time until the next jump or start
    const log = this.el.log;
    this.on(log, "wheel", () => (this.follow = false), { passive: true });
    this.on(log, "pointerdown", () => (this.follow = false));
    this.on(log, "scroll", () => {
      this.logScroll = log.scrollTop;
      this.renderLog(true);
    });
    const ro = new ResizeObserver(() => {
      this.resize();
      this.render();
    });
    ro.observe(this.el.scene);
    ro.observe(this.el.timeline);
    ro.observe(log);
    this.cleanup.push(() => ro.disconnect());
  }

  /** Sizes of the canvases and the places of the scene. */
  private resize() {
    const dpr = (this.dpr = Math.min(2, window.devicePixelRatio || 1));
    const scene = this.el.scene.getBoundingClientRect();
    const canvas = this.el.canvas as HTMLCanvasElement;
    const w = Math.max(1, Math.round(scene.width));
    const h = Math.max(1, Math.round(scene.height));
    if (
      canvas.width !== Math.round(w * dpr) ||
      canvas.height !== Math.round(h * dpr)
    ) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const tg = this.el.target.getBoundingClientRect();
    const g = this.opts.target;
    const k = tg.width / g.width;
    const px = (p: { x: number; y: number }) => ({
      x: tg.left - scene.left + p.x * k,
      y: tg.top - scene.top + p.y * k,
    });
    const mz = this.el.muzzle.getBoundingClientRect();
    this.layout = {
      width: w,
      height: h,
      muzzle: {
        x: mz.right - scene.left,
        y: mz.top - scene.top + mz.height / 2,
      },
      head: px(g.head),
      body: px(g.body),
      // the merged number: at the top of the scene, above the statuses of the target
      top: {
        x: tg.left - scene.left + tg.width / 2,
        y: Math.max(26, h * 0.07),
      },
      scale: Math.min(1.2, Math.max(0.8, tg.height / 380)),
    };
    const line = this.el["timeline-canvas"] as HTMLCanvasElement;
    const lw = Math.max(
      1,
      Math.round(this.el.timeline.getBoundingClientRect().width),
    );
    line.width = Math.round(lw * dpr);
    line.height = Math.round(TIMELINE.height * dpr);
    drawTimeline(this.lineCtx, this.timeline, lw, dpr);
    this.lineWidth = lw;
    this.logHeight = this.el.log.clientHeight || 300;
    this.logScroll = this.el.log.scrollTop;
    this.last.playhead = "";
    this.last.log = "";
  }

  // ------------------------------------------------------------ clock

  private action(act: string) {
    if (act === "toggle") this.toggle();
    else if (act === "start") this.seek(this.ix.start);
    else if (act === "end") {
      this.pause();
      this.seek(this.ix.end);
    } else if (act === "prev" || act === "next") {
      this.pause();
      this.seek(stepTime(this.ix, this.t, act === "next" ? 1 : -1));
    } else if (act === "back") this.seek(this.t - 5);
    else if (act === "fwd") this.seek(this.t + 5);
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  play() {
    if (this.playing) return;
    // at the end: from the start again
    if (this.t >= this.ix.end - 1e-6) this.t = this.ix.start;
    this.playing = true;
    this.follow = true;
    this.lastFrame = 0;
    this.frames = [];
    this.work = [];
    this.maxNumbers = 0;
    this.raf = requestAnimationFrame(this.frame);
    this.renderState();
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.renderState();
    this.render();
  }

  seek(t: number, follow = true) {
    this.t = Math.min(this.ix.end, Math.max(this.ix.start, t));
    if (follow) this.follow = true;
    this.render();
  }

  setSpeed(speed: number) {
    this.speed = SPEEDS.includes(speed) ? speed : 1;
    this.peak = mergedPeak(this.ix, MERGE.TIME * this.speed);
    for (const b of this.root.querySelectorAll<HTMLElement>("[data-speed]"))
      b.setAttribute(
        "aria-checked",
        String(Number(b.dataset.speed) === this.speed),
      );
    this.root.dataset.rate = String(this.speed);
    if (!this.playing) this.render();
  }

  private frame = (now: number) => {
    if (!this.playing) return;
    if (this.lastFrame) {
      const dt = now - this.lastFrame;
      this.frames.push(dt);
      if (this.frames.length > 600) this.frames.shift();
      // a tab in the background: no jump over seconds
      this.t += (Math.min(dt, 100) / 1000) * this.speed;
    }
    this.lastFrame = now;
    if (this.t >= this.ix.end) {
      this.t = this.ix.end;
      this.playing = false;
      this.renderState();
      this.render();
      return;
    }
    const t0 = performance.now();
    this.render();
    this.work.push(performance.now() - t0);
    if (this.work.length > 600) this.work.shift();
    this.raf = requestAnimationFrame(this.frame);
  };

  /** Frame times since the last start (see ReplayStats). */
  stats(): ReplayStats {
    const f = this.frames;
    return {
      frames: f.length,
      meanMs: f.length ? f.reduce((a, b) => a + b, 0) / f.length : 0,
      maxMs: f.length ? Math.max(...f) : 0,
      slow: f.length ? f.filter((x) => x > 20).length / f.length : 0,
      numbers: this.maxNumbers,
      workMs: this.work.length
        ? this.work.reduce((a, b) => a + b, 0) / this.work.length
        : 0,
      workMaxMs: this.work.length ? Math.max(...this.work) : 0,
    };
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.playing = false;
    for (const fn of this.cleanup) fn();
  }

  // ------------------------------------------------------------ render

  /** Set a text or an attribute only when it changed. */
  private text(name: string, value: string) {
    if (this.last[name] === value) return;
    this.last[name] = value;
    this.el[name].textContent = value;
  }

  private renderState() {
    this.root.dataset.playing = String(this.playing);
    const btn = this.root.querySelector<HTMLElement>('[data-act="toggle"]');
    if (btn) {
      btn.setAttribute(
        "aria-label",
        this.playing ? this.labels.pause : this.labels.play,
      );
      btn.title = btn.getAttribute("aria-label")!;
    }
  }

  render() {
    const { ix, t, el } = this;
    const fmt = this.fmtInt;
    // ---- scene
    if (this.layout) {
      const n = drawScene(this.sceneCtx, this.scene, this.layout, t, {
        speed: this.speed,
        still: this.opts.still,
        peak: this.peak,
        dpr: this.dpr,
      });
      if (n > this.maxNumbers) this.maxNumbers = n;
    }
    this.renderTarget();
    // ---- numbers of the fight
    this.text("time", this.fmt1.format(t));
    const total = damageAt(ix, t);
    this.text("total", fmt.format(Math.round(total)));
    this.text("dps", t > 0.05 ? fmt.format(Math.round(total / t)) : "–");
    const pre = preDamageAt(ix, t);
    this.text("pre", pre > 0 ? fmt.format(Math.round(pre)) : "");
    if (this.last.preShown !== String(pre > 0)) {
      this.last.preShown = String(pre > 0);
      el.pre.parentElement!.hidden = !(pre > 0);
    }
    this.root.dataset.time = t.toFixed(3);
    // ---- weapon in hand, magazine, reload, switch
    const hand = handAt(ix, t);
    const sw = swapAt(ix, t);
    const armNow = hand.arm === "switch" ? (sw?.to ?? "main") : hand.arm;
    if (this.last.arm !== `${hand.arm}/${armNow}`) {
      this.last.arm = `${hand.arm}/${armNow}`;
      for (const card of this.root.querySelectorAll<HTMLElement>(
        '[data-rp="arm"]',
      )) {
        const mine = card.dataset.arm === armNow;
        card.dataset.active = String(mine && hand.arm !== "switch");
        card.dataset.next = String(mine && hand.arm === "switch");
      }
      el.muzzle.style.color = ARM_FILL[armNow];
      this.text(
        "hand-name",
        this.data.arms[armNow]?.name || this.labels.arm[armNow],
      );
    }
    this.renderMagazine(
      hand.arm === "switch" ? 0 : hand.clip,
      hand.arm === "switch" ? 0 : hand.mag,
    );
    const rl = reloadAt(ix, t);
    const pl = rl ? null : plugAt(ix, t);
    const busy = rl
      ? {
          p: (t - rl.from) / Math.max(1e-6, rl.to - rl.from),
          text: fill(this.labels.reload, {
            name: "",
            secs: this.fmt1.format(Math.max(0, rl.to - t)),
          }).trim(),
        }
      : sw
        ? {
            p: (t - sw.t) / Math.max(1e-6, sw.time),
            text: this.labels.arm[sw.to]
              ? fill(this.labels.swap, {
                  from: this.armName(sw.from),
                  to: this.armName(sw.to),
                  secs: this.fmt1.format(Math.max(0, sw.t + sw.time - t)),
                })
              : "",
          }
        : pl
          ? {
              p: (t - pl.from) / Math.max(1e-6, pl.to - pl.from),
              text: fill(this.labels.plug, {
                name: "",
                secs: this.fmt1.format(Math.max(0, pl.to - t)),
              }).trim(),
            }
          : null;
    const busyKey = busy ? (rl ? "reload" : sw ? "swap" : "plug") : "";
    if (this.last.busy !== busyKey) {
      this.last.busy = busyKey;
      el.reload.dataset.kind = busyKey;
      el.reload.style.visibility = busy ? "visible" : "hidden";
    }
    if (busy) {
      el["reload-fill"].style.transform =
        `scaleX(${Math.min(1, Math.max(0, busy.p)).toFixed(3)})`;
      this.text("reload-text", busy.text);
    }
    this.renderBuffs();
    this.renderBonuses();
    // ---- playhead
    const x = timeX(ix, this.lineWidth, t).toFixed(1);
    if (this.last.playhead !== x) {
      this.last.playhead = x;
      el.playhead.style.transform = `translateX(${x}px)`;
      el.timeline.setAttribute("aria-valuenow", t.toFixed(1));
    }
    this.renderLog(false);
  }

  private armName(a: ArmKey) {
    return this.data.arms[a]?.name || this.labels.arm[a];
  }

  /** The hit feedback of the target: a short shake and a flash at the body or the head. */
  private renderTarget() {
    const { ix, t } = this;
    const i = lastAtOrBefore(ix.hitTimes, t);
    const age = i < 0 ? 9 : (t - ix.hitTimes[i]) / this.speed;
    let key = "rest";
    let x = 0;
    let flash = 0;
    let head = false;
    let colour = "#ffffff";
    if (age < 0.4) {
      const h = ix.hits[i];
      const strength = Math.sqrt(h.dmg / this.maxHit);
      head = !!h.weak;
      flash = Math.max(0, 1 - age / 0.16) * (0.2 + 0.35 * strength);
      if (!this.opts.still)
        x = (1.5 + 5 * strength) * Math.exp(-age / 0.08) * Math.cos(age * 58);
      const element = this.scene.hitElement[i];
      colour = h.weak
        ? "#ff6a5e"
        : h.crit
          ? "#ffc163"
          : element
            ? "#9dd6ff"
            : "#ffffff";
      key = `${x.toFixed(1)}/${flash.toFixed(2)}/${head}/${colour}`;
    }
    if (this.last.target === key) return;
    this.last.target = key;
    const s = this.el.target.style;
    s.setProperty("--rt-x", `${x.toFixed(2)}px`);
    s.setProperty("--rt-r", `${(x * 0.22).toFixed(2)}deg`);
    s.setProperty("--rt-flash-body", head ? "0" : flash.toFixed(2));
    s.setProperty("--rt-flash-head", head ? flash.toFixed(2) : "0");
    s.setProperty("--rt-flash", colour);
  }

  private renderMagazine(clip: number, mag: number) {
    const key = `${clip}/${mag}`;
    if (this.last.mag === key) return;
    const box = this.el.mag;
    if (this.last.magSize !== String(mag)) {
      this.last.magSize = String(mag);
      box.replaceChildren();
      if (mag > 0 && mag <= PIPS)
        for (let i = 0; i < mag; i++) {
          const p = document.createElement("span");
          p.className =
            "h-3.5 min-w-[3px] flex-1 rounded-[1px] bg-zinc-700 data-[on=true]:bg-primary";
          box.append(p);
        }
      else if (mag > PIPS) {
        const bar = document.createElement("span");
        bar.className = "bg-primary h-3.5 origin-left rounded-[1px]";
        bar.style.width = "100%";
        box.append(bar);
      }
    }
    if (mag > PIPS)
      (box.firstElementChild as HTMLElement).style.transform =
        `scaleX(${(clip / mag).toFixed(3)})`;
    else
      for (let i = 0; i < box.children.length; i++)
        (box.children[i] as HTMLElement).dataset.on = String(i < clip);
    this.last.mag = key;
    this.text("mag-text", mag > 0 ? `${clip} / ${mag}` : "–");
  }

  private renderBuffs() {
    const { t } = this;
    let self = 0;
    let enemy = 0;
    for (const tile of this.tiles.values()) {
      let now = null;
      for (const s of tile.spans) if ((now = buffAt(s, t))) break;
      if (!now) {
        if (tile.shown) {
          tile.shown = false;
          tile.el.hidden = true;
        }
        continue;
      }
      if (now.buff.unit === "self") self++;
      else enemy++;
      if (!tile.shown) {
        tile.shown = true;
        tile.el.hidden = false;
      }
      if (tile.lastStacks !== now.stacks) {
        tile.lastStacks = now.stacks;
        tile.stacks.textContent = now.stacks > 1 ? String(now.stacks) : "";
        tile.stacks.hidden = now.stacks <= 1;
      }
      const left =
        now.left === null
          ? "∞"
          : `${this.fmt1.format(now.left)} ${this.labels.seconds}`;
      if (tile.lastLeft !== left) {
        tile.lastLeft = left;
        tile.left.textContent = left;
      }
      const bar =
        now.left === null || !now.span
          ? "1"
          : Math.min(1, now.left / now.span).toFixed(3);
      if (tile.lastBar !== bar) {
        tile.lastBar = bar;
        tile.bar.style.transform = `scaleX(${bar})`;
      }
    }
    const none = `${self}/${enemy}`;
    if (this.last.none !== none) {
      this.last.none = none;
      this.el["no-self"].hidden = self > 0;
      this.el["no-enemy"].hidden = enemy > 0;
    }
  }

  private renderBonuses() {
    const list = bonusesAt(this.ix, this.t);
    const seen = new Set<string>();
    for (const b of list) {
      seen.add(b.bucket);
      let row = this.bonusRows.get(b.bucket);
      if (!row) {
        const el = document.createElement("div");
        el.className = "flex items-baseline justify-between gap-2 text-xs";
        const name = document.createElement("span");
        name.className = "text-muted-foreground min-w-0 truncate";
        name.textContent = this.labels.bucket[b.bucket] ?? b.bucket;
        const value = document.createElement("span");
        value.className = "text-data-ref font-medium tabular-nums";
        el.append(name, value);
        this.el.bonuses.append(el);
        row = { el, value, last: "", shown: true };
        this.bonusRows.set(b.bucket, row);
      }
      const abs = isAbsoluteBucket(b.bucket as ModelBucket);
      const text = `${b.value > 0 ? "+" : "−"}${abs ? this.fmt2.format(Math.abs(b.value)) : `${this.fmt1.format(Math.abs(b.value) * 100)} %`}`;
      if (row.last !== text) {
        row.last = text;
        row.value.textContent = text;
      }
      if (!row.shown) {
        row.shown = true;
        row.el.hidden = false;
      }
    }
    for (const [bucket, row] of this.bonusRows)
      if (!seen.has(bucket) && row.shown) {
        row.shown = false;
        row.el.hidden = true;
      }
    const none = String(list.length === 0);
    if (this.last.noBonus !== none) {
      this.last.noBonus = none;
      this.el["no-bonus"].hidden = list.length > 0;
    }
  }

  private toggleFilter(group: RowGroup) {
    if (this.filters.has(group)) this.filters.delete(group);
    else this.filters.add(group);
    for (const b of this.root.querySelectorAll<HTMLElement>("[data-filter]"))
      b.setAttribute(
        "aria-pressed",
        String(this.filters.has(b.dataset.filter as RowGroup)),
      );
    this.shownRows = this.rows.filter((r) => this.filters.has(r.group));
    this.rowTimes = Float64Array.from(this.shownRows, (r) => r.t);
    this.el["log-inner"].style.height = `${this.shownRows.length * ROW_H}px`;
    this.last.log = "";
    this.follow = true;
    this.renderLog(false);
  }

  /** The rows in view of the event log; the rows up to the time are bright, the others dim. */
  private renderLog(scrolled: boolean) {
    const box = this.el.log;
    const inner = this.el["log-inner"];
    const rows = this.shownRows;
    const cur = lastAtOrBefore(this.rowTimes, this.t + 1e-9);
    const view = this.logHeight;
    if (!scrolled && this.follow) {
      // keep the current row in the lower part of the view
      const want = Math.round(
        Math.max(
          0,
          Math.min(rows.length * ROW_H - view, (cur + 1) * ROW_H - view * 0.7),
        ),
      );
      if (Math.abs(this.logScroll - want) > 1) {
        box.scrollTop = want;
        this.logScroll = want;
      }
    }
    const first = Math.max(0, Math.floor(this.logScroll / ROW_H) - 2);
    const count = Math.min(rows.length - first, Math.ceil(view / ROW_H) + 5);
    const key = `${first}/${count}/${cur}/${rows.length}`;
    if (this.last.log === key) return;
    this.last.log = key;
    while (this.rowPool.length < count) {
      const r = document.createElement("button");
      r.type = "button";
      r.className =
        "hover:bg-accent/60 absolute inset-x-0 flex h-6 items-center gap-2 px-2 text-left text-xs data-[future=true]:opacity-40 data-[now=true]:bg-primary/15";
      r.innerHTML =
        '<span data-t class="text-muted-foreground w-11 shrink-0 text-right tabular-nums"></span>' +
        '<span data-x class="min-w-0 flex-1 truncate"></span>' +
        '<span data-v class="shrink-0 font-medium tabular-nums"></span>';
      r.tabIndex = -1;
      inner.append(r);
      this.rowPool.push(r);
    }
    this.rowPool.forEach((r, k) => {
      const i = first + k;
      if (k >= count || i >= rows.length) {
        r.hidden = true;
        return;
      }
      const row = rows[i];
      r.hidden = false;
      r.style.top = `${i * ROW_H}px`;
      r.dataset.future = String(i > cur);
      r.dataset.now = String(i <= cur && row.t === rows[Math.max(0, cur)].t);
      if (
        r.dataset.row !== String(i) ||
        r.dataset.len !== String(rows.length)
      ) {
        r.dataset.row = String(i);
        r.dataset.len = String(rows.length);
        r.dataset.group = row.group;
        (r.children[0] as HTMLElement).textContent = this.fmt2.format(
          Math.round(row.t * 100) / 100,
        );
        const x = r.children[1] as HTMLElement;
        x.textContent = row.note ? `${row.text} · ${row.note}` : row.text;
        x.className = `min-w-0 flex-1 truncate ${row.value ? "text-foreground/90" : TONE_CLASS[row.tone]}`;
        x.title = x.textContent;
        const v = r.children[2] as HTMLElement;
        v.textContent = row.value;
        v.className = `shrink-0 font-medium tabular-nums ${TONE_CLASS[row.tone]} ${row.off ? "line-through opacity-70" : ""}`;
      }
    });
    this.text("log-count", `${Math.max(0, cur + 1)} / ${rows.length}`);
  }
}
