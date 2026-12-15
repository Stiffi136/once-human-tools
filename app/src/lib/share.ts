/**
 * Share a build as a link: the build in the hash fragment of the calculator's address
 * (`#b=<version>.<payload>`, see docs/sharing.md).
 *
 * The payload is a compact JSON of the build (short keys, default values left out, numeric ids and
 * typed numbers as numbers), deflated (`deflate-raw`, CompressionStream) and in base64url. The name,
 * the time and the inventory are not in it. Reading a link checks its version, limits the unpacked
 * size (a "zip bomb"), and gives the result to `restoreBuild` (the same checks as a stored build).
 * Ids that the visitor's game data does not have (another data version) are left empty
 * (`dropUnknown`).
 *
 * No framework code here.
 */
import { ARMOR_SLOTS } from "./armor";
import type { EffectSetting } from "./buff-effects";
import {
  CRADLE_SLOTS,
  DEFAULT_BONUSES,
  DEFAULT_SIM,
  DEFAULT_SWAP_PLAN,
  DEFAULT_TARGET,
  cloneBuild,
  defaultBuild,
  defaultDeviationState,
  defaultEnemyState,
  defaultLoadout,
  restoreBuild,
  type BuildData,
  type CustomBonus,
  type ModSlotState,
} from "./builds";
import { defaultCalibState } from "./calibration";
import { MOD_SLOTS } from "./mods";
import { DEFAULT_SCENARIO_STATE } from "./scenario";
import { routePath } from "../speak-config";

/** Version of the payload. A newer link is refused; an older one is migrated (`migrate`). */
export const SHARE_VERSION = 1;
/** The hash fragment of a shared build starts with this. */
export const SHARE_PREFIX = "#b=";
/** Longest payload that is read (characters of base64url). */
export const MAX_SHARE_CHARS = 16_000;
/** Largest unpacked payload (bytes of JSON). */
export const MAX_SHARE_BYTES = 64 * 1024;

export type ShareErrorCode = "broken" | "newer" | "too-large";

export class ShareError extends Error {
  constructor(public code: ShareErrorCode) {
    super(code);
  }
}

// ---------------------------------------------------------------- values

type Raw = Record<string, unknown>;
const isObject = (x: unknown): x is Raw => !!x && typeof x === "object" && !Array.isArray(x);

/** A string as a number when the number gives back the same string ("60", "0.5"; not "01", "-0", ""). */
const packStr = (s: string): string | number => {
  if (!/^-?\d{1,15}(\.\d{1,15})?$/.test(s)) return s;
  const n = Number(s);
  return Number.isFinite(n) && String(n) === s ? n : s;
};
/** The string of a packed value (undefined: no string). */
const unpackStr = (x: unknown): string | undefined =>
  typeof x === "string" ? x : typeof x === "number" && Number.isFinite(x) ? String(x) : undefined;
const unpackBool = (x: unknown): boolean | undefined =>
  x === 1 || x === true ? true : x === 0 || x === false ? false : undefined;

/**
 * Field types of a flat part: s string (also an id that can be null), b boolean, n number (or
 * null), a list of strings.
 */
type FieldType = "s" | "b" | "n" | "a";
/** [field, short key, type] */
type Spec = readonly (readonly [string, string, FieldType])[];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function packValue(v: unknown, type: FieldType): unknown {
  if (v === null || v === undefined) return null;
  switch (type) {
    case "s":
      return typeof v === "string" ? packStr(v) : null;
    case "b":
      return v ? 1 : 0;
    case "n":
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    case "a":
      return Array.isArray(v) ? v.map((x) => (typeof x === "string" ? packStr(x) : x)) : [];
  }
}

function unpackValue(x: unknown, type: FieldType): unknown {
  switch (type) {
    case "s":
      return x === null ? null : unpackStr(x);
    case "b":
      return unpackBool(x);
    case "n":
      return x === null || (typeof x === "number" && Number.isFinite(x)) ? x : undefined;
    case "a":
      return Array.isArray(x) ? x.map(unpackStr).filter((s): s is string => s !== undefined) : undefined;
  }
}

/** The fields of `obj` that differ from `def`, with short keys. */
function packFlat(obj: Raw, def: Raw, spec: Spec, out: Raw = {}): Raw {
  for (const [k, short, type] of spec) if (!same(obj[k], def[k])) out[short] = packValue(obj[k], type);
  return out;
}

/** The fields of a packed part with their long keys (missing fields stay missing: the default). */
function unpackFlat(raw: unknown, spec: Spec, out: Raw = {}): Raw {
  if (!isObject(raw)) return out;
  for (const [k, short, type] of spec) {
    if (!(short in raw)) continue;
    const v = unpackValue(raw[short], type);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Effect settings: key → [stacks] (on, always), [stacks, uptime] or [stacks, uptime, 0] (off). */
function packEffects(e: Record<string, EffectSetting> | undefined): Raw | undefined {
  const keys = Object.keys(e ?? {});
  if (!e || !keys.length) return undefined;
  const out: Raw = {};
  for (const k of keys) {
    const s = e[k];
    out[k] = !s.on ? [s.stacks, s.uptime, 0] : s.uptime !== 1 ? [s.stacks, s.uptime] : [s.stacks];
  }
  return out;
}

function unpackEffects(raw: unknown): Record<string, EffectSetting> {
  const out: Record<string, EffectSetting> = {};
  if (!isObject(raw)) return out;
  for (const k in raw) {
    const a = raw[k];
    if (!Array.isArray(a) || typeof a[0] !== "number") continue;
    out[k] = { on: a[2] !== 0, stacks: a[0], uptime: typeof a[1] === "number" ? a[1] : 1 };
  }
  return out;
}

const packCustomList = (l: CustomBonus[] | undefined) => (l ?? []).map((c) => [c.bucket, packStr(c.value)]);
const unpackCustomList = (raw: unknown): Raw[] =>
  Array.isArray(raw)
    ? raw
        .filter((c): c is unknown[] => Array.isArray(c) && typeof c[0] === "string")
        .map((c) => ({ bucket: c[0], value: unpackStr(c[1]) ?? "0" }))
    : [];

function packCustomMap(m: Record<string, CustomBonus[]> | undefined): Raw | undefined {
  const keys = Object.keys(m ?? {}).filter((k) => m![k]?.length);
  if (!m || !keys.length) return undefined;
  return Object.fromEntries(keys.map((k) => [k, packCustomList(m[k])]));
}

function unpackCustomMap(raw: unknown): Record<string, Raw[]> {
  const out: Record<string, Raw[]> = {};
  if (!isObject(raw)) return out;
  for (const k in raw) out[k] = unpackCustomList(raw[k]);
  return out;
}

/** Set `out[k]` when the value is there (an empty part is left out). */
function put(out: Raw, k: string, v: unknown) {
  if (v === undefined) return;
  if (isObject(v) && !Object.keys(v).length) return;
  if (Array.isArray(v) && !v.length) return;
  out[k] = v;
}

/** A list with 0 or null for an empty entry, without the empty entries at its end. */
function trimList(l: unknown[]): unknown[] | undefined {
  let n = l.length;
  while (n > 0 && (l[n - 1] === 0 || l[n - 1] === null)) n--;
  return n ? l.slice(0, n) : undefined;
}

// ---------------------------------------------------------------- parts of a build

const TOP: Spec = [
  ["weaponId", "w", "s"],
  ["tier", "t", "n"],
  ["star", "s", "n"],
];

const BONUSES: Spec = [
  ["weaponDmg", "wd", "s"],
  ["critRate", "cr", "s"],
  ["critDmg", "cd", "s"],
  ["weakspotDmg", "ws", "s"],
  ["enemyDmg", "ed", "s"],
  ["vulnerability", "vu", "s"],
  ["weakspotHitRate", "wh", "s"],
  ["psi", "ps", "s"],
  ["statusDmg", "sd", "s"],
  ["elementalDmg", "el", "s"],
  ["keywordDmg", "kd", "s"],
  ["trigger", "tr", "s"],
];

const MOD: Spec = [
  ["code", "c", "s"],
  ["level", "l", "n"],
  ["shiny", "s", "b"],
];
const DEFAULT_MOD: ModSlotState = defaultBuild().mods[0];

function packMod(m: ModSlotState): Raw | 0 {
  const out = packFlat(m as unknown as Raw, DEFAULT_MOD as unknown as Raw, MOD);
  put(out, "e", packEffects(m.effects));
  put(out, "u", packCustomList(m.custom));
  return Object.keys(out).length ? out : 0;
}

function unpackMod(raw: unknown, slot: string): Raw {
  const out = unpackFlat(raw, MOD, { slot });
  if (isObject(raw)) {
    out.effects = unpackEffects(raw.e);
    out.custom = unpackCustomList(raw.u);
  }
  return out;
}

const ARMOR_SLOT: Spec = [
  ["id", "i", "s"],
  ["tier", "t", "n"],
  ["star", "s", "n"],
  ["hide", "h", "s"],
];
const DEFAULT_ARMOR_SLOT = defaultBuild().armor.slots[0];

const CALIB: Spec = [
  ["print", "p", "s"],
  ["attack", "a", "n"],
  ["sub", "s", "s"],
  ["subValue", "v", "n"],
];

function packCalib(c: BuildData["calib"]): Raw {
  const out = packFlat(c as unknown as Raw, defaultCalibState() as unknown as Raw, CALIB);
  put(out, "e", packEffects(c.effects));
  return out;
}

function unpackCalib(raw: unknown): Raw {
  const out = unpackFlat(raw, CALIB);
  if (isObject(raw)) out.effects = unpackEffects(raw.e);
  return out;
}

const SECONDARY: Spec = [
  ["use", "o", "b"],
  ["weaponId", "w", "s"],
  ["tier", "t", "n"],
  ["star", "s", "n"],
];
const MELEE: Spec = [
  ["use", "o", "b"],
  ["weaponId", "w", "s"],
  ["tier", "t", "n"],
  ["star", "s", "n"],
  ["kill", "k", "b"],
  ["lightTime", "l", "s"],
  ["heavyTime", "h", "s"],
];
const PLAN: Spec = [
  ["mode", "m", "s"],
  ["meleeHeavies", "mh", "s"],
  ["openShots", "os", "s"],
  ["untilStatus", "us", "b"],
  ["refreshBelow", "rb", "s"],
  ["refreshShots", "rs", "s"],
  ["onEmpty", "oe", "b"],
  ["preKills", "pk", "s"],
  ["killHeavy", "kh", "b"],
  ["killCycle", "kc", "s"],
  ["killEvery", "ke", "s"],
];

const DEVIATION: Spec = [
  ["on", "o", "b"],
  ["id", "i", "s"],
  ["rating", "r", "n"],
  ["level", "l", "n"],
  ["traits", "t", "a"],
  ["interval", "n", "s"],
  ["activity", "a", "n"],
  ["power", "p", "s"],
  ["powerFull", "f", "b"],
];

const SIM: Spec = [
  ["duration", "d", "s"],
  ["weakspotRate", "w", "s"],
  ["mode", "m", "s"],
  ["runs", "r", "s"],
];

const TARGET: Spec = [
  ["enemyClass", "c", "s"],
  ["species", "p", "s"],
  ["damageReduction", "dr", "s"],
  ["vulnerability", "vu", "s"],
  ["physicsResist", "rp", "s"],
  ["blazeResist", "rb", "s"],
  ["frostResist", "rf", "s"],
  ["shockResist", "rs", "s"],
  ["blastResist", "rx", "s"],
  ["weaponResist", "rw", "s"],
  ["statusResist", "rt", "s"],
  ["critDmgReduction", "cd", "s"],
  ["weakspotDmgReduction", "wd", "s"],
  ["partRate", "pr", "s"],
  ["weakPartRate", "wr", "s"],
  ["statuses", "st", "a"],
  ["immune", "im", "a"],
];

const ENEMY: Spec = [
  ["id", "i", "s"],
  ["mode", "m", "s"],
  ["level", "l", "s"],
  ["grade", "g", "s"],
  ["players", "p", "s"],
  ["stage", "st", "s"],
  ["part", "pa", "s"],
  ["weakPart", "wp", "s"],
  ["hp", "hp", "s"],
  ["phases", "ph", "b"],
  ["skillPhases", "sp", "s"],
  ["skillSeconds", "ss", "s"],
  ["skillFull", "sf", "b"],
  ["untilKill", "uk", "b"],
];

const SCENARIO: Spec = [
  ["playerHp", "hp", "s"],
  ["airborne", "ai", "s"],
  ["height", "he", "s"],
  ["behind", "be", "s"],
  ["shield", "sh", "s"],
  ["distance", "di", "s"],
  ["stamina", "st", "s"],
  ["maxStamina", "ms", "s"],
  ["hitRate", "hr", "s"],
  ["cancel", "ca", "s"],
  ["cancelDelay", "cd", "s"],
  ["game", "g", "s"],
];

const FOOD: Spec = [
  ["on", "o", "b"],
  ["chef", "c", "b"],
  ["items", "i", "a"],
];

const CRADLE: Spec = [["on", "o", "b"]];

// ---------------------------------------------------------------- build ⇄ compact JSON

/** The compact form of a build (plain JSON, before compression). */
export function packBuild(build: BuildData): Raw {
  const b = cloneBuild(build);
  const def = defaultBuild();
  const out = packFlat(b as unknown as Raw, def as unknown as Raw, TOP);
  put(out, "b", packFlat(b.bonuses as unknown as Raw, DEFAULT_BONUSES as unknown as Raw, BONUSES));
  put(out, "m", trimList(MOD_SLOTS.map((slot) => packMod(b.mods.find((m) => m.slot === slot) ?? DEFAULT_MOD))));

  const armor: Raw = {};
  put(
    armor,
    "s",
    trimList(
      ARMOR_SLOTS.map((slot) => {
        const s = b.armor.slots.find((x) => x.slot === slot);
        const p = s ? packFlat(s as unknown as Raw, DEFAULT_ARMOR_SLOT as unknown as Raw, ARMOR_SLOT) : {};
        return Object.keys(p).length ? p : 0;
      }),
    ),
  );
  put(armor, "e", packEffects(b.armor.effects));
  put(armor, "u", packCustomMap(b.armor.custom));
  put(out, "a", armor);

  const cradle = packFlat(b.cradle as unknown as Raw, def.cradle as unknown as Raw, CRADLE);
  // null for an empty slot (an id may be "0")
  put(cradle, "s", trimList(b.cradle.slots.map((x) => (x ? packStr(x) : null))));
  put(cradle, "e", packEffects(b.cradle.effects));
  put(cradle, "u", packCustomMap(b.cradle.custom));
  put(out, "c", cradle);

  const dev = packFlat(b.deviation as unknown as Raw, defaultDeviationState() as unknown as Raw, DEVIATION);
  const skills: Raw = {};
  for (const [k, short] of [
    ["battle", "b"],
    ["ultimate", "u"],
  ] as const) {
    const s = b.deviation.skills[k];
    if (s.use || s.timing !== "auto") skills[short] = [s.use ? 1 : 0, s.timing];
  }
  put(dev, "k", skills);
  put(dev, "e", packEffects(b.deviation.effects));
  put(dev, "u", packCustomMap(b.deviation.custom));
  put(out, "d", dev);

  put(out, "x", packFlat(b.sim as unknown as Raw, DEFAULT_SIM as unknown as Raw, SIM));

  const target = packFlat(b.target as unknown as Raw, DEFAULT_TARGET as unknown as Raw, TARGET);
  if (b.target.enemy) {
    const e = b.target.enemy;
    target.en = packFlat(e as unknown as Raw, defaultEnemyState("") as unknown as Raw, ENEMY);
  }
  put(out, "g", target);

  const lo = defaultLoadout();
  const sec = packFlat(b.loadout.secondary as unknown as Raw, lo.secondary as unknown as Raw, SECONDARY);
  const secMod = packMod(b.loadout.secondary.mods[0] ?? DEFAULT_MOD);
  if (secMod) sec.m = secMod;
  put(sec, "k", packCalib(b.loadout.secondary.calib));
  if (b.loadout.secondary.ammo.item) sec.am = packStr(b.loadout.secondary.ammo.item);
  const loadout: Raw = {};
  put(loadout, "s", sec);
  put(loadout, "m", packFlat(b.loadout.melee as unknown as Raw, lo.melee as unknown as Raw, MELEE));
  put(loadout, "p", packFlat(b.loadout.plan as unknown as Raw, DEFAULT_SWAP_PLAN as unknown as Raw, PLAN));
  put(out, "l", loadout);

  put(out, "k", packCalib(b.calib));
  if (b.ammo.item) out.am = packStr(b.ammo.item);

  const food = packFlat(b.food as unknown as Raw, def.food as unknown as Raw, FOOD);
  put(food, "e", packEffects(b.food.effects));
  put(food, "u", packCustomMap(b.food.custom));
  put(out, "f", food);

  put(out, "sc", packFlat(b.scenario as unknown as Raw, DEFAULT_SCENARIO_STATE as unknown as Raw, SCENARIO));

  const wc: Raw = {};
  for (const [k, m] of Object.entries(b.wildcards)) wc[k] = m.set ? [packStr(m.item), m.set] : packStr(m.item);
  put(out, "wc", wc);
  return out;
}

/** The build of a compact form (any JSON: broken parts get the defaults of `restoreBuild`). */
export function unpackBuild(raw: unknown): BuildData {
  if (!isObject(raw)) return restoreBuild(null);
  const out = unpackFlat(raw, TOP);
  out.bonuses = unpackFlat(raw.b, BONUSES);
  const mods = Array.isArray(raw.m) ? raw.m : [];
  out.mods = MOD_SLOTS.map((slot, i) => unpackMod(mods[i], slot));

  const a = isObject(raw.a) ? raw.a : {};
  const slots = Array.isArray(a.s) ? a.s : [];
  out.armor = {
    slots: ARMOR_SLOTS.map((slot, i) => unpackFlat(slots[i], ARMOR_SLOT, { slot })),
    effects: unpackEffects(a.e),
    custom: unpackCustomMap(a.u),
  };

  const c = isObject(raw.c) ? raw.c : {};
  const cradle = unpackFlat(c, CRADLE);
  const cs = Array.isArray(c.s) ? c.s : [];
  cradle.slots = Array.from({ length: CRADLE_SLOTS }, (_, i) => unpackStr(cs[i]) ?? null);
  cradle.effects = unpackEffects(c.e);
  cradle.custom = unpackCustomMap(c.u);
  out.cradle = cradle;

  const d = isObject(raw.d) ? raw.d : {};
  const dev = unpackFlat(d, DEVIATION);
  const sk = isObject(d.k) ? d.k : {};
  const skill = (x: unknown) => (Array.isArray(x) ? { use: x[0] === 1, timing: x[1] } : undefined);
  dev.skills = { battle: skill(sk.b), ultimate: skill(sk.u) };
  dev.effects = unpackEffects(d.e);
  dev.custom = unpackCustomMap(d.u);
  out.deviation = dev;

  out.sim = unpackFlat(raw.x, SIM);

  const g = isObject(raw.g) ? raw.g : {};
  const target = unpackFlat(g, TARGET);
  if (isObject(g.en)) target.enemy = unpackFlat(g.en, ENEMY);
  out.target = target;

  const l = isObject(raw.l) ? raw.l : {};
  const s = isObject(l.s) ? l.s : {};
  const sec = unpackFlat(s, SECONDARY);
  sec.mods = [unpackMod(s.m, "weapon")];
  sec.calib = unpackCalib(s.k);
  sec.ammo = { item: unpackStr(s.am) ?? "" };
  out.loadout = { secondary: sec, melee: unpackFlat(l.m, MELEE), plan: unpackFlat(l.p, PLAN) };

  out.calib = unpackCalib(raw.k);
  out.ammo = { item: unpackStr(raw.am) ?? "" };

  const f = isObject(raw.f) ? raw.f : {};
  const food = unpackFlat(f, FOOD);
  food.effects = unpackEffects(f.e);
  food.custom = unpackCustomMap(f.u);
  out.food = food;

  out.scenario = unpackFlat(raw.sc, SCENARIO);

  const wc: Raw = {};
  if (isObject(raw.wc))
    for (const [k, m] of Object.entries(raw.wc))
      wc[k] = Array.isArray(m) ? { item: unpackStr(m[0]), set: m[1] } : { item: unpackStr(m) };
  out.wildcards = wc;
  return restoreBuild(out);
}

/**
 * The compact form of an older version as the current one. Version 1 is the first: nothing to do.
 * A later version that changes the form adds its step here.
 */
function migrate(raw: unknown, version: number): unknown {
  void version;
  return raw;
}

// ---------------------------------------------------------------- compression, base64url

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // errors of the writer show up in the reader too
  writer.write(data).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      throw new ShareError("too-large");
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) throw new ShareError("broken");
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------- links

/** The hash fragment of a build: "#b=1.<payload>". */
export async function encodeShare(build: BuildData): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(packBuild(build)));
  const packed = await pipe(json, new CompressionStream("deflate-raw"), Infinity);
  return `${SHARE_PREFIX}${SHARE_VERSION}.${toBase64Url(packed)}`;
}

/**
 * Route of the calculator page, where a shared link opens (`routePath` adds the base path and the
 * language). The one place of this path: the links of `shareUrl` follow it.
 */
export const CALCULATOR_ROUTE = "/";

/** The whole link of a build: the calculator page in a language, with the build in the hash. */
export async function shareUrl(build: BuildData, lang: string, origin: string = globalThis.location?.origin ?? ""): Promise<string> {
  return `${origin}${routePath(lang, CALCULATOR_ROUTE)}${await encodeShare(build)}`;
}

/** Whether a hash fragment is a shared build (it may still be broken). */
export const isShareHash = (hash: string): boolean => hash.startsWith(SHARE_PREFIX);

/** The build of a hash fragment ("#b=…" or the part after "b="). Throws ShareError. */
export async function decodeShare(hash: string): Promise<BuildData> {
  const text = hash.startsWith(SHARE_PREFIX) ? hash.slice(SHARE_PREFIX.length) : hash.replace(/^b=/, "");
  const m = /^(\d{1,4})\.([A-Za-z0-9_-]*)$/.exec(text.trim());
  if (!m) throw new ShareError("broken");
  const version = Number(m[1]);
  if (version > SHARE_VERSION) throw new ShareError("newer");
  if (version < 1 || !m[2]) throw new ShareError("broken");
  if (m[2].length > MAX_SHARE_CHARS) throw new ShareError("too-large");
  let json: string;
  try {
    const bytes = await pipe(fromBase64Url(m[2]), new DecompressionStream("deflate-raw"), MAX_SHARE_BYTES);
    json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (e) {
    throw e instanceof ShareError ? e : new ShareError("broken");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new ShareError("broken");
  }
  if (!isObject(raw)) throw new ShareError("broken");
  try {
    return unpackBuild(migrate(raw, version));
  } catch {
    throw new ShareError("broken");
  }
}

// ---------------------------------------------------------------- ids of another data version

/**
 * Checks of the visitor's game data: does it have this id? A missing check (its data is not loaded)
 * keeps the ids of its kind.
 */
export interface KnownIds {
  weapon?: (id: string) => boolean;
  melee?: (id: string) => boolean;
  mod?: (code: string) => boolean;
  armor?: (id: string) => boolean;
  hide?: (id: string) => boolean;
  cradle?: (id: string) => boolean;
  deviation?: (id: string) => boolean;
  trait?: (id: string) => boolean;
  food?: (id: string) => boolean;
  calib?: (print: string) => boolean;
  ammo?: (item: string) => boolean;
  enemy?: (id: string) => boolean;
}

/**
 * The build without the parts that the game data does not have (their places are left empty; the
 * ammunition and an unknown calibration fall back to the default), and how many parts these were.
 */
export function dropUnknown(build: BuildData, known: KnownIds): { build: BuildData; unknown: number } {
  const b = cloneBuild(build);
  let unknown = 0;
  const gone = (check: ((id: string) => boolean) | undefined, id: string | null | undefined): boolean => {
    if (!id || !check || check(id)) return false;
    unknown++;
    return true;
  };
  if (gone(known.weapon, b.weaponId)) b.weaponId = null;
  const sec = b.loadout.secondary;
  if (gone(known.weapon, sec.weaponId)) sec.weaponId = null;
  if (gone(known.melee, b.loadout.melee.weaponId)) b.loadout.melee.weaponId = null;
  for (const m of [...b.mods, ...sec.mods]) if (gone(known.mod, m.code)) m.code = null;
  for (const s of b.armor.slots) {
    if (gone(known.armor, s.id)) s.id = null;
    if (gone(known.hide, s.hide)) s.hide = null;
  }
  b.cradle.slots = b.cradle.slots.map((x) => (gone(known.cradle, x) ? null : x));
  if (gone(known.deviation, b.deviation.id)) {
    b.deviation.id = null;
    b.deviation.on = false;
  }
  b.deviation.traits = b.deviation.traits.filter((x) => !gone(known.trait, x));
  b.food.items = b.food.items.filter((x) => !gone(known.food, x));
  if (gone(known.calib, b.calib.print)) b.calib = defaultCalibState();
  if (gone(known.calib, sec.calib.print)) sec.calib = defaultCalibState();
  if (gone(known.ammo, b.ammo.item)) b.ammo.item = "";
  if (gone(known.ammo, sec.ammo.item)) sec.ammo.item = "";
  if (gone(known.enemy, b.target.enemy?.id)) b.target.enemy = null;
  // the marks of emptied places end (restoreWildcards)
  return { build: cloneBuild(b), unknown };
}
