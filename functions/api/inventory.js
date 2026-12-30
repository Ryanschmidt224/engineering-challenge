import { canInventory } from "../../assets/inventory-access.js";
import { inventoryAccess } from "./inventory-access.js";
import { verifyRfqPlacement } from "./rfq-sources.js";
import { changeRfq, reflectPurchase, ownerRfqs } from "./rfq.js";
import { quoteSnapshot } from "./quote.js";
import { privateJson as json } from "./http.js";
import { shareQuote } from "./quotation.js";
import { saveConfiguration } from "./configurations.js";
import { changeSales } from "./sales-quotes.js";
import { orderDependencies, salesActions } from "./inventory-features.js";
import { workspaceFeatures } from "./workspace-features.js";
import { projectEngineSchemaReady } from "./project-engine-migrations.js";
import { startTracking } from "./track-parts.js";
import { changeCustomerOrder } from "./customer-orders.js";
import { purchaseNeeds } from "./purchase-replenishment.js";
import { changeProductionSettings } from "./replenishment.js";
import { changeMaterials } from "./work-materials.js";
import { recordAssemblyEvent } from "./assembly-trace.js";
import { transferStock } from "./stock-locations.js";
import { projectDemand } from "./project-demand.js";
import { supplyPlan } from "./supply-plan.js";
import { decideWork, decorateWork } from "./work-holds.js";
import { vendorProgress } from "./vendor-store.js";
import { taskIdentity } from "./team.js";
import { readDirectory } from "./team-directory.js";
import { saveTemplate } from "./route-templates.js";
import {
  routeCandidates,
  waitingDrafts,
  saveRouteOrder,
  validateRoutePlacement,
  changeOrder,
} from "./route-orders.js";
import {
  startBatch,
  editBatch,
  advanceBatch,
  validateActiveBatches,
} from "./route-batches.js";
import {
  loadInventory,
  commitInventory,
  searchInventory,
} from "./inventory-store.js";
import {
  inventorySource,
  validateReorderSettings,
  resolveProductionStock,
} from "./inventory-source.js";
import {
  inventoryPosition,
  buildStockTotals,
  openOrderCounts,
} from "../../assets/work-order-stock.js";
import { closedJob, textOnlyJob, jobSummary } from "./work-order-history.js";
import { loadJobHistory } from "./work-order-archive.js";
import { applyWorkOrder } from "./work-orders.js";

const fail = (status, message) => {
  throw Object.assign(Error(message), { status });
};
function memberName({ directory, personId }) {
  return (
    directory.people.find((person) => person.id === personId)?.name || "Owner"
  );
}
function summary(state, identity, brief, directory) {
  const totals = buildStockTotals(state);
  const items = state.items.map((item) => ({
    ...item,
    ...inventoryPosition(state, item, totals),
  }));
  const { people, vendors, ownerPersonId } = identity.directory;
  const entry = ({ id, name, archived, departments }) => ({
    id,
    name,
    archived,
    ...(departments?.length && { departments }),
  });
  if (brief)
    return {
      revision: state.revision,
      access: inventoryAccess(identity),
      ...(directory && {
        manufacturingOwners: state.manufacturingOwners,
        openOrderCounts: openOrderCounts(state.workOrders),
        team: { people: people.map(entry) },
      }),
      items,
      orders: [],
      movements: [],
      stockAliases: state.stockAliases,
      partAliases: state.partAliases,
    };
  return {
    ...state,
    // Local recovery belongs to the signed-in person, even on a shared PC.
    account: identity.userId,
    access: inventoryAccess(identity),
    rfqs: ownerRfqs(state.rfqs),
    purchaseNeeds: purchaseNeeds(items, totals, identity.directory),
    replenishment: state.replenishment.filter((row) => row.quantity > 0),
    items,
    team: {
      people: people.map(entry),
      vendors: vendors.map(entry),
      ownerPersonId,
    },
  };
}
function blockedOrder(order, directory) {
  if (!directory.people.some((p) => p.id === order.buyerId && !p.archived))
    return "Ask the owner to restore the buyer.";
  if (order.status === "draft") {
    if (order.lines.some((line) => line.specState?.issues?.length))
      return "Complete required specifications in Manufacturing.";
    if (order.lines.some((line) => line.unitCents == null))
      return "The owner must enter the missing prices.";
    if (!directory.vendors.some((v) => v.id === order.vendorId && !v.archived))
      return "The owner must choose an active vendor.";
  }
  return "";
}
// No line prices, costs, owner notes, inventory balances or other buyers'
// orders enter a team member's task list.
export async function orderTasks(db, identity, state) {
  const { directory, ownerId, personId, admin } = identity;
  const data = state ?? (await loadInventory(db, ownerId, "tasks"));
  const { orders, revision, workOrders } = data;
  const access = inventoryAccess(identity);
  const paused = orderDependencies(directory.features, data);
  const [waiting, progress] = await Promise.all([
    waitingDrafts(db, identity, orders, workOrders),
    orders.some((order) => ["ordered", "partial"].includes(order.status))
      ? vendorProgress(db, ownerId)
      : new Map(),
  ]);
  return orders
    .filter(
      (order) =>
        order.status !== "cancelled" &&
        !paused(order) &&
        (admin || order.buyerId === personId) &&
        (!order.routeOrder ||
          ["draft", "received"].includes(order.status) ||
          order.lines.some((l) => !l.batchId && l.quantity > l.received)),
    )
    .map((order) => {
      const done = order.status === "received",
        draft = order.status === "draft";
      const upcoming = waiting.has(order.id);
      // Placement issues the entire PO. For an existing PO, allow receipts
      // against unrelated lines without advancing the held operation.
      const lines = order.lines.filter(
        (line) => draft || done || !line.batchId,
      );
      const available = lines.filter((line) => !line.reviewHold);
      const revisionBlocked =
        !done &&
        available.length < lines.length &&
        (draft || !available.some((line) => line.quantity > line.received));
      const blocked = done
        ? ""
        : revisionBlocked
          ? "Resolve the revision hold before proceeding."
          : upcoming
            ? "Waiting for earlier manufacturing operations."
            : blockedOrder(order, directory);
      const person = directory.people.find(
        (entry) => entry.id === order.buyerId,
      );
      const vendor = order.vendor;
      const taskLines = draft || done || revisionBlocked ? lines : available;
      const count = taskLines.length;
      const step = draft ? "place" : "receive";
      const action =
        blocked || done || !canInventory(access, step) ? null : step;
      const portal = !done && progress.get(order.id);
      const pending = portal && portal.decision === "";
      const updates = portal
        ? [
            ...(pending
              ? [
                  canInventory(access, "saveOrder")
                    ? "Review vendor request"
                    : "Awaiting Purchasing approval",
                ]
              : []),
            ...(portal.ship
              ? ["Ship by " + portal.ship]
              : portal.active
                ? ["Awaiting vendor confirmation"]
                : []),
            ...(!portal.active ? ["Vendor link inactive"] : []),
          ]
        : [];
      return {
        projectId: "purchasing",
        projectName: "Purchase orders",
        projectNumber: "",
        itemId: order.id,
        opId: order.id,
        partNumber: order.number,
        partName: vendor,
        title: draft
          ? "Place purchase order"
          : done
            ? "Purchase order received"
            : "Receive purchase order",
        source: "purchase-order",
        ...(revisionBlocked && { revisionBlocked }),
        ...(order.routeOrder && { routeOrder: true }),
        ...(draft &&
          order.lines.some(
            (line) =>
              line.specState?.unverified ||
              (!line.specState && line.drawings?.length),
          ) && { unverified: true }),
        bucket: done ? "completed" : upcoming ? "upcoming" : "ready",
        label: {
          draft: "Draft",
          ordered: "Ordered",
          partial: "Partially received",
          received: "Received",
        }[order.status],
        action,
        actionLabel:
          action === "place"
            ? "Mark ordered"
            : action === "receive"
              ? "Receive"
              : "",
        quantity: count + (count === 1 ? " line" : " lines"),
        vendor,
        ...(portal && { vendorUpdate: updates.join(" · ") }),
        assignee: person?.name || order.buyer,
        assigneeId: order.buyerId,
        notificationId:
          done || blocked
            ? ""
            : [order.id, order.buyerId, order.status, portal?.last_event]
                .filter(Boolean)
                .join("/"),
        blocked,
        revision,
        expectedDate: order.expectedDate,
        reference: order.reference,
        lines: taskLines.map(
          ({
            id,
            stockId,
            description,
            sku,
            unit,
            quantity,
            received,
            pendingInspection,
          }) => ({
            id,
            stockId,
            description,
            sku,
            unit,
            quantity,
            received,
            ...(order.rfqId && { inspectionRequired: true }),
            ...(pendingInspection && { pendingInspection }),
          }),
        ),
        completedAt: order.receivedAt || null,
        events: [],
        undoLabel: "",
        next: "",
        waitingFor: upcoming ? "Earlier manufacturing operations" : "",
      };
    });
}
async function change(
  db,
  identity,
  body,
  { fromTasks = false, projectReady, archive } = {},
) {
  const team = { ...identity.directory, actorName: memberName(identity) };
  if (fromTasks && !["place", "receive"].includes(body.action))
    fail(403, "Only ordering or receiving is available here.");
  return commitInventory(
    db,
    identity,
    body,
    async (state, command, now, revisions, features) => {
      team.features = features;
      if (command.action === "releaseWorkOrder" && command.sourceWorkOrderId) {
        // Read inside the receipt gate: retrying a successful release still
        // works if its old archive has since become temporarily unavailable.
        const original = state.workOrders.find(
          (job) => job.id === command.sourceWorkOrderId,
        );
        if (original?.completedAt)
          Object.defineProperty(state, "historicalSource", {
            value: await loadJobHistory(archive, identity.ownerId, original),
          });
      }
      if (fromTasks) {
        const order = state.orders.find(
          (order) => order.id === command.orderId,
        );
        if (!order || (!identity.admin && order.buyerId !== identity.personId))
          fail(404, "Task unavailable.");
        const reason = blockedOrder(order, team);
        if (reason) fail(409, reason);
      }
      if (command.action === "saveItem")
        await validateReorderSettings(
          db,
          identity.ownerId,
          state,
          command.item,
          revisions,
          projectReady,
        );
      if (
        command.action === "releaseWorkOrder" &&
        command.planShortage !== undefined
      ) {
        const plan = supplyPlan(
          state,
          await projectDemand(db, identity.ownerId, state, features),
        );
        const target = plan.find(
          (row) => row.stockId === command.stockId && !row.multiple,
        );
        const remaining =
          command.excludePurchases === true
            ? target?.shortageNoPurchasing
            : target?.shortage;
        if (
          !target?.stockId ||
          !remaining ||
          command.planShortage !== remaining
        )
          fail(
            409,
            "This shortage changed. Refresh Plan supply and review the new quantity.",
          );
      }
      if (command.action === "saveConfiguration")
        return saveConfiguration(
          db,
          archive,
          identity,
          state,
          command.configuration,
          now,
          revisions,
        );
      if (command.action === "shareQuote")
        return shareQuote(state, command, team.actorName, now);
      if (salesActions.has(command.action))
        return changeSales(db, identity, state, command, team, now, revisions);
      switch (command.action) {
        case "rfq":
          return changeRfq(
            { WORKSHOP_DB: db, PHOTOS: archive },
            identity,
            state,
            command,
            team,
            now,
            revisions,
          );

        case "startTracking":
          return startTracking(
            db,
            identity,
            state,
            command,
            team,
            now,
            revisions,
          );
        case "recordCustomerOrder":
        case "recordIntegration":
        case "editCustomerOrder":
        case "fulfillCustomerOrder":
        case "cancelCustomerOrder":
          return changeCustomerOrder(state, command, team, now);
        case "setManufacturingOwners":
        case "setManufacturingOwner":
        case "setReorderMaterial":
        case "recheckReplenishment":
          return changeProductionSettings(
            db,
            identity,
            state,
            command,
            team,
            now,
            revisions,
          );
        case "workMaterial":
          return changeMaterials(state, command, team, now);
        case "recordAssemblyEvent":
          return recordAssemblyEvent(state, command, team, now);
        case "transferStock":
          return transferStock(state, command, team, now);
        case "decideWork":
          return decideWork(db, identity, state, command, team, now, revisions);
        case "releaseWorkOrder":
        case "editWorkOrder":
        case "advanceWorkOrder":
        case "cancelWorkOrder":
          return applyWorkOrder(
            db,
            identity,
            state,
            command,
            team,
            now,
            revisions,
          );
        case "saveTemplate":
          return saveTemplate(state, command, team, now);
        case "startBatch":
          return startBatch(db, identity, state, command, team, now, revisions);
        case "editBatch":
          await validateActiveBatches(
            db,
            identity,
            state,
            { batchId: command.batchId },
            revisions,
          );
          return editBatch(state, command, team, now);
        case "advanceBatch":
          return runBatch(db, identity, state, command, team, now, revisions);
        case "saveRouteOrder":
          return saveRouteOrder(
            db,
            identity,
            state,
            command,
            team,
            now,
            revisions,
          );
        default:
          if (command.action === "place") {
            await verifyRfqPlacement(db, identity, state, command, revisions);
            await validateRoutePlacement(
              db,
              identity,
              state,
              command,
              revisions,
            );
          }
          {
            const result = changeOrder(state, command, team, now);
            reflectPurchase(state, command, team, now);
            return result;
          }
      }
    },
  );
}
async function runBatch(db, identity, state, command, team, now, revisions) {
  await validateActiveBatches(
    db,
    identity,
    state,
    { batchIds: command.batchIds },
    revisions,
  );
  return advanceBatch(state, command, team, now, identity);
}

// Buyers may group their own current tasks. The server chooses the
// vendor, buyer, quantities and prices from the saved jobs.
export async function draftBatchesTask(db, identity, body) {
  const { batchIds, operationId, expectedRevision } = body;
  if (
    body.action !== "draftBatches" ||
    !Array.isArray(batchIds) ||
    !identity.personId
  )
    fail(400, "Choose a batch to order.");
  const team = { ...identity.directory, actorName: memberName(identity) };
  const result = await commitInventory(
    db,
    identity,
    { action: "draftBatches", batchIds, operationId, expectedRevision },
    async (state, command, now, revisions) => {
      await validateActiveBatches(db, identity, state, command, revisions);
      const lines = batchIds.map((id) => {
        const b = state.batches.find((b) => b.id === id);
        const step = b?.steps[b.index];
        if (
          !b ||
          b.orderId ||
          step?.kind !== "buy" ||
          step.ownerId !== identity.personId
        )
          fail(404, "Task unavailable.");
        const { projectId, itemId, opId, quantity, unitCents, vendorId } = b;
        return {
          projectId,
          itemId,
          opId,
          quantity,
          unitCents,
          vendorId,
          batchId: id,
          service: true,
        };
      });
      const order = {
        lines,
        buyerId: identity.personId,
        vendorId: lines[0].vendorId,
      };
      return saveRouteOrder(
        db,
        identity,
        state,
        { order },
        team,
        now,
        revisions,
      );
    },
  );
  return { revision: result.revision, next: "Draft created" };
}

export async function advanceWorkOrderTask(db, identity, body) {
  const {
    action,
    workOrderId,
    opId,
    transition,
    good,
    operationId,
    expectedRevision,
  } = body;
  if (!["advanceWorkOrder", "claim", "assign"].includes(action))
    fail(400, "Choose a work order step.");
  if (action === "assign" && !identity.admin)
    fail(403, "Only the owner can assign tasks.");
  const team = { ...identity.directory, actorName: memberName(identity) };
  const result = await commitInventory(
    db,
    identity,
    {
      action,
      workOrderId,
      opId,
      ...(action === "assign"
        ? { department: body.department, assigneeId: body.assigneeId }
        : action === "advanceWorkOrder"
          ? {
              transition,
              ...(good !== undefined && { good }),
              ...(transition === "complete" &&
                body.trace !== undefined && { trace: body.trace }),
              ...(transition === "issue" &&
                body.inputs !== undefined && { inputs: body.inputs }),
            }
          : {}),
      operationId,
      expectedRevision,
    },
    (state, command, now, revisions, features) => {
      // The task only exposes the pick list. Resolve each line against
      // the same inventory revision without accepting stock IDs from it.
      if (command.inputs !== undefined) {
        const job = state.workOrders.find((row) => row.id === workOrderId);
        const lines = job?.materials?.filter((line) => line.reserved > 0);
        // Report missing evidence only after applyWorkOrder verifies
        // the current assignee. Other accounts cannot probe the list size.
        command.inputs =
          job?.assembly &&
          Array.isArray(command.inputs) &&
          lines?.length === command.inputs.length
            ? lines.map((line, index) => ({
                ...command.inputs[index],
                stockId: line.stockId,
              }))
            : null;
      }
      return applyWorkOrder(
        db,
        identity,
        state,
        command,
        { ...team, features },
        now,
        revisions,
      );
    },
  );
  return {
    revision: result.revision,
    workOrderId: result.workOrderId,
    next: "",
  };
}
export async function advanceRouteTask(db, identity, body) {
  const { batchIds, operationId, expectedRevision } = body;
  if (
    body.action !== "advanceBatch" ||
    !Array.isArray(batchIds) ||
    (!identity.admin && batchIds.length !== 1)
  )
    fail(400, "Choose an assigned batch step.");
  const team = { ...identity.directory, actorName: memberName(identity) };
  const result = await commitInventory(
    db,
    identity,
    { action: "advanceBatch", batchIds, operationId, expectedRevision },
    (state, command, now, revisions) =>
      runBatch(db, identity, state, command, team, now, revisions),
  );
  return {
    revision: result.revision,
    next: identity.admin ? result.next || "" : "",
  };
}
export async function advanceOrderTask(db, identity, body) {
  const { orderId, action, lines, note, operationId, expectedRevision } = body;
  // Keep task users on the limited command surface, even when supplying extra fields.
  const command = { orderId, action, operationId, expectedRevision };
  if (action === "receive") {
    command.lines = lines ?? [];
    command.note = note ?? "";
  }
  const { revision } = await change(db, identity, command, { fromTasks: true });
  return { revision, next: "" };
}
import { exampleOrder } from "./example-order.js";
export async function handleInventory(request, env) {
  const url = new URL(request.url);
  if (!["GET", "POST"].includes(request.method))
    return json({ error: "Method not allowed" }, 405);
  if (request.method === "POST" && request.headers.get("origin") !== url.origin)
    return json({ error: "Invalid request origin" }, 403);
  try {
    const identity = await taskIdentity(request, env);
    if (!identity) return json({ error: "Team sign-in required" }, 401);
    if (request.method === "GET" && url.searchParams.get("view") === "example")
      return json(exampleOrder(url.searchParams.get("run")));
    const db = env.WORKSHOP_DB,
      ownerId = identity.ownerId;
    if (request.method === "GET" && url.searchParams.get("view") === "search")
      return json(await searchInventory(db, identity));
    // Only share the schema check inside this request. The source, reorder
    // validation and response each read their own current project data.
    let readiness;
    const projectReady = () => (readiness ??= projectEngineSchemaReady(db));
    const params = url.searchParams,
      brief = request.method === "GET" && params.get("view") === "stock";
    let source, result;
    const workflow =
      request.method === "GET" && params.get("view") === "workflow";
    const dashboard =
      request.method === "GET" && params.get("view") === "departments";
    if (request.method === "POST") {
      const raw = await request.text();
      if (raw.length > 256000)
        return json({ error: "Inventory request too large." }, 413);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        fail(400, "Use a valid inventory request.");
      }
      if (!body || Array.isArray(body) || typeof body !== "object")
        fail(400, "Use a valid inventory request.");
      if (body.action === "setManufacturingOwners")
        identity.refreshPeople = () => readDirectory(env, ownerId);
      result = await change(db, identity, body, {
        projectReady,
        archive: env.PHOTOS,
      });
    } else if (
      !workflow &&
      (params.has("partId") ||
        params.has("project") ||
        params.has("item") ||
        params.has("product"))
    ) {
      source = await inventorySource(
        db,
        ownerId,
        {
          partId: params.get("partId") || "",
          projectId: params.get("project") || "",
          itemId: params.get("item") || "",
          productId: params.get("product") || "",
          unit: params.get("unit") || "",
        },
        { projectReady },
      );
    }
    const quoting = request.method === "GET" && params.get("view") === "quote";
    const data = await loadInventory(
      db,
      ownerId,
      brief
        ? "stock"
        : workflow || quoting
          ? "workflow"
          : dashboard
            ? "sales"
            : "all",
    );
    if (!brief) {
      await resolveProductionStock(
        db,
        ownerId,
        data,
        source,
        undefined,
        projectReady,
      );
      await decorateWork(db, ownerId, data);
    }
    if (quoting) return json(await quoteSnapshot(db, identity, data, params));
    if (request.method === "GET" && params.get("view") === "planning")
      result = {
        planning: supplyPlan(
          data,
          await projectDemand(db, ownerId, data, await workspaceFeatures(db)),
        ),
      };
    if (workflow)
      result = await routeCandidates(db, identity, data, params.get("project"));
    // Never make the queue download every historical setup. A direct job
    // link and the Setup preview explicitly select the one record they need.
    const historyId = workflow ? params.get("history") : null;
    for (const [index, job] of data.workOrders.entries()) {
      if (!closedJob(job)) continue;
      if (job.id === historyId)
        data.workOrders[index] = await loadJobHistory(env.PHOTOS, ownerId, job);
      else if (workflow || dashboard) data.workOrders[index] = jobSummary(job);
      else textOnlyJob(job);
    }
    // The register shows vendor commitments, while task users keep the
    // narrower projection above. Never copy storage paths into the client.
    if (!brief && !workflow && data.orders.length) {
      const progress = await vendorProgress(db, ownerId);
      for (const order of data.orders) {
        const portal = progress.get(order.id);
        if (portal)
          order.shipping = {
            ship: portal.ship,
            shipped: portal.shipped,
            shipmentCount: portal.shipmentCount,
            lastShipment: portal.lastShipment,
          };
      }
    }
    for (const order of data.orders)
      if (order.rfqFiles)
        order.rfqFiles = order.rfqFiles.map(
          ({ name, fileId, projectId, size }) => ({
            name,
            fileId,
            projectId,
            size,
          }),
        );
    return json({
      ...result,
      ...summary(data, identity, brief, params.get("directory") === "1"),
      source,
    });
  } catch (error) {
    if (error.scheduleWarning)
      return json({ error: error.message, scheduleWarning: true }, 409);
    if (
      error.historyUnavailable ||
      [400, 403, 404, 409, 413].includes(error.status)
    )
      return json({ error: error.message }, error.status);
    return json(
      {
        error:
          "Inventory is temporarily unavailable. Refresh to check the latest counts.",
      },
      503,
    );
  }
}
