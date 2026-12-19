import { itemIcon } from "./item-icon.js";
import { itemColumns, sortDirectory } from "./item-directory.js";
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
  summary.title = "Show project quantities and revisions";
  panel.open = ctx.expanded;
  panel.append(summary);
  for (const use of row.item.uses) {
    const entry = el("div", "", "item-location");
    entry.append(link(ctx.projectName(use), ctx.href(use)));
    const qty = use.effectiveQuantity ?? use.quantity;
    const info = ["Rev " + revisionLetter(use.revision_level || 1)];
    if (!["document", "code"].includes(row.item.kind)) {
      const total = Number(qty.toPrecision(12)) + " " + use.unit;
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
function renderRow(row, ctx) {
  const { item } = row;
  const tr = el("tr");
  const number = tr.insertCell(),
    name = tr.insertCell(),
    type = tr.insertCell(),
    rev = tr.insertCell(),
    qty = tr.insertCell(),
    where = tr.insertCell();
  const href = ctx.href(item);
  number.append(link(row.number, href));
  const title = link(row.name, href);
  if (item.short_name && item.short_name !== row.name)
    title.title = item.short_name;
  name.append(title);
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
  rev.textContent = revisionLetter(row.revision);
  qty.textContent = row.quantity;
  if (!["code", "document"].includes(item.kind))
    qty.title = !row.uses.length
      ? "No project quantity"
      : "Required quantity, including parent assemblies";
  const usage = el("div", "", "item-usage");
  usage.append(locations(row, ctx));
  if (ctx.add) {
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

export function createItemTable(head, body, { onSort, column, descending }) {
  let active = itemColumns.some(([key]) => key === column) ? column : null;
  let reverse = !!descending;
  const headers = new Map();
  head.replaceChildren();
  for (const [key, label] of itemColumns) {
    const th = el("th"),
      button = el("button", label);
    th.scope = "col";
    button.type = "button";
    if (key === "qty")
      button.title =
        "Total required in the selected projects, including parent assemblies";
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
      body.append(...slice.map((row) => renderRow(row, ctx)));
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
      cell.colSpan = itemColumns.length;
      cell.append(button);
    }
    more(0);
  };
}
