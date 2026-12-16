/**
 * Names of the knowledge base: kinds, fields, texts, tables and the UI labels of values
 * ("enum:slot.helmet"). One place, so a name exists once and in one translation (asset "kb").
 * Call in the render function of a component (qwik-speak inlines the texts at build time).
 */
import { inlineTranslate } from "qwik-speak";
import type { KbDocKind } from "../../content/kb";
import type { KbShown } from "../../lib/kb/resolve";
import type { KbKind, KbVariant, KbVariantKey } from "../../lib/kb/types";
import { bodyPartNames } from "../common/body-parts";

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
  /**
   * The text of a shown value (UI labels translated; "part:<identifier>": the readable name of a
   * body part, see components/common/body-parts.ts).
   */
  shown(s: KbShown | null): string;
  /** What stands behind a shown value, for a tooltip: the identifier of a body part. */
  hint(s: KbShown | null): string | undefined;
}

/** The UI label of a body part: "part:" and the identifier of the game data ("part:head_m"). */
const PART_PREFIX = "part:";

export function kbLabels(): KbLabels {
  const t = inlineTranslate();
  const partName = bodyPartNames();
  const kinds: Record<KbDocKind, string> = {
    weapon: t("kb.kinds.weapon@@Weapons"),
    mod: t("kb.kinds.mod@@Mods"),
    armor: t("kb.kinds.armor@@Armor"),
    set: t("kb.kinds.set@@Armor sets"),
    calibration: t("kb.kinds.calibration@@Calibrations"),
    ammo: t("kb.kinds.ammo@@Ammunition"),
    buff: t("kb.kinds.buff@@Buffs"),
    food: t("kb.kinds.food@@Food and drinks"),
    hide: t("kb.kinds.hide@@Hides"),
    deviation: t("kb.kinds.deviation@@Combat deviations"),
    item: t("kb.kinds.item@@Items"),
    unit: t("kb.kinds.unit@@Created units"),
    enemy: t("kb.kinds.enemy@@Enemies"),
    dungeon: t("kb.kinds.dungeon@@Dungeons"),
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
    ammo: t("kb.kind.ammo@@Ammunition"),
    buff: t("kb.kind.buff@@Buff"),
    food: t("kb.kind.food@@Food"),
    hide: t("kb.kind.hide@@Hide"),
    deviation: t("kb.kind.deviation@@Deviation"),
    item: t("kb.kind.item@@Item"),
    unit: t("kb.kind.unit@@Created unit"),
    enemy: t("kb.kind.enemy@@Enemy"),
    dungeon: t("kb.kind.dungeon@@Dungeon"),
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
    ammo: t(
      "kb.info.ammo@@The bullets of the guns by caliber: Attack and Psi Intensity bonus, effects.",
    ),
    buff: t("kb.info.buff@@Effects of the game: texts, durations, stacks."),
    food: t("kb.info.food@@Food and drinks with an effect."),
    hide: t("kb.info.hide@@Hides in armor parts and their effects."),
    deviation: t("kb.info.deviation@@Combat deviations and their skills."),
    item: t("kb.info.item@@All items with a name and a description."),
    unit: t(
      "kb.info.unit@@Units and objects that items create: HP, life time, limit.",
    ),
    enemy: t(
      "kb.info.enemy@@Enemies: HP by mode and level, body parts, defense, immunity phases.",
    ),
    dungeon: t(
      "kb.info.dungeon@@Dungeons and instances: difficulty, enemy level, team size.",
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
    attackBonus: t("kb.field.attackBonus@@Attack bonus"),
    psiBonus: t("kb.field.psiBonus@@Psi Intensity bonus"),
    guns: t("kb.field.guns@@Guns that load it"),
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
    rarity: t("kb.field.rarity@@Rarity"),
    keyword: t("kb.field.keyword@@Keyword"),
    core: t("kb.field.core@@Core effect"),
    keyGear: t("kb.field.keyGear@@Key Gear"),
    category: t("kb.field.category@@Effect kind"),
    role: t("kb.field.role@@Role"),
    valueKind: t("kb.field.valueKind@@Value kind"),
    weaponType: t("kb.field.weaponType@@Weapon type"),
    "weapon.ammo": t("kb.field.weaponAmmo@@Ammunition"),
    "buff.source": t("kb.field.buffSource@@Given by"),
    "buff.lasting": t("kb.field.buffLasting@@Lasts"),
    "buff.icon": t("kb.field.buffIcon@@Icon"),
    "enemy.phase": t("kb.field.enemyPhase@@Immunity phase"),
    "enemy.weak": t("kb.field.enemyWeak@@Weak spot"),
    "deviation.skill": t(
      "kb.field.deviationSkill2@@Automatic attack (Deviation: Survive, Capture, Preserve)",
    ),
    "deviation.control": t(
      "kb.field.deviationControl@@Command skill (Deviation: Survive, Capture, Preserve)",
    ),
    "deviation.battle": t("kb.field.deviationBattle@@Battle skill"),
    "deviation.ultimate": t("kb.field.deviationUltimate@@Ultimate"),
    "enemy.class": t("kb.field.enemyClass@@Class"),
    "enemy.species": t("kb.field.enemySpecies@@Species"),
    "enemy.hpNovice": t("kb.field.enemyHpNovice@@HP (novice)"),
    "enemy.hpSolo": t("kb.field.enemyHpSolo@@HP (solo)"),
    "enemy.hpSquad": t("kb.field.enemyHpSquad@@HP (squad)"),
    "enemy.hpRaid": t("kb.field.enemyHpRaid@@HP (base raid)"),
    "enemy.hpTeam2": t("kb.field.enemyHpTeam2@@HP (squad of 2)"),
    "enemy.hpTeam3": t("kb.field.enemyHpTeam3@@HP (squad of 3)"),
    "enemy.hpTeam4": t("kb.field.enemyHpTeam4@@HP (squad of 4)"),
    "enemy.levelMin": t("kb.field.enemyLevelMin@@Lowest level"),
    "enemy.levelMax": t("kb.field.enemyLevelMax@@Highest level"),
    "enemy.gradeMax": t(
      "kb.field.enemyGradeMax@@HP factor of the highest grade",
    ),
    "enemy.grade99": t("kb.field.enemyGrade99@@HP factor of grade 99"),
    "enemy.players4": t("kb.field.enemyPlayers4@@HP factor with 4 players"),
    "enemy.weakRate": t("kb.field.enemyWeakRate@@DMG factor of the weak part"),
    "enemy.bodyRate": t("kb.field.enemyBodyRate@@DMG factor of the body"),
    "enemy.damageReduction": t("kb.field.enemyDamageReduction@@DMG reduction"),
    "enemy.vulnerability": t("kb.field.enemyVulnerability@@Vulnerability"),
    "enemy.phases": t("kb.field.enemyPhases@@Immunity phases"),
    "enemy.phaseAt": t("kb.field.enemyPhaseAt@@Phase at HP"),
    "enemy.phaseLock": t("kb.field.enemyPhaseLock@@HP locked at"),
    "enemy.phaseSeconds": t("kb.field.enemyPhaseSeconds@@Duration"),
    "enemy.phaseKind": t("kb.field.enemyPhaseKind@@Kind"),
    "enemy.floor": t("kb.field.enemyFloor@@HP never below"),
    "enemy.part": t("kb.field.enemyPart@@Body part"),
    "enemy.partType": t("kb.field.enemyPartType@@Type"),
    "enemy.partRate": t("kb.field.enemyPartRate@@DMG factor"),
    "enemy.attribute": t("kb.field.enemyAttribute@@Attribute"),
    "enemy.value": t("kb.field.enemyValue@@Value"),
    "enemy.buff": t("kb.field.enemyBuff@@Buff"),
    "enemy.condition": t("kb.field.enemyCondition@@Condition"),
    "enemy.grade": t("kb.field.enemyGrade@@Grade"),
    "enemy.factor": t("kb.field.enemyFactor@@HP factor"),
    "enemy.players": t("kb.field.enemyPlayers@@Players"),
    "enemy.stage": t("kb.field.enemyStage@@Difficulty"),
    "enemy.stageRange": t("kb.field.enemyStageRange@@Applies"),
    "enemy.skillReduction": t(
      "kb.field.enemySkillReduction@@DMG reduction in a skill phase",
    ),
    "enemy.skillVulnerability": t(
      "kb.field.enemySkillVulnerability@@Vulnerability after a skill phase",
    ),
    "enemy.skillVulnerabilitySeconds": t(
      "kb.field.enemySkillVulnerabilitySeconds@@Duration of that vulnerability",
    ),
    "enemy.skillPhase": t("kb.field.enemySkillPhase@@Skill phase"),
    "item.crateTierLow": t("kb.field.itemCrateTierLow@@First counter limit"),
    "item.crateTierHigh": t("kb.field.itemCrateTierHigh@@Second counter limit"),
    "item.crateStackMax": t("kb.field.itemCrateStackMax@@Most counter stacks"),
    "item.crateDecay": t(
      "kb.field.itemCrateDecay@@Time until the counter loses a stack",
    ),
    "item.crateLists": t(
      "kb.field.itemCrateLists@@Lists of a crate (scenarios)",
    ),
    "item.slot": t("kb.field.itemSlot@@Slot"),
    "item.ingredient": t("kb.field.itemIngredient@@Ingredient"),
    "item.amount": t("kb.field.itemAmount@@Amount"),
    "item.item": t("kb.field.itemItem@@Item"),
    "item.crate": t("kb.field.itemCrate@@Crate"),
    "item.chanceTier1": t("kb.field.itemChanceTier1@@Chance, counter low"),
    "item.chanceTier2": t("kb.field.itemChanceTier2@@Chance, counter medium"),
    "item.chanceTier3": t("kb.field.itemChanceTier3@@Chance, counter high"),
    "item.place": t("kb.field.itemPlace@@Place"),
    "item.currency": t("kb.field.itemCurrency@@Currency"),
    "item.price": t("kb.field.itemPrice@@Price"),
    "item.limit": t("kb.field.itemLimit@@Purchase limit"),
    "item.foundIn": t("kb.field.itemFoundIn@@Found in"),
    "item.tier": t("kb.field.itemTier@@Tier"),
    "item.chance": t("kb.field.itemChance@@Chance per roll of its pool"),
    "dungeon.difficulty": t("kb.field.dungeonDifficulty@@Difficulty"),
    "dungeon.level": t("kb.field.dungeonLevel@@Enemy level"),
    "dungeon.recommendedLevel": t(
      "kb.field.dungeonRecommendedLevel@@Recommended level",
    ),
    "dungeon.players": t("kb.field.dungeonPlayers@@Team size"),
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
    "deviation.skill": t(
      "kb.text.deviationSkill2@@Automatic attack (only in Deviation: Survive, Capture, Preserve)",
    ),
    "deviation.control": t(
      "kb.text.deviationControl@@Command skill (only in Deviation: Survive, Capture, Preserve)",
    ),
    codex: t("kb.text.codex@@Codex"),
    "dungeon.description": t("kb.text.dungeonDescription@@Description"),
  };
  const enums: Record<string, string> = {
    "slot.weapon": t("kb.enum.slotWeapon@@Weapon"),
    "slot.helmet": t("kb.enum.slotHelmet@@Helmet"),
    "slot.mask": t("kb.enum.slotMask@@Mask"),
    "slot.top": t("kb.enum.slotTop@@Top"),
    "slot.gloves": t("kb.enum.slotGloves@@Gloves"),
    "slot.bottoms": t("kb.enum.slotBottoms@@Bottoms"),
    "slot.shoes": t("kb.enum.slotShoes@@Shoes"),
    "crate.weapon": t("kb.enum.crateWeapon@@Weapon crate"),
    "crate.armor": t("kb.enum.crateArmor@@Armor crate"),
    "crate.food": t("kb.enum.crateFood@@Food crate"),
    "crate.medicine": t("kb.enum.crateMedicine@@Medicine crate"),
    "crate.ammo": t("kb.enum.crateAmmo@@Ammo crate"),
    "found.foodStronghold": t(
      "kb.enum.foundFoodStronghold@@Food box in a stronghold",
    ),
    "found.foodIsland": t("kb.enum.foundFoodIsland@@Food box on an island"),
    "found.beastKing": t("kb.enum.foundBeastKing@@Beast King dig (gold)"),
    "food.food": t("kb.enum.food@@Food"),
    "food.drink": t("kb.enum.drink@@Drink"),
    permanent: t("kb.enum.permanent@@permanent"),
    yes: t("kb.enum.yes@@yes"),
    no: t("kb.enum.no@@no"),
    "quality.0": t("kb.enum.quality0@@Common"),
    "quality.1": t("kb.enum.quality1@@Fine"),
    "quality.2": t("kb.enum.quality2@@Rare"),
    "quality.3": t("kb.enum.quality3@@Epic"),
    "quality.4": t("kb.enum.quality4@@Legendary"),
    "quality.5": t("kb.enum.quality5@@Mythic"),
    "role.damage": t("kb.enum.roleDamage@@Damage"),
    "role.buff": t("kb.enum.roleBuff@@Buff"),
    "role.support": t("kb.enum.roleSupport@@Control / support"),
    "foodCategory.damage": t("kb.enum.foodDamage@@Damage"),
    "foodCategory.crit": t("kb.enum.foodCrit@@Crit, weakspot"),
    "foodCategory.status": t("kb.enum.foodStatus@@Status, elements, keywords"),
    "foodCategory.defense": t("kb.enum.foodDefense@@HP, defense, stamina"),
    "foodCategory.other": t("kb.enum.foodOther@@Other"),
    "source.weapon": t("kb.enum.sourceWeapon@@Weapon trait"),
    "source.mod": t("kb.enum.sourceMod@@Mod"),
    "source.set": t("kb.enum.sourceSet@@Set bonus"),
    "source.ammo": t("kb.enum.sourceAmmo@@Ammunition"),
    "source.food": t("kb.enum.sourceFood@@Food and drinks"),
    "lasting.timed": t("kb.enum.lastingTimed@@a limited time"),
    "valueKind.rate": t("kb.enum.valueRate@@Rate (percent)"),
    "valueKind.number": t("kb.enum.valueNumber@@Number"),
    "valueKind.text": t("kb.enum.valueText@@Text"),
    "valueKind.list": t("kb.enum.valueList@@List"),
    "enemy.class.normal": t("kb.enum.enemyNormal@@Normal"),
    "enemy.class.elite": t("kb.enum.enemyElite@@Elite"),
    "enemy.class.leader": t("kb.enum.enemyLeader@@Leader"),
    "enemy.class.boss": t("kb.enum.enemyBoss@@Boss"),
    "enemy.species.none": t("kb.enum.speciesNone@@None"),
    "enemy.species.metas": t("kb.enum.speciesMetas@@Metas"),
    "enemy.species.deviants": t("kb.enum.speciesDeviants@@Deviants"),
    "enemy.species.rosetta": t("kb.enum.speciesRosetta@@Rosetta"),
    "enemy.species.vultures": t("kb.enum.speciesVultures@@Vultures"),
    "enemy.species.animals": t("kb.enum.speciesAnimals@@Animals"),
    "enemy.species.machines": t("kb.enum.speciesMachines@@Machines"),
    "enemy.species.greatOnes": t("kb.enum.speciesGreatOnes@@Great Ones"),
    "enemy.species.deviations": t("kb.enum.speciesDeviations@@Deviations"),
    "enemy.part.0": t("kb.enum.partNormal@@normal"),
    "enemy.part.1": t("kb.enum.partWeak@@weak spot"),
    "enemy.part.2": t("kb.enum.partHard@@hard"),
    "enemy.phase.lock": t("kb.enum.phaseLock@@HP lock"),
    "enemy.phase.invincible": t("kb.enum.phaseInvincible@@invincible"),
    "enemy.phase.full": t("kb.enum.phaseFull@@invincible (full)"),
    "enemy.at.skill": t("kb.enum.phaseSkill@@cast by a skill"),
    "enemy.until.mechanic": t(
      "kb.enum.phaseMechanic@@until a mechanic ends it",
    ),
    "enemy.skill.fork": t("kb.enum.skillFork@@tuning fork phases"),
    "enemy.skill.wings": t("kb.enum.skillWings@@wing volley"),
    "enemy.skill.dissonance": t(
      "kb.enum.skillDissonance@@shield of the large resonance tube",
    ),
    "enemy.skill.window": t("kb.enum.skillWindow@@window after the shield"),
    "enemy.cond.static": t("kb.enum.condStatic@@always"),
    "enemy.cond.conditional": t("kb.enum.condConditional@@with a condition"),
    "enemy.range.1": t("kb.enum.rangeAll@@everywhere"),
    "enemy.range.2": t("kb.enum.rangeOpen@@outside dungeons"),
    "enemy.range.3": t("kb.enum.rangeDungeon@@in dungeons"),
    "enemy.attr.ignore_dam_rate": t("kb.enum.attrDr@@DMG reduction"),
    "enemy.attr.hurt_deepen_rate": t("kb.enum.attrVuln@@Vulnerability"),
    "enemy.attr.max_hp": t("kb.enum.attrMaxHp@@Max HP"),
    "enemy.attr.ignore_crit_dam_rate": t(
      "kb.enum.attrCritDr@@Crit DMG reduction",
    ),
    "enemy.attr.ignore_weak_dam_rate": t(
      "kb.enum.attrWeakDr@@Weakspot DMG reduction",
    ),
    "enemy.attr.attack_type_ignore_dam_rate_remote": t(
      "kb.enum.attrWeaponDr@@Weapon DMG reduction",
    ),
    "enemy.attr.attack_type_ignore_dam_rate_dot": t(
      "kb.enum.attrStatusDr@@Status DMG reduction",
    ),
    "enemy.attr.attack_type_ignore_dam_remote": t(
      "kb.enum.attrWeaponImmune@@Immune to weapon DMG",
    ),
    "enemy.attr.attack_type_ignore_dam_dot": t(
      "kb.enum.attrStatusImmune@@Immune to status DMG",
    ),
    "enemy.attr.attack_type_ignore_dam_melee": t(
      "kb.enum.attrMeleeImmune@@Immune to melee DMG",
    ),
    "enemy.attr.element_type_ignore_dam_rate_physics": t(
      "kb.enum.attrPhysRes@@Physical resistance",
    ),
    "enemy.attr.element_type_ignore_dam_rate_fire": t(
      "kb.enum.attrBlazeRes@@Blaze resistance",
    ),
    "enemy.attr.element_type_ignore_dam_rate_ice": t(
      "kb.enum.attrFrostRes@@Frost resistance",
    ),
    "enemy.attr.element_type_ignore_dam_rate_lightning": t(
      "kb.enum.attrShockRes@@Shock resistance",
    ),
    "enemy.attr.element_type_ignore_dam_rate_explode": t(
      "kb.enum.attrBlastRes@@Blast resistance",
    ),
    "enemy.attr.element_type_ignore_dam_physics": t(
      "kb.enum.attrPhysImmune@@Immune to physical DMG",
    ),
    "enemy.attr.element_type_ignore_dam_fire": t(
      "kb.enum.attrBlazeImmune@@Immune to Blaze DMG",
    ),
    "enemy.attr.element_type_ignore_dam_ice": t(
      "kb.enum.attrFrostImmune@@Immune to Frost DMG",
    ),
    "enemy.attr.element_type_ignore_dam_lightning": t(
      "kb.enum.attrShockImmune@@Immune to Shock DMG",
    ),
    "enemy.attr.element_type_ignore_dam_explode": t(
      "kb.enum.attrBlastImmune@@Immune to Blast DMG",
    ),
  };
  const tables: Record<string, string> = {
    tiers: t("kb.table.tiers@@By tier"),
    stars: t("kb.table.stars@@By star"),
    hp: t("kb.table.hp@@HP by level and mode"),
    parts: t("kb.table.parts@@Body parts"),
    defense: t("kb.table.defense@@Defense of the start buffs"),
    phases: t("kb.table.phases@@Immunity phases"),
    grades: t("kb.table.grades@@HP by dungeon grade"),
    players: t("kb.table.players@@HP by players (open world)"),
    stages: t("kb.table.stages@@HP by scenario difficulty"),
    skills: t("kb.table.skills@@Effects of boss skills on the boss"),
    recipe: t("kb.table.recipe@@Ingredients (one per slot)"),
    crateOdds: t("kb.table.crateOdds@@Which crate it gives"),
    shops: t("kb.table.shops@@Shops"),
    found: t("kb.table.found@@Random finds"),
    lootWeapon: t("kb.table.lootWeapon@@Items of the weapon crate"),
    lootArmor: t("kb.table.lootArmor@@Items of the armor crate"),
    lootFood: t("kb.table.lootFood@@Items of the food crate"),
    lootMedicine: t("kb.table.lootMedicine@@Items of the medicine crate"),
    lootAmmo: t("kb.table.lootAmmo@@Items of the ammo crate"),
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
      !s
        ? "—"
        : s.enumKey?.startsWith(PART_PREFIX)
          ? partName(s.enumKey.slice(PART_PREFIX.length))
          : s.enumKey
            ? (enums[s.enumKey] ?? s.text)
            : s.text,
    hint: (s) =>
      s?.enumKey?.startsWith(PART_PREFIX)
        ? s.enumKey.slice(PART_PREFIX.length)
        : undefined,
  };
}
