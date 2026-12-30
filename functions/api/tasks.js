import { canOperate, canEdit } from "../../assets/department-access.js";
import { serialComponents } from "../../assets/serial-pairing.js";
import { isPartsOwner } from "./part-migration-store.js";
import { privateJson as json } from "./http.js";
import { materialReadiness } from "../../assets/work-order-stock.js";
import { taskSetup } from "./task-setup.js";
import {
  developmentTasks,
  updateDevelopmentTask,
} from "./project-development.js";
import {
  operationStatus,
  resolveEntry,
} from "../../assets/manufacturing/workflow.js";
import { routedTo, queued } from "../../assets/manufacturing/departments.js";
import { availableQueue, changeAssignment } from "./task-routing.js";
import { normalizeManufacturing } from "../../assets/manufacturing/model.js";
import { projectNumber } from "../../assets/project-identity.js";
import { itemSupply } from "../../assets/project-sourcing.js";
import {
  orderTasks,
  advanceOrderTask,
  advanceWorkOrderTask,
  advanceRouteTask,
  draftBatchesTask,
} from "./inventory.js";
import { taskHold } from "./work-holds.js";
import { loadInventory } from "./inventory-store.js";
import {
  assignment,
  batchTasks,
  releasedAt,
  routeLinks,
} from "./route-tasks.js";
import { workspaceFeatures } from "./workspace-features.js";
import { taskIdentity } from "./team.js";
import {
  commitProjectCommand,
  replayProjectCommand,
} from "./project-command.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import {
  expectedProject,
  itemContext,
  ownedProject,
  rows,
  statement,
  uuid,
} from "./project-state.js";

const fail = (status, message) => {
  throw Object.assign(Error(message), { status });
};
const personFor = (directory, op) =>
  resolveEntry(directory.people, op.assigneeId, op.assignee);
const displayName = ({ personId, directory }) =>
  directory.people.find((entry) => entry.id === personId)?.name || "Owner";
const actions = {
  issue: "Record material use",
  order: "Mark ordered",
  receive: "Mark received",
  complete: "Complete",
};
const stages = { order: "ordered", receive: "received", complete: "completed" };
const undo = {
  ordered: "Undo order",
  received: "Undo receipt",
  completed: "Reopen",
};
function stepName(identity, ops, index) {
  const op = ops[index];
  if (!op) return "";
  if (!identity.admin) return "Step " + (index + 1);
  return routedTo(op, personFor(identity.directory, op)) + " · " + op.title;
}
function canUndo(ops, index, linked, posted) {
  return (
    !!ops[index].progress &&
    !(posted && ops[index].progress.stage === "received") &&
    !ops.slice(index + 1).some((next) => next.progress || linked(next))
  );
}

// Single builds use the combined BOM quantity. Released work orders use
// their own quantity and the specific placement that authorized the run.
// A release from Parts survives retiring that placement. Include just its
// recorded original, never its old quantity or a new setup task.
const query = `WITH RECURSIVE active(project_id,id,item_id,quantity,unit) AS (
 SELECT o.project_id,o.id,o.item_id,o.quantity,o.unit FROM engine_occurrences o
 JOIN engine_projects p ON p.id=o.project_id WHERE p.owner_id=? AND p.restore_job_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM engine_project_deletions WHERE project_id=p.id)
 AND o.parent_id IS NULL AND o.removed_at IS NULL
 UNION ALL
 SELECT o.project_id,o.id,o.item_id,a.quantity*o.quantity,o.unit FROM active a
 JOIN engine_occurrences o ON o.project_id=a.project_id AND o.parent_id=a.id WHERE o.removed_at IS NULL
), totals AS (
 SELECT project_id,item_id,MIN(id) AS placement,SUM(quantity) AS quantity,unit,
 GROUP_CONCAT(id) FILTER (WHERE id IN (SELECT value FROM json_each(?))) AS batch_occurrences
 FROM active GROUP BY project_id,item_id,unit
), eligible AS (
 SELECT *,NULL AS retired FROM totals
 UNION ALL
 SELECT DISTINCT c.storage_id,c.item_id,NULL,NULL,NULL,NULL,coalesce(o.id,'')
 FROM json_each(?) job
 JOIN engine_company_parts c ON c.part_id=json_extract(job.value,'$[0]')
 JOIN engine_projects p ON p.id=c.storage_id AND p.owner_id=? AND p.restore_job_id IS NULL
 LEFT JOIN engine_occurrences o ON o.project_id=c.storage_id AND o.item_id=c.item_id AND o.id=json_extract(job.value,'$[1]')
 WHERE (o.removed_at IS NOT NULL OR json_extract(job.value,'$[1]') IS NULL)
 AND NOT EXISTS(SELECT 1 FROM engine_project_deletions d WHERE d.project_id=p.id)
), parts AS (
 SELECT project_id,item_id,MIN(placement) AS occurrence_id,GROUP_CONCAT(batch_occurrences) AS batch_occurrences,
 GROUP_CONCAT(retired) AS retired,
 GROUP_CONCAT(trim(printf('%.10g',quantity)||' '||unit), ' + ') AS quantity FROM eligible GROUP BY project_id,item_id
)
SELECT p.id AS project_id,p.name AS project_name,p.revision,n.project_number,
 i.id,i.name,i.part_number,t.quantity,t.occurrence_id,t.batch_occurrences,t.retired,k.part_id,
 (ls.project_id IS NOT NULL OR po.owner_id IS NOT NULL) AS standalone,
 CASE WHEN i.is_assembly=0 AND t.occurrence_id IS NOT NULL AND ls.project_id IS NULL AND po.owner_id IS NULL AND json_extract(i.fields,'$.manufacturing.workOrders') IS NOT 1
 THEN json_extract(i.fields,'$.manufacturing.operations') END AS operations
 FROM parts t JOIN engine_projects p ON p.id=t.project_id JOIN engine_project_numbers n ON n.project_id=p.id
 JOIN engine_items i ON i.project_id=p.id AND i.id=t.item_id
 LEFT JOIN engine_library_spaces ls ON ls.project_id=p.id
 LEFT JOIN engine_parts_owners po ON po.owner_id=p.owner_id
 LEFT JOIN engine_part_keys k ON k.project_id=p.id AND k.item_id=i.id AND k.owner_id=p.owner_id
 LEFT JOIN engine_selections s ON s.project_id=p.id AND s.id=i.id
 WHERE i.kind='part'
 AND ((ls.project_id IS NULL AND po.owner_id IS NULL AND json_array_length(i.fields,'$.manufacturing.operations')>0)
      OR t.batch_occurrences IS NOT NULL OR t.retired IS NOT NULL)
 AND COALESCE(json_extract(i.fields,'$.supply'),CASE WHEN s.id IS NULL THEN 'made' ELSE 'purchased' END)='made'
 ORDER BY n.project_number,i.part_number,i.name,i.id`;
export async function listTasks(db, identity, inventory) {
  const { ownerId, personId, admin, directory, userId } = identity;
  const people = directory.people
    .filter((person) => admin || person.id === personId)
    .map(({ id, name, archived, departments }) => ({
      id,
      name,
      archived,
      ...(departments?.length && { departments }),
    }));
  const tasks = [],
    activeParts = new Map();
  const state =
    inventory ??
    (db
      ? await loadInventory(db, ownerId, "tasks")
      : { batches: [], orders: [] });
  const { managed, received } = routeLinks(state);
  const placements = new Set(state.batches.map((b) => b.occurrenceId));
  const ordersByPart = new Map();
  for (const order of state.workOrders ?? []) {
    if (
      order.cancelledAt ||
      (directory.features?.inventory === false &&
        (order.stockId || order.materials?.length))
    )
      continue;
    const key = order.projectId + "/" + order.itemId;
    placements.add(order.occurrenceId);
    if (!ordersByPart.has(key)) ordersByPart.set(key, []);
    ordersByPart.get(key).push(order);
  }
  const scope = JSON.stringify([...placements]);
  const releases = JSON.stringify(
    [...state.batches, ...(state.workOrders ?? [])]
      .filter((job) => job.fromParts && job.partId && !job.cancelledAt)
      .map((job) => [job.partId, job.occurrenceId]),
  );
  for (const row of db
    ? await rows(db, query, ownerId, scope, releases, ownerId)
    : []) {
    const key = row.project_id + "/" + row.id;
    const linked = (op) => managed(row.project_id, row.id, op.id);
    if (row.batch_occurrences || row.retired !== null)
      activeParts.set(key, {
        name: row.project_name,
        number: projectNumber(row),
        partName: row.name,
        partNumber: row.part_number ?? "",
        partId: row.part_id,
        standalone: !!row.standalone,
        placements: new Set(row.batch_occurrences?.split(",")),
        // Keep an originally unplaced release distinct even if the part
        // acquires its first project placement later.
        retired: new Set(row.retired?.split(",").map((id) => id || null)),
      });
    if (row.operations)
      append(JSON.parse(row.operations).filter((op) => op.title));
    for (const order of ordersByPart.get(key) ?? []) {
      if (releasedAt(activeParts.get(key), order))
        append(order.operations, order);
    }

    // The setup never feeds this queue. A released snapshot retains its
    // original operations even after the part's setup has changed.
    function append(ops, order) {
      const fromParts = !!(order?.fromParts || row.standalone);
      const partId = order?.partId || row.part_id;
      for (const [i, op] of ops.entries()) {
        // A service draft owns the ordering step, not its component pick.
        // Keep that task visible until the assigned operator has issued stock.
        if (
          linked(op) &&
          !(
            order?.assembly &&
            operationStatus(ops, op).bucket === "ready" &&
            materialReadiness(order).issue
          )
        )
          continue;
        const { person, vendor, blocked } = assignment(directory, op);
        const status = operationStatus(ops, op);
        const hold = order && op.reviewHold;
        const canClaim =
          !hold && availableQueue(identity, op, status.bucket === "ready");
        if (
          !admin &&
          !canClaim &&
          (!person || person.id !== personId || person.archived)
        )
          continue;
        const history = op.progress?.events ?? [];
        const events =
          order && !admin
            ? history.map(({ stage, at }) => ({ stage, at }))
            : history;
        // Only the operator of a released task receives that operation's
        // instructions. Stock identifiers, pricing and other operations stay private.
        const assigned =
          admin || (!person?.archived && person?.id === personId);
        const showSetup =
          order &&
          assigned &&
          !hold &&
          !op.awaitingApproval &&
          status.bucket !== "upcoming";
        const materials =
          (order?.autoRelease || order?.plannedMaterial || order?.assembly) &&
          assigned &&
          !hold &&
          status.bucket === "ready"
            ? (order.materials || []).map(
                ({
                  stockId,
                  required,
                  reserved,
                  consumed,
                  unit,
                  name,
                  location,
                }) => {
                  const part = order.assembly?.components.find(
                    (c) => c.stockId === stockId,
                  );
                  return {
                    required,
                    reserved,
                    consumed,
                    unit,
                    name,
                    location,
                    ...(part && {
                      partNumber: part.partNumber,
                      revision: part.revision,
                      released: !!part.releaseId,
                    }),
                  };
                },
              )
            : [];
        const { shortage, issue } = materialReadiness({
          materials,
          assembly: order?.assembly,
          autoRelease: order?.autoRelease,
          plannedMaterial: order?.plannedMaterial,
        });
        const problem =
          hold ||
          (shortage ? "Waiting for material to be reserved." : "") ||
          (status.bucket === "completed" || queued(op) ? "" : blocked);
        const action =
          problem || queued(op) ? null : issue ? "issue" : status.action;
        const previous = ops[i - 1]?.progress?.events.at(-1)?.at || "";
        const quantity = order
          ? order.quantity + " " + order.unit
          : row.quantity;
        tasks.push({
          ...(order && {
            ...taskHold(order, op, admin),
            ...(showSetup &&
              !problem && { setup: taskSetup(op, order.templates || []) }),
            ...(materials.length && { materials }),
            ...(order.assembly && {
              assembly: true,
              ...(i === ops.length - 1 &&
                action === "complete" && {
                  serialComponents: serialComponents(order),
                }),
            }),
            workOrderId: order.id,
            workOrderNumber: order.number,
            ...(order.releaseId
              ? { releaseLevel: order.releaseLevel }
              : { draftLevel: order.draftLevel }),
            orderQuantity: order.quantity,
            tracksStock: !!order.stockId,
            unit: order.unit,
            stepCount: ops.length,
          }),
          projectId: row.project_id,
          projectName: fromParts ? "Parts" : row.project_name,
          projectNumber: fromParts ? "" : projectNumber(row),
          ...(fromParts && { fromParts }),
          ...(partId && { partId }),
          itemId: row.id,
          occurrenceId: order ? order.occurrenceId : row.occurrence_id,
          partNumber: order?.partNumber ?? row.part_number ?? "",
          partName: order?.partName ?? row.name,
          opId: op.id,
          title: op.title,
          position: i + 1,
          quantity: quantity === "1 pcs" ? "1 pc" : quantity,
          source: op.source,
          ...(op.department && { department: op.department }),
          ...(canClaim && { canClaim: true }),
          ...(admin && !op.progress && { canAssign: true }),
          assignee: person?.name || op.assignee || "",
          assigneeId: person?.id ?? null,
          vendor: vendor?.name || op.vendor || "",
          ...status,
          label: hold
            ? "Revision hold"
            : shortage
              ? "Needs material"
              : queued(op) && status.bucket === "ready"
                ? "In queue"
                : problem && status.bucket === "ready"
                  ? !person || person.archived
                    ? "Needs assignee"
                    : "Needs vendor"
                  : status.label,
          action:
            admin || canOperate(taskUser(identity), op, !!order?.assembly)
              ? action
              : "",
          actionLabel:
            admin || canOperate(taskUser(identity), op, !!order?.assembly)
              ? actions[action] || ""
              : "",
          blocked:
            hold && !admin
              ? "Contact the owner about the revision hold."
              : admin || shortage
                ? problem
                : problem
                  ? "Contact the owner to update this assignment."
                  : "",
          next: stepName(identity, ops, i + 1),
          waitingFor: stepName(identity, ops, i - 1),
          revision: order ? state.revision : row.revision,
          notificationId:
            status.bucket === "ready" && !problem
              ? [
                  row.project_id,
                  row.id,
                  op.id,
                  person?.id || op.department,
                  previous,
                ].join("/")
              : "",
          completedAt:
            status.bucket === "completed" ? (events.at(-1)?.at ?? null) : null,
          events,
          undoLabel:
            !order &&
            admin &&
            canUndo(ops, i, linked, received(row.project_id, row.id, op.id))
              ? undo[op.progress.stage]
              : "",
        });
      }
    }
  }
  return {
    admin,
    personId,
    userId,
    displayName: displayName(identity),
    people,
    tasks: tasks.concat(
      batchTasks(state, identity, activeParts),
      await developmentTasks(db, identity),
    ),
  };
}
export async function updateTask(db, identity, body) {
  const {
    projectId,
    itemId,
    occurrenceId,
    opId,
    action,
    operationId,
    expectedRevision,
  } = body ?? {};
  if (
    ![
      projectId,
      itemId,
      occurrenceId,
      opId,
      operationId,
      expectedRevision,
    ].every(uuid) ||
    ![
      "order",
      "receive",
      "complete",
      "undo",
      "receiveAndComplete",
      "assign",
      "claim",
    ].includes(action)
  )
    fail(400, "Choose a task and a valid action.");
  const { admin, personId, userId, ownerId, directory } = identity;
  const finishReceipt = action === "receiveAndComplete";
  if (action === "assign" && !admin)
    fail(403, "Only the owner can assign tasks.");
  const route =
    action === "assign"
      ? { department: body.department, assigneeId: body.assigneeId }
      : {};
  if (
    action === "assign" &&
    (typeof route.department !== "string" ||
      typeof route.assigneeId !== "string")
  )
    fail(400, "Choose a department or a person.");
  if (!admin && finishReceipt)
    fail(403, "Only the owner can finish work from Manufacturing.");
  if (!admin && action === "undo") fail(403, "Only the owner can reopen work.");
  const input = {
    projectId,
    operationId,
    expectedRevision,
    actorId: ownerId,
    payload: {
      path: "/api/tasks",
      ...route,
      userId,
      personId,
      itemId,
      occurrenceId,
      opId,
      action,
    },
  };
  // A stale project task cannot post setup progress once this owner's work
  // comes from released orders. The order and batch handlers stay separate.
  if (await isPartsOwner(db, ownerId))
    fail(409, "Open the released work order to update this operation.");
  const project = await ownedProject(db, projectId, ownerId);
  const { item } = await itemContext(db, projectId, itemId, { occurrenceId });
  const selection = await statement(
    db,
    "SELECT id FROM engine_selections WHERE project_id=? AND id=?",
    projectId,
    itemId,
  ).first();
  const ops =
    item.fields.manufacturing?.operations.filter((op) => op.title) ?? [];
  const index = ops.findIndex((op) => op.id === opId),
    op = ops[index];
  if (
    !op ||
    item.fields.manufacturing?.workOrders === true ||
    item.kind !== "part" ||
    item.is_assembly ||
    itemSupply(item, selection) !== "made"
  )
    fail(404, "Task unavailable.");
  const { person, blocked } = assignment(directory, op);
  if (
    !admin &&
    !(
      action === "claim" &&
      availableQueue(identity, op, operationStatus(ops, op).bucket === "ready")
    ) &&
    (!person || person.id !== personId || person.archived)
  )
    fail(404, "Task unavailable.");
  if (!admin && !canOperate(taskUser(identity), op))
    fail(403, "This task is view-only for your departments.");
  const previous = await replayProjectCommand(db, input);
  if (previous) return previous.result;
  expectedProject(project, input);
  const { managed, received } = routeLinks(
    await loadInventory(db, ownerId, "tasks"),
  );
  const linked = (step) => managed(projectId, itemId, step.id);
  if (linked(op))
    fail(409, "Use the linked batch or purchase order to record progress.");
  const events = [...(op.progress?.events ?? [])];
  if (action === "assign" || action === "claim") {
    changeAssignment(
      identity,
      op,
      { action, ...route },
      operationStatus(ops, op).bucket === "ready",
    );
  } else if (action === "undo") {
    const posted = received(projectId, itemId, opId);
    if (!canUndo(ops, index, linked, posted))
      fail(
        409,
        posted && op.progress?.stage === "received"
          ? "A posted purchase order receipt cannot be undone here."
          : "Undo the later operation first.",
      );
    events.pop();
  } else {
    if (blocked)
      fail(
        409,
        admin ? blocked : "Contact the owner to update this assignment.",
      );
    const transition = finishReceipt ? "receive" : action;
    if (operationStatus(ops, op).action !== transition)
      fail(409, "This step is not ready for that action. Refresh tasks.");
    const stamp = { at: new Date().toISOString(), by: displayName(identity) };
    events.push({ stage: stages[transition], ...stamp });
    if (finishReceipt) events.push({ stage: "completed", ...stamp });
    // Bind previously name-only plans to this person at the first recorded action.
    op.assigneeId = person.id;
  }
  if (events.length) op.progress = { stage: events.at(-1).stage, events };
  else delete op.progress;
  try {
    item.fields.manufacturing = normalizeManufacturing(
      item.fields.manufacturing,
    );
  } catch {
    fail(
      409,
      "This plan could not store task history. Ask the owner to check its size and details.",
    );
  }
  return commitProjectCommand(db, input, (writer) => {
    writer.require(
      "NOT EXISTS(SELECT 1 FROM engine_parts_owners WHERE owner_id=?)",
      ownerId,
    );
    writer.update(
      "engine_items",
      { fields: JSON.stringify(item.fields) },
      { project_id: projectId, id: itemId },
    );
    return {
      next:
        action === "complete" || finishReceipt
          ? stepName(identity, ops, index + 1)
          : "",
      // Let the owner patch only the server-controlled fields in an open part.
      ...(admin && {
        assigneeId: op.assigneeId,
        progress: op.progress ?? null,
      }),
    };
  });
}
// Pending demand is an owner's administrative check, never a released
// operation. Keep the full customer order and material ledger out of My Work.
async function releaseChecks(db, identity) {
  if (
    !(await db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory_routes'",
      )
      .first())
  )
    return [];
  return rows(
    db,
    `SELECT s.id AS stockId, json_extract(s.payload,'$.sku') AS partNumber,
    json_extract(s.payload,'$.name') AS partName, json_extract(r.payload,'$.reason') AS reason
    FROM inventory_routes r
    JOIN inventory_records s ON s.owner_id=r.owner_id AND s.kind='items' AND s.id=json_extract(r.payload,'$.stockId')
    WHERE r.owner_id=? AND r.kind='batches' AND json_extract(r.payload,'$.recordType')='replenishment'
      AND json_extract(r.payload,'$.quantity')>0
    ORDER BY partNumber`,
    identity.ownerId,
  );
}
export async function handleTasks(request, env) {
  if (!["GET", "POST"].includes(request.method))
    return json({ error: "Method not allowed" }, 405);
  if (
    request.method === "POST" &&
    request.headers.get("origin") !== new URL(request.url).origin
  )
    return json({ error: "Invalid request origin" }, 403);
  try {
    const identity = await taskIdentity(request, env);
    if (!identity) return json({ error: "Sign in to see your tasks." }, 401);
    const db = env.WORKSHOP_DB;
    // Only the authenticated project workspace owns schema initialization.
    const [
      schemaReady,
      { team, production, purchasing, inventory, automation },
    ] = await Promise.all([
      projectEngineSchemaReady(db),
      workspaceFeatures(db),
    ]);
    const visibility = { team, production, purchasing, inventory, automation };
    identity.directory = { ...identity.directory, features: visibility };
    if (!team && (!identity.admin || !production)) {
      if (request.method === "POST")
        fail(409, "My Work is off in Website settings.");
      return json({
        admin: identity.admin,
        paused: true,
        visibility,
        tasks: [],
        people: [],
      });
    }
    if (request.method === "GET") {
      const state = await loadInventory(db, identity.ownerId, "tasks");
      const [data, purchases] = await Promise.all([
        listTasks(schemaReady ? db : null, identity, state),
        purchasing || production ? orderTasks(db, identity, state) : [],
      ]);
      data.visibility = visibility;
      if (!production)
        data.tasks = data.tasks.filter((t) => t.source === "development-test");
      if (purchasing) data.tasks.push(...purchases);
      else if (purchases.some((t) => t.routeOrder && t.bucket === "ready"))
        data.waitingOnPurchasing = true;
      if (!team) data.people = [];
      for (const task of data.tasks) {
        if (!team) {
          task.canAssign = task.canClaim = false;
          delete task.department;
          delete task.assignee;
        }
        if (!inventory) delete task.materials;
        if (!purchasing) {
          delete task.vendor;
          delete task.orderNumber;
          delete task.paperwork;
        }
      }
      if (
        identity.admin &&
        schemaReady &&
        inventory &&
        production &&
        automation
      )
        data.releaseChecks = await releaseChecks(db, identity);
      return json(data);
    }
    const raw = await request.text();
    // A pick list or serialized receipt can span the entire BOM. Bound
    // those requests by the inventory limit and keep other tasks small.
    if (raw.length > 256000) return json({ error: "Request too large" }, 413);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid task request" }, 400);
    }
    if (
      raw.length > 16000 &&
      !(
        body?.action === "advanceWorkOrder" &&
        (body.transition === "issue" || body.transition === "complete")
      )
    )
      return json({ error: "Request too large" }, 413);
    if (!team && ["claim", "assign"].includes(body?.action))
      fail(409, "Team management is off in Website settings.");
    if (body?.source !== "development-test" && !body?.orderId && !production)
      fail(409, "Production management is off in Website settings.");
    if (body?.workOrderId && ["claim", "assign"].includes(body.action)) {
      const {
        action,
        workOrderId,
        opId,
        operationId,
        expectedRevision,
        department,
        assigneeId,
      } = body;
      if (
        ![workOrderId, opId, operationId, expectedRevision].every(uuid) ||
        (action === "assign" &&
          (typeof department !== "string" || typeof assigneeId !== "string"))
      )
        fail(400, "Choose a work order operation.");
      const result = await advanceWorkOrderTask(db, identity, {
        action,
        workOrderId,
        opId,
        operationId,
        expectedRevision,
        department,
        assigneeId,
      });
      return json({ revision: result.revision });
    }
    if (body?.action === "advanceWorkOrder") {
      const {
        action,
        workOrderId,
        opId,
        transition,
        operationId,
        expectedRevision,
        good,
      } = body;
      if (
        ![workOrderId, opId, operationId, expectedRevision].every(uuid) ||
        !["order", "receive", "complete", "issue"].includes(transition)
      )
        fail(400, "Choose a work order and a valid action.");
      const result = await advanceWorkOrderTask(db, identity, {
        action,
        workOrderId,
        opId,
        transition,
        operationId,
        expectedRevision,
        ...(good !== undefined && { good }),
        ...(transition === "issue" &&
          body.inputs !== undefined && { inputs: body.inputs }),
        ...(transition === "complete" &&
          body.trace !== undefined && { trace: body.trace }),
      });
      return json({
        revision: result.revision,
        next: identity.admin ? (result.next ?? "") : "",
      });
    }
    if (["advanceBatch", "draftBatches"].includes(body?.action)) {
      const { batchIds, operationId, expectedRevision, action } = body;
      const apply =
        action === "draftBatches" ? draftBatchesTask : advanceRouteTask;
      return json(
        await apply(db, identity, {
          batchIds,
          operationId,
          expectedRevision,
          action,
        }),
      );
    }
    if (uuid(body?.orderId))
      return json(await advanceOrderTask(db, identity, body));
    if (!schemaReady)
      return json({ error: "Open Projects before updating tasks." }, 409);
    if (!production && body?.source !== "development-test")
      fail(409, "Production management is off in Website settings.");
    if (
      body?.source === "development-test" &&
      !identity.admin &&
      !canEdit(taskUser(identity), "Engineering")
    )
      fail(403, "Engineering access is required.");
    if (body?.source === "development-test")
      return json(await updateDevelopmentTask(db, identity, body));
    return json(await updateTask(db, identity, body));
  } catch (error) {
    if (error.status === 404) return json({ error: "Task unavailable." }, 404);
    if (error.status === 409) return json({ error: error.message }, 409);
    if (error.status === 400 || error.status === 403)
      return json({ error: error.message }, error.status);
    return json(
      { error: "Tasks are temporarily unavailable. Please try again." },
      503,
    );
  }
}

function taskUser(identity) {
  const member = identity.directory.people.find(
    (p) => p.id === identity.personId && !p.archived,
  );
  return { teamMember: !!member, departments: member?.departments ?? [] };
}
