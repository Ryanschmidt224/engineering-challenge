import { catalogView } from "./catalog-view.js";
import { loadDirectoryLayout } from "./directory-layout.js";
import { directoryColumns } from "./directory-columns.js";
import { orderFields } from "./order-fields.js";
import { itemPhoto } from "./item-view.js";
import { requestResult } from "./request-result.js";
import { node } from "./workshop-ui.js";

const { button } = window.BSUI;
const compare = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
}).compare;
const layouts = new Map();

// One read per active directory, including sections reopened after a save.
// Customer and internal orders have the same fields and share a layout.
export function orderLayout(key) {
  if (!layouts.has(key)) layouts.set(key, loadDirectoryLayout(key));
  return layouts.get(key);
}

// Stock and order reads are deliberately light. Join to the Parts catalog
// only when photos have been turned on and a row actually links to a part.
function partPhotos() {
  let lookup;
  return (partId, name, large = false) => {
    if (!partId) return null;
    lookup ??= requestResult("/api/project-engine/library", {
      cache: "no-store",
    })
      .then(({ items }) => new Map(items.map((item) => [item.partId, item])))
      .catch(() => new Map());
    const image = itemPhoto({ name: name || "" }, large);
    lookup.then((parts) => {
      const part = parts.get(partId);
      if (part && image.isConnected) image.replaceWith(itemPhoto(part, large));
    });
    return image;
  };
}

// Fulfillment, receipts and cancellations still require an individual review.
// Select just the visible rows for a handoff or a list of reference numbers.
function orderSelection(toolbar, bar, render) {
  const selected = new Set();
  const toggle = button(
    "Bulk Select",
    () => {
      selected.clear();
      bar.hidden = !bar.hidden;
      toggle.setAttribute("aria-pressed", String(!bar.hidden));
      toggle.textContent = bar.hidden ? "Bulk Select" : "Done";
      render();
    },
    { small: true },
  );
  const all = node("input"),
    label = node("label"),
    count = node("span", "", "bulk-count");
  all.type = "checkbox";
  label.append(all, "Select all filtered");
  count.setAttribute("role", "status");
  const copy = button(
    "Copy references",
    async () => {
      const text = [...choices]
        .filter(([key]) => selected.has(key))
        .map(([, item]) => item.number)
        .join("\n");
      try {
        await navigator.clipboard.writeText(text);
        count.textContent = "References copied";
      } catch {
        count.textContent = "Clipboard unavailable";
      }
    },
    { small: true },
  );
  const choices = new Map();
  const sync = () => {
    for (const id of selected) if (!choices.has(id)) selected.delete(id);
    count.textContent = selected.size + " selected";
    copy.disabled = !selected.size;
    all.checked = !!choices.size && selected.size === choices.size;
    all.indeterminate = !!selected.size && !all.checked;
  };
  all.onchange = () => {
    for (const [id, { check }] of choices) {
      check.checked = all.checked;
      if (all.checked) selected.add(id);
      else selected.delete(id);
    }
    sync();
  };
  toolbar.append(toggle);
  bar.hidden = true;
  bar.append(label, count, copy);
  return {
    start() {
      choices.clear();
    },
    add(id, number, cell) {
      if (bar.hidden) return;
      const check = node("input", "", "bulk-pick");
      check.type = "checkbox";
      check.checked = selected.has(id);
      check.setAttribute("aria-label", "Select " + number);
      choices.set(id, { check, number });
      check.onchange = () => {
        if (check.checked) selected.add(id);
        else selected.delete(id);
        sync();
      };
      cell.prepend(check);
    },
    sync,
  };
}

// Each adapter supplies the native row (summary, link or job button), raw
// sortable values and cell content. A redraw never runs a business action.
export async function orderDirectory({
  directory,
  title,
  toolbar,
  list,
  render,
  team,
  internal,
  photos = false,
  label,
  bulk = true,
}) {
  toolbar.classList.add("ui-directory-toolbar");
  const account = await orderLayout(directory);
  if (!list.isConnected || !toolbar.isConnected) return;
  const saved = {
    preview: false,
    thumbnails: false,
    view: "details",
    ...account.initial,
  };
  const definitions = orderFields[directory].map((field) =>
    internal && field[0] === "name"
      ? ["name", "Requested by", field[2]]
      : field,
  );
  const availableField = (key) => team || !["assigned", "buyer"].includes(key);
  const table = node("table");
  const head = table.createTHead().insertRow();
  const grid = node(label ? "ul" : "div", "", "order-rows");
  if (label) grid.setAttribute("aria-label", label);
  const bar = node("div", "", "bulk-owners");
  const photo = partPhotos();
  const section = node("div", "", "order-section");
  list.before(section);
  const view = catalogView({
    label: title + " view",
    storageKey: "bs-" + directory + "-view",
    groupLabel: "Group by status",
    previewLabel: title + " preview",
    list,
    saved,
    remember,
    render,
    photos,
  });
  view.restore(saved);
  const defaults = definitions
    .filter(([, , , enabled]) => enabled !== false)
    .map(([key]) => key);
  const columns = directoryColumns({
    list,
    table,
    definitions,
    availableField,
    defaults,
    identity: ["number"],
    panelId: directory + "-columns-panel",
    saved: saved.columns,
    render,
    remember,
    metrics: {
      fitViewport: directory === "work-orders",
      grid,
      widths: Object.fromEntries(
        definitions.map(([key, , width]) => [key, width]),
      ),
      cellWidth: (cell, key, pen) =>
        pen.measureText(cell.textContent).width + 42,
    },
  });
  function remember() {
    account.remember(
      { ...view.layout(), columns: columns.settings() },
      columns.customColumns,
    );
  }
  toolbar.append(columns.toggle);
  const selection = bulk ? orderSelection(toolbar, bar, render) : null;
  toolbar.append(view.controls);
  list.classList.add("project-catalog-list", "order-directory");
  section.append(account.notice, columns.panel);
  if (bulk) section.append(bar);
  section.append(view.shell);
  let sort, direction;
  function headers(fields) {
    head.replaceChildren();
    for (const [key, name] of fields) {
      const th = node("th");
      th.dataset.field = key;
      th.scope = "col";
      const control = button(
        "",
        () => {
          const index = th.cellIndex;
          direction = sort === key ? -direction : 1;
          sort = key;
          render();
          head.cells[index]?.querySelector("button").focus();
        },
        { variant: "quiet" },
      );
      control.append(node("span", name));
      if (sort === key)
        th.setAttribute(
          "aria-sort",
          direction === 1 ? "ascending" : "descending",
        );
      th.append(control);
      head.append(th);
    }
  }
  function preview(row) {
    const details = node("div", "", "project-preview-details"),
      dl = node("dl");
    const heading = node("h2");
    heading.append(row.number?.cloneNode(true) ?? row.values.number);
    details.append(heading, dl);
    for (const [key, name] of definitions) {
      if (!availableField(key) || key === "number" || key === "receipt")
        continue;
      const value = row.cells[key]?.querySelector?.("input,select")
        ? row.values[key]
        : (row.cells[key]?.textContent ?? row.cells[key]);
      if (value == null || value === "") continue;
      const detail = node("dd");
      detail.append(
        row.cells[key] instanceof HTMLAnchorElement
          ? row.cells[key].cloneNode(true)
          : value,
      );
      dl.append(node("dt", name), detail);
    }
    const image =
      photos && view.thumbnails && photo(row.partId, row.partName, true);
    return image ? [image, details] : [details];
  }
  return (rows, empty) => {
    const fields = columns.selected();
    const revisionShown = fields.some(([key]) => key === "revision");
    view.start();
    grid.replaceChildren();
    selection?.start();
    if (!rows.length) list.replaceChildren(empty);
    else {
      if (sort)
        rows = rows.slice().sort((a, b) => {
          const x = a.values[sort],
            y = b.values[sort];
          return (
            direction *
            (typeof x === "number" && typeof y === "number"
              ? x - y
              : compare(x ?? "", y ?? ""))
          );
        });
      list.replaceChildren(table, grid);
      headers(fields);
      table.hidden = view.tiles;
      for (const [status, group] of Map.groupBy(rows, (row) =>
        view.grouped ? row.values.status : "",
      )) {
        if (status) {
          const fold = view.group(status, status + " · " + group.length);
          if (label) {
            const li = node("li");
            li.append(fold);
            grid.append(li);
          } else grid.append(fold);
          if (view.collapsed.has(status)) continue;
        }
        for (const row of group) {
          const { card, line = card, link, id, cells, values } = row;
          line.classList.add("order-fields");
          card.classList.add("ui-project-card");
          line.replaceChildren();
          for (const [key, name] of fields) {
            const cell = node("span");
            cell.dataset.field = key;
            cell.dataset.caption = name;
            if (key === "number") {
              selection?.add(id, values.number, cell);
              if (photos && view.thumbnails) {
                const image = photo(row.partId, row.partName);
                if (image) cell.append(image);
              }
            }
            cell.append(cells[key] ?? "—");
            if (key === "part" && values.revision && !revisionShown)
              cell.append(node("small", " " + values.revision));
            line.append(cell);
          }
          grid.append(card);
          view.register(id, {
            card,
            link,
            number: row.number,
            open: () => link.click(),
            preview: () => preview(row),
          });
        }
      }
      if (!view.tiles) columns.attach(head, fields);
    }
    columns.update(view.tiles, !!rows.length);
    selection?.sync();
    view.finish();
  };
}
