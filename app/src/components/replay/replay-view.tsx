import {
  component$,
  useSignal,
  useVisibleTask$,
  type NoSerialize,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import {
  LuChevronFirst,
  LuChevronLast,
  LuCrosshair,
  LuPause,
  LuPlay,
  LuStepBack,
  LuStepForward,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useSpeakLocale } from "qwik-speak";
import type { ArmKey } from "../../lib/simulation";
import { bucketLabeler } from "../calculator/bucket-labels";
import { swapTexts } from "../calculator/swap-texts";
import { targetLabeler } from "../calculator/target-labels";
import { WEAPON_FRAME } from "../calculator/weapon-picker";
import { GameIcon } from "../game-icon/game-icon";
import type { ReplayData } from "./replay-calc";
import { DAMAGE_COLOURS } from "./replay-numbers";
import { ReplayPlayer, SPEEDS, type ReplayStats } from "./replay-player";
import { ROW_GROUPS, type ReplayLabels, type RowGroup } from "./replay-rows";
import {
  REPLAY_TARGETS,
  ReplayTarget,
  type ReplayTargetType,
} from "./replay-target";
import { replayTiles, TILE_GLYPH, type ReplayTile } from "./replay-tiles";
import { ARM_FILL, TIMELINE } from "./replay-timeline";

export interface ReplayViewProps {
  data: NoSerialize<ReplayData>;
  /** Icon files of the weapons (see GameIcon). */
  icons: Partial<Record<ArmKey, string[]>>;
  /** The target of the scene (today: the training dummy). */
  target?: ReplayTargetType;
}

/** The element of a replay view with the frame times of its player (browser check). */
export type ReplayRoot = HTMLElement & { replayStats?: () => ReplayStats };

const ARMS: ArmKey[] = ["main", "secondary", "melee"];

/** The glyph of a tile's kind (the fallback without a game icon), in the tile's colour. */
const TileGlyph = (props: { kind: ReplayTile["kind"]; colour: string }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    class="size-4"
    style={{ color: props.colour }}
    aria-hidden="true"
    dangerouslySetInnerHTML={TILE_GLYPH[props.kind]}
  />
);

/**
 * A buff tile (hidden until the player shows it): the icon of the game (GameIcon, loaded when the
 * tile becomes visible), else the glyph of its kind; the stacks, the bar and the time left are
 * filled by the player (`data-s`, `data-b`, `data-l`). Inline component: rendered once per replay.
 */
const BuffTile = (props: { tile: ReplayTile }) => {
  const c = props.tile.colour;
  const icons = [...props.tile.icons];
  const kind = props.tile.kind;
  return (
    <div
      data-buff={props.tile.key}
      hidden
      title={props.tile.title}
      class="flex w-[4.4rem] flex-col items-center gap-0.5"
    >
      <div
        class="bg-background relative flex size-10 items-center justify-center overflow-hidden rounded-md border"
        style={{ color: c, borderColor: `${c}55` }}
      >
        <span data-i class="flex size-full items-center justify-center">
          {icons.length ? (
            <GameIcon key={props.tile.key} name={icons} class="size-8">
              <TileGlyph kind={kind} colour={c} />
            </GameIcon>
          ) : (
            <TileGlyph kind={kind} colour={c} />
          )}
        </span>
        <span
          data-b
          class="absolute inset-x-0 bottom-0 h-[3px] origin-left"
          style={{ background: c }}
        />
        <span
          data-s
          class="bg-background/90 text-foreground absolute top-0 right-0 rounded-bl-sm px-1 text-[11px] leading-4 font-semibold tabular-nums"
        />
      </div>
      <div
        data-n
        class="text-foreground/90 w-full truncate text-center text-[10px] leading-3"
      >
        {props.tile.name}
      </div>
      <div
        data-l
        class="text-muted-foreground text-[10px] leading-3 tabular-nums"
      />
    </div>
  );
};

const panelTitle =
  "text-muted-foreground text-[11px] font-medium tracking-wide uppercase";
const transportButton =
  "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring flex size-8 items-center justify-center rounded-md focus-visible:ring-1 focus-visible:outline-hidden";

/**
 * The replay of a logged fight: the player's weapon, magazine, buffs and bonuses on the left, the
 * scene with the target in the middle, the event log on the right, the controls and the timeline
 * below. This component renders the frame once; ReplayPlayer fills and moves it.
 */
export const ReplayView = component$<ReplayViewProps>((props) => {
  const t = inlineTranslate();
  const locale = useSpeakLocale();
  const root = useSignal<HTMLElement>();
  const d = props.data!;
  // an enemy of the game data (its icon and HP bar), else the training dummy
  const type: ReplayTargetType = d.enemy ? "enemy" : (props.target ?? "dummy");
  const targetName =
    d.enemy?.name || t("calc.target.preset.dummy@@Training dummy");
  const targetIcon = d.enemy?.icon ?? "";
  const tl = targetLabeler();
  const bl = bucketLabeler(
    Object.fromEntries(
      Object.values(d.arms).flatMap((a) =>
        a.keyword ? [[a.keyword.id, a.keyword.name]] : [],
      ),
    ),
  );
  const swap = swapTexts();
  // placeholders that the player fills ({{x}} of the translation becomes {x})
  const name = "{name}";
  const hits = "{hits}";
  const count = "{count}";
  const parts = "{parts}";
  const clip = "{clip}";
  const mag = "{mag}";
  const secs = "{secs}";
  const from = "{from}";
  const to = "{to}";
  const stacks = "{stacks}";
  const id = "{id}";
  const hp = "{hp}";
  const max = "{max}";
  const labels: ReplayLabels = {
    lang: locale.lang,
    arm: {
      main: swap.arm("main"),
      secondary: swap.arm("secondary"),
      melee: swap.arm("melee"),
    },
    status: { ...tl.status },
    bucket: Object.fromEntries(
      d.log.bonuses.map((b) => [b.bucket, bl(b.bucket)]),
    ),
    weaponHit: t("replay.log.weaponHit@@Weapon hit"),
    pellets: t("replay.log.pellets@@{{parts}} pellets", { parts: parts }),
    heavyHit: t("replay.log.heavyHit@@Heavy attack"),
    crit: t("calc.crit@@Crit"),
    weak: t("calc.weakspot@@Weakspot"),
    tick: t("replay.log.tick@@{{name}}: tick", { name: name }),
    extra: t("replay.log.extra@@{{name}}: extra hits", { name: name }),
    blast: t("replay.log.blast@@Blast {{name}}", { name: name }),
    tree: t("calc.sim.tree@@Effect hits"),
    deviation: t("calc.sim.deviation@@Combat deviation"),
    skillHit: t("replay.log.skillHit@@Deviation skill"),
    beforeFight: t("replay.log.beforeFight@@before the fight"),
    shot: t("replay.log.shot@@Shot · {{clip}} / {{mag}} left", {
      clip: clip,
      mag: mag,
    }),
    lastBullet: t("replay.lastBullet@@Last bullet"),
    miss: t("replay.miss@@Miss"),
    proc: t("replay.log.proc@@{{name}} triggers", { name: name }),
    procHits: t("replay.log.procHits@@{{name}} triggers: {{hits}} hits", {
      name: name,
      hits: hits,
    }),
    procParts: t(
      "replay.log.procParts@@{{name}} triggers: {{hits}} hits (triggers {{count}} × parts {{parts}})",
      { name: name, hits: hits, count: count, parts: parts },
    ),
    reload: t("replay.log.reload@@Reload {{name}} · {{secs}} s", {
      name: name,
      secs: secs,
    }),
    reloadCut: t("replay.log.reloadCut@@ended early"),
    plug: t("replay.log.plug@@Bolt pull {{name}} · {{secs}} s", {
      name: name,
      secs: secs,
    }),
    plugCut: t("replay.log.plugCut@@broken by a switch, starts again"),
    swap: t("replay.log.swap@@Switch: {{from}} → {{to}} · {{secs}} s", {
      from: from,
      to: to,
      secs: secs,
    }),
    battle: t("calc.sim.battleSkill@@Battle skill"),
    ultimate: t("calc.sim.ultimate@@Ultimate"),
    kill: t("replay.kill@@Kill"),
    killHeavy: t("replay.killHeavy@@Kill (heavy attack)"),
    buffOn: t("replay.log.buffOn@@+ {{name}}", { name: name }),
    buffStacks: t("replay.log.buffStacks@@{{name}}: {{stacks}} stacks", {
      name: name,
      stacks: stacks,
    }),
    buffOff: t("replay.log.buffOff@@− {{name}}", { name: name }),
    skillBuff: t("replay.skillBuff@@Buff: {{name}}", { name: name }),
    buffUnknown: t("replay.buffUnknown@@Buff {{id}}", { id: id }),
    from: t("replay.from@@from {{name}}", { name: name }),
    stacks: t("replay.stacksN@@{{stacks}} stacks", { stacks: stacks }),
    noBuffs: t("replay.noBuffs@@none"),
    noBonuses: t("replay.noBonuses@@none"),
    seconds: t("replay.secondsUnit@@s"),
    play: t("replay.play@@Play (space)"),
    pause: t("replay.pause@@Pause (space)"),
    hp: t("replay.hp@@HP {{hp}} / {{max}}", { hp: hp, max: max }),
    immune: t("replay.immune@@immune"),
    killedAt: t("replay.killedAt@@Killed at {{secs}} s", { secs: secs }),
  };
  const groupName = (g: RowGroup) =>
    g === "hit"
      ? t("replay.filter.hit@@Hits")
      : g === "trigger"
        ? t("replay.filter.trigger@@Triggers")
        : g === "buff"
          ? t("replay.filter.buff@@Buffs")
          : t("replay.filter.action@@Shots and reloads");
  const armList = ARMS.filter((a) => !!d.arms[a]);
  const end = d.log.truncatedAt ?? d.log.end;
  const endText = end.toFixed(1);
  const speedLabel = t("replay.speed@@Speed");
  const tiles = replayTiles(d, labels);
  const selfTiles = tiles.filter((x) => x.unit === "self");
  const enemyTiles = tiles.filter((x) => x.unit !== "self");

  // eslint-disable-next-line qwik/no-use-visible-task -- canvas, animation frames and DOM sizes: browser only
  useVisibleTask$(({ cleanup }) => {
    const el = root.value as ReplayRoot | undefined;
    if (!el || !props.data) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const player = new ReplayPlayer(el, props.data, labels, {
      target: REPLAY_TARGETS[type],
      still,
    });
    el.replayStats = () => player.stats();
    cleanup(() => player.destroy());
  });

  return (
    <div
      ref={root}
      data-replay
      data-playing="false"
      class="group/rp flex min-h-0 flex-1 flex-col"
    >
      <div class="grid min-h-0 flex-1 grid-cols-[17rem_minmax(0,1fr)_21rem]">
        {/* ---- the player */}
        <div class="scroll-thin flex min-h-0 flex-col gap-3 overflow-y-auto border-r p-3">
          <div class="flex flex-col gap-1.5">
            <div class={panelTitle}>{t("replay.weaponInHand@@Weapon")}</div>
            {armList.map((a) => (
              <div
                key={a}
                data-rp="arm"
                data-arm={a}
                data-active="false"
                data-next="false"
                class="data-[active=true]:border-primary data-[active=true]:bg-primary/10 flex items-center gap-2 rounded-md border px-2 py-1.5 opacity-45 transition-opacity data-[active=true]:opacity-100 data-[next=true]:border-dashed data-[next=true]:opacity-80"
              >
                <GameIcon
                  name={[...(props.icons[a] ?? [])]}
                  class="h-7 w-14"
                  frame={WEAPON_FRAME}
                >
                  <LuCrosshair class="size-4" />
                </GameIcon>
                <div class="flex min-w-0 flex-col">
                  <span class="truncate text-xs font-medium">
                    {d.arms[a]?.name || labels.arm[a]}
                  </span>
                  <span class="text-muted-foreground flex items-center gap-1 text-[10px]">
                    <span
                      class="size-1.5 rounded-full"
                      style={{ background: ARM_FILL[a] }}
                    />
                    {labels.arm[a]}
                    {d.arms[a]?.keyword ? ` · ${d.arms[a]?.keyword?.name}` : ""}
                  </span>
                </div>
              </div>
            ))}
            <div data-rp="switching" hidden />
          </div>

          <div class="flex flex-col gap-1.5">
            <div class="flex items-baseline justify-between">
              <span class={panelTitle}>{t("calc.magazine@@Magazine")}</span>
              <span
                data-rp="mag-text"
                data-testid="replay-mag"
                class="text-sm font-semibold tabular-nums"
              />
            </div>
            <div data-rp="mag" class="flex h-3.5 gap-[2px]" />
            <div
              data-rp="reload"
              class="flex flex-col gap-1"
              style={{ visibility: "hidden" }}
            >
              <div class="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                <div
                  data-rp="reload-fill"
                  class="h-full origin-left bg-sky-400"
                  style={{ transform: "scaleX(0)" }}
                />
              </div>
              <div
                data-rp="reload-text"
                class="text-muted-foreground truncate text-[11px] tabular-nums"
              >
                &nbsp;
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-1.5">
            <div class={panelTitle}>
              {t("replay.selfBuffs@@Buffs on the player")}
            </div>
            <div
              data-rp="self-buffs"
              data-testid="replay-self-buffs"
              class="flex flex-wrap gap-x-1 gap-y-2"
            >
              {selfTiles.map((x) => (
                <BuffTile key={x.key} tile={x} />
              ))}
            </div>
            <div data-rp="no-self" class="text-muted-foreground text-xs">
              {labels.noBuffs}
            </div>
          </div>

          <div class="flex flex-col gap-1">
            <div class={panelTitle}>
              {t("replay.bonuses@@Bonuses of the effects now")}
            </div>
            <div data-rp="bonuses" class="flex flex-col gap-0.5" />
            <div data-rp="no-bonus" class="text-muted-foreground text-xs">
              {labels.noBonuses}
            </div>
          </div>
        </div>

        {/* ---- the scene */}
        <div
          data-rp="scene"
          class="relative min-h-0 overflow-hidden bg-[radial-gradient(ellipse_at_50%_38%,#27272a_0%,#131316_62%,#0b0b0d_100%)]"
        >
          {/* the ground */}
          <div class="absolute inset-x-0 bottom-0 h-[24%] border-t border-zinc-800/80 bg-[linear-gradient(to_bottom,#18181b,#0c0c0e)]" />
          {/* numbers of the fight so far */}
          <div class="absolute top-3 left-4 z-10 flex gap-5">
            <div>
              <div class={panelTitle}>
                {t("replay.damageSoFar@@Damage so far")}
              </div>
              <div
                data-rp="total"
                data-testid="replay-total"
                class="text-2xl leading-7 font-semibold tabular-nums"
              />
            </div>
            <div>
              <div class={panelTitle}>{t("replay.dpsSoFar@@DPS so far")}</div>
              <div
                data-rp="dps"
                class="text-primary text-2xl leading-7 font-semibold tabular-nums"
              />
            </div>
            <div hidden>
              <div class={panelTitle}>
                {t("replay.preFight@@Before the fight")}
              </div>
              <div
                data-rp="pre"
                class="text-muted-foreground text-2xl leading-7 font-semibold tabular-nums"
              />
            </div>
          </div>
          {/* colours of the numbers */}
          <div class="text-muted-foreground absolute top-3 right-4 z-10 flex flex-col items-end gap-0.5 text-[11px]">
            <span class="flex items-center gap-1.5">
              {t("calc.normal@@Normal hit")}
              <span
                class="size-2 rounded-full"
                style={{ background: DAMAGE_COLOURS.normal }}
              />
            </span>
            <span class="flex items-center gap-1.5">
              {labels.crit}
              <span
                class="size-2 rounded-full"
                style={{ background: DAMAGE_COLOURS.crit }}
              />
            </span>
            <span class="flex items-center gap-1.5">
              {labels.weak}
              <span
                class="size-2 rounded-full"
                style={{ background: DAMAGE_COLOURS.weak }}
              />
            </span>
            <span class="flex items-center gap-1.5">
              {t("calc.kw.statusDmg@@Status DMG")}
              <span
                class="size-2 rounded-full"
                style={{ background: DAMAGE_COLOURS.status }}
              />
            </span>
          </div>
          {/* the weapon (the shots start here) */}
          <div
            data-rp="muzzle"
            class="absolute top-[56%] left-[5%] flex items-center"
            style={{ color: ARM_FILL.main }}
          >
            <svg viewBox="0 0 96 40" class="h-10 w-24" aria-hidden="true">
              <path
                d="M2 14h58v-4h8v4h26v7H70l-4 5H50l-3 12H34l3-12H22l-6 6H6l4-8H2z"
                fill="currentColor"
                opacity="0.85"
              />
              <path d="M2 14h92v3H2z" fill="#000" opacity="0.25" />
            </svg>
          </div>
          <div
            data-rp="hand-name"
            class="text-muted-foreground absolute top-[calc(56%+2.75rem)] left-[5%] max-w-40 truncate text-[11px]"
          />
          {/* the target with its statuses above it */}
          <div class="absolute inset-x-0 top-[13%] bottom-[7%] flex flex-col items-center">
            <div class="flex min-h-[4.6rem] flex-col items-center justify-end gap-1">
              <div
                data-rp="enemy-buffs"
                data-testid="replay-enemy-buffs"
                class="flex flex-wrap justify-center gap-x-1 gap-y-2"
              >
                {enemyTiles.map((x) => (
                  <BuffTile key={x.key} tile={x} />
                ))}
              </div>
              <div data-rp="no-enemy" hidden />
            </div>
            <div
              class="text-muted-foreground mt-1 text-[11px]"
              data-testid="replay-target-name"
            >
              {targetName}
            </div>
            {/* the HP of an enemy: a bar, the HP left, a shield in a phase, the kill */}
            <div
              data-rp="hp"
              data-testid="replay-hp"
              hidden={!d.enemy}
              class="mt-1 flex w-56 flex-col items-center gap-0.5"
            >
              <div class="relative h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  data-rp="hp-fill"
                  class="absolute inset-y-0 left-0 w-full origin-left bg-rose-500 data-[phase=true]:bg-sky-300"
                />
              </div>
              <div
                data-rp="hp-text"
                data-testid="replay-hp-text"
                class="text-foreground/90 flex items-center gap-1 text-[11px] tabular-nums"
              />
            </div>
            <div data-rp="target" class="mt-2 min-h-0 flex-1">
              <ReplayTarget
                key={`target-${type}`}
                type={type}
                label={targetName}
                icon={targetIcon}
                class="h-full w-auto"
              />
            </div>
          </div>
          <canvas
            data-rp="canvas"
            class="pointer-events-none absolute inset-0 z-20 size-full"
          />
        </div>

        {/* ---- the event log */}
        <div class="flex min-h-0 flex-col border-l">
          <div class="flex flex-wrap items-center gap-1 border-b px-2 py-1.5">
            <span class={cn(panelTitle, "mr-auto")}>
              {t("replay.events@@Events")}
            </span>
            {ROW_GROUPS.map((g) => (
              <button
                key={g}
                type="button"
                data-filter={g}
                aria-pressed="true"
                class="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground hover:text-foreground focus-visible:ring-ring rounded-sm border px-1.5 py-0.5 text-[11px] focus-visible:ring-1 focus-visible:outline-hidden"
              >
                {groupName(g)}
              </button>
            ))}
          </div>
          <div
            data-rp="log"
            data-testid="replay-log"
            class="scroll-thin relative min-h-0 flex-1 overflow-y-auto"
          >
            <div data-rp="log-inner" class="relative" />
          </div>
          <div class="text-muted-foreground flex items-center justify-between border-t px-2 py-1 text-[11px] tabular-nums">
            <span>{t("replay.eventsDone@@Events up to now")}</span>
            <span data-rp="log-count" />
          </div>
        </div>
      </div>

      {/* ---- controls and timeline */}
      <div class="flex flex-col gap-1.5 border-t px-3 pt-2 pb-3">
        <div class="flex items-center gap-1">
          <button
            type="button"
            data-act="start"
            class={transportButton}
            aria-label={t("replay.toStart@@To the start (Home)")}
            title={t("replay.toStart@@To the start (Home)")}
          >
            <LuChevronFirst class="size-4" />
          </button>
          <button
            type="button"
            data-act="prev"
            class={transportButton}
            aria-label={t("replay.stepBack@@One step back (←)")}
            title={t("replay.stepBack@@One step back (←)")}
          >
            <LuStepBack class="size-4" />
          </button>
          <button
            type="button"
            data-act="toggle"
            data-testid="replay-toggle"
            class="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring flex size-9 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-hidden"
            aria-label={labels.play}
            title={labels.play}
          >
            <LuPlay class="size-4 translate-x-px group-data-[playing=true]/rp:hidden" />
            <LuPause class="hidden size-4 group-data-[playing=true]/rp:block" />
          </button>
          <button
            type="button"
            data-act="next"
            class={transportButton}
            aria-label={t("replay.stepForward@@One step forward (→)")}
            title={t("replay.stepForward@@One step forward (→)")}
          >
            <LuStepForward class="size-4" />
          </button>
          <button
            type="button"
            data-act="end"
            class={transportButton}
            aria-label={t("replay.toEnd@@To the end (End)")}
            title={t("replay.toEnd@@To the end (End)")}
          >
            <LuChevronLast class="size-4" />
          </button>
          <div class="ml-2 flex items-baseline gap-1 tabular-nums">
            <span
              data-rp="time"
              data-testid="replay-time"
              class="w-14 text-right text-lg leading-6 font-semibold"
            />
            <span class="text-muted-foreground text-xs">
              / {endText} {labels.seconds}
            </span>
          </div>
          <div class="ml-auto flex items-center gap-2">
            <span class="text-muted-foreground hidden text-[11px] xl:inline">
              {t(
                "replay.keys@@Space: play / pause · ← →: single step · Shift + ← →: 5 s · ↑ ↓: speed",
              )}
            </span>
            <span class="text-muted-foreground text-xs">{speedLabel}</span>
            <div
              role="radiogroup"
              aria-label={speedLabel}
              class="bg-background inline-flex rounded-md border p-0.5"
            >
              {SPEEDS.map((x) => (
                <button
                  key={x}
                  type="button"
                  role="radio"
                  data-speed={x}
                  aria-checked={x === 1 ? "true" : "false"}
                  class="text-muted-foreground hover:bg-accent hover:text-foreground aria-checked:bg-primary aria-checked:text-primary-foreground focus-visible:ring-ring h-6 min-w-9 rounded-sm px-1.5 text-xs font-medium tabular-nums focus-visible:ring-1 focus-visible:outline-hidden"
                >
                  {x}×
                </button>
              ))}
            </div>
          </div>
        </div>
        <div
          data-rp="timeline"
          data-testid="replay-timeline"
          role="slider"
          tabIndex={0}
          aria-label={t("replay.timeline@@Time of the fight")}
          aria-valuemin={d.log.start}
          aria-valuemax={end}
          class="bg-background focus-visible:ring-ring relative cursor-pointer touch-none overflow-hidden rounded-md border select-none focus-visible:ring-1 focus-visible:outline-hidden"
          style={{ height: `${TIMELINE.height}px` }}
        >
          <canvas
            data-rp="timeline-canvas"
            class="absolute inset-0 size-full"
          />
          <div
            data-rp="playhead"
            class="pointer-events-none absolute inset-y-0 left-0 w-0.5 -translate-x-px bg-white shadow-[0_0_6px_rgba(255,255,255,0.8)]"
          />
        </div>
        <div class="text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 text-[10px]">
          <span class="flex items-center gap-1">
            <span class="bg-primary/40 h-2 w-3 rounded-[1px]" />
            {t("replay.line.dps@@Damage per second")}
          </span>
          <span class="flex items-center gap-1">
            <span class="bg-primary h-2 w-px" />
            {t("replay.line.shots@@Shots (long: last bullet)")}
          </span>
          <span class="flex items-center gap-1">
            <span class="size-2 rounded-full bg-sky-300" />
            {t("replay.line.procs@@Triggers (bigger: more hits)")}
          </span>
          <span class="flex items-center gap-1">
            <span class="size-2 rotate-45 bg-pink-300" />
            {t("replay.line.casts@@Deviation skills")}
          </span>
          <span class="flex items-center gap-1">
            <span class="size-0 border-x-4 border-b-[7px] border-x-transparent border-b-lime-400" />
            {t("replay.line.kills@@Kills")}
          </span>
          <span class="flex items-center gap-1">
            <span class="bg-primary h-1 w-3" />
            <span class="h-1 w-3 bg-zinc-600" />
            {t("replay.line.hand@@Weapon in hand (dark: reload)")}
          </span>
          <span class="flex items-center gap-1">
            <span class="h-0.5 w-3 bg-rose-400" />
            {t("replay.line.windows@@Statuses and keyword buffs")}
          </span>
        </div>
      </div>
    </div>
  );
});
