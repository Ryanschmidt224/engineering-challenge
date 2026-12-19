import { itemIcon } from "./item-icon.js";
import {
  catalogOnly,
  itemColumns,
  sortDirectory,
  workshopListed,
} from "./item-directory.js";
import { revisionLetter } from "./project-presentation.js";

const el = (tag, text = "", className = "") => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
};
function link(text, href) {
  const a = el("a", text);
  a.href = href;
  return a;
}

function locations(row, ctx) {
  if (!row.item.uses.length) return el("span", "No project", "muted");
  const panel = el("details"),
    summary = el("summary", row.where);
  summary.title = "Show project requirements and revisions";
  panel.open = ctx.expanded;
  panel.append(summary);
  for (const use of row.item.uses) {
    const entry = el("div", "", "item-location");
    entry.append(link(ctx.projectName(use), ctx.href(use)));
    const qty = use.effectiveQuantity ?? use.quantity;
    const info = ["Rev " + revisionLetter(use.revision_level || 1)];
    if (!["document", "code"].includes(row.item.kind)) {
      const total = "Requires " + Number(qty.toPrecision(12)) + " " + use.unit;
      info.unshift(
        qty === use.quantity
          ? total
          : total + " (" + use.quantity + " per parent)",
      );
    }
    entry.append(el("span", info.join(" · "), "muted"));
    panel.append(entry);
  }
  return panel;
}
function renderRow(row, ctx, inventoryVisible) {
  const { item } = row;
  const tr = el("tr");
  const number = tr.insertCell(),
    name = tr.insertCell(),
    type = tr.insertCell(),
    rev = tr.insertCell(),
    qty = inventoryVisible ? tr.insertCell() : null,
    where = tr.insertCell();
  const href = ctx.href(item);
  const product = catalogOnly(item);
  if (!product) number.append(link(row.number, href));
  else if (item.mpn) number.append(link("MPN " + item.mpn, href));
  else number.append(el("span", "Unassigned", "muted"));
  const title = link(row.name, href);
  if (item.short_name && item.short_name !== row.name)
    title.title = item.short_name;
  const identity = el("div", "", "item-title");
  identity.append(title);
  if (item.membershipRevision) {
    const manage = el("button", "", "item-add item-membership");
    manage.type = "button";
    manage.title = workshopListed(item)
      ? "Edit Workshop listing"
      : "Add to Workshop";
    manage.setAttribute("aria-label", manage.title);
    manage.append(itemIcon("workshop"));
    manage.onclick = () => ctx.membership(item);
    identity.append(manage);
  }
  name.append(identity);
  if (item.productId) {
    const info = el("div", "", "item-product muted");
    const label = workshopListed(item) ? "Workshop" : "Not in Workshop";
    if (product) info.append(label);
    else info.append(link(label, ctx.workshop(item)));
    if (item.manufacturer) info.append(" · " + item.manufacturer);
    if (!product && item.mpn) info.append(" · MPN " + item.mpn);
    name.append(info);
  }
  if (item.archived || item.numberConflict) {
    const flags = [
      item.archived && "Archived original",
      item.numberConflict && "Duplicate number",
      item.sourceProjectName,
    ].filter(Boolean);
    name.append(
      el(
        "div",
        flags.join(" · "),
        item.numberConflict ? "item-number-warning" : "muted",
      ),
    );
  }
  const label = el("span", "", "item-type");
  label.append(
    itemIcon(item.is_assembly ? "assembly" : item.is_tool ? "tool" : item.kind),
    row.type,
  );
  type.append(label);
  rev.textContent = product ? row.revision : revisionLetter(row.revision);
  if (product) rev.title = "Workshop product revision";
  if (qty) {
    qty.textContent = row.quantity;
    if (!["code", "document"].includes(item.kind))
      qty.title = item.stock?.length
        ? "On hand in inventory"
        : "Inventory not tracked";
  }
  const usage = el("div", "", "item-usage");
  usage.append(locations(row, ctx));
  if (ctx.add && (!product || workshopListed(item))) {
    const add = el("button", "", "item-add");
    add.type = "button";
    add.title = "Add to project";
    add.setAttribute("aria-label", add.title);
    add.append(itemIcon("add"));
    add.onclick = () => ctx.add(item);
    usage.append(add);
  }
  where.append(usage);
  return tr;
}

export function createItemTable(
  head,
  body,
  { onSort, column, descending, inventoryVisible = true },
) {
  const columns = itemColumns.filter(
    ([key]) => inventoryVisible || key !== "qty",
  );
  let active = columns.some(([key]) => key === column) ? column : "number";
  let reverse = active === column && !!descending;
  const headers = new Map();
  head.replaceChildren();
  for (const [key, label] of columns) {
    const th = el("th"),
      button = el("button", label);
    th.scope = "col";
    button.type = "button";
    if (key === "qty") button.title = "Quantity on hand in inventory";
    button.onclick = () => {
      reverse = key === active ? !reverse : false;
      active = key;
      onSort(active, reverse);
    };
    th.append(button);
    headers.set(key, th);
    head.append(th);
  }
  return (rows, ctx) => {
    for (const [key, th] of headers) {
      if (key === active)
        th.setAttribute("aria-sort", reverse ? "descending" : "ascending");
      else th.removeAttribute("aria-sort");
    }
    if (active) sortDirectory(rows, active, reverse);
    body.replaceChildren();
    function more(start) {
      const slice = rows.slice(start, start + 100);
      body.append(...slice.map((row) => renderRow(row, ctx, inventoryVisible)));
      const next = start + slice.length;
      if (next >= rows.length) return;
      const row = body.insertRow(),
        cell = row.insertCell(),
        button = el("button", "Show more items", "ui-button");
      button.type = "button";
      button.onclick = () => {
        row.remove();
        more(next);
        body.rows[next].querySelector("a").focus();
      };
      cell.colSpan = columns.length;
      cell.append(button);
    }
    more(0);
  };
}
