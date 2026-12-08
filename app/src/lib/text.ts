/**
 * Game text markup. All displayed game texts (weapons, traits, mods, armor) go through
 * cleanText, so the markup is removed in one place.
 *
 * Markup seen in the game texts:
 *  - "#t(武器)SN700", "#E(KEYWORD:{param})Burn#e", "#p(ui/...)": a tag with arguments
 *  - "#[k=b5]…#l", "#[u]…#[/u]", "#[s=30]", "#[c=00ffd0]": style tags
 *  - "#cff8800": colour; "#7#…#7#": number highlight; "#l", "#n", "#e", …: end or break
 */

/** Markup characters: the game uses "#", some texts have the full-width "＃". */
const H = "[#＃]";

const TAG_WITH_ARGS = new RegExp(`${H}[tEpP]\\([^)]*\\)`, "g");
const STYLE_TAG = new RegExp(`${H}\\[[^\\]]*\\]`, "g");
const COLOR = new RegExp(`${H}c[0-9a-fA-F]{6,8}`, "g");
const NUMBER_MARK = new RegExp(`${H}\\d+${H}`, "g");
const SINGLE = new RegExp(`${H}[lnreEpbBsSzFgiQODR]`, "g");

/** Remove the game's text markup: "#t(武器)SN700" -> "SN700", "#[k=b7]5 minutes#[k]" -> "5 minutes". */
export function cleanText(s: string): string {
  return s
    .replace(TAG_WITH_ARGS, "")
    .replace(STYLE_TAG, "")
    .replace(COLOR, "")
    .replace(NUMBER_MARK, "")
    .replace(SINGLE, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
