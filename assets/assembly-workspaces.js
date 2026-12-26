import { button } from "./ui.js";
import { beginActivity } from "./activity-feedback.js";
import { loadWebsiteSettings } from "./website-settings-client.js";
import { node } from "./workshop-ui.js";
import { projectCatalog } from "./project-catalog.js";
import { loadDirectoryLayout } from "./directory-layout.js";
export async function mountWorkspaces({
  ctx,
  loadViews,
  notify,
  content,
  heading,
  pageActions,
  client,
  openSettings,
  stale,
}) {
  const view = new URLSearchParams(location.search).get("view");
  if (view === "move-parts" || view === "originals") {
    const { showMove } = await import("./project-views.js");
    if (!stale()) return showMove({ content, heading, pageActions, stale });
    return;
  }
  const create = button(
    "New workspace",
    async () => {
      create.disabled = true;
      const finish = beginActivity(create, "Opening workspace editor…");
      try {
        await loadViews();
        if (!stale()) openSettings();
      } catch (error) {
        if (!stale())
          notify(
            error.message,
            button("Reload page", () => location.reload()),
          );
      } finally {
        finish();
        create.disabled = false;
      }
    },
    { variant: "primary" },
  );
  heading.textContent = "Assembly workspaces";
  const parts = node("a", "All parts", "ui-button");
  parts.href = "/items.html";
  pageActions.replaceChildren(parts);
  const area = node("div", "", "project-stack");
  content.replaceChildren(area);
  const loading = node("div", "", "ui-directory-toolbar");
  create.disabled = true;
  loading.append(create, node("p", "Loading workspaces…", "muted"));
  area.append(loading);
  const [{ projects, partsOnly }, , layout] = await Promise.all([
    client.request(""),
    loadWebsiteSettings(),
    loadDirectoryLayout("projects"),
  ]);
  if (stale()) return;
  if (partsOnly) {
    location.replace("/items.html");
    return;
  }
  create.disabled = false;
  area.replaceChildren(projectCatalog(ctx(), projects, create, layout));
}
