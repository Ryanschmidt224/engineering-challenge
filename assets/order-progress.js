import { requestQuoteLink } from "./request-quote-link.js";
import { shopDate } from "./order-schedule.js";
import { finishDate } from "./quote-model.js";
import { progressSchedule } from "./order-progress-model.js";
import { node } from "./workshop-ui.js";
import { partHref, workOrderHref } from "./part-links.js";
import { priorityLabels } from "./manufacturing/lead-time.js";
import { requestResult } from "./request-result.js";
import {
  customerBuildQuantity,
  orderQuantity,
  units,
  scale,
} from "./work-order-stock.js";

const { button } = window.BSUI;
const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const qty = (n) => format.format(n);
const join = (...parts) => parts.filter(Boolean).join(" · ");
const name = (item) =>
  join(item.sku, item.name !== item.sku && item.name) || "Component";
const due = (by) => by && "Need by " + by;
const workdays = (n) => (n === 1 ? "1 workday" : n + " workdays");
const line = (...parts) => node("div", join(...parts));
function link(text, url) {
  const a = node("a", text);
  a.href = url;
  return a;
}
function poLink(id, number) {
  return link(
    number,
    "/inventory.html?" + new URLSearchParams({ order: id }) + "#orders",
  );
}
const purchaseLines = (state, item) =>
  state.orders.flatMap((po) =>
    po.status === "draft"
      ? po.lines
          .filter(
            (l) =>
              l.stockId === item.stockId &&
              !l.service &&
              !l.workOrderId &&
              !l.batchId &&
              !l.opId,
          )
          .map((l) => ({ po, qty: l.quantity }))
      : [],
  );

function actions(row, model) {
  const { ctx, order } = model;
  const { item, short } = row;
  const stock = ctx.state.items.find((s) => s.id === item.stockId);
  const links = node("div", "", "sale-progress-actions");
  if (item.jobId)
    links.append(
      link(
        "Open " + item.number,
        item.planned
          ? "/inventory.html?" +
              new URLSearchParams({ make: item.stockId }) +
              "#manufacturing"
          : workOrderHref(item.jobId),
      ),
    );
  if (item.partId) links.append(link("Open part", partHref(item)));
  if (!stock) return links;
  links.append(
    link(
      "Inventory",
      "/inventory.html?" + new URLSearchParams({ stock: stock.id }) + "#stock",
    ),
  );
  if (!short || item.jobId) return links;
  if (item.purchase && ctx.features.purchasing) {
    if (ctx.can("rfq")) links.append(requestQuoteLink({ stockId: stock.id }));
    const drafts = purchaseLines(ctx.state, item);
    for (const { po } of drafts)
      links.append(poLink(po.id, "Review draft " + po.number));
    const buy = orderQuantity(
      stock,
      short - drafts.reduce((s, v) => s + v.qty, 0),
    );
    if (buy && ctx.can("saveOrder"))
      links.append(
        button("Draft PO for " + qty(buy), () => ctx.reorder(stock.id, buy), {
          small: true,
        }),
      );
  } else if (
    !item.purchase &&
    stock.made !== false &&
    (stock.partId || (stock.projectId && stock.itemId))
  ) {
    // Plans for components are tentative. They do not set a receipt date,
    // but they do reduce the next proposal so we never suggest the same lot
    // twice. Top-level plans were already matched by customer coverage.
    let outstanding = units(short);
    if (!item.uncovered) {
      for (const plan of ctx.state.plannedOrders || []) {
        if (
          plan.stockId !== stock.id ||
          plan.releasedAt ||
          plan.completedAt ||
          plan.cancelledAt ||
          plan.scrappedAt ||
          plan.customerOrderId
        )
          continue;
        outstanding -= units(plan.quantity);
        links.append(
          link(
            "Review " + plan.number + " · " + qty(plan.quantity) + " planned",
            "/inventory.html?" +
              new URLSearchParams({ make: stock.id }) +
              "#manufacturing",
          ),
        );
      }
    }
    if (
      outstanding <= 0 ||
      !ctx.can("releaseWorkOrder", { job: { assembly: item.assembly } })
    )
      return links;
    const make = item.reorderQty
      ? customerBuildQuantity(item, outstanding / scale)
      : orderQuantity(stock, outstanding / scale);
    // This is a proposal. The prefilled form still needs a person to approve
    // the quantity, revision and schedule before any material is reserved.
    const query = new URLSearchParams({
      reorder: stock.id,
      sale: order.id,
      orderGap: make,
      ledger: ctx.state.revision,
      ...(row.needBy && { needBy: row.needBy }),
    });
    links.append(
      link(
        "Plan " + qty(make) + " " + stock.unit,
        partHref({ ...stock, occurrenceId: stock.productionOccurrenceId }) +
          "&" +
          query,
      ),
    );
  }
  return links;
}

function receiptView(a, model) {
  const box = node("div", "", "sale-progress-op");
  const receipt = a.id
    ? link(a.number, workOrderHref(a.id))
    : poLink(a.purchaseId, a.number);
  box.append(
    receipt,
    " · " +
      join(
        qty(a.used) + " incoming",
        a.reason || a.expected || "Estimated " + finishDate(model.today, a.day),
      ),
  );
  // A released subassembly keeps its own routing and priority. Never imply
  // the customer quote changed an operation that was already in production.
  if (a.missing) {
    const job = model.ctx.state.workOrders.find((j) => j.id === a.id);
    for (const lineItem of job?.materials || []) {
      const missing =
        units(lineItem.required) -
        units(lineItem.reserved) -
        units(lineItem.consumed);
      if (missing > 0)
        box.append(
          line(
            lineItem.name || "Material",
            qty(missing / scale) + " not reserved",
          ),
        );
    }
  }
  for (const op of a.operations || []) {
    const current = line(
      op.title,
      op.stage === "completed"
        ? "Complete"
        : op.hold
          ? "On hold"
          : op.workStatus || "Open",
      op.purchase,
      op.expected,
    );
    if (op.id)
      current.append(" · ", link("Open operation", workOrderHref(a.id, op.id)));
    box.append(current);
  }
  return box;
}

function operationView(op, row, model) {
  const { item } = row;
  const box = node("div", "", "sale-progress-op");
  const label = "Op " + op.index + " · " + op.title;
  const actual = item.jobId && !item.planned;
  const progress = actual
    ? op.hold
      ? "On hold"
      : op.workStatus || "Open"
    : "Estimated";
  box.append(
    actual && op.id
      ? link(label, workOrderHref(item.jobId, op.id))
      : node("strong", label),
    " · " +
      join(
        progress,
        op.vendor,
        op.assignee || op.department,
        priorityLabels[op.priority],
      ),
  );
  if (op.purchase) box.append(" · ", poLink(op.purchaseId, op.purchase));
  const estimated = finishDate(model.today, op.finish);
  box.append(
    line(
      op.days != null && workdays(op.days),
      estimated ? "Finish " + estimated : "Finish unconfirmed",
      due(op.needBy),
      op.reason,
    ),
  );
  if (op === model.result.limit.step) box.append(node("strong", "Bottleneck"));
  return box;
}

function status(row, edge) {
  const { item } = row;
  if (item.jobId) return item.planned ? "Planned" : "In production";
  if (edge.day === 0 && !row.lot && !row.arrivals.length)
    return item.held ? "Reserved" : "In stock";
  if (row.lot)
    return (
      (item.purchase ? "Buy " : item.assembly ? "Assemble " : "Make ") +
      qty(row.lot)
    );
  return "Incoming";
}

function branch(edge, model, critical) {
  const row = edge.row;
  const { item, need, used, lot, steps, arrivals, inputs } = row;
  const ready = finishDate(model.today, edge.day);
  const root = node("div", "", "sale-progress-branch");
  if (critical) root.classList.add("sale-progress-driver");
  const header = node("button", "", "sale-progress-row");
  header.type = "button";
  const detail = node("div", "", "sale-progress-detail");
  const expand = (yes) => {
    detail.hidden = !yes;
    header.setAttribute("aria-expanded", String(yes));
  };
  header.onclick = () => expand(detail.hidden);
  expand(critical);
  const title = join(item.number, name(item)) + " × " + qty(edge.need);
  const timing =
    edge.day === 0 && !lot ? "" : ready ? "Est. " + ready : "Date unconfirmed";
  const right = node("span", join(status(row, edge), timing, due(edge.needBy)));
  if (!ready || (edge.needBy && edge.needBy < ready))
    right.classList.add("customer-waiting");
  header.append(node("strong", title), right);
  root.append(header, detail);
  if (row.uses.length > 1)
    detail.append(
      line(
        qty(need) + " total across " + row.uses.length + " uses, counted once",
        due(row.needBy),
      ),
    );
  if (item.jobId) {
    detail.append(
      line(
        qty(item.covered) + " for this order",
        priorityLabels[item.priority],
        item.targetDate && "Target " + item.targetDate,
        item.dueDate && "Due " + item.dueDate,
      ),
    );
    for (const material of item.materials)
      detail.append(
        line(
          material.name,
          qty(material.required) + " required",
          qty(material.consumed || 0) + " issued",
          qty(material.reserved || 0) + " reserved",
        ),
      );
  } else if (!item.held) {
    detail.append(
      line(
        item.untracked ? "Inventory untracked" : qty(used) + " from stock",
        item.incompatible && qty(item.incompatible) + " excluded by revision",
        item.qualityHeld && qty(item.qualityHeld) + " on quality hold",
        item.backlog && qty(item.backlog) + " earlier demand",
        row.short && qty(row.short) + " short",
        lot &&
          item.purchase &&
          item.leadDays != null &&
          "Supplier · " + workdays(item.leadDays),
        lot &&
          row.startBy &&
          (item.purchase ? "Order by " : "Start by ") + row.startBy,
      ),
    );
  }
  if (row.problem)
    detail.append(node("strong", row.problem, "customer-waiting"));
  detail.append(actions(row, model));
  for (const a of arrivals) detail.append(receiptView(a, model));
  for (const child of inputs)
    detail.append(
      branch(
        child,
        model,
        critical &&
          child === row.driver &&
          model.result.path.includes(child.row),
      ),
    );
  for (const step of item.operations || [])
    if (step.stage === "completed")
      detail.append(line("Op " + step.index, step.title, "Complete"));
  for (const op of steps) detail.append(operationView(op, row, model));
  return root;
}

function bottleneck(result) {
  const { row, receipt, step } = result.limit;
  const chain = result.path
    .slice(1, result.path.indexOf(row) + 1)
    .map((r) => r.item.sku || r.item.name || r.item.number);
  const cause = receipt
    ? join(receipt.number, receipt.reason || receipt.expected)
    : row.problem ||
      (step
        ? join(
            step.title,
            step.days === null ? step.reason : workdays(step.days),
          )
        : row.item.purchase
          ? "Supplier"
          : "");
  return [...chain, cause].filter(Boolean).join(" → ");
}

export function orderProgress(root, ctx, order, allocated) {
  const panel = node("section", "", "sale-progress");
  const content = node("div");
  const waiting =
    (units(order.quantity) -
      units(order.fulfilled) -
      units(order.cancelled) -
      units(allocated)) /
    scale;
  const heading = node("h3", "Order progress");
  panel.append(
    heading,
    line(
      qty(order.fulfilled) + " shipped",
      order.cancelled && qty(order.cancelled) + " cancelled",
      qty(allocated) + " reserved",
      qty(waiting) + " waiting",
      priorityLabels[order.priority || "standard"],
    ),
    content,
  );
  if (!waiting && !(allocated && order.configuration)) {
    content.append(
      node(
        "strong",
        allocated
          ? "Ready to ship"
          : order.cancelled
            ? "Balance cancelled"
            : "Shipment complete",
      ),
    );
    return panel;
  }
  const refresh = button("Refresh order", () => ctx.refresh(), {
    small: true,
    variant: "quiet",
  });
  // Defer manufacturing reads until the order is opened. A later request
  // must never replace an order being displayed against a newer ledger.
  async function load() {
    const target = node("div", "Checking inventory and open work…");
    content.replaceChildren(target);
    try {
      const { tree, revision } = await requestResult(
        "/api/inventory?" +
          new URLSearchParams({ view: "quote", customerOrder: order.id }),
        { cache: "no-store" },
      );
      if (ctx.state.revision !== revision) {
        target.replaceChildren(
          "Inventory changed. Refresh before reviewing this order.",
          refresh,
        );
        return;
      }
      const today = shopDate();
      const result = progressSchedule(tree, today);
      const model = { ctx, order, result, today };
      const late = tree.dueDate && result.date > tree.dueDate;
      const message = !result.date
        ? "Ready date unconfirmed"
        : "Estimated ready " + result.date;
      const summary = node(
        "strong",
        join(message, tree.dueDate && "Due " + tree.dueDate, late && "At risk"),
        late || !result.date ? "customer-waiting" : "",
      );
      target.replaceChildren(summary);
      if (result.days !== 0)
        target.append(line("Bottleneck", bottleneck(result)));
      for (const edge of result.top.inputs)
        target.append(branch(edge, model, edge === result.top.driver));
      if (order.configuration)
        for (const step of result.top.steps)
          target.append(operationView(step, result.top, model));
      target.append(
        node(
          "div",
          "Estimates assume work starts today. Need-by dates count back from the promise using weekdays. Confirm capacity, holidays and transit time.",
          "muted",
        ),
      );
    } catch (error) {
      target.setAttribute("role", "alert");
      target.replaceChildren(
        error.message,
        button("Retry", load, { small: true }),
      );
    }
  }
  root.addEventListener("toggle", () => {
    if (root.open) void load();
  });
  return panel;
}
