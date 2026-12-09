import { readWebsiteSettings } from "./website-settings.js";
import { normalizeOverview } from "../../assets/project-overview-model.js";
import { commitProjectCommand, CommandConflict } from "./project-command.js";
import { readyFiles } from "./project-state.js";
import { normalizeFieldAttentionTarget } from "../../assets/field-attention-model.js";
import { normalizeAttentionDescription } from "../../assets/project-record-model.js";
export async function editOverview(db, input, project, data) {
  const summaryChange = ["summary", "details"].includes(data.action);
  const intentChange =
    data.action === "intent" ||
    (data.action === "details" && data.record !== undefined);
  const saved = normalizeOverview(project.overview || {}),
    next = structuredClone(saved),
    record = {
      ...data.record,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
  if (data.action === "field-attention") {
    const target = normalizeFieldAttentionTarget(data.target);
    const note = normalizeAttentionDescription(data.note);
    if (
      note &&
      target.itemId &&
      !(await db
        .prepare("SELECT id FROM engine_items WHERE project_id=? AND id=?")
        .bind(project.id, target.itemId)
        .first())
    )
      throw Error("That part no longer exists in this project.");
    next.fieldAttention = (saved.fieldAttention || []).filter(
      (entry) =>
        entry.itemId !== target.itemId ||
        entry.section !== target.section ||
        entry.field !== target.field,
    );
    if (note) next.fieldAttention.push({ ...target, note });
    if (!next.fieldAttention.length) delete next.fieldAttention;
  } else if (data.action === "prices") {
    next.prices = data.prices;
  } else if (data.action === "cad-links") {
    if (!Array.isArray(data.cadLinks))
      throw Error("Provide the CAD links to save.");
    next.cadLinks = data.cadLinks;
  } else if (data.action === "cad-note") {
    next.cadNote = data.cadNote;
  } else if (summaryChange) {
    next.shortSummary = data.shortSummary;
    next.description = data.description;
    next.tags = data.tags;
  } else if (data.action === "milestone") {
    if (data.id) {
      const at = next.milestones.findIndex((entry) => entry.id === data.id);
      if (at < 0) throw Error("Log entry not found.");
      const previous = next.milestones[at];
      next.milestones[at] = {
        ...previous,
        ...data.record,
        id: previous.id,
        createdAt: previous.createdAt,
      };
    } else next.milestones.push(record);
  } else if (data.action === "note") {
    if (data.id) {
      const at = next.notes.findIndex((v) => v.id === data.id);
      if (at < 0) throw Error("Note not found.");
      next.notes[at] = {
        ...data.record,
        id: data.id,
        createdAt: next.notes[at].createdAt,
      };
    } else next.notes.push(record);
  } else if (data.action === "remove-note") {
    const at = next.notes.findIndex((v) => v.id === data.id);
    if (at < 0) throw Error("Note not found.");
    next.notes.splice(at, 1);
  } else if (!intentChange) throw Error("Unknown overview action.");
  if (intentChange) {
    if (saved.intent && (!data.record?.reason || !data.record.reason.trim()))
      throw Error("A reason is required when editing original intent.");
    if (saved.intent && !next.intentVersions.length)
      next.intentVersions.push(saved.intent);
    next.intent = { ...record, preExistingMilestones: saved.milestones.length };
    next.intentVersions.push(next.intent);
  }
  const clean = normalizeOverview(next);
  if (summaryChange) {
    const settings = await readWebsiteSettings(db);
    if (
      clean.tags.some(
        (tag) => !settings.tags.includes(tag) && !saved.tags.includes(tag),
      )
    )
      throw Error("Choose tags from Website settings.");
  }
  if (data.action === "prices") {
    const ids = (
      await db
        .prepare("SELECT id FROM engine_items WHERE project_id=?")
        .bind(project.id)
        .all()
    ).results.map((r) => r.id);
    if (Object.keys(clean.prices).some((id) => !ids.includes(id)))
      throw Error("Price must belong to a part in this project.");
  }
  if (data.action === "milestone")
    await readyFiles(
      db,
      project.id,
      clean.milestones.find((entry) => entry.id === (data.id || record.id))
        .fileIds,
    );
  if (data.action === "note")
    await readyFiles(
      db,
      project.id,
      clean.notes.find((v) => v.id === (data.id || record.id)).fileIds,
    );
  return commitProjectCommand(db, input, (w) => {
    w.update(
      "engine_projects",
      { overview: JSON.stringify(clean) },
      { id: project.id, owner_id: input.actorId },
    );
    return {
      projectId: project.id,
      ...(data.action === "milestone" && { recordId: data.id || record.id }),
    };
  });
}
