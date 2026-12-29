import { usesStock } from "./order-schedule.js";
import { node } from "./workshop-ui.js";
import { shipmentPicker } from "./shipment-picker.js";
import {
  stockLocations,
  locationQuantity,
  locationKey,
} from "./stock-locations.js";

const { button } = window.BSUI;
const amount = {
  type: "number",
  required: true,
  min: 0,
  max: 1e9,
  step: 0.0001,
};

function draftNotice(state) {
  const ids = state.draftOrderIds;
  if (!ids?.length) return "";
  const numbers = state.orders
    .filter((order) => ids.includes(order.id))
    .map((order) => order.number);
  return numbers.length ? " Draft for review · " + numbers.join(", ") : "";
}

function editor(title, submitLabel) {
  const dialog = node("dialog", "", "stock-editor"),
    form = node("form"),
    content = node("div", "", "ui-editor-fields"),
    actions = node("div"),
    error = node("p", "", "stock-error"),
    submit = button(submitLabel, null, { variant: "primary" }),
    cancel = button("Cancel", () => dialog.close());
  error.setAttribute("role", "alert");
  submit.type = "submit";
  actions.append(error, cancel, submit);
  window.BSConfirmation.frame(dialog, { title, form, content, actions });
  dialog.oncancel = (event) => {
    if (submit.disabled) event.preventDefault();
  };
  dialog.onclose = () => dialog.remove();
  function field(title, value, props = {}, tag = "input") {
    const row = node("div", "", "field-row"),
      label = node("label", title),
      control = node(tag, "", "field");
    Object.assign(control, props);
    control.id = label.htmlFor = "stock-" + crypto.randomUUID();
    control.value = value ?? "";
    row.append(label, control);
    content.append(row);
    return control;
  }
  function open(commit) {
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      error.textContent = "";
      submit.disabled = cancel.disabled = content.inert = true;
      try {
        await commit();
        dialog.close();
      } catch (reason) {
        error.textContent = reason.message;
      } finally {
        submit.disabled = cancel.disabled = content.inert = false;
      }
    };
    document.body.append(dialog);
    dialog.showModal();
  }
  return { content, field, open };
}

export function itemEditor(ctx, item, source) {
  const adding = !item;
  const { field, content, open } = editor(
    adding ? "Add item" : "Edit item",
    adding ? "Add item" : "Save item",
  );
  const current = item || source || {};
  const used =
    item &&
    (item.inProduction > 0 ||
      item.planned > 0 ||
      item.required > 0 ||
      item.reserved > 0 ||
      ctx.state.movements.some((row) => row.itemId === item.id) ||
      ctx.state.customerOrders?.some((order) => usesStock(order, item.id)) ||
      ctx.state.orders.some((order) =>
        order.lines.some((line) => line.stockId === item.id),
      ));
  if (source) {
    content.append(
      node(
        "p",
        source.standalone
          ? "Linked to this part. Enter only the quantity physically on hand."
          : source.projectId
            ? "The assembly calls for " +
              source.quantity.toLocaleString(undefined, {
                maximumFractionDigits: 4,
              }) +
              " " +
              source.unit +
              ". Enter only the quantity physically on hand."
            : "Linked to this catalog product. Enter only the quantity physically on hand.",
        "muted",
      ),
    );
  }
  const name = field("Name", current.name, { required: true, maxLength: 240 }),
    sku = field("SKU", current.sku, { maxLength: 120 }),
    unit = field("Unit", current.unit || "pcs", {
      required: true,
      maxLength: 40,
      readOnly: !!(used || current.projectId),
    }),
    location = field("Location", current.location, {
      maxLength: 180,
      readOnly: !!item && stockLocations(item).length > 1,
    }),
    initial = adding && field("Opening quantity", 0, amount),
    min = field(
      current.made && ctx.features.production
        ? "Reorder point"
        : "Minimum stock",
      current.minStock ?? 0,
      amount,
    );
  if (location.readOnly)
    location.parentElement.after(
      node(
        "p",
        "Use Transfer stock to move quantities between locations. You can rename the default location once all stock is back there.",
        "muted",
      ),
    );
  let reorderQty, committed;
  if (current.made && ctx.features.production) {
    const count =
      unit.value.toLowerCase() === "pcs" ? { ...amount, step: 1 } : amount;
    reorderQty = field("Reorder quantity", current.reorderQty ?? 0, count);
    committed = field("Committed demand", current.committed ?? 0, count);
    content.append(
      node(
        "p",
        ctx.features.automation
          ? "Set reorder quantity to zero to turn off automatic releases and suggestions. Enter only additional commitments. Customer orders, internal orders and work order materials count automatically."
          : "Reorder quantity sets the suggested work order size. Review and release work manually. Enter only additional commitments.",
        "muted",
      ),
    );
  }
  let target, minimum, multiple;
  if (ctx.features.purchasing || ctx.features.production) {
    const sizing =
      unit.value.toLowerCase() === "pcs" && unit.readOnly
        ? { ...amount, step: 1 }
        : amount;
    target = field("Target stock", current.targetStock ?? 0, sizing);
    minimum = field("Minimum order quantity", current.minOrderQty ?? 0, sizing);
    multiple = field(
      "Pack or batch multiple",
      current.orderMultiple ?? 0,
      sizing,
    );
    content.append(
      node(
        "p",
        "A target tops stock up when the minimum is reached. Zero keeps fixed lots. Minimum order and pack size apply after subtracting available stock.",
        "muted",
      ),
    );
  }
  // Supplier cost and the catalog selling price change independently.
  const selling =
    ctx.features.production &&
    field(
      "Selling price (USD per unit)",
      current.sellCents == null ? "" : (current.sellCents / 100).toFixed(2),
      {
        type: "number",
        min: 0.01,
        max: 9999999.99,
        step: 0.01,
        placeholder: "Set on quote",
      },
    );
  const purchasingFields = ctx.features.purchasing
    ? vendorFields(ctx, current, content, field, unit)
    : () => ({});
  const notes = field(
    "Notes",
    current.notes,
    { maxLength: 2000, rows: 2 },
    "textarea",
  );
  open(async () => {
    const entry = {
      name: name.value.trim(),
      sku: sku.value.trim(),
      unit: unit.value.trim(),
      location: location.value.trim(),
      minStock: min.valueAsNumber,
      ...(target && {
        targetStock: target.valueAsNumber,
        minOrderQty: minimum.valueAsNumber,
        orderMultiple: multiple.valueAsNumber,
      }),
      ...(reorderQty && {
        reorderQty: reorderQty.valueAsNumber,
        committed: committed.valueAsNumber,
        ...(current.purchaseQty &&
          ctx.features.purchasing &&
          ctx.features.automation && { purchaseQty: 0, buyerId: "" }),
      }),
      ...purchasingFields(),
      ...(selling && {
        sellCents:
          selling.value === "" ? null : Math.round(selling.valueAsNumber * 100),
      }),
      notes: notes.value.trim(),
      productId: current.productId || "",
      ...(current.partId && { partId: current.partId }),
      projectId: current.projectId || "",
      itemId: current.itemId || "",
    };
    if (adding) entry.initialQuantity = initial.valueAsNumber;
    else entry.id = item.id;
    const state = await ctx.save(
      { action: "saveItem", item: entry },
      source?.assemblyQuote ? "assemblyQuote" : undefined,
    );
    ctx.notify((adding ? "Item added." : "Item saved.") + draftNotice(state));
  });
}

function vendorFields(ctx, current, content, field, unit) {
  const vendor = field("Preferred vendor", "", {}, "select");
  vendor.append(new Option("None", ""));
  for (const entry of ctx.state.team.vendors) {
    if (!entry.archived || entry.id === current.vendorId)
      vendor.append(
        new Option(
          entry.name + (entry.archived ? " (archived)" : ""),
          entry.id,
        ),
      );
  }
  vendor.value = current.vendorId || "";
  if (!ctx.state.team.vendors.some((entry) => !entry.archived)) {
    const link = node("a", "Add a vendor in Website settings");
    link.href = "/website-settings.html#vendors";
    link.target = "_blank";
    link.rel = "noopener";
    content.append(link);
    const check = async () => {
      if (!link.isConnected) return;
      try {
        const team = await ctx.refreshTeam();
        for (const entry of team.vendors.filter((row) => !row.archived))
          if (![...vendor.options].some((option) => option.value === entry.id))
            vendor.append(new Option(entry.name, entry.id));
      } catch {
        /* Stock items can be saved without a vendor. */
      }
    };
    const listeners = new AbortController();
    for (const event of ["focus", "bs-team-changed"])
      window.addEventListener(event, check, { signal: listeners.signal });
    content
      .closest("dialog")
      .addEventListener("close", () => listeners.abort());
  }
  const price = field(
    "Unit price (USD)",
    current.unitCents == null ? "" : (current.unitCents / 100).toFixed(2),
    { type: "number", min: 0, step: 0.01 },
  );
  const lead =
    !current.made &&
    field("Supplier lead time (workdays)", current.leadDays ?? "", {
      type: "number",
      min: 0,
      max: 3650,
      step: 1,
      placeholder: "Unknown",
    });
  let purchaseQty, buyer, stopPurchasing;
  if (
    ctx.features.automation &&
    !current.made &&
    (!current.projectId || current.purchased)
  ) {
    purchaseQty = field("Purchase quantity", current.purchaseQty ?? 0, amount);
    if (ctx.features.team) {
      buyer = field("Purchasing owner", "", {}, "select");
      buyer.append(new Option("Unassigned", ""));
      for (const person of ctx.state.team.people) {
        if (!person.archived || person.id === current.buyerId) {
          buyer.append(
            new Option(
              person.name + (person.archived ? " (archived)" : ""),
              person.id,
            ),
          );
        }
      }
      buyer.value = current.buyerId || "";
    }
    const sync = () => {
      purchaseQty.step =
        unit.value.trim().toLowerCase() === "pcs" ? "1" : "0.0001";
      vendor.required = purchaseQty.valueAsNumber > 0;
      if (buyer) buyer.required = vendor.required;
    };
    purchaseQty.oninput = unit.oninput = sync;
    sync();
    content.append(
      node(
        "p",
        ctx.features.team
          ? "At or below the minimum, a draft PO goes to the purchasing owner. Set purchase quantity to zero for manual purchasing."
          : "At or below the minimum, a draft PO is prepared. Set purchase quantity to zero for manual purchasing.",
        "muted",
      ),
    );
  } else if (ctx.features.automation && !current.made && current.purchaseQty) {
    content.append(
      node(
        "p",
        "Automatic purchasing is on hold until this part is available again.",
        "muted",
      ),
    );
    stopPurchasing = field("Turn off automatic purchasing", "", {
      type: "checkbox",
    });
  }
  return () => ({
    vendorId: vendor.value,
    ...(lead && { leadDays: lead.value === "" ? null : lead.valueAsNumber }),
    ...(purchaseQty && {
      purchaseQty: purchaseQty.valueAsNumber,
      ...(buyer && { buyerId: buyer.value }),
    }),
    ...(stopPurchasing?.checked && { purchaseQty: 0 }),
    unitCents:
      price.value === "" ? null : Math.round(price.valueAsNumber * 100),
  });
}

const precision = (number) => Math.round(number * 1e4) / 1e4;

function locationPicker(field, title, item, { positive = false } = {}) {
  const select = field(title, "", {}, "select");
  for (const bin of stockLocations(item)) {
    if (positive && !bin.quantity) continue;
    select.add(
      new Option(
        (bin.location || "Unassigned") + " · " + bin.quantity + " " + item.unit,
        bin.location,
      ),
    );
  }
  return select;
}

export function transferEditor(ctx, item) {
  const { field, content, open } = editor("Transfer stock", "Save transfer");
  content.append(
    node("strong", item.name),
    node(
      "p",
      item.onHand +
        " " +
        item.unit +
        " on hand. A transfer keeps the total unchanged.",
      "muted",
    ),
  );
  const from = locationPicker(field, "From location", item, { positive: true });
  const to = field("To location", "", {
    required: true,
    maxLength: 180,
    placeholder: "Choose or enter a location",
  });
  const choices = node("datalist");
  choices.id = to.id + "-choices";
  to.setAttribute("list", choices.id);
  const locations = new Map();
  for (const stock of [item, ...ctx.state.items]) {
    if (stock.archived) continue;
    for (const bin of stockLocations(stock)) {
      const key = locationKey(bin.location);
      if (key && !locations.has(key)) locations.set(key, bin.location);
    }
  }
  content.append(choices);
  const unassigned =
    !item.location && field("Move to unassigned", "", { type: "checkbox" });
  const quantity = field("Quantity", "", { ...amount, min: 0.0001 }),
    reason = field("Reason (optional)", "", { maxLength: 500 }),
    preview = node("p", "", "stock-preview");
  preview.setAttribute("role", "status");
  content.append(preview);
  function target() {
    const name = to.disabled ? "" : to.value.trim();
    return locations.get(locationKey(name)) || name;
  }
  function update() {
    if (unassigned) {
      unassigned.parentElement.hidden = !from.value;
      if (!from.value) unassigned.checked = false;
      to.disabled = unassigned.checked;
    }
    const current = locationQuantity(item, from.value),
      destination = target(),
      count = quantity.valueAsNumber;
    quantity.max = current;
    const same = locationKey(from.value) === locationKey(destination);
    to.setCustomValidity(same && to.value ? "Choose another location." : "");
    preview.textContent =
      !same && (destination || to.disabled) && count > 0 && count <= current
        ? (from.value || "Unassigned") +
          " · " +
          precision(current - count) +
          " " +
          item.unit +
          "   /   " +
          (destination || "Unassigned") +
          " · " +
          precision(locationQuantity(item, destination) + count) +
          " " +
          item.unit
        : "";
  }
  from.onchange = () => {
    choices.replaceChildren(
      ...[...locations]
        .filter(([key]) => key !== locationKey(from.value))
        .map(([, name]) => new Option(name, name)),
    );
    update();
  };
  if (unassigned) unassigned.onchange = update;
  to.oninput = quantity.oninput = update;
  from.onchange();
  open(async () => {
    const toLocation = target();
    if (
      (!toLocation && !to.disabled) ||
      locationKey(from.value) === locationKey(toLocation)
    )
      throw Error("Choose a different destination.");
    const count = quantity.valueAsNumber;
    await ctx.save({
      action: "transferStock",
      itemId: item.id,
      fromLocation: from.value,
      toLocation,
      quantity: count,
      reason: reason.value.trim(),
    });
    ctx.notify(
      "Moved " +
        count +
        " " +
        item.unit +
        " to " +
        (toLocation || "Unassigned") +
        ".",
    );
  });
}

export function adjustEditor(ctx, item) {
  const { field, content, open } = editor("Adjust stock", "Save adjustment");
  content.append(
    node("strong", item.name),
    node(
      "p",
      item.onHand +
        " " +
        item.unit +
        " on hand" +
        (item.reserved ? " · " + item.reserved + " reserved" : ""),
      "muted",
    ),
  );
  const action = field("Action", "", {}, "select");
  for (const label of ["Issue", "Receive", "Correction"])
    action.append(new Option(label, label));
  if (!item.onHand) action.value = "Receive";
  const bin = locationPicker(field, "Location", item);
  const add = new Option("New location…", "");
  bin.add(add);
  const other = field("New location", "", { maxLength: 180 });
  const quantity = field("Quantity", "", amount),
    reason = field("Reason", "", { maxLength: 480, required: true }),
    preview = node("p", "", "stock-preview"),
    hint = node("p", "", "muted");
  preview.setAttribute("role", "status");
  const traceHost = node("div");
  let selectedTrace;
  content.append(preview, hint, traceHost);
  const selected = () => (add.selected ? other.value.trim() : bin.value);
  const here = () => locationQuantity(item, selected());
  const delta = () => {
    const n = quantity.valueAsNumber;
    if (action.value === "Correction") return precision(n - here());
    return action.value === "Issue" ? -n : n;
  };
  const balance = () => precision(item.onHand + delta());
  function update() {
    const correction = action.value === "Correction";
    quantity.previousElementSibling.textContent = correction
      ? "Counted quantity"
      : "Quantity";
    other.parentElement.hidden = other.disabled = !add.selected;
    other.required = add.selected;
    quantity.min = correction ? 0 : 0.0001;
    quantity.max =
      action.value === "Issue"
        ? Math.min(here(), item.available ?? item.onHand)
        : 1e9;
    const next = balance();
    traceHost.replaceChildren();
    selectedTrace =
      Number.isFinite(next) && next >= 0 && delta() < 0
        ? shipmentPicker(
            traceHost,
            ctx.state,
            { stockId: item.id },
            -delta(),
            "adjust",
          )
        : null;
    traceHost.hidden = !traceHost.childElementCount;
    preview.textContent =
      Number.isFinite(next) && next >= 0 && here() + delta() >= 0
        ? "New balance · " +
          next +
          " " +
          item.unit +
          " total · " +
          precision(here() + delta()) +
          " at " +
          (selected() || "Unassigned")
        : "";
    hint.textContent =
      next < item.reserved
        ? "Release reserved material on the work order before reducing this balance."
        : correction
          ? "Count only the stock at the selected location."
          : action.value === "Receive" && ctx.features.purchasing
            ? "For purchase orders, record the receipt on the order so the outstanding quantity is updated."
            : action.value === "Receive" && item.onOrder
              ? "An existing delivery is pending. Turn on purchasing in Website Settings to receive it there."
              : "";
  }
  action.onchange = () => {
    quantity.value = "";
    add.hidden = add.disabled = action.value === "Issue";
    if (add.disabled && (add.selected || !here()))
      bin.selectedIndex = Math.max(
        0,
        Array.from(bin.options).findIndex(
          (option) => locationQuantity(item, option.value) > 0,
        ),
      );
    update();
  };
  bin.onchange = () => {
    quantity.value = "";
    update();
  };
  quantity.oninput = other.oninput = update;
  action.onchange();
  open(async () => {
    if (!reason.value.trim())
      throw Error("Enter the reason for this adjustment.");
    if (add.selected && !selected()) throw Error("Enter a location.");
    if (!delta()) throw Error("There is no change to record.");
    if (balance() < 0 || balance() > 1e9 || precision(here() + delta()) < 0)
      throw Error("Check the quantity and try again.");
    if (balance() < item.reserved)
      throw Error("Release reserved material on the work order first.");
    const state = await ctx.save({
      action: "adjust",
      itemId: item.id,
      ...selectedTrace?.(),
      location: selected(),
      delta: delta(),
      reason: action.value + " · " + reason.value.trim(),
    });
    ctx.notify(
      "Stock updated. " +
        balance() +
        " " +
        item.unit +
        " on hand." +
        draftNotice(state),
    );
  });
}

export async function archiveItem(ctx, item) {
  const restoring = item.archived;
  const needed = item.required > 0 || item.reserved > 0;
  if (
    !restoring &&
    (item.onHand ||
      needed ||
      item.inProduction > 0 ||
      ctx.state.orders.some(
        (order) =>
          ["draft", "ordered", "partial"].includes(order.status) &&
          order.lines.some((line) => line.stockId === item.id),
      ))
  ) {
    await window.BSConfirmation.open({
      title: "Archive unavailable",
      message: needed
        ? "Resolve the material requirements on open work orders before archiving this item."
        : item.inProduction > 0
          ? "Finish or cancel open work orders before archiving this item."
          : ctx.features.purchasing
            ? "Stock must be empty with no open purchase orders or drafts before archiving."
            : item.onHand
              ? "Stock must be empty before archiving."
              : "Turn on purchasing in Website Settings to close the linked order before archiving.",
      confirmLabel: "Close",
      notice: true,
    });
    return;
  }
  const action = restoring ? "Restore" : "Archive";
  if (
    !(await window.BSConfirmation.open({
      title: action + " item?",
      message:
        item.name +
        (restoring
          ? " will return to the stock list."
          : ctx.features.purchasing
            ? " will move to Archived. Its stock history and order records will be kept."
            : " will move to Archived. Its history will be kept."),
      confirmLabel: action,
      danger: !restoring,
    }))
  )
    return;
  try {
    await ctx.save({
      action: restoring ? "restoreItem" : "archiveItem",
      itemId: item.id,
    });
    ctx.notify(restoring ? "Item restored." : "Item archived.");
  } catch (error) {
    ctx.showError(error);
  }
}
