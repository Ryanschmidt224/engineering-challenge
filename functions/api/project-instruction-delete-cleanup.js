import { projectDeletionPrefixes } from "./project-delete-status.js";
import { rows, statement } from "./project-state.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { unreferencedStorageKeySQL } from "./project-storage-references.js";
export async function finishInstructionDeletion(
  env,
  projectId,
  actorId,
  operationId,
) {
  const db = env.WORKSHOP_DB,
    job = await statement(
      db,
      "SELECT * FROM engine_instruction_deletions WHERE project_id=? AND actor_id=? AND operation_id=?",
      projectId,
      actorId,
      operationId,
    ).first();
  if (!job || job.completed_at) return;
  try {
    if (!(await projectEngineSchemaReady(db))) throw Error("Schema changed.");
    const catalogue = !!(await statement(
      db,
      "SELECT name FROM sqlite_master WHERE type='table' AND name='workshop_attachments'",
    ).first());
    for (const file of JSON.parse(job.files)) {
      if (
        !projectDeletionPrefixes(projectId)
          .slice(0, 3)
          .some((prefix) => file.key.startsWith(prefix))
      )
        throw Error("Unexpected file ownership.");
      const allowed = await statement(
        db,
        `SELECT (${unreferencedStorageKeySQL("d.r2_key", { catalogue })}) AS allowed FROM(SELECT ? AS r2_key)d`,
        file.key,
      ).first();
      if (!allowed.allowed) throw Error("File acquired a reference.");
      const head = await env.PHOTOS.head(file.key);
      if (
        head &&
        (head.size !== file.size || head.customMetadata?.sha256 !== file.sha256)
      )
        throw Error("File identity changed.");
      await env.PHOTOS.delete(file.key);
    }
    await statement(
      db,
      "UPDATE engine_instruction_deletions SET completed_at=? WHERE project_id=? AND actor_id=? AND operation_id=? AND completed_at IS NULL",
      new Date().toISOString(),
      projectId,
      actorId,
      operationId,
    ).run();
  } catch {
    throw Object.assign(
      Error(
        "The instruction was removed, but its file deletion is paused. Retry this same deletion to finish.",
      ),
      { status: 503 },
    );
  }
}
export async function sweepInstructionDeletions(env) {
  if (!env.PHOTOS || !(await projectEngineSchemaReady(env.WORKSHOP_DB))) return;
  const jobs = await rows(
    env.WORKSHOP_DB,
    "SELECT * FROM engine_instruction_deletions WHERE completed_at IS NULL ORDER BY COALESCE(last_swept_at,created_at) LIMIT 5",
  );
  let failures = 0;
  for (const job of jobs) {
    try {
      await finishInstructionDeletion(
        env,
        job.project_id,
        job.actor_id,
        job.operation_id,
      );
    } catch {
      failures++;
    }
    await statement(
      env.WORKSHOP_DB,
      "UPDATE engine_instruction_deletions SET last_swept_at=? WHERE project_id=? AND operation_id=?",
      new Date().toISOString(),
      job.project_id,
      job.operation_id,
    ).run();
  }
}
