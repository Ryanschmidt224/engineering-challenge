import { itemNameKey, projectLabel } from "./project-identity.js";
import { normalizeOccurrence } from "./project-item-model.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { itemTypeLabel } from "./system-labels.js";
import { actions, field, node } from "./workshop-ui.js";

export function libraryItemSummary(item) {
  const source = projectLabel({
    name: item.sourceProjectName,
    project_number: item.sourceProjectNumber,
  });
  const origin =
    source ||
    item.uses.find((use) => use.projectId === item.projectId)?.projectName;
  return [
    itemTypeLabel(item),
    item.assemblyConfig && "Configuration template",
    item.assemblyBuild &&
      item.assemblyBuild.masterNumber + " · " + item.assemblyBuild.name,
    item.short_name !== item.name && item.short_name,
    item.release
      ? "Released " +
        revisionLetter(item.release.level) +
        " · Draft " +
        revisionLetter(item.revision_level)
      : "Rev " + revisionLetter(item.revision_level || 1),
    item.archived && "Archived",
    origin || (item.standalone ? "Parts" : "Standalone"),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function placementSummary(item, projectId) {
  const local = item.uses.find((use) => use.projectId === projectId);
  const message =
    item.projectId === projectId
      ? "Placements in this assembly share the same part details."
      : local
        ? "This assembly already uses revision " +
          revisionLetter(local.revision_level || 1) +
          ". The new placement will share that version."
        : item.release
          ? "This assembly will use released revision " +
            revisionLetter(item.release.level) +
            " of " +
            item.release.name +
            ". Later releases will not change it."
          : "This assembly will keep its own copy of this revision. Later edits to the original will not update it.";
  return [
    message,
    (item.effectiveAssembly ?? item.is_assembly) &&
      "The subassembly includes its child placements.",
    item.numberConflict &&
      "Another part uses this number. Check the source before reusing it.",
  ]
    .filter(Boolean)
    .join(" ");
}

// A new identity, a confirmed duplicate and a placement yield different writes.
// Only explicit choices can create a second definition or discard draft details.
export async function projectLibraryChoice(
  items,
  name,
  { renaming = false, projectId = null } = {},
) {
  const key = itemNameKey(name);
  const matches = items.filter((item) => itemNameKey(item.name) === key);
  if (!key || !matches.length) return "new";

  return new Promise((resolve) => {
    const prior = document.activeElement,
      dialog = node("dialog"),
      content = node("div"),
      summary = node("p"),
      note = node("p", "", "muted"),
      button = window.BSUI.button;
    let choice = null,
      selected = matches[0];
    const finish = (value) => {
      choice = value;
      dialog.close();
    };
    const cancel = button("Cancel", () => finish(null));
    const footer = actions(
      cancel,
      button(
        renaming ? "Keep same name" : "Create new",
        () => finish("create"),
        {
          variant: renaming ? "primary" : "",
        },
      ),
    );
    content.append(
      node(
        "p",
        "The specific name “" +
          name.trim() +
          "” is already in the part library.",
      ),
    );
    const describe = (item) =>
      item.projectId === null && item.productId
        ? [
            "Catalog",
            item.name,
            item.manufacturer,
            item.mpn && "MPN " + item.mpn,
          ]
            .filter(Boolean)
            .join(" · ")
        : partLabel(item, item.name) + " · " + libraryItemSummary(item);
    if (renaming) {
      summary.textContent = matches.slice(0, 5).map(describe).join("\n");
      if (matches.length > 5)
        summary.textContent += "\nAnd " + (matches.length - 5) + " more.";
      note.textContent =
        "Keeping this name leaves the parts separate. Cancel to change the name.";
    } else {
      const select = (item) => {
        selected = item;
        summary.textContent = describe(item);
        note.textContent = projectId
          ? "Create new saves a separate part. Reuse keeps the existing number and details with your placement settings. " +
            placementSummary(item, projectId)
          : "Reuse opens the existing part. Create new saves a separate part with its own number.";
      };
      if (matches.length > 1)
        content.append(
          field(
            "Part to reuse",
            "0",
            (value) => select(matches[Number(value)]),
            {
              options: matches.map((item, index) => ({
                value: String(index),
                label: describe(item),
              })),
            },
          ),
        );
      summary.setAttribute("aria-live", "polite");
      select(selected);
      footer.append(
        button("Reuse existing", () => finish(selected), {
          variant: "primary",
        }),
      );
    }
    content.append(summary, note);
    window.BSConfirmation.frame(dialog, {
      title: "Specific name already used",
      content,
      actions: footer,
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (prior?.isConnected) prior.focus();
      resolve(choice);
    });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}

// Internal placements need numeric defaults. Preserve legacy software values on
// edits; don't copy the physical item's draft quantity into a software placement.
export function placementBuild(item, build, saved = null) {
  return normalizeOccurrence(
    item.kind === "code"
      ? { ...build, quantity: saved?.quantity, unit: saved?.unit }
      : build,
  );
}
export function libraryPlacement(source, { parentId, build }) {
  return {
    ...(source.partId
      ? { sourcePartId: source.partId }
      : {
          sourceProjectId: source.projectId,
          sourceItemId: source.itemId,
        }),
    sourceOccurrenceId: source.occurrenceId,
    parentId,
    ...(parentId && { autoAssembly: true }),
    build: placementBuild(source, build),
  };
}

export async function reviewItemName(ctx, data, item = null) {
  // Duplicating as another placement already reuses the original number.
  if (data.sourceOccurrenceId) return data;
  const name = data.details?.name ?? data.name;
  if (item && itemNameKey(name) === itemNameKey(item.name)) return data;
  const items = (ctx.client.state.libraryItems || []).filter(
    (row) => !item || row.itemId !== item.id || row.projectId !== ctx.projectId,
  );
  const choice = await projectLibraryChoice(items, name, {
    renaming: !!item,
    projectId: ctx.projectId,
  });
  if (!choice) return null;
  if (choice === "new") return data;
  if (choice === "create") return { ...data, confirmDuplicateName: true };
  return libraryPlacement(choice, data);
}
