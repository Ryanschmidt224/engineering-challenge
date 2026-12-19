import { node } from "./workshop-ui.js";
import { configurationView } from "./project-information.js";
import { revisionLetter } from "./project-presentation.js";
import { readControl } from "./part-page-mode.js";

export function libraryReference(ctx, item) {
  const state = ctx.client.state;
  const pin = state.libraryLinks?.find((link) => link.item_id === item.id);
  const projectId = pin?.source_project_id || ctx.projectId;
  const itemId = pin?.source_item_id || item.id;
  const source = state.libraryItems?.find(
    (row) => row.projectId === projectId && row.itemId === itemId,
  );
  const params = new URLSearchParams({ project: projectId, item: itemId });
  const usage = node("a", "Where used");
  usage.href = "/items.html?" + params;
  const original = node("a", "Open original", "ui-button");
  if (source?.occurrenceId) params.set("occurrence", source.occurrenceId);
  original.href = "/project.html?" + params;
  return { pin, source, usage, original };
}

export function savedItemPanel(ctx, item, ref, controls = null) {
  const panel = node("section", "", "project-part-overview");
  const header = node("div", "", "project-part-header-body");
  const identity = node("div", "", "project-part-identity");
  const version = revisionLetter(item.revision_level || 1);
  const source = ref.source;
  const current = source && revisionLetter(source.revision_level || 1);
  const actions = node("div", "", "ui-actions");
  identity.append(
    node("h2", item.part_number + " · " + item.name, "project-part-title"),
    node(
      "p",
      controls
        ? "This project uses revision " +
            version +
            (current && current !== version
              ? ". The original is now at revision " + current
              : "") +
            ". Open the original for files, instructions and engineering changes."
        : "Archived placement · Revision " +
            version +
            ". You can reuse this item from Items or restore its placement from History.",
      "muted",
    ),
  );
  if (ref.pin) actions.append(ref.original);
  if (!controls)
    actions.append(
      readControl(window.BSUI.button("View archive", ctx.openArchive)),
    );
  actions.append(ref.usage);
  identity.append(actions);
  header.append(identity);
  if (controls) header.append(controls);
  panel.append(header);
  const details = window.BSUI.section({
    title: "Part details",
    role: "details",
    open: true,
  });
  details.body.append(
    configurationView({ snapshot: { item } }, "Saved details", {
      includeBuild: false,
    }),
  );
  return [panel, details.root];
}
