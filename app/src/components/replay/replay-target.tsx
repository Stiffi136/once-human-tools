import { component$ } from "@builder.io/qwik";
import { GameIcon } from "../game-icon/game-icon";

/**
 * The target of the replay scene: the training dummy, or an enemy of the game data ("enemy": a
 * frame with its codex icon as the head, a dark body, a shield in its immunity phases). Another
 * target is a new entry in REPLAY_TARGETS with its picture in `ReplayTarget`; the scene only needs
 * the size of the picture and where its head and body are.
 */
export type ReplayTargetType = "dummy" | "enemy";

/** Size of a target's picture and the points that the hits go to (in the units of its viewBox). */
export interface TargetGeometry {
  width: number;
  height: number;
  /** Weakspot hits land here. */
  head: { x: number; y: number };
  /** All other hits land here. */
  body: { x: number; y: number };
}

export const REPLAY_TARGETS: Record<ReplayTargetType, TargetGeometry> = {
  dummy: {
    width: 220,
    height: 380,
    head: { x: 110, y: 72 },
    body: { x: 110, y: 186 },
  },
  enemy: {
    width: 220,
    height: 380,
    head: { x: 110, y: 86 },
    body: { x: 110, y: 236 },
  },
};

// shapes of the enemy that flash on a hit: the frame of the icon and a body
const ENEMY_HEAD =
  "M50 26 H170 Q184 26 184 40 V132 Q184 146 170 146 H50 Q36 146 36 132 V40 Q36 26 50 26 Z";
const ENEMY_BODY =
  "M58 168 Q110 150 162 168 Q186 214 176 286 Q170 330 150 352 L70 352 Q50 330 44 286 Q34 214 58 168 Z";
const SHIELD = "M110 160 L176 186 Q178 270 110 334 Q42 270 44 186 Z";

// shapes of the dummy that flash on a hit
const DUMMY_BODY =
  "M64 122 Q110 106 156 122 Q168 176 152 246 Q110 262 68 246 Q52 176 64 122 Z";
const DUMMY_HEAD =
  "M110 34 Q146 34 146 72 Q146 104 110 108 Q74 104 74 72 Q74 34 110 34 Z";

export interface ReplayTargetProps {
  type: ReplayTargetType;
  /** Name for screen readers. */
  label: string;
  class?: string;
  /** The codex icon of an enemy (type "enemy"; empty: the first letters of the name). */
  icon?: string;
}

/** Two letters of a name (an enemy without an icon). */
const initials = (name: string) =>
  name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/**
 * The picture of the target. The player moves it with CSS variables on its parent element:
 * `--rt-x` and `--rt-r` (the shake of a hit), `--rt-flash-body` and `--rt-flash-head` (the flash,
 * 0..1) with the colour `--rt-flash`. A new target type draws its own picture and marks its body
 * and head shapes for the flash in the same way.
 */
export const ReplayTarget = component$<ReplayTargetProps>(
  ({ type, label, class: cls, icon }) => {
    const g = REPLAY_TARGETS[type] ?? REPLAY_TARGETS.dummy;
    if (type === "enemy")
      return (
        <div
          class={cls}
          role="img"
          aria-label={label}
          data-target={type}
          style={{
            position: "relative",
            aspectRatio: `${g.width} / ${g.height}`,
            transform: "translateX(var(--rt-x, 0px)) rotate(var(--rt-r, 0deg))",
            transformOrigin: "50% 100%",
            willChange: "transform",
            opacity: "var(--rt-alive, 1)",
            transition: "opacity 0.3s",
          }}
        >
          <svg
            viewBox={`0 0 ${g.width} ${g.height}`}
            class="absolute inset-0 size-full"
            aria-hidden="true"
            style={{ overflow: "visible" }}
          >
            <ellipse
              cx="110"
              cy="366"
              rx="80"
              ry="9"
              fill="#000"
              opacity="0.45"
            />
            {/* body: a dark silhouette */}
            <path
              d={ENEMY_BODY}
              fill="#2b2b31"
              stroke="#09090b"
              stroke-width="2.5"
              stroke-linejoin="round"
            />
            <path
              d="M70 186 Q60 250 72 330M150 186 Q160 250 148 330M110 172 V340"
              fill="none"
              stroke="#3f3f46"
              stroke-width="2"
              stroke-dasharray="6 6"
            />
            {/* head: the frame of the codex icon */}
            <path
              d={ENEMY_HEAD}
              fill="#18181b"
              stroke="#52525b"
              stroke-width="2.5"
            />
          </svg>
          {/* the codex icon in the frame of the head (else the first letters of the name) */}
          <div
            class="absolute flex items-center justify-center"
            style={{ left: "20%", top: "9%", width: "60%", height: "27.4%" }}
          >
            <GameIcon name={icon ? [icon] : []} class="size-full">
              <span class="text-foreground/80 text-3xl font-semibold">
                {initials(label)}
              </span>
            </GameIcon>
          </div>
          <svg
            viewBox={`0 0 ${g.width} ${g.height}`}
            class="pointer-events-none absolute inset-0 size-full"
            aria-hidden="true"
            style={{ overflow: "visible" }}
          >
            {/* the flash of a hit */}
            <path
              d={ENEMY_BODY}
              style={{
                fill: "var(--rt-flash, #fff)",
                opacity: "var(--rt-flash-body, 0)",
              }}
            />
            <path
              d={ENEMY_HEAD}
              style={{
                fill: "var(--rt-flash, #fff)",
                opacity: "var(--rt-flash-head, 0)",
              }}
            />
            {/* the shield of an immunity phase */}
            <path
              d={SHIELD}
              fill="rgba(125,211,252,0.16)"
              stroke="#7dd3fc"
              stroke-width="3"
              stroke-linejoin="round"
              style={{ opacity: "var(--rt-shield, 0)" }}
            />
          </svg>
        </div>
      );
    return (
      <svg
        viewBox={`0 0 ${g.width} ${g.height}`}
        class={cls}
        role="img"
        aria-label={label}
        data-target={type}
        style={{
          transform: "translateX(var(--rt-x, 0px)) rotate(var(--rt-r, 0deg))",
          transformOrigin: "50% 100%",
          willChange: "transform",
          overflow: "visible",
        }}
      >
        {/* shadow, feet and post */}
        <ellipse cx="110" cy="368" rx="78" ry="9" fill="#000" opacity="0.45" />
        <path
          d="M52 366 L104 344 L116 344 L168 366 L160 372 L110 354 L60 372 Z"
          fill="#5b4632"
          stroke="#2a2018"
          stroke-width="2"
          stroke-linejoin="round"
        />
        <rect
          x="102"
          y="232"
          width="16"
          height="122"
          rx="2"
          fill="#6b5239"
          stroke="#2a2018"
          stroke-width="2"
        />
        <path d="M106 244v100M113 240v104" stroke="#4a3826" stroke-width="1" />
        {/* arms: a crossbar with rope ends */}
        <rect
          x="30"
          y="128"
          width="160"
          height="15"
          rx="5"
          fill="#6b5239"
          stroke="#2a2018"
          stroke-width="2"
        />
        <path
          d="M44 128v15M50 128v15M170 128v15M176 128v15"
          stroke="#c9b18a"
          stroke-width="2.5"
        />
        {/* body: a stuffed sack */}
        <path
          d={DUMMY_BODY}
          fill="#b39a72"
          stroke="#2a2018"
          stroke-width="2.5"
          stroke-linejoin="round"
        />
        <path
          d="M74 132 Q64 180 76 240M146 132 Q156 180 144 240"
          fill="none"
          stroke="#8f7954"
          stroke-width="2"
          stroke-dasharray="5 5"
        />
        <path
          d="M66 226 Q110 240 154 226"
          fill="none"
          stroke="#e8d9b8"
          stroke-width="4"
          stroke-linecap="round"
        />
        {/* the target on the chest */}
        <circle
          cx="110"
          cy="186"
          r="27"
          fill="#d8c8a4"
          stroke="#2a2018"
          stroke-width="2"
        />
        <circle
          cx="110"
          cy="186"
          r="18"
          fill="none"
          stroke="#7a2e22"
          stroke-width="5"
        />
        <circle cx="110" cy="186" r="6" fill="#7a2e22" />
        {/* neck rope and head */}
        <path
          d="M92 108 Q110 116 128 108"
          fill="none"
          stroke="#e8d9b8"
          stroke-width="5"
          stroke-linecap="round"
        />
        <path
          d={DUMMY_HEAD}
          fill="#c2aa80"
          stroke="#2a2018"
          stroke-width="2.5"
          stroke-linejoin="round"
        />
        <path
          d="M110 36 Q104 70 110 106"
          fill="none"
          stroke="#8f7954"
          stroke-width="2"
          stroke-dasharray="5 5"
        />
        <path
          d="M90 62l10 10M100 62l-10 10M120 62l10 10M130 62l-10 10"
          stroke="#2a2018"
          stroke-width="3"
          stroke-linecap="round"
        />
        <path
          d="M96 90h28"
          stroke="#2a2018"
          stroke-width="3"
          stroke-linecap="round"
          stroke-dasharray="3 5"
        />
        {/* the flash of a hit: the same shapes in the colour of the hit */}
        <path
          d={DUMMY_BODY}
          style={{
            fill: "var(--rt-flash, #fff)",
            opacity: "var(--rt-flash-body, 0)",
          }}
        />
        <path
          d={DUMMY_HEAD}
          style={{
            fill: "var(--rt-flash, #fff)",
            opacity: "var(--rt-flash-head, 0)",
          }}
        />
      </svg>
    );
  },
);
