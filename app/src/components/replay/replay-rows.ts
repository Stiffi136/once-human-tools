/**
 * The rows of the replay's event log and the names it uses, made once from the logged fight. The
 * texts come from the page as templates with {placeholders} (the page translates them); this
 * module only fills them. No framework code.
 */
import type { Element } from "../../lib/keywords";
import type { LogBuff, LogHit } from "../../lib/sim-log";
import type { ReplayIndex } from "../../lib/sim-replay";
import type { ArmKey } from "../../lib/simulation";
import type { ReplayData } from "./replay-calc";
import { styleOf, type NumberStyle } from "./replay-numbers";

/** Texts of the replay in the language of the page; {name} … are filled in (see `fill`). */
export interface ReplayLabels {
  lang: string;
  arm: Record<ArmKey, string>;
  status: Record<string, string>;
  bucket: Record<string, string>;
  weaponHit: string;
  pellets: string;
  heavyHit: string;
  crit: string;
  weak: string;
  tick: string;
  extra: string;
  /** A Blast Shrapnel (LogHit.blast): "Blast {name}". */
  blast: string;
  tree: string;
  deviation: string;
  skillHit: string;
  beforeFight: string;
  shot: string;
  lastBullet: string;
  miss: string;
  proc: string;
  procHits: string;
  procParts: string;
  reload: string;
  reloadCut: string;
  plug: string;
  plugCut: string;
  swap: string;
  battle: string;
  ultimate: string;
  kill: string;
  killHeavy: string;
  buffOn: string;
  buffStacks: string;
  buffOff: string;
  skillBuff: string;
  buffUnknown: string;
  from: string;
  stacks: string;
  noBuffs: string;
  noBonuses: string;
  seconds: string;
  play: string;
  pause: string;
  /** The HP of an enemy: "{hp} / {max}", in a phase, after the kill ("{secs}"). */
  hp?: string;
  immune?: string;
  killedAt?: string;
}

/** Fill the {placeholders} of a template. */
export const fill = (
  template: string,
  values: Record<string, string | number>,
): string =>
  template.replace(/\{(\w+)\}/g, (m, k: string) =>
    k in values ? String(values[k]) : m,
  );

export type RowGroup = "hit" | "trigger" | "buff" | "action";
export const ROW_GROUPS: RowGroup[] = ["hit", "trigger", "buff", "action"];

export interface LogRow {
  t: number;
  group: RowGroup;
  text: string;
  /** Marks after the text: "Crit", "Weakspot", "× 25". */
  note: string;
  /** The damage (hits), else "". */
  value: string;
  tone: NumberStyle | "muted" | "proc" | "buff" | "action";
  /** Not in the total damage (before the fight). */
  off: boolean;
}

/** element_type of the game (formula.ts ELEMENT_TYPE) as an element of the keywords. */
const ELEMENT_OF_TYPE: Record<number, Element> = {
  1: "blaze",
  2: "frost",
  3: "shock",
  6: "blast",
};
export const elementOfType = (x: number | null | undefined): Element | null =>
  x === null || x === undefined ? null : (ELEMENT_OF_TYPE[x] ?? null);

/** The element of a hit's damage (null: weapon damage, which has the colours of crit and weakspot). */
export function hitElement(d: ReplayData, h: LogHit): Element | null {
  if (h.src === "deviation") return elementOfType(d.deviationElement);
  if (h.src === "skill") {
    const els = d.skills.map((s) => elementOfType(s.element));
    // the skills of a build have one element in the data; with two different ones: none
    return els.every((e) => e === els[0]) ? (els[0] ?? null) : null;
  }
  // weapon damage and the own hits of the trees (the log has no element for them)
  if (h.src === "weapon" || h.src === "tree" || !h.arm) return null;
  return d.arms[h.arm]?.keyword?.element ?? null;
}

/** Name of a buff span for the bar and the log. */
export function buffName(d: ReplayData, l: ReplayLabels, b: LogBuff): string {
  if (b.kind === "keyword")
    return (b.arm && d.arms[b.arm]?.keyword?.name) || b.keyword || "";
  if (b.kind === "status") return l.status[b.status ?? ""] ?? b.status ?? "";
  if (b.kind === "skill") {
    const kind = d.skills[b.skill ?? 0]?.kind;
    return fill(l.skillBuff, {
      name: kind === "ultimate" ? l.ultimate : l.battle,
    });
  }
  const info = d.buffs[b.id ?? 0];
  return info?.name || info?.source || fill(l.buffUnknown, { id: b.id ?? 0 });
}

/** Where a buff comes from ("" if it says so itself or is not known). */
export function buffSource(d: ReplayData, b: LogBuff): string {
  if (b.kind === "keyword") return (b.arm && d.arms[b.arm]?.name) || "";
  if (b.kind !== "buff") return "";
  const info = d.buffs[b.id ?? 0];
  return info?.name ? info.source : "";
}

/** The rows of the log in time order. */
export function buildRows(
  d: ReplayData,
  ix: ReplayIndex,
  l: ReplayLabels,
  fmt: (x: number, digits?: number) => string,
): LogRow[] {
  const armName = (a: ArmKey) => d.arms[a]?.name || l.arm[a];
  const kwName = (a: ArmKey | null) => (a && d.arms[a]?.keyword?.name) || "";
  const rows: (LogRow & { order: number })[] = [];
  let order = 0;
  const add = (r: LogRow) => rows.push({ ...r, order: order++ });
  for (const e of ix.log.events) {
    if (e.k === "shot") {
      const last = e.clip === 0 && e.mag > 1;
      add({
        t: e.t,
        group: "action",
        text: fill(l.shot, { clip: e.clip, mag: e.mag }),
        note: [e.miss ? l.miss : "", last ? l.lastBullet : ""]
          .filter(Boolean)
          .join(" · "),
        value: "",
        tone: e.miss ? "muted" : "action",
        off: false,
      });
    } else if (e.k === "hit") {
      const el = hitElement(d, e);
      const melee = !!e.arm && !!d.arms[e.arm]?.melee;
      const text = e.blast
        ? fill(l.blast, { name: kwName(e.arm) })
        : e.src === "weapon"
          ? melee
            ? l.heavyHit
            : l.weaponHit
          : e.src === "dot"
            ? fill(l.tick, { name: kwName(e.arm) })
            : e.src === "extra"
              ? fill(l.extra, { name: kwName(e.arm) })
              : e.src === "tree"
                ? l.tree
                : e.src === "keyword"
                  ? kwName(e.arm)
                  : e.src === "deviation"
                    ? l.deviation
                    : l.skillHit;
      const pellets = e.src === "weapon" && e.n > 1;
      add({
        t: e.t,
        group: "hit",
        text,
        note: [
          e.crit ? l.crit : "",
          e.weak ? l.weak : "",
          e.n > 1
            ? pellets
              ? fill(l.pellets, { parts: e.n })
              : `× ${fmt(e.n)}`
            : "",
          e.off ? l.beforeFight : "",
        ]
          .filter(Boolean)
          .join(" · "),
        value: fmt(Math.round(e.dmg)),
        tone: styleOf(!!e.crit, !!e.weak, el),
        off: !!e.off,
      });
    } else if (e.k === "proc") {
      const name = kwName(e.arm);
      add({
        t: e.t,
        group: "trigger",
        text:
          e.hits > 1
            ? e.parts > 1 || e.count > 1
              ? fill(l.procParts, {
                  name,
                  hits: e.hits,
                  count: e.count,
                  parts: e.parts,
                })
              : fill(l.procHits, { name, hits: e.hits })
            : fill(l.proc, { name }),
        note: "",
        value: "",
        tone: "proc",
        off: false,
      });
    } else if (e.k === "swap") {
      add({
        t: e.t,
        group: "action",
        text: fill(l.swap, {
          from: armName(e.from),
          to: armName(e.to),
          secs: fmt(e.time, 2),
        }),
        note: "",
        value: "",
        tone: "action",
        off: false,
      });
    } else if (e.k === "cast") {
      add({
        t: e.t,
        group: "trigger",
        text: e.skill === "ultimate" ? l.ultimate : l.battle,
        note: "",
        value: "",
        tone: "proc",
        off: false,
      });
    } else if (e.k === "kill") {
      add({
        t: e.t,
        group: "trigger",
        text: e.heavy ? l.killHeavy : l.kill,
        note: "",
        value: "",
        tone: "proc",
        off: false,
      });
    }
  }
  for (const r of ix.log.reloads) {
    add({
      t: r.from,
      group: "action",
      text: fill(l.reload, {
        name: armName(r.arm),
        secs: fmt(r.to - r.from, 2),
      }),
      note: r.done || r.to >= ix.end - 1e-9 ? "" : l.reloadCut,
      value: "",
      tone: "action",
      off: false,
    });
  }
  for (const p of ix.log.plugs ?? []) {
    add({
      t: p.from,
      group: "action",
      text: fill(l.plug, {
        name: armName(p.arm),
        secs: fmt(p.to - p.from, 2),
      }),
      note: p.done || p.to >= ix.end - 1e-9 ? "" : l.plugCut,
      value: "",
      tone: "action",
      off: false,
    });
  }
  // buffs: on, a change of the stacks, off (a refresh of the duration alone is no row)
  for (const b of ix.log.buffs) {
    const name = buffName(d, l, b);
    let stacks = 0;
    b.steps.forEach((s, i) => {
      if (i === 0)
        add({
          t: s[0],
          group: "buff",
          text: fill(l.buffOn, { name }),
          note: s[1] > 1 ? fill(l.stacks, { stacks: s[1] }) : "",
          value: "",
          tone: "buff",
          off: false,
        });
      else if (s[1] !== stacks)
        add({
          t: s[0],
          group: "buff",
          text: fill(l.buffStacks, { name, stacks: s[1] }),
          note: "",
          value: "",
          tone: "buff",
          off: false,
        });
      stacks = s[1];
    });
    if (b.to < ix.end - 1e-9)
      add({
        t: b.to,
        group: "buff",
        text: fill(l.buffOff, { name }),
        note: "",
        value: "",
        tone: "muted",
        off: false,
      });
  }
  // events first at equal times: the shot, its hit, then what it started
  const rank: Record<RowGroup, number> = {
    action: 0,
    hit: 1,
    trigger: 1,
    buff: 2,
  };
  return rows
    .sort(
      (a, b) => a.t - b.t || rank[a.group] - rank[b.group] || a.order - b.order,
    )
    .map((r) => ({
      t: r.t,
      group: r.group,
      text: r.text,
      note: r.note,
      value: r.value,
      tone: r.tone,
      off: r.off,
    }));
}
