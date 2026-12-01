import {
  manufacturingReferences,
  normalizeManufacturing,
  normalizeManufacturingTemplates,
  supportedManufacturingPhoto,
} from "../../assets/manufacturing/model.js";
import { itemSupply } from "../../assets/project-sourcing.js";
import { normalizeOverview } from "../../assets/project-overview-model.js";
import { canonicalJSON, commitProjectCommand } from "./project-command.js";
import {
  itemContext,
  rows,
  statement,
  unchangedProject,
} from "./project-state.js";

export async function saveManufacturing(db, input, project, itemId, data) {
  const { item } = await itemContext(db, project.id, itemId, {
    occurrenceId: data.occurrenceId,
    requireOccurrence: true,
  });
  const selection = await statement(
    db,
    "SELECT id FROM engine_selections WHERE project_id=? AND id=?",
    project.id,
    itemId,
  ).first();
  if (
    item.kind !== "part" ||
    item.is_assembly ||
    itemSupply(item, selection) !== "made"
  )
    throw Error("Manufacturing is available on made-in-house parts.");

  const plan = normalizeManufacturing(data.plan);
  const overview = normalizeOverview(project.overview || {});
  const savedTemplates = overview.manufacturingTemplates || [];
  const library = new Map(
    savedTemplates.map((template) => [template.id, template]),
  );
  for (const template of normalizeManufacturingTemplates(
    data.newTemplates ?? [],
  )) {
    const saved = library.get(template.id);
    if (saved && canonicalJSON(saved) !== canonicalJSON(template))
      throw Error(
        "This manufacturing template is already saved with different content.",
      );
    library.set(template.id, template);
  }
  if (
    manufacturingReferences(plan, "instructions").some((id) => !library.has(id))
  )
    throw Error(
      "An operation refers to a missing manufacturing instruction template.",
    );
  const photos = manufacturingReferences(plan, "photo");
  const found = photos.length
    ? await rows(
        db,
        "SELECT id,content_type FROM engine_files WHERE project_id=? AND state='ready' AND id IN (SELECT value FROM json_each(?))",
        project.id,
        JSON.stringify(photos),
      )
    : [];
  if (
    found.length !== photos.length ||
    found.some((file) => !supportedManufacturingPhoto(file.content_type))
  )
    throw Error("Choose an uploaded photo from this project.");

  const addedTemplates = library.size !== savedTemplates.length;
  const templates = [...library.values()];
  const nextOverview = addedTemplates
    ? normalizeOverview({ ...overview, manufacturingTemplates: templates })
    : overview;
  const result = { plan, templates };
  if (
    !addedTemplates &&
    canonicalJSON(item.fields.manufacturing ?? null) === canonicalJSON(plan)
  )
    return { ...(await unchangedProject(db, project, input)), ...result };
  return commitProjectCommand(db, input, (writer) => {
    writer.update(
      "engine_items",
      { fields: JSON.stringify({ ...item.fields, manufacturing: plan }) },
      { project_id: project.id, id: item.id },
    );
    if (addedTemplates)
      writer.update(
        "engine_projects",
        { overview: JSON.stringify(nextOverview) },
        { id: project.id, owner_id: input.actorId },
      );
    return result;
  });
}
