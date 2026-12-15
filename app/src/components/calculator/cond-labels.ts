/**
 * Short names of the effect conditions ("on hit", "weapon: Pistol"), shared by the armor panel
 * (parts, sets, hides) and the cradle panel, so each name exists once (and in one translation).
 */
import { inlineTranslate } from "qwik-speak";
import {
  MELEE_WEAPON,
  type AttrEffect,
  type Condition,
} from "../../lib/buff-effects";
import { AIR_STATES, nearbyKind } from "../../lib/scenario";

/** Label of one condition. */
export type ConditionLabel = (c: Condition) => string;

/** Signs of the OpType of a threshold (GE, LE, GREATER, LESS, EQUAL, NE). */
export const OP_SIGNS = ["≥", "≤", ">", "<", "=", "≠"];
export const opSign = (op: number | undefined): string =>
  OP_SIGNS[op ?? -1] ?? "?";

/**
 * Label of a character state (enter_state_checker / state_checker), null for one without a
 * name. Call it in a component (inlineTranslate).
 */
export function stateLabeler(): (state: number | undefined) => string | null {
  const t = inlineTranslate();
  return (state) => {
    if (state === undefined) return null;
    if (AIR_STATES.has(state)) return t("calc.state.air@@while airborne");
    switch (state) {
      case 45:
        return t("calc.state.weaponSwitch@@after a weapon switch");
      case 1:
        return t("calc.state.move@@while moving");
      case 3:
        return t("calc.state.crouch@@while crouching");
      case 11:
        return t("calc.state.roll@@while rolling");
      case 13:
        return t("calc.state.swim@@while swimming");
      case 18:
        return t("calc.state.reload@@while reloading");
      case 20:
      case 21:
        return t("calc.state.aim@@while aiming");
      case 68:
        return t("calc.state.throw@@after a throw");
      default:
        return null;
    }
  };
}

/**
 * Labels in the current language. Call it in a component (it uses inlineTranslate, so the
 * texts are inlined at build time: pass no t function around).
 */
export function conditionLabeler(): ConditionLabel {
  const t = inlineTranslate();
  const stateLabel = stateLabeler();
  const weapons: Record<number, string> = {
    1: t("armor.weapon.pistol@@Pistol"),
    2: t("armor.weapon.shotgun@@Shotgun"),
    3: t("armor.weapon.smg@@SMG"),
    4: t("armor.weapon.rifle@@Assault rifle"),
    5: t("armor.weapon.sniper@@Sniper rifle"),
    6: t("armor.weapon.lmg@@LMG"),
    7: t("armor.weapon.crossbow@@Crossbow"),
    8: t("armor.weapon.heavy@@Heavy weapon"),
    [MELEE_WEAPON]: t("armor.weapon.melee@@Melee weapon"),
  };
  // unit prototypes of unit_prototype_checker (unit_const)
  const classes: Record<number, string> = {
    0: t("armor.class.player@@Player"),
    1: t("armor.class.normal@@Normal"),
    2: t("armor.class.elite@@Elite"),
    3: t("armor.class.boss@@Boss"),
    5: t("armor.class.leader@@Leader"),
  };
  // the tags of the statuses (keyword_status_id) that a check of the player can ask for
  const selfStatusName = (tag: number | undefined): string =>
    tag === 301
      ? t("calc.target.status.burn@@Burn")
      : tag === 302
        ? t("calc.target.status.surge@@Power Surge")
        : tag === 303
          ? t("calc.target.status.vortex@@Frost Vortex")
          : tag === 304
            ? t("calc.target.status.mark@@The Bull's Eye")
            : t("armor.cond.status@@a status");
  return (c) => {
    const n = c.value ?? "?";
    switch (c.id) {
      case "hit":
        return t("armor.cond.hit@@on hit");
      case "hurt":
        return t("armor.cond.hurt@@when hit");
      case "kill":
        return t("armor.cond.kill@@on kill");
      case "death":
        return t("armor.cond.death@@on death");
      case "reload":
        return t("armor.cond.reload@@after reload");
      case "miss":
        return t("armor.cond.miss@@after a miss");
      case "magazine":
        return t("armor.cond.magazine@@magazine ammo");
      case "hp": {
        if (c.op === undefined || c.value === undefined)
          return t("armor.cond.hp@@HP threshold");
        const op = opSign(c.op);
        return c.abs
          ? t("armor.cond.hpAbs@@HP {{op}} {{n}}", { op: op, n: n })
          : t("armor.cond.hpOp@@HP {{op}} {{n}} %", { op: op, n: n });
      }
      case "targetHp": {
        const op = opSign(c.op);
        return t("armor.cond.targetHp@@target HP {{op}} {{n}} %", {
          op: op,
          n: n,
        });
      }
      case "hpLow":
        return c.step !== undefined
          ? t("armor.cond.hpLost@@per {{n}} % HP lost", { n: n })
          : t("armor.cond.hpLow@@lower HP");
      case "stamina": {
        if (c.op === undefined || c.value === undefined)
          return t("armor.cond.stamina@@stamina threshold");
        const op = opSign(c.op);
        return c.abs
          ? t("armor.cond.staminaAbs@@stamina {{op}} {{n}}", { op: op, n: n })
          : t("armor.cond.staminaOp@@stamina {{op}} {{n}} %", { op: op, n: n });
      }
      case "staminaLost":
        return t("armor.cond.staminaLost@@per {{n}} % stamina lost", { n: n });
      case "height":
        return t("armor.cond.height@@higher than the target, up to {{n}} m", {
          n: n,
        });
      case "combat":
        return t("armor.cond.combat@@combat state");
      case "state":
        return stateLabel(c.value) ?? t("armor.cond.state@@special state");
      case "behavior_tag_checker":
        return t("armor.cond.state@@special state");
      case "buff":
      case "buff_sub_tag_type_checker":
        return t("armor.cond.buff@@buff active");
      case "targetStatus":
      case "debuff_type_checker":
        return t("armor.cond.targetStatus@@status effect");
      case "selfStatus": {
        const status = selfStatusName(c.value);
        return t("armor.cond.selfStatus@@{{status}} on you", {
          status: status,
        });
      }
      case "keyword":
        return t("armor.cond.keyword@@keyword trigger");
      case "counter":
        return c.value
          ? t("armor.cond.counterAt@@counter at {{n}}", { n: n })
          : t("armor.cond.counter@@counter");
      case "item":
      case "use_heal_item_pre_effect_check":
        return t("armor.cond.item@@item use");
      case "nearby": {
        const kind = nearbyKind(c);
        if (kind === "any")
          return t("armor.cond.nearbyAny@@an enemy within {{n}} m", { n: n });
        if (kind === "none")
          return t("armor.cond.nearbyNone@@no enemy within {{n}} m", { n: n });
        return t("armor.cond.nearby@@enemies within {{n}} m", { n: n });
      }
      case "distance": {
        const from = c.from ?? 0;
        return c.from !== undefined
          ? t("armor.cond.distanceRange@@{{from}}–{{n}} m to the target", {
              from: from,
              n: n,
            })
          : t("armor.cond.distance@@distance up to {{n}} m", { n: n });
      }
      case "weaponTrait":
        return c.negate
          ? t("armor.cond.weaponTraitNot@@not with the weapons of a trait")
          : t("armor.cond.weaponTrait@@only with the weapons of a trait");
      case "shield":
        return t("armor.cond.shield@@shield");
      case "behind":
        return t("armor.cond.behind@@from behind");
      case "weaponType": {
        const name = c.value ? weapons[c.value] : undefined;
        return name
          ? t("armor.cond.weaponNamed@@weapon: {{name}}", { name: name })
          : t("armor.cond.weaponType@@weapon type");
      }
      case "skill_checker":
        return t("armor.cond.skill@@skill use");
      case "shoot_once_checker":
        return t("armor.cond.shot@@on a shot");
      case "scene_checker":
        return t("armor.cond.scene@@scene condition");
      case "on_air_dist_trigger":
        return t("armor.cond.air@@while airborne");
      case "unit_prototype_checker":
        return t("armor.cond.enemyType@@enemy type");
      case "enemyClass": {
        const names = (c.classes ?? [])
          .map((x) => classes[x] ?? String(x))
          .join(", ");
        if (c.self)
          return c.negate
            ? t("armor.cond.selfClassNot@@you are not: {{names}}", {
                names: names,
              })
            : t("armor.cond.selfClass@@you are: {{names}}", { names: names });
        return c.negate
          ? t("armor.cond.enemyClassNot@@target not: {{names}}", {
              names: names,
            })
          : t("armor.cond.enemyClass@@target: {{names}}", { names: names });
      }
      case "attribute":
      case "property":
      case "scaling":
        return t("armor.cond.attribute@@attribute value");
      case "check_yihua_area":
        return t("armor.cond.dreamZone@@in the Dream Zone");
      case "env_resource_value_checker":
        return t("armor.cond.survival@@survival value");
      case "summer_checker":
        return t("armor.cond.deviation@@Deviation summoned");
      case "deviationHit":
        return t("armor.cond.deviationHit@@after a hit of the deviation");
      case "game_circadian_checker":
        return t("armor.cond.dayNight@@day or night");
      case "player_deviation_attr_value_checker":
        return t("armor.cond.deviantPower@@Deviant Power");
      case "team_checker":
        return t("armor.cond.team@@team or solo");
      case "sprint_checker":
        return t("armor.cond.sprint@@while sprinting");
      case "custom_event_checker":
        return t("armor.cond.event@@special event");
      case "unit_driver_checker":
        return t("armor.cond.vehicle@@in a vehicle");
      default:
        return c.id;
    }
  };
}

/** Labels of a list of conditions without repeats (two weapon checks give "weapon: Pistol", "weapon: LMG"). */
export const conditionLabels = (
  label: ConditionLabel,
  conditions: Condition[],
): string[] => [...new Set(conditions.map(label))];

/**
 * Text of an effect that the scenario turns off because it needs a status on the player that no item
 * of the build gives (Drifter Gauntlets without Dual Fury), else null. Call it in a component.
 */
export function selfStatusOffNoter(): (
  e: Pick<AttrEffect, "conditions">,
) => string | null {
  const t = inlineTranslate();
  const label = conditionLabeler();
  return (e) => {
    const c = e.conditions.find((x) => x.id === "selfStatus");
    if (!c) return null;
    const status = label(c);
    return t(
      "calc.effect.selfStatusOff@@off: needs {{status}}; no source in the build",
      { status: status },
    );
  };
}

/**
 * Note of an effect that needs a buff no build can have (AttrEffect.unavailable, see
 * lib/buff-sources.ts): " (event buff)" or " (not available in the build)", else "". Call it in a
 * component (inlineTranslate).
 */
export function unavailableNoter(): (
  e: Pick<AttrEffect, "unavailable" | "facility">,
) => string {
  const t = inlineTranslate();
  const event = t("armor.eventBuff@@event buff");
  const none = t("armor.unavailableBuff@@not available in the build");
  const facility = t("armor.facility@@applies to turrets and facilities");
  return (e) =>
    e.unavailable
      ? ` (${e.unavailable.event ? event : none})`
      : e.facility
        ? ` (${facility})`
        : "";
}
