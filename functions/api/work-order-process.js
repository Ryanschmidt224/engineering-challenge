import {
  manufacturingReferences,
  newManufacturingSetup,
  normalizeManufacturing,
  normalizeManufacturingTemplates,
  supportedManufacturingPhoto,
  MAX_OPERATIONS,
} from "../../assets/manufacturing/model.js";
import { operationStarted } from "../../assets/manufacturing/workflow.js";
import { rows } from "./project-state.js";

function step(title, team) {
  const owner = team.people.find(
    (p) => p.id === team.ownerPersonId && !p.archived,
  );
  return {
    id: crypto.randomUUID(),
    title,
    source: "in-house",
    details: [],
    ...(owner && { assignee: owner.name, assigneeId: owner.id }),
  };
}

export function blankSetup(title, team) {
  return normalizeManufacturing({
    ...newManufacturingSetup(),
    operations: [step(title, team)],
  });
}

// The browser supplies instruction content and ordering only. Identity,
// actuals, assignment, approvals and receipt history belong to the ledger.
export async function changeProcess(db, state, job, process, team, linkedLine) {
  if (
    job.releaseId ||
    job.reviewHold ||
    job.autoRelease ||
    job.operations.some((op) => op.reviewHold || op.awaitingApproval)
  )
    throw Error("Use the part revision process for approved or held work.");
  if (
    !Array.isArray(process?.steps) ||
    !process.steps.length ||
    process.steps.length > MAX_OPERATIONS
  )
    throw Error(
      "Keep at least one operation and at most " + MAX_OPERATIONS + ".",
    );
  const original = new Map(job.operations.map((op) => [op.id, op]));
  const operations = process.steps.map((input) => {
    let op = original.get(input.id);
    if (!op) {
      if (input.id !== null) throw Error("This operation is not on the order.");
      op = { ...step(input.title, team), sourceOpId: crypto.randomUUID() };
    }
    return {
      ...op,
      title: input.title,
      details: input.details,
      setups: input.setups,
    };
  });
  const plan = normalizeManufacturing({
    ...newManufacturingSetup(),
    operations: operations.map(({ progress, ...op }) => op),
  });
  const fields = (op) => ({
    title: op.title,
    details: op.details,
    setups: op.setups || [],
  });
  for (const [index, op] of job.operations.entries()) {
    const next = plan.operations[index];
    // Operators can document a prototype as they go. Its name and position
    // must stay with the work already recorded against this operation ID.
    if (operationStarted(op) && (next?.id !== op.id || next.title !== op.title))
      throw Object.assign(
        Error("Keep started operations in place with their original names."),
        { status: 409 },
      );
    if (op.progress || linkedLine(state, job, op)) {
      if (
        next?.id !== op.id ||
        JSON.stringify(fields(next)) !== JSON.stringify(fields(op))
      )
        throw Error(
          "Keep started, completed and purchased operations in place.",
        );
    } else if (
      !operations.some((row) => row.id === op.id) &&
      (op.note || op.workStatus)
    )
      throw Error("Keep operations with recorded work or notes.");
  }
  if (!operations.some((op) => !op.progress))
    throw Error("Keep an open operation to finish this order.");
  for (const [i, clean] of plan.operations.entries()) {
    if (!clean.title) throw Error("Name each operation.");
    Object.assign(operations[i], fields(clean));
  }
  const templates = normalizeManufacturingTemplates([
    ...(job.templates || []),
    ...(process.templates || []),
  ]);
  const used = manufacturingReferences(plan, "instructions");
  const retained = templates.filter((row) => used.includes(row.id));
  if (used.length !== retained.length)
    throw Error("Missing instruction template.");
  const photos = manufacturingReferences(plan, "photo");
  if (photos.length) {
    const found = await rows(
      db,
      "SELECT content_type FROM engine_files WHERE project_id=? AND state='ready' AND id IN (SELECT value FROM json_each(?))",
      job.projectId,
      JSON.stringify(photos),
    );
    if (
      found.length !== photos.length ||
      found.some((row) => !supportedManufacturingPhoto(row.content_type))
    )
      throw Error("Choose an uploaded photo from this project.");
  }
  job.templates = retained;
  job.operations = operations;
  job.processModified = true;
}
