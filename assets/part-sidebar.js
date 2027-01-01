import { loadPersonalLists } from "./personal-lists.js";
import { requestResult } from "./request-result.js";
import { websiteSettings } from "./website-settings-client.js";
import { hasManufacturingDraft } from "./manufacturing/session.js";
import {
  collectionOwners,
  createPartsNavigation,
  indexedParts,
} from "./parts-navigation.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";

// The part editor can be replaced after a save. Keep the user's choice of
// width for that page without retaining the old part or its event handlers.
const narrow = matchMedia("(max-width: 62.5rem)");
let expanded = !narrow.matches;
narrow.onchange = () => {
  expanded = !narrow.matches;
  const toggle = document.getElementById("parts-browse");
  if (toggle && expanded !== (toggle.getAttribute("aria-expanded") === "true"))
    toggle.click();
};

export function mountPartNavigation(ctx, main, url, loadOrganization) {
  const rail = node("nav");
  rail.id = "parts-rail";
  rail.setAttribute("aria-label", "Part views");
  main.before(rail);
  const toggle = button("", () => reveal(!expanded), { small: true });
  toggle.id = "parts-browse";
  toggle.setAttribute("aria-controls", rail.id);
  ctx.pageActions.prepend(toggle);
  let loading = false;
  function reveal(open) {
    expanded = open;
    rail.hidden = !open;
    toggle.textContent = open ? "Hide views" : "Browse parts";
    toggle.setAttribute("aria-expanded", String(open));
    // A closed sidebar on a phone costs no extra directory requests.
    if (!open || loading) return;
    loading = true;
    rail.replaceChildren(node("span", "Loading parts…", "muted"));
    mountSidebar(ctx, rail, main, url, loadOrganization);
  }
  reveal(expanded);
}

function mountSidebar(ctx, rail, main, url, loadOrganization) {
  // Only the directory category belongs to a new shortcut. The existing
  // All parts link still takes the user back to the exact filtered table.
  const category = new URLSearchParams(url.searchParams.get("list") || "").get(
    "category",
  );
  const navigation = createPartsNavigation({
    rail,
    choose(id) {
      if (canLeave())
        location.assign(
          id === "all"
            ? "/items.html"
            : "/items.html?" + new URLSearchParams({ category: id }),
        );
    },
    open(kind) {
      if (canLeave()) location.assign("/items.html?collections=" + kind);
    },
    onProfile: () => load(true),
  });
  function canLeave() {
    if (
      ctx.client.hasPendingChanges ||
      hasManufacturingDraft(ctx.client) ||
      main.querySelector(
        "[data-unsaved-page-edit], .change-body form, .project-editor-form",
      )
    ) {
      ctx.notify("Save or cancel your part changes before leaving this page.");
      return false;
    }
    return true;
  }
  rail.addEventListener("click", (event) => {
    if (
      event.target.closest("a") &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !canLeave()
    )
      event.preventDefault();
  });

  let directory,
    personal,
    data,
    saved,
    token = 0;
  function paint() {
    if (!directory || !rail.isConnected) return;
    const { items, projects, partsOnly, visibility } = directory;
    const index = indexedParts(items, projects, data, personal);
    const options = {
      personal,
      data,
      partsOnly,
      readOnly: ctx.client.state?.editing?.engineering === false,
      ...visibility,
      people: websiteSettings().ownerPeople,
    };
    const active = index.sets.has(category) ? category : "all";
    navigation.paint(options, index, collectionOwners(options), active);
  }
  // A membership saved in the editor can finish before a sidebar read.
  // Never let the earlier response replace the newly saved counts.
  main.addEventListener("part-memberships-saved", ({ detail }) => {
    saved = data = detail;
    if (personal) paint();
  });
  async function load(profileOnly = false) {
    const sequence = ++token;
    rail.setAttribute("aria-busy", "true");
    try {
      const [next, groups, profile] = await Promise.all([
        directory ||
          requestResult(
            "/api/project-engine/library?navigation=1",
            { cache: "no-store", signal: AbortSignal.timeout(12000) },
            {
              valid: (value) =>
                Array.isArray(value?.items) && Array.isArray(value.projects),
            },
          ),
        data || loadOrganization(),
        loadPersonalLists(),
      ]);
      if (sequence !== token || !rail.isConnected) return;
      data = saved || groups;
      if (data.account && profile.account !== data.account)
        throw Error("Sign-in changed.");
      directory = next;
      personal = profile;
      if (profileOnly) navigation.resetFilters();
      paint();
      if (profileOnly)
        rail
          .querySelector(".list-profile select")
          ?.focus({ preventScroll: true });
    } catch {
      if (sequence !== token || !rail.isConnected) return;
      rail.replaceChildren(
        node("p", "Part views unavailable.", "muted"),
        button("Retry loading views", () => load()),
      );
    } finally {
      if (sequence === token) rail.removeAttribute("aria-busy");
    }
  }
  void load();
}
