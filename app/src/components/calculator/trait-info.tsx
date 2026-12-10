import { component$ } from "@builder.io/qwik";
import { LuAlertTriangle } from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatNumber } from "qwik-speak";
import type { KeywordResult } from "../../lib/damage";
import { isAbsoluteBucket } from "../../lib/mods";
import type { TraitView } from "./build-calc";
import { GameText, SectionHeading } from "./game-text";

export interface TraitInfoProps {
  view: TraitView;
  /** Keyword result of the build (values after bonuses), null = not calculated. */
  result: KeywordResult | null;
  /** The user's trigger chance per shot (fraction), null = from the game data. */
  override: number | null;
  /** Psi Intensity used (status keywords). */
  psi: number;
  /** The weapon of the loadout this trait belongs to (the trigger text says how it runs). */
  loadout?: "secondary" | "melee";
}

/**
 * The trait of the selected weapon: game text, what the keyword does, how it is triggered,
 * and which of the trait's bonuses are in the calculation. The numbers are in the result.
 */
export const TraitInfo = component$<TraitInfoProps>((props) => {
  const t = inlineTranslate();
  const fn = useFormatNumber();
  const v = props.view;
  const r = props.result;
  const n1 = (x: number) => fn(x, { maximumFractionDigits: 1 });
  const n2 = (x: number) => fn(x, { maximumFractionDigits: 2 });
  const p1 = (x: number) => `${fn(x * 100, { maximumFractionDigits: 1 })} %`;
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
      { base: base },
    );
  else if (p?.id === "burn")
    how = t(
      "calc.kw.howBurn@@Each stack deals {{base}} of Psi Intensity as status DMG every {{tick}} s for {{dur}} s, up to {{n}} stacks. Each trigger adds a stack and refreshes the duration.",
      { base: base, tick: tick, dur: dur, n: stacks },
    );
  else if (p?.id === "vortex")
    how = t(
      "calc.kw.howVortex@@Each trigger creates a vortex that deals {{base}} of Psi Intensity as status DMG every {{tick}} s for {{dur}} s, up to {{n}} vortices at the same time.",
      { base: base, tick: tick, dur: dur, n: stacks },
    );
  else if (p?.kind === "burst")
    how = t(
      "calc.kw.howBurst@@Each trigger deals {{base}} of Psi Intensity as status DMG.",
      { base: base },
    );
  else if (p?.id === "bullseye")
    how = t(
      "calc.kw.howMark@@Marks the target: Vulnerability +{{base}} for {{dur}} s.",
      { base: base, dur: dur },
    );
  else if (p?.id === "fortress")
    how = t(
      "calc.kw.howFortress@@Creates an area: Weapon DMG +{{base}} for {{dur}} s inside it.",
      { base: base, dur: dur },
    );
  else if (p?.id === "fastGunner")
    how = t(
      "calc.kw.howFastGunner@@Per stack: fire rate +{{base}} and Attack +1 % for {{dur}} s, up to {{n}} stacks.",
      { base: base, dur: dur, n: stacks },
    );

  const trig = v.trigger;
  const fromData = p1(trig.chance);
  const own = props.override !== null ? p1(props.override) : "";
  const isStatus = p?.kind === "dot" || p?.kind === "burst";

  return (
    <div class="flex flex-col gap-3">
      <SectionHeading>{t("calc.kw.features@@Weapon features")}</SectionHeading>
      {(v.feature || v.traitText.paragraphs.length > 0) && (
        <div class="bg-background/60 overflow-hidden rounded-md border">
          {v.feature && (
            <div class="flex flex-col gap-0.5 border-b px-3 py-2">
              <span class="text-sm font-medium text-amber-400">
                [{v.feature.name}]
              </span>
              {v.feature.short && (
                <span class="text-sm">{v.feature.short}</span>
              )}
            </div>
          )}
          <GameText
            view={v.traitText}
            bullets
            class="px-3 text-sm leading-relaxed"
          />
        </div>
      )}
      <div class="flex flex-col gap-2 border-t border-dashed pt-3">
        <span class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
          {t("calc.kw.inCalc@@In the calculator")}
        </span>
        {!p && (
          <p class="text-muted-foreground text-xs">
            {t(
              "calc.kw.noKeyword@@This trait has no keyword the calculator knows; its effects are not included.",
            )}
          </p>
        )}
        {p && (
          <div class="bg-background/60 flex flex-col gap-1 rounded-md border px-3 py-2">
            <p class="text-sm text-pretty">{how}</p>
            {props.loadout && (
              <p class="text-muted-foreground text-xs text-pretty">
                {props.loadout === "melee"
                  ? t(
                      "calc.kw.loadoutMelee@@In the simulation the heavy attacks before the fight run the trait's logic tree (Fortress Warfare, buffs on the player); the status or buff stays after the switch.",
                    )
                  : t(
                      "calc.kw.loadoutSecondary@@In the simulation the trait's logic tree runs while this weapon is in hand; a status on the target stays after the switch.",
                    )}
              </p>
            )}
            {!props.loadout && (
              <p class="text-muted-foreground text-xs text-pretty">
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
                      p: own,
                    })}
              </p>
            )}
            {isStatus && props.psi <= 0 && !props.loadout && (
              <p class="text-alert flex items-center gap-1.5 text-xs">
                <LuAlertTriangle class="size-3.5 shrink-0" />
                {t(
                  "calc.kw.needPsi@@Status DMG needs Psi Intensity: choose armor parts with Psi Intensity or enter it under Bonuses.",
                )}
              </p>
            )}
          </div>
        )}
        {(v.bonuses.length > 0 || v.notIncluded.length > 0) && (
          <div class="flex flex-col gap-1 text-xs">
            {v.bonuses.length > 0 && (
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-muted-foreground">
                  {t("calc.kw.traitBonuses@@Trait bonuses in the model:")}
                </span>
                {v.bonuses.map((x, i) => (
                  <span
                    key={i}
                    class="bg-muted rounded-sm px-1.5 py-0.5 whitespace-nowrap"
                  >
                    {x.name}{" "}
                    <span class="text-emerald-300 tabular-nums">
                      {isAbsoluteBucket(x.bucket)
                        ? `+${n2(x.value)}`
                        : `+${p1(x.value)}`}
                    </span>
                  </span>
                ))}
              </div>
            )}
            {v.notIncluded.length > 0 && (
              <p class="text-muted-foreground/80 text-pretty">
                {t(
                  "calc.kw.traitNotIncluded@@Not included (conditional, add them under Bonuses if needed):",
                )}{" "}
                {v.notIncluded.join(", ")}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
