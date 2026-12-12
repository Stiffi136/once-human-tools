import { component$, Slot } from "@builder.io/qwik";
import { KbSidebar } from "../../../components/kb/kb-home";
import { KbSearch } from "../../../components/kb/kb-search";
import { KbDataBanner } from "../../../components/kb/kb-states";

/** The frame of the knowledge base: navigation on the left, search and data status on top. */
export default component$(() => (
  <div class="grid grid-cols-[12rem_minmax(0,1fr)] items-start gap-5" data-kb>
    <aside class="sticky top-4">
      <KbSidebar />
    </aside>
    <div class="flex min-w-0 flex-col gap-3">
      <div class="flex min-h-8 items-center gap-3">
        <div class="min-w-0 flex-1">
          <KbDataBanner />
        </div>
        <KbSearch />
      </div>
      <Slot />
    </div>
  </div>
));
