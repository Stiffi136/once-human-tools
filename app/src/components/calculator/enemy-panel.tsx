import {
  $,
  component$,
  useComputed$,
  useSignal,
  useTask$,
  type NoSerialize,
  type QRL,
  type Signal,
} from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { LuShield, LuSkull, LuX } from "@qwikest/icons/lucide";
import { bodyPartNames } from "../common/body-parts";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import {
  DEFAULT_TARGET,
  defaultEnemyState,
  TARGET_NUMBERS,
  type TargetState,
} from "../../lib/builds";
import { applyEnemy, applyParts } from "../../lib/enemy-target";
import type { EnemyPhase } from "../../lib/enemies";
import type { EnemyClass } from "../../lib/target";
import {
  chipClass,
  PickerDialog,
  PickerGroup,
  pickRowClass,
} from "../common/picker-dialog";
import { Hint } from "../common/hint";
import { DATA_REF_CLASS } from "../common/semantic-colors";
import { GameIcon } from "../game-icon/game-icon";
import { Button } from "../ui";
import { fieldClass } from "./effect-controls";
import {
  enemyRows,
  enemyView,
  filterEnemies,
  type EnemyContext,
  type EnemyRow,
} from "./enemy-view";
import { letters } from "./deviation-picker";
import { targetLabeler } from "./target-labels";

/** At most this many rows in the picker (a search narrows the list). */
const PICK_LIMIT = 240;

const CLASSES: Exclude<EnemyClass, "any">[] = [
  "boss",
  "leader",
  "elite",
  "normal",
];

/** The icon of an enemy: the codex picture, else the first letters of its name. */
export const enemyIcon = (
  key: string,
  icon: string,
  name: string,
  size: string,
) => (
  <GameIcon
    key={key}
    name={icon ? [icon] : []}
    class={cn(size, "overflow-hidden rounded-md")}
  >
    <span class="text-foreground/80 text-[0.6875rem] leading-none font-semibold tracking-wide">
      {letters(name)}
    </span>
  </GameIcon>
);

/** The dialog to choose an enemy: search, class filter, rows with icon, class and species. */
export const EnemyPicker = component$<{
  show: Signal<boolean>;
  rows: EnemyRow[];
  selected: string;
  onPick$: QRL<(id: string) => void>;
}>(({ show, rows, selected, onPick$ }) => {
  const t = inlineTranslate();
  const names = targetLabeler();
  const search = useSignal("");
  const cls = useSignal<EnemyClass | "">("");
  const phases = useSignal(false);
  // a closed picker keeps no search (the target section equals a fresh page), an open one starts
  // without filters
  useTask$(({ track }) => {
    track(() => show.value);
    search.value = "";
    cls.value = "";
    phases.value = false;
  });
  const list = useComputed$(() =>
    filterEnemies(rows, search.value).filter(
      (r) => (!cls.value || r.cls === cls.value) && (!phases.value || r.phases),
    ),
  );
  const count = list.value.length;
  const more = count - PICK_LIMIT;
  const shown = list.value.slice(0, PICK_LIMIT);
  return (
    <PickerDialog
      show={show}
      size="lg"
      title={t("calc.enemy.pick@@Choose an enemy")}
      search={search}
      placeholder={t("calc.enemy.search@@Search a name or a number")}
      count={t("calc.matches@@Matches: {{n}}", { n: count })}
      closeLabel={t("calc.close@@Close")}
    >
      {show.value && (
        <div q:slot="filters" class="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            class={chipClass(!cls.value)}
            onClick$={() => (cls.value = "")}
          >
            {t("calc.filterAll@@All")}
          </button>
          {CLASSES.map((c) => (
            <button
              key={c}
              type="button"
              data-enemy-filter={c}
              class={chipClass(cls.value === c)}
              onClick$={() => (cls.value = cls.value === c ? "" : c)}
            >
              {names.enemyClass[c]}
            </button>
          ))}
          <button
            type="button"
            class={chipClass(phases.value)}
            onClick$={() => (phases.value = !phases.value)}
          >
            <LuShield class="size-3.5" />
            {t("calc.enemy.withPhases@@With immunity phases")}
          </button>
        </div>
      )}
      {show.value && (
        <div class="flex flex-col gap-3">
          <PickerGroup
            title={t("calc.enemy.all@@Enemies of the game data")}
            cols={3}
            empty={count ? "" : t("calc.enemy.noMatch@@No enemy matches.")}
          >
            {shown.map((r) => (
              <button
                key={r.id}
                type="button"
                data-enemy={r.id}
                aria-pressed={r.id === selected}
                class={cn(
                  pickRowClass,
                  r.id === selected && "border-primary bg-primary/10",
                )}
                onClick$={async () => {
                  await onPick$(r.id);
                  show.value = false;
                }}
              >
                {enemyIcon(`pick-${r.id}`, r.icon, r.name, "size-9 shrink-0")}
                <span class="flex min-w-0 flex-col">
                  <span class="truncate text-sm">{r.name}</span>
                  <span class="text-muted-foreground truncate text-[11px]">
                    {names.enemyClass[r.cls]} · {names.species[r.species]} ·{" "}
                    {r.id}
                  </span>
                </span>
                {r.phases && (
                  <LuShield
                    class="text-muted-foreground ml-auto size-3.5 shrink-0"
                    aria-label={t(
                      "calc.enemy.withPhases@@With immunity phases",
                    )}
                  />
                )}
              </button>
            ))}
          </PickerGroup>
          {count > PICK_LIMIT && (
            <p class="text-muted-foreground text-xs">
              {t(
                "calc.enemy.more@@{{more}} more: search a name to narrow the list.",
                { more: more },
              )}
            </p>
          )}
        </div>
      )}
    </PickerDialog>
  );
});

/**
 * The enemy of the target section: none (the training dummy, the default) or an enemy of the game
 * data with its mode, level, grade, players, scenario difficulty, HP, body parts, immunity phases
 * and the end of the fight at the kill.
 */
export const EnemySection = component$<{
  target: TargetState;
  enemies: Signal<NoSerialize<EnemyContext> | undefined>;
}>((props) => {
  const t = inlineTranslate();
  const fmt = useFormatNumber();
  const names = targetLabeler();
  // readable names of the body parts (the identifier of the game data is the tooltip)
  const partName = bodyPartNames();
  const show = useSignal(false);
  const tg = props.target;

  const rows = useComputed$(() => {
    const c = props.enemies.value;
    return c ? enemyRows(c) : [];
  });
  const view = useComputed$(() => {
    const c = props.enemies.value;
    const s = tg.enemy;
    return c && s ? enemyView(c, { ...s }) : null;
  });

  const pick = $((id: string) => {
    const c = props.enemies.value;
    if (!c) return;
    const s = defaultEnemyState(id);
    // the level of the choice before (when the new enemy has it)
    if (tg.enemy) {
      s.level = tg.enemy.level;
      s.mode = tg.enemy.mode;
      s.untilKill = tg.enemy.untilKill;
    }
    applyEnemy(tg, c, s);
  });
  const remove = $(() => {
    tg.enemy = null;
    tg.enemyClass = "any";
    tg.species = "any";
    tg.immune = [];
    for (const k of TARGET_NUMBERS) tg[k] = DEFAULT_TARGET[k];
  });
  const setParts = $((part: string, weak: string) => {
    const c = props.enemies.value;
    const s = tg.enemy;
    const e = s && c?.byId.get(s.id);
    if (!s || !e) return;
    s.part = part;
    s.weakPart = weak;
    applyParts(tg, e, s);
  });

  const modeName: Record<string, string> = {
    "00": t("calc.enemy.mode.novice@@Novice"),
    "01": t("calc.enemy.mode.solo@@Solo"),
    "02": t("calc.enemy.mode.squad@@Squad"),
    "03": t("calc.enemy.mode.raid@@Base raid"),
  };
  const pct = (x: number) => `${fmt(Math.round(x * 1000) / 10)} %`;
  const factor = (x: number) => `×${fmt(Math.round(x * 1000) / 1000)}`;
  const phaseText = (p: EnemyPhase) => {
    const lock = pct(p.lock);
    const sec = p.seconds !== null ? fmt(p.seconds) : "";
    const at = p.at !== null ? pct(p.at) : "";
    if (p.at === null) {
      if (p.seconds === null)
        return t(
          "calc.enemy.phase.open@@Invincible from the spawn until a mechanic ends it (not in the client data)",
        );
      const kind =
        p.kind === "lock"
          ? t("calc.enemy.phase.lockKind@@HP locked at {{lock}}", {
              lock: lock,
            })
          : t("calc.enemy.phase.invKind@@Invincible");
      return t(
        "calc.enemy.phase.skill@@{{kind}} for {{sec}} s, cast by a skill (its trigger is not in the client data)",
        { kind: kind, sec: sec },
      );
    }
    if (p.seconds === null)
      return t(
        "calc.enemy.phase.lockOpen@@At {{at}} HP: HP locked at {{lock}} until a mechanic ends it (not simulated)",
        { at: at, lock: lock },
      );
    return p.kind === "lock"
      ? t(
          "calc.enemy.phase.lock@@At {{at}} HP: HP locked at {{lock}} for {{sec}} s",
          { at: at, lock: lock, sec: sec },
        )
      : t("calc.enemy.phase.inv@@At {{at}} HP: invincible for {{sec}} s", {
          at: at,
          sec: sec,
        });
  };

  const v = view.value ?? null;
  const s = tg.enemy;
  // values for the texts (simple variables for the translations)
  const levelFrom = v ? (v.levels[0] ?? 0) : 0;
  const levelTo = v ? (v.levels[v.levels.length - 1] ?? 0) : 0;
  const floorText = v && v.floor !== null ? pct(v.floor) : "";
  const skillList = v ? v.skillSeconds.map((x) => fmt(x)).join(", ") : "";
  const condList = v
    ? v.conditional
        .map(([a, x]) => `${a} ${fmt(Math.round(x * 1000) / 1000)}`)
        .join(", ")
    : "";
  const selectClass = cn(fieldClass, "text-foreground h-8 w-full");
  const label = "text-muted-foreground flex h-4 items-center gap-1.5 text-xs";

  if (!props.enemies.value)
    return (
      <p class="text-muted-foreground text-[11px]">
        {t(
          "calc.enemy.noData@@The enemies are not in this game data (read your game data again, or wait for the site's next data).",
        )}
      </p>
    );

  return (
    <div class="flex flex-col gap-3" data-enemy-section>
      <EnemyPicker
        show={show}
        rows={rows.value}
        selected={s?.id ?? ""}
        onPick$={pick}
      />
      {!v || !s ? (
        <div class="flex items-center gap-3 rounded-md border border-dashed px-3 py-2.5">
          <span class="text-muted-foreground text-xs">
            {t(
              "calc.enemy.dummy@@Training dummy: it does not die, no HP, no phases (the default; older builds).",
            )}
          </span>
          <Button
            size="sm"
            look="outline"
            class="ml-auto h-7 shrink-0 px-2.5 text-xs"
            data-enemy-choose
            onClick$={() => (show.value = true)}
          >
            {t("calc.enemy.choose@@Choose an enemy …")}
          </Button>
        </div>
      ) : (
        <EnemyCard
          key={`enemy-${v.id}`}
          name={String(v.name)}
          icon={String(v.icon)}
          id={String(v.id)}
          sub={`${names.enemyClass[v.cls]} · ${names.species[v.species]}`}
          onChange$={() => (show.value = true)}
          onRemove$={remove}
        />
      )}

      {v && s && (
        <>
          <div class="grid grid-cols-3 gap-x-3 gap-y-2.5">
            <label class="flex min-w-0 flex-col gap-1">
              <span class={label}>{t("calc.enemy.modeLabel@@Mode")}</span>
              <select
                class={selectClass}
                data-enemy-field="mode"
                value={v.mode}
                onChange$={(_, el) => (s.mode = el.value)}
              >
                {v.modes.map((m) => (
                  <option key={m} value={m} selected={m === v.mode}>
                    {modeName[m] ?? m}
                  </option>
                ))}
              </select>
            </label>
            <label class="flex min-w-0 flex-col gap-1">
              <span class={label}>
                {t("calc.enemy.levelLabel@@Level")}
                <Hint
                  text={t(
                    "calc.enemy.levelHint@@The level of the enemy (the middle digits of its combat unit number). Levels {{from}} to {{to}} have HP in the data; another value takes the nearest one.",
                    { from: levelFrom, to: levelTo },
                  )}
                />
              </span>
              <input
                type="number"
                inputMode="numeric"
                data-enemy-field="level"
                min={v.levels[0]}
                max={v.levels[v.levels.length - 1]}
                class={cn(selectClass, "text-right tabular-nums")}
                value={s.level}
                onInput$={(_, el) => (s.level = el.value)}
              />
            </label>
            <label class="flex min-w-0 flex-col gap-1">
              <span class={label}>
                {t("calc.enemy.gradeLabel@@Grade")}
                <Hint
                  text={t(
                    "calc.enemy.gradeHint@@The difficulty grade of a dungeon (combat_difficulty_prototype_data): a factor of the HP. Enemies without grades in the data keep their HP.",
                  )}
                />
              </span>
              <select
                class={selectClass}
                data-enemy-field="grade"
                disabled={!v.grades.length}
                onChange$={(_, el) => (s.grade = el.value)}
              >
                <option value="0" selected={s.grade === "0"}>
                  {t("calc.enemy.none@@None")}
                </option>
                {v.grades.map((g) => (
                  <option
                    key={g}
                    value={String(g)}
                    selected={s.grade === String(g)}
                  >
                    {String(g)}
                  </option>
                ))}
              </select>
            </label>
            <label class="flex min-w-0 flex-col gap-1">
              <span class={label}>
                {t("calc.enemy.playersLabel@@Players (open world)")}
                <Hint
                  text={t(
                    "calc.enemy.playersHint@@In the open world an enemy has more HP for each player that fights it (combat_unit_property_auto_adjust_data: 1 to 4 players). Dungeons do not use it.",
                  )}
                />
              </span>
              <select
                class={selectClass}
                data-enemy-field="players"
                onChange$={(_, el) => (s.players = el.value)}
              >
                {["1", "2", "3", "4"].map((n) => (
                  <option key={n} value={n} selected={s.players === n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label class="col-span-2 flex min-w-0 flex-col gap-1">
              <span class={label}>
                {t("calc.enemy.stageLabel@@Scenario difficulty")}
                <Hint
                  text={t(
                    "calc.enemy.stageHint@@The HP factor of a difficulty of the season scenarios (season_monster_difficulty_adjustment_data, by class and level). The game adds it to the factor of the grade and the players (an assumption: the sum).",
                  )}
                />
              </span>
              <select
                class={selectClass}
                data-enemy-field="stage"
                onChange$={(_, el) => (s.stage = el.value)}
              >
                <option value="" selected={!s.stage}>
                  {t("calc.enemy.none@@None")}
                </option>
                {v.stages.map((x) => (
                  <option
                    key={x.id}
                    value={String(x.id)}
                    selected={s.stage === String(x.id)}
                  >
                    {`${x.id} · ${factor(x.factor)}${
                      x.range === 2
                        ? ` · ${t("calc.enemy.stageOpen@@outside dungeons")}`
                        : x.range === 3
                          ? ` · ${t("calc.enemy.stageDungeon@@dungeons only")}`
                          : ""
                    }`}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* HP */}
          <div class="flex flex-wrap items-end gap-x-4 gap-y-2">
            <div class="flex min-w-0 flex-col gap-1">
              <span class={label}>
                {t("calc.enemy.hpLabel@@HP")}
                <Hint
                  text={t(
                    "calc.enemy.hpHint@@max_hp of the level and mode (combat_property_inner_*) × (1 + (A − 1) + (S − 1) + HP % of its buffs); A = grade × players (rounded to 3 decimals), S = the scenario difficulty. Enter a number to use your own HP.",
                  )}
                />
              </span>
              <div class="flex items-center gap-2 text-xs">
                <span
                  class={cn(DATA_REF_CLASS, "text-sm")}
                  data-enemy-hp
                  title="combat_property_inner_*: max_hp"
                >
                  {fmt(v.hp.total)}
                </span>
                {v.hp.manual === null && (
                  <span class="text-muted-foreground tabular-nums">
                    {`= ${fmt(v.hp.base)} × (1 + ${fmt(Math.round((v.hp.adjust - 1) * 1000) / 1000)} + ${fmt(Math.round((v.hp.stage - 1) * 1000) / 1000)}${v.hp.buffs ? ` + ${fmt(v.hp.buffs)}` : ""})`}
                  </span>
                )}
              </div>
            </div>
            <label class="flex w-36 flex-col gap-1">
              <span class={label}>{t("calc.enemy.hpManual@@Own HP")}</span>
              <input
                type="number"
                inputMode="numeric"
                data-enemy-field="hp"
                placeholder={String(v.hp.base ? v.hp.total : "")}
                class={cn(
                  selectClass,
                  "text-right tabular-nums",
                  s.hp.trim() && "border-sky-400/60",
                )}
                value={s.hp}
                onInput$={(_, el) => (s.hp = el.value)}
              />
            </label>
          </div>

          {/* body parts */}
          <div class="grid grid-cols-2 gap-x-3 gap-y-2.5">
            <label class="flex min-w-0 flex-col gap-1">
              <span class={label}>
                {t("calc.enemy.partLabel@@Body hits")}
                <Hint
                  text={t(
                    "calc.enemy.partHint@@The part that the hits without a weakspot hit (unit_triggers body_list: dam_rate). It sets the field “Body part”.",
                  )}
                />
              </span>
              <select
                class={selectClass}
                data-enemy-field="part"
                onChange$={(_, el) => setParts(el.value, s.weakPart)}
              >
                {v.parts
                  .filter((p) => p[1] !== 1)
                  .map((p) => (
                    <option
                      key={p[0]}
                      value={p[0]}
                      selected={s.part === p[0]}
                      title={p[0]}
                    >
                      {`${partName(p[0])} · ×${fmt(p[2])}${p[1] === 2 ? ` · ${t("calc.enemy.hard@@hard")}` : ""}`}
                    </option>
                  ))}
                {v.parts.every((p) => p[1] === 1) &&
                  v.parts.map((p) => (
                    <option
                      key={p[0]}
                      value={p[0]}
                      selected={s.part === p[0]}
                      title={p[0]}
                    >
                      {`${partName(p[0])} · ×${fmt(p[2])}`}
                    </option>
                  ))}
              </select>
            </label>
            <label class="flex min-w-0 flex-col gap-1">
              <span class={label}>
                {t("calc.enemy.weakLabel@@Weakspot hits")}
                <Hint
                  text={t(
                    "calc.enemy.weakHint@@The weak part (type 1) that the weakspot hits of your weakspot hit rate hit, with its own factor. “None”: the enemy has no weakspot, no hit is a weakspot hit.",
                  )}
                />
              </span>
              <select
                class={selectClass}
                data-enemy-field="weakPart"
                onChange$={(_, el) => setParts(s.part, el.value)}
              >
                <option value="" selected={!s.weakPart}>
                  {t("calc.enemy.noWeak@@None (no weakspot)")}
                </option>
                {v.parts
                  .filter((p) => p[1] === 1)
                  .map((p) => (
                    <option
                      key={p[0]}
                      value={p[0]}
                      selected={s.weakPart === p[0]}
                      title={p[0]}
                    >
                      {`${partName(p[0])} · ×${fmt(p[2])}`}
                    </option>
                  ))}
              </select>
            </label>
          </div>

          {/* phases */}
          <fieldset class="flex flex-col gap-1.5">
            <legend class="flex items-center gap-1.5 pb-1.5 text-xs font-semibold tracking-wide uppercase">
              {t("calc.enemy.phases@@Immunity phases")}
              <Hint
                text={t(
                  "calc.enemy.phasesHint@@Phases of the enemy's init buffs: NodeLockHp keeps the HP at a share until some seconds after an HP threshold, NodeSwitchInvincible makes it invincible. In a phase the hits deal 0; their effects still trigger (in a full invincibility the hits are not processed). Phases whose trigger or end is not in the client data are listed only.",
                )}
              />
            </legend>
            {v.simPhases.length || v.otherPhases.length || v.floor !== null ? (
              <>
                {v.simPhases.length > 0 && (
                  <label class="flex cursor-pointer items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      class="accent-primary size-3.5"
                      data-enemy-field="phases"
                      checked={s.phases}
                      onChange$={(_, el) => (s.phases = el.checked)}
                    />
                    {t(
                      "calc.enemy.usePhases@@Simulate the phases of the game data",
                    )}
                  </label>
                )}
                <ul class="flex flex-col gap-0.5 pl-1 text-[11px]">
                  {v.simPhases.map((p, i) => (
                    <li
                      key={`s${i}`}
                      class="flex items-center gap-1.5"
                      data-enemy-phase
                    >
                      <LuShield class="text-data-ref size-3 shrink-0" />
                      <span title={`buff ${p.buff}`}>{phaseText(p)}</span>
                    </li>
                  ))}
                  {v.otherPhases.map((p, i) => (
                    <li
                      key={`o${i}`}
                      class="text-muted-foreground flex items-center gap-1.5"
                    >
                      <LuShield class="size-3 shrink-0 opacity-50" />
                      <span title={`buff ${p.buff}`}>{phaseText(p)}</span>
                    </li>
                  ))}
                  {v.floor !== null && (
                    <li class="text-muted-foreground flex items-center gap-1.5">
                      <LuSkull class="size-3 shrink-0 opacity-60" />
                      {t(
                        "calc.enemy.floor@@The HP never falls below {{floor}} (an HP lock without an end: it dies only by a script).",
                        { floor: floorText },
                      )}
                    </li>
                  )}
                </ul>
              </>
            ) : (
              <p class="text-muted-foreground text-[11px]">
                {t(
                  "calc.enemy.noPhases@@No phases in the init buffs of this enemy.",
                )}
              </p>
            )}
            <div class="flex flex-wrap items-end gap-x-3 gap-y-2 pt-1">
              <label class="flex w-24 flex-col gap-1">
                <span class={label}>
                  {t("calc.enemy.skillCount@@Skill phases")}
                  <Hint
                    text={t(
                      "calc.enemy.skillHint@@An assumption: phases of the enemy's skills (when and how often its AI uses them is in the server's AI files, not in the client). The simulation puts them at evenly spaced HP shares (2 phases: at 67 % and 33 %).",
                    )}
                  />
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={10}
                  data-enemy-field="skillPhases"
                  class={cn(selectClass, "text-right tabular-nums")}
                  value={s.skillPhases}
                  onInput$={(_, el) => (s.skillPhases = el.value)}
                />
              </label>
              <label class="flex w-24 flex-col gap-1">
                <span class={label}>
                  {t("calc.enemy.skillSeconds@@Seconds each")}
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  data-enemy-field="skillSeconds"
                  placeholder={
                    v.skillSeconds.length ? String(v.skillSeconds[0]) : ""
                  }
                  class={cn(selectClass, "text-right tabular-nums")}
                  value={s.skillSeconds}
                  onInput$={(_, el) => (s.skillSeconds = el.value)}
                />
              </label>
              <label class="flex h-8 cursor-pointer items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  class="accent-primary size-3.5"
                  checked={s.skillFull}
                  onChange$={(_, el) => (s.skillFull = el.checked)}
                />
                {t("calc.enemy.skillFull@@Full (hits trigger nothing)")}
              </label>
              {v.skillSeconds.length > 0 && (
                <span class="text-muted-foreground pb-2 text-[11px]">
                  {t(
                    "calc.enemy.skillData@@Durations in the data: {{list}} s",
                    {
                      list: skillList,
                    },
                  )}
                </span>
              )}
            </div>
          </fieldset>

          <label class="flex cursor-pointer items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              class="accent-primary size-3.5"
              data-enemy-field="untilKill"
              checked={s.untilKill}
              onChange$={(_, el) => (s.untilKill = el.checked)}
            />
            {t(
              "calc.enemy.untilKill@@The fight ends with the kill (at most 600 s); off: the fight runs its duration",
            )}
          </label>
          {v.conditional.length > 0 && (
            <p class="text-muted-foreground text-[11px]">
              {t(
                "calc.enemy.conditional@@Not counted (they need a condition of the enemy's buffs): {{list}}",
                { list: condList },
              )}
            </p>
          )}
        </>
      )}
    </div>
  );
});

/** The card of the chosen enemy: icon, name, class and species, change and remove. */
const EnemyCard = component$<{
  name: string;
  icon: string;
  id: string;
  sub: string;
  onChange$: QRL<() => void>;
  onRemove$: QRL<() => void>;
}>(({ name, icon, id, sub, onChange$, onRemove$ }) => {
  const t = inlineTranslate();
  return (
    <div
      class="bg-background flex items-center gap-3 rounded-md border px-3 py-2"
      data-enemy-card={id}
    >
      {enemyIcon(`card-${id}`, icon, name, "size-11 shrink-0")}
      <div class="flex min-w-0 flex-col">
        <span class="truncate text-sm font-medium" data-enemy-name>
          {name}
        </span>
        <span class="text-muted-foreground truncate text-[11px]">
          {sub} · {id}
        </span>
      </div>
      <div class="ml-auto flex shrink-0 items-center gap-1.5">
        <Button
          size="sm"
          look="outline"
          class="h-7 px-2.5 text-xs"
          onClick$={onChange$}
        >
          {t("calc.enemy.change@@Change")}
        </Button>
        <Button
          size="sm"
          look="ghost"
          class="text-muted-foreground h-7 gap-1 px-2 text-xs"
          data-enemy-remove
          onClick$={onRemove$}
        >
          <LuX class="size-3.5" />
          {t("calc.enemy.remove@@Training dummy")}
        </Button>
      </div>
    </div>
  );
});
