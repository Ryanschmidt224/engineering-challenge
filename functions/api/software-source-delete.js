import { diffCustomItems } from "../../assets/project-item-model.js";
import {
  canonicalJSON,
  CommandConflict,
  commitProjectCommand,
} from "./project-command.js";
import {
  addEvent,
  addFileLinks,
  configurationPlan,
  currentEngineeringFile,
  itemContext,
  itemDetails,
  readyFiles,
  statement,
  uuid,
} from "./project-state.js";

function changed() {
  throw new CommandConflict(
    "This software source changed. Reload the item and review it before deleting.",
  );
}

// The Software files table also shows early uploads that only exist as
// attachments. Match exactly the roles the table includes, never other uses
// of the same file in a photo, record, configuration or another item.
async function attachments(db, projectId, itemId, fileId) {
  const [link, media] = await db.batch([
    statement(
      db,
      "SELECT id FROM engine_file_links WHERE project_id=? AND item_id=? AND file_id=? AND active=1 AND role='engineering'",
      projectId,
      itemId,
      fileId,
    ),
    statement(
      db,
      "SELECT id FROM engine_media WHERE project_id=? AND item_id=? AND file_id=? AND active=1 AND role IN ('code','part_file')",
      projectId,
      itemId,
      fileId,
    ),
  ]);
  return { link: link.results[0], media: media.results };
}

export async function deleteSoftwareSource(db, input, project, itemId, data) {
  const { index, source, occurrenceId } = data;
  const { item, occurrence } = await itemContext(db, project.id, itemId, {
    occurrenceId,
    requireOccurrence: true,
  });
  if (item.kind !== "code") throw Error("Choose a software item.");
  const linked =
    "EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id=?)";
  if (
    await statement(db, "SELECT 1 WHERE " + linked, project.id, itemId).first()
  )
    throw new CommandConflict(
      "Open the original software item to delete a source.",
    );

  const sources = [...(item.fields.code?.sources || [])];
  if (
    !Number.isInteger(index) ||
    index < -1 ||
    index >= sources.length ||
    !source
  )
    changed();
  // Verify the whole saved row, even if a caller has already refreshed the
  // project revision while the edit window was open.
  if (index >= 0) {
    if (canonicalJSON(sources[index]) !== canonicalJSON(source)) changed();
    sources.splice(index, 1);
  } else if (
    !uuid(source.fileId) ||
    sources.some((row) => row.fileId === source.fileId)
  )
    changed();

  const { fileId } = source;
  const [file] = fileId ? await readyFiles(db, project.id, [fileId]) : [];
  const { link, media } = file
    ? await attachments(db, project.id, itemId, fileId)
    : { media: [] };
  if (
    index === -1 &&
    ((!link && !media.length) ||
      canonicalJSON(source) !==
        canonicalJSON({ fileId, name: file.name, role: "Source" }))
  )
    changed();

  const fields = { ...item.fields };
  if (index >= 0) {
    fields.code = { ...fields.code, sources };
    if (!sources.length) delete fields.code.sources;
    if (!Object.keys(fields.code).length) delete fields.code;
  }
  const updated = { ...item, fields };
  const engineering = await currentEngineeringFile(db, project.id, itemId);
  const before = await configurationPlan(
    db,
    project,
    item,
    occurrence,
    engineering,
  );
  // A media-only source never contributed to the design fingerprint.
  const after =
    index === -1 && !link
      ? before
      : await configurationPlan(
          db,
          project,
          updated,
          occurrence,
          link ? null : engineering,
        );
  const changes = diffCustomItems(itemDetails(item), itemDetails(updated));
  return commitProjectCommand(db, input, (w) => {
    w.require("NOT " + linked, project.id, itemId);
    before.write(w);
    const target = { project_id: project.id, item_id: itemId, active: 1 };
    if (index >= 0)
      w.update(
        "engine_items",
        { fields: JSON.stringify(fields) },
        { project_id: project.id, id: itemId },
      );
    if (link)
      w.update(
        "engine_file_links",
        { active: 0 },
        { ...target, id: link.id, file_id: fileId },
      );
    for (const row of media)
      w.update(
        "engine_media",
        { active: 0, removed_at: w.createdAt },
        { ...target, id: row.id, file_id: fileId },
      );
    after.write(w);
    const eventId = addEvent(
      w,
      project.id,
      itemId,
      "software_source_removed",
      "Removed software source",
      {
        before: before.id,
        after: after.id,
        occurrence_id: occurrence.id,
        source: { id: itemId, name: item.name, part_number: item.part_number },
        changes,
      },
      source.name,
    );
    if (file) addFileLinks(w, project.id, { event_id: eventId }, [file]);
    return {
      itemId,
      occurrenceId: occurrence.id,
      eventId,
      configurationId: after.id,
    };
  });
}
