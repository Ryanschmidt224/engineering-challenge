import { requestQuoteLink } from "./request-quote-link.js";
import { stockClassification } from "./stock-classification.js";
import {
  stockForDisplay,
  sameStockSource,
  stockProduct,
} from "./inventory-client.js";
import { usd } from "./purchase-cost.js";
import { partHref, workOrderHref } from "./part-links.js";
import { units, scale, reorderLot } from "./work-order-stock.js";
import { stockLocations } from "./stock-locations.js";
import { recordTabs } from "./record-tabs.js";
import { node } from "./workshop-ui.js";
import {
  itemEditor,
  adjustEditor,
  transferEditor,
  archiveItem,
} from "./inventory-editor.js";

const { button } = window.BSUI;
const when = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const quantity = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const amount = (n, unit) => quantity.format(n) + " " + unit;
const low = (item) => !item.archived && item.onHand <= item.minStock;
const vendorName = (state, item) =>
  state.team.vendors.find((v) => v.id === item.vendorId)?.name || "";
const buyerName = (state, item) =>
  state.team.people.find((p) => p.id === item.buyerId)?.name || "";
const filters = { search: "", view: "All stock" };
const label = (location) => location || "Unassigned";
const shortage = (item) => item.shortage > 0;
// Match supply planning when purchasing is hidden. Inbound purchase
// quantities may include operation work, so derive this from physical supply.
function visiblePosition(item, { production, purchasing }) {
  if (!production) {
    const projected = Number(
      (item.available + (purchasing ? item.onOrder : 0)).toFixed(4),
    );
    return { ...item, projected, shortage: Math.max(0, -projected) };
  }
  if (purchasing || !item.onOrder) return item;
  const projected =
    (units(item.onHand) +
      units(item.planned) +
      units(item.inProduction) -
      units(item.required) -
      units(item.committed) -
      units(item.customerDemand)) /
    scale;
  return { ...item, projected, shortage: Math.max(0, -projected) };
}
const shortageAmount = (count, item) =>
  node("strong", amount(count, item.unit), count ? "stock-shortage" : "muted");
const workLink = (job, materialId = null) => {
  const link = node("a", job.number);
  link.href = workOrderHref(job.id, null, materialId);
  return link;
};

function table(title, headers, kind) {
  const root = node("table", "", "stock-table");
  root.setAttribute("aria-label", title);
  root.dataset.kind = kind;
  const header = root.createTHead().insertRow(),
    body = root.createTBody();
  for (const text of headers) {
    const th = node("th", text);
    th.scope = "col";
    header.append(th);
  }
  function append(...values) {
    const row = body.insertRow();
    values.forEach((value, i) => {
      const cell = row.insertCell();
      cell.dataset.label = headers[i];
      cell.append(value);
    });
    return row;
  }
  return { root, append };
}

function empty(title, message) {
  const box = node("div", "", "stock-empty");
  box.append(node("strong", title), node("span", message));
  return box;
}

function productionLink(item, production) {
  const target = { ...item, occurrenceId: item.productionOccurrenceId };
  const review = production && item.needsReorder;
  const link = node("a", review ? "Review work order" : "Open part");
  link.href = review
    ? partHref(target) + "&" + new URLSearchParams({ reorder: item.id })
    : partHref(target);
  return link;
}

function actions(ctx, item, detail = false) {
  const controls = node("div", "", "stock-actions");
  const action = (text, onClick, variant = "") =>
    button(text, onClick, { small: true, variant });
  if (!item.archived) {
    if (ctx.can("adjust"))
      controls.append(
        action(
          "Adjust stock",
          () => adjustEditor(ctx, item),
          detail ? "primary" : "",
        ),
      );
    if (ctx.can("transferStock") && detail && item.onHand > 0)
      controls.append(
        action("Transfer stock", () => transferEditor(ctx, item)),
      );
    if (item.made)
      controls.append(productionLink(item, ctx.features.production));
    else if (ctx.features.purchasing && ctx.can("saveOrder"))
      controls.append(action("Reorder", () => ctx.reorder(item.id)));
    if (detail && ctx.can("saveItem"))
      controls.append(action("Edit item", () => itemEditor(ctx, item)));
  }
  if (ctx.can("archiveItem") && (detail || item.archived))
    controls.append(
      action(
        item.archived ? "Restore" : "Archive",
        () => archiveItem(ctx, item),
        "quiet",
      ),
    );
  return controls;
}

import { attachItemContext } from "./item-owners.js";
import { requestResult as loadOwners } from "./request-result.js";
function stockList(host, ctx) {
  const owners = new Map();
  if (ctx.features.team)
    loadOwners("/api/project-engine/library", { cache: "no-store" })
      .then(({ items }) => {
        if (!host.isConnected || !results.isConnected) return;
        attachItemContext(items, ctx.state);
        for (const p of items)
          if (!p.archived) {
            const names = [p.owner?.name || "—", p.mfg?.name || "—"];
            if (p.partId) owners.set(p.partId, names);
            for (const id of p.stockIds || []) owners.set(id, names);
          }
        draw();
      })
      .catch(() => {
        if (results.isConnected)
          toolbar.append(node("span", "Owners unavailable"));
      });
  const namesFor = (item) =>
    ctx.features.team
      ? owners.get(item.partId) || owners.get(item.id) || ["—", "—"]
      : [];

  const { state } = ctx;
  const { purchasing } = ctx.features;
  const toolbar = node("div", "", "ui-directory-toolbar stock-toolbar");
  const search = node("input", "", "ui-control"),
    searchLabel = node("label", "", "ui-toolbar-search"),
    count = node("span", "", "ui-toolbar-count"),
    results = node("div"),
    controls = node("div", "", "stock-filters");
  search.type = "search";
  search.placeholder = ctx.features.production
    ? purchasing
      ? "Name, SKU, location, work order or vendor"
      : "Name, SKU, location or work order"
    : purchasing
      ? "Name, SKU, location or vendor"
      : "Name, SKU or location";
  search.setAttribute("aria-label", "Search stock");
  search.value = filters.search;
  searchLabel.append(search);
  count.setAttribute("role", "status");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Filter stock");
  const items = state.items.map((item) => visiblePosition(item, ctx.features));
  const active = items.filter((item) => !item.archived);
  const held = new Map(
    (purchasing && ctx.features.automation
      ? (state.purchaseNeeds ?? [])
      : []
    ).map((row) => [row.stockId, row]),
  );
  const jobs = new Map();
  for (const job of ctx.features.production ? state.workOrders || [] : []) {
    const refs = [
      job.stockId,
      ...(job.materials || []).map((line) => line.stockId),
    ];
    for (const id of refs) {
      if (!id) continue;
      if (!jobs.has(id)) jobs.set(id, []);
      jobs.get(id).push(job.number, job.partNumber, job.partName);
    }
  }
  const views = {
    "All stock": active,
    "Low stock": active.filter(low),
    ...(ctx.features.production && {
      "Order shortages": active.filter(shortage),
    }),
    ...((ctx.features.production || active.some((item) => item.reserved)) && {
      Reserved: active.filter((item) => item.reserved > 0),
    }),
    ...(purchasing && {
      "On order": active.filter((item) => item.onOrder > 0),
      ...(held.size && {
        "Purchase holds": active.filter((item) => held.has(item.id)),
      }),
    }),
    ...(ctx.features.production &&
      active.some((item) => item.made) && {
        "To make": active.filter((item) => item.needsReorder),
        "In production": active.filter((item) => item.inProduction > 0),
      }),
    Archived: items.filter((item) => item.archived),
  };
  if (!Object.hasOwn(views, filters.view)) filters.view = "All stock";
  for (const [label, items] of Object.entries(views)) {
    const tab = button(
      label,
      () => {
        filters.view = label;
        draw();
      },
      { small: true },
    );
    tab.dataset.view = label;
    const number = node("span", String(items.length));
    number.setAttribute("aria-hidden", "true");
    tab.append(number);
    controls.append(tab);
  }
  const plan = node("a", "Plan supply", "ui-button");
  plan.href = "/inventory.html#planning";
  toolbar.append(
    ...(ctx.can("saveItem")
      ? [button("Add item", () => itemEditor(ctx), { variant: "primary" })]
      : []),
    plan,
    searchLabel,
    controls,
    count,
  );
  host.replaceChildren(toolbar, results);

  function draw() {
    for (const option of controls.children)
      option.setAttribute(
        "aria-pressed",
        String(option.dataset.view === filters.view),
      );
    const terms = filters.search
      .normalize("NFKC")
      .trim()
      .toLowerCase()
      .split(/\s+/);
    const rows = views[filters.view]
      .filter((item) => {
        const text = [
          item.name,
          item.sku,
          ...namesFor(item),
          ...stockLocations(item).map((bin) => label(bin.location)),
          ...(jobs.get(item.id) || []),
          purchasing ? vendorName(state, item) : "",
          purchasing && ctx.features.team ? buyerName(state, item) : "",
          item.notes,
        ]
          .join(" ")
          .normalize("NFKC")
          .toLowerCase();
        return terms.every((term) => text.includes(term));
      })
      .slice()
      .sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true }),
      );
    count.textContent = rows.length + (rows.length === 1 ? " item" : " items");
    if (!rows.length) {
      const box = !state.items.length
        ? empty(
            "No stock items yet",
            "Add an item here or open Inventory from a part or catalog product.",
          )
        : empty("No matching items", "Try another search or filter.");
      if (state.items.length)
        box.append(
          button(
            "Reset",
            () => {
              filters.view = "All stock";
              filters.search = search.value = "";
              draw();
              search.focus();
            },
            { small: true },
          ),
        );
      results.replaceChildren(box);
      return;
    }
    const production =
      ctx.features.production &&
      active.some((item) => item.made || item.inProduction > 0);
    const reserved =
      ctx.features.production || active.some((item) => item.reserved);
    const projected = ctx.features.production || purchasing;
    const listing = table(
      "Stock items",
      [
        "Item",
        ...(ctx.features.team
          ? ["Engineering owner", "Manufacturing owner"]
          : []),
        "Location",
        "On hand",
        ...(reserved ? ["Reserved"] : []),
        "Available",
        ...(purchasing ? ["On order"] : []),
        ...(production ? ["In production"] : []),
        ...(projected ? ["Projected", "Shortage"] : []),
        "Actions",
      ],
      "items",
    );
    for (const item of rows) {
      const title = node("div", "", "stock-title");
      const name = node("a", item.name);
      name.href = "?stock=" + encodeURIComponent(item.id) + "#stock";
      name.onclick = (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        ctx.openStock(item.id);
      };
      title.append(name);
      if (item.sku) title.append(node("span", item.sku, "muted"));
      const supplier = purchasing && vendorName(state, item);
      if (supplier) title.append(node("span", supplier, "muted"));
      if (low(item)) title.append(node("span", "Low stock", "stock-low"));
      if (held.has(item.id))
        title.append(node("span", "Purchase on hold", "stock-low"));
      if (ctx.features.production && item.needsReorder)
        title.append(
          node(
            "span",
            "Make " + amount(reorderLot(item, item.projected), item.unit),
          ),
        );
      if (ctx.features.production && item.softReserved)
        title.append(
          node(
            "span",
            amount(item.softReserved, item.unit) + " soft reserved",
            "muted",
          ),
        );
      if (ctx.features.production && item.planned)
        title.append(
          node("span", amount(item.planned, item.unit) + " planned", "muted"),
        );
      const bins = stockLocations(item);
      const locations = node("div", "", "stock-bins");
      if (bins.length === 1) locations.append(bins[0].location || "—");
      else {
        let first = bins.find((bin) => bin.quantity > 0) || bins[0];
        let matches = 0;
        for (const bin of bins) {
          const name = label(bin.location).normalize("NFKC").toLowerCase();
          const score = terms.filter(
            (term) => term && name.includes(term),
          ).length;
          if (score > matches) {
            first = bin;
            matches = score;
          }
        }
        locations.append(
          node("span", label(first.location)),
          node(
            "span",
            amount(first.quantity, item.unit) +
              " · +" +
              (bins.length - 1) +
              " more",
            "muted",
          ),
        );
      }
      const count = node("div", "", "stock-bins");
      count.append(amount(item.onHand, item.unit));
      if (item.minStock)
        count.append(
          node("span", "Min " + amount(item.minStock, item.unit), "muted"),
        );
      listing.append(
        title,
        ...namesFor(item),
        locations,
        count,
        ...(reserved ? [amount(item.reserved, item.unit)] : []),
        node("strong", amount(item.available, item.unit)),
        ...(purchasing ? [amount(item.onOrder, item.unit)] : []),
        ...(production
          ? [
              item.made || item.inProduction > 0
                ? amount(item.inProduction, item.unit)
                : "—",
            ]
          : []),
        ...(projected
          ? [
              amount(item.projected, item.unit),
              shortageAmount(item.shortage, item),
            ]
          : []),
        actions(ctx, item),
      );
    }
    results.replaceChildren(listing.root);
  }
  search.oninput = () => {
    filters.search = search.value;
    draw();
  };
  draw();
}

function stockHistory(ctx, item) {
  const rows = ctx.state.movements
    .filter((m) => m.itemId === item.id)
    .reverse();
  if (!rows.length)
    return empty(
      "No movements yet",
      "Receipts, issues and corrections will appear here.",
    );
  const listing = table(
    "Stock history",
    [
      "When",
      "Change",
      "Balance",
      "Reason",
      ...(ctx.features.team ? ["By"] : []),
    ],
    "history",
  );
  for (const entry of rows) {
    const reason = node(
      "div",
      entry.orderId && !ctx.features.purchasing ? "Receipt" : entry.reason,
    );
    if (entry.orderId && ctx.features.purchasing)
      reason.append(
        " ",
        button(entry.orderNumber, () => ctx.openOrder(entry.orderId), {
          variant: "quiet",
          small: true,
        }),
      );
    const transfer = entry.kind === "transfer";
    if (entry.workOrderId && ctx.features.production) {
      const job = ctx.state.workOrders?.find(
        (row) => row.id === entry.workOrderId,
      );
      if (job) {
        reason.textContent = entry.reason.replace(" · " + job.number, "");
        reason.append(
          " · ",
          workLink(job, job.stockId === item.id ? null : item.id),
        );
      }
    }
    if (transfer || entry.location !== undefined)
      reason.append(
        node(
          "div",
          transfer
            ? label(entry.fromLocation) + " → " + label(entry.toLocation)
            : label(entry.location),
          "muted",
        ),
      );
    listing.append(
      when.format(new Date(entry.at)),
      transfer
        ? "Moved " + amount(entry.quantity, item.unit)
        : (entry.delta > 0 ? "+" : "") + amount(entry.delta, item.unit),
      amount(entry.balance, item.unit),
      reason,
      ...(ctx.features.team ? [entry.by || "—"] : []),
    );
  }
  return listing.root;
}

function relatedOrders(ctx, item) {
  const orders = ctx.state.orders.filter((order) =>
    order.lines.some((line) => line.stockId === item.id),
  );
  if (!orders.length) return null;
  const listing = table(
    "Purchase orders",
    ["Order", "Vendor", "Status", "Quantity", "Received"],
    "related",
  );
  for (const order of orders.reverse()) {
    const lines = order.lines.filter((line) => line.stockId === item.id);
    const total = (key) =>
      amount(
        lines.reduce((sum, line) => sum + line[key], 0),
        item.unit,
      );
    listing.append(
      button(order.number, () => ctx.openOrder(order.id), { small: true }),
      order.vendor,
      order.status === "partial"
        ? "Partially received"
        : order.status[0].toUpperCase() + order.status.slice(1),
      total("quantity"),
      total("received"),
    );
  }
  return listing.root;
}

function locations(add, item) {
  const bins = stockLocations(item);
  if (bins.length < 2) return;
  const listing = table(
    "Stock by location",
    ["Location", "On hand"],
    "locations",
  );
  for (const [index, bin] of bins.entries())
    listing.append(
      label(bin.location) + (index === 0 ? " · Default" : ""),
      amount(bin.quantity, item.unit),
    );
  add("locations", "Stock by location", listing.root);
}

// Material reservations belong to a job and stock item across all bins.
// Open the job itself for every change so its history remains authoritative.
function workOrders(add, ctx, item) {
  const jobs = [...(ctx.state.workOrders || [])].reverse();
  const used = table(
    "Material requirements",
    ["Work order", "Part", "Required", "Reserved", "Consumed", "Remaining"],
    "materials",
  );
  const made = table(
    "Production orders",
    ["Work order", "Status", "Planned", "Completed"],
    "production",
  );
  for (const job of jobs) {
    const closed = job.scrappedAt
      ? "Scrapped"
      : job.cancelledAt
        ? "Cancelled"
        : job.completedAt
          ? "Complete"
          : "";
    if (job.stockId === item.id)
      made.append(
        workLink(job),
        closed || "In production",
        amount(job.quantity, item.unit),
        job.completedAt ? amount(job.good, item.unit) : "—",
      );
    const line = job.materials?.find((line) => line.stockId === item.id);
    if (!line) continue;
    const number = node("div", "", "stock-bins");
    number.append(workLink(job, item.id));
    if (closed) number.append(node("span", closed, "muted"));
    used.append(
      number,
      [job.partNumber, job.partName].filter(Boolean).join(" - "),
      amount(line.required, line.unit),
      amount(line.reserved, line.unit),
      amount(line.consumed, line.unit),
      closed ? "—" : amount(line.required - line.consumed, line.unit),
    );
  }
  if (used.root.tBodies[0].rows.length)
    add("materials", "Material requirements", used.root);
  if (made.root.tBodies[0].rows.length)
    add("production", "Production orders", made.root);
}

function stockSections(host, ctx, item) {
  const sections = [];
  function add(key, title, content) {
    const panel = node("div");
    panel.append(content);
    const count = content.tBodies?.[0].rows.length ?? 0;
    sections.push({ key, title: title + " (" + count + ")", panel });
  }
  locations(add, item);
  if (ctx.features.production) workOrders(add, ctx, item);
  const orders = ctx.features.purchasing && relatedOrders(ctx, item);
  if (orders) add("purchases", "Purchase orders", orders);
  const movements = stockHistory(ctx, item);
  if (!sections.length) {
    host.append(node("h3", "Stock history"), movements);
    return;
  }
  add("history", "Stock history", movements);
  const tabs = node("div", "", "record-pages");
  host.append(tabs);
  const selected = new URLSearchParams(location.search).get("stockTab");
  recordTabs(tabs, "Stock sections", sections, selected, (key) => {
    const url = new URL(location.href);
    url.searchParams.set("stockTab", key);
    history.replaceState(history.state, "", url);
  });
}

function itemDetail(host, ctx, id) {
  const item = ctx.state.items.find((entry) => entry.id === id);
  host.replaceChildren(
    button("Back to stock", () => ctx.openStock(), {
      variant: "quiet",
      small: true,
    }),
  );
  if (!item) {
    host.append(
      empty(
        "Item unavailable",
        "Return to stock and check the archived items.",
      ),
    );
    return;
  }
  const panel = node("div", "", "stock-detail"),
    heading = node("div", "", "stock-heading"),
    fields = node("dl", "", "stock-facts");
  heading.append(node("h2", item.name));
  if (item.archived || low(item))
    heading.append(
      node("span", item.archived ? "Archived" : "Low stock", "stock-low"),
    );
  heading.append(actions(ctx, item, true));
  function fact(label, value) {
    const pair = node("div");
    pair.append(node("dt", label), node("dd", value || "—"));
    fields.append(pair);
  }
  fact("On hand", amount(item.onHand, item.unit));
  const combined = stockForDisplay(ctx.state, item);
  if (combined?.items)
    fact("Combined on hand", amount(combined.onHand, item.unit));
  if (ctx.features.production || item.reserved)
    fact("Reserved", amount(item.reserved, item.unit));
  fact("Available", amount(item.available, item.unit));
  if (ctx.features.production && item.softReserved) {
    fact("Soft reserved", amount(item.softReserved, item.unit));
    fact("Unallocated", amount(item.unallocated, item.unit));
  }
  if (ctx.features.production && item.planned)
    fact("Planned supply", amount(item.planned, item.unit));
  if (ctx.features.purchasing)
    fact("On order", amount(item.onOrder, item.unit));
  if (ctx.features.production && (item.made || item.inProduction > 0))
    fact("In production", amount(item.inProduction, item.unit));
  if (ctx.features.production)
    fact("Still required", amount(item.required, item.unit));
  if (ctx.features.production && (item.made || item.committed))
    fact("Committed demand", amount(item.committed ?? 0, item.unit));
  if (ctx.features.production && item.customerDemand) {
    fact(
      "Customer and internal orders",
      amount(item.customerDemand, item.unit),
    );
    fact("Reserved for orders", amount(item.customerReserved, item.unit));
    fact(
      "Backordered",
      amount(item.customerDemand - item.customerReserved, item.unit),
    );
  }
  const position = visiblePosition(item, ctx.features);
  if (ctx.features.production || ctx.features.purchasing) {
    fact("Projected", amount(position.projected, item.unit));
    fact("Shortage", amount(position.shortage, item.unit));
    if (shortage(position))
      fields.lastChild.lastChild.classList.add("stock-shortage");
  }
  if (ctx.features.production && (item.made || item.inProduction > 0)) {
    fact("Reorder point", amount(item.minStock, item.unit));
    fact(
      "Reorder quantity",
      item.reorderQty ? amount(item.reorderQty, item.unit) : "Off",
    );
  } else fact("Minimum stock", amount(item.minStock, item.unit));
  if (ctx.features.production || ctx.features.purchasing) {
    if (item.targetStock)
      fact("Target stock", amount(item.targetStock, item.unit));
    if (item.minOrderQty)
      fact("Minimum order quantity", amount(item.minOrderQty, item.unit));
    if (item.orderMultiple)
      fact("Pack or batch multiple", amount(item.orderMultiple, item.unit));
  }
  fact(
    item.locations?.length ? "Default location" : "Location",
    label(item.location),
  );
  fact("SKU", item.sku);
  if (ctx.features.purchasing) {
    fact("Preferred vendor", vendorName(ctx.state, item));
    if (item.leadDays != null && !item.made)
      fact("Supplier lead time", item.leadDays + " workdays");
    if (
      ctx.features.automation &&
      !item.made &&
      (!item.projectId || item.purchased)
    ) {
      if (ctx.features.team)
        fact("Purchasing owner", buyerName(ctx.state, item));
      fact(
        "Purchase quantity",
        item.purchaseQty ? amount(item.purchaseQty, item.unit) : "Off",
      );
    }
    fact("Unit price", item.unitCents == null ? "" : usd(item.unitCents));
  }
  panel.append(heading, stockClassification(item, ctx.state), fields);
  const held =
    ctx.features.purchasing &&
    ctx.features.automation &&
    ctx.state.purchaseNeeds?.find((row) => row.stockId === item.id);
  if (held)
    panel.append(
      node(
        "p",
        "Purchase on hold · " +
          amount(held.quantity, item.unit) +
          " · " +
          held.reason,
        "stock-preview",
      ),
    );
  if (
    ctx.features.production &&
    (item.required || item.committed || item.customerDemand)
  )
    panel.append(
      node(
        "p",
        "Available excludes firm reservations. A soft reservation can move to a customer order. Projected stock includes incoming supply and subtracts remaining requirements once.",
        "stock-explanation muted",
      ),
    );
  if (ctx.features.production && item.made && !item.archived) {
    if (item.needsReorder)
      panel.append(
        node(
          "p",
          "Suggested work order · " +
            amount(reorderLot(item, item.projected), item.unit),
          "stock-preview",
        ),
      );
    else if (!item.reorderQty)
      panel.append(
        node(
          "p",
          "Use Edit item to set a reorder quantity for production suggestions.",
          "muted",
        ),
      );
    else if (low(item) && position.projected > item.minStock)
      panel.append(
        node("p", "Projected stock covers the reorder point.", "muted"),
      );
  }
  if (item.notes) panel.append(node("p", item.notes, "stock-notes"));
  const links = node("div", "", "stock-actions");
  if (ctx.features.purchasing && ctx.features.production && !item.archived)
    links.append(requestQuoteLink({ stockId: item.id }));
  const productId = stockProduct(item, ctx.state.stockAliases);
  if (productId) {
    const product = node("a", "Open catalog product");
    product.href =
      "/workshop.html?" + new URLSearchParams({ product: productId });
    links.append(product);
  }
  if (item.projectId && item.itemId && (!item.made || item.archived)) {
    const project = node("a", "Open part");
    project.href = partHref(item);
    links.append(project);
  }
  if (ctx.state.stockAliases || ctx.state.partAliases) {
    for (const other of ctx.state.items) {
      if (
        other === item ||
        other.archived ||
        !sameStockSource(
          other,
          item,
          ctx.state.stockAliases,
          ctx.state.partAliases,
        )
      )
        continue;
      links.append(
        button(
          "Related stock · " +
            (other.sku || other.name) +
            " · " +
            amount(other.onHand, other.unit),
          () => ctx.openStock(other.id),
          { variant: "quiet", small: true },
        ),
      );
    }
  }
  if (links.childElementCount) panel.append(links);
  host.append(panel);
  stockSections(host, ctx, item);
}

export function renderStock(host, ctx, { stockId, source } = {}) {
  if (stockId) itemDetail(host, ctx, stockId);
  else stockList(host, ctx);
  if (source && ctx.can("saveItem")) itemEditor(ctx, null, source);
}
