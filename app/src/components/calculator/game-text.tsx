import { Slot, component$ } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import type { RichSegment } from "../../lib/rich-text";
import {
  DATA_REF_CLASS,
  GAME_HIGHLIGHT_CLASS,
} from "../common/semantic-colors";
import { Tooltip } from "../ui";
import type { RichView } from "./rich-view";

export interface GameTextProps {
  view: RichView;
  /** One bullet per paragraph, as in the game (default: paragraphs without bullets). */
  bullets?: boolean;
  class?: string;
}

/** Keywords: gold. */
export const KEYWORD_CLASS = "text-amber-400";
/** The tooltip root wraps its trigger in a div (id "…-root"): keep it in the line of text. */
const INLINE_TOOLTIP = "[&_[id$=-root]]:inline";

function renderSegment(s: RichSegment, tip: string, key: string) {
  switch (s.kind) {
    case "num":
      return (
        <span key={key} class={DATA_REF_CLASS}>
          {s.text}
        </span>
      );
    case "style":
      return (
        <span
          key={key}
          class={
            s.tone
              ? GAME_HIGHLIGHT_CLASS[s.tone]
              : "text-foreground font-medium"
          }
          data-game-highlight={s.tone}
        >
          {s.text}
        </span>
      );
    case "kw":
      return tip ? (
        <Tooltip.Root
          key={`${key}:${s.id}`}
          gutter={6}
          flip
          shift
          placement="top"
          class="inline"
          data-keyword={s.id}
        >
          <Tooltip.Trigger
            type="button"
            class={cn(
              KEYWORD_CLASS,
              "focus-visible:ring-ring inline cursor-help rounded-sm p-0 text-left underline decoration-amber-400/60 underline-offset-2 hover:decoration-amber-300 focus-visible:ring-1 focus-visible:outline-hidden",
            )}
          >
            {s.text}
          </Tooltip.Trigger>
          <Tooltip.Panel class="bg-popover text-popover-foreground max-w-96 border-zinc-700 px-3 py-2 text-left text-xs leading-relaxed font-normal text-pretty whitespace-pre-line shadow-lg">
            <span class={cn(KEYWORD_CLASS, "mb-1 block font-medium")}>
              {s.text}
            </span>
            {tip}
          </Tooltip.Panel>
        </Tooltip.Root>
      ) : (
        <span
          key={key}
          class={cn(KEYWORD_CLASS, "underline underline-offset-2")}
        >
          {s.text}
        </span>
      );
    default:
      return s.text;
  }
}

/**
 * A game text as the game shows it: paragraphs (bullets), numbers (turquoise: values of the
 * game data), coloured words (light pink, red for warnings, grey for notes), keywords with their
 * explanation as a tooltip, own terms in brackets. For weapon traits, mod
 * effects and armor effects.
 */
export const GameText = component$<GameTextProps>(
  ({ view, bullets, class: cls }) => {
    const para = (p: RichSegment[], i: number) =>
      p.map((s, j) =>
        renderSegment(
          s,
          s.kind === "kw" && s.id !== null ? (view.tips[s.id] ?? "") : "",
          `${i}:${j}`,
        ),
      );
    if (!view.paragraphs.length) return null;
    if (!bullets)
      return (
        <div class={cn("flex flex-col gap-1 text-pretty", INLINE_TOOLTIP, cls)}>
          {view.paragraphs.map((p, i) => (
            <p key={i}>{para(p, i)}</p>
          ))}
        </div>
      );
    return (
      <ul class={cn("flex flex-col text-pretty", INLINE_TOOLTIP, cls)}>
        {view.paragraphs.map((p, i) => (
          <li
            key={i}
            class="border-border/70 relative border-b border-dashed py-2 pl-5 before:absolute before:top-[0.95em] before:left-1 before:size-1.5 before:bg-zinc-400 before:content-[''] last:border-b-0"
          >
            {para(p, i)}
          </li>
        ))}
      </ul>
    );
  },
);

/** Section title like the game's item panel: a bar in the accent colour, the title, extras on the right. */
export const SectionHeading = component$<{ class?: string }>((props) => (
  <div
    class={cn(
      "border-primary flex items-center gap-2 border-l-2 pl-2 text-sm font-medium",
      props.class,
    )}
  >
    <Slot />
  </div>
));
