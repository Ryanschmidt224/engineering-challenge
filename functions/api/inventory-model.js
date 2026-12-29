// Commands validate the complete change before posting any movement. The
// caller owns authorization, revision checks, replay and persistence.
import {
  sameStockSource,
  exactStockSource,
} from "../../assets/inventory-client.js";
import { usesStock } from "../../assets/order-schedule.js";
import { inventoryPosition } from "../../assets/work-order-stock.js";
import { lineAmount } from "../../assets/purchase-cost.js";
import { shipmentTrace } from "./shipment-trace.js";

const SCALE = 10000;
const LIMIT = 1000000000;
const OPEN = ["draft", "ordered", "partial"];

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

// A component must remain selectable until the owner retires or changes
// the offering. Already accepted quotes retain their own component lists.
function guardOffering(state, id) {
  if (
    state.configurations?.some(
      (c) =>
        !c.archived &&
        c.groups.some((g) => g.options.some((o) => o.stockId === id)),
    )
  )
    fail(
      "Remove this item from active configurations or archive those configurations first.",
      409,
    );
}

function record(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("Invalid inventory record.");
  return value;
}

function text(value, label, max, required = false, multiline = false) {
  if (value == null && !required) return "";
  const invalid = multiline
    ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/
    : /[\x00-\x1f\x7f]/;
  if (typeof value !== "string" || invalid.test(value))
    fail("Enter valid text for " + label + ".");
  const clean = value.trim();
  if (required && !clean) fail("Enter " + label + ".");
  if (clean.length > max)
    fail("Limit " + label + " to " + max + " characters.");
  return clean;
}

const key = (value) => value.normalize("NFKC").trim().toLowerCase();
const notes = (value) => text(value, "notes", 2000, false, true);
const actor = (team) => text(team.actorName, "the operator's name", 240, true);

function date(value) {
  const day = text(value, "expected date", 10);
  if (!day) return "";
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    fail("Enter a valid expected date.");
  return day;
}

// Scale before adding or subtracting to avoid cumulative floating point
// drift. Every permitted quantity times SCALE fits in an exact integer.
function units(value, signed = false) {
  if (
    !Number.isFinite(value) ||
    value < (signed ? -LIMIT : 0) ||
    value > LIMIT ||
    Math.round(value * SCALE) / SCALE !== value
  )
    fail(
      "Use a quantity up to 1,000,000,000 with at most four decimal places.",
    );
  return Math.round(value * SCALE);
}

function positive(value) {
  if (units(value) === 0) fail("Enter a quantity greater than zero.");
  return value;
}

function price(value) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value) || value < 0)
    fail("Enter a nonnegative price in whole cents or leave it blank.");
  return value;
}

export function lineCents(quantity, unitCents) {
  if (price(unitCents) === null) return null;
  if (!units(quantity)) return 0;
  const rounded = lineAmount({ quantity, unitCents });
  if (!Number.isSafeInteger(rounded)) fail("The extended price is too large.");
  return rounded;
}

function find(rows, id, label) {
  const target = text(id, label, 180, true);
  const row = rows.find((candidate) => candidate.id === target);
  if (!row)
    fail("This " + label + " is unavailable. Refresh and try again.", 409);
  return row;
}

function active(rows, id, label) {
  const row = find(rows, id, label);
  if (row.archived) fail("Choose an active " + label + ".", 409);
  return row;
}

function movement(item, delta, balance, reason, at, by, order) {
  return {
    id: crypto.randomUUID(),
    itemId: item.id,
    delta,
    balance,
    reason,
    at,
    by,
    orderId: order?.id ?? "",
    orderNumber: order?.number ?? "",
  };
}

const producing = (state, id) =>
  state.workOrders?.some(
    (job) =>
      (job.stockId === id || job.outputSourceId === id) &&
      !job.completedAt &&
      !job.cancelledAt &&
      !job.scrappedAt,
  ) ||
  state.plannedOrders?.some(
    (plan) =>
      !plan.cancelledAt &&
      !plan.releasedAt &&
      (plan.stockId === id ||
        plan.outputSourceId === id ||
        plan.materials?.some((line) => line.stockId === id)),
  );

// These are optional extensions of a stock record. Omitting a hidden field
// during an edit preserves its value; a zero explicitly turns that rule off.
function stockPolicy(data, prior, unit, minStock) {
  const policy = {};
  for (const keyName of ["targetStock", "minOrderQty", "orderMultiple"]) {
    const value =
      data[keyName] === undefined ? prior?.[keyName] : data[keyName];
    if (value === undefined) continue;
    policy[keyName] = units(value) / SCALE;
    if (key(unit) === "pcs" && !Number.isInteger(value))
      fail(
        "Use whole pieces for the stock target, minimum order and pack size.",
      );
  }
  if (policy.targetStock && policy.targetStock <= minStock)
    fail("The stock target must exceed the reorder point or minimum stock.");
  const days = data.leadDays === undefined ? prior?.leadDays : data.leadDays;
  if (days !== undefined) {
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > 3650))
      fail(
        "Use 0 to 3,650 whole workdays for the supplier lead time or leave it blank.",
      );
    policy.leadDays = days;
  }
  if (data.sellCents !== undefined) {
    policy.sellCents = price(data.sellCents);
    if (policy.sellCents > 999999999)
      fail("Enter a selling price up to $9,999,999.99.");
  }
  return policy;
}

// A quantity of zero leaves purchasing manual. Older forms and forms with
// purchasing hidden omit both fields, so preserve the saved setup on edits.
function purchasing(data, prior, source, unit, vendorId, team) {
  const purchaseQty =
    units(
      data.purchaseQty === undefined
        ? (prior?.purchaseQty ?? 0)
        : data.purchaseQty,
    ) / SCALE;
  const buyerId = text(
    data.buyerId === undefined ? prior?.buyerId : data.buyerId,
    "purchasing owner",
    180,
  );
  if (!purchaseQty && !buyerId && !prior?.purchaseQty && !prior?.buyerId)
    return {};
  if (purchaseQty) {
    const configuring =
      data.purchaseQty !== undefined ||
      prior?.vendorId !== vendorId ||
      prior?.buyerId !== buyerId;
    if (data.made || (configuring && source.projectId && !data.purchased))
      fail("Choose a purchased part or manual stock for automatic purchasing.");
    if (key(unit) === "pcs" && !Number.isInteger(purchaseQty))
      fail("Use whole pieces for the purchase quantity.");
    if (!vendorId || !buyerId)
      fail(
        "Choose a preferred vendor and purchasing owner or set purchase quantity to zero.",
      );
    if (configuring) {
      active(team.vendors, vendorId, "vendor");
      active(team.people, buyerId, "purchasing owner");
    }
  } else if (buyerId && buyerId !== prior?.buyerId) {
    active(team.people, buyerId, "purchasing owner");
  }
  return { purchaseQty, buyerId };
}

function saveItem(state, input, team, now) {
  const data = record(input);
  const prior =
    data.id == null || data.id === ""
      ? null
      : active(state.items, data.id, "stock item");
  const sku = text(data.sku, "SKU", 120);
  if (sku && state.configurations?.some((c) => key(c.number) === key(sku)))
    fail("That SKU is already used by a configured assembly or kit.", 409);
  const name = text(data.name, "a stock item name", 240, true);
  const unit = text(data.unit, "a unit", 40, true);
  const vendorId = text(data.vendorId, "vendor", 180);
  if (vendorId && prior?.vendorId !== vendorId)
    active(team.vendors, vendorId, "vendor");
  const source = {};
  for (const field of ["projectId", "itemId", "productId"]) {
    source[field] = text(
      data[field] === undefined ? prior?.[field] : data[field],
      "source ID",
      180,
    );
    // The API resolves and authorizes sources on creation only. An edit
    // cannot attach a different source, even to an originally manual item.
    if (prior && source[field] !== prior[field])
      fail("The source of a stock item cannot change.", 409);
  }
  if (!!source.projectId !== !!source.itemId)
    fail("Supply both project and part IDs.");
  const partId =
    prior?.partId ||
    state.partAliases?.[source.projectId + "/" + source.itemId];
  if (data.partId && data.partId !== partId)
    fail("The source of a stock item cannot change.", 409);
  if (partId) source.partId = partId;
  if (prior && unit !== prior.unit && producing(state, prior.id))
    fail("Finish the open work orders before changing this unit.", 409);
  if (prior?.projectId && prior.unit !== unit)
    fail("Use the original unit for this project part.", 409);
  for (const existing of state.items) {
    if (existing === prior) continue;
    if (sku && key(sku) === key(existing.sku))
      fail("That SKU is already in use. Check archived stock too.", 409);
    if (key(unit) !== key(existing.unit)) continue;
    // Multiple owner balances can predate a Workshop link. Keep them
    // editable in place, but never create a second balance through an alias.
    if (
      prior && key(prior.unit) === key(unit)
        ? exactStockSource(existing, source)
        : sameStockSource(
            existing,
            source,
            state.stockAliases,
            state.partAliases,
          )
    )
      fail(
        "This source and unit already have a stock record. Check archived stock too.",
        409,
      );
  }
  if (prior && unit !== prior.unit) guardOffering(state, prior.id);
  if (
    prior &&
    unit !== prior.unit &&
    (state.movements.some((m) => m.itemId === prior.id) ||
      state.customerOrders?.some((order) => usesStock(order, prior.id)) ||
      state.quotes?.some(
        (q) =>
          ["sent", "accepted"].includes(q.stage) &&
          (q.lines ?? [q]).some(
            (line) => usesStock(line, prior.id) && line.approval !== "declined",
          ),
      ) ||
      state.orders.some((order) =>
        order.lines.some((line) => line.stockId === prior.id),
      ))
  )
    fail(
      "The unit cannot change after stock activity, a sent quote or a purchase order.",
      409,
    );

  const purchase = purchasing(data, prior, source, unit, vendorId, team);
  const reorderQty = purchase.purchaseQty
    ? 0
    : units(
        data.reorderQty === undefined
          ? (prior?.reorderQty ?? 0)
          : data.reorderQty,
      ) / SCALE;
  const committed = purchase.purchaseQty
    ? 0
    : units(
        data.committed === undefined ? (prior?.committed ?? 0) : data.committed,
      ) / SCALE;
  if ((data.reorderQty || data.committed) && (!source.projectId || !data.made))
    fail("Only an active made-in-house part can use production planning.");
  if (
    key(unit) === "pcs" &&
    (!Number.isInteger(reorderQty) || !Number.isInteger(committed))
  )
    fail("Use whole pieces for the reorder quantity and committed demand.");
  const initial =
    units(data.initialQuantity === undefined ? 0 : data.initialQuantity) /
    SCALE;
  if (prior && initial)
    fail("Use a stock adjustment to change the quantity on hand.");
  const minStock =
    units(
      data.minStock === undefined ? (prior?.minStock ?? 0) : data.minStock,
    ) / SCALE;
  const item = {
    id: prior?.id ?? crypto.randomUUID(),
    sku,
    name,
    unit,
    location: text(data.location, "location", 180),
    minStock,
    ...stockPolicy(data, prior, unit, minStock),
    reorderQty,
    committed,
    ...purchase,
    onHand: prior?.onHand ?? initial,
    vendorId,
    unitCents: price(data.unitCents),
    notes: notes(data.notes),
    ...source,
    archived: false,
  };
  lineCents(item.onHand, item.unitCents);
  if (initial)
    state.movements.push(
      movement(item, initial, initial, "Opening balance", now, actor(team)),
    );
  if (prior) Object.assign(prior, item);
  else state.items.push(item);
  return { itemId: item.id };
}

function nextBalance(item, change) {
  const balance = units(item.onHand) + change;
  if (balance < 0) fail("Not enough stock for this adjustment.", 409);
  if (balance > LIMIT * SCALE)
    fail("This exceeds the stock quantity limit.", 409);
  lineCents(balance / SCALE, item.unitCents);
  return balance / SCALE;
}

export function adjust(state, command, team, now, reservedIssue = false) {
  const item = active(state.items, command.itemId, "stock item");
  const change = units(command.delta, true);
  if (!change) fail("Enter an amount to add or remove.");
  const reason = text(command.reason, "a reason", 500, true, true);
  const balance = nextBalance(item, change);
  if (change < 0 && !reservedIssue && state.customerOrders?.length) {
    const position = inventoryPosition(state, item);
    if (position.customerReserved && -change > units(position.available))
      fail(
        "This stock is reserved. Fulfill or cancel the order before removing it.",
        409,
      );
  }
  const entry = movement(
    item,
    command.delta,
    balance,
    reason,
    now,
    actor(team),
  );
  if (change < 0 && !reservedIssue) {
    // Workflow reads omit the movement journal. Keep retired labels alongside
    // the item so a later opening balance cannot resurrect a scrapped serial.
    // Customer shipments and component issues already retain their own picks.
    const { tracePicks } = shipmentTrace(
      state,
      { stockId: item.id },
      -command.delta,
      command,
      "adjust",
    );
    if (tracePicks) {
      entry.tracePicks = tracePicks;
      for (const row of tracePicks)
        if (row.sourceWorkOrderId)
          (item.traceWithdrawals ??= []).push({
            ...row,
            movementId: entry.id,
            by: entry.by,
            at: now,
            reason,
          });
    }
  }
  state.movements.push(entry);
  item.onHand = balance;
  return { itemId: item.id };
}

function archive(state, command) {
  const item = find(state.items, command.itemId, "stock item");
  const archived = command.action === "archiveItem";
  if (item.archived === archived)
    fail("The item status has already changed.", 409);
  if (archived) {
    guardOffering(state, item.id);
    if (
      state.quotes?.some(
        (q) =>
          q.stage === "accepted" &&
          (q.lines ?? [q]).some(
            (line) =>
              usesStock(line, item.id) &&
              !line.customerOrderId &&
              (!q.lines || line.approval === "accepted"),
          ),
      )
    )
      fail(
        "Confirm the pending accepted quote or create a new revision before archiving this item.",
        409,
      );
    if (
      state.customerOrders?.some(
        (order) =>
          usesStock(order, item.id) &&
          units(order.quantity) >
            units(order.fulfilled) + units(order.cancelled),
      )
    )
      fail(
        "Close open customer or internal orders before archiving this item.",
        409,
      );
    if (producing(state, item.id))
      fail(
        "Finish or cancel open work orders before archiving this item.",
        409,
      );
    if (item.onHand) fail("Remove all stock before archiving.", 409);
    if (
      state.orders.some(
        (order) =>
          OPEN.includes(order.status) &&
          order.lines.some((line) => line.stockId === item.id),
      )
    )
      fail("Close open purchase orders before archiving this item.", 409);
  }
  item.archived = archived;
  return { itemId: item.id };
}

function lines(input) {
  if (!Array.isArray(input) || !input.length || input.length > 40)
    fail("Enter between 1 and 40 lines.");
  return Array.from(input, record);
}

function requireWholePieces(unit, ...amounts) {
  if (key(unit) === "pcs" && amounts.some((n) => !Number.isInteger(n)))
    fail("Use whole pieces on this order.");
}

function orderLine(items, data) {
  const stockId = text(data.stockId, "stock item", 180);
  const item = stockId ? active(items, stockId, "stock item") : null;
  // A linked line takes its unit from stock, even when the draft sends another.
  const unit = item?.unit ?? text(data.unit, "a unit", 40, true);
  const quantity = positive(data.quantity);
  requireWholePieces(unit, quantity);
  return {
    id: crypto.randomUUID(),
    stockId,
    description:
      item?.name ?? text(data.description, "a description", 240, true),
    sku: item?.sku ?? "",
    unit,
    quantity,
    received: 0,
    unitCents: price(data.unitCents),
  };
}

function saveOrder(state, input, team, now) {
  const data = record(input);
  const prior =
    data.id == null || data.id === ""
      ? null
      : find(state.orders, data.id, "purchase order");
  if (prior && prior.status !== "draft")
    fail("Only draft orders can be edited.", 409);
  const vendor = active(team.vendors, data.vendorId, "vendor");
  const buyer = active(team.people, data.buyerId, "buyer");
  const rows = lines(data.lines).map((line) => orderLine(state.items, line));
  let total = 0;
  for (const row of rows) {
    total += lineCents(row.quantity, row.unitCents) ?? 0;
    if (!Number.isSafeInteger(total)) fail("The order total is too large.");
  }
  const number = prior?.number ?? "PO-" + state.nextNumber;
  if (
    !prior &&
    (!Number.isSafeInteger(state.nextNumber + 1) ||
      state.nextNumber < 1 ||
      state.orders.some((order) => order.number === number))
  )
    fail("The next purchase order number is unavailable.", 409);
  const order = {
    id: prior?.id ?? crypto.randomUUID(),
    number,
    vendorId: vendor.id,
    vendor: vendor.name,
    buyerId: buyer.id,
    buyer: buyer.name,
    createdAt: prior?.createdAt ?? now,
    orderedAt: "",
    receivedAt: "",
    cancelledAt: "",
    updatedAt: now,
    expectedDate: date(data.expectedDate),
    reference: text(data.reference, "reference", 180),
    notes: notes(data.notes),
    status: "draft",
    lines: rows,
    receipts: [],
  };
  if (prior) Object.assign(prior, order);
  else {
    state.orders.push(order);
    state.nextNumber++;
  }
  return { orderId: order.id };
}

function place(order, state, team, now) {
  if (order.status !== "draft")
    fail("Only a draft can be marked ordered.", 409);
  active(team.people, order.buyerId, "buyer");
  active(team.vendors, order.vendorId, "vendor");
  for (const line of order.lines) {
    // Existing drafts may predate the whole-piece check.
    requireWholePieces(line.unit, line.quantity);
    if (line.unitCents === null)
      fail("Enter a price on every line before placing the order.");
    if (line.stockId) active(state.items, line.stockId, "stock item");
  }
  order.status = "ordered";
  order.orderedAt = now;
}

function receive(order, state, command, team, now) {
  if (!["ordered", "partial"].includes(order.status))
    fail("Only an outstanding order can receive items.", 409);
  const changes = new Map(),
    stock = new Map();
  const received = lines(command.lines).map((data) => {
    const line = find(order.lines, data.lineId, "order line");
    if (changes.has(line)) fail("Enter each order line once per receipt.");
    // A delivery can be held for inspection. Only accepted units ever reach
    // inventory or complete an operation. Rejections reopen that quantity for
    // replacement, so they must never count against future good deliveries.
    const arrived = units(data.delivered ?? 0);
    const rejected = units(data.rejected ?? 0);
    const amount = units(data.quantity ?? 0);
    const outstanding = units(line.quantity) - units(line.received);
    const held = units(line.pendingInspection ?? 0);
    const inspection = held > 0 || !!order.rfqId;
    if (arrived) {
      if (arrived + held > outstanding || amount || rejected)
        fail("Enter just the outstanding delivery before inspecting it.", 409);
    } else {
      if (!(amount + rejected)) fail("Enter a quantity greater than zero.");
      if (inspection && amount + rejected > held)
        fail("Record this delivery before accepting or rejecting it.", 409);
      if (rejected && (!held || !notes(command.note)))
        fail("Enter a reason for the rejected pieces.");
    }
    requireWholePieces(
      line.unit,
      arrived / SCALE,
      amount / SCALE,
      rejected / SCALE,
    );
    const quantity = amount / SCALE;
    const next = units(line.received) + amount;
    if (next > units(line.quantity))
      fail("The receipt exceeds the outstanding quantity on a line.", 409);
    const update = { received: next / SCALE };
    if (held || arrived)
      update.pendingInspection = (held + arrived - amount - rejected) / SCALE;
    if (rejected)
      update.rejected = (units(line.rejected || 0) + rejected) / SCALE;
    changes.set(line, update);
    if (line.stockId && amount)
      stock.set(line.stockId, (stock.get(line.stockId) ?? 0) + amount);
    return {
      lineId: line.id,
      quantity,
      ...(arrived && { delivered: arrived / SCALE }),
      ...(rejected && { rejected: rejected / SCALE }),
    };
  });

  const by = actor(team);
  const receipt = {
    id: crypto.randomUUID(),
    at: now,
    by,
    note: notes(command.note),
    lines: received,
  };
  // Multiple lines can deliver the same SKU at different prices. Validate
  // their combined stock effect before committing even the first line.
  const postings = [];
  for (const [id, change] of stock) {
    const item = active(state.items, id, "stock item");
    const balance = nextBalance(item, change);
    postings.push([
      item,
      movement(
        item,
        change / SCALE,
        balance,
        "Purchase order receipt",
        now,
        by,
        order,
      ),
    ]);
  }
  for (const [item, entry] of postings) {
    state.movements.push(entry);
    item.onHand = entry.balance;
  }
  for (const [line, update] of changes) Object.assign(line, update);
  order.receipts.push(receipt);
  const complete = order.lines.every((line) => line.received === line.quantity);
  order.status = complete
    ? "received"
    : order.lines.some((l) => l.received)
      ? "partial"
      : "ordered";
  if (complete) order.receivedAt = now;
}

export function applyInventory(state, command, team, now) {
  const { action } = record(command);
  switch (action) {
    case "saveItem":
      return saveItem(state, command.item, team, now);
    case "adjust":
      return adjust(state, command, team, now);
    case "archiveItem":
    case "restoreItem":
      return archive(state, command);
    case "saveOrder":
      return saveOrder(state, command.order, team, now);
    case "place":
    case "cancel":
    case "receive": {
      const order = find(state.orders, command.orderId, "purchase order");
      if (action === "place") place(order, state, team, now);
      else if (action === "receive") receive(order, state, command, team, now);
      else {
        if (!OPEN.includes(order.status))
          fail("This order is already closed.", 409);
        if (order.lines.some((line) => line.pendingInspection))
          fail("Finish inspecting delivered pieces before cancelling.", 409);
        order.status = "cancelled";
        order.cancelledAt = now;
      }
      order.updatedAt = now;
      return { orderId: order.id };
    }
    default:
      fail("Unknown inventory action.");
  }
}
