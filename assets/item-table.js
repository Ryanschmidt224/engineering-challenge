import { canAssignOwner, ownerControl, ownerPart } from "./item-owners.js";
import { itemPhoto, openOrdersLink, partPreview } from "./item-view.js";
import { contextMenu } from "./context-menu.js";
import { itemIcon } from "./item-icon.js";
import { partHref, placementHref } from "./part-links.js";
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
  if (!row.item.uses.length) return el("span", "No assembly", "muted");
  const panel = el("details"),
    summary = el("summary");
  summary.append(el("span", row.where));
  summary.title = row.where + " · Show assembly requirements and revisions";
  panel.open = ctx.expanded;
  panel.append(summary);
  for (const use of row.item.uses) {
    const entry = el("div", "", "item-location");
    const target =
      use.development ||
      (use.parentPartId
        ? partHref({ partId: use.parentPartId }, { directory: location.search })
        : placementHref(use));
    entry.append(link(ctx.projectName(use), target));
    const qty = use.effectiveQuantity ?? use.quantity;
    const info = use.development
      ? []
      : ["Rev " + revisionLetter(use.revision_level || 1)];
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
  if (ctx.readOnly) return null;
  const project =
    ctx.canAdd(item) && (!catalogOnly(item) || workshopListed(item));
  const canOrganize = ctx.views.available(item);
  if (!project && !item.membershipRevision && !canOrganize) return null;
  const add = el("button", "", "item-add");
  add.type = "button";
  add.title =
    item.membershipRevision || canOrganize ? "Add to" : "Add to assembly";
  add.setAttribute("aria-label", add.title);
  add.append(itemIcon("add"));
  if (!item.membershipRevision && !canOrganize) {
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
        label: "Add to assembly",
        run: () => openDialog(ctx.add),
      });
    if (item.membershipRevision)
      actions.push({
        label: workshopListed(item) ? "Edit catalog listing" : "Add to catalog",
        run: () => openDialog(ctx.membership, true),
      });
    if (canOrganize)
      actions.push({
        label: "Organize",
        run: () => ctx.views.organize([item]),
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
  const tile = ctx.view.tiles;
  const card = el(tile ? "article" : "tr");
  if (item.development && !item.development.draft)
    card.dataset.released = "true";
  const cells = new Map();
  for (const [key] of columns) {
    const cell = tile ? el("div") : card.insertCell();
    cell.dataset.field = key;
    cells.set(key, cell);
    if (key === "collections") {
      const text =
        row.collections === null ? "Unavailable" : row.collections || "None";
      if (
        item.development ||
        ctx.readOnly ||
        ctx.bulk.active ||
        !ctx.views.available(item)
      )
        cell.textContent = text;
      else {
        const edit = el("button", text, "item-collections");
        edit.type = "button";
        edit.setAttribute(
          "aria-label",
          "Edit collections for " + ownerPart(item) + " · " + text,
        );
        edit.onclick = () => ctx.views.organize([item]);
        cell.append(edit);
      }
    } else if (key === "owner" || key === "mfg") {
      if (!ctx.readOnly && canAssignOwner(item) && ctx.people.length) {
        cell.append(ownerControl(item, ctx, key));
      } else {
        cell.textContent = row[key] || "—";
        if (!row[key]) cell.className = "muted";
        if (item[key]?.archived)
          cell.append(el("span", " (archived)", "muted"));
      }
    } else if (["available", "committed", "producing"].includes(key))
      cell.textContent = row[key + "Label"];
    else if (["manufacturer", "mpn", "bin", "material"].includes(key))
      cell.textContent = row[key] || "—";
  }
  const number = cells.get("number"),
    name = cells.get("name"),
    type = cells.get("type"),
    rev = cells.get("revision"),
    qty = cells.get("qty"),
    where = cells.get("where");
  const href = item.development?.href || ctx.href(item);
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
    if (ctx.views.common(item))
      name.append(el("div", "Common stock", "item-product muted"));
    if (item.productId) {
      const info = el("div", "", "item-product muted");
      const label = workshopListed(item) ? "Catalog" : "Not in catalog";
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
        row.type === "Assembly"
          ? "assembly"
          : item.is_tool
            ? "tool"
            : item.kind,
      ),
      row.type,
    );
    type.append(label);
  }
  if (rev) {
    rev.textContent = row.revisionLabel;
    if (product) rev.title = "Catalog product revision";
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
  if (ctx.features.production) {
    const orders = cells.get("openOrders");
    if (orders)
      orders.append(
        row.openOrders
          ? openOrdersLink(row, true)
          : String(row.openOrders ?? "—"),
      );
    else if (row.openOrders) {
      const info = el("div", "", "item-product");
      info.append(openOrdersLink(row));
      (name || number).append(info);
    }
  }
  const dev = item.development;
  if (
    dev?.draft &&
    ctx.developmentPage &&
    number &&
    row.number.endsWith("-Dev")
  ) {
    const identifier = number.querySelector("a");
    identifier.setAttribute("aria-label", row.number);
    identifier.replaceChildren(
      row.number.slice(0, -4),
      el("span", "-Dev", "part-dev-mark"),
    );
  } else if (dev?.draft) {
    const tag = el("a", "Dev", "part-dev-mark");
    tag.href = href;
    tag.title = "In development · " + dev.space;
    tag.setAttribute("aria-label", tag.title);
    tag.prepend(itemIcon("development"));
    (rev || number || name).append(tag);
  }
  const add = ctx.bulk.active ? null : dev ? dev.actions : addButton(item, ctx);
  const box = ctx.bulk.checkbox?.(item, ownerPart(item));
  const thumb = ctx.view.thumbnails && itemPhoto(item);
  const nameLink = name?.querySelector("a");
  const numberLink = number?.querySelector("a");
  if (dev?.open) {
    for (const target of [
      nameLink,
      numberLink,
      card.querySelector("a.part-dev-mark"),
    ]) {
      if (target)
        target.onclick = (e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          dev.open();
        };
    }
  }
  if (where) where.append(locations(row, ctx));
  if (tile) {
    // Use the very same owner controls, placement links and bulk checkboxes.
    // The user's chosen columns also determine the fields on each tile.
    card.className = "ui-project-card";
    const title = el("div", "", "item-tile-title"),
      identity = el("div");
    if (name) identity.append(name);
    if (number) identity.append(number);
    if (box) title.append(box);
    title.append(identity);
    if (add) title.append(add);
    if (thumb) card.append(thumb);
    card.append(title);
    const metadata = el("dl");
    for (const [key, label] of columns) {
      if (key === "name" || key === "number") continue;
      const value = el("dd");
      value.append(cells.get(key));
      metadata.append(el("dt", label), value);
    }
    if (metadata.childElementCount) card.append(metadata);
  } else {
    function wrap(cell, style, before, after) {
      const group = el("div", "", style);
      const content = el("div");
      content.append(...cell.childNodes);
      if (before) group.append(before);
      group.append(content);
      if (after) group.append(after);
      cell.append(group);
    }
    if (thumb) wrap(name || number, "project-catalog-project", thumb);
    if (box) wrap(card.cells[0], "item-choice", box);
    if (add) wrap(where || card.lastElementChild, "item-usage", null, add);
  }
  const id = item.partId
    ? "part:" + item.partId
    : product
      ? "product:" + item.productId
      : item.projectId + "/" + item.itemId;
  card.dataset.catalogId = id;
  ctx.view.register(id, {
    card,
    link: nameLink,
    number: numberLink,
    open: dev?.open || (() => location.assign(href)),
    preview: () => partPreview(row, ctx),
  });
  return card;
}

export function createItemTable(
  head,
  body,
  { onSort, column, descending, columns, sizing, tiles },
) {
  let active =
    column === null
      ? null
      : columns.some(([key]) => key === column)
        ? column
        : columns[0][0];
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
    const { view } = ctx;
    view.start();
    const table = body.closest("table");
    table.hidden = view.tiles;
    tiles.hidden = !view.tiles;
    const content = view.tiles ? tiles : body;
    body.replaceChildren();
    tiles.replaceChildren();
    const groups = view.grouped
      ? Map.groupBy(rows, (row) => row.type)
      : new Map([["", rows]]);
    const names = [...groups.keys()];
    if (active !== "type") names.sort((a, b) => a.localeCompare(b));
    // Page the visible rows, keeping each heading and its full count intact
    // when a group spans multiple pages. Folding a group frees those slots.
    let remaining = ctx.pageSize;
    for (const name of names) {
      const members = groups.get(name);
      if (name) {
        const heading = el(view.tiles ? "div" : "th");
        if (view.tiles) content.append(heading);
        else {
          heading.colSpan = columns.length;
          body.insertRow().append(heading);
        }
        heading.append(
          view.group(
            name,
            name +
              " · " +
              members.length +
              (members.length === 1 ? " part" : " parts"),
          ),
        );
      }
      if (view.collapsed.has(name)) continue;
      const slice = members.slice(0, remaining);
      content.append(...slice.map((row) => renderRow(row, ctx, columns)));
      remaining -= slice.length;
      if (
        slice.length < members.length ||
        (!remaining && names.at(-1) !== name)
      ) {
        const more = el("button", "Show more parts", "ui-button");
        more.type = "button";
        const container = view.tiles
          ? el("div")
          : body.insertRow().insertCell();
        if (view.tiles) content.append(container);
        else container.colSpan = columns.length;
        container.append(more);
        more.onclick = () => {
          ctx.showMore(ctx.pageSize + 100);
          content
            .querySelectorAll("[data-catalog-id]")
            [ctx.pageSize]?.querySelector("input, a, button, select")
            ?.focus();
        };
        break;
      }
    }
    view.finish();
  };
}
