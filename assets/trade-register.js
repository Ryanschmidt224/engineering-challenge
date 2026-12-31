import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { orderAmount, usd } from "./purchase-cost.js";
import { registerFilter } from "./register-tabs.js";

export const openLabel = (rows) => "Open (" + rows.length + ")";

export function tradeTabs(names, active, select) {
  const area = node("div", "", "trade-tabs");
  for (const [index, name] of names.entries()) {
    const b = button(name, () => {
      for (const child of area.children)
        child.setAttribute("aria-pressed", String(child === b));
      select(index);
    });
    b.className = "";
    b.setAttribute("aria-pressed", String(index === active));
    area.append(b);
  }
  return area;
}

// Keep the detailed list filters available for drafts, vendor views and history.
export function orderStages(panel, create, filter, working, complete) {
  const tabs = tradeTabs(["◷ In Process", "✓ Complete"], -1, (i) => {
    filter.selectedIndex = i ? complete : working;
    filter.onchange();
  });
  const sync = () =>
    Array.from(tabs.children)
      .slice(-2)
      .forEach((b, i) =>
        b.setAttribute(
          "aria-pressed",
          String(filter.selectedIndex === (i ? complete : working)),
        ),
      );
  filter.addEventListener("change", sync);
  if (create) {
    create.setAttribute("aria-label", create.textContent);
    create.textContent = "+ Create New";
    create.className = "";
    tabs.prepend(create);
  }
  panel.querySelector(".trade-register").prepend(tabs);
  sync();
}
export function register(host, title, controls) {
  const area = node("section", "", "trade-register");
  area.setAttribute("aria-label", title);
  const bar = node("div", "", "trade-bar"),
    body = node("div", "", "trade-list");
  bar.append(...controls);
  if (controls.length) area.append(bar);
  area.append(body);
  host.append(area);
  return body;
}

export function tradeTable(labels, rows, empty, css = "") {
  if (!rows.length) return node("p", empty, "trade-empty");
  const table = node("table", "", "trade-grid");
  const head = table.createTHead().insertRow();
  for (const name of labels) {
    const h = node("th", name);
    h.scope = "col";
    head.append(h);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    if (css) row.className = css;
    for (const [i, value] of values.entries()) {
      const cell = row.insertCell();
      cell.dataset.label = labels[i];
      cell.append(value ?? "—");
    }
    const link = row.querySelector("a");
    if (link)
      row.onclick = (e) => {
        if (
          !e.target.closest("a,button,input,summary") &&
          !window.getSelection().toString()
        )
          link.click();
      };
  }
  return table;
}
export function withDetail(value, description) {
  const box = node("div");
  box.append(value);
  if (description) box.append(node("span", description, "trade-sub"));
  return box;
}
export function findControl(name) {
  const search = node("input", "", "ui-control");
  search.type = "search";
  search.placeholder = name;
  search.setAttribute("aria-label", name);
  return search;
}
export const matches = (search, ...fields) => {
  const text = fields.join(" ").toLowerCase();
  return search.value
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((t) => text.includes(t));
};
export const calendarDate = (value) =>
  value
    ? new Date(value.slice(0, 10) + "T12:00:00").toLocaleDateString(undefined, {
        dateStyle: "medium",
      })
    : "—";

function purchaseStage(order) {
  if (order.status === "cancelled") return "Cancelled";
  if (order.status === "received") return "Received";
  if (order.lines.some((l) => l.reviewHold)) return "On hold";
  if (order.status === "draft") return "Draft";
  if (order.lines.some((l) => l.pendingInspection)) return "Inspection due";
  const arrived = order.lines.reduce(
    (q, l) => q + l.received + (l.rejected || 0),
    0,
  );
  if (order.shipping?.shipped > arrived) return "In transit";
  return order.status === "partial" ? "Partial" : "Awaiting shipment";
}
function purchaseScope(line) {
  if (line.opId || line.batchId) return line.opTitle || "Outside operation";
  if (line.stockId) return "Finished part";
  return line.service ? "Outside service" : "Direct purchase";
}
function purchaseLink(order, label) {
  const link = node("a", label);
  link.href =
    "/inventory.html?order=" + encodeURIComponent(order.id) + "#orders";
  return link;
}
function purchaseRow(order) {
  const first = order.lines[0],
    stage = purchaseStage(order);
  const badge = ["On hold", "Inspection due"].includes(stage)
    ? " is-wait"
    : stage === "Received"
      ? " is-good"
      : "";
  return [
    withDetail(
      purchaseLink(order, order.number),
      order.rfqNumber ? "RFQ-" + order.rfqNumber : order.reference,
    ),
    withDetail(
      node("strong", order.vendor),
      order.lines.length > 1
        ? order.lines.length + " lines"
        : first.quantity + " " + first.unit,
    ),
    withDetail(
      [first.sku, first.description].filter(Boolean).join(" · "),
      order.lines.length > 1 ? "Multiple lines" : purchaseScope(first),
    ),
    node("strong", usd(orderAmount(order.lines))),
    withDetail(
      calendarDate(order.expectedDate),
      order.shipping?.ship
        ? "Promised ship " + calendarDate(order.shipping.ship)
        : "",
    ),
    node("span", stage, "trade-badge" + badge),
    purchaseLink(
      order,
      stage === "Draft"
        ? "Review draft"
        : stage === "Inspection due"
          ? "Inspect delivery"
          : stage === "In transit"
            ? "Receive parts"
            : "View PO",
    ),
  ];
}

// Reuse the same purchase ledger as the full Purchase orders tab. In
// particular, drafts count as work to finish but never as arriving stock.
export function purchaseOverview(ctx) {
  const all = [...ctx.state.orders].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  const open = all.filter((o) => !["received", "cancelled"].includes(o.status));
  const incoming = open.filter((o) => o.status !== "draft");
  let mode = 0;
  const view = registerFilter(
    "Purchase view",
    [
      openLabel(open),
      "Receiving (" + incoming.length + ")",
      "All orders",
      "Complete",
    ],
    mode,
    (i) => {
      mode = i;
      draw();
    },
  );
  const search = findControl("Search POs");
  const controls = [search, view];
  if (ctx.can("saveOrder"))
    controls.push(
      button("New purchase order", ctx.newPurchase, { variant: "primary" }),
    );
  const panel = node("div");
  const title = "Vendor purchase orders";
  const body = register(panel, title, controls);
  orderStages(panel, controls[2], view, 0, 3);
  function draw() {
    const rows = [open, incoming, all, all.filter((o) => !open.includes(o))][
      mode
    ].filter((o) =>
      matches(
        search,
        o.number,
        o.vendor,
        o.buyer,
        o.reference,
        o.rfqNumber ? "RFQ-" + o.rfqNumber : "",
        purchaseStage(o),
        ...o.lines.flatMap((l) => [l.sku, l.description, purchaseScope(l)]),
      ),
    );
    body.replaceChildren(
      tradeTable(
        [
          "PO",
          "Vendor",
          "Part and scope",
          "PO total",
          "Delivery by",
          "Status",
          "",
        ],
        rows.map(purchaseRow),
        search.value
          ? "No matching purchases."
          : mode === 1
            ? "No deliveries pending."
            : "No purchase orders in this view.",
      ),
    );
  }
  search.oninput = draw;
  draw();
  return {
    key: "vendor-orders",
    title,
    icon: "orders",
    count: open.length,
    panel,
  };
}
