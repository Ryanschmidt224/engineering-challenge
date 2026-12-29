import { node } from "./workshop-ui.js";
import { addTeamName } from "./team-client.js";
import { beginActivity } from "./activity-feedback.js";
import {
  field,
  lineTitle,
  purchaseForm,
  qtyField,
  quantityUnit,
} from "./purchase-dialog.js";
import { orderAmount, lineAmount, usd } from "./purchase-cost.js";
import { orderQuantity, targetAt } from "./work-order-stock.js";

const { button } = window.BSUI;
const byName = (a, b) => a.name.localeCompare(b.name);
const available = (list) =>
  list.filter((entry) => !entry.archived).sort(byName);

function teamChoice(parent, ctx, label, kind, selected) {
  const row = node("div", "", "purchase-choice");
  const select = field(row, label, node("select"));
  select.required = true;
  const populate = (team, id) => {
    select.replaceChildren(new Option("Choose " + label.toLowerCase(), ""));
    for (const entry of available(team[kind]))
      select.add(new Option(entry.name, entry.id));
    select.value = id || "";
    if (select.selectedIndex < 0) select.value = "";
  };
  populate(ctx.state.team, selected);
  const error = node("div", "", "purchase-error");
  error.setAttribute("role", "alert");
  const add = button(
    "Add " + label.toLowerCase(),
    async () => {
      const name = await window.BSConfirmation.open({
        title: kind === "people" ? "Add buyer" : "Add vendor",
        label: "Name",
        input: true,
        confirmLabel: "Save name",
        message:
          "Save this name to " +
          (kind === "people" ? "People" : "Vendors") +
          " in Website settings.",
      });
      if (name == null) return;
      error.textContent = "";
      const finish = beginActivity(row, "Saving name…");
      add.disabled = true;
      try {
        const entry = await addTeamName(kind, name);
        populate(await ctx.refreshTeam(), entry.id);
        select.focus();
      } catch (cause) {
        error.textContent = cause.message;
      } finally {
        finish();
        add.disabled = false;
      }
    },
    { variant: "quiet", small: true },
  );
  row.append(add, error);
  parent.append(row);
  return select;
}

// Match the displayed label, SKU or item name only when unambiguous. Two
// matching names must never silently direct a delivery into the wrong bin.
function stockChoices(items) {
  const list = node("datalist");
  list.id = "stock-" + crypto.randomUUID();
  const choices = new Map(),
    labels = new Map();
  const key = (text) => text.trim().normalize("NFKC").toLowerCase();
  const labelFor = (item) => [item.sku, item.name].filter(Boolean).join(" - ");
  for (const item of items) {
    for (const value of [item.sku, item.name, labelFor(item)].filter(Boolean)) {
      const name = key(value);
      if (choices.has(name) && choices.get(name) !== item)
        choices.set(name, null);
      else choices.set(name, item);
    }
  }
  for (const item of items) {
    let label = labelFor(item);
    if (!choices.get(key(label))) {
      const group = [label, item.location, item.unit]
        .filter(Boolean)
        .join(" · ");
      label = group;
      let suffix = 1;
      while (choices.has(key(label))) label = group + " (" + ++suffix + ")";
      choices.set(key(label), item);
    }
    labels.set(item.id, label);
    list.append(new Option("", label));
  }
  return {
    list,
    display: (id) => labels.get(id),
    resolve: (value) => choices.get(key(value)),
  };
}

function orderLines(body, items, existing, inventory) {
  const choices = inventory ? stockChoices(items) : null;
  const rows = node("div", "", "purchase-lines");
  const title = node("h3", "Order lines");
  const total = node("strong");
  const actions = node("div", "", "purchase-actions");
  const addItem = button("Add item", () => add(false));
  const addService = button(inventory ? "Add service" : "Add item", () =>
    add(true),
  );
  if (inventory) actions.append(addItem);
  actions.append(addService, total);
  body.append(title);
  if (inventory) body.append(choices.list);
  body.append(rows, actions);
  const entries = [];
  function refresh() {
    addItem.disabled = !inventory || entries.length >= 40 || !items.length;
    addService.disabled = entries.length >= 40;
    const values = entries.map((entry, index) => {
      entry.root.setAttribute("aria-label", "Line " + (index + 1));
      const value = entry.value();
      entry.amount.textContent = usd(lineAmount(value));
      return value;
    });
    total.textContent = "Total · " + usd(orderAmount(values));
  }
  function add(service, line) {
    const root = node("div", "", "purchase-line");
    root.setAttribute("role", "group");
    const description = field(
      root,
      !inventory
        ? "Description"
        : service
          ? "Service description"
          : "Inventory item",
      node("input"),
      service
        ? line?.description
        : choices?.display(line?.stockId) || (line ? lineTitle(line) : ""),
    );
    description.required = true;
    description.autocomplete = "off";
    if (service) description.maxLength = 240;
    else if (!inventory) description.readOnly = true;
    else {
      description.setAttribute("list", choices.list.id);
      description.placeholder = "Find by SKU or name";
    }
    const qty = qtyField(root, "Quantity", line?.quantity ?? 1);
    qty.required = true;
    const unit = field(
      root,
      "Unit",
      node("input"),
      line?.unit || (service ? "each" : ""),
    );
    unit.maxLength = 40;
    unit.readOnly = !service;
    unit.required = service;
    const syncQuantity = () => quantityUnit(qty, unit.value, true);
    syncQuantity();
    if (service) unit.oninput = syncQuantity;
    const price = field(
      root,
      "Unit price (USD)",
      node("input"),
      line?.unitCents == null ? "" : (line.unitCents / 100).toFixed(2),
    );
    price.type = "number";
    price.min = "0";
    price.step = "0.01";
    price.inputMode = "decimal";
    price.placeholder = "Optional";
    const amount = node("strong");
    // A draft may have stock links from before inventory was hidden. Lock
    // the description and retain its exact ID even for a duplicate name.
    let stock = service
      ? null
      : inventory
        ? choices.resolve(description.value)
        : { id: line.stockId, name: line.description };
    if (!service && inventory) {
      description.oninput = () => {
        const chosen = choices.resolve(description.value);
        if (chosen?.id !== stock?.id) {
          unit.value = chosen?.unit || "";
          syncQuantity();
          price.value =
            chosen?.unitCents == null
              ? ""
              : (chosen.unitCents / 100).toFixed(2);
          stock = chosen;
        }
      };
      description.onchange = () => {
        if (stock) description.value = choices.display(stock.id);
      };
    }
    const entry = {
      root,
      amount,
      value: () => ({
        stockId: stock?.id || "",
        description: stock?.name || description.value.trim(),
        unit: unit.value.trim(),
        quantity: qty.valueAsNumber,
        unitCents:
          price.value === "" ? null : Math.round(price.valueAsNumber * 100),
      }),
      validate() {
        if (!service && !stock) {
          description.focus();
          throw Error("Choose a matching inventory item or add a service.");
        }
        if (!description.value.trim() || !unit.value.trim()) {
          (!description.value.trim() ? description : unit).focus();
          throw Error("Enter a description and unit for the line.");
        }
      },
    };
    entries.push(entry);
    const tools = node("div", "", "purchase-line-tools");
    const remove = button(
      "Remove",
      () => {
        entries.splice(entries.indexOf(entry), 1);
        root.remove();
        refresh();
        (addItem.disabled ? addService : addItem).focus();
      },
      { variant: "quiet", small: true },
    );
    tools.append(amount, remove);
    root.append(tools);
    root.oninput = refresh;
    rows.append(root);
    refresh();
    if (!line) description.focus();
  }
  if (existing?.length) {
    for (const line of existing) add(!line.stockId, line);
  } else add(!inventory || !items.length);
  return () => {
    if (!entries.length) throw Error("Add at least one order line.");
    for (const entry of entries) entry.validate();
    const lines = entries.map((entry) => entry.value());
    if (
      lines.some(
        (line) =>
          line.unitCents !== null && !Number.isSafeInteger(line.unitCents),
      )
    )
      throw Error("Enter a smaller unit price.");
    return lines;
  };
}

export function editOrder(ctx, order, stock, suggestedQuantity) {
  const { team, items } = ctx.state;
  const body = node("div", "", "purchase-editor");
  const info = node("div", "", "purchase-fields");
  const vendor = teamChoice(
    info,
    ctx,
    "Vendor",
    "vendors",
    order?.vendorId || stock?.vendorId,
  );
  const buyer =
    ctx.features.team &&
    teamChoice(
      info,
      ctx,
      "Buyer",
      "people",
      order?.buyerId || stock?.buyerId || team.ownerPersonId,
    );
  const expectedDate = field(
    info,
    "Expected date",
    node("input"),
    order?.expectedDate,
  );
  expectedDate.type = "date";
  const reference = field(
    info,
    "Vendor reference",
    node("input"),
    order?.reference,
  );
  reference.maxLength = 180;
  body.append(info);
  const projected =
    stock?.projected ?? (stock ? stock.onHand + stock.onOrder : 0);
  const target = targetAt(stock, projected);
  const shortfall = stock ? (target || stock.minStock) - projected : 0;
  const lines = orderLines(
    body,
    ctx.features.inventory ? available(items) : [],
    order?.lines ||
      (stock
        ? [
            {
              stockId: stock.id,
              unit: stock.unit,
              unitCents: stock.unitCents,
              quantity:
                suggestedQuantity ??
                orderQuantity(
                  stock,
                  (!target && ctx.features.automation && stock.purchaseQty) ||
                    (shortfall > 0 ? shortfall : 1),
                ),
            },
          ]
        : null),
    ctx.features.inventory,
  );
  const notes = field(body, "Order notes", node("textarea"), order?.notes);
  notes.maxLength = 2000;
  notes.rows = 2;
  notes.placeholder = "Printed on the purchase order";
  body.append(
    node(
      "p",
      (ctx.features.team
        ? "Saving assigns this draft to the buyer in My Work."
        : "Review the saved draft before placing the order.") +
        (ctx.features.inventory ? " Service lines do not change stock." : ""),
      "muted",
    ),
  );
  return purchaseForm({
    title: order ? "Edit " + order.number : "New purchase order",
    submitLabel: "Save draft",
    content: body,
    wide: true,
    collect: () => ({
      action: "saveOrder",
      order: {
        ...(order && { id: order.id }),
        vendorId: vendor.value,
        ...(buyer && { buyerId: buyer.value }),
        expectedDate: expectedDate.value,
        reference: reference.value.trim(),
        notes: notes.value.trim(),
        lines: lines(),
      },
    }),
    save: ctx.save,
  });
}
