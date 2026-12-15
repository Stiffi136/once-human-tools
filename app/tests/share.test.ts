/**
 * Share links (lib/share.ts): the round trip of typical and full builds, the length of the links,
 * broken and changed links, the size limit, the version and the ids of another data version.
 */
import { describe, expect, it } from "vitest";
import {
  cloneBuild,
  defaultBuild,
  sameBuild,
  type BuildData,
} from "../src/lib/builds";
import {
  MAX_SHARE_BYTES,
  MAX_SHARE_CHARS,
  SHARE_PREFIX,
  SHARE_VERSION,
  ShareError,
  decodeShare,
  dropUnknown,
  encodeShare,
  packBuild,
  shareUrl,
  unpackBuild,
} from "../src/lib/share";

/** A build as players make it: weapon, 7 mods, 6 armor parts with hides, cradle, deviation, food. */
function typical(): BuildData {
  const b = defaultBuild();
  b.weaponId = "13234301";
  b.star = 6;
  const codes = [
    "2400314",
    "2400160",
    "2400241",
    "2400188",
    "2400275",
    "2400199",
    "2400222",
  ];
  b.mods.forEach((m, i) => (m.code = codes[i]));
  b.mods[1].shiny = true;
  b.armor.slots.forEach((s, i) => {
    s.id = `2100${1201 + i * 100}`;
    s.hide = `3031011${i}`;
  });
  b.cradle.slots = [
    "5014",
    "5018",
    "5021",
    "5003",
    "5040",
    "5007",
    "5033",
    "5011",
  ];
  b.deviation.on = true;
  b.deviation.id = "3501";
  b.deviation.traits = ["300010", "300024"];
  b.calib = {
    print: "120301",
    attack: 0.416,
    sub: "3020",
    subValue: 0.133,
    effects: {},
  };
  b.food.items = ["30110401", "30120302"];
  return b;
}

/** A build with every part set, also the effect settings, own bonuses, target, plan and marks. */
function full(): BuildData {
  const b = typical();
  b.tier = 4;
  b.bonuses = {
    weaponDmg: "12,5",
    critRate: "5",
    critDmg: "30",
    weakspotDmg: "15",
    enemyDmg: "8",
    vulnerability: "10",
    weakspotHitRate: "60",
    psi: "250",
    statusDmg: "6",
    elementalDmg: "7",
    keywordDmg: "20",
    trigger: "35",
  };
  b.mods.forEach((m, i) => {
    m.level = 10 + i;
    m.effects[`core:0`] = { on: i % 2 === 0, stacks: i, uptime: 0.5 };
    m.effects[`sub${i}:1`] = { on: true, stacks: 3, uptime: 1 };
    m.custom.push({ bucket: "critDmg", value: String(i + 1) });
  });
  b.armor.slots.forEach((s, i) => {
    s.tier = 1 + i;
    s.star = 2 + (i % 4);
  });
  b.armor.effects["set:1012:1:0"] = { on: true, stacks: 0, uptime: 0.8 };
  b.armor.effects["hide:helmet:0"] = { on: false, stacks: 0, uptime: 1 };
  b.armor.custom["set:1012:4"] = [{ bucket: "weaponDmg", value: "5" }];
  b.cradle.on = false;
  b.cradle.slots[2] = null;
  b.cradle.effects["cradle:5014:0"] = { on: true, stacks: 2, uptime: 0.25 };
  b.cradle.custom["cradle:5018"] = [{ bucket: "statusDmg", value: "3" }];
  b.deviation.rating = 3;
  b.deviation.level = 41;
  b.deviation.traits.push("300031");
  b.deviation.interval = "2.5";
  b.deviation.activity = 2;
  b.deviation.skills = {
    battle: { use: true, timing: "lastBullet" },
    ultimate: { use: true, timing: "auto" },
  };
  b.deviation.power = "4";
  b.deviation.powerFull = false;
  b.deviation.effects["deviation:skill:0"] = {
    on: false,
    stacks: 1,
    uptime: 0.3,
  };
  b.deviation.custom["deviation:trait:300010"] = [
    { bucket: "weaponDmg", value: "2" },
  ];
  b.sim = { duration: "90", weakspotRate: "40", mode: "random", runs: "120" };
  b.target = {
    ...b.target,
    enemyClass: "boss",
    species: "deviant",
    damageReduction: "20",
    vulnerability: "5",
    physicsResist: "10",
    blazeResist: "11",
    frostResist: "12",
    shockResist: "13",
    blastResist: "14",
    weaponResist: "15",
    statusResist: "16",
    critDmgReduction: "17",
    weakspotDmgReduction: "18",
    partRate: "120",
    weakPartRate: "250",
    statuses: ["burn", "frozen"],
    immune: ["frost"],
    enemy: {
      id: "90211",
      mode: "02",
      level: "60",
      grade: "3",
      players: "2",
      stage: "4",
      part: "body",
      weakPart: "head",
      hp: "1500000",
      phases: false,
      skillPhases: "2",
      skillSeconds: "4",
      skillFull: true,
      untilKill: false,
    },
  };
  const sec = b.loadout.secondary;
  sec.use = true;
  sec.weaponId = "13115201";
  sec.tier = 3;
  sec.star = 4;
  sec.mods[0] = {
    slot: "weapon",
    code: "2400401",
    level: 15,
    shiny: true,
    effects: { "core:0": { on: true, stacks: 4, uptime: 0.6 } },
    custom: [{ bucket: "weaponDmg", value: "1.5" }],
  };
  sec.calib = {
    print: "120402",
    attack: 0.3,
    sub: "3011",
    subValue: null,
    effects: { "calib:0": { on: false, stacks: 0, uptime: 1 } },
  };
  sec.ammo = { item: "40120103" };
  b.loadout.melee = {
    use: true,
    weaponId: "13910401",
    tier: 2,
    star: 5,
    kill: true,
    lightTime: "0.4",
    heavyTime: "1.2",
  };
  b.loadout.plan = {
    mode: "manual",
    meleeHeavies: "2",
    openShots: "3",
    untilStatus: false,
    refreshBelow: "",
    refreshShots: "5",
    onEmpty: true,
    preKills: "2",
    killHeavy: true,
    killCycle: "reload",
    killEvery: "8",
  };
  b.calib.effects["calib:0"] = { on: true, stacks: 2, uptime: 0.9 };
  b.ammo = { item: "40110102" };
  b.food = {
    on: false,
    chef: true,
    items: ["30110401", "30120302", "30110405", "30120308"],
    effects: { "food:30110401:0": { on: true, stacks: 1, uptime: 0.7 } },
    custom: { "food:30120302": [{ bucket: "critRate", value: "4" }] },
  };
  b.scenario = {
    playerHp: "40",
    airborne: "20",
    height: "5",
    behind: "30",
    shield: "50",
    distance: "18",
    stamina: "70",
    maxStamina: "140",
    hitRate: "85",
    cancel: "1",
    cancelDelay: "0.15",
    game: "1002",
  };
  b.wildcards = {
    "mod:helmet": { item: "2400160" },
    "armor:top": { item: b.armor.slots[2].id!, set: 1012 },
    "cradle:2": { item: "" },
  };
  return cloneBuild(b);
}

const roundTrip = async (b: BuildData) => decodeShare(await encodeShare(b));

/** A link of raw bytes: deflated and in base64url, as encodeShare makes it. */
async function linkOf(
  bytes: Uint8Array,
  version = SHARE_VERSION,
): Promise<string> {
  const s = new CompressionStream("deflate-raw");
  const w = s.writable.getWriter();
  void w.write(bytes);
  void w.close();
  const out = new Uint8Array(await new Response(s.readable).arrayBuffer());
  let bin = "";
  for (const x of out) bin += String.fromCharCode(x);
  return `${SHARE_PREFIX}${version}.${btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}
const jsonLink = (x: unknown, version?: number) =>
  linkOf(new TextEncoder().encode(JSON.stringify(x)), version);

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ShareError ? e.code : `other: ${String(e)}`;
  }
}

/** Every leaf of a JSON value with its path. */
function leaves(
  x: unknown,
  path: (string | number)[] = [],
): { path: (string | number)[]; value: unknown }[] {
  if (x && typeof x === "object")
    return Object.entries(x).flatMap(([k, v]) =>
      leaves(v, [...path, Array.isArray(x) ? Number(k) : k]),
    );
  return [{ path, value: x }];
}

/** Another value of the same kind (a value restoreBuild keeps, where it can). */
function other(v: unknown, path: (string | number)[]): unknown {
  const key = String(path[path.length - 1]);
  if (typeof v === "boolean") return !v;
  if (typeof v === "number") return key === "uptime" ? 0.25 : v === 2 ? 3 : 2;
  if (v === null) return key === "attack" || key === "subValue" ? 0.2 : "777";
  if (typeof v === "string") {
    if (key === "mode")
      return v === "auto"
        ? "manual"
        : v === "expected"
          ? "random"
          : v === "01"
            ? "02"
            : v;
    if (key === "timing") return v === "auto" ? "reload" : "auto";
    if (key === "killCycle") return v === "every" ? "off" : "every";
    if (key === "enemyClass") return v === "any" ? "elite" : "any";
    if (key === "species") return v === "any" ? "human" : "any";
    return v === "" ? "9" : `${v}5`;
  }
  return v;
}

function setAt(root: unknown, path: (string | number)[], value: unknown) {
  let o = root as Record<string | number, unknown>;
  for (const k of path.slice(0, -1))
    o = o[k] as Record<string | number, unknown>;
  o[path[path.length - 1]] = value;
}

describe("share links: round trip", () => {
  it("keeps an empty, a typical and a full build", async () => {
    for (const b of [defaultBuild(), typical(), full()]) {
      const back = await roundTrip(b);
      expect(sameBuild(back, b)).toBe(true);
      expect(JSON.stringify(back)).toBe(JSON.stringify(cloneBuild(b)));
    }
  });

  it("keeps every single setting of the build data (also fields added later)", async () => {
    let changed = 0;
    for (const base of [defaultBuild(), full()]) {
      const json = JSON.parse(JSON.stringify(base)) as unknown;
      for (const { path, value } of leaves(json)) {
        if (path[0] === "wildcards") continue; // marks hold only while their place keeps its item
        const variant = JSON.parse(JSON.stringify(base)) as unknown;
        setAt(variant, path, other(value, path));
        const b = cloneBuild(variant as BuildData);
        if (sameBuild(b, base)) continue; // restoreBuild drops the value: nothing to keep
        changed++;
        const back = unpackBuild(JSON.parse(JSON.stringify(packBuild(b))));
        expect(JSON.stringify(back), path.join(".")).toBe(JSON.stringify(b));
      }
    }
    expect(changed).toBeGreaterThan(250);
  });

  it("leaves out the defaults, the name, the time and the inventory", async () => {
    expect(packBuild(defaultBuild())).toEqual({});
    expect(packBuild(typical())).toMatchObject({ w: 13234301, s: 6 });
    const b = typical() as BuildData & { name?: string };
    b.name = "secret";
    expect(await encodeShare(b)).toBe(await encodeShare(typical()));
  });

  it("makes short links (typical about 250 characters, full below 1,500)", async () => {
    const lengths = {
      empty: (await encodeShare(defaultBuild())).length,
      typical: (await encodeShare(typical())).length,
      full: (await encodeShare(full())).length,
    };
    console.log("share link lengths (hash only):", lengths);
    expect(lengths.empty).toBeLessThan(20);
    expect(lengths.typical).toBeLessThan(400);
    expect(lengths.full).toBeLessThan(1500);
    const link = await encodeShare(full());
    expect(link).toMatch(/^#b=1\.[A-Za-z0-9_-]+$/);
  });
});

describe("share links: broken and changed links", () => {
  it("refuses broken links with ShareError", async () => {
    const valid = await encodeShare(typical());
    const cases = [
      "#b=",
      "#b=1.",
      "#b=1",
      "#b=x.abc",
      "#b=1.abc!def",
      "#b=1.A",
      "#b=1.AAAA",
      "#b=0." + valid.slice(5),
      valid.slice(0, valid.length - 6),
      valid.slice(0, 20) + (valid[20] === "A" ? "B" : "A") + valid.slice(21),
      await linkOf(new TextEncoder().encode("not json")),
      await linkOf(new Uint8Array([0xff, 0xfe, 0x00])),
      await jsonLink([1, 2, 3]),
      await jsonLink("text"),
      await jsonLink(null),
    ];
    for (const c of cases) {
      const code = await codeOf(decodeShare(c));
      // a changed byte can still give a readable build: then restoreBuild checked it
      if (c === cases[9] && code === "ok") continue;
      expect(code, c).toBe("broken");
    }
  });

  it("checks the version: a newer link is refused", async () => {
    const valid = await encodeShare(typical());
    expect(await codeOf(decodeShare(valid.replace("#b=1.", "#b=2.")))).toBe(
      "newer",
    );
    expect(await codeOf(decodeShare(valid.replace("#b=1.", "#b=99.")))).toBe(
      "newer",
    );
    expect(await codeOf(decodeShare(valid))).toBe("ok");
    expect(await codeOf(decodeShare(valid.slice(1)))).toBe("ok"); // "b=1.…" without "#"
  });

  it("stops at the size limit (zip bomb, very long links)", async () => {
    // 8 MB of the same byte packs into a few kB
    const bomb = await linkOf(new Uint8Array(8 * 1024 * 1024).fill(0x20));
    expect(bomb.length).toBeLessThan(MAX_SHARE_CHARS);
    expect(await codeOf(decodeShare(bomb))).toBe("too-large");
    // JSON just above the limit
    const big = await jsonLink({ w: 1, pad: "x".repeat(MAX_SHARE_BYTES) });
    expect(await codeOf(decodeShare(big))).toBe("too-large");
    expect(
      await codeOf(decodeShare("#b=1." + "A".repeat(MAX_SHARE_CHARS + 4))),
    ).toBe("too-large");
  });

  it("reads changed data without an error: wrong types get the defaults", async () => {
    const link = await jsonLink({
      w: { x: 1 },
      t: "9",
      s: 99,
      b: { wd: [1], cr: 7 },
      m: [
        "x",
        {
          c: [],
          l: 99,
          s: "yes",
          e: { "core:0": "x", "core:1": [2, 5, 0] },
          u: [
            [1, 2],
            ["critDmg", 3],
          ],
        },
      ],
      a: {
        s: [1, "x", { i: [], t: -4, h: 30310119 }],
        e: [],
        u: { "set:1": "x" },
      },
      c: { o: 7, s: [{}, 5, "5018", "5018"], e: null },
      d: {
        o: 1,
        i: 3501,
        t: [1, 2, 3, 4, 5],
        k: { b: "x", u: [1, "never"] },
        r: 77,
      },
      x: { m: "fast", d: 30 },
      g: { c: "god", st: ["burn", "nope"], en: { i: "" } },
      l: {
        s: { o: 1, w: 13115201, m: 5, k: "x", am: {} },
        m: [],
        p: { m: "x", kc: "reload" },
      },
      k: { p: 120301, a: "x" },
      f: { i: [1, 1, 2, 3, 4, 5] },
      sc: { hp: 40, g: {} },
      wc: { "mod:weapon": 5, x: [1, "y"] },
    });
    const b = await decodeShare(link);
    expect(sameBuild(b, cloneBuild(b))).toBe(true);
    expect(b.weaponId).toBe(null);
    expect(b.tier).toBe(5);
    expect(b.star).toBe(9);
    expect(b.bonuses.critRate).toBe("7");
    expect(b.mods[1]).toMatchObject({ code: null, level: 17, shiny: false });
    expect(b.mods[1].effects).toEqual({
      "core:1": { on: false, stacks: 2, uptime: 1 },
    });
    expect(b.armor.slots[2]).toMatchObject({
      id: null,
      tier: 1,
      hide: "30310119",
    });
    expect(b.cradle.slots.slice(0, 4)).toEqual([null, "5", "5018", null]);
    expect(b.deviation).toMatchObject({ on: true, id: "3501", rating: 5 });
    expect(b.deviation.traits).toEqual(["1", "2", "3"]);
    expect(b.deviation.skills.ultimate).toEqual({ use: true, timing: "auto" });
    expect(b.sim.mode).toBe("expected");
    expect(b.target.enemyClass).toBe("any");
    expect(b.target.statuses).toEqual(["burn"]);
    expect(b.target.enemy).toBe(null);
    expect(b.loadout.secondary).toMatchObject({
      use: true,
      weaponId: "13115201",
    });
    expect(b.loadout.plan.killCycle).toBe("reload");
    expect(b.calib.print).toBe("120301");
    expect(b.food.items).toEqual(["2", "3", "4", "5"]);
    expect(b.scenario.playerHp).toBe("40");
    expect(b.wildcards).toEqual({});
  });
});

describe("share links: ids of another data version", () => {
  it("leaves unknown parts empty and counts them", () => {
    const b = full();
    const not =
      (...ids: string[]) =>
      (id: string) =>
        !ids.includes(id);
    const r = dropUnknown(b, {
      weapon: not("13115201"),
      melee: () => true,
      mod: not("2400314", "2400401"),
      armor: not(b.armor.slots[0].id!),
      hide: not(b.armor.slots[1].hide!),
      cradle: not("5014", "5018"),
      deviation: () => true,
      trait: not("300024"),
      food: not("30120302"),
      calib: not("120402"),
      ammo: not("40110102"),
      enemy: not("90211"),
    });
    expect(r.unknown).toBe(12);
    expect(r.build.weaponId).toBe("13234301");
    expect(r.build.loadout.secondary.weaponId).toBe(null);
    expect(r.build.mods[0].code).toBe(null);
    expect(r.build.loadout.secondary.mods[0].code).toBe(null);
    expect(r.build.armor.slots[0].id).toBe(null);
    expect(r.build.armor.slots[1].hide).toBe(null);
    expect(r.build.cradle.slots.filter(Boolean)).toHaveLength(5);
    expect(r.build.deviation.traits).toEqual(["300010", "300031"]);
    expect(r.build.food.items).not.toContain("30120302");
    expect(r.build.loadout.secondary.calib.print).toBe("");
    expect(r.build.calib.print).toBe("120301");
    expect(r.build.ammo.item).toBe("");
    expect(r.build.target.enemy).toBe(null);
    // the other parts stay
    expect(r.build.mods[1].code).toBe("2400160");
    expect(r.build.loadout.melee.weaponId).toBe("13910401");
  });

  it("keeps the ids of a kind whose data is not loaded", () => {
    const b = typical();
    const r = dropUnknown(b, { weapon: () => true });
    expect(r.unknown).toBe(0);
    expect(sameBuild(r.build, b)).toBe(true);
  });

  it("an unknown deviation is switched off", () => {
    const r = dropUnknown(typical(), { deviation: () => false });
    expect(r.unknown).toBe(1);
    expect(r.build.deviation).toMatchObject({ id: null, on: false });
  });
});

describe("share links: the address", () => {
  it("points to the calculator page in the language, with the build in the hash", async () => {
    const hash = await encodeShare(typical());
    expect(await shareUrl(typical(), "en", "https://x.test")).toBe(
      `https://x.test/calculator/${hash}`,
    );
    expect(await shareUrl(typical(), "de", "https://x.test")).toBe(
      `https://x.test/de/calculator/${hash}`,
    );
  });
});
