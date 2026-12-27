import {
  normalizeCadSend,
  vendorCopyType,
  vendorFileLimit,
} from "../../assets/cad-vendor-model.js";
import { commitProjectCommand } from "./project-command.js";
import {
  addEvent,
  addFileLinks,
  itemContext,
  readyFiles,
  statement,
  text,
  uuid,
} from "./project-state.js";

// This records a past send only. A single project transaction freezes both
// the evidence and all attachment links. It does not contact the vendor.
export async function recordCadSend(db, input, project, id, data) {
  const { item, occurrence } = await itemContext(db, project.id, id, {
    occurrenceId: data.occurrenceId,
    requireOccurrence: true,
  });
  const packet = normalizeCadSend(data);
  const files = await readyFiles(db, project.id, data.fileIds, vendorFileLimit);
  if (
    !files.length ||
    files.some((file) => file.content_type !== vendorCopyType || !file.size)
  )
    throw Error("Attach the exact files sent to the vendor.");
  // A resend belongs to a specific stored file, even when the filename
  // or revision is identical to another copy. Never infer it by label.
  if (data.modelId) {
    const saved =
      uuid(data.modelId) &&
      (await statement(
        db,
        "SELECT payload FROM engine_events WHERE project_id=? AND item_id=? AND id=? AND type='cad_model'",
        project.id,
        id,
        data.modelId,
      ).first());
    const model = saved && JSON.parse(saved.payload);
    if (
      !model ||
      model.revision !== packet.revision ||
      !files.some((f) => f.id === model.fileId && f.sha256 === model.sha256)
    )
      throw Error("Select the saved model and its revision for this part.");
    if (!["Complete", "Not complete"].includes(data.check))
      throw Error("Choose a checklist status.");
    packet.modelId = data.modelId;
    packet.check = data.check;
    packet.checkNotes = text(data.checkNotes, 1000, "Check notes");
  }
  return commitProjectCommand(db, input, (w) => {
    const eventId = addEvent(
      w,
      project.id,
      id,
      "cad_sent",
      "CAD files sent to " + packet.vendor,
      {
        ...packet,
        source: { id, name: item.name, part_number: item.part_number },
        occurrence_id: occurrence.id,
        fileIds: files.map((file) => file.id),
      },
      [
        packet.sent,
        "Rev " + packet.revision,
        packet.po,
        packet.sender,
        packet.notes,
      ]
        .filter(Boolean)
        .join(" · "),
    );
    addFileLinks(w, project.id, { event_id: eventId }, files);
    return { eventId };
  });
}
