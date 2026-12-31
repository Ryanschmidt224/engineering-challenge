import { initSiteHeader } from "./site-header.js";
import { initSplitPanes } from "./split-panes.js";
initSiteHeader();
// Keep the standalone Part library route and assembly return links intact.
if (new URLSearchParams(location.search).get("from") === "parts") {
  const wrapper = document.createElement("div");
  wrapper.className = "ui-page";
  const tabs = document.createElement("nav");
  wrapper.append(tabs);
  document.querySelector(".workshop-heading").before(wrapper);
  void import("./parts-page-tabs.js").then(({ mountPageTabs }) =>
    mountPageTabs(tabs, "catalog"),
  );
}
initSplitPanes(document.querySelector(".workshop-layout"), {
  key: "workshop",
  panes: [
    {
      key: "categories",
      name: "categories",
      selector: ".category-panel",
      wideOnly: true,
    },
    { key: "families", name: "families", selector: ".family-panel" },
  ],
});
