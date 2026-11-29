import { initSiteHeader } from "./site-header.js";
import { initSplitPanes } from "./split-panes.js";
initSiteHeader();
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
