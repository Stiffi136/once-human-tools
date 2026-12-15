/**
 * The event log of one run of the combat simulation, for the replay (see docs/research.md,
 * "Simulation replay"). The simulation writes it only on request (`simulateLog` in simulation.ts):
 * a normal run has no log and pays nothing for it.
 *
 * The log has three parts:
 *   - events in time order: shots, hits (with their damage), keyword procs, weapon switches, casts
 *     of the deviation skills, kills;
 *   - tracks, values that change in steps: the weapon in hand with its magazine, the reloads, the
 *     buffs on the player and the target (stacks, end of the duration), the bonuses that the
 *     effects of the logic trees give at each moment;
 *   - the numbers of the run (total damage, damage by source, shots …): the sum of the counted hits
 *     is the total damage.
 *
 * No framework code here; the log is plain JSON (it goes from the calculation worker to the page).
 */
import type { KeywordId } from "./keywords";
import type {
  ArmKey,
  SimCast,
  SimKillEvent,
  SimMode,
  SimSkill,
  SimSwap,
  SourceSplit,
} from "./simulation";
import type { TargetStatus } from "./target";

export type LogUnit = "self" | "enemy";

/** A shot of a gun: the rounds left in the magazine after it; `miss`: it did not hit. */
export interface LogShot {
  t: number;
  k: "shot";
  arm: ArmKey;
  clip: number;
  mag: number;
  miss?: true;
}

/**
 * Damage on the target. `dmg` is the damage of the whole event; `n` equal parts make it (the
 * pellets of a shot, hits of one keyword proc with the same outcome): one part is `dmg / n`.
 * `crit` / `weak`: the outcome that the simulation drew for the hit (in the expected mode the
 * damage is the mean of the hit, the outcome is what the triggers saw). `off`: before the fight
 * (melee attacks of the plan): not in the total damage.
 */
export interface LogHit {
  t: number;
  k: "hit";
  src: keyof SourceSplit;
  /** The weapon (null: the combat deviation and its skills). */
  arm: ArmKey | null;
  dmg: number;
  n: number;
  crit?: true;
  weak?: true;
  off?: true;
  /** A Blast Shrapnel (Explosive Shrapnel: every 20th Shrapnel trigger, +300 % base, a crit). */
  blast?: true;
}

/** A proc of a weapon's keyword: `hits` = `count` triggers × `parts` hit parts (stacks for Burn …). */
export interface LogProc {
  t: number;
  k: "proc";
  arm: ArmKey;
  hits: number;
  count: number;
  parts: number;
}

/** A weapon switch starts; the next weapon is in hand at `t + time`. */
export interface LogSwap {
  t: number;
  k: "swap";
  from: ArmKey;
  to: ArmKey;
  time: number;
  /** Buffs that the switch ended or reduced. */
  reset: SimSwap["reset"];
}

/** A cast of a deviation skill; its buff lasts until `until` (= t without one). */
export interface LogCast {
  t: number;
  k: "cast";
  skill: SimSkill["kind"];
  until: number;
}

/** A kill of the melee kill cycle (an object, not the target). */
export interface LogKill {
  t: number;
  k: "kill";
  heavy: boolean;
}

export type LogEvent = LogShot | LogHit | LogProc | LogSwap | LogCast | LogKill;

/** The weapon in hand ("switch": between two weapons) and its magazine, from `t` on. */
export interface LogHand {
  t: number;
  arm: ArmKey | "switch";
  clip: number;
  mag: number;
}

/** A reload from `from` to `to`; `done` false: a weapon switch or a refill ended it early. */
export interface LogReload {
  arm: ArmKey;
  from: number;
  to: number;
  done: boolean;
}

/**
 * A bolt pull (or pump) from `from` to `to`; `done` false: a weapon switch broke it (it starts again
 * when the weapon is drawn).
 */
export interface LogPlug {
  arm: ArmKey;
  from: number;
  to: number;
  done: boolean;
}

/**
 * A buff on a unit from `from` to `to`. `steps`: [time, stacks, end of the duration] at each
 * change (the end is null for a buff without one).
 *   - "buff": a buff of the logic trees (`id`);
 *   - "keyword": the stacks, traps or the buff of a weapon's keyword (`arm`, `keyword`): Burn
 *     stacks and the mark on the target, Fast Gunner and Fortress Warfare on the player;
 *   - "status": a status of the target (`status`) that no keyword track shows (Power Surge, a
 *     status of the target section, a status from a tree);
 *   - "skill": the buff of a deviation skill (`skill`: its index).
 */
export interface LogBuff {
  key: string;
  unit: LogUnit;
  kind: "buff" | "keyword" | "status" | "skill";
  id?: number;
  arm?: ArmKey;
  keyword?: KeywordId;
  status?: TargetStatus;
  skill?: number;
  from: number;
  to: number;
  steps: [number, number, number | null][];
}

/** The bonus of a bucket of the damage model that the effects of the trees give: [time, fraction]. */
export interface LogBonus {
  bucket: string;
  steps: [number, number][];
}

/** The numbers of the logged run (as the result of a simulation with one run). */
export interface LogSummary {
  total: number;
  split: SourceSplit;
  byWeapon: Record<ArmKey, number>;
  preFight: number;
  shots: number;
  hits: number;
  reloads: number;
  procs: number;
  extraHits: number;
}

export interface SimLog {
  mode: SimMode;
  /** Start (0, or negative: the melee attacks before the fight) and end of the fight in s. */
  start: number;
  end: number;
  events: LogEvent[];
  hand: LogHand[];
  reloads: LogReload[];
  /** The bolt pulls (weapons with a bolt pull; missing in logs of older versions). */
  plugs?: LogPlug[];
  buffs: LogBuff[];
  bonuses: LogBonus[];
  summary: LogSummary;
  /** The log reached its limit at this second: later events are missing (null: complete). */
  truncatedAt: number | null;
  /** The enemy (missing: a training dummy that does not die). */
  enemy?: LogEnemy;
}

/** At most this many events and steps in a log (a fight of 60 s has a few thousand). */
export const LOG_LIMIT = 60_000;

/** What the log reads from the simulation after each step of the fight. */
export interface LogProbe {
  hand: ArmKey | "switch";
  clip: number;
  mag: number;
  /** A reload of the weapon in hand runs. */
  reloading: boolean;
  /** The buffs to show: key, what it is, stacks and end of the duration (Infinity: none). */
  buffs: LogBuffState[];
  /** Changes when the bonuses of the trees change (then `bonuses` is read). */
  version: string;
  bonuses(): Record<string, number>;
}

export interface LogBuffState {
  key: string;
  unit: LogUnit;
  kind: LogBuff["kind"];
  id?: number;
  arm?: ArmKey;
  keyword?: KeywordId;
  status?: TargetStatus;
  skill?: number;
  stacks: number;
  until: number;
}

/** What the simulation gives the log at the end of the run. */
export interface LogEnd {
  start: number;
  end: number;
  swaps: SimSwap[];
  casts: SimCast[];
  kills: SimKillEvent[];
  summary: LogSummary;
  /** The enemy of the fight (SimInput.enemy; missing: a training dummy). */
  enemy?: LogEnemy;
}

/**
 * The enemy of a logged fight: max HP, the second of the kill (null: alive at the end) and the
 * immunity phases. The HP at a moment is the max HP less the hits up to it (the hits of the log are
 * the damage the HP lost; a hit in a phase has 0).
 */
export interface LogEnemy {
  hp: number;
  killAt: number | null;
  phases: { from: number; to: number; kind: "lock" | "invincible"; skill?: boolean }[];
}

/** Hits of one moment that are the same merge into one event (25 Shrapnel hits: a few events). */
const sameHit = (
  e: LogEvent,
  t: number,
  src: keyof SourceSplit,
  arm: ArmKey | null,
  crit: boolean,
  weak: boolean,
  counted: boolean,
  part: number,
  blast: boolean,
): e is LogHit =>
  e.k === "hit" &&
  e.t === t &&
  e.src === src &&
  e.arm === arm &&
  !!e.crit === crit &&
  !!e.weak === weak &&
  !e.off === counted &&
  !!e.blast === blast &&
  Math.abs(e.dmg / e.n - part) <= 1e-9 * Math.max(1, part);

/**
 * Writes the log of one run. The simulation calls `shot`, `hit`, `proc` and `reload` where they
 * happen and `step` after each step of the fight (the tracks follow from the state it reads).
 */
export class LogSink {
  private readonly events: LogEvent[] = [];
  private readonly hand: LogHand[] = [];
  private readonly reloads: LogReload[] = [];
  private readonly plugs: LogPlug[] = [];
  private readonly buffs: LogBuff[] = [];
  private readonly open = new Map<string, LogBuff>();
  private readonly bonuses = new Map<string, LogBonus>();
  private openReload: LogReload | null = null;
  private version: string | null = null;
  private size = 0;
  private truncatedAt: number | null = null;

  constructor(
    private readonly mode: SimMode,
    private readonly limit = LOG_LIMIT,
  ) {}

  /** Room for one more entry; at the limit the log stops (and says when). */
  private room(t: number): boolean {
    if (this.truncatedAt !== null) return false;
    if (this.size >= this.limit) {
      this.truncatedAt = t;
      return false;
    }
    this.size++;
    return true;
  }

  shot(t: number, arm: ArmKey, clip: number, mag: number, hit: boolean): void {
    if (!this.room(t)) return;
    this.events.push({ t, k: "shot", arm, clip, mag, ...(hit ? {} : { miss: true as const }) });
  }

  /** Damage of `parts` equal parts (see LogHit); `counted` false: before the fight. */
  hit(
    t: number,
    src: keyof SourceSplit,
    arm: ArmKey | null,
    dmg: number,
    crit: boolean,
    weak: boolean,
    parts: number,
    counted: boolean,
    blast = false,
  ): void {
    const n = Math.max(1, Math.round(parts));
    // the same hit of this moment again (the hits of one proc): one event with more parts
    for (let i = this.events.length - 1; i >= 0 && i >= this.events.length - 8; i--) {
      const e = this.events[i];
      if (e.t !== t) break;
      if (sameHit(e, t, src, arm, crit, weak, counted, dmg / n, blast)) {
        e.dmg += dmg;
        e.n += n;
        return;
      }
    }
    if (!this.room(t)) return;
    this.events.push({
      t,
      k: "hit",
      src,
      arm,
      dmg,
      n,
      ...(crit ? { crit: true as const } : {}),
      ...(weak ? { weak: true as const } : {}),
      ...(counted ? {} : { off: true as const }),
      ...(blast ? { blast: true as const } : {}),
    });
  }

  proc(t: number, arm: ArmKey, hits: number, count: number, parts: number): void {
    if (!this.room(t)) return;
    this.events.push({ t, k: "proc", arm, hits, count, parts });
  }

  /** A reload begins; it ends at `to` unless a switch or a refill ends it before. */
  reload(t: number, arm: ArmKey, to: number): void {
    if (!this.room(t)) return;
    this.openReload = { arm, from: t, to, done: false };
    this.reloads.push(this.openReload);
  }

  /** A bolt pull from `from` to `to` (after the fire step of a shot, or again after a switch). */
  plug(from: number, arm: ArmKey, to: number): void {
    if (!this.room(from)) return;
    this.plugs.push({ arm, from, to, done: true });
  }

  /** A weapon switch at `t` broke the last bolt pull. */
  plugCut(t: number): void {
    const p = this.plugs[this.plugs.length - 1];
    if (!p || p.to <= t) return;
    p.to = Math.max(p.from, t);
    p.done = false;
  }

  /** The state after a step of the fight at `t`: the tracks get a step where something changed. */
  step(t: number, p: LogProbe): void {
    if (this.truncatedAt !== null) return;
    // the reload ended (done, or cut by a switch or a refill)
    const r = this.openReload;
    if (r && (!p.reloading || p.hand !== r.arm)) {
      r.done = t >= r.to - 1e-9;
      r.to = Math.min(r.to, t);
      this.openReload = null;
    }
    const h = this.hand[this.hand.length - 1];
    if (!h || h.arm !== p.hand || h.clip !== p.clip || h.mag !== p.mag) {
      if (h && h.t === t) Object.assign(h, { arm: p.hand, clip: p.clip, mag: p.mag });
      else if (this.room(t)) this.hand.push({ t, arm: p.hand, clip: p.clip, mag: p.mag });
    }
    // buffs: new ones open a span, changed ones get a step, missing ones end
    const seen = new Set<string>();
    for (const b of p.buffs) {
      seen.add(b.key);
      const until = Number.isFinite(b.until) ? b.until : null;
      const span = this.open.get(b.key);
      if (!span) {
        if (!this.room(t)) return;
        const nb: LogBuff = {
          key: b.key,
          unit: b.unit,
          kind: b.kind,
          ...(b.id !== undefined ? { id: b.id } : {}),
          ...(b.arm !== undefined ? { arm: b.arm } : {}),
          ...(b.keyword !== undefined ? { keyword: b.keyword } : {}),
          ...(b.status !== undefined ? { status: b.status } : {}),
          ...(b.skill !== undefined ? { skill: b.skill } : {}),
          from: t,
          to: t,
          steps: [[t, b.stacks, until]],
        };
        this.open.set(b.key, nb);
        this.buffs.push(nb);
        continue;
      }
      const last = span.steps[span.steps.length - 1];
      if (last[1] === b.stacks && last[2] === until) continue;
      if (last[0] === t) {
        last[1] = b.stacks;
        last[2] = until;
      } else if (this.room(t)) span.steps.push([t, b.stacks, until]);
    }
    for (const [key, span] of this.open)
      if (!seen.has(key)) {
        span.to = t;
        this.open.delete(key);
      }
    // bonuses of the trees: only when the simulation says that they changed
    if (p.version !== this.version) {
      this.version = p.version;
      const now = p.bonuses();
      for (const bucket of new Set([...Object.keys(now), ...this.bonuses.keys()])) {
        const v = now[bucket] ?? 0;
        let tr = this.bonuses.get(bucket);
        if (!tr) {
          if (Math.abs(v) < 1e-12) continue;
          tr = { bucket, steps: [] };
          this.bonuses.set(bucket, tr);
        }
        const last = tr.steps[tr.steps.length - 1];
        if (last && Math.abs(last[1] - v) < 1e-12) continue;
        if (last && last[0] === t) last[1] = v;
        else if (this.room(t)) tr.steps.push([t, v]);
      }
    }
  }

  /** The finished log: open spans end with the fight; switches, casts and kills become events. */
  finish(end: LogEnd): SimLog {
    const stop = this.truncatedAt ?? end.end;
    for (const span of this.open.values()) span.to = stop;
    this.open.clear();
    if (this.openReload) {
      this.openReload.to = Math.min(this.openReload.to, stop);
      this.openReload = null;
    }
    const inLog = (t: number) => this.truncatedAt === null || t <= this.truncatedAt;
    const extra: LogEvent[] = [
      ...end.swaps.map((s): LogSwap => ({ t: s.at, k: "swap", from: s.from, to: s.to, time: s.time, reset: s.reset })),
      ...end.casts.map((c): LogCast => ({ t: c.at, k: "cast", skill: c.kind, until: c.until })),
      ...end.kills.map((x): LogKill => ({ t: x.at, k: "kill", heavy: x.heavy })),
    ].filter((e) => inLog(e.t));
    // the events of the run are in time order; the others go in at their time (after equal times)
    const events = [...this.events.map((e, i) => ({ e, i })), ...extra.map((e, i) => ({ e, i: this.events.length + i }))]
      .sort((a, b) => a.e.t - b.e.t || a.i - b.i)
      .map((x) => x.e);
    return {
      mode: this.mode,
      start: Math.min(0, end.start),
      end: end.end,
      events,
      hand: this.hand,
      reloads: this.reloads,
      plugs: this.plugs.filter((x) => inLog(x.from)),
      buffs: this.buffs,
      bonuses: [...this.bonuses.values()],
      summary: end.summary,
      truncatedAt: this.truncatedAt,
      ...(end.enemy ? { enemy: end.enemy } : {}),
    };
  }
}
