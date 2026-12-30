import { canEdit, canOperate } from "./department-access.js";
import { asAssembly } from "./project-identity.js";
import { revisionLetter } from "./project-presentation.js";
import { partHref, workOrderHref } from "./part-links.js";
import { jobRow } from "./manufacturing/job-status.js";
import { inDepartment, queued } from "./manufacturing/departments.js";
import { passedCount } from "./integration-trace.js";
import { buildStockTotals, units, scale } from "./work-order-stock.js";
import { serviceWait } from "./service-prerequisite.js";
import { shopDate } from "./order-schedule.js";
import { dollars, quoteURL, rev } from "./sales-ui.js";

const orders = "/inventory.html#customer-orders";
const jobs = "/inventory.html#manufacturing";
const purchases = "/inventory.html#orders";
const catalog = "/items.html";
export const layouts = {
  sales: {
    name: "Sales",
    title: "Sales",
    link: ["All quotes", "/inventory.html#quotes"],
  },
  engineering: {
    name: "Engineering",
    title: "Engineering",
    link: ["All parts", catalog],
  },
  machining: {
    name: "Machining",
    title: "Work orders",
    link: ["All work orders", jobs],
  },
  assembly: {
    name: "Assembly",
    title: "Assembly",
    link: ["All work orders", jobs],
  },
  purchasing: {
    name: "Purchasing",
    title: "Purchasing",
    link: ["Purchase orders", purchases],
  },
  accounting: {
    name: "Accounting",
    title: "Accounting",
    link: ["Customer orders", orders],
  },
  shipping: {
    name: "Shipping",
    title: "Shipping",
    link: ["Customer orders", orders],
  },
  management: {
    name: "Management",
    title: "Operations",
    link: ["Customer orders", orders],
  },
};

// A saved home only affects navigation. Reading another department, following
// a shared link or changing an option must never impersonate a colleague.
export function initialDepartment(user, preferred) {
  if (Object.hasOwn(layouts, preferred)) return preferred;
  if (user.role === "admin") return "management";
  return (
    Object.keys(layouts).find((key) => canEdit(user, layouts[key].name)) ||
    "management"
  );
}

export function enabledDepartment(key, features) {
  if (key === "engineering" || key === "management") return true;
  if (key === "purchasing") return features.purchasing;
  if (key === "machining" || key === "assembly") return features.production;
  return features.production && features.inventory;
}

const join = (...parts) => parts.filter(Boolean).join(" · ");
const tab = (id, label, rows, empty) => ({ id, label, rows, empty });
const dueText = (o) =>
  o.dueDate ? (o.dueDate < shopDate() ? "Overdue " : "Due ") + o.dueDate : "";
const qty = (number, unit) =>
  number.toLocaleString(undefined, { maximumFractionDigits: 4 }) +
  " " +
  (number === 1 && (!unit || unit === "pcs") ? "pc" : unit || "pcs");
const saleLink = (o, section = "progress") =>
  "/inventory.html?" +
  new URLSearchParams({ customerOrder: o.id, orderTab: section }) +
  "#customer-orders";
const saleNumber = (o) => o.salesNumber || "SO-" + o.sequence;
const due = (o) =>
  (units(o.quantity) - units(o.fulfilled) - units(o.cancelled)) / scale;
const byDate = (a, b) =>
  (a.dueDate || "9999").localeCompare(b.dueDate || "9999");

function engineering({ items }, personId) {
  const mine = [],
    parts = [],
    assemblies = [];
  for (const p of items) {
    if (!p.partId && !p.projectId) continue;
    const row = {
      ref: p.part_number,
      title: p.name,
      status: p.owner?.name || "Unassigned",
      detail: join(
        asAssembly(p) ? "Assembly" : "Part",
        "Rev " + revisionLetter(p.revision_level || 1),
      ),
      href: partHref(p, { details: true }),
    };
    (asAssembly(p) ? assemblies : parts).push(row);
    if (personId && p.owner?.id === personId) mine.push(row);
  }
  return [
    ...(personId
      ? [tab("mine", "My parts", mine, "No parts assigned to you.")]
      : []),
    tab("parts", "Parts", parts, "No individual parts yet."),
    tab("assemblies", "Assemblies", assemblies, "No assemblies yet."),
  ];
}

function workRows(state, user, features, scope) {
  const personId =
    user.personId || (user.role === "admin" && state.team.ownerPersonId);
  const person = state.team.people.find((p) => p.id === personId);
  const all = [],
    mine = [],
    free = [],
    closed = [],
    waiting = [];
  for (const job of [...state.workOrders].sort(byDate)) {
    if (scope && !!job.assembly !== (scope === "assembly")) continue;
    const r = jobRow(job, state, features),
      op = r.op;
    const unclaimed = !r.closed && !op.assigneeId && !op.assignee;
    const revision = job.releaseLevel
      ? "Rev " + revisionLetter(job.releaseLevel)
      : job.draftLevel
        ? "Draft " + revisionLetter(job.draftLevel)
        : "";
    const row = {
      ref: job.number,
      title: join(job.partNumber, job.partName),
      detail: join(revision, qty(job.quantity, job.unit), op.title),
      status: r.status,
      note: join(
        !r.closed && dueText(job),
        r.reason || (r.person ? join(op.department, r.assignee) : r.assignee),
      ),
      href: workOrderHref(job.id, op.id),
      action: r.closed ? "View order" : "Open work order",
    };
    if (r.closed) {
      closed.push(row);
      continue;
    }
    if (r.group === "Waiting") waiting.push(row);
    all.push(row);
    if (personId && r.person?.id === personId) mine.push(row);
    if (unclaimed) {
      free.push(row);
      // Claims go through the same assignment endpoint as My Work. The
      // current operation and the inventory revision are checked there again.
      if (
        features.team &&
        personId &&
        queued(op) &&
        !op.reviewHold &&
        (user.role === "admin" || inDepartment(person, op.department)) &&
        canOperate(user, op, !!job.assembly)
      )
        row.claim = {
          workOrderId: job.id,
          opId: op.id,
          revision: state.revision,
        };
    }
  }
  return { all, mine, free, closed, waiting, personId };
}

function sales(state, user) {
  const drafts = [],
    sent = [],
    open = [];
  for (const q of [...state.quotes].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  )) {
    const draft = q.stage === "draft";
    if (!draft && q.stage !== "sent" && q.stage !== "accepted") continue;
    const lines = q.lines || [q];
    if (
      q.stage === "accepted" &&
      lines.every((l) => l.customerOrderId || l.approval === "declined")
    )
      continue;
    const expired = q.valid && q.valid < shopDate();
    (draft ? drafts : sent).push({
      ref: rev(q),
      title: q.customer || "Untitled quote",
      detail: join(
        q.reference || q.rfq,
        q.worksheet ? "Incomplete draft" : dollars(q.totalCents),
      ),
      status: draft
        ? "Draft"
        : q.stage === "accepted"
          ? "Accepted"
          : expired
            ? "Expired"
            : "Sent",
      note: q.valid ? "Valid through " + q.valid : "",
      href: quoteURL(q.id),
      action: draft && canEdit(user, "Sales") ? "Resume draft" : "View quote",
    });
  }
  for (const o of [...state.customerOrders].sort(byDate)) {
    if (o.source !== "customer" || due(o) <= 0) continue;
    open.push({
      ref: saleNumber(o),
      title: o.name,
      detail: join(o.reference, o.description),
      status: qty(due(o), o.unit) + " open",
      note: dueText(o),
      href: saleLink(o),
      action: "View progress",
    });
  }
  return [
    tab("drafts", "Drafts", drafts, "No draft quotes."),
    tab("quotes", "Outstanding", sent, "No quotes awaiting review."),
    tab("orders", "Open orders", open, "No open customer orders."),
  ];
}

function purchasing(state, features) {
  const needs = [],
    drafts = [],
    receipts = [];
  const stock = new Map(state.items.map((s) => [s.id, s]));
  if (features.inventory)
    for (const need of state.purchaseNeeds || []) {
      const p = stock.get(need.stockId);
      if (p)
        needs.push({
          ref: p.sku,
          title: p.name,
          detail: need.reason,
          status: qty(need.quantity, p.unit),
          href: "/inventory.html?stock=" + encodeURIComponent(p.id) + "#stock",
          action: "Review stock",
        });
    }
  for (const po of state.orders) {
    const draft = po.status === "draft";
    if (!draft && !["ordered", "partial"].includes(po.status)) continue;
    (draft ? drafts : receipts).push({
      ref: po.number,
      title: po.vendor || "Vendor needed",
      detail: join(
        po.buyer,
        po.lines.length + " line" + (po.lines.length === 1 ? "" : "s"),
      ),
      status: draft
        ? "Draft"
        : po.status === "partial"
          ? "Partially received"
          : "Ordered",
      note: dueText(po),
      href: "/inventory.html?order=" + encodeURIComponent(po.id) + "#orders",
      action: "Open PO",
    });
  }
  return [
    ...(features.inventory
      ? [tab("buy", "To order", needs, "No additional purchases suggested.")]
      : []),
    tab("drafts", "Drafts", drafts, "No purchase orders in draft."),
    tab("receiving", "Receiving", receipts, "No deliveries outstanding."),
  ];
}

function accounting(state, user) {
  const byQuote = new Map(state.quotes.map((q) => [q.id, q]));
  const bills = { draft: [], issued: [], paid: [] };
  for (const b of [...state.invoices].reverse()) {
    const draft = b.stage === "draft",
      paid = b.stage === "paid",
      q = byQuote.get(b.quoteId);
    const row = {
      ref: b.number,
      title: q?.customer || "Customer",
      detail: join(q?.number, q?.reference),
      status: dollars(b.totalCents),
      note: draft ? "Draft" : paid ? "Paid" : "Issued",
      href: saleLink({ id: b.customerOrderId }, "invoices"),
      action: "View invoice",
    };
    if (!paid && canEdit(user, "Accounting"))
      row.invoice = {
        invoiceId: b.id,
        action: draft ? "issueInvoice" : "payInvoice",
      };
    bills[draft ? "draft" : paid ? "paid" : "issued"].push(row);
  }
  return [
    tab("invoices", "Invoices", bills.draft, "No draft invoices."),
    tab("payments", "Payments", bills.issued, "No outstanding payments."),
    tab("paid", "Paid", bills.paid, "No paid invoices."),
  ];
}

function shipping(state) {
  const { allocations } = buildStockTotals(state);
  const ready = [],
    waiting = [],
    complete = [],
    test = [];
  for (const o of [...state.customerOrders].sort(byDate)) {
    if (o.source !== "customer") continue;
    const count = due(o);
    if (count <= 0 && !o.fulfilled) continue;
    const reserved = allocations.get(o.id) || 0;
    const assembly = o.configuration?.kind === "Assembly";
    const passed = assembly
      ? Math.min(reserved, passedCount(state, o))
      : reserved;
    const wait = o.serviceOnly
      ? serviceWait(state, o, allocations)
      : passed < count
        ? passed < reserved
          ? "Testing required"
          : qty(count - reserved, o.unit) + " short"
        : "";
    const row = {
      ref: saleNumber(o),
      title: o.name,
      detail: join(o.reference, o.description),
      status:
        count <= 0
          ? o.serviceOnly
            ? "Delivered"
            : "Shipped"
          : wait || qty(count, o.unit) + " ready",
      note: count > 0 ? dueText(o) : "",
      href: saleLink(o, "shipping"),
      action:
        count <= 0
          ? "View record"
          : wait
            ? "Review order"
            : o.serviceOnly
              ? "Review delivery"
              : "Review shipment",
    };
    if (assembly && passed < reserved && count > 0) test.push(row);
    (count <= 0 ? complete : wait ? waiting : ready).push(row);
  }
  return { ready, waiting, complete, test };
}

export function departmentTabs(key, state, user, features) {
  if (key === "engineering") return engineering(state, user.personId);
  if (key === "sales") return sales(state, user);
  if (key === "purchasing") return purchasing(state, features);
  if (key === "accounting") return accounting(state, user);
  if (key === "shipping") {
    const { ready, waiting, complete } = shipping(state);
    return [
      tab("ready", "Ready to ship", ready, "No orders ready for shipment."),
      tab(
        "waiting",
        "Waiting",
        waiting,
        "No orders waiting for stock or testing.",
      ),
      tab("done", "Shipped", complete, "No recorded shipments."),
    ];
  }
  if (key === "management") {
    const tabs = [];
    if (features.production) {
      const work = workRows(state, user, features);
      tabs.push(
        tab("waiting", "Blocked work", work.waiting, "No blocked work orders."),
      );
      if (features.inventory) tabs.push(sales(state, user).at(-1));
      tabs.push(tab("work", "Work orders", work.all, "No open work orders."));
    }
    if (features.purchasing) tabs.push(purchasing(state, features).at(-1));
    if (features.production && features.inventory)
      tabs.push(accounting(state, user)[1]);
    return tabs;
  }
  const { all, mine, free, closed, personId } = workRows(
    state,
    user,
    features,
    key,
  );
  return [
    ...(features.team && personId
      ? [tab("mine", "My work", mine, "No work orders assigned to you.")]
      : []),
    tab("open", "Open", all, "No open work orders."),
    ...(features.team
      ? [tab("free", "Unclaimed", free, "No unclaimed work orders.")]
      : []),
    ...(key === "assembly" && features.inventory
      ? [
          tab(
            "testing",
            "Testing",
            shipping(state).test,
            "No assemblies awaiting integration tests.",
          ),
        ]
      : []),
    tab("done", "Completed", closed, "No closed work orders."),
  ];
}
