import { component$ } from "@builder.io/qwik";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import type { KeywordResult } from "../../lib/damage";
import type {
  KeywordId,
  KeywordParams,
  KeywordTrigger,
} from "../../lib/keywords";
import { isAbsoluteBucket, type ModelBucket } from "../../lib/mods";
import { Badge, Card } from "../ui";

/** The keyword of the selected weapon (plain data, serializable). */
export interface TraitView {
  /** Trait name and text (translated). */
  traitName: string;
  traitText: string;
  /** Keyword (null: the trait has no keyword the calculator knows). */
  keyword: KeywordId | null;
  keywordName: string;
  params: KeywordParams | null;
  trigger: KeywordTrigger;
  /** Static bonuses of the trait in the model (no condition, no duration). */
  bonuses: { bucket: ModelBucket; attr: string; value: number; name: string }[];
  /** Names of the trait's other effects (conditional or outside the model). */
  notIncluded: string[];
}

export interface KeywordPanelProps {
  view: TraitView | null;
  result: KeywordResult | null;
  /** The user's trigger chance per shot (fraction), null = from the game data. */
  override: number | null;
  weaponBurstDps: number;
  weaponSustainedDps: number;
  totalBurstDps: number;
  totalSustainedDps: number;
  /** Psi Intensity used (status keywords). */
  psi: number;
}

const Stat = component$<{ label: string; value: string; strong?: boolean }>(
  ({ label, value, strong }) => (
    <div class="rounded-base bg-background flex flex-col px-3 py-2">
      <span class="text-muted-foreground text-xs">{label}</span>
      <span
        class={
          strong
            ? "text-primary text-lg font-semibold tabular-nums"
            : "font-medium tabular-nums"
        }
      >
        {value}
      </span>
    </div>
  ),
);

/** Keyword of the weapon trait: description, trigger, damage per trigger, DPS share. */
export const KeywordPanel = component$<KeywordPanelProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const v = props.view;
  const r = props.result;
  const n0 = (x: number) => fn(Math.round(x));
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 1 });
  const n2 = (x: number) => fn(x, { maximumFractionDigits: 2 });
  const p1 = (x: number) => `${fn(x * 100, { maximumFractionDigits: 1 })} %`;

  if (!v) return null;
  const p = v.params;

  // short description of how the keyword works, with the values after bonuses
  const base = p1(r?.base ?? p?.base ?? 0);
  const dur = n1(r?.duration ?? p?.duration ?? 0);
  const tick = n2(p?.tick ?? 0);
  const stacks = r?.maxStacks ?? p?.stacks ?? 1;
  let how = "";
  if (p?.kind === "hit")
    how = t(
      "calc.kw.howHit@@Each trigger deals {{base}} of Attack as weapon DMG (Weapon DMG, crit, weakspot and falloff apply).",
      { base },
    );
  else if (p?.id === "burn")
    how = t(
      "calc.kw.howBurn@@Each stack deals {{base}} of Psi Intensity as status DMG every {{tick}} s for {{dur}} s, up to {{n}} stacks. Each trigger adds a stack and refreshes the duration.",
      { base, tick, dur, n: stacks },
    );
  else if (p?.id === "vortex")
    how = t(
      "calc.kw.howVortex@@Each trigger creates a vortex that deals {{base}} of Psi Intensity as status DMG every {{tick}} s for {{dur}} s, up to {{n}} vortices at the same time.",
      { base, tick, dur, n: stacks },
    );
  else if (p?.kind === "burst")
    how = t(
      "calc.kw.howBurst@@Each trigger deals {{base}} of Psi Intensity as status DMG.",
      { base },
    );
  else if (p?.id === "bullseye")
    how = t(
      "calc.kw.howMark@@Marks the target: Vulnerability +{{base}} for {{dur}} s.",
      { base, dur },
    );
  else if (p?.id === "fortress")
    how = t(
      "calc.kw.howFortress@@Creates an area: Weapon DMG +{{base}} for {{dur}} s inside it.",
      { base, dur },
    );
  else if (p?.id === "fastGunner")
    how = t(
      "calc.kw.howFastGunner@@Per stack: fire rate +{{base}} and Attack +1 % for {{dur}} s, up to {{n}} stacks.",
      { base, dur, n: stacks },
    );

  const trig = v.trigger;
  const fromData = p1(trig.chance);
  const kwDps =
    props.totalBurstDps > 0 && r ? r.burstDps / props.totalBurstDps : 0;
  const isBuff = p?.kind === "buff";
  const isStatus = p?.kind === "dot" || p?.kind === "burst";

  return (
    <Card.Root class="lg:col-span-2">
      <Card.Header class="pb-3">
        <Card.Title class="flex flex-wrap items-center gap-2">
          {t("calc.kw.heading@@Weapon trait")}
          <span class="text-muted-foreground text-base font-normal">
            {v.traitName}
          </span>
          {v.keyword && <Badge>{v.keywordName}</Badge>}
        </Card.Title>
        {v.traitText && (
          <Card.Description class="whitespace-pre-line">
            {v.traitText}
          </Card.Description>
        )}
      </Card.Header>
      <Card.Content class="flex flex-col gap-3">
        {(v.bonuses.length > 0 || v.notIncluded.length > 0) && (
          <p class="text-muted-foreground text-xs">
            {v.bonuses.length > 0 &&
              t("calc.kw.traitBonuses@@Trait bonuses in the model:") +
                " " +
                v.bonuses
                  .map(
                    (x) =>
                      `${x.name} ${isAbsoluteBucket(x.bucket) ? `+${n2(x.value)}` : `+${p1(x.value)}`}`,
                  )
                  .join(", ") +
                ". "}
            {v.notIncluded.length > 0 &&
              t(
                "calc.kw.traitNotIncluded@@Not included (conditional, add them under Bonuses if needed):",
              ) +
                " " +
                v.notIncluded.join(", ")}
          </p>
        )}
        {!p && (
          <p class="text-muted-foreground text-sm">
            {t(
              "calc.kw.noKeyword@@This trait has no keyword the calculator knows; its effects are not included.",
            )}
          </p>
        )}
        {p && (
          <>
            <p class="text-sm">{how}</p>
            <p class="text-muted-foreground text-xs">
              {trig.kind === "chance" &&
                (trig.usesChanceBonus
                  ? t(
                      "calc.kw.trigChance@@Trigger from the game data: {{p}} per shot on hit; trigger chance bonuses multiply it.",
                      { p: fromData },
                    )
                  : t(
                      "calc.kw.trigChanceFixed@@Trigger from the game data: {{p}} per shot on hit.",
                      { p: fromData },
                    ))}
              {trig.kind === "hit" &&
                t("calc.kw.trigHit@@Trigger from the game data: every hit.")}
              {(trig.kind === "special" || trig.kind === "none") &&
                t(
                  "calc.kw.trigSpecial@@The trigger depends on counters, reloads, crits or cooldowns (see the trait text). Enter the chance per shot under Bonuses, e.g. every 3 hits = 33 %.",
                )}
              {props.override !== null &&
                " " +
                  t("calc.kw.trigOverride@@Your value: {{p}} per shot.", {
                    p: p1(props.override),
                  })}
            </p>
            {isStatus && props.psi <= 0 && (
              <p class="text-alert text-xs">
                {t(
                  "calc.kw.needPsi@@Status DMG needs Psi Intensity: choose armor parts with Psi Intensity or enter it under Bonuses.",
                )}
              </p>
            )}
            {r && (
              <div class="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
                <Stat
                  label={t("calc.kw.chancePerShot@@Chance per shot")}
                  value={p1(r.chancePerShot)}
                />
                <Stat
                  label={t("calc.kw.procs@@Triggers per second")}
                  value={n2(r.procsPerSecond)}
                />
                {!isBuff && (
                  <Stat
                    label={
                      p.kind === "dot"
                        ? t("calc.kw.perTick@@DMG per tick")
                        : t("calc.kw.perProc@@DMG per trigger")
                    }
                    value={n0(r.perTick)}
                  />
                )}
                {p.kind === "dot" && (
                  <Stat
                    label={
                      p.id === "vortex"
                        ? t("calc.kw.perVortex@@DMG per vortex")
                        : t("calc.kw.perStack@@DMG per stack")
                    }
                    value={n0(r.perProc)}
                  />
                )}
                {(p.kind === "dot" || p.id === "fastGunner") && (
                  <Stat
                    label={t("calc.kw.avgStacks@@Average stacks")}
                    value={`${n1(r.stacks)} / ${r.maxStacks}`}
                  />
                )}
                {isBuff && p.id !== "fastGunner" && (
                  <Stat
                    label={t("calc.kw.uptime@@Uptime")}
                    value={p1(r.uptime)}
                  />
                )}
                {p.id === "bullseye" && (
                  <Stat
                    label={t("calc.vulnerability@@Vulnerability")}
                    value={`+${p1(r.buff.vulnerability)}`}
                  />
                )}
                {p.id === "fortress" && (
                  <Stat
                    label={t("calc.weaponDmg@@Weapon DMG")}
                    value={`+${p1(r.buff.weaponDmg)}`}
                  />
                )}
                {p.id === "fastGunner" && (
                  <>
                    <Stat
                      label={t("calc.fireRate@@Fire rate")}
                      value={`+${p1(r.buff.fireRate)}`}
                    />
                    <Stat
                      label={t("calc.bucket.attackPct@@Attack")}
                      value={`+${p1(r.buff.attackPct)}`}
                    />
                  </>
                )}
                {!isBuff && (
                  <>
                    <Stat
                      label={t("calc.kw.burstDps@@Keyword DPS (burst)")}
                      value={n0(r.burstDps)}
                    />
                    <Stat
                      label={t("calc.kw.sustainedDps@@Keyword DPS (sustained)")}
                      value={n0(r.sustainedDps)}
                    />
                  </>
                )}
              </div>
            )}
            {r && !isBuff && (
              <div class="grid grid-cols-2 gap-2 md:grid-cols-4">
                <Stat
                  label={t("calc.kw.totalBurst@@Total burst DPS")}
                  value={n0(props.totalBurstDps)}
                  strong
                />
                <Stat
                  label={t("calc.kw.totalSustained@@Total sustained DPS")}
                  value={n0(props.totalSustainedDps)}
                  strong
                />
                <Stat
                  label={t("calc.kw.split@@Weapon / keyword")}
                  value={`${p1(1 - kwDps)} / ${p1(kwDps)}`}
                />
                <Stat
                  label={t("calc.kw.weaponDps@@Weapon DPS (burst / sustained)")}
                  value={`${n0(props.weaponBurstDps)} / ${n0(props.weaponSustainedDps)}`}
                />
              </div>
            )}
            <p class="text-muted-foreground text-xs">
              {t(
                "calc.kw.model@@Keyword values come from the game data (keyword buffs, character attributes, weapon trait). Formulas: status DMG = Psi Intensity × base × (1 + Status DMG) × (1 + Elemental DMG) × (1 + keyword DMG); Shrapnel and Bounce = Attack × base × (1 + Weapon DMG) × (1 + keyword DMG) with crit and weakspot. Stacks and uptime are averages. Not verified in the game.",
              )}
            </p>
          </>
        )}
      </Card.Content>
    </Card.Root>
  );
});
