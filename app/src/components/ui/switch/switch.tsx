import { type PropsOf, component$ } from '@builder.io/qwik';
import { cn } from '@qwik-ui/utils';

/**
 * A switch: a native checkbox with the look of a toggle (not part of the Qwik UI kit).
 * Use it like a checkbox: `checked` and `onInput$`.
 */
export const Switch = component$<Partial<PropsOf<'input'> & { type?: 'checkbox' }>>(
  ({ checked, ...props }) => {
    return (
      <input
        {...props}
        type="checkbox"
        role="switch"
        checked={checked}
        class={cn(
          'relative h-4 w-7 shrink-0 cursor-pointer appearance-none rounded-full bg-zinc-700 transition-colors',
          'after:absolute after:top-0.5 after:left-0.5 after:size-3 after:rounded-full after:bg-zinc-300 after:transition-transform',
          'checked:bg-primary checked:after:translate-x-3 checked:after:bg-zinc-950',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50',
          props.class,
        )}
      />
    );
  },
);
