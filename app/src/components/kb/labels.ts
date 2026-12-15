/**
 * Names of the knowledge base: kinds, fields, texts, tables and the UI labels of values
 * ("enum:slot.helmet"). One place, so a name exists once and in one translation (asset "kb").
 * Call in the render function of a component (qwik-speak inlines the texts at build time).
 */
import { inlineTranslate } from "qwik-speak";
import type { KbDocKind } from "../../content/kb";
import type { KbShown } from "../../lib/kb/resolve";
import type { KbKind, KbVariant, KbVariantKey } from "../../lib/kb/types";

export interface KbLabels {
  /** Plural name of a kind (lists, navigation). */
  kinds: Record<KbDocKind, string>;
  /** Singular name (badges, search results). */
  kind: Record<KbDocKind, string>;
  /** One line about a kind (start page). */
  kindInfo: Record<KbDocKind, string>;
  field(kind: KbKind, field: string): string;
  text(kind: KbKind, id: string): string;
  table(id: string): string;
  variant(kind: KbKind, key: KbVariantKey, n: number): string;
  /** "Tier 5 · ★1" */
  variants(kind: KbKind, v: KbVariant): string;
  /** The text of a shown value (UI labels translated). */
  shown(s: KbShown | null): string;
}

export function kbLabels(): KbLabels {
  const t = inlineTranslate();
  const kinds: Record<KbDocKind, string> = {
    weapon: t("kb.kinds.weapon@@Weapons"),
    mod: t("kb.kinds.mod@@Mods"),
    armor: t("kb.kinds.armor@@Armor"),
    set: t("kb.kinds.set@@Armor sets"),
    calibration: t("kb.kinds.calibration@@Calibrations"),
    buff: t("kb.kinds.buff@@Buffs"),
    food: t("kb.kinds.food@@Food and drinks"),
    hide: t("kb.kinds.hide@@Hides"),
    deviation: t("kb.kinds.deviation@@Combat deviations"),
    item: t("kb.kinds.item@@Items"),
    unit: t("kb.kinds.unit@@Created units"),
    attr: t("kb.kinds.attr@@Attributes"),
    formula: t("kb.kinds.formula@@Formulas"),
    param: t("kb.kinds.param@@Global parameters"),
    articles: t("kb.kinds.articles@@Articles"),
  };
  const kind: Record<KbDocKind, string> = {
    weapon: t("kb.kind.weapon@@Weapon"),
    mod: t("kb.kind.mod@@Mod"),
    armor: t("kb.kind.armor@@Armor part"),
    set: t("kb.kind.set@@Armor set"),
    calibration: t("kb.kind.calibration@@Calibration"),
    buff: t("kb.kind.buff@@Buff"),
    food: t("kb.kind.food@@Food"),
    hide: t("kb.kind.hide@@Hide"),
    deviation: t("kb.kind.deviation@@Deviation"),
    item: t("kb.kind.item@@Item"),
    unit: t("kb.kind.unit@@Created unit"),
    attr: t("kb.kind.attr@@Attribute"),
    formula: t("kb.kind.formula@@Formula"),
    param: t("kb.kind.param@@Parameter"),
    articles: t("kb.kind.articles@@Article"),
  };
  const kindInfo: Record<KbDocKind, string> = {
    weapon: t(
      "kb.info.weapon@@Guns and melee weapons: damage by tier and star, traits.",
    ),
    mod: t(
      "kb.info.mod@@Weapon and armor mods: core effects and sub-attributes.",
    ),
    armor: t(
      "kb.info.armor@@Armor parts: HP and Psi Intensity, unique effects.",
    ),
    set: t("kb.info.set@@Armor sets and their bonuses."),
    calibration: t(
      "kb.info.calibration@@Calibration blueprints: styles and rolls.",
    ),
    buff: t("kb.info.buff@@Effects of the game: texts, durations, stacks."),
    food: t("kb.info.food@@Food and drinks with an effect."),
    hide: t("kb.info.hide@@Hides in armor parts and their effects."),
    deviation: t("kb.info.deviation@@Combat deviations and their skills."),
    item: t("kb.info.item@@All items with a name and a description."),
    unit: t(
      "kb.info.unit@@Units and objects that items create: HP, life time, limit.",
    ),
    attr: t("kb.info.attr@@Character attributes and their limits."),
    formula: t("kb.info.formula@@The formulas of the game data."),
    param: t("kb.info.param@@Global parameters of the game."),
    articles: t(
      "kb.info.articles@@Mechanics and background, with values from the game data.",
    ),
  };
  const fields: Record<string, string> = {
    attack: t("kb.field.attack@@Attack"),
    attackRatio: t("kb.field.attackRatio@@Damage factor"),
    critRate: t("kb.field.critRate@@Crit rate"),
    critDmg: t("kb.field.critDmg@@Crit DMG"),
    weakspotDmg: t("kb.field.weakspotDmg@@Weakspot DMG"),
    calibrationSlots: t("kb.field.calibrationSlots@@Calibration slots"),
    rpm: t("kb.field.rpm@@Fire rate (RPM)"),
    magazine: t("kb.field.magazine@@Magazine"),
    reload: t("kb.field.reload@@Reload time"),
    range: t("kb.field.range@@Range"),
    pellets: t("kb.field.pellets@@Pellets per shot"),
    falloffFull: t("kb.field.falloffFull@@Full damage up to"),
    falloffMin: t("kb.field.falloffMin@@Minimum damage from"),
    falloffFactor: t("kb.field.falloffFactor@@Minimum damage"),
    shotInterval: t("kb.field.shotInterval@@Fire interval"),
    boltTime: t("kb.field.boltTime@@Bolt pull"),
    shotsPerBolt: t("kb.field.shotsPerBolt@@Shots per bolt pull"),
    shotCycle: t("kb.field.shotCycle@@Seconds per shot"),
    cycleRpm: t("kb.field.cycleRpm@@Shots per minute"),
    rapidCycle: t("kb.field.rapidCycle@@Seconds per shot with Rapid Shot"),
    rapidRpm: t("kb.field.rapidRpm@@Shots per minute with Rapid Shot"),
    cancelRpm: t("kb.field.cancelRpm@@Shots per minute, limit of a cancel"),
    rapidCancelRpm: t(
      "kb.field.rapidCancelRpm@@Shots per minute with Rapid Shot, limit of a cancel",
    ),
    heavyRate: t("kb.field.heavyRate@@Heavy attack"),
    comboRates: t("kb.field.comboRates@@Light combo"),
    speed: t("kb.field.speed@@Attack speed"),
    reach: t("kb.field.reach@@Reach"),
    equipTime: t("kb.field.equipTime@@Draw time"),
    unequipTime: t("kb.field.unequipTime@@Holster time"),
    trait: t("kb.field.trait@@Trait"),
    type: t("kb.field.type@@Type"),
    slot: t("kb.field.slot@@Slot"),
    frame: t("kb.field.frame@@Variant"),
    coreLevel: t("kb.field.coreLevel@@Core effect level"),
    maxLevel: t("kb.field.maxLevel@@Highest level"),
    item: t("kb.field.item@@Item number"),
    set: t("kb.field.set@@Set"),
    hp: t("kb.field.hp@@HP"),
    psi: t("kb.field.psi@@Psi Intensity"),
    skill: t("kb.field.skill@@Unique effect"),
    pieces: t("kb.field.pieces@@Parts"),
    statBonus: t("kb.field.statBonus@@HP and Psi Intensity bonus"),
    duration: t("kb.field.duration@@Duration"),
    maxStacks: t("kb.field.maxStacks@@Max. stacks"),
    levels: t("kb.field.levels@@Levels"),
    value1: t("kb.field.value1@@Value 1"),
    value2: t("kb.field.value2@@Value 2"),
    value3: t("kb.field.value3@@Value 3"),
    value4: t("kb.field.value4@@Value 4"),
    value5: t("kb.field.value5@@Value 5"),
    kind: t("kb.field.kind@@Kind"),
    effect: t("kb.field.effect@@Effect"),
    style: t("kb.field.style@@Style"),
    attackMin: t("kb.field.attackMin@@Attack roll from"),
    attackMax: t("kb.field.attackMax@@Attack roll up to"),
    subs: t("kb.field.subs@@Sub-attributes"),
    seasonal: t("kb.field.seasonal@@Seasonal"),
    fireRate: t("kb.field.fireRate@@Fire Rate"),
    boltSpeed: t("kb.field.boltSpeed@@Bolt-pulling Speed"),
    postFireDelay: t("kb.field.postFireDelay@@Post-Fire Delay reduction"),
    reloadEff: t("kb.field.reloadEff@@Reload Efficiency"),
    styleAttack: t("kb.field.styleAttack@@Attack of the style"),
    control: t("kb.field.control@@Control skill"),
    powerRegen: t("kb.field.powerRegen@@Deviant Power per second"),
    weight: t("kb.field.weight@@Weight"),
    stack: t("kb.field.stack@@Stack size"),
    durability: t("kb.field.durability@@Durability"),
    min: t("kb.field.min@@Minimum"),
    max: t("kb.field.max@@Maximum"),
    init: t("kb.field.init@@Start value"),
    attrId: t("kb.field.attrId@@Attribute id"),
    key: t("kb.field.key@@Key"),
    version: t("kb.field.version@@Version"),
    leaves: t("kb.field.leaves@@Inputs (leaves)"),
    attackerLeaves: t("kb.field.attackerLeaves@@Inputs of the attacker"),
    targetLeaves: t("kb.field.targetLeaves@@Inputs of the target"),
    exprs: t("kb.field.exprs@@Expressions"),
    targets: t("kb.field.targets@@Named results"),
    value: t("kb.field.value@@Value"),
    hpPsiFactor: t("kb.field.hpPsiFactor@@HP per Psi Intensity"),
    lifetime: t("kb.field.lifetime@@Life time"),
    maxCount: t("kb.field.maxCount@@Max. at once"),
    createdBy: t("kb.field.createdBy@@Created by"),
    "deviation.skill": t("kb.field.deviationSkill@@Automatic attack"),
  };
  const texts: Record<string, string> = {
    trait: t("kb.text.trait@@Weapon trait"),
    flavor: t("kb.text.flavor@@Description"),
    core: t("kb.text.core@@Core effect"),
    shiny: t("kb.text.shiny@@Shiny effect"),
    sub1: t("kb.text.sub1@@Sub-attribute 1"),
    sub2: t("kb.text.sub2@@Sub-attribute 2"),
    sub3: t("kb.text.sub3@@Sub-attribute 3"),
    sub4: t("kb.text.sub4@@Sub-attribute 4"),
    skill: t("kb.text.skill@@Unique effect"),
    bonus1: t("kb.text.bonus1@@1-part bonus"),
    bonus2: t("kb.text.bonus2@@2-part bonus"),
    bonus3: t("kb.text.bonus3@@3-part bonus"),
    bonus4: t("kb.text.bonus4@@4-part bonus"),
    desc: t("kb.text.desc@@Description"),
    effect: t("kb.text.effect@@Effect"),
    style: t("kb.text.style@@Style"),
    source: t("kb.text.source@@How to get it"),
    control: t("kb.text.control@@Control skill"),
    battle: t("kb.text.battle@@Battle skill"),
    ultimate: t("kb.text.ultimate@@Ultimate"),
    "deviation.skill": t("kb.text.deviationSkill@@Automatic attack"),
  };
  const enums: Record<string, string> = {
    "slot.weapon": t("kb.enum.slotWeapon@@Weapon"),
    "slot.helmet": t("kb.enum.slotHelmet@@Helmet"),
    "slot.mask": t("kb.enum.slotMask@@Mask"),
    "slot.top": t("kb.enum.slotTop@@Top"),
    "slot.gloves": t("kb.enum.slotGloves@@Gloves"),
    "slot.bottoms": t("kb.enum.slotBottoms@@Bottoms"),
    "slot.shoes": t("kb.enum.slotShoes@@Shoes"),
    "food.food": t("kb.enum.food@@Food"),
    "food.drink": t("kb.enum.drink@@Drink"),
    permanent: t("kb.enum.permanent@@permanent"),
    yes: t("kb.enum.yes@@yes"),
    no: t("kb.enum.no@@no"),
  };
  const tables: Record<string, string> = {
    tiers: t("kb.table.tiers@@By tier"),
    stars: t("kb.table.stars@@By star"),
  };
  const variant = (k: KbKind, key: KbVariantKey, n: number): string => {
    if (key === "tier") return t("kb.variant.tier@@Tier {{n}}", { n: n });
    if (key === "star") return `★${n}`;
    if (k === "deviation")
      return t("kb.variant.rating@@Rating {{n}}", { n: n });
    return t("kb.variant.level@@Level {{n}}", { n: n });
  };
  return {
    kinds,
    kind,
    kindInfo,
    field: (k, f) => fields[`${k}.${f}`] ?? fields[f] ?? f,
    text: (k, id) =>
      texts[`${k}.${id}`] ?? texts[id] ?? enums[`slot.${id}`] ?? id,
    table: (id) => tables[id] ?? id,
    variant,
    variants: (k, v) =>
      (["tier", "star", "level"] as const)
        .filter((key) => v[key] !== undefined)
        .map((key) => variant(k, key, v[key]!))
        .join(" · "),
    shown: (s) =>
      !s ? "—" : s.enumKey ? (enums[s.enumKey] ?? s.text) : s.text,
  };
}
