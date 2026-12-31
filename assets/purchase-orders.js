import {
  appendSpecifications,
  verificationWarning,
  warnBeforePlacement,
} from "./po-specifications.js";
import { vendorBuyer } from "./vendor-buyer.js";
import { orderStockLines } from "./order-schedule.js";
import { orderDirectory } from "./order-directory.js";
import { node } from "./workshop-ui.js";
import { field, lineTitle, remaining } from "./purchase-dialog.js";
import { usd, orderAmount, lineAmount } from "./purchase-cost.js";
import { orderStages } from "./trade-register.js";
import { registerFilter } from "./register-tabs.js";
import { editOrder } from "./purchase-editor.js";
import { receiveOrder } from "./purchase-receipt.js";
import { manufacturingHref } from "./part-links.js";

const { button } = window.BSUI;
const orderFilters = { query: "", status: "" };
const receivingFilters = { query: "", status: "" };
const states = {
  draft: "Draft",
  ordered: "Ordered",
  partial: "Partially received",
  received: "Received",
  cancelled: "Cancelled",
};
const awaitingDelivery = new Set(["ordered", "partial"]);
const open = (order) => awaitingDelivery.has(order.status);
function date(value) {
  return value
    ? new Date(
        value.length === 10 ? value + "T12:00:00" : value,
      ).toLocaleDateString(undefined, { dateStyle: "medium" })
    : "—";
}
function status(order) {
  const label = node("span", states[order.status], "purchase-status");
  label.dataset.status = order.status;
  return label;
}

function receiveButton(ctx, order) {
  return button(
    order.lines.some((line) => line.pendingInspection && canReceive(line))
      ? "Inspect delivery"
      : "Receive items",
    async () => {
      const posted = await receiveOrder(order, (receipt) =>
        ctx.save({ action: "receive", orderId: order.id, ...receipt }),
      );
      if (posted) ctx.notify("Receipt saved for " + order.number + ".");
    },
    { variant: "primary" },
  );
}

const canReceive = (line) =>
  !line.batchId && !line.reviewHold && remaining(line) > 0;

// Archived history and the original draft stay readable while a linked
// feature is paused. Never offer a receipt that cannot update its source.
function usesInventory(state, line) {
  if (line.stockId) return true;
  if (line.workOrderId) {
    const job = state.workOrders.find((job) => job.id === line.workOrderId);
    if (job?.stockId || job?.materials?.length) return true;
  }
  if (line.batchId) {
    const batch = state.batches?.find((batch) => batch.id === line.batchId);
    if (batch?.stockId || batch?.steps.some((step) => step.kind === "stock"))
      return true;
  }
  return false;
}

function pausedOrder({ features, state }, order) {
  if (order.status !== "draft" && !open(order)) return "";
  if (
    !features.inventory &&
    order.lines.some((line) => usesInventory(state, line))
  )
    return "Enable Inventory to update this order.";
  if (!features.production && order.routeOrder)
    return "Enable Production management to update this order.";
  if (!features.team && order.lines.some((line) => line.batchId))
    return "Enable Team management to update this order.";
  return "";
}

// Batch returns stay tied to the operation that receives them. Display the
// outstanding quantity here without offering a second way to post it.
function outstandingLines(lines, batches) {
  const summary = node("div", "", "receiving-lines");
  for (const line of lines) {
    const entry = node("div", lineTitle(line));
    entry.append(node("strong", " · " + remaining(line) + " " + line.unit));
    if (line.reviewHold)
      entry.append(node("span", "On hold · " + line.reviewHold, "muted"));
    else if (batches && line.batchId) {
      const source = node("span", "", "muted");
      source.append(manufacturingLink(line, "Receive on batch return"));
      entry.append(source);
    }
    summary.append(entry);
  }
  return summary;
}

async function listing(root, ctx, receiving = false) {
  const { team, production } = ctx.features;
  const filters = receiving ? receivingFilters : orderFilters;
  const toolbar = node("div", "", "purchase-toolbar");
  const search = field(
    toolbar,
    receiving ? "Search deliveries" : "Search orders",
    node("input"),
    filters.query,
  );
  search.type = "search";
  search.placeholder = team
    ? "PO, vendor, buyer, reference or item"
    : "PO, vendor, reference or item";
  const select = node("select");
  const closed = (o) => ["received", "cancelled"].includes(o.status);
  let stage = Number(
    !receiving &&
      new URLSearchParams(location.search).get("stage") === "complete",
  );
  function statuses() {
    select.replaceChildren(
      new Option(receiving ? "All deliveries" : "All statuses", ""),
    );
    if (!receiving && !stage)
      select.add(new Option("Awaiting delivery", "open"));
    for (const [value, label] of Object.entries(states))
      if (
        receiving
          ? awaitingDelivery.has(value)
          : closed({ status: value }) === Boolean(stage)
      )
        select.add(new Option(label, value));
    if (!Array.from(select.options).some((o) => o.value === filters.status))
      filters.status = "";
  }
  statuses();
  field(toolbar, "Order status", select, filters.status);
  const clear = button(
    "Reset",
    () => {
      filters.query = search.value = filters.status = select.value = "";
      render();
      search.focus();
    },
    { variant: "quiet" },
  );
  clear.hidden = true;
  toolbar.append(clear);
  if (receiving)
    toolbar.insertBefore(
      registerFilter("Stage", ["In Process", "Complete"], 0, (i) => {
        stage = i;
        filters.status = select.value = "";
        render();
      }),
      clear,
    );
  const results = node("div", "", "purchase-list");
  if (receiving) results.classList.add("receiving-list");
  const orders = receiving
    ? ctx.state.orders
        .filter(
          (order) =>
            order.status === "received" ||
            (open(order) && order.lines.some((line) => remaining(line) > 0)),
        )
        .sort(
          (a, b) =>
            (a.expectedDate || "9999-12-31").localeCompare(
              b.expectedDate || "9999-12-31",
            ) || a.orderedAt.localeCompare(b.orderedAt),
        )
    : [...ctx.state.orders].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      );
  root.append(toolbar, results);
  const draw = await orderDirectory({
    directory: receiving ? "receiving" : "purchase-orders",
    title: receiving ? "Receiving" : "Purchase orders",
    label: receiving ? "Pending deliveries" : "Purchase orders",
    toolbar,
    list: results,
    render,
    team,
  });
  if (!draw || root.hidden) return;
  if (!receiving)
    orderStages(
      orders.filter((o) => !closed(o)).length,
      orders.length,
      Boolean(stage),
      ctx.can("saveOrder") ? () => editOrder(ctx) : null,
      (next) => {
        stage = Number(next);
        filters.status = filters.query = search.value = "";
        statuses();
        render();
      },
    );
  function render() {
    const query = filters.query.toLocaleLowerCase().trim();
    const matches = orders.filter((order) => {
      if (closed(order) !== Boolean(stage)) return false;
      if (
        filters.status &&
        (filters.status === "open"
          ? !open(order)
          : order.status !== filters.status)
      )
        return false;
      return (
        !query ||
        [
          order.number,
          order.vendor,
          order.reference,
          team ? order.buyer : "",
          ...order.lines.map(lineTitle),
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query)
      );
    });
    clear.hidden = !(filters.query || filters.status);
    if (!matches.length) {
      const hasRows = orders.some((o) => closed(o) === Boolean(stage));
      const empty = node("div", "", "purchase-empty");
      empty.append(
        node(
          "strong",
          hasRows
            ? "No matching orders"
            : receiving
              ? stage === 1
                ? "No completed deliveries"
                : "No deliveries pending"
              : stage
                ? "No completed purchase orders"
                : orders.length
                  ? "No purchase orders in process"
                  : "No purchase orders yet",
        ),
        node(
          "span",
          hasRows
            ? "Try another search or status."
            : receiving
              ? "Placed orders stay here until received or cancelled."
              : stage
                ? "Received and cancelled orders appear here."
                : ctx.features.inventory
                  ? "Create a draft for stock items or outside services."
                  : "Create a draft for items or outside services.",
        ),
      );
      draw([], empty);
      return;
    }
    const rows = matches.map((order) => {
      const item = node("li", "", "purchase-row");
      const link = node("a", order.number);
      link.href =
        "/inventory.html?order=" + encodeURIComponent(order.id) + "#orders";
      link.onclick = (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        ctx.openOrder(order.id);
      };
      const id = node("div"),
        vendor = node("div");
      id.append(link);
      id.append(
        node(
          "span",
          receiving && team
            ? order.buyer
            : date(order.orderedAt || order.createdAt),
          "muted",
        ),
      );
      vendor.append(node("strong", order.vendor));
      if (order.reference)
        vendor.append(node("span", order.reference, "muted"));
      const values = {
        number: order.number,
        vendor: order.vendor,
        buyer: order.buyer,
        status: states[order.status],
        expected: order.expectedDate,
        total: orderAmount(order.lines),
        created: order.createdAt,
        items: order.lines.map(lineTitle).join(" · "),
      };
      const cells = {
        ...values,
        number: id,
        vendor,
        expected: date(order.expectedDate),
        created: date(order.createdAt),
        status: status(order),
        total: node("strong", usd(values.total)),
      };
      if (receiving) {
        const lines = order.lines.filter((line) => remaining(line) > 0);
        const paused = pausedOrder(ctx, order);
        item.setAttribute("aria-label", order.number + " · " + order.vendor);
        cells.remaining = outstandingLines(lines, production && team);
        cells.receipt = !ctx.can("receive")
          ? node("span", "View only", "muted")
          : paused
            ? node("span", paused, "muted")
            : lines.some(canReceive)
              ? receiveButton(ctx, order)
              : node(
                  "span",
                  lines.some((line) => line.reviewHold)
                    ? "On hold"
                    : "Batch return",
                  "muted",
                );
        if (order.status === "received") {
          cells.receipt = node("span", "Received");
          cells.remaining = node("span", "0");
        }
        values.receipt = cells.receipt.textContent;
        values.remaining = cells.remaining.textContent;
      }
      return { id: order.id, card: item, link, values, cells };
    });
    draw(rows);
  }
  search.oninput = () => {
    filters.query = search.value;
    render();
  };
  select.onchange = () => {
    filters.status = select.value;
    render();
  };
  render();
}

async function transition(ctx, order, action, caption) {
  const place = action === "place";
  const message = place
    ? (warnBeforePlacement(order) ? verificationWarning + " " : "") +
      "Record " +
      order.number +
      " for " +
      order.vendor +
      " at " +
      usd(orderAmount(order.lines)) +
      " and lock its lines? " +
      (ctx.features.team
        ? order.buyer + " will track delivery in My Work. "
        : "") +
      "Contact the vendor separately."
    : order.status === "draft"
      ? "This draft will close."
      : "The remaining quantities will close. Received quantities stay unchanged. Contact the vendor separately.";
  if (
    !(await window.BSConfirmation.open({
      title: caption + "?",
      message,
      confirmLabel: caption,
      danger: !place,
    }))
  )
    return;
  try {
    await ctx.save({ action, orderId: order.id });
    ctx.notify(
      place
        ? order.number + " recorded. No message was sent to the vendor."
        : order.number + " cancelled. No message was sent to the vendor.",
    );
  } catch (cause) {
    ctx.showError(cause);
  }
}

function manufacturingLink(line, label) {
  const link = node("a", label);
  link.href = manufacturingHref(line);
  return link;
}

function orderActions(ctx, order) {
  const toolbar = node("div", "", "purchase-actions");
  toolbar.append(button("Back to orders", () => ctx.openOrder(null)));
  const paused = pausedOrder(ctx, order);
  if (paused) {
    toolbar.append(
      node("span", paused, "purchase-warning"),
      button("Print PO", () => window.print()),
    );
    return toolbar;
  }
  if (order.status === "draft" && ctx.can("saveOrder")) {
    if (!order.rfqId)
      toolbar.append(
        order.routeOrder
          ? manufacturingLink(order.lines[0], "Edit draft in Manufacturing")
          : button("Edit draft", () => editOrder(ctx, order)),
      );
    const place = button(
      "Place order",
      () => transition(ctx, order, "place", "Place order"),
      { variant: "primary" },
    );
    place.disabled =
      orderAmount(order.lines) === null ||
      order.lines.some((l) => l.reviewHold || l.specState?.issues.length);
    toolbar.append(place);
  } else if (
    ctx.can("receive") &&
    open(order) &&
    order.lines.some(canReceive)
  ) {
    toolbar.append(receiveButton(ctx, order));
  }
  toolbar.append(button("Print PO", () => window.print()));
  if (
    ctx.can("cancel") &&
    !order.lines.some((l) => l.pendingInspection) &&
    (order.status === "draft" ||
      (open(order) && !order.lines.some((l) => l.batchId && remaining(l) > 0)))
  ) {
    const caption =
      order.status === "partial"
        ? "Cancel remainder"
        : order.status === "draft"
          ? "Cancel draft"
          : "Cancel order";
    toolbar.append(
      button(caption, () => transition(ctx, order, "cancel", caption), {
        variant: "quiet",
      }),
    );
  }
  return toolbar;
}

function linesTable(order, ctx) {
  const table = node("table", "", "purchase-table");
  const fields = [
    "Item / service",
    "Quantity",
    "Received",
    order.status === "cancelled" ? "Cancelled" : "Remaining",
    "Unit price",
    "Amount",
  ];
  const head = table.createTHead().insertRow(),
    body = table.createTBody();
  for (const title of fields) {
    const th = node("th", title);
    th.scope = "col";
    head.append(th);
  }
  for (const line of order.lines) {
    const row = body.insertRow();
    const item = row.insertCell();
    if (line.stockId && ctx.features.inventory) {
      const link = node("a", lineTitle(line));
      link.href =
        "/inventory.html?stock=" + encodeURIComponent(line.stockId) + "#stock";
      link.onclick = (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        ctx.openStock(line.stockId);
      };
      item.append(link);
    } else {
      item.append(node("strong", lineTitle(line)));
      if (line.service) item.append(node("span", "Service", "muted"));
    }
    appendSpecifications(item, line);
    if (
      order.routeOrder &&
      ctx.features.production &&
      (!line.batchId || ctx.features.team)
    ) {
      const link = manufacturingLink(
        line,
        line.batchId ? "Batch " + line.lot : "Manufacturing",
      );
      const info = node("div", "", "muted purchase-source");
      info.append(link);
      if (line.reviewHold && (open(order) || order.status === "draft"))
        info.append(" · On hold · ", line.reviewHold);
      else if (line.batchId && open(order) && remaining(line))
        info.append(" · Receive on batch return");
      item.append(info);
    }
    for (const value of [
      line.quantity + " " + line.unit,
      line.received,
      remaining(line),
      usd(line.unitCents),
      usd(lineAmount(line)),
    ]) {
      const cell = row.insertCell();
      cell.textContent = value;
      cell.dataset.caption = fields[cell.cellIndex];
    }
  }
  return table;
}

function receiptHistory(order) {
  const section = node("section", "", "purchase-history");
  section.append(node("h3", "Receipt history"));
  for (const receipt of [...order.receipts].reverse()) {
    const entry = node("div");
    const when = new Date(receipt.at).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    entry.append(node("strong", when + " · " + receipt.by));
    for (const received of receipt.lines) {
      const line = order.lines.find((line) => line.id === received.lineId);
      entry.append(
        node(
          "div",
          lineTitle(line) +
            " · " +
            (received.delivered
              ? received.delivered +
                " " +
                line.unit +
                " delivered for inspection"
              : received.quantity +
                " " +
                line.unit +
                (received.rejected
                  ? " accepted · " +
                    received.rejected +
                    " rejected for replacement"
                  : "")),
        ),
      );
    }
    if (receipt.note) entry.append(node("p", receipt.note, "muted"));
    section.append(entry);
  }
  return section;
}

function relatedSales(root, ctx, order) {
  // A stock purchase can cover several jobs. Show the demand for these
  // items without promising a particular shipment to any one customer.
  if (!ctx.features.inventory) return;
  const ids = new Set(
    order.lines
      .filter((l) => l.stockId && !l.opId && !l.batchId)
      .map((l) => l.stockId),
  );
  if (!ids.size) return;
  const area = node("div", "", "purchase-source");
  for (const sale of ctx.state.customerOrders || []) {
    if (
      sale.source !== "customer" ||
      sale.quantity <= sale.fulfilled + sale.cancelled
    )
      continue;
    if (!orderStockLines(sale).some((part) => ids.has(part.stockId))) continue;
    const label = [
      sale.salesNumber || "SO-" + sale.sequence,
      sale.name,
      sale.reference,
      sale.quoteLineNo && "Line " + sale.quoteLineNo,
    ].filter(Boolean);
    const link = node("a", label.join(" · "));
    link.href =
      "/inventory.html?customerOrder=" +
      encodeURIComponent(sale.id) +
      "#customer-orders";
    area.append(link);
  }
  if (area.childElementCount) {
    area.prepend(node("strong", "Open customer orders using these items"));
    root.append(area);
  }
}

function detail(root, ctx, order) {
  const toolbar = orderActions(ctx, order);
  root.append(toolbar);
  if (order.orderedAt) {
    const panel = node("div");
    panel.id = "order-vendor-panel";
    panel.hidden = true;
    const toggle = button("Vendor portal", () => {
      if (!panel.childElementCount)
        panel.append(vendorBuyer(order, ctx.can("saveOrder")));
      panel.hidden = !panel.hidden;
      toggle.setAttribute("aria-expanded", String(!panel.hidden));
    });
    toggle.setAttribute("aria-controls", panel.id);
    toggle.setAttribute("aria-expanded", "false");
    toolbar.append(toggle);
    root.append(panel);
    if (new URLSearchParams(location.search).get("portal") === "1")
      toggle.click();
  }
  if (order.rfqId) {
    const source = node(
      "a",
      "RFQ-" + order.rfqNumber + " · Package " + order.rfqRound,
    );
    source.href =
      "/inventory.html?rfq=" + encodeURIComponent(order.rfqId) + "#quotes";
    const info = node("div", "", "purchase-source");
    info.append(
      source,
      node(
        "span",
        "Rev " + order.rfqRevision + " · " + order.rfqLeadDays + " days",
      ),
    );
    if (order.orderedAt && open(order)) {
      const review = node("a", "Review or revise RFQ");
      review.href = source.href;
      info.append(review);
    }
    const previous = ctx.state.orders.find(
      (o) => o.id === order.replacesOrderId,
    );
    const next = ctx.state.orders.find((o) => o.replacesOrderId === order.id);
    for (const [other, caption] of [
      [previous, "Replaces "],
      [next, "Replaced by "],
    ]) {
      if (!other) continue;
      const jump = node("a", caption + other.number);
      jump.href =
        "/inventory.html?order=" + encodeURIComponent(other.id) + "#orders";
      info.append(jump);
    }
    root.append(info);
  }
  relatedSales(root, ctx, order);
  const sheet = node("article", "", "purchase-document");
  const heading = node("div", "", "purchase-title");
  heading.append(node("h2", order.number), status(order));
  sheet.append(
    node(
      "strong",
      "Building Schmidt · Purchase order",
      "purchase-print-heading",
    ),
    heading,
  );
  const meta = node("dl", "", "purchase-meta");
  const values = [
    ["Vendor", order.vendor],
    ...(ctx.features.team ? [["Buyer", order.buyer]] : []),
    ["Vendor reference", order.reference || "—"],
    [
      order.orderedAt ? "Ordered" : "Created",
      date(order.orderedAt || order.createdAt),
    ],
    ["Expected", date(order.expectedDate)],
  ];
  if (order.shipping?.ship)
    values.push(["Promised shipment", date(order.shipping.ship)]);
  if (order.shipping?.shipmentCount)
    values.push(["Shipped", String(order.shipping.shipped)]);
  if (order.rfqId)
    values.push(
      ["Revision", order.rfqRevision],
      ["Vendor terms", order.rfqTerms || "—"],
    );
  if (order.cancelledAt) values.push(["Cancelled", date(order.cancelledAt)]);
  if (order.receivedAt) values.push(["Received", date(order.receivedAt)]);
  for (const [label, value] of values) {
    const field = node("div");
    field.append(node("dt", label), node("dd", value));
    meta.append(field);
  }
  const amount = orderAmount(order.lines);
  const total = node("div", "", "purchase-total");
  total.append(
    node(
      "span",
      order.status === "cancelled" ? "Original total (USD)" : "Total (USD)",
    ),
    node("strong", usd(amount)),
  );
  if (order.status === "draft" && amount === null && !pausedOrder(ctx, order))
    root.append(
      node(
        "p",
        "Edit the draft to add a unit price on every line before placing the order.",
        "purchase-warning",
      ),
    );
  if (order.status === "draft" && !pausedOrder(ctx, order)) {
    const missing = order.lines.some((l) => l.specState?.issues.length);
    if (missing || warnBeforePlacement(order))
      root.append(
        node(
          "p",
          missing
            ? "Complete the required specifications or drawings and save the draft in Manufacturing before placement."
            : verificationWarning,
          "purchase-warning",
        ),
      );
  }
  sheet.append(meta, linesTable(order, ctx), total);
  if (order.notes) sheet.append(node("p", order.notes, "purchase-notes"));
  root.append(sheet);
  for (const line of order.lines)
    if (line.pendingInspection || line.rejected) {
      const counts = [
        line.pendingInspection &&
          line.pendingInspection + " " + line.unit + " awaiting inspection",
        line.rejected && line.rejected + " " + line.unit + " rejected to date",
      ].filter(Boolean);
      root.append(
        node(
          "p",
          lineTitle(line) + " · " + counts.join(" · "),
          "purchase-warning",
        ),
      );
    }
  if (order.receipts.length) root.append(receiptHistory(order));
}

export function renderReceiving(root, ctx) {
  root.replaceChildren();
  listing(root, ctx, true);
}

export function renderOrders(
  root,
  ctx,
  { orderId, stockId, newOrder, quantity } = {},
) {
  root.replaceChildren();
  if (orderId) {
    const order = ctx.state.orders.find((entry) => entry.id === orderId);
    if (order) detail(root, ctx, order);
    else
      root.append(
        node("p", "Purchase order unavailable."),
        button("Back to orders", () => ctx.openOrder(null)),
      );
    return;
  }
  listing(root, ctx);
  if (newOrder && ctx.can("saveOrder"))
    editOrder(
      ctx,
      null,
      ctx.state.items.find((item) => item.id === stockId && !item.archived),
      quantity,
    );
}
