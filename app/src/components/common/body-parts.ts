/**
 * The readable name of an enemy's body part in the language of the page ("head_m" → "Head
 * (middle)", "Kopf (Mitte)"), for the knowledge base and the calculator. The game data has only the
 * identifier; lib/enemy-parts.ts reads its words. Show the identifier as a tooltip next to the name.
 * Call in the render function of a component.
 */
import { inlineTranslate } from "qwik-speak";
import { partLabel, type PartSide, type PartWord } from "../../lib/enemy-parts";

export function bodyPartNames(): (raw: string) => string {
  const t = inlineTranslate();
  const words: Record<PartWord | PartSide, string> = {
    head: t("app.part.head@@Head"),
    body: t("app.part.body@@Body"),
    trunk: t("app.part.trunk@@Torso"),
    abdomen: t("app.part.abdomen@@Abdomen"),
    belly: t("app.part.belly@@Belly"),
    chest: t("app.part.chest@@Chest"),
    waist: t("app.part.waist@@Waist"),
    back: t("app.part.back@@Back"),
    arm: t("app.part.arm@@Arm"),
    leg: t("app.part.leg@@Leg"),
    hand: t("app.part.hand@@Hand"),
    palm: t("app.part.palm@@Palm"),
    shoulder: t("app.part.shoulder@@Shoulder"),
    wing: t("app.part.wing@@Wing"),
    tail: t("app.part.tail@@Tail"),
    eye: t("app.part.eye@@Eye"),
    tongue: t("app.part.tongue@@Tongue"),
    tooth: t("app.part.tooth@@Tooth"),
    heart: t("app.part.heart@@Heart"),
    hair: t("app.part.hair@@Hair"),
    antlers: t("app.part.antlers@@Antlers"),
    weak: t("app.part.weak@@Weak spot"),
    shield: t("app.part.shield@@Shield"),
    armor: t("app.part.armor@@Armor"),
    backpack: t("app.part.backpack@@Backpack"),
    bag: t("app.part.bag@@Bag"),
    equipment: t("app.part.equipment@@Equipment"),
    light: t("app.part.light@@Light"),
    tv: t("app.part.tv@@TV"),
    balloon: t("app.part.balloon@@Balloon"),
    flower: t("app.part.flower@@Flower"),
    pustule: t("app.part.pustule@@Pustule"),
    core: t("app.part.core@@Core"),
    shell: t("app.part.shell@@Shell"),
    gun: t("app.part.gun@@Gun"),
    cannon: t("app.part.cannon@@Cannon"),
    rocket: t("app.part.rocket@@Rocket"),
    hammer: t("app.part.hammer@@Hammer"),
    door: t("app.part.door@@Door"),
    mirror: t("app.part.mirror@@Mirror"),
    box: t("app.part.box@@Box"),
    glass: t("app.part.glass@@Glass"),
    ore: t("app.part.ore@@Ore"),
    metal: t("app.part.metal@@Metal"),
    fuel: t("app.part.fuel@@Fuel"),
    bridge: t("app.part.bridge@@Bridge"),
    train: t("app.part.train@@Train"),
    bear: t("app.part.bear@@Bear"),
    sock: t("app.part.sock@@Sock"),
    firework: t("app.part.firework@@Firework"),
    green: t("app.part.green@@Green"),
    yellow: t("app.part.yellow@@Yellow"),
    red: t("app.part.red@@Red"),
    orange: t("app.part.orange@@Orange"),
    blue: t("app.part.blue@@Blue"),
    left: t("app.part.left@@left"),
    right: t("app.part.right@@right"),
    middle: t("app.part.middle@@middle"),
    upper: t("app.part.upper@@upper"),
    front: t("app.part.front@@front"),
    rear: t("app.part.rear@@back"),
  };
  // In brackets English writes a word in lower case ("Arm (weak spot, right)"), German keeps its
  // nouns ("Arm (Schwachstelle, rechts)"). The translation of "middle" shows which it is ("Mitte").
  const lower = /^\p{Ll}/u.test(words.middle);
  return (raw) =>
    partLabel(raw, (key, qualifier) => {
      const s = words[key] ?? key;
      return qualifier && lower && s !== s.toUpperCase()
        ? s.charAt(0).toLowerCase() + s.slice(1)
        : s;
    });
}
