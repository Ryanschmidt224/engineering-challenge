// Approval and inventory use separate revision ledgers. Re-read the order
// demand after an approval, then let the inventory transaction fence the
// approved design again. A failed retry cannot undo the engineering decision.
import { workspaceFeatures } from "./workspace-features.js";
import { commitInventory } from "./inventory-store.js";
import { readDirectory } from "./team-directory.js";
import { statement } from "./project-state.js";

async function pending(db, ownerId, projectId, itemId, result) {
  if (
    !(await db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_routes'",
      )
      .first())
  )
    return;
  // An approval can unlock the current outside operation of an existing
  // job even when no customer demand is waiting on this revision.
  if (
    result.opId &&
    result.releaseId &&
    ["approved", "unchanged"].includes(result.status)
  ) {
    const head = await statement(
      db,
      `SELECT h.revision FROM inventory_routes r
      JOIN inventory_heads h ON h.owner_id=r.owner_id
      WHERE r.owner_id=? AND r.kind='batches'
        AND json_extract(r.payload,'$.recordType')='workOrder'
        AND json_extract(r.payload,'$.releaseId')=?
        AND coalesce(json_extract(r.payload,'$.completedAt'),'')=''
        AND coalesce(json_extract(r.payload,'$.cancelledAt'),'')=''
        AND (SELECT json_extract(o.value,'$.source')='outside'
           AND json_extract(o.value,'$.sourceOpId')=?
           AND json_extract(o.value,'$.awaitingApproval')=1
           FROM json_each(r.payload,'$.operations') o
           WHERE coalesce(json_extract(o.value,'$.progress.stage'),'')!='completed'
           ORDER BY o.key LIMIT 1) LIMIT 1`,
      ownerId,
      result.releaseId,
      result.opId,
    ).first();
    if (head)
      return {
        ...head,
        outsideApproval: { releaseId: result.releaseId, opId: result.opId },
      };
  }
  return statement(
    db,
    `SELECT h.revision FROM inventory_routes r
  JOIN inventory_heads h ON h.owner_id=r.owner_id
  JOIN inventory_records s ON s.owner_id=r.owner_id AND s.kind='items' AND s.id=json_extract(r.payload,'$.stockId')
  JOIN engine_part_keys k ON k.owner_id=h.owner_id AND k.project_id=? AND k.item_id=?
  WHERE r.owner_id=? AND r.kind='batches'
    AND json_extract(r.payload,'$.recordType')='replenishment'
    AND json_extract(r.payload,'$.quantity')>0
    AND (json_extract(s.payload,'$.partId')=k.part_id OR
    (json_extract(s.payload,'$.itemId')=k.item_id AND json_extract(s.payload,'$.projectId')=k.project_id))
    LIMIT 1`,
    projectId,
    itemId,
    ownerId,
  ).first();
}
export async function afterProductionDecision(
  result,
  env,
  ownerId,
  projectId,
  itemId,
) {
  const db = env.WORKSHOP_DB;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const head = await pending(db, ownerId, projectId, itemId, result);
      if (!head) break;
      const features = await workspaceFeatures(db);
      if (!features.inventory || !features.production || !features.automation)
        break;
      if (head.outsideApproval && !features.purchasing) break;
      const directory = await readDirectory(env, ownerId);
      const identity = {
        admin: true,
        ownerId,
        userId: ownerId,
        personId: directory.ownerPersonId,
        directory,
      };
      try {
        await commitInventory(
          db,
          identity,
          {
            action: "recheckReplenishment",
            operationId: crypto.randomUUID(),
            expectedRevision: head.revision,
          },
          () =>
            head.outsideApproval
              ? { outsideApproval: head.outsideApproval }
              : {},
        );
        break;
      } catch (error) {
        if (error.status !== 409 || attempt) throw error;
      }
    }
  } catch {
    // The pending entry remains durable for the next inventory mutation or
    // an explicit recheck in Manufacturing. Do not replay the project write.
    console.warn("Pending production requires a new inventory check.");
  }
  return result;
}
