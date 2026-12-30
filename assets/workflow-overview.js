import { pageById } from "./navigation-pages.js";
import { recordTabs } from "./record-tabs.js";
import { departmentTabs } from "./department-model.js";
import { shippingQueues } from "./shipping-model.js";
import { jobRow } from "./manufacturing/job-status.js";
import { workOrderHref } from "./part-links.js";
import { node } from "./workshop-ui.js";
import { link, dollars, quoteURL, dateLabel } from "./sales-ui.js";
import { units } from "./work-order-stock.js";

const join = (...parts) => parts.filter(Boolean).join(" · ");
const summary = (id, title, rows) => ({ id, title, rows });
function orderGroups({ state, features }) {
  const [drafts, outstanding, open] = departmentTabs(
    "sales",
    state,
    state.access,
    features,
  );
  const groups = [
    summary("quotes", "Quotes in progress", [
      ...drafts.rows,
      ...outstanding.rows,
    ]),
    summary("customer-orders", "Open customer lines", open.rows),
    summary(
      "internal-orders",
      "Open internal work",
      state.customerOrders
        .filter(
          (o) =>
            o.source === "internal" &&
            units(o.quantity) > units(o.fulfilled) + units(o.cancelled),
        )
        .map((o) => ({
          ref: o.reference || "Internal order",
          title: o.name,
          status: o.dueDate ? "Due " + dateLabel(o.dueDate) : "Open",
          href:
            "/inventory.html?customerOrder=" +
            encodeURIComponent(o.id) +
            "#internal-orders",
        })),
    ),
  ];
  if (features.purchasing) {
    const purchases = departmentTabs(
      "purchasing",
      state,
      state.access,
      features,
    );
    groups.push(
      summary(
        "orders",
        "Open purchase orders",
        purchases.filter((t) => t.id !== "buy").flatMap((t) => t.rows),
      ),
    );
  }
  return groups;
}
function productionGroups({ state, features }) {
  const open = [],
    machining = [],
    assembly = [],
    inspection = [];
  const jobs = [...state.workOrders].sort((a, b) =>
    (a.dueDate || "9999").localeCompare(b.dueDate || "9999"),
  );
  for (const job of jobs) {
    const { closed, op, status, reason, assignee } = jobRow(
      job,
      state,
      features,
    );
    if (closed) continue;
    const row = {
      ref: job.number,
      title: join(job.partNumber, job.partName),
      detail: join(op.title, assignee),
      status,
      note: reason || (job.dueDate && "Due " + dateLabel(job.dueDate)),
      href: workOrderHref(job.id, op.id),
    };
    open.push(row);
    (job.assembly ? assembly : machining).push(row);
    // Inspection can be an operation on either a part or an assembly. Never
    // infer that inspection passed from the operation name or the job state.
    if (
      /\b(inspect(?:ion)?|qc|qa|quality control)\b/i.test(
        join(op.department, op.title),
      )
    )
      inspection.push(row);
  }
  return [
    summary("manufacturing", "Open work orders", open),
    summary("department-machining", "Machining", machining),
    summary("department-assembly", "Assembly", assembly),
    summary("inspection", "At inspection", inspection),
  ];
}
function shippingGroups({ state }) {
  const { ready, waiting, shipments, draft, issued } = shippingQueues(state);
  const display = ({ order, invoice, event, href, status }) => ({
    ref: invoice?.number || order.salesNumber || "SO-" + order.sequence,
    title: order.name,
    detail: join(order.reference, order.description),
    status,
    note: invoice
      ? dollars(invoice.totalCents)
      : event
        ? dateLabel(event.at)
        : order.dueDate && "Due " + dateLabel(order.dueDate),
    href,
  });
  return [
    summary("ready-to-ship", "Ready to ship", ready.map(display)),
    summary("shipments", "Shipments", shipments.map(display)),
    summary("invoices", "Draft invoices", draft.map(display)),
    summary("payments", "Awaiting payment", issued.map(display)),
    summary("waiting", "Waiting on work or stock", waiting.map(display)),
  ];
}
export function renderOverview(host, context, tab) {
  const sales = tab === "order-overview",
    shop = tab === "production-overview";
  const groups = sales
    ? orderGroups(context)
    : shop
      ? productionGroups(context)
      : shippingGroups(context);
  const inspection =
    shop && new URLSearchParams(location.search).get("queue") === "inspection";
  const dashboard = node("div", "", "workflow-board");
  const metrics = node("nav", "", "workflow-counts");
  metrics.setAttribute("aria-label", "Queue totals");
  for (const { id, title, rows } of groups.slice(0, 4)) {
    const entry = link(
      "",
      id === "invoices"
        ? "/inventory.html?stage=draft#invoices"
        : pageById.get(id).href,
    );
    entry.append(node("span", title), node("strong", String(rows.length)));
    metrics.append(entry);
  }
  dashboard.append(metrics);
  host.replaceChildren(dashboard);
  if (shop) {
    renderQueue(dashboard, groups[inspection ? 3 : 0], context, false);
    return;
  }
  // Shipment history has its own direct link above. The local queues show
  // only work that still needs attention, including lines waiting on stock.
  const queues = groups.filter((group) => group.id !== "shipments");
  const sections = queues.map((queue) => {
    const panel = node("div");
    return {
      key: queue.id,
      title: queue.title + " (" + queue.rows.length + ")",
      panel,
      setOpen(open) {
        // Mount once per visited queue to keep its search and expanded rows.
        if (open && !panel.childElementCount)
          renderQueue(panel, queue, context, true);
      },
    };
  });
  const first = queues.find((queue) => queue.rows.length) || queues[0];
  recordTabs(
    dashboard,
    sales ? "Order queues" : "Shipping queues",
    sections,
    first.id,
  );
}

function renderQueue(panel, { id, title, rows }, context, tabbed) {
  const toolbar = node("div", "", "workflow-tools");
  if (id === "manufacturing") toolbar.append(node("h2", "Active work"));
  const search = node("input", "", "ui-control");
  search.type = "search";
  search.placeholder = tabbed
    ? "Search " + title.toLowerCase()
    : "Search active work";
  search.setAttribute("aria-label", search.placeholder);
  toolbar.append(search);
  if (id === "quotes" && context.can("saveQuote"))
    toolbar.append(link("New customer quote", quoteURL("new"), true));
  const records = node("div");
  panel.append(toolbar, records);
  function render() {
    const term = search.value.trim().toLowerCase();
    const matches = term
      ? rows.filter((r) =>
          join(r.ref, r.title, r.detail, r.note, r.status)
            .toLowerCase()
            .includes(term),
        )
      : rows;
    if (!matches.length) {
      const empty = {
        quotes: "No quotes in progress.",
        "customer-orders": "No open customer lines.",
        "internal-orders": "No open internal work.",
        orders: "No open purchase orders.",
        manufacturing: "No open work orders.",
        inspection: "No current inspection operations.",
        "ready-to-ship": "No orders ready to ship.",
        invoices: "No draft invoices.",
        payments: "No invoices awaiting payment.",
        waiting: "No orders waiting on work or stock.",
      };
      records.replaceChildren(
        node("p", term ? "No matching records." : empty[id]),
      );
      return;
    }
    const list = node("section");
    records.replaceChildren(list);
    let count = 0;
    function more() {
      const next = matches.slice(count, count + 25);
      for (const r of next) {
        const a = link("", r.href);
        const details = node("span", r.title),
          state = node("span", r.status);
        if (r.detail) details.append(node("small", r.detail));
        if (r.note) state.append(node("small", r.note));
        a.append(node("strong", r.ref), details, state);
        list.append(a);
      }
      count += next.length;
      if (count < matches.length) {
        const show = node("button", "Show more", "ui-button ui-button--small");
        show.type = "button";
        show.onclick = () => {
          show.remove();
          more();
        };
        list.append(show);
      }
    }
    more();
  }
  search.oninput = render;
  render();
}
