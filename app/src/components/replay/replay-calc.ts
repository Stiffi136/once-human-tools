/**
 * The replay of a build's simulation, made in the calculation worker (calc-engine.ts, job
 * "replay"): the event log of one run (lib/sim-log.ts) with the names that the page needs to show
 * it. The fight is the one of the result: the same plan of the weapon switches and the same skill
 * timings (from the worker's cache of the last simulations, else the simulation runs first).
 * "random": one random fight instead (real crits and weakspot hits; its total differs from an
 * expected result). No Qwik code and no worker code here.
 */
import type { BuildData } from "../../lib/builds";
import type { JobControl } from "../../lib/calc-jobs";
import { gameText, tableByKey } from "../../lib/data";
import { keywordIconNames } from "../../lib/icons";
import {
  keywordHolder,
  KEYWORD_SPECS,
  type Element,
  type KeywordId,
  type KeywordKind,
} from "../../lib/keywords";
import type { SimLog } from "../../lib/sim-log";
import { analyzeBuff, buffKey } from "../../lib/sim-tree";
import {
  simulateLog,
  type ArmKey,
  type SimInput,
  type SimMode,
  type SimResult,
  type SimSettings,
  type SimSkill,
} from "../../lib/simulation";
import type { TargetStatus } from "../../lib/target";
import type { GameContext } from "../calculator/build-calc";
import { simOfBuild, type SimView } from "../calculator/sim-calc";

/** A weapon of the fight. */
export interface ReplayArm {
  name: string;
  melee: boolean;
  pellets: number;
  /** Its keyword (null: none): the name of the game, the element of its damage (null: weapon damage). */
  keyword: {
    id: KeywordId;
    name: string;
    kind: KeywordKind;
    element: Element | null;
  } | null;
}

/** A buff of the logic trees in the log. */
export interface ReplayBuffInfo {
  /** Name of the buff in the game ("" if it has none). */
  name: string;
  /** The effect it comes from: weapon trait, mod, armor … ("" if not known). */
  source: string;
  /** Icon file of the buff in the game (buff_level_data icon_path; "" none). */
  icon: string;
  /** The game shows it in the buff column of the unit. */
  shown: boolean;
}

export interface ReplayData {
  log: SimLog;
  /** "result": the fight of the result (expected mode: the same numbers); "random": one random fight. */
  kind: "result" | "random";
  /** The result that the fight belongs to. */
  result: {
    total: number;
    dps: number;
    duration: number;
    mode: SimMode;
    runs: number;
    /** Damage per second of the fight, per second (all sources). */
    timeline: number[];
  };
  arms: Partial<Record<ArmKey, ReplayArm>>;
  /** Buffs of the log by buff id. */
  buffs: Record<string, ReplayBuffInfo>;
  /**
   * Icon files of the keyword tiles (best first; GameIcon shows the first that exists): the icon of
   * the buff column of the game, then the keyword's icon of the mod screen (keywordIcons).
   */
  keywordIcons: Partial<Record<KeywordId, string[]>>;
  /** Icon files of the status tiles of the target (the same way). */
  statusIcons: Partial<Record<TargetStatus, string[]>>;
  /** The deviation skills by index: kind and element of the hits (element_type; null: no hits). */
  skills: { kind: SimSkill["kind"]; element: number | null }[];
  /** Element of the combat deviation's own hits (element_type), null: none. */
  deviationElement: number | null;
  /** The enemy of the target (lib/enemies.ts; missing: the training dummy): name and codex icon. */
  enemy?: { id: string; name: string; icon: string };
}

type Rows = Record<string, Record<string, unknown>>;

const armOf = (
  name: string,
  base: SimInput["base"],
  melee: boolean,
  kwName: (id: KeywordId) => string,
): ReplayArm => {
  const p = base.keyword?.params ?? null;
  return {
    name,
    melee,
    pellets: Math.max(1, base.pellets),
    keyword: p
      ? { id: p.id, name: kwName(p.id), kind: p.kind, element: p.element }
      : null,
  };
};

/**
 * The buff of each status of the target whose icon the game's buff column shows: the keyword buff
 * (buff_tag_data `buff` of the status tag), frozen the state 110403100 of Frost Vortex.
 */
export const STATUS_BUFF: Record<
  TargetStatus,
  { buff: number; keyword?: KeywordId }
> = {
  burn: { buff: 110200000, keyword: "burn" },
  surge: { buff: 110300000, keyword: "surge" },
  vortex: { buff: 110400000, keyword: "vortex" },
  mark: { buff: 110500000, keyword: "bullseye" },
  frozen: { buff: 110403100 },
  tearer: { buff: 111000000 },
};

/**
 * The icon of a keyword or status in the buff column of a unit ("player" or "enemy"): the icon of
 * the buff itself, else of the first buff of its family (1102xxxxx … for Burn: the states and
 * sub-buffs) with an icon that the column shows. Power Surge 110300000 has none, its state
 * 110305000 has `debuff_lightning.png`; Fortress Warfare 110600000 none, 110600100 `skill_buff_bcdy_m.png`.
 */
export function columnIcon(
  levels: Rows,
  buff: number,
  column: "player" | "enemy",
): string {
  const own = levels[`(${buff}, 1)`]?.icon_path;
  if (typeof own === "string" && own) return own;
  const family = Math.floor(buff / 100000);
  let best: [number, string] | null = null;
  for (const k in levels) {
    const r = levels[k];
    const id = Number(r?.buff_template_id);
    if (
      Math.floor(id / 100000) !== family ||
      r[`show_in_${column}_column`] !== 1
    )
      continue;
    const icon = r.icon_path;
    if (typeof icon === "string" && icon && (!best || id < best[0]))
      best = [id, icon];
  }
  return best?.[1] ?? "";
}

/** The icon lists of the keyword and status tiles (see ReplayData.keywordIcons). */
export function tileIcons(
  levels: Rows,
  tabs: Rows,
): Pick<ReplayData, "keywordIcons" | "statusIcons"> {
  const tab = keywordIconNames(tabs as never);
  const keywordIcons: ReplayData["keywordIcons"] = {};
  for (const k of KEYWORD_SPECS) {
    const column = keywordHolder(k.id) === "self" ? "player" : "enemy";
    const list = [columnIcon(levels, k.buffId, column), tab[k.status] ?? ""];
    keywordIcons[k.id] = [...new Set(list.filter(Boolean))];
  }
  const statusIcons: ReplayData["statusIcons"] = {};
  for (const [st, s] of Object.entries(STATUS_BUFF) as [
    TargetStatus,
    (typeof STATUS_BUFF)[TargetStatus],
  ][]) {
    const spec = s.keyword
      ? KEYWORD_SPECS.find((k) => k.id === s.keyword)
      : undefined;
    const list = [
      columnIcon(levels, s.buff, "enemy"),
      spec ? (tab[spec.status] ?? "") : "",
    ];
    statusIcons[st] = [...new Set(list.filter(Boolean))];
  }
  return { keywordIcons, statusIcons };
}

/** The replay of a simulation that ran (`view`) with its input: one logged run and the names. */
export async function replayOf(
  g: GameContext,
  input: SimInput,
  settings: SimSettings,
  view: SimView,
  random: boolean,
  /** Name of the main weapon (a build without a secondary or melee weapon has no names of the weapons). */
  mainName = "",
): Promise<ReplayData> {
  const s: SimSettings = random
    ? { ...settings, mode: "random", runs: 1 }
    : settings;
  const log = simulateLog(input, s, view);
  const tr = g.keywords?.tr ?? null;
  const kwName = (id: KeywordId) => {
    const k = g.keywords?.data.byId.get(id);
    return k ? gameText(k.name as never, tr) : id;
  };
  const lo = input.loadout;
  const arms: ReplayData["arms"] = {
    main: armOf(view.armNames.main || mainName, input.base, false, kwName),
  };
  if (lo?.secondary)
    arms.secondary = armOf(
      view.armNames.secondary ?? "",
      lo.secondary.base,
      false,
      kwName,
    );
  if (lo?.melee)
    arms.melee = armOf(view.armNames.melee ?? "", lo.melee.base, true, kwName);
  // names of the buffs in the log, and the effect whose tree casts each one
  const ids = [
    ...new Set(log.buffs.flatMap((b) => (b.id !== undefined ? [b.id] : []))),
  ];
  const buffs: ReplayData["buffs"] = {};
  const getTable = g.getTable ?? tableByKey;
  const rows = (await getTable("data/buff_level_data").catch(
    () => ({}),
  )) as Rows;
  // an older snapshot has no keyword table: the tiles then have the icons of the buffs only
  const tabs = (await getTable("client/effect_keyword_tab_config_data").catch(
    () => ({}),
  )) as Rows;
  if (ids.length) {
    const nameOf = (id: number) => {
      const n = rows[`(${id}, 1)`]?.buff_name;
      const name = n ? gameText(n as never, tr) : "";
      if (name) return name;
      // no name: a short description without numbers is one ("Shrapnel Trigger Count", the counter
      // 110120000 of Explosive Shrapnel)
      const d = rows[`(${id}, 1)`]?.buff_desc;
      const desc = d ? gameText(d as never, tr).trim() : "";
      return desc.length <= 32 && !/[{#\n\d]/.test(desc) ? desc : "";
    };
    // the roots (weapon trait, mods, armor …) and the buffs that their trees cast
    const sourceOf = new Map<number, string>();
    const roots = [
      ...input.roots,
      ...(lo?.secondary?.roots ?? []),
      ...(lo?.melee?.roots ?? []),
    ];
    for (const r of roots) {
      const name = nameOf(r.buffId);
      if (!name) continue;
      const key = buffKey(r.buffId, r.level);
      if (!input.program.buffs[key]) continue;
      for (const k of analyzeBuff(input.program, key, {
        switching: !!lo || !!input.skills?.some((x) => x.redraw !== undefined),
      }).buffs) {
        const id = input.program.buffs[k]?.id;
        if (id !== undefined && !sourceOf.has(id)) sourceOf.set(id, name);
      }
    }
    for (const id of ids) {
      const row = rows[`(${id}, 1)`] ?? {};
      const name = nameOf(id);
      const source = sourceOf.get(id) ?? "";
      buffs[id] = {
        name,
        source: source === name ? "" : source,
        icon: typeof row.icon_path === "string" ? row.icon_path : "",
        shown: !!row.show_in_player_column || !!row.show_in_enemy_column,
      };
    }
  }
  return {
    log,
    kind: random ? "random" : "result",
    result: {
      total: view.total,
      dps: view.dps,
      duration: view.settings.duration,
      mode: view.settings.mode,
      runs: view.runs,
      timeline: view.timeline.map(
        (b) =>
          b.weapon +
          b.keyword +
          b.dot +
          b.extra +
          b.tree +
          b.deviation +
          b.skill,
      ),
    },
    arms,
    buffs,
    ...tileIcons(rows, tabs),
    skills: (input.skills ?? []).map((x) => ({
      kind: x.kind,
      element: x.hits ? x.hits.element : null,
    })),
    deviationElement: input.base.deviation?.element ?? null,
  };
}

/** What `replayOfBuild` needs from the worker: the simulation runner and the cache of the simulations. */
export interface ReplayHost {
  run: (input: SimInput, s: SimSettings) => Promise<SimResult>;
  cached: () => SimView | null | undefined;
  store: (v: SimView | null) => void;
}

/**
 * The replay of a stored build (null without a weapon or without keyword data). The simulation of
 * the build comes from the cache when it is there (`host.cached`); the plan of the build is made
 * again in both cases (it holds the input of the run).
 */
export async function replayOfBuild(
  g: GameContext,
  build: BuildData,
  random: boolean,
  host: ReplayHost,
  ctl?: JobControl,
): Promise<ReplayData | null> {
  const hit = host.cached();
  let captured: { input: SimInput; settings: SimSettings } | null = null;
  const view = await simOfBuild(g, build, async (input, settings) => {
    captured = { input, settings };
    return hit ?? host.run(input, settings);
  });
  if (!view || !captured) return null;
  if (hit === undefined || hit === null) host.store(view);
  await ctl?.checkpoint();
  const c = captured as { input: SimInput; settings: SimSettings };
  const mainName = build.weaponId
    ? (g.weaponNames.get(build.weaponId) ?? "")
    : "";
  const data = await replayOf(g, c.input, c.settings, view, random, mainName);
  // the enemy of the target: its name and icon for the scene
  const foe = build.target.enemy;
  if (data && foe && c.input.enemy && data.log.enemy)
    data.enemy = {
      id: foe.id,
      name: g.enemies?.names.get(foe.id) ?? foe.id,
      icon: g.enemies?.byId.get(foe.id)?.icon ?? "",
    };
  return data;
}
