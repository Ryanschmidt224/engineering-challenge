import { canAssignOwner, ownerControl, ownerPart } from "./item-owners.js";
import { contextMenu } from "./context-menu.js";
import { itemIcon } from "./item-icon.js";
import { placementHref } from "./part-links.js";
import {
  catalogOnly,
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
    entry.append(link(ctx.projectName(use), placementHref(use)));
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

function addButton(item, ctx) {
  const project = ctx.add && (!catalogOnly(item) || workshopListed(item));
  if (!project && !item.membershipRevision) return null;
  const add = el("button", "", "item-add");
  add.type = "button";
  add.title = item.membershipRevision ? "Add to" : "Add to project";
  add.setAttribute("aria-label", add.title);
  add.append(itemIcon("add"));
  // Software, documents and other project-only rows keep the one-click action.
  if (!item.membershipRevision) {
    add.onclick = () => ctx.add(item);
    return add;
  }
  add.setAttribute("aria-haspopup", "menu");
  add.setAttribute("aria-expanded", "false");
  let closeMenu = null;
  // Return keyboard focus to this row when a destination dialog is cancelled.
  function openDialog(action, ...args) {
    add.focus({ preventScroll: true });
    action(item, ...args);
  }
  add.onclick = () => {
    if (closeMenu) return closeMenu();
    const actions = [];
    if (project)
      actions.push({
        label: "Add to project",
        run: () => openDialog(ctx.add),
      });
    actions.push({
      label: workshopListed(item) ? "Edit Workshop listing" : "Add to Workshop",
      run: () => openDialog(ctx.membership, true),
    });
    add.setAttribute("aria-expanded", "true");
    closeMenu = contextMenu(add, null, actions, {
      label: "Add to",
      alignEnd: true,
      onClose() {
        closeMenu = null;
        add.setAttribute("aria-expanded", "false");
      },
    });
  };
  add.onkeydown = (event) => {
    if (event.key === "ArrowDown" && !closeMenu) {
      event.preventDefault();
      add.click();
    }
  };
  return add;
}

function renderRow(row, ctx, columns) {
  const { item } = row;
  const tr = el("tr");
  const cells = new Map();
  for (const [key] of columns) {
    const cell = tr.insertCell();
    cell.dataset.field = key;
    cells.set(key, cell);
    if (key === "owner" || key === "mfg") {
      if (canAssignOwner(item) && ctx.people.length) {
        const select = ownerControl(row, ctx, key);
        select.disabled = ctx.bulk.active;
        cell.append(select);
      } else {
        cell.textContent = row[key] || "—";
        if (!row[key]) cell.className = "muted";
        if (item[key]?.archived)
          cell.append(el("span", " (archived)", "muted"));
      }
    } else if (["available", "committed", "producing"].includes(key))
      cell.textContent = row[key + "Label"];
    else if (["manufacturer", "mpn", "bin"].includes(key))
      cell.textContent = row[key] || "—";
  }
  const number = cells.get("number"),
    name = cells.get("name"),
    type = cells.get("type"),
    rev = cells.get("revision"),
    qty = cells.get("qty"),
    where = cells.get("where");
  const href = ctx.href(item);
  const product = catalogOnly(item);
  if (number) {
    if (!product) number.append(link(row.number, href));
    else if (item.mpn) number.append(link("MPN " + item.mpn, href));
    else if (name) number.append(el("span", "Unassigned", "muted"));
    else number.append(link(row.name, href));
  }
  if (name) {
    const title = link(row.name, href);
    if (item.short_name && item.short_name !== row.name)
      title.title = item.short_name;
    name.append(title);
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
  }
  if (type) {
    const label = el("span", "", "item-type");
    label.append(
      itemIcon(
        item.is_assembly ? "assembly" : item.is_tool ? "tool" : item.kind,
      ),
      row.type,
    );
    type.append(label);
  }
  if (rev) {
    rev.textContent = row.revisionLabel;
    if (product) rev.title = "Workshop product revision";
    else if (item.release) {
      const approved = link(
        "Released " + revisionLetter(item.release.level),
        href + "&release=" + encodeURIComponent(item.release.releaseId),
      );
      approved.title = "View the released design";
      rev.replaceChildren(
        approved,
        el("div", "Draft " + revisionLetter(row.revision), "muted"),
      );
    }
  }
  if (qty) {
    qty.textContent = row.quantity;
    if (!["code", "document"].includes(item.kind))
      qty.title = item.stock?.length
        ? "On hand in inventory"
        : "Inventory not tracked";
  }
  // Use the existing first visible field so saved widths, resizing and the
  // mobile pinned column apply exactly as they do outside selection mode.
  if (ctx.bulk.active) {
    const box = ctx.bulk.checkbox(item, ownerPart(item));
    if (box) {
      const cell = tr.cells[0];
      const choice = el("div", "", "item-choice");
      const content = el("div");
      content.append(...cell.childNodes);
      choice.append(box, content);
      cell.append(choice);
    }
  }
  const add = ctx.bulk.active ? null : addButton(item, ctx);
  if (where || add) {
    const host = where || tr.lastElementChild;
    const usage = el("div", "", "item-usage");
    if (where) usage.append(locations(row, ctx));
    else {
      const content = el("div");
      content.append(...host.childNodes);
      usage.append(content);
    }
    if (add) usage.append(add);
    host.append(usage);
  }
  return tr;
}

export function createItemTable(
  head,
  body,
  { onSort, column, descending, columns, sizing },
) {
  let active = columns.some(([key]) => key === column) ? column : columns[0][0];
  let reverse = active === column && !!descending;
  const headers = new Map();
  head.replaceChildren();
  for (const [key, label] of columns) {
    const th = el("th"),
      button = el("button", label);
    th.scope = "col";
    th.dataset.field = key;
    th.setAttribute("aria-label", label);
    button.type = "button";
    button.replaceChildren(el("span", label));
    if (key === "committed")
      button.title =
        "Manual commitments plus unfulfilled customer and internal orders";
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
  sizing.setup(columns);
  return (rows, ctx) => {
    for (const [key, th] of headers) {
      if (key === active)
        th.setAttribute("aria-sort", reverse ? "descending" : "ascending");
      else th.removeAttribute("aria-sort");
    }
    if (active) sortDirectory(rows, active, reverse);
    body.replaceChildren();
    function more(start) {
      const slice = rows.slice(start, start + (start ? 100 : ctx.pageSize));
      body.append(...slice.map((row) => renderRow(row, ctx, columns)));
      const next = start + slice.length;
      if (next >= rows.length) return;
      const row = body.insertRow(),
        cell = row.insertCell(),
        button = el("button", "Show more items", "ui-button");
      button.type = "button";
      button.onclick = () => {
        row.remove();
        more(next);
        body.rows[next].querySelector("input, a, button, select")?.focus();
      };
      cell.colSpan = columns.length;
      cell.append(button);
    }
    more(0);
  };
}
