// Approval and inventory use separate revision ledgers. Re-read the order
// demand after an approval, then let the inventory transaction fence the
// approved design again. A failed retry cannot undo the engineering decision.
import { commitInventory } from "./inventory-store.js";
import { readDirectory } from "./team-directory.js";
import { statement } from "./project-state.js";

async function pending(db, ownerId, projectId, itemId) {
  if (
    !(await db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_routes'",
      )
      .first())
  )
    return;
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
      const head = await pending(db, ownerId, projectId, itemId);
      if (!head) break;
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
          () => ({}),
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
