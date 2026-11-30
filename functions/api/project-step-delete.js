import { commitProjectCommand, CommandConflict } from "./project-command.js";
import {
  instructionDeletePlan,
  instructionDeleteBlocked,
} from "./project-instruction-delete-plan.js";
import { finishInstructionDeletion } from "./project-instruction-delete-cleanup.js";
export async function stepDeletePreview(db, project, id) {
  const plan = await instructionDeletePlan(db, project, id);
  return {
    allowed: plan.allowed,
    reason: plan.allowed ? "" : instructionDeleteBlocked,
    counts: plan.counts,
    revision: project.revision,
  };
}
export async function deleteUnusedStep(env, input, project, id, data) {
  const db = env.WORKSHOP_DB,
    plan = await instructionDeletePlan(db, project, id);
  if (data.title !== plan.root.title)
    throw Error("Confirm the exact step title before deleting it.");
  if (!plan.allowed) throw new CommandConflict(instructionDeleteBlocked);
  if (plan.files.length && !env.PHOTOS)
    throw Object.assign(
      Error("File storage is unavailable. Nothing has been deleted."),
      { status: 503 },
    );
  for (const file of plan.files) {
    const head = await env.PHOTOS.head(file.key);
    if (
      head &&
      (head.size !== file.size || head.customMetadata?.sha256 !== file.sha256)
    )
      throw new CommandConflict(
        "An attached file changed or is unavailable. Reload before deleting.",
      );
  }
  const result = await commitProjectCommand(db, input, (w) => {
    for (const c of plan.conditions) w.require(c.sql, ...c.values);
    for (const [table, ids] of Object.entries(plan.ids))
      w.require(
        `(SELECT COUNT(*) FROM engine_${table} WHERE project_id=? AND id IN(SELECT value FROM json_each(?)))=?`,
        project.id,
        JSON.stringify(ids),
        ids.length,
      );
    w.insert("engine_instruction_deletions", {
      project_id: project.id,
      operation_id: input.operationId,
      actor_id: input.actorId,
      step_id: id,
      files: JSON.stringify(plan.files),
      created_at: w.createdAt,
    });
    w.deleteInstructionContents(plan.ids);
    return { deleted: true, stepId: id };
  });
  await finishInstructionDeletion(
    env,
    project.id,
    input.actorId,
    input.operationId,
  );
  return result;
}
