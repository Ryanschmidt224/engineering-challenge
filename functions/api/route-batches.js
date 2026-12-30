import { canProduce, requireAccess } from "./inventory-access.js";
// Workflow state lives in the revisioned inventory ledger. Only commands
// below can change progress, stock, or the history of a started batch.
import {
  operationStatus,
  resolveEntry,
} from "../../assets/manufacturing/workflow.js";
import { destination } from "../../assets/manufacturing/route-step.js";
import { hasDestination } from "../../assets/manufacturing/template-model.js";
import { projectNumber } from "../../assets/project-identity.js";
import { itemSupply } from "../../assets/project-sourcing.js";
import { matchStock } from "../../assets/inventory-client.js";
import { applyInventory } from "./inventory-model.js";
import { productionDesign, productionRef } from "./inventory-parts.js";
import { inventorySource } from "./inventory-source.js";
import { itemContext, ownedProject, statement, uuid } from "./project-state.js";
import { validateSteps } from "./route-templates.js";

function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}
function field(value, max, name) {
  if (value == null) return "";
  if (
    typeof value !== "string" ||
    value.length > max ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    fail("Use up to " + max + " characters for " + name + ".");
  return value.trim();
}
const current = (batch) => batch.steps[batch.index];
const key = (str) => str.trim().normalize("NFKC").toLowerCase();
function lotLabel(state, command) {
  const taken = new Set(
    state.batches
      .filter((b) =>
        b.partId && command.partId
          ? b.partId === command.partId
          : b.projectId === command.projectId && b.itemId === command.itemId,
      )
      .map((b) => key(b.lot)),
  );
  let lot = field(command.lot, 80, "the lot number");
  if (!lot) {
    let serial = state.batches.length + 1;
    do {
      lot = "LOT-" + String(serial++).padStart(4, "0");
    } while (taken.has(key(lot)));
  }
  if (taken.has(key(lot)))
    fail(
      "That lot already exists for this part. Choose a different lot number.",
      409,
    );
  return lot;
}

function selectOp(state, item, opId) {
  if (!opId) return null;
  if (item.fields.manufacturing?.workOrders)
    fail("Select a work order to run this operation.", 409);
  const operations = item.fields.manufacturing?.operations ?? [];
  const op = operations.find((row) => row.id === opId && row.title);
  if (!op) fail("Save the manufacturing operation first.", 409);
  const matches = (row) =>
    row.projectId === item.project_id &&
    row.itemId === item.id &&
    row.opId === op.id;
  if (state.batches.some((b) => !b.completedAt && matches(b)))
    fail("This operation already has a batch in progress.", 409);
  if (
    state.orders.some(
      (o) =>
        o.routeOrder &&
        ["draft", "ordered", "partial"].includes(o.status) &&
        o.lines.some(
          (l) => !l.batchId && matches(l) && l.received < l.quantity,
        ),
    )
  )
    fail("This operation already belongs to an open purchase order.", 409);
  if (
    op.progress?.stage !== "completed" &&
    (op.progress || operationStatus(operations, op).bucket !== "ready")
  )
    fail(
      "Finish earlier work or resolve this operation’s existing progress before starting a batch.",
      409,
    );
  return op;
}

// An assignment or destination override can never replace the template's
// action, change step order or modify a completed step.
function snapshot(original, overrides, team, start = 0) {
  const edits = overrides ?? original;
  if (!Array.isArray(edits) || edits.length !== original.length)
    fail("Keep the original batch steps.");
  const pending = original.slice(start).map((s, i) => {
    const v = edits[i + start];
    if (!v || v.id !== s.id || (v.kind != null && v.kind !== s.kind))
      fail("Keep the original batch steps and order.");
    return {
      ...s,
      ownerId: v.ownerId ?? s.ownerId,
      owner: v.owner ?? (v.ownerId === "" ? "" : s.owner),
      place: v.place ?? s.place,
    };
  });
  return [...original.slice(0, start), ...validateSteps(pending, team)];
}

// A pickup before the PO can be raw material collection. It cannot receive
// this order. The second pickup confirmation is the physical return.
function receiptIndex(steps) {
  const buy = steps.findIndex((s) => s.kind === "buy");
  const pickup = steps.findIndex((s, i) => i > buy && s.kind === "pickup");
  if (pickup >= 0) return pickup;
  const paper = steps.findIndex((s, i) => i > buy && s.kind === "paper");
  return paper >= 0 ? paper : steps.length - 1;
}

function validateRoute(steps) {
  if (steps.filter((s) => s.kind === "stock").length > 1)
    fail("Put a batch into stock only once.");
  if (!steps.some((s) => s.kind === "buy")) return;
  if (steps.filter((s) => s.kind === "buy").length > 1)
    fail("Use one purchase order per batch.");
  const due = receiptIndex(steps);
  if (["buy", "deliver", "ready"].includes(steps[due].kind))
    fail(
      "Add a receipt step after ordering or vendor notification, such as Pick up & return or Complete paperwork.",
    );
  const stock = steps.findIndex((s) => s.kind === "stock");
  if (
    stock >= 0 &&
    (stock < due || steps.slice(stock + 1).some((s) => s.kind === "pickup"))
  )
    fail("Move Put into stock after the return or receipt step.");
}

export async function startBatch(
  db,
  identity,
  state,
  command,
  team,
  now,
  revisions = new Map(),
) {
  requireAccess(canProduce(identity, false));
  const { projectId, itemId, occurrenceId, fromParts } = await productionRef(
    db,
    identity.ownerId,
    command,
  );
  const { templateId, quantity, opId = "" } = command;
  if (
    ![projectId, itemId, templateId].every(uuid) ||
    (opId && !uuid(opId)) ||
    (occurrenceId && !uuid(occurrenceId))
  )
    fail("Choose a saved part and a template.");
  const template = state.templates.find(
    (t) => t.id === templateId && !t.archived && !t.draft,
  );
  if (!template) fail("Choose a complete, active template.", 409);
  const steps = snapshot(template.steps, command.steps, team);
  validateRoute(steps);
  const source = await inventorySource(
    db,
    identity.ownerId,
    {
      projectId,
      itemId,
      partId: command.partId,
      unit: command.unit,
    },
    { projectBuild: !fromParts },
  );
  const project = await ownedProject(db, projectId, identity.ownerId);
  const { item, occurrence } = await itemContext(db, projectId, itemId, {
    occurrenceId,
  });
  const selection = await statement(
    db,
    "SELECT id FROM engine_selections WHERE project_id=? AND id=?",
    projectId,
    itemId,
  ).first();
  if (
    item.kind !== "part" ||
    item.is_assembly ||
    itemSupply(item, selection) !== "made" ||
    occurrence.unit !== source.unit
  )
    fail("Choose an active made-in-house part in its original unit.", 409);
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > 1e9 ||
    Math.round(quantity * 1e4) / 1e4 !== quantity
  )
    fail(
      "Enter a positive batch quantity up to 1,000,000,000 with at most four decimal places.",
    );
  if (key(source.unit) === "pcs" && !Number.isInteger(quantity))
    fail("Enter a whole number of pieces.");
  revisions.set(projectId, project.revision);
  const design = await productionDesign(db, project, item, revisions, command);
  // A batch advances its own saved route. Never write its progress into
  // an unrelated operation in the editable draft.
  if (design.release && opId)
    fail(
      "Use a work order for a released operation or start a part-only batch.",
      409,
    );
  const op = selectOp(state, item, opId);
  const vendorId = command.vendorId ?? (op?.vendorId || template.vendorId);
  const vendor = resolveEntry(
    team.vendors,
    vendorId,
    command.vendorId === "" ? "" : op?.vendor || template.vendor,
  );
  if (
    (vendorId ||
      steps.some((s) =>
        ["buy", "deliver", "ready", "pickup"].includes(s.kind),
      )) &&
    (!vendor || vendor.archived)
  )
    fail("Choose an active vendor for outside work.");
  const price =
    op?.partCost ?? (op?.batchCost != null ? op.batchCost / quantity : null);
  const batch = {
    id: crypto.randomUUID(),
    projectId,
    itemId,
    occurrenceId: occurrence.id,
    partId: source.partId,
    ...(fromParts && { fromParts }),
    sourceRevision: project.revision,
    projectName: project.name,
    projectNumber: projectNumber(project),
    ...design.stamp,
    admissionLevel:
      design.release?.admissionLevel ?? design.release?.level ?? 0,
    ...(design.release && {
      manufacturing: design.release.manufacturing,
      templates: design.release.templates,
    }),
    partName: design.item.name,
    partNumber: design.item.part_number,
    productId: source.productId,
    sku: source.sku,
    unit: source.unit,
    quantity,
    lot: lotLabel(state, {
      projectId,
      itemId,
      partId: source.partId,
      lot: command.lot,
    }),
    opId: op?.id || "",
    opTitle: op?.title || "",
    unitCents: price == null ? null : Math.round(price * 100),
    templateId,
    templateName: template.name,
    vendorId: vendor?.id || "",
    vendor: vendor?.name || "",
    steps,
    index: 0,
    transit: false,
    location:
      field(command.location, 100, "the starting location") ||
      "Starting location",
    paperwork: steps[0].kind === "buy" ? "Ready for PO" : "No PO yet",
    events: [],
    orderId: "",
    orderNumber: "",
    lineId: "",
    stockId: "",
    createdAt: now,
    updatedAt: now,
    completedAt: "",
  };
  state.batches.push(batch);
  return { batchId: batch.id };
}

function selectBatches(state, ids, identity) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 40 ||
    !ids.every(uuid) ||
    new Set(ids).size !== ids.length
  )
    fail("Choose between 1 and 40 distinct batches.");
  return ids.map((id) => {
    const b = state.batches.find((b) => b.id === id);
    if (
      !b ||
      (!identity.admin &&
        (!identity.personId || current(b)?.ownerId !== identity.personId))
    )
      fail("Batch unavailable.", 404);
    return b;
  });
}

// Validate every selected batch under its original owner. Follow parent links
// all the way to a live root, so archived assemblies do not leave active jobs.
export async function validateActiveBatches(
  db,
  identity,
  state,
  command,
  validated,
) {
  const batches = selectBatches(
    state,
    command.action === "editBatch"
      ? [command.batchId]
      : (command.batchIds ?? [command.batchId]),
    identity,
  );
  await validateRouteSources(db, identity.ownerId, batches, validated);
}

export async function validateRouteSources(
  db,
  ownerId,
  batches,
  validated = new Map(),
) {
  if (!batches.length) return;
  const refs = batches.map((b) => [
    b.projectId,
    b.occurrenceId,
    b.itemId,
    b.unit,
    b.fromParts ? b.partId : null,
  ]);
  const { results } = await statement(
    db,
    `WITH RECURSIVE live(project_id, parent_id, revision) AS (
    SELECT p.id,CASE WHEN c.part_id IS NULL THEN o.parent_id END,p.revision FROM json_each(?) j
    JOIN engine_projects p ON p.id=json_extract(j.value,'$[0]')
    JOIN engine_items i ON i.project_id=p.id AND i.id=json_extract(j.value,'$[2]')
    LEFT JOIN engine_occurrences o ON o.project_id=p.id AND o.item_id=i.id
      AND o.id=json_extract(j.value,'$[1]') AND o.unit=json_extract(j.value,'$[3]')
    LEFT JOIN engine_selections s ON s.project_id=p.id AND s.id=i.id
    LEFT JOIN engine_company_parts c ON c.storage_id=p.id AND c.item_id=i.id AND c.part_id=json_extract(j.value,'$[4]')
    WHERE p.owner_id=? AND p.restore_job_id IS NULL
      AND (o.removed_at IS NULL OR c.part_id IS NOT NULL)
      AND (o.id IS NOT NULL OR (c.part_id IS NOT NULL AND json_extract(j.value,'$[1]') IS NULL
        AND json_extract(j.value,'$[3]')='pcs'))
      AND i.kind='part'
      AND COALESCE(json_extract(i.fields,'$.supply'),CASE WHEN s.id IS NULL THEN 'made' ELSE 'purchased' END)='made'
      AND NOT EXISTS(SELECT 1 FROM engine_project_deletions WHERE project_id=p.id)
    UNION ALL
    SELECT o.project_id,o.parent_id,a.revision FROM live a
    JOIN engine_occurrences o ON o.project_id=a.project_id AND o.id=a.parent_id WHERE o.removed_at IS NULL
  ) SELECT project_id,revision FROM live WHERE parent_id IS NULL`,
    JSON.stringify(refs),
    ownerId,
  ).all();
  if (results.length !== refs.length)
    fail("Review the original part placements before updating this job.", 409);
  for (const { project_id, revision } of results) {
    if (validated.has(project_id) && validated.get(project_id) !== revision)
      fail(
        "The linked project changed. Refresh and review its operations.",
        409,
      );
    validated.set(project_id, revision);
  }
}

export function editBatch(state, command, team, now) {
  const [b] = selectBatches(state, [command.batchId], { admin: true });
  if (b.completedAt) fail("A finished batch cannot be edited.", 409);
  if (!Array.isArray(command.steps)) fail("Choose the batch assignments.");
  const steps = snapshot(b.steps, command.steps, team, b.index);
  const ownerId = steps[b.index].ownerId;
  if (b.transit && ownerId !== current(b).ownerId)
    fail("Confirm the current trip before reassigning the driver.", 409);
  if (b.orderId && current(b).kind === "buy" && ownerId !== current(b).ownerId)
    fail("Update the buyer on the draft PO.", 409);
  b.steps = steps;
  b.updatedAt = now;
  return { batchId: b.id };
}

function record(b, team, now, title, from) {
  if (!b.transit && b.steps[b.index + 1]?.kind === "buy")
    b.paperwork = "Ready for PO";
  b.events.push({
    stepId: current(b).id,
    at: now,
    title,
    actor: team.actorName,
    from,
    to: b.location,
    paperwork: b.paperwork,
  });
  b.updatedAt = now;
  if (!b.transit) b.index++;
  if (!current(b)) b.completedAt = now;
}

// Placement and the first handoff after purchasing share the same commit.
export function finishBuy(batch, order, now, team) {
  const line = order.lines.find((l) => l.batchId === batch.id);
  if (
    current(batch)?.kind !== "buy" ||
    order.status !== "ordered" ||
    batch.vendorId !== order.vendorId ||
    batch.orderId !== order.id ||
    !line ||
    batch.lineId !== line.id ||
    line.stockId
  )
    fail("The PO no longer matches this batch.", 409);
  batch.orderNumber = order.number;
  batch.paperwork = "PO with " + order.buyer;
  record(batch, team, now, "Placed " + order.number, batch.location);
}

function putAway(state, b, s, team, now) {
  if (b.stockId) fail("This batch has already entered stock.", 409);
  let item = matchStock(state, b, true);
  if (!item) {
    const sku =
      b.sku.length <= 120 && !state.items.some((i) => key(i.sku) === key(b.sku))
        ? b.sku
        : "";
    const saved = applyInventory(
      state,
      {
        action: "saveItem",
        item: {
          sku,
          name: b.partName,
          unit: b.unit,
          projectId: b.projectId,
          itemId: b.itemId,
          productId: b.productId,
          location: s.place,
        },
      },
      team,
      now,
    );
    item = state.items.find((i) => i.id === saved.itemId);
  }
  if (item.archived) fail("Restore this stock item before putaway.", 409);
  if (!item.onHand) item.location = s.place;
  applyInventory(
    state,
    {
      action: "adjust",
      itemId: item.id,
      delta: b.quantity,
      reason: "Putaway · " + b.lot + " · " + s.place,
    },
    team,
    now,
  );
  state.movements.at(-1).location = s.place;
  b.stockId = item.id;
}

// Service lines have no stock ID. The only stock effect for a routed batch
// is its explicit putaway step, even if the PO contains other tracked lines.
function receiptLine(state, b) {
  if (!b.orderId) return null;
  const order = state.orders.find((o) => o.id === b.orderId);
  const line = order?.lines.find(
    (l) => l.id === b.lineId && l.batchId === b.id,
  );
  if (!line || line.stockId || order.status === "draft")
    fail("Resolve the linked purchase order before advancing.", 409);
  if (line.received === line.quantity) return null;
  if (order.status === "cancelled")
    fail("Resolve the linked purchase order before advancing.", 409);
  if (
    b.index !== receiptIndex(b.steps) ||
    (!b.transit && current(b).kind === "pickup")
  )
    return null;
  return {
    lineId: line.id,
    quantity: Math.round((line.quantity - line.received) * 10000) / 10000,
  };
}

function advanceOne(state, b, team, now) {
  const s = current(b),
    from = b.location;
  let title = s.label;
  if (["deliver", "pickup"].includes(s.kind) && !b.transit) {
    b.transit = true;
    const driver = s.owner || team.actorName;
    const outbound = s.kind === "deliver";
    b.location = "With " + driver + (outbound ? " · Outbound" : " · Returning");
    b.paperwork = "With " + driver;
    title = outbound ? "Left for vendor" : "Picked up parts and paperwork";
  } else {
    b.transit = false;
    b.location = destination(b);
    switch (s.kind) {
      case "deliver":
        b.paperwork = "With vendor";
        title = "Delivered to " + b.vendor;
        break;
      case "ready":
        b.paperwork = "Ready for pickup";
        title = "Vendor reported ready";
        break;
      case "pickup": {
        const buyer = b.steps
          .slice(b.index + 1)
          .find((step) => step.kind === "paper")?.owner;
        b.paperwork = buyer ? buyer + " · Purchasing" : "With purchasing";
        title = "Returned parts and paperwork";
        break;
      }
      case "paper":
        b.paperwork = "Complete";
        break;
      case "stock":
        putAway(state, b, s, team, now);
        break;
      case "move":
        if (b.orderId && b.steps[b.index - 1]?.kind === "buy")
          b.paperwork = "With packed parts";
        break;
    }
  }
  record(b, team, now, title, from);
}

export function advanceBatch(state, command, team, now, identity) {
  const batches = selectBatches(state, command.batchIds, identity);
  const first = batches[0];
  for (const b of batches) {
    const s = current(b);
    if (!s || b.completedAt) fail("This batch is already complete.", 409);
    if (
      !identity.admin &&
      !team.people.some((p) => p.id === s.ownerId && !p.archived)
    )
      fail("Task unavailable.", 404);
    if (s.kind === "buy")
      fail("Place the purchase order to complete this step.", 409);
    if (hasDestination(s.kind) && !s.place)
      fail("Choose a destination before continuing.", 409);
    if (
      b !== first &&
      (!first.orderId ||
        first.orderId !== b.orderId ||
        s.kind !== current(first).kind ||
        s.ownerId !== current(first).ownerId ||
        b.transit !== first.transit ||
        b.location !== first.location ||
        destination(b) !== destination(first) ||
        s.kind === "stock" ||
        (s.kind === "work" && s.label !== current(first).label))
    )
      fail(
        "Only matching handoffs on the same purchase order can move together.",
        409,
      );
  }
  const lines = batches.map((b) => receiptLine(state, b)).filter(Boolean);
  if (lines.length)
    applyInventory(
      state,
      {
        action: "receive",
        orderId: first.orderId,
        lines,
        note:
          "Manufacturing return · " +
          batches
            .map((b) => b.lot)
            .join(", ")
            .slice(0, 1900),
      },
      team,
      now,
    );
  for (const b of batches) advanceOne(state, b, team, now);
  const next = current(first);
  return {
    batchId: first.id,
    batchIds: command.batchIds,
    next: next ? (next.owner || "Unassigned") + " · " + next.label : "",
  };
}
