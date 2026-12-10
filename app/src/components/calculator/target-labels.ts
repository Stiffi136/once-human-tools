/**
 * Names of the target's enemy classes, species, statuses and presets, shared by the target
 * section and the comparison (each name exists once, in one translation).
 */
import { inlineTranslate } from "qwik-speak";
import type {
  EnemyClass,
  Species,
  TargetPreset,
  TargetSpec,
  TargetStatus,
} from "../../lib/target";

export interface TargetLabels {
  preset: Record<TargetPreset, string>;
  enemyClass: Record<EnemyClass, string>;
  species: Record<Species, string>;
  status: Record<TargetStatus, string>;
  /** One line for a target: class, species, statuses, DMG reduction ("Elite · Deviants · DMG reduction 20 %"). */
  summary: (x: TargetSpec, pct: (v: number) => string) => string;
}

/** Call it in a component (inlineTranslate: the texts are inlined at build time). */
export function targetLabeler(): TargetLabels {
  const t = inlineTranslate();
  const enemyClass: Record<EnemyClass, string> = {
    any: t("calc.target.class.any@@Not set (highest bonus)"),
    normal: t("calc.target.class.normal@@Normal"),
    elite: t("calc.target.class.elite@@Elite"),
    leader: t("calc.target.class.leader@@Leader"),
    boss: t("calc.target.class.boss@@Boss"),
  };
  const species: Record<Species, string> = {
    any: t("calc.target.species.any@@Not set (highest bonus)"),
    none: t("calc.target.species.none@@None"),
    deviants: t("calc.target.species.deviants@@Deviants"),
    metas: t("calc.target.species.metas@@Metas"),
    rosetta: t("calc.target.species.rosetta@@Rosetta"),
    vultures: t("calc.target.species.vultures@@Vultures"),
    animals: t("calc.target.species.animals@@Animals"),
    machines: t("calc.target.species.machines@@Machines"),
    greatOnes: t("calc.target.species.greatOnes@@Great Ones"),
    deviations: t("calc.target.species.deviations@@Deviations"),
  };
  const status: Record<TargetStatus, string> = {
    burn: t("calc.target.status.burn@@Burn"),
    surge: t("calc.target.status.surge@@Power Surge"),
    vortex: t("calc.target.status.vortex@@Frost Vortex"),
    mark: t("calc.target.status.mark@@The Bull's Eye"),
    frozen: t("calc.target.status.frozen@@Frozen"),
    tearer: t("calc.target.status.tearer@@Tearer"),
  };
  const preset: Record<TargetPreset, string> = {
    dummy: t("calc.target.preset.dummy@@Training dummy"),
    normal: enemyClass.normal,
    elite: enemyClass.elite,
    leader: enemyClass.leader,
    boss: enemyClass.boss,
  };
  const dummy = preset.dummy;
  const dr = t("calc.target.damageReduction@@DMG reduction");
  const resisted = t("calc.target.resisted@@resistances");
  return {
    preset,
    enemyClass,
    species,
    status,
    summary: (x, pct) => {
      const parts: string[] = [];
      parts.push(x.enemyClass === "any" ? dummy : enemyClass[x.enemyClass]);
      if (x.species !== "any") parts.push(species[x.species]);
      for (const s of x.statuses) parts.push(status[s]);
      if (x.damageReduction) parts.push(`${dr} ${pct(x.damageReduction)}`);
      const res =
        Object.values(x.resist).some((v) => v) ||
        x.weaponResist ||
        x.statusResist ||
        x.critDmgReduction ||
        x.weakspotDmgReduction;
      if (res) parts.push(resisted);
      if (x.partRate !== 1)
        parts.push(`×${Math.round(x.partRate * 100) / 100}`);
      return parts.join(" · ");
    },
  };
}
