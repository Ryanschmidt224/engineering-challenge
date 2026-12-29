import { salesStockIds, sameComponents } from "./configured-sale.js";
import { node } from "./workshop-ui.js";
import { shopDate } from "./order-schedule.js";
import { automaticBatches, forecastLines } from "./sales-forecast.js";
import { branch, status } from "./quote-view.js";
import {
  action,
  block,
  line,
  note,
  field,
  group,
  dollars,
  qty,
  dateLabel,
  lineName,
  snapshot,
  totalOf,
} from "./sales-ui.js";

function reviewLine(panel, q, item, tree, result, multi) {
  const n = item.lineNo;
  const service = item.kind === "service";
  const title = (multi ? "Line " + n + " · " : "") + lineName(item);
  panel.append(
    block(
      "sale-line",
      node("h3", title),
      node("strong", dollars(item.totalCents)),
    ),
    line("Customer PO or reference", item.reference),
  );
  const metrics = block("sale-metrics");
  if (!service) {
    if (tree.configured) {
      for (const edge of result.top.inputs)
        metrics.append(
          line(
            edge.row.item.sku || edge.row.item.name,
            qty(Math.min(edge.need, edge.row.used)) +
              " of " +
              qty(edge.need) +
              " in stock",
          ),
        );
    } else
      metrics.append(
        line("From stock", qty(result.top.used) + " of " + qty(item.quantity)),
        line("Still needed", qty(item.quantity - result.top.used)),
      );
    if (item.fromStock !== result.top.used)
      panel.append(
        note(
          "Available at quotation · " +
            qty(item.fromStock) +
            " " +
            item.unit +
            ". The accepted price stays at " +
            dollars(item.totalCents) +
            ".",
          true,
        ),
      );
    if (
      (item.configuration &&
        !sameComponents(item.configuration, tree.configuration)) ||
      String(tree.partRevision || "") !== item.partRevision ||
      (tree.releaseId || "") !== item.releaseId ||
      tree.unit !== item.unit ||
      tree.name !== item.description ||
      (tree.sku || "") !== item.sku
    )
      throw Error(
        "The part or revision changed. Check the approved design and agree on a new quote before proceeding.",
      );
  } else
    metrics.append(line("Custom work", qty(item.quantity) + " " + item.unit));
  metrics.append(
    line("Quoted ready", dateLabel(item.ready)),
    line("Rechecked ready", dateLabel(result.date)),
  );
  panel.append(metrics);
  if (!service && (result.days !== 0 || result.top.arrivals?.length))
    panel.append(
      group(
        "Check the limiting step · " + status(result),
        block("quote-body", branch(result.top, result, shopDate())),
      ),
    );
  if (result.fees !== item.fees || result.unpriced)
    panel.append(
      note(
        "Recheck expedite costs before confirming. The customer price is locked.",
        true,
      ),
    );
  const form = block("sale-actions");
  const requested = item.requested || q.requested;
  const due = field(
    form,
    (multi ? "Line " + n + " · " : "") + "Agreed customer due date",
    requested && requested >= item.ready ? requested : item.ready,
    { type: "date", required: true },
  );
  const warning = block("sale-warning"),
    approve = node("input");
  approve.type = "checkbox";
  const check = node("label", "", "sale-radio");
  check.append(
    approve,
    "I reconfirmed the schedule with the customer" +
      (multi ? " for line " + n : "") +
      ".",
  );
  warning.append(
    note(
      "The current estimate is later than quoted, misses the agreed date or needs confirmation.",
      true,
    ),
    check,
  );
  function timing() {
    approve.checked = false;
    const delay =
      !result.date || result.date > item.ready || result.date > due.value;
    warning.hidden = !delay;
    approve.required = delay;
  }
  due.oninput = timing;
  timing();
  panel.append(form, warning);
  return () => {
    if (!due.reportValidity() || (!warning.hidden && !approve.reportValidity()))
      return;
    return {
      lineNo: n,
      dueDate: due.value,
      reviewedReady: result.date,
      reviewedStock: result.top.used,
      confirmDelay: !warning.hidden && approve.checked,
    };
  };
}

export async function review(root, q, ctx, open) {
  const panel = block(
    "sale-panel",
    block(
      "sale-line",
      node("h3", "Confirm customer order"),
      node("strong", dollars(totalOf(open))),
    ),
  );
  const loading = note(
    "Rechecking availability against open orders and the latest stock…",
  );
  panel.append(loading);
  root.append(panel);
  try {
    // Drop unapproved lines before running the shared forecast. This also
    // removes any excess lot that depended on a now-unselected purchase.
    const ids = salesStockIds(open);
    const trees = new Map();
    for (let at = 0; at < ids.length; at += 4) {
      await Promise.all(
        ids.slice(at, at + 4).map(async (id) => {
          const { tree, revision } = await snapshot(id);
          if (revision !== ctx.state.revision)
            throw Error("Stock changed. Refresh to review current quantities.");
          trees.set(id, tree);
        }),
      );
      if (!panel.isConnected) return;
    }
    const today = shopDate();
    const estimates = forecastLines(
      open,
      trees,
      today,
      false,
      ctx.state.customerOrders.filter((o) => o.quoteId === q.id),
    );
    loading.remove();
    const checks = open.map((l, i) =>
      reviewLine(
        panel,
        q,
        l,
        estimates[i].tree,
        estimates[i].result,
        q.lines?.length > 1,
      ),
    );
    for (const { item, quantity, shortage, surplus } of automaticBatches(
      estimates,
      ctx.state.items,
    )) {
      panel.append(
        note(
          "Automatic replenishment · " +
            (item.sku || item.name) +
            ". Build " +
            qty(quantity) +
            " " +
            item.unit +
            " when material and revision checks pass. " +
            "Needed for open demand · " +
            qty(shortage) +
            ". Extra for stock · " +
            qty(surplus) +
            ". Only the approved quantity is billed.",
        ),
      );
    }
    if (open.length > 1) {
      const days = estimates.map((e) => e.result.date);
      panel.append(
        line(
          "All selected lines ready",
          dateLabel(days.every(Boolean) && days.sort().at(-1)),
        ),
      );
    }
    panel.append(
      note(
        ids.length
          ? "Confirmation reserves available stock and runs replenishment rules. On-hand stock changes at shipment."
          : "Custom work is billed on delivery and does not consume inventory.",
      ),
    );
    panel.append(
      action(ctx, "Confirm order", () => {
        const lines = [];
        for (const check of checks) {
          const data = check();
          if (!data) return;
          lines.push(data);
        }
        return {
          action: "convertQuote",
          date: today,
          quoteId: q.id,
          ...(q.lines ? { lines } : lines[0]),
        };
      }),
    );
  } catch (e) {
    loading.remove();
    panel.append(note(e.message, true));
  }
}
