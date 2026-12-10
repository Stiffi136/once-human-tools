// Fixture of tests/lint-rule.test.ts: components declared in another file.
import { component$ } from "@builder.io/qwik";

/** inline component: a plain function, Qwik calls it in the render of the parent */
export const Glyph = ({ slot }: { slot: string }) => <i>{slot}</i>;

export const GlyphTyped = ({ slot }: { slot: string }): any => <i>{slot}</i>;

export function GlyphFn({ slot }: { slot: string }) {
  return <i>{slot}</i>;
}

/** own component with its own props */
export const Real = component$<{ value: number }>(({ value }) => (
  <b>{value}</b>
));

export const RealTyped = component$<{ value: number }>(({ value }) => (
  <b>{value}</b>
));
