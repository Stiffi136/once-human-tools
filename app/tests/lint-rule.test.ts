/**
 * Tests of the local ESLint rule `local/no-member-prop-to-component` (eslint-rules/). The rule
 * finds member accesses that the Qwik optimizer wraps as immutable props of a child component
 * (docs/development.md, "Qwik pitfalls in this project"). The cases follow what `transformModules` of
 * @builder.io/qwik/optimizer printed for the same shapes (`_wrapProp` = reported, `_fnSignal` or
 * a plain prop = not reported); the last block has the six historical fixes (before: error,
 * after: none).
 */
import tsParser from "@typescript-eslint/parser";
import { createOptimizer } from "@builder.io/qwik/optimizer";
import { Linter, RuleTester } from "eslint";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import local from "../eslint-rules/index.js";
import rule from "../eslint-rules/no-member-prop-to-component.js";

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const filename = "file.tsx";
/** A path next to `tests/lint-fixtures/components.tsx`: the rule reads imports from there. */
const fixtureFile = fileURLToPath(
  new URL("./lint-fixtures/page.tsx", import.meta.url),
);
type Case = {
  name?: string;
  code: string;
  errors?: number | string[];
  messageId?: "member" | "alias";
};
const valid = (cases: (Case & { filename?: string })[]) =>
  cases.map((c) => ({
    name: c.name,
    code: c.code,
    filename: c.filename ?? filename,
  }));
const invalid = (cases: (Case & { filename?: string })[]) =>
  cases.map((c) => ({
    name: c.name,
    code: c.code,
    filename: c.filename ?? filename,
    errors: Array.from({ length: c.errors as number }, () => ({
      messageId: c.messageId ?? ("member" as const),
    })),
  }));

const HEAD = `
import { component$, useStore, useSignal, useComputed$, useContext } from "@builder.io/qwik";
import { Child } from "./child";
import { CONFIG } from "./config";
import { fmt } from "./fmt";
const LIMIT = { max: 3 };
`;
/** A component with the given body; JSX of the test goes into `jsx`. */
const comp = (
  body: string,
  jsx: string,
  params = "props: { p: { x: number }; n: number }",
) =>
  `${HEAD}
export const Parent = component$((${params}) => {
  const store = useStore({ tier: 1, o: { z: 1 }, items: [{ k: 1, v: 2 }] });
  const sig = useSignal({ t: 1 });
  const view = useComputed$(() => ({ tier: 1, parts: [{ tier: 2, hide: { kind: 3 } }] }));
  const local = { t: 5, o: { z: 1 }, arr: [1] };
  ${body}
  return (<div>${jsx}</div>);
});
`;

describe("local/no-member-prop-to-component", () => {
  tester.run("no-member-prop-to-component", rule, {
    valid: valid([
      // --- sources that follow changes (the optimizer emits _fnSignal)
      { name: "props", code: comp("", "<Child value={props.p.x} />") },
      { name: "props.n", code: comp("", "<Child value={props.n} />") },
      {
        name: "destructured props",
        code: comp(
          "",
          "<Child value={a.x} other={b} />",
          "{ a, b }: { a: { x: number }; b: number }",
        ),
      },
      { name: "store member", code: comp("", "<Child value={store.tier} />") },
      { name: "store, deep", code: comp("", "<Child value={store.o.z} />") },
      {
        name: "store item by number",
        code: comp("", "<Child value={store.items[0].v} />"),
      },
      {
        name: "store item, non-null",
        code: comp("", "<Child value={store.items[0]!.v} />"),
      },
      { name: "signal value", code: comp("", "<Child value={sig.value} />") },
      {
        name: "signal member",
        code: comp("", "<Child value={sig.value.t} />"),
      },
      {
        name: "computed member",
        code: comp("", "<Child value={view.value.tier} />"),
      },
      {
        name: "computed deep",
        code: comp("", "<Child value={view.value.parts[0].hide.kind} />"),
      },
      {
        name: "index is a signal",
        code: comp("", "<Child value={store.items[sig.value.t].v} />"),
      },
      {
        name: "hook result",
        code: comp("const ctx = useContext(Ctx);", "<Child value={ctx.a.b} />"),
      },
      {
        name: "alias of a signal value is inlined by the optimizer (`res.tier` of 9876f5a)",
        code: comp("const v = view.value;", "<Child value={v.tier} />"),
      },
      {
        name: "alias of a store member",
        code: comp("const o = store.o;", "<Child value={o.z} />"),
      },
      {
        name: "alias of an alias",
        code: comp(
          "const arr = store.items; const first = arr[0];",
          "<Child value={first.v} />",
        ),
      },
      {
        name: "destructured from a store",
        code: comp("const { o } = store;", "<Child value={o.z} />"),
      },
      {
        name: "destructured from props",
        code: comp("const { x } = props.p;", "<Child value={x} />"),
      },
      // --- constants
      { name: "import", code: comp("", "<Child value={CONFIG.a.b} />") },
      {
        name: "module constant",
        code: comp("", "<Child value={LIMIT.max} />"),
      },
      {
        name: "global",
        code: comp("", "<Child value={window.location.href} />"),
      },
      // --- the value is not a bare member access: a normal prop
      {
        name: "copy of a member, element with a key per slot",
        code: comp(
          "const t = local.t;",
          "<Child key={`slot${sig.value.t}`} value={t} />",
        ),
      },
      {
        name: "copy of a member, a list item above has a key",
        code: comp(
          "const t = local.t;",
          "<ul><li key={`slot${sig.value.t}`}><span><Child value={t} /></span></li></ul>",
        ),
      },
      {
        name: "copy of a member with an operator",
        code: comp("const t = local.t ?? 0;", "<Child value={t} />"),
      },
      {
        name: "copy of a member of a store",
        code: comp("const t = store.o.z;", "<Child value={t} />"),
      },
      {
        name: "plain identifier",
        code: comp("const t = fmt(local);", "<Child value={t} />"),
      },
      {
        name: "copy with a call",
        code: comp("", "<Child value={Number(local.t)} />"),
      },
      {
        name: "function call",
        code: comp("", "<Child value={fmt(local.t)} />"),
      },
      {
        name: "method call",
        code: comp("", "<Child value={local.t.toFixed(1)} />"),
      },
      {
        name: "array copy",
        code: comp("", "<Child value={[...local.arr]} />"),
      },
      { name: "operator", code: comp("", "<Child value={local.t + 1} />") },
      { name: "boolean copy", code: comp("", "<Child value={!!local.t} />") },
      { name: "ternary", code: comp("", "<Child value={local.t ? 1 : 2} />") },
      { name: "template", code: comp("", "<Child value={`x${local.t}`} />") },
      { name: "nullish", code: comp("", "<Child value={local.t ?? 0} />") },
      {
        name: "object literal",
        code: comp("", "<Child value={{ n: local.t }} />"),
      },
      { name: "store itself", code: comp("", "<Child store={store} />") },
      { name: "signal itself", code: comp("", "<Child sig={sig} />") },
      // --- optional chaining and a computed last step: a normal prop
      {
        name: "optional chaining",
        code: comp(
          "const row = null as null | { tier: number };",
          "<Child value={row?.tier} />",
        ),
      },
      {
        name: "optional link in the middle",
        code: comp("", "<Child value={local.o?.z} />"),
      },
      {
        name: "index with a number",
        code: comp("", "<Child value={local.arr[0]} />"),
      },
      {
        name: "index with a variable",
        code: comp("const i = 0;", "<Child value={local.arr[i]} />"),
      },
      // --- props that are not data
      { name: "key", code: comp("", "<Child key={local.t} />") },
      {
        name: "event handler",
        code: comp("", "<Child onClick$={local.o.fn} />"),
      },
      {
        name: "QRL prop",
        code: comp("", "<Child onChange$={local.o.change} />"),
      },
      { name: "bind", code: comp("", "<Child bind:value={sig} />") },
      {
        name: "namespaced",
        code: comp("", "<Child document:onClick$={local.o.fn} />"),
      },
      { name: "children", code: comp("", "<Child>{local.t}</Child>") },
      { name: "spread", code: comp("", "<Child {...local} />") },
      { name: "string literal", code: comp("", '<Child value="x" />') },
      // --- the key of the same element holds the value: a new child when it changes
      {
        name: "key contains the member",
        code: comp("", "<Child key={`${local.o.z}:x`} value={local.o.z} />"),
      },
      {
        name: "key contains the member, other prop",
        code: comp("", "<Child key={`${local.t}`} data-id={local.t} />"),
      },
      // --- inline components (plain functions) get fresh props from the render of the parent
      ...[
        ["imported arrow function", "Glyph"],
        ["imported arrow function with a return type", "GlyphTyped"],
        ["imported function", "GlyphFn"],
      ].map(([name, tag]) => ({
        name,
        filename: fixtureFile,
        code: comp("", `<${tag} slot={local.o.z} />`).replace(
          'import { Child } from "./child";',
          `import { ${tag} } from "./components";`,
        ),
      })),
      {
        name: "inline component in the same file",
        code: comp(
          "const Local = ({ a }: { a: number }) => <i>{a}</i>;",
          "<Local a={local.t} />",
        ),
      },
      {
        name: "function declaration in the same file",
        code: comp(
          "function Local({ a }: { a: number }) { return <i>{a}</i>; }",
          "<Local a={local.t} />",
        ),
      },
      // --- native elements
      { name: "native element", code: comp("", "<div title={local.o.z} />") },
      {
        name: "native element, loop item",
        code: comp(
          "",
          "{local.arr.map((it: any) => <span title={it.name} />)}",
        ),
      },
      // --- after the historical fixes: plain copies
      {
        name: "27bf795 after: armor tier and stars",
        code: comp(
          `const v = view.value; const active = useSignal(0);
const part = v?.parts[active.value] ?? null;
const partTiers = part ? [...(part as any).tiers] : [];
const partTier = part?.tier ?? 0;`,
          "<Child key={`${active.value}:tier`} values={partTiers} value={partTier} />",
        ),
      },
      {
        name: "f2e3e64 after: mod shiny switch",
        code: comp(
          `const active = useSignal(0); const s = store.items[active.value];
const shinyOn = !!s?.v;`,
          "<Child key={`shiny-${s.k}`} checked={shinyOn} />",
        ),
      },
      {
        name: "914c18f after: hide text and mark",
        code: comp(
          `const v = view.value; const active = useSignal(0);
const part = v?.parts[active.value] ?? null;
const hideKind = part?.hide?.kind ?? 0;
const hideIcons = part?.hide ? [...(part.hide as any).icons] : [];`,
          "<Child kind={hideKind} name={hideIcons} />",
        ),
      },
      {
        name: "373b74e after: mod panel core effect",
        code: comp(
          `const views = useComputed$(() => [{ icon: "a" }]); const active = useSignal(0);
const v = views.value[active.value] ?? null;
const modIcon = v?.icon ?? "";`,
          "<Child key={`${active.value}`} name={modIcon} />",
        ),
      },
      {
        name: "c2d33db after: icons of the slot tabs",
        code: comp(
          `const v = view.value;`,
          `{[0, 1].map((i) => {
  const pv = v?.parts[i];
  const pvIcons = pv?.tier ?? 0;
  return <Child key={i} name={pvIcons} />;
})}`,
        ),
      },
      {
        name: "9876f5a after: tier and star buttons",
        code: comp(
          `const tierRow = sig.value.t ? { tier: 3 } : null;
const tierShown = tierRow ? Number(tierRow.tier) : 0;`,
          "<Child key={`sec-tier-${tierShown}`} value={tierShown} />",
        ),
      },
    ]),

    invalid: invalid([
      // --- plain objects (the optimizer emits _wrapProp(obj, "prop"): immutable)
      {
        name: "local const copy of a member of a local object",
        code: comp("const t = local.t;", "<Child value={t} />"),
        errors: 1,
        messageId: "alias",
      },
      {
        name: "local const copy of a copy (the plan panel names)",
        code: comp(
          "const names = { name: fmt(local) }; const n = names.name; const m = n;",
          "<Child value={m} />",
        ),
        errors: 1,
        messageId: "alias",
      },
      {
        name: "local object",
        code: comp("", "<Child value={local.t} />"),
        errors: 1,
      },
      {
        name: "local object, deep",
        code: comp("", "<Child value={local.o.z} />"),
        errors: 1,
      },
      {
        name: "string key",
        code: comp("", '<Child value={local["t"]} />'),
        errors: 1,
      },
      {
        name: "length",
        code: comp("", "<Child value={local.arr.length} />"),
        errors: 1,
      },
      {
        name: "non-null assertion",
        code: comp("", "<Child value={(local as any)!.t} />"),
        errors: 1,
      },
      {
        name: "as",
        code: comp("", "<Child value={local.t as number} />"),
        errors: 1,
      },
      {
        name: "alias of a local object",
        code: comp("const a = local;", "<Child value={a.t} />"),
        errors: 1,
      },
      {
        name: "class",
        code: comp("", "<Child class={local.o.cls} />"),
        errors: 1,
      },
      {
        name: "style",
        code: comp("", "<Child style={local.o.style} />"),
        errors: 1,
      },
      {
        name: "two props",
        code: comp("", "<Child a={local.t} b={local.o.z} c={local.t + 1} />"),
        errors: 2,
      },
      {
        name: "member component",
        code: comp("", "<Ns.Child value={local.t} />"),
        errors: 1,
      },
      // --- component$ of another file, and of this file
      ...[
        ["imported component$", "Real"],
        [
          "imported component$ with type arguments on the next line",
          "RealTyped",
        ],
      ].map(([name, tag]) => ({
        name,
        filename: fixtureFile,
        errors: 1,
        code: comp("", `<${tag} value={local.t} />`).replace(
          'import { Child } from "./child";',
          `import { ${tag} } from "./components";`,
        ),
      })),
      {
        name: "component$ in the same file",
        code: comp(
          "const Local = component$<{ a: number }>(({ a }) => <i>{a}</i>);",
          "<Local a={local.t} />",
        ),
        errors: 1,
      },
      // --- members of computed values that are not the signal itself
      {
        name: "two levels below a computed value (not inlined)",
        code: comp(
          "const v = view.value; const part = v.parts[0];",
          "<Child value={part.tier} />",
        ),
        errors: 1,
      },
      {
        name: "item of a store, picked by a plain index",
        code: comp(
          "const i = Math.min(sig.value.t, 3);",
          "<Child value={store.items[i].v} />",
        ),
        errors: 1,
      },
      {
        name: "item of a store: alias of two levels",
        code: comp("const st = store.items[0];", "<Child value={st.v} />"),
        errors: 1,
      },
      {
        name: "call result",
        code: comp("", "<Child value={fmt(local).t} />"),
        errors: 1,
      },
      {
        name: "find(...)!",
        code: comp(
          "",
          "<Child value={store.items.find((x) => x.k === 1)!.v} />",
        ),
        errors: 1,
      },
      {
        name: "let",
        code: comp("let a = store; a = store;", "<Child value={a.tier} />"),
        errors: 1,
      },
      // --- loop variables, parameters of other functions
      {
        name: "loop variable of a plain array",
        code: comp(
          "",
          "{local.arr.map((it: any) => <Child key={it.id} value={it.tier} />)}",
        ),
        errors: 1,
      },
      {
        name: "loop variable of a computed value",
        code: comp(
          "const v = view.value;",
          "{v.parts.map((it) => <Child value={it.hide.kind} />)}",
        ),
        errors: 1,
      },
      {
        name: "parameter of a helper function",
        code: `${HEAD}
export function row(s: { id: string; name: string }) {
  return <Child key={s.id} data={s.name} />;
}`,
        errors: 1,
      },
      // --- the six historical bugs (state before the fix)
      {
        name: "27bf795: armor tier and stars",
        code: comp(
          `const v = view.value; const active = useSignal(0);
const part = v?.parts[active.value] ?? null;`,
          "<Child values={part.tiers} value={part.tier} />",
        ),
        errors: 2,
      },
      {
        name: "f2e3e64: mod shiny switch",
        code: comp(
          "const active = useSignal(0); const s = store.items[active.value];",
          "<Child checked={s.shiny} />",
        ),
        errors: 1,
      },
      {
        name: "914c18f: hide text and mark",
        code: comp(
          `const v = view.value; const active = useSignal(0);
const part = v?.parts[active.value] ?? null;`,
          `{part.hide && <Child kind={part.hide.kind} name={part.hide.icons} view={part.hide.rich} />}`,
        ),
        errors: 3,
      },
      {
        name: "373b74e: mod panel core effect, e.rich and v.icon",
        code: comp(
          `const views = useComputed$(() => [{ icon: "a", effects: [{ rich: 1 }] }]); const active = useSignal(0);
const v = views.value[active.value] ?? null;`,
          `<Child name={v.icon} tint="x" />
{v.effects.map((e) => <Child key={e.key} view={e.rich} />)}`,
        ),
        errors: 2,
      },
      {
        name: "c2d33db: icons of the slot tabs",
        code: comp(
          "const v = view.value;",
          `{[0, 1].map((i) => {
  const pv = v?.parts[i];
  return <Child key={i} name={pv.icons} />;
})}`,
        ),
        errors: 1,
      },
      {
        name: "9876f5a: tier buttons of the secondary weapon",
        code: comp(
          "const tierRow = sig.value.t ? { tier: 3 } : null;",
          "<Child key={`sec-tier-${sig.value.t}`} value={tierRow!.tier} />",
        ),
        errors: 1,
      },
      {
        name: "the key holds another member (`local.o.zz` is not `local.o.z`)",
        code: comp("", "<Child key={local.o.zz} value={local.o.z} />"),
        errors: 1,
      },
      {
        name: "a key does not help when the value changes with the same key",
        code: comp("", "<Child key={local.k} value={local.o.z} />"),
        errors: 1,
      },
    ]),
  });
});

describe("local/no-member-prop-to-component: disable comment", () => {
  const lint = (code: string) =>
    new Linter().verify(
      code,
      [
        {
          files: ["**/*.tsx"],
          plugins: { local },
          languageOptions: {
            parser: tsParser,
            parserOptions: { ecmaFeatures: { jsx: true } },
          },
          linterOptions: { reportUnusedDisableDirectives: "error" },
          rules: { "local/no-member-prop-to-component": "error" },
        },
      ],
      { filename },
    );
  const reason =
    "// eslint-disable-next-line local/no-member-prop-to-component -- constant row";

  it("reports the member prop without a comment", () => {
    const messages = lint(comp("", "<Child value={local.o.z} />"));
    expect(messages.map((m) => m.ruleId)).toEqual([
      "local/no-member-prop-to-component",
    ]);
  });

  it("accepts a disable comment above the attribute", () => {
    const code = comp(
      "",
      `<Child
  ${reason}
  value={local.o.z}
/>`,
    );
    expect(lint(code)).toEqual([]);
  });

  it("accepts a disable comment above a one-line element", () => {
    const code = comp(
      "",
      `{/* ${reason.slice(3)} */}\n<Child value={local.o.z} />`,
    );
    expect(lint(code)).toEqual([]);
  });

  it("names the docs/development.md section in the message", () => {
    const [m] = lint(comp("", "<Child value={local.o.z} />"));
    expect(m.message).toContain("Qwik pitfalls in this project");
    expect(m.message).toContain("`local.o.z`");
    expect(m.message).toContain("<Child>");
  });
});

/**
 * The rule is a copy of what the Qwik optimizer does. This block asks the optimizer itself: a prop
 * is reported exactly when its immutable part is `_wrapProp(...)` (a member of a plain object).
 * If a Qwik update changes this, these cases fail and the rule must be checked again.
 */
describe("local/no-member-prop-to-component: same verdict as the Qwik optimizer", () => {
  const shapes: { name: string; body?: string; jsx: string }[] = [
    { name: "plain object member", jsx: "<Child value={local.t} />" },
    { name: "plain object, deep", jsx: "<Child value={local.o.z} />" },
    { name: "string key", jsx: '<Child value={local["t"]} />' },
    { name: "length", jsx: "<Child value={local.arr.length} />" },
    { name: "as", jsx: "<Child value={local.t as number} />" },
    { name: "call result member", jsx: "<Child value={fmt(local).t} />" },
    {
      name: "alias of a local",
      body: "const a = local;",
      jsx: "<Child value={a.t} />",
    },
    {
      name: "two levels below a computed",
      body: "const part = view.value.parts[0];",
      jsx: "<Child value={part.tier} />",
    },
    {
      name: "store item, plain index",
      body: "const i = Math.min(sig.value.t, 3);",
      jsx: "<Child value={store.items[i].v} />",
    },
    {
      name: "store item alias",
      body: "const st = store.items[0];",
      jsx: "<Child value={st.v} />",
    },
    {
      name: "loop variable",
      jsx: "{local.arr.map((it: any) => <Child value={it.tier} />)}",
    },
    {
      name: "non-null member of a local",
      body: "const row = sig.value.t ? { tier: 3 } : null;",
      jsx: "<Child value={row!.tier} />",
    },
    {
      name: "const copy of a member of a local",
      body: "const shown = local.t;",
      jsx: "<Child value={shown} />",
    },
    {
      name: "const copy of a deep member of a local",
      body: "const shown = local.o.z;",
      jsx: "<Child value={shown} />",
    },
    {
      name: "const copy of a copy of a member",
      body: "const shown = local.t; const again = shown;",
      jsx: "<Child value={again} />",
    },
    {
      name: "const copy of a member of a call result",
      body: "const shown = fmt(local).t;",
      jsx: "<Child value={shown} />",
    },
    {
      name: "const copy of a non-null member",
      body: "const row = sig.value.t ? { tier: 3 } : null; const shown = row!.tier;",
      jsx: "<Child value={shown} />",
    },
    {
      name: "const copy of a member, used in a template",
      body: "const shown = local.t;",
      jsx: "<Child value={`x${shown}`} />",
    },
    {
      name: "const copy of a member, with ??",
      body: "const shown = local.t ?? 0;",
      jsx: "<Child value={shown} />",
    },
    {
      name: "const copy of a member, with ||",
      body: "const shown = local.t || 0;",
      jsx: "<Child value={shown} />",
    },
    {
      name: "const copy of a member of a store",
      body: "const shown = store.o.z;",
      jsx: "<Child value={shown} />",
    },
    {
      name: "const copy of a member of a signal value",
      body: "const shown = sig.value.t;",
      jsx: "<Child value={shown} />",
    },
    {
      name: "const copy of a member, in an object",
      body: "const shown = local.t;",
      jsx: "<Child value={{ n: shown }} />",
    },
    {
      name: "let copy of a member",
      body: "let shown = local.t;",
      jsx: "<Child value={shown} />",
    },
    { name: "props", jsx: "<Child value={props.p.x} />" },
    { name: "store", jsx: "<Child value={store.o.z} />" },
    { name: "signal member", jsx: "<Child value={sig.value.t} />" },
    { name: "computed member", jsx: "<Child value={view.value.tier} />" },
    {
      name: "alias of a computed value",
      body: "const v = view.value;",
      jsx: "<Child value={v.tier} />",
    },
    {
      name: "alias of a store member",
      body: "const o = store.o;",
      jsx: "<Child value={o.z} />",
    },
    {
      name: "alias of an alias",
      body: "const arr = store.items; const f = arr[0];",
      jsx: "<Child value={f.v} />",
    },
    {
      name: "destructured store",
      body: "const { o } = store;",
      jsx: "<Child value={o.z} />",
    },
    {
      name: "store, signal index",
      jsx: "<Child value={store.items[sig.value.t].v} />",
    },
    { name: "import", jsx: "<Child value={CONFIG.a.b} />" },
    { name: "module constant", jsx: "<Child value={LIMIT.max} />" },
    { name: "optional chaining", jsx: "<Child value={local?.t} />" },
    { name: "optional link", jsx: "<Child value={local.o?.z} />" },
    { name: "numeric index", jsx: "<Child value={local.arr[0]} />" },
    { name: "operator", jsx: "<Child value={local.t + 1} />" },
    { name: "copy with a call", jsx: "<Child value={Number(local.t)} />" },
    { name: "template", jsx: "<Child value={`x${local.t}`} />" },
    { name: "array copy", jsx: "<Child value={[...local.arr]} />" },
  ];

  const lint = (code: string) =>
    new Linter().verify(
      code,
      [
        {
          files: ["**/*.tsx"],
          plugins: { local },
          languageOptions: {
            parser: tsParser,
            parserOptions: { ecmaFeatures: { jsx: true } },
          },
          rules: { "local/no-member-prop-to-component": "error" },
        },
      ],
      { filename },
    );

  for (const shape of shapes) {
    it(shape.name, async () => {
      const code = comp(shape.body ?? "", shape.jsx);
      const optimizer = await createOptimizer();
      const out = await optimizer.transformModules({
        input: [{ path: "test.tsx", code }],
        srcDir: "/tmp",
        entryStrategy: { type: "segment" },
        minify: "none",
        transpileTs: true,
        transpileJsx: true,
        mode: "prod",
      });
      // the component segment holds the JSX; `: _wrapProp(` is an immutable prop entry
      const frozen = out.modules.some((m) =>
        /\[_IMMUTABLE\]: \{[^}]*: _wrapProp\(/.test(m.code),
      );
      const reported = lint(code).length > 0;
      expect(reported).toBe(frozen);
    });
  }
});
