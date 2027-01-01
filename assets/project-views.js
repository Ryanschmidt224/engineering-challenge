export { partTabs } from "./part-tabs.js";
import { loadOrganization } from "./part-organization.js";
// The directory loads these views together when opening or creating a project.
export { developmentPages, renderDevelopment } from "./project-development.js";
export { libraryReference, savedItemPanel } from "./project-library-panel.js";
export { partVariants } from "./part-variants.js";
export {
  attentionEntryControl,
  attentionSummary,
  flagField,
  mountAttentionSummary,
  revealProjectAttention,
} from "./project-attention.js";
export { buildTestLogSection } from "./project-build-test-log.js";
export { codePartSections } from "./project-code-part.js";
export { manufacturingSection } from "./manufacturing/index.js";
export { initPartPageMode, readControl } from "./part-page-mode.js";
export { projectHome } from "./project-home.js";
export { hasManufacturerFields } from "./project-sourcing.js";
export { directoryHref, standaloneSource } from "./part-links.js";
export { unplacedContext } from "./part-context.js";
export { systemLabel, itemTypeLabel } from "./system-labels.js";
export { projectCadLinks } from "./project-cad-links.js";
export { projectStatusChoices } from "./project-item-model.js";
export { summaryAssembly } from "./project-root-view.js";
export { containerName } from "./project-presentation.js";
export { projectSettings } from "./project-settings-editor.js";
export { initSplitPanes } from "./split-panes.js";
export {
  buildFor,
  editItem,
  duplicatePart,
  editRecord,
} from "./project-editors.js";
export { workInstructions as instructionView } from "./instructions/index.js";
export {
  information,
  configurationView,
  recordVersionView,
} from "./project-information.js";
export { createHistoryView, latestHistory } from "./project-history-view.js";
export { draftIdentity } from "./part-release-status.js";
export { showRelease } from "./part-release-view.js";
export { appendReleaseHistory } from "./part-releases.js";
export { appendPartChanges } from "./change-part.js";
export { partRevisions, revisionsHistory } from "./project-part-history.js";
export {
  archivePlacement,
  renderProjectTree,
  updateTreeStatusMark,
} from "./project-tree-view.js";
export { projectTree } from "./project-tree-model.js";
export { renderProjectBOM } from "./project-bom-view.js";
export { partPicture, photosFor, projectPicture } from "./project-media.js";
export {
  workshopPartEditor,
  workshopSourceView,
} from "./project-workshop-editor.js";
export { projectSummary } from "./project-summary.js";
export { downloadProjectHTML } from "./project-html-export.js";

export { partSections } from "./part-components.js";

export { showMove, showOriginal } from "./part-transfer.js";

// Mount before the editor creates inputs or previews. Reparenting them
// after a slow import could drop focus or restart a document preview.
export async function mountPartNavigation(ctx, main, url) {
  const layout = document.createElement("div");
  layout.id = "parts-directory";
  main.id = "parts-results";
  main.replaceWith(layout);
  layout.append(main);
  try {
    const sidebar = await import("./part-sidebar.js");
    if (main.isConnected)
      sidebar.mountPartNavigation(ctx, main, url, loadOrganization);
  } catch {
    if (main.isConnected)
      ctx.notify(
        "Part views could not load. Use All parts to return to Parts.",
      );
  }
}
