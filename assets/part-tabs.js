import { recordTabs } from "./record-tabs.js";
import { node } from "./workshop-ui.js";

const names = {
  details: "Part details",
  components: "Components",
  manufacturing: "Manufacturing",
  "work-instructions": "Assembly instructions",
  "collections-stock": "Collections",
  "item-build-test-log": "Build & test log",
  "engineering-file": "CAD files",
  "revisions-history": "Revisions & history",
};

export function partTabs(main) {
  const details = main.querySelector(".project-part-details");
  if (!details || !main.isConnected) return;
  const tabs = node("div", "", "record-pages");
  const sections = [];
  for (const [key, title] of Object.entries(names)) {
    const disclosure =
      key === "details"
        ? details
        : main.querySelector('[data-section="' + key + '"]');
    if (!disclosure) continue;
    const instructions = disclosure.closest(".wi-workspace");
    const panel = node("div");
    panel.append(instructions || disclosure);
    // Configurations describe occurrences in this tree. The catalog source
    // belongs with the identity, even if the part has no manufacturing view.
    const extra =
      key === "components"
        ? "assembly-configurations"
        : key === "details"
          ? "workshop-source"
          : null;
    const nested =
      extra && main.querySelector('[data-section="' + extra + '"]');
    if (nested) panel.append(nested);
    const current = () =>
      instructions?.querySelector('[data-section="work-instructions"]') ||
      disclosure;
    sections.push({
      key,
      title,
      panel,
      attention: !!disclosure.querySelector(
        ":scope > summary .ui-section__aside .project-attention-flag",
      ),
      setOpen(open) {
        const section = current();
        if (section.open !== open) section.open = open;
      },
    });
    // Attention links, revision links and task handoffs already reveal
    // native disclosures. Keep those entry points and lazy loaders working.
    const observe = new MutationObserver(() => {
      if (current().open) show(key);
      else if (!panel.hidden) current().open = true;
    });
    function bind() {
      observe.disconnect();
      const section = current();
      section.classList.add("record-section");
      observe.observe(section, { attributes: true, attributeFilter: ["open"] });
    }
    bind();
    if (instructions) {
      // Changing checklist mode replaces its disclosure inside the host.
      new MutationObserver(() => {
        bind();
        if (current().open) show(key);
        else if (!panel.hidden) current().open = true;
      }).observe(instructions, { childList: true });
    }
  }
  main.append(tabs);
  const params = new URLSearchParams(location.search);
  const opened = (key) =>
    sections.find((s) => s.key === key)?.panel.querySelector("details")?.open;
  const initial =
    params.get("partTab") ||
    ["revisions-history", "manufacturing", "details", "components"].find(
      opened,
    );
  const show = recordTabs(tabs, "Part sections", sections, initial, (key) => {
    if (!tabs.isConnected) return;
    const url = new URL(location.href);
    url.searchParams.set("partTab", key);
    history.replaceState(history.state, "", url);
  });
}
