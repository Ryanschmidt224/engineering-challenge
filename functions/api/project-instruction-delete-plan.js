import { projectDeletionPrefixes } from "./project-delete-status.js";
import { rows, decode, uuid, ProjectNotFound } from "./project-state.js";
import { contentReferenceConditions } from "./project-delete-references.js";
const c = (sql, ...values) => ({ sql, values });
export const instructionDeleteBlocked =
  "Cannot delete because this instruction or its contents are used elsewhere, including saved revisions. Archive it instead.";
export async function instructionDeletePlan(db, project, id) {
  if (!uuid(id)) throw new ProjectNotFound();
  const all = (
      await rows(
        db,
        "SELECT * FROM engine_steps WHERE project_id=?",
        project.id,
      )
    ).map(decode),
    root = all.find((s) => s.id === id);
  if (!root) throw new ProjectNotFound("Instruction not found.");
  const steps = new Set([id]);
  for (let size = 0; size !== steps.size;) {
    size = steps.size;
    for (const step of all) if (steps.has(step.parent_id)) steps.add(step.id);
  }
  const selected = all.filter((s) => steps.has(s.id));
  const records = (
      await rows(
        db,
        "SELECT * FROM engine_records WHERE project_id=?",
        project.id,
      )
    )
      .map(decode)
      .filter((r) => steps.has(r.step_id)),
    recordIds = new Set(records.map((r) => r.id));
  const events = (
      await rows(
        db,
        "SELECT * FROM engine_events WHERE project_id=?",
        project.id,
      )
    )
      .map(decode)
      .filter(
        (e) =>
          (["test", "problem", "note", "change_note"].includes(e.type) &&
            recordIds.has(e.payload.record_id)) ||
          (e.type === "record_edited" &&
            recordIds.has(e.payload.edited_record_id)) ||
          (["step_retired", "step_restored"].includes(e.type) &&
            steps.has(e.payload.step_id)),
      ),
    eventIds = new Set(events.map((e) => e.id));
  const links =
    recordIds.size || eventIds.size
      ? (
          await rows(
            db,
            "SELECT * FROM engine_file_links WHERE project_id=?",
            project.id,
          )
        ).filter((l) => recordIds.has(l.record_id) || eventIds.has(l.event_id))
      : [];
  const files = [];
  const strings = new Set(links.map((l) => l.file_id));
  const walk = (value) => {
    if (typeof value === "string") strings.add(value);
    else if (value && typeof value === "object")
      for (const child of Object.values(value)) walk(child);
  };
  for (const row of [...selected, ...records, ...events]) walk(row);
  for (const file of await rows(
    db,
    "SELECT * FROM engine_files WHERE project_id=?",
    project.id,
  ))
    if (strings.has(file.id) || strings.has(file.r2_key)) files.push(file);
  if (
    steps.size > 1000 ||
    records.length > 1000 ||
    events.length > 2000 ||
    files.length > 100
  )
    throw Error(
      "This instruction is too large for one Delete. Archive it or remove smaller instructions first.",
    );
  const ids = {
      steps: [...steps],
      records: [...recordIds],
      events: [...eventIds],
      file_links: links.map((l) => l.id),
      files: files.map((f) => f.id),
    },
    fileIds = JSON.stringify(ids.files);
  const targets = JSON.stringify([
    ...steps,
    ...recordIds,
    ...eventIds,
    ...files.flatMap((f) => [f.id, f.r2_key]),
  ]);
  const conditions = [
    ...contentReferenceConditions(project.id, ids, targets),
    c(
      "NOT EXISTS(SELECT 1 FROM engine_file_links WHERE file_id IN(SELECT value FROM json_each(?)) AND NOT(project_id=? AND id IN(SELECT value FROM json_each(?))))",
      fileIds,
      project.id,
      JSON.stringify(ids.file_links),
    ),
    ...(files.length
      ? [
          c(
            "NOT EXISTS(SELECT 1 FROM engine_projects p WHERE p.id=? AND (NOT json_valid(p.overview) OR EXISTS(SELECT 1 FROM json_tree(CASE WHEN json_valid(p.overview) THEN p.overview ELSE 'null' END) j JOIN json_each(?) f ON f.value=j.atom WHERE j.type='text')))",
            project.id,
            fileIds,
          ),
        ]
      : []),
    c(
      "NOT EXISTS(SELECT 1 FROM engine_media WHERE file_id IN(SELECT value FROM json_each(?)))",
      fileIds,
    ),
  ];
  for (const name of ["workshop_attachments", "lesson_photos"]) {
    if (
      await db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
        .bind(name)
        .first()
    )
      conditions.push(
        c(
          `NOT EXISTS(SELECT 1 FROM ${name} WHERE r2_key IN(SELECT json_extract(value,'$.key') FROM json_each(?)))`,
          JSON.stringify(files.map((f) => ({ key: f.r2_key }))),
        ),
      );
    else
      conditions.push(
        c(
          "NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
          name,
        ),
      );
  }
  for (const file of files)
    if (
      file.state !== "ready" ||
      !projectDeletionPrefixes(project.id)
        .slice(0, 3)
        .some((prefix) => file.r2_key.startsWith(prefix))
    )
      throw Error(
        "An attached file needs review before deleting this instruction.",
      );
  const allowed = !!(
    await db
      .prepare(
        "SELECT " +
          conditions.map((v) => "(" + v.sql + ")").join(" AND ") +
          " AS allowed",
      )
      .bind(...conditions.flatMap((v) => v.values))
      .first()
  ).allowed;
  return {
    root,
    ids,
    files: files.map((f) => ({
      id: f.id,
      key: f.r2_key,
      size: f.size,
      sha256: f.sha256,
    })),
    conditions,
    allowed,
    counts: {
      steps: steps.size,
      entries: records.length,
      photos: files.length,
    },
  };
}
