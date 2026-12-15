/**
 * Names of the damage model buckets, shared by the mod panel, the armor panel and the
 * calculator, so each name exists once (and in one translation).
 */
import { inlineTranslate } from "qwik-speak";
import {
  GENERAL_BUCKETS,
  KEYWORD_IDS,
  MODEL_BUCKETS,
  STATUS_BUCKETS,
  keywordBucket,
  parseKeywordBucket,
  parseStatusBucket,
  parseStatusStatBucket,
  type GeneralBucket,
  type KeywordId,
  type KeywordStat,
  type ModelBucket,
} from "../../lib/mods";
import type { TargetStatus } from "../../lib/target";

/** The plain attribute of each bucket; other attributes (enemy class, target status) are named. */
export const MAIN_ATTR = new Set([
  "attack_type_dam_add_rate_remote",
  "crit_rate",
  "crit_dam_rate",
  "weak_dam_rate",
  "attack",
  "weapon_rpm_add_rate",
  "weapon_magazine_size",
  "skill_power",
  "attack_type_dam_add_rate_dot",
  "element_type_dam_add_rate_fire",
  "element_type_dam_add_rate_ice",
  "element_type_dam_add_rate_lightning",
  "element_type_dam_add_rate_explode",
]);

/** Buckets for own bonuses: the general ones, DMG against a status, and DMG / trigger chance per keyword. */
export const CUSTOM_BUCKETS: ModelBucket[] = [
  ...GENERAL_BUCKETS,
  ...STATUS_BUCKETS,
  ...KEYWORD_IDS.flatMap((id) => [
    keywordBucket(id, "dmg"),
    keywordBucket(id, "chance"),
  ]),
];

/** Display name of a bucket ("Weapon DMG", "Burn DMG", "All keywords crit rate"). */
export type BucketLabel = (b: string) => string;

/**
 * Names of the buckets in the current language. Call it in a component (it uses
 * inlineTranslate, so the texts are inlined at build time: pass no t function around).
 */
export function bucketLabeler(
  keywordNames: Partial<Record<KeywordId, string>> = {},
): BucketLabel {
  const t = inlineTranslate();
  const general: Record<GeneralBucket, string> = {
    weaponDmg: t("calc.weaponDmg@@Weapon DMG"),
    critRate: t("calc.critRate@@Crit rate"),
    critDmg: t("calc.critDmg@@Crit DMG"),
    weakspotDmg: t("calc.weakspotDmg@@Weakspot DMG"),
    enemyDmg: t("calc.enemyDmg@@DMG vs enemy type"),
    vulnerability: t("calc.vulnerability@@Vulnerability"),
    attackPct: t("calc.bucket.attackPct@@Attack"),
    fireRate: t("calc.fireRate@@Fire rate"),
    magazinePct: t("calc.magazine@@Magazine"),
    reloadEff: t("calc.bucket.reloadEff@@Reload Efficiency"),
    plugSpeed: t("calc.bucket.plugSpeed@@Bolt-pulling Speed"),
    postFireReduce: t("calc.bucket.postFireReduce@@Reduced Post-Fire Delay"),
    psiIntensity: t("calc.kw.psi@@Psi Intensity"),
    psiPct: t("calc.bucket.psiPct@@Psi Intensity %"),
    statusDmg: t("calc.kw.statusDmg@@Status DMG"),
    blazeDmg: t("calc.bucket.blazeDmg@@Blaze DMG"),
    frostDmg: t("calc.bucket.frostDmg@@Frost DMG"),
    shockDmg: t("calc.bucket.shockDmg@@Shock DMG"),
    blastDmg: t("calc.bucket.blastDmg@@Blast DMG"),
    finalDmg: t("calc.bucket.finalDmg@@Final DMG"),
  };
  const status: Record<TargetStatus | "all", string> = {
    burn: t("calc.bucket.vsBurn@@DMG vs burning target"),
    surge: t("calc.bucket.vsSurge@@DMG vs target with Power Surge"),
    vortex: t("calc.bucket.vsVortex@@DMG vs target with Frost Vortex"),
    mark: t("calc.bucket.vsMark@@DMG vs target with The Bull's Eye"),
    frozen: t("calc.bucket.vsFrozen@@DMG vs frozen target"),
    tearer: t("calc.bucket.vsTearer@@DMG vs target with Tearer"),
    all: t("calc.bucket.vsAll@@DMG vs target with any status"),
  };
  const stat: Record<KeywordStat, string> = {
    dmg: t("calc.kwStat.dmg@@DMG"),
    chance: t("calc.kwStat.chance@@trigger chance"),
    critRate: t("calc.kwStat.critRate@@crit rate"),
    critDmg: t("calc.kwStat.critDmg@@crit DMG"),
    weakspotDmg: t("calc.kwStat.weakspotDmg@@weakspot DMG"),
    base: t("calc.kwStat.base@@base multiplier"),
    stacks: t("calc.kwStat.stacks@@max stacks"),
    duration: t("calc.kwStat.duration@@duration"),
    frequency: t("calc.kwStat.frequency@@tick rate"),
    critEnable: t("calc.kwStat.critEnable@@can crit"),
    count: t("calc.kwStat.count@@trigger count"),
  };
  // short names of the statuses for crit and weakspot bonuses against them
  const statusName: Record<TargetStatus | "all", string> = {
    burn: t("calc.bucket.status.burn@@Burn"),
    surge: t("calc.bucket.status.surge@@Power Surge"),
    vortex: t("calc.bucket.status.vortex@@Frost Vortex"),
    mark: t("calc.bucket.status.mark@@The Bull's Eye"),
    frozen: t("calc.bucket.status.frozen@@frozen"),
    tearer: t("calc.bucket.status.tearer@@Tearer"),
    all: t("calc.bucket.status.all@@any status"),
  };
  const allKeywords = t("calc.kw.all@@All keywords");
  return (b) => {
    const st = parseStatusBucket(b as ModelBucket);
    if (st) return status[st];
    const ss = parseStatusStatBucket(b as ModelBucket);
    if (ss) {
      const name = general[ss.stat];
      const on = statusName[ss.status];
      return t("calc.bucket.vsStatusStat@@{{name}} vs {{on}}", {
        name: name,
        on: on,
      });
    }
    const k = parseKeywordBucket(b as ModelBucket);
    if (!k) return general[b as GeneralBucket] ?? b;
    const name = k.id === "all" ? allKeywords : (keywordNames[k.id] ?? k.id);
    return `${name} ${stat[k.stat]}`;
  };
}

/** Names of all model buckets as a plain record (for components that get them as a prop). */
export function bucketLabels(label: BucketLabel): Record<string, string> {
  return Object.fromEntries(MODEL_BUCKETS.map((b) => [b, label(b)]));
}
