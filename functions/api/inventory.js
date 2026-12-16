import { vendorProgress } from "./vendor-store.js";
import { taskIdentity } from "./team.js";
import { applyInventory } from "./inventory-model.js";
import { loadInventory, commitInventory } from "./inventory-store.js";
import { inventorySource } from "./inventory-source.js";

const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
const fail = (status, message) => {
  throw Object.assign(Error(message), { status });
};
function memberName({ directory, personId }) {
  return (
    directory.people.find((person) => person.id === personId)?.name || "Owner"
  );
}
function summary(state, identity, brief) {
  const open = new Map();
  for (const order of state.orders) {
    if (!["ordered", "partial"].includes(order.status)) continue;
    for (const line of order.lines)
      if (line.stockId)
        open.set(
          line.stockId,
          (open.get(line.stockId) ?? 0) +
            Math.round((line.quantity - line.received) * 10000),
        );
  }
  const items = state.items.map((item) => ({
    ...item,
    onOrder: (open.get(item.id) ?? 0) / 10000,
  }));
  const { people, vendors, ownerPersonId } = identity.directory;
  const entry = ({ id, name, archived }) => ({ id, name, archived });
  if (brief)
    return { revision: state.revision, items, orders: [], movements: [] };
  return {
    ...state,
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
    if (order.lines.some((line) => line.unitCents == null))
      return "The owner must enter the missing prices.";
    if (!directory.vendors.some((v) => v.id === order.vendorId && !v.archived))
      return "The owner must choose an active vendor.";
  }
  return "";
}
// No line prices, costs, owner notes, inventory balances or other buyers'
// orders enter a team member's task list.
export async function orderTasks(db, identity) {
  const { directory, ownerId, personId, admin } = identity;
  const { orders, revision } = await loadInventory(db, ownerId, "orders");
  const progress = orders.some((order) =>
    ["ordered", "partial"].includes(order.status),
  )
    ? await vendorProgress(db, ownerId)
    : new Map();
  return orders
    .filter(
      (order) =>
        order.status !== "cancelled" && (admin || order.buyerId === personId),
    )
    .map((order) => {
      const done = order.status === "received",
        draft = order.status === "draft";
      const blocked = done ? "" : blockedOrder(order, directory);
      const person = directory.people.find(
        (entry) => entry.id === order.buyerId,
      );
      const vendor = order.vendor;
      const count = order.lines.length;
      const action = blocked || done ? null : draft ? "place" : "receive";
      const portal = !done && progress.get(order.id);
      const pending = portal && portal.decision === "";
      const updates = portal
        ? [
            ...(pending
              ? [admin ? "Review vendor request" : "Awaiting owner approval"]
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
        bucket: done ? "completed" : "ready",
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
        lines: order.lines.map(
          ({ id, stockId, description, sku, unit, quantity, received }) => ({
            id,
            stockId,
            description,
            sku,
            unit,
            quantity,
            received,
          }),
        ),
        completedAt: order.receivedAt || null,
        events: [],
        undoLabel: "",
        next: "",
        waitingFor: "",
      };
    });
}
async function change(db, identity, body, fromTasks = false) {
  const team = { ...identity.directory, actorName: memberName(identity) };
  if (fromTasks && !["place", "receive"].includes(body.action))
    fail(403, "Only ordering or receiving is available here.");
  return commitInventory(db, identity, body, async (state, command, now) => {
    if (fromTasks) {
      const order = state.orders.find((order) => order.id === command.orderId);
      if (!order || (!identity.admin && order.buyerId !== identity.personId))
        fail(404, "Task unavailable.");
      const reason = blockedOrder(order, team);
      if (reason) fail(409, reason);
    }
    if (command.action === "saveItem" && !command.item?.id) {
      const item = command.item;
      if (item?.projectId || item?.itemId || item?.productId) {
        const source = await inventorySource(db, identity.ownerId, item);
        for (const key of ["projectId", "productId", "itemId", "unit"])
          item[key] = source[key];
      }
    }
    return applyInventory(state, command, team, now);
  });
}
export async function advanceOrderTask(db, identity, body) {
  const { orderId, action, lines, note, operationId, expectedRevision } = body;
  // Keep task users on the limited command surface, even when supplying extra fields.
  const command = { orderId, action, operationId, expectedRevision };
  if (action === "receive") {
    command.lines = lines ?? [];
    command.note = note ?? "";
  }
  const { revision } = await change(db, identity, command, true);
  return { revision, next: "" };
}
export async function handleInventory(request, env) {
  const url = new URL(request.url);
  if (!["GET", "POST"].includes(request.method))
    return json({ error: "Method not allowed" }, 405);
  if (request.method === "POST" && request.headers.get("origin") !== url.origin)
    return json({ error: "Invalid request origin" }, 403);
  try {
    const identity = await taskIdentity(request, env);
    if (!identity?.admin) return json({ error: "Owner sign-in required" }, 401);
    const db = env.WORKSHOP_DB,
      ownerId = identity.ownerId;
    const params = url.searchParams,
      brief = request.method === "GET" && params.get("view") === "stock";
    let source, result;
    if (request.method === "POST") {
      const raw = await request.text();
      if (raw.length > 96000)
        return json({ error: "Inventory request too large." }, 413);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        fail(400, "Use a valid inventory request.");
      }
      if (!body || Array.isArray(body) || typeof body !== "object")
        fail(400, "Use a valid inventory request.");
      result = await change(db, identity, body);
    } else if (
      params.has("project") ||
      params.has("item") ||
      params.has("product")
    ) {
      source = await inventorySource(db, ownerId, {
        projectId: params.get("project") || "",
        itemId: params.get("item") || "",
        productId: params.get("product") || "",
        unit: params.get("unit") || "",
      });
    }
    const data = await loadInventory(db, ownerId, brief ? "stock" : "all");
    return json({ ...result, ...summary(data, identity, brief), source });
  } catch (error) {
    if ([400, 404, 409, 413].includes(error.status))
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
