import { node } from "./workshop-ui.js";
import { homePreference } from "./project-home-model.js";
import { projectHomeOverview } from "./project-home-overview.js";
import { projectHomeStatus } from "./project-home-status.js";
import { initPartPageMode } from "./part-page-mode.js";
import { attentionSummary } from "./project-attention.js";
const preference = homePreference();
export async function projectHome(ctx, main, pageActions, renderDetails) {
  const toolbar = node("div", "", "project-home-toolbar"),
    heading = node("h2"),
    tabs = node("div", "", "project-home-switch"),
    panels = node("div"),
    loaded = new Map(),
    buttons = new Map();
  toolbar.dataset.projectHome = "";
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "Project page view");
  let editPage;
  const headingRow = node("div", "", "project-field-with-flag");
  const attention = attentionSummary(ctx, "Project details");
  headingRow.append(heading);
  if (attention) headingRow.append(attention);
  toolbar.append(headingRow, tabs);
  main.append(toolbar, panels);
  const show = async (mode, remember = false) => {
    if (remember) {
      preference.write(mode);
      const url = new URL(location.href);
      url.searchParams.set("home", mode);
      history.replaceState(null, "", url);
    }
    heading.textContent = "Project " + mode;
    if (attention) attention.hidden = mode !== "details";
    for (const [name, button] of buttons)
      button.setAttribute("aria-pressed", String(name === mode));
    for (const [name, panel] of loaded) panel.hidden = name !== mode;
    if (editPage) editPage.hidden = mode !== "details";
    if (loaded.has(mode)) return;
    const panel = node("section", "", "project-home-panel");
    panel.dataset.homeView = mode;
    panel.setAttribute("aria-label", "Project " + mode);
    loaded.set(mode, panel);
    panels.append(panel);
    if (mode === "details") {
      await renderDetails(panel);
      if (!panel.isConnected) return;
      editPage = initPartPageMode(panel, pageActions, ctx, { explicit: true });
      editPage.hidden = panel.hidden;
    } else
      panel.append(
        mode === "overview" ? projectHomeOverview(ctx) : projectHomeStatus(ctx),
      );
  };
  for (const [mode, label] of [
    ["details", "Details"],
    ["overview", "Overview"],
    ["status", "Status"],
  ]) {
    const button = window.BSUI.button(label, () => void show(mode, true));
    buttons.set(mode, button);
    tabs.append(button);
  }
  await show(preference.read(new URL(location.href)));
}
