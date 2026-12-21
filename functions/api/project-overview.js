import { readWebsiteSettings } from "./website-settings.js";
import { normalizeOverview } from "../../assets/project-overview-model.js";
import { commitProjectCommand } from "./project-command.js";
import { readyFiles } from "./project-state.js";
import { normalizeFieldAttentionTarget } from "../../assets/field-attention-model.js";
import { normalizeAttentionDescription } from "../../assets/project-record-model.js";

function newRecord(fields) {
  return {
    ...fields,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
}

// Direct edits and the test editor use the same validation and intent history.
// Only the caller commits, so the test and its details share one revision.
export async function withProjectDetails(db, saved, data, action = "details") {
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw Error("Provide project details.");
  const next = { ...saved };
  if (action !== "intent") {
    next.shortSummary = data.shortSummary;
    next.description = data.description;
    next.tags = data.tags;
  }
  if (
    action === "intent" ||
    (action === "details" && data.record !== undefined)
  ) {
    if (saved.intent && !data.record?.reason?.trim())
      throw Error("A reason is required when editing original intent.");
    const versions =
      saved.intent && !saved.intentVersions.length
        ? [saved.intent]
        : saved.intentVersions;
    next.intent = {
      ...newRecord(data.record),
      preExistingMilestones: saved.milestones.length,
    };
    next.intentVersions = [...versions, next.intent];
  }
  const clean = normalizeOverview(next);
  const added = clean.tags.filter((tag) => !saved.tags.includes(tag));
  if (added.length) {
    const settings = await readWebsiteSettings(db);
    if (added.some((tag) => !settings.tags.includes(tag)))
      throw Error("Choose tags from Website settings.");
  }
  return clean;
}

export async function editOverview(db, input, project, data) {
  const saved = normalizeOverview(project.overview || {});
  const clean = ["details", "summary", "intent"].includes(data.action)
    ? await withProjectDetails(db, saved, data, data.action)
    : await otherOverviewChange(db, project, saved, data);
  return commitProjectCommand(db, input, (w) => {
    w.update(
      "engine_projects",
      { overview: JSON.stringify(clean) },
      { id: project.id, owner_id: input.actorId },
    );
    return {
      projectId: project.id,
      ...(data.action === "milestone" && {
        recordId: data.id || clean.milestones.at(-1).id,
      }),
    };
  });
}

async function otherOverviewChange(db, project, saved, data) {
  const next = structuredClone(saved),
    record = newRecord(data.record);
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
  } else throw Error("Unknown overview action.");
  const clean = normalizeOverview(next);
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
  return clean;
}
