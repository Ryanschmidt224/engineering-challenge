import { dataTable } from "./data-table.js";
import { projectLabel } from "./project-identity.js";
import { revisionLetter } from "./project-presentation.js";
import { node } from "./workshop-ui.js";

// Hide choices already ruled out by this project's loaded records. The
// command checks again, including dependencies held outside this project.
function canLinkHere(state, itemId) {
  const item = state.items.find((row) => row.id === itemId);
  const local = (row) => row.item_id === itemId;
  return (
    item &&
    !item.fields.manufacturing &&
    !item.fields.cad_links?.length &&
    !item.fields.code &&
    state.occurrences.filter(local).length === 1 &&
    !state.selections.some((row) => row.id === itemId) &&
    !state.steps.some(local) &&
    !state.file_links.some((row) => local(row) && row.active) &&
    !state.media.some((row) => local(row) && row.active && row.role !== "photo")
  );
}

function matches(state) {
  const parts = (state.libraryItems || []).filter(
    (item) =>
      item.numberConflict &&
      item.kind === "part" &&
      item.occurrenceId &&
      !item.is_assembly &&
      !item.is_tool &&
      !item.variant &&
      !item.standalone &&
      !item.archived,
  );
  const pairs = [];
  for (const local of parts) {
    if (
      local.release ||
      local.projectId !== state.project.id ||
      local.uses.length !== 1 ||
      local.uses[0].projectId !== state.project.id ||
      !canLinkHere(state, local.itemId)
    )
      continue;
    for (const source of parts)
      if (
        source.projectId !== local.projectId &&
        source.part_number === local.part_number
      )
        pairs.push({ local, source });
  }
  return pairs;
}

function describe(item) {
  const project = projectLabel({
    project_number: item.sourceProjectNumber,
    name: item.sourceProjectName,
  });
  return [
    project,
    item.release?.name || item.name,
    item.release
      ? "Released " + revisionLetter(item.release.level)
      : "Rev " + revisionLetter(item.revision_level),
  ].join(" · ");
}

export function duplicatePartSection(ctx, clean, onSaved) {
  const state = ctx.client.state;
  const pairs = matches(state);
  if (!pairs.length) return null;
  const { id, revision } = state.project;
  const title = "Duplicate part numbers";
  const section = window.BSUI.section({
    title,
    role: "duplicate-parts",
    open: true,
  });
  const table = dataTable(title, [
    "Part number",
    "This project",
    "Original to use",
    "Action",
  ]);
  const status = node("p", "", "error");
  status.setAttribute("role", "alert");
  const controls = [];
  for (const { local, source } of pairs) {
    const button = window.BSUI.button(
      "Use original",
      () => link(local, source),
      { small: true },
    );
    controls.push(button);
    table.append([
      local.part_number,
      describe(local),
      describe(source),
      button,
    ]);
  }
  section.body.append(
    node(
      "p",
      "Link only identical parts. This project keeps its placement, quantity, photos and history. Later revisions of the original are separate.",
    ),
    table.root,
    status,
  );
  function check() {
    if (!clean()) throw Error("Save or cancel your settings changes first.");
    if (
      ctx.client.state !== state ||
      state.project.revision !== revision ||
      !section.root.isConnected
    )
      throw Error("Reload the project to review its duplicate parts.");
  }
  async function link(local, source) {
    status.textContent = "";
    try {
      check();
      const confirmed = await window.BSConfirmation.open({
        title: "Confirm original part",
        message: `Use ${describe(source)} as the original for ${local.part_number} in place of ${describe(local)}? The local part will use the original’s saved details. Its placement, quantity, photos and history will stay in this project.`,
        confirmLabel: "Link part",
      });
      if (!confirmed) return;
      check();
      for (const button of controls) button.disabled = true;
      await ctx.client.write(
        id,
        "/link-duplicate",
        "POST",
        {
          itemId: local.itemId,
          sourcePartId: source.partId,
          sourceProjectId: source.projectId,
          sourceItemId: source.itemId,
          sourceRevision: source.release?.level || source.revision_level,
          libraryRevision: state.libraryRevision,
        },
        revision,
      );
      onSaved();
      if ((await ctx.refresh()) === false) {
        ctx.notify("Part linked. Reload the project to see the change.");
        return;
      }
      ctx.client.acknowledge(id);
      ctx.notify(local.part_number + " linked to " + describe(source) + ".");
    } catch (error) {
      status.textContent = error.message;
    } finally {
      for (const button of controls) button.disabled = false;
    }
  }
  return section.root;
}
