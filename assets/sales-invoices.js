import { node } from "./workshop-ui.js";
import {
  action,
  field,
  block,
  line,
  note,
  group,
  link,
  dollars,
  qty,
  rev,
  quoteURL,
} from "./sales-ui.js";
import { priorityLabels } from "./manufacturing/lead-time.js";
import { customerPaper, printDocument } from "./sales-document.js";

export function appendSale(body, order, ctx) {
  if (!order.quoteId) return;
  const q = ctx.state.quotes?.find((item) => item.id === order.quoteId);
  if (!q) {
    body.append(note("Refresh to load the accepted quote.", true));
    return;
  }
  const host = block("sale-box");
  body.append(host);
  host.append(
    block(
      "sale-line",
      link(rev(q), quoteURL(q.id)),
      node(
        "strong",
        priorityLabels[q.priority] + " · " + dollars(q.totalCents),
      ),
    ),
  );
  const bills = (ctx.state.invoices || []).filter(
    (item) => item.customerOrderId === order.id,
  );
  if (!bills.length) {
    host.append(
      note(
        order.cancelled
          ? "No shipments to invoice."
          : "Each shipment creates a draft invoice here.",
      ),
    );
    return;
  }
  host.append(node("h3", "Invoices"));
  let paid = true,
    revenue = 0;
  for (const bill of bills) {
    revenue += bill.totalCents;
    const draft = bill.stage === "draft";
    const panel = group(
      bill.number +
        " · " +
        qty(bill.quantity) +
        " " +
        q.unit +
        " · " +
        dollars(bill.totalCents) +
        " · " +
        (draft ? "Draft" : bill.stage === "paid" ? "Paid" : "Issued"),
    );
    const paper = customerPaper(q, bill);
    const actions = block("sale-actions", printDocument(paper));
    if (bill.stage !== "paid") {
      paid = false;
      actions.append(
        action(ctx, draft ? "Mark issued" : "Mark paid", () => ({
          action: draft ? "issueInvoice" : "payInvoice",
          invoiceId: bill.id,
        })),
      );
      panel.append(
        note(
          draft
            ? "Send the printed invoice or PDF to the customer, then record it as issued."
            : "Mark paid after you receive payment. This records the payment status only.",
        ),
      );
    }
    panel.append(actions, paper);
    host.append(panel);
  }
  // For cancelled balances compare cost only against what actually shipped.
  if (
    Math.round((order.quantity - order.fulfilled - order.cancelled) * 10000) > 0
  )
    return;
  if (!paid) {
    host.append(note("Record payment for all invoices to close the sale."));
    return;
  }
  const done = order.actualCostCents != null;
  const review = group(
    done ? "Sale closed · Review margin" : "Review actual cost and close sale",
  );
  review.open = !done;
  host.append(review);
  review.append(
    line("Shipped revenue", dollars(revenue)),
    line("Estimated cost for full quote", dollars(q.costCents)),
  );
  const summary = block("sale-calcs");
  function compare(cost) {
    const profit = revenue - cost;
    summary.replaceChildren(
      line("Actual gross profit", dollars(profit)),
      line(
        "Actual margin",
        revenue ? ((100 * profit) / revenue).toFixed(1) + "%" : "—",
      ),
    );
    if (!order.cancelled)
      summary.append(line("Cost vs. estimate", dollars(cost - q.costCents)));
  }
  if (done) {
    review.append(line("Actual cost", dollars(order.actualCostCents)), summary);
    compare(order.actualCostCents);
  } else {
    const costs = block("sale-actions");
    const actual = field(costs, "Total actual cost ($)", "", {
      type: "number",
      min: 0,
      max: 999999999,
      step: "0.01",
      required: true,
    });
    actual.oninput = () =>
      actual.validity.valid
        ? compare(Math.round(actual.valueAsNumber * 100))
        : summary.replaceChildren();
    costs.append(
      action(
        ctx,
        "Close sale",
        () =>
          actual.reportValidity() && {
            action: "closeSale",
            customerOrderId: order.id,
            actualCostCents: Math.round(actual.valueAsNumber * 100),
          },
      ),
    );
    review.append(
      note(
        "Include material, setup, labor, outside work and rush fees for the units shipped. Closing locks this cost.",
      ),
      costs,
      summary,
    );
  }
}
