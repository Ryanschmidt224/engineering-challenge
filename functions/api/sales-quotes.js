import { quoteSnapshot } from "./quote.js";
import { forecast } from "../../assets/quote-model.js";
import { priceQuote } from "../../assets/sales-model.js";
import { priorityLabels } from "../../assets/manufacturing/lead-time.js";
import { units, scale } from "../../assets/work-order-stock.js";
import { scheduleDate } from "./work-schedule.js";
import { changeCustomerOrder } from "./customer-orders.js";
import { changeInvoice, closeSale } from "./sales-invoices.js";
import { resolveProductionStock } from "./inventory-source.js";
import { decorateWork } from "./work-holds.js";

function fail(message, status = 409) {
  throw Object.assign(Error(message), { status });
}
function text(value, label, max, required = false) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (required && !value.trim()) ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    fail("Enter a valid " + label + " up to " + max + " characters.", 400);
  return value.trim();
}
function amount(value, field, max = 999999) {
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > max ||
    Math.round(value * 100) / 100 !== value
  )
    fail(
      "Use 0 to " + max + " and at most two decimal places for " + field + ".",
      400,
    );
  return value;
}
function today(value, now) {
  // Dates are shop days rather than UTC timestamps. Allow the two sides
  // of local midnight, but never use a stale tab to backdate acceptance.
  const day = scheduleDate(value ?? now.slice(0, 10), "shop date");
  if (Math.abs(Date.parse(day) - Date.parse(now.slice(0, 10))) > 86400000)
    fail("Refresh the page to use today's date.");
  return day;
}
function fields(state, input) {
  const item = state.items.find((i) => i.id === input?.stockId && !i.archived);
  if (!item) fail("Choose an active inventory item.");
  const { quantity, priority, notes = "" } = input;
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > 1e6 ||
    units(quantity) / scale !== quantity ||
    (item.unit.normalize("NFKC").toLowerCase().trim() === "pcs" &&
      !Number.isInteger(quantity))
  )
    fail(
      "Enter a positive quantity up to 1,000,000. Use whole pieces or up to four decimal places for other units.",
      400,
    );
  if (typeof priority !== "string" || !Object.hasOwn(priorityLabels, priority))
    fail("Choose a quote priority.", 400);
  if (
    typeof notes !== "string" ||
    notes.length > 2000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(notes)
  )
    fail("Limit customer terms to 2,000 characters.", 400);
  return {
    customer: text(input.customer, "customer name", 120, true),
    rfq: text(input.rfq ?? "", "customer RFQ", 80),
    stockId: item.id,
    quantity,
    priority,
    notes: notes.trim(),
    requested: scheduleDate(input.requested, "requested ready date", false),
    valid: scheduleDate(input.valid, "offer expiration date"),
    material: amount(input.material, "material"),
    setup: amount(input.setup, "setup time"),
    cycle: amount(input.cycle, "shop time"),
    service: amount(input.service, "outside services"),
    rate: amount(input.rate, "shop rate"),
    extra: amount(input.extra, "other costs"),
    margin: amount(input.margin, "gross margin", 90),
  };
}

// Quote projections annotate the stock and job rows for display. Run them
// on copies so a sales estimate cannot persist a hold or rewrite a routing.
async function review(db, identity, state, quote, date, revisions) {
  const projected = {
    ...state,
    items: state.items.map((i) => ({ ...i })),
    orders: structuredClone(state.orders),
    workOrders: structuredClone(state.workOrders),
    batches: structuredClone(state.batches),
  };
  await resolveProductionStock(db, identity.ownerId, projected);
  await decorateWork(db, identity.ownerId, projected);
  const { tree } = await quoteSnapshot(
    db,
    identity,
    projected,
    new URLSearchParams({ stock: quote.stockId }),
    revisions,
  );
  const item = state.items.find((i) => i.id === quote.stockId);
  if (!item || item.archived || tree.unit !== item.unit)
    fail("Review this stock item and its unit.");
  let plan;
  try {
    plan = forecast(tree, quote.quantity, quote.priority, date);
  } catch (error) {
    fail(error.message);
  }
  const { fees, days, unpriced, top } = plan;
  const { costCents, unitCents, totalCents } = priceQuote(quote, fees);
  return {
    sku: tree.sku || item.sku || "",
    description: tree.name || item.name,
    unit: item.unit,
    partRevision: String(tree.partRevision || ""),
    releaseId: tree.releaseId || "",
    date,
    fees,
    days,
    unpriced,
    ready: plan.date,
    fromStock: top.used,
    costCents,
    unitCents,
    totalCents,
  };
}

function current(state, id, ...stages) {
  const q = state.quotes.find((row) => row.id === id);
  if (!q || !stages.includes(q.stage) || q.customerOrderId)
    fail("This quote has changed. Open its current revision.");
  return q;
}
function accept(state, q, reference, now, by) {
  if (!state.items.some((i) => i.id === q.stockId && !i.archived))
    fail("Restore the quoted stock item before accepting.");
  const key = (s) => s.trim().normalize("NFKC").toLowerCase();
  const po = text(reference, "customer PO or reference", 80, true);
  const matches = (row) =>
    key(row.name || row.customer) === key(q.customer) &&
    key(row.reference) === key(po);
  if (
    state.customerOrders.some((o) => o.source === "customer" && matches(o)) ||
    state.quotes.some((r) => r.stage === "accepted" && matches(r))
  )
    fail(
      "This customer reference was already recorded. Check the original order.",
    );
  Object.assign(q, {
    stage: "accepted",
    reference: po,
    acceptedAt: now,
    acceptedBy: by,
  });
}

function convert(state, q, cmd, check, team, now) {
  const dueDate = scheduleDate(cmd.dueDate, "agreed customer due date");
  if (
    cmd.reviewedReady !== check.ready ||
    cmd.reviewedStock !== check.fromStock
  )
    fail("Availability changed. Refresh the stock check and review the date.");
  const atRisk = !check.ready || check.ready > q.ready || check.ready > dueDate;
  if (atRisk && cmd.confirmDelay !== true)
    fail(
      "Reconfirm the changed schedule with the customer before recording this order.",
    );
  // Use the normal sales admission path, preserving FIFO reservations,
  // duplicate reference protection and the same replenishment transaction.
  const result = changeCustomerOrder(
    state,
    {
      action: "recordCustomerOrder",
      source: "customer",
      name: q.customer,
      reference: q.reference,
      quantity: q.quantity,
      stockId: q.stockId,
      dueDate,
    },
    team,
    now,
    q.id,
  );
  const order = state.customerOrders.find(
    (o) => o.id === result.customerOrderId,
  );
  Object.assign(order, {
    quoteId: q.id,
    quoteNumber: q.number,
    quoteRevision: q.revision,
    priority: q.priority,
    reviewedReady: check.ready,
    reviewedStock: check.fromStock,
    ...(atRisk && { scheduleConfirmedAt: now }),
  });
  Object.assign(q, {
    customerOrderId: order.id,
    convertedAt: now,
    convertedBy: team.actorName,
  });
  return result;
}

export async function changeSales(
  db,
  identity,
  state,
  cmd,
  team,
  now,
  revisions,
) {
  const { action } = cmd,
    by = team.actorName;
  if (action === "issueInvoice" || action === "payInvoice")
    return changeInvoice(state, cmd, by, now);
  if (action === "closeSale") return closeSale(state, cmd, by, now);
  const date = today(cmd.date, now);
  const estimate = (q) => review(db, identity, state, q, date, revisions);
  if (action === "saveQuote" || action === "reviseQuote") {
    const revise = action === "reviseQuote";
    const prior = revise
      ? current(state, cmd.quoteId, "sent", "accepted")
      : cmd.quote?.id
        ? current(state, cmd.quote.id, "draft")
        : null;
    const draft = fields(state, revise ? prior : cmd.quote);
    if (revise) {
      const end = new Date(date);
      end.setUTCDate(end.getUTCDate() + 30);
      draft.valid = end.toISOString().slice(0, 10);
    }
    if (draft.valid < date)
      fail("Set an expiration on or after the quote date.", 400);
    const check = await estimate(draft);
    let target = prior;
    if (!prior || revise) {
      // Count only the original revision, so later revisions never
      // reissue an earlier number, including after backup restoration.
      target = {
        id: crypto.randomUUID(),
        recordType: "salesQuote",
        stage: "draft",
        number:
          prior?.number ||
          "Q-" + (1001 + state.quotes.filter((r) => r.revision === 1).length),
        revision: (prior?.revision ?? 0) + 1,
        createdAt: now,
        createdBy: by,
      };
      state.quotes.push(target);
      if (prior)
        Object.assign(prior, {
          stage: "superseded",
          supersededAt: now,
          supersededBy: by,
          updatedAt: now,
        });
    }
    Object.assign(target, draft, check, { updatedAt: now, updatedBy: by });
    return { quoteId: target.id };
  }
  if (action === "sendQuote") {
    const q = current(state, cmd.quoteId, "draft");
    const check = await estimate(q);
    verifyDesign(q, check);
    if (q.valid < date)
      fail("This offer has expired. Update the validity date first.");
    if (!check.ready || check.unpriced)
      fail("Confirm the lead time and any expedite fees before sending.");
    if (!check.totalCents) fail("Enter a selling price before sending.");
    if (
      [
        "ready",
        "date",
        "days",
        "fees",
        "costCents",
        "totalCents",
        "unitCents",
        "fromStock",
        "unpriced",
      ].some((k) => q[k] !== check[k])
    )
      fail(
        "The schedule or price changed. Save and review the new quote before sending.",
      );
    Object.assign(q, {
      stage: "sent",
      sentAt: now,
      sentBy: by,
      updatedAt: now,
      updatedBy: by,
    });
    return { quoteId: q.id };
  }
  const q = current(
    state,
    cmd.quoteId,
    action === "convertQuote" ? "accepted" : "sent",
  );
  let result = {};
  if (action === "acceptQuote") {
    if (q.valid < date) fail("This offer expired. Create a new revision.");
    accept(state, q, cmd.reference, now, by);
  } else if (action === "convertQuote") {
    const check = await estimate(q);
    verifyDesign(q, check);
    result = convert(state, q, cmd, check, team, now);
  } else fail("Unknown quotation action.", 400);
  Object.assign(q, { updatedAt: now, updatedBy: by });
  return { ...result, quoteId: q.id };
}
function verifyDesign(q, check) {
  if (
    ["sku", "description", "partRevision", "releaseId", "unit"].some(
      (k) => q[k] !== check[k],
    )
  )
    fail(
      "The part or released design changed. Review a new quote before ordering.",
    );
}
