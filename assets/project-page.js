import "./confirmation-dialog.js";
import { initProjectWorkspace } from "./project-workspace.js";
import { hasManufacturingDraft } from "./manufacturing/session.js";
const currentProject = initProjectWorkspace();

// Website settings can change in a second tab. Never replace an active
// editor to redraw the catalog, BOM, or part page.
window.addEventListener("feature-visibility-changed", () => {
  if (
    !document.querySelector(
      "[data-project-catalog], .project-main, .project-part-page",
    )
  )
    return;
  const { client, dialog, notify, refresh } = currentProject();
  if (
    dialog.open ||
    client.hasPendingChanges ||
    hasManufacturingDraft(client) ||
    document.querySelector(
      "dialog[open], [data-unsaved-page-edit], .change-body form, [data-project-content] .project-editor-form",
    )
  ) {
    notify("Website features changed. Finish your edits and reload this page.");
    return;
  }
  void refresh();
});
