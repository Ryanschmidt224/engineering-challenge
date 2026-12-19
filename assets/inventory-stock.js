import {
  stockForDisplay,
  sameStockSource,
  stockProduct,
} from "./inventory-client.js";
import { usd } from "./purchase-cost.js";
import { node } from "./workshop-ui.js";
import { itemEditor, adjustEditor, archiveItem } from "./inventory-editor.js";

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
const filters = { search: "", view: "All stock" };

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

function productionLink(item) {
  const params = new URLSearchParams({
    project: item.projectId,
    item: item.itemId,
  });
  if (item.productionOccurrenceId)
    params.set("occurrence", item.productionOccurrenceId);
  if (item.needsReorder) params.set("reorder", item.id);
  const link = node("a", item.needsReorder ? "Review work order" : "Open part");
  link.href = "/project.html?" + params;
  return link;
}

function actions(ctx, item, detail = false) {
  const controls = node("div", "", "stock-actions");
  const action = (text, onClick, variant = "") =>
    button(text, onClick, { small: true, variant });
  if (!item.archived) {
    controls.append(
      action(
        "Adjust stock",
        () => adjustEditor(ctx, item),
        detail ? "primary" : "",
      ),
    );
    if (item.made) controls.append(productionLink(item));
    else if (ctx.features.purchasing)
      controls.append(action("Reorder", () => ctx.reorder(item.id)));
    if (detail)
      controls.append(action("Edit item", () => itemEditor(ctx, item)));
  }
  if (detail || item.archived)
    controls.append(
      action(
        item.archived ? "Restore" : "Archive",
        () => archiveItem(ctx, item),
        "quiet",
      ),
    );
  return controls;
}

function stockList(host, ctx) {
  const { state } = ctx;
  const { purchasing } = ctx.features;
  const toolbar = node("div", "", "ui-directory-toolbar stock-toolbar");
  const search = node("input", "", "ui-control"),
    searchLabel = node("label", "", "ui-toolbar-search"),
    count = node("span", "", "ui-toolbar-count"),
    results = node("div"),
    controls = node("div", "", "stock-filters");
  search.type = "search";
  search.placeholder = purchasing
    ? "Name, SKU, location or vendor"
    : "Name, SKU or location";
  search.setAttribute("aria-label", "Search stock");
  search.value = filters.search;
  searchLabel.append(search);
  count.setAttribute("role", "status");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Filter stock");
  const active = state.items.filter((item) => !item.archived);
  const views = {
    "All stock": active,
    "Low stock": active.filter(low),
    ...(purchasing && {
      "On order": active.filter((item) => item.onOrder > 0),
    }),
    ...(active.some((item) => item.made) && {
      "To make": active.filter((item) => item.needsReorder),
      "In production": active.filter((item) => item.inProduction > 0),
    }),
    Archived: state.items.filter((item) => item.archived),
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
  toolbar.append(
    button("Add item", () => itemEditor(ctx), { variant: "primary" }),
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
    const terms = filters.search.trim().toLowerCase().split(/\s+/);
    const rows = views[filters.view]
      .filter((item) => {
        const text = [
          item.name,
          item.sku,
          item.location,
          purchasing ? vendorName(state, item) : "",
          item.notes,
        ]
          .join(" ")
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
            "Add an item here or open Inventory from a project part or Workshop product.",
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
    const production = rows.some((item) => item.made || item.inProduction > 0);
    const listing = table(
      "Stock items",
      [
        "Item",
        "Location",
        ...(purchasing ? ["Vendor"] : []),
        "On hand",
        ...(purchasing ? ["On order"] : []),
        ...(production
          ? ["In production", "Projected", "Reorder point"]
          : ["Minimum"]),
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
      if (low(item)) title.append(node("span", "Low stock", "stock-low"));
      if (item.needsReorder)
        title.append(
          node("span", "Make " + amount(item.reorderQty, item.unit)),
        );
      listing.append(
        title,
        item.location || "—",
        ...(purchasing ? [vendorName(state, item) || "—"] : []),
        node("strong", amount(item.onHand, item.unit)),
        ...(purchasing ? [amount(item.onOrder, item.unit)] : []),
        ...(production
          ? [
              item.made || item.inProduction > 0
                ? amount(item.inProduction, item.unit)
                : "—",
              amount(item.projected, item.unit),
            ]
          : []),
        amount(item.minStock, item.unit),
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

function history(ctx, item) {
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
    ["When", "Change", "Balance", "Reason", "By"],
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
    listing.append(
      when.format(new Date(entry.at)),
      (entry.delta > 0 ? "+" : "") + amount(entry.delta, item.unit),
      amount(entry.balance, item.unit),
      reason,
      entry.by || "—",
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
  if (ctx.features.purchasing)
    fact("On order", amount(item.onOrder, item.unit));
  if (item.made || item.inProduction > 0) {
    fact("In production", amount(item.inProduction, item.unit));
    fact("Committed demand", amount(item.committed ?? 0, item.unit));
    fact("Projected", amount(item.projected, item.unit));
    fact("Reorder point", amount(item.minStock, item.unit));
    fact(
      "Reorder quantity",
      item.reorderQty ? amount(item.reorderQty, item.unit) : "Off",
    );
  } else fact("Minimum stock", amount(item.minStock, item.unit));
  fact("Location", item.location);
  fact("SKU", item.sku);
  if (ctx.features.purchasing) {
    fact("Preferred vendor", vendorName(ctx.state, item));
    fact("Unit price", item.unitCents == null ? "" : usd(item.unitCents));
  }
  panel.append(heading, fields);
  if (item.made && !item.archived) {
    if (item.needsReorder)
      panel.append(
        node(
          "p",
          "Suggested work order · " + amount(item.reorderQty, item.unit),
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
    else if (low(item))
      panel.append(
        node("p", "Projected stock covers the reorder point.", "muted"),
      );
  }
  if (item.notes) panel.append(node("p", item.notes, "stock-notes"));
  const links = node("div", "", "stock-actions");
  const productId = stockProduct(item, ctx.state.stockAliases);
  if (productId) {
    const product = node("a", "Open Workshop product");
    product.href =
      "/workshop.html?" + new URLSearchParams({ product: productId });
    links.append(product);
  }
  if (item.projectId && item.itemId && (!item.made || item.archived)) {
    const project = node("a", "Open project part");
    project.href =
      "/project.html?" +
      new URLSearchParams({ project: item.projectId, item: item.itemId });
    links.append(project);
  }
  if (ctx.state.stockAliases) {
    for (const other of ctx.state.items) {
      if (
        other === item ||
        other.archived ||
        !sameStockSource(other, item, ctx.state.stockAliases)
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
  const orders = ctx.features.purchasing && relatedOrders(ctx, item);
  if (orders) host.append(node("h3", "Purchase orders"), orders);
  host.append(node("h3", "Stock history"), history(ctx, item));
}

export function renderStock(host, ctx, { stockId, source } = {}) {
  if (stockId) itemDetail(host, ctx, stockId);
  else stockList(host, ctx);
  if (source) itemEditor(ctx, null, source);
}
