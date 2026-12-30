import { canInventory } from "../inventory-access.js";
import { materialPosition, units, scale } from "../work-order-stock.js";
import {
  componentFields,
  componentLabel,
  traceLabel,
} from "./assembly-fields.js";
import { sameStockSource } from "../inventory-client.js";
import { featureVisibility } from "../feature-visibility.js";
import { stockLocations } from "../stock-locations.js";
import { node } from "../workshop-ui.js";
import { action, edit, field, labeled, select } from "./controls.js";

const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const amount = (qty, unit) => format.format(qty) + " " + unit;
const round = (n) => units(n) / scale;
const title = (item) => [item.sku, item.name].filter(Boolean).join(" · ");
const commands = {
  require: "Save requirement",
  reserve: "Reserve stock",
  release: "Release stock",
  consume: "Consume stock",
};
const events = {
  require: "Required",
  reserve: "Reserved",
  release: "Released",
  consume: "Consumed",
};
const time = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

function inventoryLink(stock) {
  const link = node("a", stock ? title(stock) : "Open inventory");
  link.href = stock
    ? "/inventory.html?" + new URLSearchParams({ stock: stock.id }) + "#stock"
    : "/inventory.html#stock";
  link.target = "_blank";
  link.rel = "noopener";
  return link;
}

function supply(item) {
  const text = [
    amount(item.available, item.unit) + " available",
    amount(item.onHand, item.unit) + " on hand",
  ];
  if (featureVisibility().purchasing && item.onOrder > 0)
    text.push(amount(item.onOrder, item.unit) + " on order");
  if (item.inProduction > 0)
    text.push(amount(item.inProduction, item.unit) + " in production");
  return text.join(" · ");
}

// The requirement is the total for this order, not a per-part multiplier.
// Reserving reduces free stock. Only a separate issue takes it out of a bin.
function position(item, row) {
  return materialPosition(row, item.available);
}

function materialForm({
  choices,
  item,
  row,
  kind,
  save,
  cancel,
  component,
  orders,
}) {
  const adding = !row;
  const form = edit(node("form", "", "wo-material-form"));
  const values = node("div");
  const amountInput = field("Material quantity", null, null, {
    kind: "number",
    required: true,
  });
  const label = labeled("Quantity", amountInput);
  const hint = node("span", "", "mfg-secondary");
  const buttons = node("div", "", "wo-material-actions");
  const submit = action(commands[kind]);
  submit.classList.add("mfg-advance");
  submit.type = "submit";
  buttons.append(action("Cancel", cancel), submit);
  let bin, reserve;
  function check() {
    if (!reserve) return;
    reserve.disabled =
      !item ||
      !amountInput.validity.valid ||
      amountInput.valueAsNumber > item.available;
  }
  function update() {
    values.replaceChildren();
    submit.disabled = !item;
    amountInput.value = "";
    check();
    if (!item) return;
    const min =
      item.unit.normalize("NFKC").trim().toLowerCase() === "pcs" ? 1 : 0.0001;
    const required = kind === "require";
    const bounds = row && position(item, row);
    amountInput.step = String(min);
    amountInput.min = String(
      required && row ? round(row.consumed + row.reserved) : min,
    );
    amountInput.max = String(required ? 1e9 : bounds[kind]);
    label.firstElementChild.textContent =
      (required ? "Total required" : "Quantity") + " · " + item.unit;
    if (required && row) amountInput.value = row.required;
    if (kind === "reserve") amountInput.value = bounds.reserve;
    if (kind === "consume") {
      const locations = stockLocations(item);
      const source =
        (component &&
          locations.find(
            (entry) =>
              entry.location === row.location && entry.quantity >= row.reserved,
          )) ||
        locations.find((entry) => entry.quantity > 0) ||
        locations[0];
      bin = select(
        "From bin",
        locations.map(({ location, quantity }) => [
          location,
          (location || "Default bin") + " · " + amount(quantity, item.unit),
        ]),
        source.location,
      );
      function limit() {
        const selected = locations.find(
          (entry) => entry.location === bin.value,
        );
        amountInput.max = String(Math.min(selected.quantity, row.reserved));
        if (component) amountInput.value = amountInput.max;
        submit.disabled = Number(amountInput.max) < min;
        hint.textContent =
          "Up to " +
          amount(Number(amountInput.max), item.unit) +
          " from this bin. Record a separate issue for each bin.";
      }
      bin.onchange = limit;
      limit();
      values.append(labeled("From bin", bin));
    } else if (adding) hint.textContent = supply(item);
    else if (required)
      hint.textContent =
        Number(amountInput.min) > 0
          ? "Include the " +
            amount(Number(amountInput.min), item.unit) +
            " already consumed or reserved."
          : "Enter zero to remove this material.";
    else
      hint.textContent =
        kind === "release"
          ? "Return up to " +
            amount(row.reserved, item.unit) +
            " to available stock."
          : "Reserve up to " +
            amount(bounds.reserve, item.unit) +
            " for this order.";
    values.append(label, hint);
  }
  if (adding) {
    const pick = select(
      "Stock item",
      [
        ["", "Choose stock…"],
        ...choices.map((stock) => [
          stock.id,
          title(stock) + " · " + stock.unit,
        ]),
      ],
      "",
    );
    pick.required = true;
    pick.onchange = () => {
      item = choices.find((stock) => stock.id === pick.value);
      update();
    };
    form.append(labeled("Stock item", pick));
    reserve = action("Reserve now");
    reserve.type = "submit";
    buttons.append(reserve);
    amountInput.oninput = check;
  }
  update();
  form.append(values);
  const trace =
    component && kind === "consume" && componentFields(form, component, orders);
  form.append(buttons);
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!item) return;
    save({
      kind: reserve && event.submitter === reserve ? "reserve" : kind,
      stockId: item.id,
      quantity: amountInput.valueAsNumber,
      ...(bin && { location: bin.value }),
      ...(trace && trace()),
    });
  };
  return form;
}

function history(order, items) {
  const log = order.materialHistory || [];
  const panel = node("details", "", "wo-material-history");
  panel.append(node("summary", "Material history (" + log.length + ")"));
  for (const event of [...log].reverse()) {
    const stock = items.get(event.stockId);
    const line = node("div");
    line.append(
      node(
        "strong",
        events[event.kind] + " " + amount(event.quantity, event.unit),
      ),
      " · ",
      stock ? title(stock) : "Stock item",
      event.kind === "consume" ? " · " + (event.location || "Default bin") : "",
      traceLabel(event) ? " · " + traceLabel(event) : "",
      event.automatic ? " · Automatic release" : "",
      node(
        "span",
        [time.format(new Date(event.at)), event.by].filter(Boolean).join(" · "),
        "mfg-secondary",
      ),
    );
    panel.append(line);
  }
  return panel;
}

export function workMaterials(
  sheet,
  { state, order, active, stockId, save, cancel, start, refresh },
) {
  const closed = !!(order.completedAt || order.cancelledAt);
  const writable =
    !closed && canInventory(state.access, "workMaterial", { job: order });
  const rows = order.materials || [];
  const byId = new Map(state.items.map((item) => [item.id, item]));
  const inUse = new Set(rows.map((item) => item.stockId));
  const components = new Map(
    order.assembly?.components.map((c) => [c.stockId, c]),
  );
  const choices =
    !writable || order.assembly || order.plannedMaterial
      ? []
      : state.items
          .filter(
            (item) =>
              !item.archived &&
              !inUse.has(item.id) &&
              item.id !== order.stockId &&
              !(order.partId && item.partId === order.partId) &&
              !sameStockSource(
                item,
                order,
                state.stockAliases,
                state.partAliases,
              ),
          )
          .sort((a, b) => title(a).localeCompare(title(b)));
  const panel = node("div", "", "wo-materials");
  const header = node("div", "", "wo-inline");
  const actions = node("div", "", "wo-material-actions");
  const editor = node("div");
  function editRow(parent, kind, item, row) {
    if (!start()) return;
    const form = materialForm({
      choices,
      item,
      row,
      kind,
      save,
      cancel,
      component: components.get(item?.id),
      orders: state.workOrders,
    });
    for (const button of panel.querySelectorAll("button"))
      button.disabled = true;
    parent.append(form);
    form.querySelector("select,input")?.focus();
    form.scrollIntoView({ block: "nearest" });
  }
  if (writable) {
    actions.append(action("Refresh", refresh, { read: true }));
    if (choices.length)
      actions.append(action("Add material", () => editRow(editor, "require")));
    else if (!order.assembly && !order.plannedMaterial)
      actions.append(inventoryLink());
  }
  header.append(node("strong", order.number + " · Materials"), actions);
  panel.append(header, editor);
  if (!rows.length)
    panel.append(
      node(
        "p",
        !writable
          ? "No materials recorded."
          : choices.length
            ? "No materials added."
            : "Add a stock item in Inventory to use it on this order.",
        "mfg-secondary",
      ),
    );
  let selected;
  for (const row of rows) {
    const item = byId.get(row.stockId);
    const card = node("section", "", "wo-material");
    panel.append(card);
    if (!item) {
      card.append(node("span", "Stock item unavailable."));
      continue;
    }
    if (stockId === item.id) selected = card;
    const pos = position(item, row);
    const head = node("div", "", "wo-inline");
    const component = components.get(item.id);
    head.append(inventoryLink(item));
    if (component)
      head.append(
        node(
          "span",
          componentLabel(component) +
            " · " +
            amount(component.perAssembly, component.unit) +
            " per assembly",
          "mfg-secondary",
        ),
      );
    if (!closed && pos.short > 0)
      head.append(
        node(
          "strong",
          "Short now · " + amount(pos.short, item.unit),
          "wo-material-short",
        ),
      );
    const facts = node("dl", "", "wo-material-figures");
    for (const [key, n] of [
      ["Required", row.required],
      ["Reserved", row.reserved],
      ["Consumed", row.consumed],
      [closed ? "Unused" : "Remaining", pos.remaining],
    ]) {
      const group = node("div");
      group.append(node("dt", key), node("dd", amount(n, row.unit)));
      facts.append(group);
    }
    card.append(head, facts);
    if (!writable) continue;
    if (item.archived || item.unit !== row.unit) {
      card.append(
        node(
          "span",
          item.archived
            ? "Restore the stock item to make changes."
            : "This stock item now uses a different unit.",
          "mfg-secondary",
        ),
      );
      continue;
    }
    card.append(node("span", supply(item), "mfg-secondary"));
    const controls = edit(node("div", "", "wo-material-actions"));
    for (const [kind, label] of [
      ["require", "Edit required"],
      ["reserve", "Reserve"],
      ["release", "Release"],
      ["consume", "Consume"],
    ]) {
      if ((component || order.plannedMaterial) && kind !== "consume") continue;
      const button = action(label, () => editRow(card, kind, item, row));
      button.disabled =
        (!pos[kind] && kind !== "require") ||
        (kind === "consume" && !!active?.reviewHold);
      controls.append(button);
    }
    card.append(controls);
  }
  if (!closed && active?.reviewHold)
    panel.append(
      node(
        "span",
        "Consumption is on hold. " + active.reviewHold,
        "mfg-secondary",
      ),
    );
  if (order.materialHistory?.length) panel.append(history(order, byId));
  sheet.append(panel);
  if (selected) {
    selected.classList.add("wo-material-selected");
    selected.scrollIntoView({ block: "nearest" });
  }
}
