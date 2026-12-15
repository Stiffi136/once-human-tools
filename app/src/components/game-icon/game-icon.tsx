import { component$, Slot, useSignal, useVisibleTask$ } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import { iconUrl } from "../../lib/data";

/**
 * Mod icons are square pictures (300 px) whose glyph fills only the middle third; zoom the
 * mask so that the glyph fills the box (the glyph is at most about 35 % wide, so 220 % is safe).
 */
const TINT_ZOOM = 220;

export interface GameIconProps {
  /**
   * Icon file name from the game tables, e.g. "icon_source_sniper_m82.png" or
   * "icon_mods_cbt2_bl2.png". A list gives fallbacks: the first icon that exists is shown.
   */
  name?: string | string[];
  /** Size and layout, e.g. "h-12 w-28". The icon is scaled into this box (aspect ratio is kept). */
  class?: string;
  /**
   * Colour for mod icons, which are white silhouettes with alpha: any CSS colour,
   * e.g. "var(--color-primary)" or "#e5a50a". Without it the picture is shown as it is.
   */
  tint?: string;
  /** Text for screen readers; empty (default) marks the icon as decoration. */
  alt?: string;
  /**
   * Classes for the box only while a picture is shown, e.g. the light background that the
   * dark weapon pictures need. The placeholder keeps the dark look of the app.
   */
  frame?: string;
  /**
   * No placeholder: nothing is shown until the picture is there (and nothing without one). For
   * decoration, e.g. the big picture behind a group name.
   */
  plain?: boolean;
}

/**
 * A weapon or mod icon read from the player's game folder (see lib/icons.ts). Shows a
 * placeholder until the icon is loaded (it loads when it scrolls into view). If the game
 * folder has no such icon, the placeholder stays and shows the children (a small glyph).
 */
export const GameIcon = component$<GameIconProps>(
  ({ name, class: cls, tint, alt = "", frame, plain }) => {
    const url = useSignal<string | null>(null);
    const loaded = useSignal(false); // looked up (url may still be null)

    // eslint-disable-next-line qwik/no-use-visible-task -- IndexedDB and object URLs: browser only; also lazy loading
    useVisibleTask$(async ({ track }) => {
      const names = track(() =>
        Array.isArray(name) ? name.join("|") : (name ?? ""),
      ).split("|");
      loaded.value = false;
      let found: string | null = null;
      for (const n of names) {
        if (n && (found = await iconUrl(n))) break;
      }
      url.value = found;
      loaded.value = true;
    });

    const src = url.value;
    return (
      <span
        class={cn(
          "relative inline-block shrink-0 align-middle",
          cls,
          src && frame,
        )}
        role={alt ? "img" : undefined}
        aria-label={alt || undefined}
        aria-hidden={alt ? undefined : "true"}
      >
        {src && !tint && (
          // eslint-disable-next-line qwik/jsx-img -- the box (class) sets the size
          <img
            src={src}
            alt=""
            draggable={false}
            class="block size-full object-contain"
          />
        )}
        {src && tint && (
          <span
            class="block size-full"
            style={`background-color:${tint};-webkit-mask:url(${src}) center/${TINT_ZOOM}% ${TINT_ZOOM}% no-repeat;mask:url(${src}) center/${TINT_ZOOM}% ${TINT_ZOOM}% no-repeat`}
          />
        )}
        {!src && !plain && (
          <span
            class={cn(
              "text-muted-foreground/70 flex size-full items-center justify-center rounded-sm",
              loaded.value ? "bg-muted/50" : "bg-muted animate-pulse",
            )}
          >
            {loaded.value && <Slot />}
          </span>
        )}
      </span>
    );
  },
);
