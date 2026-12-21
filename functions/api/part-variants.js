import { normalizeVariant } from "../../assets/part-variant-model.js";
import { partSourceLabel } from "../../assets/project-sourcing.js";
import { itemNameKey } from "../../assets/project-identity.js";
import {
  CommandConflict,
  canonicalJSON,
  replayProjectCommand,
} from "./project-command.js";
import { standaloneSpace } from "./item-library.js";
import {
  itemContext,
  itemDetails,
  ownedProjectFilter,
  statement,
  text,
  unchangedProject,
} from "./project-state.js";
import { createItem, editItem } from "./project-workspace-commands.js";

// Only original definitions own family membership. A pinned project copy
// represents a use of the original and may carry an older revision.
const siblings = `SELECT i.id,i.project_id,json_extract(i.fields,'$.variant.label') AS label
 FROM engine_items i JOIN engine_projects p ON p.id=i.project_id
 WHERE p.owner_id=? AND p.restore_job_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
 AND json_extract(i.fields,'$.variant.familyId')=?
 AND NOT EXISTS(SELECT 1 FROM engine_item_links l WHERE l.project_id=i.project_id AND l.item_id=i.id)
 AND NOT(i.project_id=? AND i.id=?)`;
async function siblingGuard(db, project, item, variant, adding = false) {
  const familyId = item.fields.variant?.familyId;
  if (!familyId) return null;
  const values = [
    project.owner_id,
    familyId,
    project.id,
    adding ? "" : item.id,
  ];
  const { results } = await statement(db, siblings, ...values).all();
  if (!variant?.familyId && results.length)
    throw new CommandConflict(
      "Keep configurations on while this family has other part numbers.",
    );
  if (
    variant?.familyId &&
    results.some((r) => itemNameKey(r.label) === itemNameKey(variant.label))
  )
    throw new CommandConflict(
      "Choose a different configuration name in this family.",
    );
  // Recheck the observed siblings in the final write, including concurrent
  // edits to names when the family spans multiple projects.
  const query = `SELECT json_group_array(json_array(project_id,id,label)) FROM (${siblings} ORDER BY i.project_id,i.id)`;
  const seen = results.sort(
    (a, b) =>
      a.project_id.localeCompare(b.project_id) || a.id.localeCompare(b.id),
  );
  return (w) =>
    w.require(
      "(" + query + ")=?",
      ...values,
      JSON.stringify(seen.map((r) => [r.project_id, r.id, r.label])),
    );
}
const props = (data, base = {}) => ({
  label: data.label ?? base.label,
  material: data.material ?? base.material,
  dimensions: data.dimensions ?? base.dimensions,
  finish: data.finish ?? base.finish,
});
function captureSource(project, item, occurrence, selected) {
  const { fields } = item;
  return {
    projectId: project.id,
    itemId: item.id,
    occurrenceId: occurrence.id,
    part_number: item.part_number,
    name: item.name,
    short_name: item.short_name,
    revision_level: item.revision_level,
    source:
      partSourceLabel(fields) ||
      (selected ? "Purchased from outside vendor" : "Made in house"),
    manufacturer: fields.manufacturer,
    mpn: fields.mpn,
    vendor: fields.vendor,
    description: fields.description,
    specs: fields.specs,
    ...props(fields.variant || {}),
  };
}
async function derive(db, input, project, item, occurrence, data, env) {
  const modification = data.action === "modify",
    base = item.fields.variant || {};
  if (!modification && !base.familyId)
    throw Error("Turn on configurations first.");
  if (
    modification &&
    data.modifiedBy !== undefined &&
    !["in_house", "vendor"].includes(data.modifiedBy)
  )
    throw Error("Choose who will modify this part.");
  const creatingIn = await standaloneSpace(db, input.actorId, env);
  const local = creatingIn.id === project.id;
  // The request originates at a project, but its new definition is created
  // in Items with no BOM placement. Keep the originating revision in the
  // payload so a transport retry can recover the same library receipt.
  const createInput = local
    ? input
    : {
        ...input,
        projectId: creatingIn.id,
        expectedRevision: creatingIn.revision,
        payload: {
          path: "/api/project-engine/library",
          derived: input.payload,
          sourceRevision: input.expectedRevision,
        },
      };
  const resultFor = (out) => ({
    ...out,
    projectId: creatingIn.id,
    revision: local ? out.revision : project.revision,
  });
  const prior = await replayProjectCommand(db, createInput);
  if (prior) return resultFor(prior.result);
  const selection = await statement(
    db,
    "SELECT 1 FROM engine_selections WHERE project_id=? AND id=?",
    project.id,
    item.id,
  ).first();
  const variant = normalizeVariant({
    ...props(data, base),
    label: modification ? "" : data.label,
    ...(!modification ? { familyId: base.familyId } : {}),
    original: modification
      ? captureSource(project, item, occurrence, selection)
      : base.original,
  });
  const unique = modification
    ? null
    : await siblingGuard(db, project, item, variant, true);
  const name =
    data.name ||
    (!modification
      ? (item.short_name || item.name) + " - " + variant.label
      : "");
  const part_number = text(data.part_number, 80, "Part number");
  const outside = modification
    ? data.modifiedBy === "vendor"
    : item.fields.supply === "purchased" ||
      (!item.fields.supply && !!selection);
  // Start with physical specifications. Files, routing, price, and purchase
  // identifiers are specific to the new part and must not silently transfer.
  const details = {
    name: text(data.name ? name : name.slice(0, 180), 180, "Part name", true),
    part_number,
    short_name: item.short_name,
    kind: "part",
    fields: {
      variant,
      supply: outside ? "purchased" : "made",
      ...(outside
        ? modification
          ? { purchase_type: "made_to_order" }
          : item.fields.purchase_type
            ? { purchase_type: item.fields.purchase_type }
            : {}
        : {}),
      ...(item.fields.specs ? { specs: item.fields.specs } : {}),
    },
  };
  const result = await createItem(
    db,
    createInput,
    creatingIn,
    {
      details,
      assignNumber: !part_number,
      ...(local && !part_number && { numberSeries: "general" }),
      confirmDuplicateName: data.confirmDuplicateName,
    },
    {
      variantGuard(w) {
        w.require(
          "EXISTS(SELECT 1 FROM engine_projects p WHERE " +
            ownedProjectFilter +
            " AND p.revision=?)",
          project.id,
          input.actorId,
          project.revision,
        );
        unique?.(w);
      },
      numbering: project,
    },
  );
  return resultFor(result);
}
export async function changeVariant(db, input, project, itemId, data, env) {
  const { item, occurrence } = await itemContext(db, project.id, itemId, {
    occurrenceId: data.occurrenceId,
    requireOccurrence: true,
  });
  if (item.kind !== "part" || item.is_tool || item.is_assembly)
    throw Error("Choose a physical part.");
  if (
    await statement(
      db,
      "SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id=?",
      project.id,
      itemId,
    ).first()
  )
    throw new CommandConflict(
      "Open the original item to change its configurations.",
    );
  if (["add", "modify"].includes(data.action))
    return derive(db, input, project, item, occurrence, data, env);
  const before = item.fields.variant;
  let variant;
  if (data.action === "enable" && !before?.familyId) {
    variant = normalizeVariant({
      ...before,
      ...props(data, before),
      familyId: crypto.randomUUID(),
      label: data.label || "Standard",
    });
  } else if (data.action === "disable" && before?.familyId) {
    if (
      before.original ||
      before.material ||
      before.dimensions ||
      before.finish
    )
      variant = normalizeVariant({ ...before, familyId: undefined, label: "" });
  } else if (data.action === "edit" && before) {
    variant = normalizeVariant({ ...before, ...props(data, before) });
    if (canonicalJSON(before) === canonicalJSON(variant))
      return {
        ...(await unchangedProject(db, project, input)),
        projectId: project.id,
        itemId,
        occurrenceId: occurrence.id,
      };
  } else throw Error("Choose a valid configuration action.");
  const unique = await siblingGuard(db, project, item, variant);
  const details = itemDetails(item);
  if (variant) details.fields.variant = variant;
  else delete details.fields.variant;
  const result = await editItem(
    db,
    input,
    project,
    itemId,
    {
      details,
      occurrenceId: occurrence.id,
      entryDetails: {
        whatChanged:
          "Updated configuration " + (variant?.label || item.part_number),
      },
    },
    { variantGuard: unique || (() => {}), revision: data.action === "edit" },
  );
  return {
    ...result,
    projectId: project.id,
    itemId,
    occurrenceId: occurrence.id,
  };
}
