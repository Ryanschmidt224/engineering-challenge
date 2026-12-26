// Each draft belongs to a physical shipment. Appending it under the same
// inventory receipt as the stock issue makes a retry safe for both records.
import { units } from "../../assets/work-order-stock.js";

function fail(message, status = 409) {
  throw Object.assign(Error(message), { status });
}

export function invoiceShipment(state, order, shipment, now) {
  const q = state.quotes.find((row) => row.id === order.quoteId);
  if (!q || q.customerOrderId !== order.id || q.stage !== "accepted")
    fail("Review the accepted quote before shipping this order.");
  const invoices = state.invoices;
  // Round cumulative sales once. Rounding every shipment independently
  // can overbill a fractional unit split between several deliveries.
  const billed = invoices
    .filter((i) => i.customerOrderId === order.id)
    .reduce((sum, i) => sum + i.totalCents, 0);
  const totalCents = Math.round(q.unitCents * order.fulfilled) - billed;
  if (
    !Number.isSafeInteger(totalCents) ||
    totalCents < 0 ||
    totalCents + billed > q.totalCents
  )
    fail("Review the previous invoices before shipping this order.");
  const invoice = {
    id: crypto.randomUUID(),
    recordType: "salesInvoice",
    number: "INV-" + (1001 + invoices.length),
    stage: "draft",
    customerOrderId: order.id,
    quoteId: q.id,
    movementId: shipment.movementId,
    quantity: shipment.quantity,
    unitCents: q.unitCents,
    totalCents,
    createdAt: now,
    createdBy: shipment.by,
  };
  invoices.push(invoice);
  shipment.invoiceId = invoice.id;
  return invoice.id;
}

export function changeInvoice(state, command, by, now) {
  const invoice = state.invoices.find((i) => i.id === command.invoiceId);
  if (!invoice) fail("This invoice is unavailable. Refresh the order.");
  if (command.action === "issueInvoice") {
    if (invoice.stage !== "draft") fail("Only a draft invoice can be issued.");
    Object.assign(invoice, { stage: "issued", issuedAt: now, issuedBy: by });
  } else {
    if (command.action !== "payInvoice" || invoice.stage !== "issued")
      fail("Only an issued invoice can be marked paid.");
    Object.assign(invoice, { stage: "paid", paidAt: now, paidBy: by });
  }
  return {
    invoiceId: invoice.id,
    customerOrderId: invoice.customerOrderId,
    quoteId: invoice.quoteId,
  };
}

export function closeSale(state, command, by, now) {
  const order = state.customerOrders.find(
    (o) => o.id === command.customerOrderId,
  );
  if (
    !order?.quoteId ||
    order.closedAt ||
    !order.fulfilled ||
    units(order.quantity) !== units(order.cancelled) + units(order.fulfilled)
  )
    fail("Ship the order or cancel its remaining balance before closeout.");
  const bills = state.invoices.filter((i) => i.customerOrderId === order.id);
  if (
    bills.some((i) => i.stage !== "paid") ||
    bills.reduce((sum, i) => sum + units(i.quantity), 0) !==
      units(order.fulfilled)
  )
    fail("Issue and mark each shipment invoice paid before closeout.");
  const { actualCostCents } = command;
  if (!Number.isSafeInteger(actualCostCents) || actualCostCents < 0)
    fail("Enter the total actual cost in dollars and cents.", 400);
  Object.assign(order, {
    actualCostCents,
    closedAt: now,
    closedBy: by,
    updatedAt: now,
  });
  return { customerOrderId: order.id, quoteId: order.quoteId };
}
