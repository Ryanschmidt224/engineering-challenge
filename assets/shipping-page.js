import { node } from "./workshop-ui.js";
import { dollars, link, qty } from "./sales-ui.js";
import {
  calendarDate,
  findControl,
  matches,
  register,
  tradeTable,
  tradeTabs,
  withDetail,
} from "./trade-register.js";
import { shippingHref, shippingQueues } from "./shipping-model.js";

const searches = new Map();
let searchAccount;
const orderNumber = (order) => order.salesNumber || "SO-" + order.sequence;
const quantity = (count, order) => qty(count) + " " + order.unit;
const badge = (status, kind = "") => node("span", status, "trade-badge" + kind);
const orderRef = (order, href) =>
  withDetail(link(orderNumber(order), href), order.reference);
const description = (order) =>
  withDetail(
    order.name,
    [order.sku, order.description].filter(Boolean).join(" · "),
  );

function pickRow({ order, href, status, ready, quantity: open, available }) {
  return [
    orderRef(order, href),
    description(order),
    calendarDate(order.dueDate),
    quantity(open, order),
    withDetail(
      badge(status, ready ? " is-good" : " is-wait"),
      !ready && available ? quantity(available, order) + " available" : "",
    ),
    link(order.serviceOnly ? "Review delivery" : "Review shipment", href),
  ];
}

function shipmentRow({ order, href, status, invoice, event }) {
  return [
    orderRef(order, href),
    description(order),
    withDetail(new Date(event.at).toLocaleString(), event.by),
    withDetail(quantity(event.quantity, order), event.location),
    badge(status, " is-good"),
    invoice
      ? link(
          invoice.number,
          shippingHref(order.id, "invoices", "shipments", invoice.id),
        )
      : "—",
    link("View history", href),
  ];
}

function invoiceRow({ order, invoice, status }, tab, stage) {
  // The same issued invoice can be opened from either billing queue.
  const href = shippingHref(order.id, "invoices", tab, invoice.id, stage);
  return [
    withDetail(link(invoice.number, href), calendarDate(invoice.createdAt)),
    description(order),
    withDetail(orderNumber(order), order.reference),
    quantity(invoice.quantity, order),
    node("strong", dollars(invoice.totalCents)),
    withDetail(
      badge(status, invoice.stage === "paid" ? " is-good" : ""),
      invoice.paidAt || invoice.issuedAt
        ? calendarDate(invoice.paidAt || invoice.issuedAt)
        : "",
    ),
    link("View invoice", href),
  ];
}

export function renderShipping(host, { state }, tab, label) {
  const queues = shippingQueues(state);
  const { ready, waiting, shipments, draft, issued, paid } = queues;
  const picks = tab === "ready-to-ship";
  const shipmentHistory = tab === "shipments";
  const fields = picks
    ? ["Order", "Customer", "Due", "Open", "Status", "Action"]
    : shipmentHistory
      ? [
          "Order",
          "Customer",
          "Recorded",
          "Quantity",
          "Status",
          "Invoice",
          "Action",
        ]
      : [
          "Invoice",
          "Customer",
          "Order",
          "Quantity",
          "Amount",
          "Status",
          "Action",
        ];
  const row = picks
    ? pickRow
    : shipmentHistory
      ? shipmentRow
      : (record) =>
          invoiceRow(
            record,
            tab,
            selected ? filters[selected][0].toLowerCase() : "",
          );
  const filters = picks
    ? [
        ["Ready", ready, "No orders ready for shipment."],
        ["Waiting", waiting, "No orders waiting for stock or testing."],
      ]
    : shipmentHistory
      ? [["Shipments", shipments, "No shipments or deliveries recorded."]]
      : tab === "payments"
        ? [["Outstanding", issued, "No outstanding payments."]]
        : [
            ["All", [...draft, ...issued, ...paid], "No invoices yet."],
            ["Draft", draft, "No draft invoices."],
            ["Issued", issued, "No outstanding payments."],
            ["Paid", paid, "No paid invoices."],
          ];
  const stage = new URLSearchParams(location.search).get("stage");
  let selected = Math.max(
    0,
    filters.findIndex(([name]) => name.toLowerCase() === stage),
  );
  const search = findControl(
    picks ? "Search shipping orders" : "Search " + label.toLowerCase(),
  );
  if (!state.account || searchAccount !== state.account) searches.clear();
  searchAccount = state.account;
  const searchKey = () => tab + "/" + filters[selected][0];
  search.value = searches.get(searchKey()) || "";
  host.replaceChildren();
  host.classList.add("trade-home");
  const panel = node("div");
  host.append(panel);
  if (picks || shipmentHistory) {
    const nav = node("nav", "", "ui-section-nav ui-view-tabs");
    for (const [name, href, active] of [
      ["Coming soon", "?stage=waiting#ready-to-ship", picks && selected === 1],
      ["◷ Ready to ship", "/inventory.html#ready-to-ship", picks && !selected],
      ["✓ Shipped", "/inventory.html#shipments", shipmentHistory],
    ]) {
      const a = node("a", name);
      a.href = href;
      if (active) a.setAttribute("aria-current", "page");
      nav.append(a);
    }
    panel.append(nav);
  } else if (filters.length > 1)
    panel.append(
      tradeTabs(
        filters.map(([name, rows]) => name + " (" + rows.length + ")"),
        selected,
        (index) => {
          selected = index;
          search.value = searches.get(searchKey()) || "";
          const url = new URL(location.href);
          if (index)
            url.searchParams.set("stage", filters[index][0].toLowerCase());
          else url.searchParams.delete("stage");
          history.replaceState(history.state, "", url);
          draw();
        },
      ),
    );
  const body = register(panel, label, [search]);
  function draw() {
    const [, records, empty] = filters[selected];
    const visible = records.filter(({ order, invoice, status, event }) =>
      matches(
        search,
        orderNumber(order),
        order.name,
        order.reference,
        order.sku,
        order.description,
        invoice?.number,
        event?.location,
        event?.by,
        status,
      ),
    );
    body.replaceChildren(
      tradeTable(
        fields,
        visible.map(row),
        search.value.trim() ? "No matching records." : empty,
      ),
    );
  }
  search.oninput = () => {
    searches.set(searchKey(), search.value);
    draw();
  };
  draw();
}
