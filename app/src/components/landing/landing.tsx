/**
 * The landing page ("/", "/de/"): what the tools are, and the ways into them. It is static text:
 * no game data, no calculator code and no request for the data snapshot (the game version of the
 * built-in data is a constant of the build, lib/snapshot-info.ts). Texts: asset "home".
 */
import { component$, type JSXOutput } from "@builder.io/qwik";
import { cn } from "@qwik-ui/utils";
import {
  LuActivity,
  LuArrowRight,
  LuBookOpen,
  LuBot,
  LuCalculator,
  LuCrosshair,
  LuDatabase,
  LuExternalLink,
  LuFileText,
  LuFlaskConical,
  LuFolderOpen,
  LuGitCompare,
  LuHardDrive,
  LuLayoutGrid,
  LuPlayCircle,
  LuSearch,
  LuTable2,
  LuWand2,
} from "@qwikest/icons/lucide";
import { inlineTranslate, useFormatDate, useSpeakLocale } from "qwik-speak";
import { SITE_SNAPSHOT } from "../../lib/snapshot-info";
import { CHECKS_URL, REPO_URL, routes } from "../../site-routes";
import { buttonVariants } from "../ui";

const CARD =
  "bg-card hover:border-primary/60 group flex flex-col gap-3 rounded-lg border p-5 transition-colors";
const CARD_ICON =
  "bg-primary/15 text-primary flex size-9 shrink-0 items-center justify-center rounded-full";
const CARD_MORE =
  "text-primary mt-auto flex items-center gap-1.5 pt-1 text-sm font-medium";
const EXT_LINK =
  "text-primary inline-flex items-center gap-1 underline-offset-2 hover:underline";

/**
 * A drawing in the style of the result panel (DPS over time, damage by source): decoration only,
 * no numbers.
 */
const Teaser = () => (
  <svg
    viewBox="0 0 416 272"
    class="h-auto w-full"
    aria-hidden="true"
    data-home-teaser
  >
    <defs>
      <linearGradient id="home-teaser-fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--primary)" stop-opacity="0.28" />
        <stop offset="1" stop-color="var(--primary)" stop-opacity="0" />
      </linearGradient>
    </defs>
    <rect
      x="0.5"
      y="0.5"
      width="415"
      height="271"
      rx="8"
      fill="var(--card)"
      stroke="var(--border)"
    />
    {/* header row of the panel */}
    <rect x="20" y="20" width="96" height="8" rx="4" fill="var(--muted)" />
    <rect x="300" y="14" width="96" height="20" rx="4" fill="var(--primary)" />
    <rect
      x="316"
      y="21"
      width="64"
      height="6"
      rx="3"
      fill="var(--background)"
      opacity="0.55"
    />
    {/* chart: grid, area, line, two reloads */}
    {[60, 92, 124, 156].map((y) => (
      <line
        key={y}
        x1="20"
        x2="396"
        y1={y}
        y2={y}
        stroke="var(--border)"
        stroke-width="1"
      />
    ))}
    {[150, 282].map((x) => (
      <rect
        key={x}
        x={x}
        y="52"
        width="22"
        height="104"
        fill="var(--muted)"
        opacity="0.45"
      />
    ))}
    <path
      d="M20 156 L20 132 L44 96 L70 78 L98 70 L124 66 L150 64 L172 118 L196 82 L224 68 L254 62 L282 60 L304 116 L330 80 L360 66 L396 60 L396 156 Z"
      fill="url(#home-teaser-fill)"
    />
    <path
      d="M20 132 L44 96 L70 78 L98 70 L124 66 L150 64 L172 118 L196 82 L224 68 L254 62 L282 60 L304 116 L330 80 L360 66 L396 60"
      fill="none"
      stroke="var(--primary)"
      stroke-width="2"
      stroke-linejoin="round"
    />
    {/* damage by source: one bar, then rows */}
    <rect x="20" y="176" width="188" height="10" rx="2" fill="var(--primary)" />
    <rect
      x="210"
      y="176"
      width="104"
      height="10"
      rx="2"
      fill="var(--primary)"
      opacity="0.55"
    />
    <rect
      x="316"
      y="176"
      width="52"
      height="10"
      rx="2"
      fill="var(--primary)"
      opacity="0.28"
    />
    <rect x="370" y="176" width="26" height="10" rx="2" fill="var(--input)" />
    {[
      [206, 132, 56],
      [226, 96, 44],
      [246, 116, 32],
    ].map(([y, name, value]) => (
      <g key={y}>
        <rect
          x="20"
          y={y}
          width={name}
          height="7"
          rx="3.5"
          fill="var(--muted)"
        />
        <rect
          x={396 - value}
          y={y}
          width={value}
          height="7"
          rx="3.5"
          fill="var(--input)"
        />
      </g>
    ))}
  </svg>
);

interface Part {
  id: string;
  icon: JSXOutput;
  title: string;
  text: string;
}

/** The parts of a tool on its card: icon, name, one sentence. */
const Parts = (props: { items: Part[] }) => (
  <ul class="flex flex-col gap-2.5">
    {props.items.map((p) => (
      <li key={p.id} class="flex gap-2.5" data-home-part={p.id}>
        <span class="text-primary mt-0.5 shrink-0">{p.icon}</span>
        <span class="flex flex-col">
          <span class="text-sm font-medium">{p.title}</span>
          <span class="text-muted-foreground text-xs text-pretty">
            {p.text}
          </span>
        </span>
      </li>
    ))}
  </ul>
);

export const Landing = component$(() => {
  const t = inlineTranslate();
  const fd = useFormatDate();
  const locale = useSpeakLocale();
  const calcPath = routes.calculator(locale.lang);
  const kbPath = routes.kb(locale.lang);
  const dataPath = routes.data(locale.lang);
  const svn = SITE_SNAPSHOT ? String(SITE_SNAPSHOT.svn) : "";
  const date = SITE_SNAPSHOT?.createdAt
    ? fd(SITE_SNAPSHOT.createdAt, { dateStyle: "medium", timeZone: "UTC" })
    : "";

  const calcParts: Part[] = [
    {
      id: "simulation",
      icon: <LuActivity class="size-4" />,
      title: t("home.calc.simulation@@Combat simulation"),
      text: t(
        "home.calc.simulationText@@A fight shot by shot with the game's own effect logic: DPS over time and the damage by source.",
      ),
    },
    {
      id: "optimizer",
      icon: <LuWand2 class="size-4" />,
      title: t("home.calc.optimizer@@Build optimizer"),
      text: t(
        "home.calc.optimizerText@@Finds the best mods and armor parts for your weapon, rated by the simulation.",
      ),
    },
    {
      id: "replay",
      icon: <LuPlayCircle class="size-4" />,
      title: t("home.calc.replay@@Replay"),
      text: t(
        "home.calc.replayText@@Plays the simulated fight in real time: damage numbers, buffs and an event log.",
      ),
    },
    {
      id: "enemies",
      icon: <LuCrosshair class="size-4" />,
      title: t("home.calc.enemies@@Enemies"),
      text: t(
        "home.calc.enemiesText@@The enemies of the game as the target: HP, body parts, immunity phases and the time to kill.",
      ),
    },
  ];

  const kbParts: Part[] = [
    {
      id: "pages",
      icon: <LuLayoutGrid class="size-4" />,
      title: t("home.kb.pages@@A page for everything"),
      text: t(
        "home.kb.pagesText@@Every weapon, mod, armor part, set, buff, item and enemy, with its values and game texts.",
      ),
    },
    {
      id: "articles",
      icon: <LuFileText class="size-4" />,
      title: t("home.kb.articles@@Articles"),
      text: t(
        "home.kb.articlesText@@The mechanics explained. Their values and quotes come from the game data too, so they follow the game.",
      ),
    },
    {
      id: "search",
      icon: <LuSearch class="size-4" />,
      title: t("home.kb.search@@Search"),
      text: t(
        "home.kb.searchText@@One search over all names and articles, and lists with filters for each kind.",
      ),
    },
  ];
  const dataParts: Part[] = [
    {
      id: "folder",
      icon: <LuFolderOpen class="size-4" />,
      title: t("home.data.folder@@Your own game folder"),
      text: t(
        "home.data.folderText@@Choose the folder of your installation: the app reads the game files in your browser. Nothing is uploaded.",
      ),
    },
    {
      id: "builtin",
      icon: <LuHardDrive class="size-4" />,
      title: t("home.data.builtin@@Built-in data to start with"),
      text: t(
        "home.data.builtinText@@Until you read your own data, the site uses a built-in copy of the game data; the newer game version wins.",
      ),
    },
    {
      id: "tables",
      icon: <LuTable2 class="size-4" />,
      title: t("home.data.tables@@Table browser"),
      text: t(
        "home.data.tablesText@@Look into the tables of the game, the source of every number of the tools.",
      ),
    },
    {
      id: "changes",
      icon: <LuGitCompare class="size-4" />,
      title: t("home.data.changes@@Changes of a game update"),
      text: t(
        "home.data.changesText@@Which values and game texts differ between two versions of the data.",
      ),
    },
  ];

  return (
    <div
      class="mx-auto flex w-full max-w-[76rem] flex-col gap-8 py-6"
      data-home
    >
      <section class="grid grid-cols-[minmax(0,1fr)_24rem] items-center gap-12 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div class="flex flex-col items-start gap-4">
          <p class="text-primary text-xs font-semibold tracking-widest uppercase">
            {t("home.eyebrow@@Unofficial fan project for Once Human")}
          </p>
          <h1 class="text-4xl leading-tight font-semibold tracking-tight text-balance">
            {t("home.title@@Tools for Once Human, built on the real game data")}
          </h1>
          <p class="text-muted-foreground max-w-2xl text-base text-pretty">
            {t(
              "home.lead@@A damage calculator with a combat simulation, a knowledge base and a browser for the game tables. The numbers come from the game files, not from lists made by hand: after a game update, read your game folder again and the tools are current.",
            )}
          </p>
          <div class="mt-1 flex items-center gap-3">
            {/* a plain link, not <Link>: a visible <Link> loads the code of its page at once */}
            <a
              href={calcPath}
              class={cn(buttonVariants({ look: "primary" }), "h-11 gap-2 px-5")}
              data-home-cta="calculator"
            >
              <LuCalculator class="size-4" />
              {t("home.toCalculator@@Open the calculator")}
            </a>
            <a
              href={kbPath}
              class={cn(buttonVariants({ look: "outline" }), "h-11 gap-2 px-5")}
              data-home-cta="kb"
            >
              <LuBookOpen class="size-4" />
              {t("home.toKb@@Open the knowledge base")}
            </a>
          </div>
          <p class="text-muted-foreground text-xs">
            {t(
              "home.facts@@Runs in the browser on a desktop PC (Chrome, Edge, Firefox). No account; nothing is uploaded.",
            )}
          </p>
          <ul class="flex flex-wrap items-center gap-2 text-xs">
            <li>
              <a
                href="#early-version"
                class="hover:text-foreground flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-amber-200"
              >
                <LuFlaskConical class="size-3.5" />
                {t("home.early.title@@Early version")}
              </a>
            </li>
            <li>
              <a
                href="#made-with-ai"
                class="text-muted-foreground hover:text-foreground flex items-center gap-1.5 rounded-full border px-2.5 py-1"
              >
                <LuBot class="size-3.5" />
                {t("home.ai.title@@Made with AI")}
              </a>
            </li>
          </ul>
        </div>
        <Teaser />
      </section>

      <section
        class="grid grid-cols-3 gap-4"
        aria-label={t("home.tools@@Tools")}
      >
        <a href={calcPath} class={CARD} data-home-card="calculator">
          <span class="flex items-center gap-3">
            <span class={CARD_ICON}>
              <LuCalculator class="size-4.5" />
            </span>
            <h2 class="text-base font-semibold tracking-tight">
              {t("home.calc.title@@Damage calculator")}
            </h2>
          </span>
          <p class="text-muted-foreground text-sm text-pretty">
            {t(
              "home.calc.text@@Put a build together (weapons, mods, armor, cradle, food, combat deviation) and see what it does in a fight.",
            )}
          </p>
          <Parts items={calcParts} />
          <span class={CARD_MORE}>
            {t("home.toCalculator@@Open the calculator")}
            <LuArrowRight class="size-4 transition-transform group-hover:translate-x-0.5" />
          </span>
        </a>

        <a href={kbPath} class={CARD} data-home-card="kb">
          <span class="flex items-center gap-3">
            <span class={CARD_ICON}>
              <LuBookOpen class="size-4.5" />
            </span>
            <h2 class="text-base font-semibold tracking-tight">
              {t("home.kb.title@@Knowledge base")}
            </h2>
          </span>
          <p class="text-muted-foreground text-sm text-pretty">
            {t(
              "home.kb.text@@The reference for the game's items and mechanics, made in your browser from the game data.",
            )}
          </p>
          <Parts items={kbParts} />
          <span class={CARD_MORE}>
            {t("home.toKb@@Open the knowledge base")}
            <LuArrowRight class="size-4 transition-transform group-hover:translate-x-0.5" />
          </span>
        </a>

        <a href={dataPath} class={CARD} data-home-card="data">
          <span class="flex items-center gap-3">
            <span class={CARD_ICON}>
              <LuDatabase class="size-4.5" />
            </span>
            <h2 class="text-base font-semibold tracking-tight">
              {t("home.data.title@@Game data")}
            </h2>
          </span>
          <p class="text-muted-foreground text-sm text-pretty">
            {t(
              "home.data.text@@The tools work with the data of the game itself. This page reads it, shows it and keeps its versions.",
            )}
          </p>
          <Parts items={dataParts} />
          {svn && (
            <p
              class="bg-background text-muted-foreground rounded-md border px-3 py-2 text-xs"
              data-home-snapshot={svn}
            >
              {date
                ? t(
                    "home.data.version@@Built-in game data: game version {{svn}} ({{date}}).",
                    { svn: svn, date: date },
                  )
                : t(
                    "home.data.versionNoDate@@Built-in game data: game version {{svn}}.",
                    { svn: svn },
                  )}
            </p>
          )}
          <span class={CARD_MORE}>
            {t("home.toData@@Read your game data")}
            <LuArrowRight class="size-4 transition-transform group-hover:translate-x-0.5" />
          </span>
        </a>
      </section>

      <section
        class="grid grid-cols-2 gap-4"
        aria-label={t("home.notes@@Good to know")}
      >
        <div
          id="early-version"
          class="flex scroll-mt-4 gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4"
          data-home-note="early"
        >
          <LuFlaskConical class="mt-0.5 size-4 shrink-0 text-amber-300" />
          <div class="flex flex-col gap-1">
            <h2 class="text-sm font-semibold">
              {t("home.early.title@@Early version")}
            </h2>
            <p class="text-muted-foreground text-sm text-pretty">
              {t(
                "home.early.text@@The tools do not cover the whole game yet. Some effects are only shown as text or rest on assumptions, and some numbers were never checked in the game. Treat the results as a guide, not as the truth.",
              )}
            </p>
            <a
              href={CHECKS_URL}
              target="_blank"
              rel="noopener noreferrer"
              class={cn(EXT_LINK, "text-xs")}
            >
              {t("home.early.checks@@Numbers that only the game can confirm")}
              <LuExternalLink class="size-3" />
            </a>
          </div>
        </div>
        <div
          id="made-with-ai"
          class="bg-card flex scroll-mt-4 gap-3 rounded-lg border p-4"
          data-home-note="ai"
        >
          <LuBot class="text-muted-foreground mt-0.5 size-4 shrink-0" />
          <div class="flex flex-col gap-1">
            <h2 class="text-sm font-semibold">
              {t("home.ai.title@@Made with AI")}
            </h2>
            <p class="text-muted-foreground text-sm text-pretty">
              {t(
                "home.ai.text@@Most of the code, the documentation and the knowledge base texts were written with AI assistants, guided and tested by a human. Expect mistakes; reports are welcome.",
              )}
            </p>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              class={cn(EXT_LINK, "text-xs")}
            >
              {t("home.ai.repo@@Source code and reports on GitHub")}
              <LuExternalLink class="size-3" />
            </a>
          </div>
        </div>
      </section>
    </div>
  );
});
