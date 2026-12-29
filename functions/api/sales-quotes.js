import { unfinishedQuote } from "./sales-worksheet.js";
import { salesStockIds } from "../../assets/configured-sale.js";
import { scheduleDate } from "./work-schedule.js";
import { changeCustomerOrder } from "./customer-orders.js";
import { changeInvoice, closeSale } from "./sales-invoices.js";
import {
  draftFields,
  priceDraft,
  reviewLines,
  text,
  verifyDesign,
  verifySend,
} from "./sales-lines.js";

function fail(message, status = 409) {
  throw Object.assign(Error(message), { status });
}
function today(value, now) {
  // Dates are shop days rather than UTC timestamps. Allow the two sides
  // of local midnight, but never use a stale tab to backdate acceptance.
  const day = scheduleDate(value ?? now.slice(0, 10), "shop date");
  if (Math.abs(Date.parse(day) - Date.parse(now.slice(0, 10))) > 86400000)
    fail("Refresh the page to use today's date.");
  return day;
}

// Older quotes store their only line on the quote itself. Keep those records
// readable and billable without rewriting the history of a sent offer.
const linesOf = (q) => q.lines ?? [q];
const accepted = (line) => (line.approval ?? line.stage) === "accepted";
const pending = (line) => line.approval === "pending" || line.stage === "sent";
const key = (s) => s.normalize("NFKC").trim().toLowerCase();

function current(state, id, ...stages) {
  const q = state.quotes.find((row) => row.id === id);
  if (!q || !stages.includes(q.stage))
    fail("This quote has changed. Open its current revision.");
  return q;
}

function checkReference(state, q, reference) {
  const po = text(reference, "customer PO or reference", 80, true);
  const matches = (customer, ref) =>
    key(customer) === key(q.customer) && key(ref) === key(po);
  // One PO may cover multiple lines or later approvals of the same offer.
  // Other quotes and manually entered orders must not reuse the commitment.
  if (
    state.customerOrders.some(
      (o) =>
        o.source === "customer" &&
        o.quoteId !== q.id &&
        matches(o.name, o.reference),
    ) ||
    state.quotes.some(
      (r) =>
        r.id !== q.id &&
        r.stage === "accepted" &&
        linesOf(r).some((l) => accepted(l) && matches(r.customer, l.reference)),
    )
  )
    fail(
      "This customer reference was already recorded. Check the original order.",
    );
  return po;
}

function selections(q, cmd) {
  const lines = linesOf(q);
  const decisions = new Map();
  // Legacy commands without a selection meant "approve the whole offer".
  // Explicit empty selections never mean consent.
  if (cmd.acceptLines === undefined && cmd.declineLines === undefined) {
    for (const row of lines) if (pending(row)) decisions.set(row, "accepted");
  } else {
    for (const [choice, numbers] of [
      ["accepted", cmd.acceptLines],
      ["declined", cmd.declineLines],
    ]) {
      if (numbers === undefined) continue;
      if (!Array.isArray(numbers) || numbers.length > lines.length)
        fail("Choose valid quote lines.", 400);
      for (const n of numbers) {
        if (!Number.isInteger(n) || n < 1 || n > lines.length)
          fail("Choose valid quote lines.", 400);
        const row = lines[n - 1];
        if (!pending(row) || decisions.has(row))
          fail("Choose each pending line only once. Refresh this quote.");
        decisions.set(row, choice);
      }
    }
  }
  if (!decisions.size) fail("Choose at least one pending line.");
  // A group represents one negotiated setup or quantity break. Treating
  // only the cheapest line as accepted would change the agreed pricing.
  const groups = new Map();
  for (const row of lines) {
    if (!row.group) continue;
    const group = key(row.group);
    const choice = decisions.get(row);
    if (groups.has(group) && groups.get(group) !== choice)
      fail(
        "Approve or decline all lines in pricing group " +
          row.group +
          " together.",
      );
    groups.set(group, choice);
  }
  for (const row of lines) {
    if (!row.requiresLine || decisions.get(row) !== "accepted") continue;
    const needs = lines[row.requiresLine - 1];
    if (!needs || (!accepted(needs) && decisions.get(needs) !== "accepted"))
      fail(
        "Approve equipment line " +
          row.requiresLine +
          " before or with its service.",
      );
  }
  return decisions;
}

async function decide(state, q, cmd, estimate, now, by) {
  const decisions = selections(q, cmd);
  const chosen = linesOf(q).filter((row) => decisions.get(row) === "accepted");
  if (chosen.length) {
    const reference = checkReference(state, q, cmd.reference);
    // Rerun the accepted subset in displayed order. Pending lines no longer
    // claim stock. The result is a dated check, never a change to the signed
    // price or a reservation before the shop confirms the customer order.
    const open = linesOf(q).filter(
      (row) =>
        !row.customerOrderId &&
        (accepted(row) || decisions.get(row) === "accepted"),
    );
    const checks = await estimate(open);
    for (const [i, line] of open.entries()) {
      if (!decisions.has(line)) continue;
      const check = checks[i];
      verifyDesign(line, check);
      Object.assign(line, {
        ...(q.lines && { approval: "accepted" }),
        reference,
        acceptedAt: now,
        acceptedBy: by,
        acceptedReady: check.ready,
        acceptedStock: check.fromStock,
      });
    }
    Object.assign(q, {
      stage: "accepted",
      reference,
      acceptedAt: now,
      acceptedBy: by,
    });
  }
  for (const [line, choice] of decisions) {
    if (choice !== "declined") continue;
    Object.assign(line, {
      ...(q.lines && { approval: "declined" }),
      declinedAt: now,
      declinedBy: by,
    });
  }
  if (
    q.lines
      ? q.lines.every((row) => row.approval === "declined")
      : !chosen.length
  )
    Object.assign(q, { stage: "declined", declinedAt: now, declinedBy: by });
}

function convertLine(state, q, line, review, check, team, now) {
  verifyDesign(line, check);
  const dueDate = scheduleDate(review.dueDate, "agreed customer due date");
  if (
    review.reviewedReady !== check.ready ||
    review.reviewedStock !== check.fromStock
  )
    fail("Availability changed. Refresh the stock check and review the date.");
  const atRisk =
    !check.ready || check.ready > line.ready || check.ready > dueDate;
  if (atRisk && review.confirmDelay !== true)
    fail(
      "Reconfirm the changed schedule with the customer before recording this order.",
    );
  // Keep the normal FIFO admission path. Only this trusted server call may
  // add another line to the same PO or create service work without stock.
  const result = changeCustomerOrder(
    state,
    {
      action: "recordCustomerOrder",
      source: "customer",
      name: q.customer,
      reference: line.reference,
      quantity: line.quantity,
      stockId: line.stockId,
      dueDate,
    },
    team,
    now,
    { quoteId: q.id, line },
  );
  const order = state.customerOrders.find(
    (o) => o.id === result.customerOrderId,
  );
  Object.assign(order, {
    quoteId: q.id,
    // Later shipping and planning reads need the promised release even
    // when the quote register is not part of the requested view.
    ...(!order.serviceOnly &&
      !order.configuration && {
        releaseId: line.releaseId || "",
        partRevision: line.partRevision || "",
      }),
    quoteNumber: q.number,
    quoteRevision: q.revision,
    ...(q.lines && { quoteLineNo: line.lineNo }),
    ...(order.serviceOnly && { leadDays: line.leadDays }),
    ...(line.requiresLine && {
      requiresLine: line.requiresLine,
      requiresOrderId: q.lines[line.requiresLine - 1].customerOrderId,
    }),
    priority: line.priority,
    reviewedReady: check.ready,
    reviewedStock: check.fromStock,
    ...(atRisk && { scheduleConfirmedAt: now }),
  });
  Object.assign(line, {
    customerOrderId: order.id,
    convertedAt: now,
    convertedBy: team.actorName,
  });
  return order;
}

async function convert(state, q, cmd, estimate, team, now) {
  const open = linesOf(q).filter(
    (line) => accepted(line) && !line.customerOrderId,
  );
  if (!open.length) fail("No approved lines remain to order.");
  const reviews = cmd.lines ?? (q.lines ? null : [cmd]);
  if (!Array.isArray(reviews) || reviews.length !== open.length)
    fail("Review every approved line before confirming.");
  // Key by line number, but place orders in offer order. Reordering the
  // request must not change which line gets the last available piece.
  const checks = await estimate(open);
  const orders = open.map((line, i) => {
    const review = reviews.find(
      (row) => row && (q.lines ? row.lineNo === line.lineNo : true),
    );
    if (!review) fail("Review every approved line before confirming.");
    return convertLine(state, q, line, review, checks[i], team, now);
  });
  const first = orders[0];
  return {
    customerOrderId: first.id,
    stockId: first.stockId,
    ...(q.lines && {
      stockIds: salesStockIds(open),
      customerOrderIds: orders.map((o) => o.id),
    }),
  };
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
  const estimate = (lines) =>
    reviewLines(db, identity, state, lines, date, revisions, cmd.quoteId);
  const updated = { updatedAt: now, updatedBy: by };
  if (action === "saveQuote" || action === "reviseQuote") {
    const revise = action === "reviseQuote";
    const prior = revise
      ? current(state, cmd.quoteId, "sent", "accepted", "declined")
      : cmd.quote?.id
        ? current(state, cmd.quote.id, "draft")
        : null;
    if (revise && linesOf(prior).some((line) => line.customerOrderId))
      fail(
        "An order already uses this revision. Create a new quote for additional work.",
      );
    if (!revise && prior?.lines && !cmd.quote.lines)
      fail("Refresh before editing a quote with line items.");
    let offer;
    if (!revise && cmd.worksheet === true) {
      offer = unfinishedQuote(cmd.quote, date);
    } else {
      const draft = draftFields(state, revise ? prior : cmd.quote);
      if (revise) {
        const end = new Date(date);
        end.setUTCDate(end.getUTCDate() + 30);
        draft.valid = end.toISOString().slice(0, 10);
      }
      if (draft.valid < date)
        fail("Set an expiration on or after the quote date.", 400);
      offer = priceDraft(draft, await estimate(linesOf(draft)));
    }
    const replace = prior && !revise;
    // A fresh object also lets a legacy draft gain lines without retaining
    // its old top-level SKU. Revisions must never inherit an approval link.
    const target = {
      id: replace ? prior.id : crypto.randomUUID(),
      recordType: "salesQuote",
      stage: "draft",
      number:
        prior?.number ||
        "Q-" + (1001 + state.quotes.filter((r) => r.revision === 1).length),
      revision: replace ? prior.revision : (prior?.revision ?? 0) + 1,
      createdAt: replace ? prior.createdAt : now,
      createdBy: replace ? prior.createdBy : by,
      ...offer,
      ...updated,
    };
    if (replace) state.quotes[state.quotes.indexOf(prior)] = target;
    else {
      state.quotes.push(target);
      if (prior)
        Object.assign(prior, {
          stage: "superseded",
          supersededAt: now,
          supersededBy: by,
          updatedAt: now,
        });
    }
    return { quoteId: target.id };
  }
  let q,
    result = {};
  if (action === "sendQuote") {
    q = current(state, cmd.quoteId, "draft");
    if (q.worksheet) fail("Complete and price all quote lines before sending.");
    if (q.valid < date)
      fail("This offer has expired. Update the validity date first.");
    const lines = linesOf(q);
    const checks = await estimate(lines);
    lines.forEach((line, i) => verifySend(line, checks[i]));
    Object.assign(q, { stage: "sent", sentAt: now, sentBy: by });
  } else if (action === "acceptQuote") {
    q = current(state, cmd.quoteId, "sent", "accepted");
    if (q.valid < date) fail("This offer expired. Create a new revision.");
    await decide(state, q, cmd, estimate, now, by);
  } else if (action === "convertQuote") {
    q = current(state, cmd.quoteId, "accepted");
    result = await convert(state, q, cmd, estimate, team, now);
  } else fail("Unknown quotation action.", 400);
  Object.assign(q, updated);
  return { ...result, quoteId: q.id };
}
