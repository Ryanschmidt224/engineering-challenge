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
  quoteLines,
  orderURL,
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
  const lines = quoteLines(q);
  const sold = lines.find((l) => l.lineNo === (order.quoteLineNo || 1));
  if (!sold) {
    body.append(note("Refresh to load the accepted line.", true));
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
        [
          lines.length > 1 && "Line " + sold.lineNo,
          order.serviceOnly ? "Custom work" : priorityLabels[sold.priority],
          dollars(sold.totalCents),
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    ),
  );
  const related = lines.filter(
    (l) =>
      l.customerOrderId &&
      l.customerOrderId !== order.id &&
      l.reference === sold.reference,
  );
  if (related.length) {
    const links = block("sale-actions", node("span", "Same PO"));
    for (const l of related)
      links.append(
        link(
          "Line " + l.lineNo + " · " + l.description,
          orderURL(l.customerOrderId),
        ),
      );
    host.append(links);
  }
  const bills = (ctx.state.invoices || []).filter(
    (item) => item.customerOrderId === order.id,
  );
  if (!bills.length) {
    host.append(
      note(
        order.cancelled
          ? "No deliveries to invoice."
          : order.serviceOnly
            ? "Each delivery creates a draft invoice here."
            : "Each shipment creates a draft invoice here.",
      ),
    );
    return;
  }
  host.append(node("h3", "Invoices"));
  const requested = new URLSearchParams(location.search).get("invoice");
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
        sold.unit +
        " · " +
        dollars(bill.totalCents) +
        " · " +
        (draft ? "Draft" : bill.stage === "paid" ? "Paid" : "Issued"),
    );
    // Split deliveries share an order. Only expand the exact invoice selected.
    panel.open = bill.id === requested;
    const paper = customerPaper(q, bill);
    const actions = block("sale-actions", printDocument(paper));
    if (bill.stage !== "paid") {
      paid = false;
      if (ctx.can("issueInvoice"))
        actions.append(
          action(ctx, draft ? "Mark issued" : "Mark paid", () => ({
            action: draft ? "issueInvoice" : "payInvoice",
            invoiceId: bill.id,
          })),
        );
      if (ctx.can("issueInvoice"))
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
    done
      ? "Sale closed · Review margin"
      : ctx.can("closeSale")
        ? "Review actual cost and close sale"
        : "Sale margin",
  );
  review.open = !done;
  host.append(review);
  review.append(
    line(
      order.serviceOnly ? "Delivered revenue" : "Shipped revenue",
      dollars(revenue),
    ),
    line("Estimated cost for full line", dollars(sold.costCents)),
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
      summary.append(line("Cost vs. estimate", dollars(cost - sold.costCents)));
  }
  if (done) {
    review.append(line("Actual cost", dollars(order.actualCostCents)), summary);
    compare(order.actualCostCents);
  } else if (ctx.can("closeSale")) {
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
        "Include material, setup, labor, outside work and rush fees for the units delivered. Closing locks this cost.",
      ),
      costs,
      summary,
    );
  }
}
