import { isWebUrl } from "../../assets/family-model.js";
import { normalizeRecordDate } from "../../assets/project-record-model.js";
import { latestRelease } from "./part-releases.js";
import { CommandConflict, commitProjectCommand } from "./project-command.js";
import {
  addEvent,
  decode,
  itemContext,
  rows,
  statement,
  text,
  uuid,
} from "./project-state.js";

// Notes belong to the definition. A new placement or draft must never change
// the author, part number or release that a saved note refers to.
export async function logConversation(db, input, project, id, data, owner) {
  const { item } = await itemContext(db, project.id, id);
  const pinned =
    "EXISTS(SELECT 1 FROM engine_item_links WHERE project_id=? AND item_id=?)";
  if (await statement(db, "SELECT 1 WHERE " + pinned, project.id, id).first())
    throw new CommandConflict("Open the original part to log a conversation.");

  // A conversation can summarize only a thread on this exact original.
  // An editable source URL on its own never grants access or approval.
  if (
    data.changeId != null &&
    (!uuid(data.changeId) ||
      !(await statement(
        db,
        "SELECT 1 FROM engine_events WHERE project_id=? AND item_id=? AND type='part_change' AND json_extract(payload,'$.changeId')=? LIMIT 1",
        project.id,
        id,
        data.changeId,
      ).first()))
  )
    throw new CommandConflict("Choose a change on this part to summarize.");

  const date = normalizeRecordDate(data.date);
  // The editor supplies getTimezoneOffset() for the selected local date.
  // Use the last issued revision that day, even when the note is entered later.
  const offset = data.offsetMinutes ?? 0;
  if (!Number.isInteger(offset) || offset < -840 || offset > 720)
    throw Error("Enter a valid time zone offset.");
  if (
    !date ||
    date.startsWith("0000-") ||
    date > new Date(Date.now() - offset * 60000).toISOString().slice(0, 10)
  )
    throw Error("Enter the date of the conversation.");
  const summary = text(data.summary, 4000, "Discussion or decision", true);
  const sourceUrl = text(data.sourceUrl, 2048, "Source link");
  if (sourceUrl && !isWebUrl(sourceUrl))
    throw Error("Enter an HTTP or HTTPS link to the original conversation.");
  const through = new Date(
    Date.parse(date + "T23:59:59.999Z") + offset * 60000,
  ).toISOString();
  const current = await latestRelease(db, project.id, id, through);
  const payload = {
    date,
    offsetMinutes: offset,
    author: owner.displayName?.trim() || "Administrator",
    actor_id: input.actorId,
    participants: text(data.participants, 500, "Participants"),
    nextStep: text(data.nextStep, 1000, "Next step"),
    sourceUrl,
    ...(data.changeId && { changeId: data.changeId }),
    source: { id, name: item.name, part_number: item.part_number },
    draftLevel: item.revision_level,
    release: current
      ? { releaseId: current.releaseId, level: current.level }
      : null,
  };
  return commitProjectCommand(db, input, (writer) => {
    writer.require("NOT " + pinned, project.id, id);
    const eventId = addEvent(
      writer,
      project.id,
      id,
      "conversation",
      "Conversation logged",
      payload,
      summary,
    );
    return { eventId };
  });
}

export async function conversations(db, project, id, params) {
  await itemContext(db, project.id, id);
  const before = params?.get("before");
  if (before && !uuid(before)) throw Error("Invalid conversation cursor.");
  const limit = 20;
  // Sort by discussion date, then recording time. Scope the cursor to this
  // part so another part's history can never influence the results.
  const page = await rows(
    db,
    `WITH notes AS (
      SELECT id, item_id, summary, payload, created_at, json_extract(payload,'$.date') AS discussed
      FROM engine_events WHERE project_id=? AND item_id=? AND type='conversation'
    )
    SELECT * FROM notes
    WHERE ? IS NULL OR (discussed,created_at,id) < (SELECT discussed,created_at,id FROM notes WHERE id=?)
    ORDER BY discussed DESC,created_at DESC,id DESC LIMIT ?`,
    project.id,
    id,
    before || null,
    before || null,
    limit + 1,
  );
  const entries = page.slice(0, limit).map(decode);
  return {
    entries,
    nextCursor: page.length > limit ? entries.at(-1).id : null,
  };
}
