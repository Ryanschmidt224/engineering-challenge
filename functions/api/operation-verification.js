import {
  drawingVersion,
  isVerified,
  specIssues,
} from "../../assets/manufacturing/spec-model.js";
import { canonicalJSON } from "./project-command.js";
import { rows, statement } from "./project-state.js";

// Drawing admission checks the PDF bytes. A support file, a drawing from
// another item, and an inactive drawing are not eligible for a new selection.
async function activeDrawings(db, item) {
  return rows(
    db,
    `SELECT f.id AS fileId,f.name FROM engine_media m
      JOIN engine_files f ON f.project_id=m.project_id AND f.id=m.file_id
      WHERE m.project_id=? AND m.item_id=? AND m.active=1
        AND m.role='drawing' AND f.state='ready'`,
    item.project_id,
    item.id,
  );
}

export async function validateOperationSpecs(
  db,
  item,
  operations,
  previous,
  directory,
) {
  let files;
  const now = new Date().toISOString();
  for (const op of operations) {
    const old = previous.get(op.id);
    const prior = old?.specs;
    // Tabs opened before specifications were added still save complete plans.
    // An unrelated cost or time edit must not erase the saved specification.
    if (!op.specs && prior && old.title === op.title)
      op.specs = structuredClone(prior);
    const specs = op.specs;
    if (!specs) continue;
    const documents = specs.fields.filter(
      (field) => field.type === "document" && field.value,
    );
    if (
      !specs.drawingId &&
      !documents.length &&
      !specs.verify &&
      !specs.verified
    )
      continue;
    files ??= await activeDrawings(db, item);
    // Keep a previously selected but subsequently removed drawing visible for
    // correction. It cannot be verified or silently reassigned to a new field.
    function validateDrawing(id, priorId) {
      if (id && id !== priorId && !files.some((f) => f.fileId === id))
        throw Error("Choose an active PDF drawing saved on this part.");
    }
    validateDrawing(specs.drawingId, prior?.drawingId);
    for (const field of documents) {
      const before = prior?.fields.find(
        (f) => f.type === "document" && f.id === field.id,
      );
      validateDrawing(field.value, before?.value);
    }
    if (specs.verified) {
      if (
        canonicalJSON(specs.verified) !== canonicalJSON(prior?.verified ?? null)
      )
        throw Error(
          "Use the verification checkbox to record who checked the drawing.",
        );
      if (
        old.title !== op.title ||
        specs.drawingId !== prior.drawingId ||
        canonicalJSON(specs.fields) !== canonicalJSON(prior.fields) ||
        !isVerified(specs, files)
      )
        delete specs.verified;
    }
    if (!specs.verify) continue;
    if (!files.some((f) => f.fileId === specs.drawingId))
      throw Error(
        "Choose an active PDF drawing before verifying specifications.",
      );
    const [issue] = specIssues(specs, files);
    if (issue) throw Error(issue);
    const team = await directory();
    const person = team.people.find(
      (p) => p.id === team.ownerPersonId && !p.archived,
    );
    specs.verified = {
      by: person?.name || "Owner",
      at: now,
      version: drawingVersion(files),
    };
    delete specs.verify;
  }
}

// Clear checks in the same project revision as the PDF change. Reverting
// the set of files later (e.g. removing a replacement) must not revive a check.
export async function invalidateDrawingChecks(db, projectId, itemId) {
  if (!itemId) return;
  const row = await statement(
    db,
    "SELECT fields FROM engine_items WHERE project_id=? AND id=?",
    projectId,
    itemId,
  ).first();
  const fields = JSON.parse(row?.fields ?? "{}");
  const ops = fields.manufacturing?.operations;
  if (!ops?.some((op) => op.specs?.verified)) return;
  for (const op of ops) delete op.specs?.verified;
  return (writer) =>
    writer.update(
      "engine_items",
      { fields: JSON.stringify(fields) },
      { project_id: projectId, id: itemId },
    );
}
