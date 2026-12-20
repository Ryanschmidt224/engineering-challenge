import { node } from "./workshop-ui.js";

const { button } = window.BSUI;
const amount = {
  type: "number",
  required: true,
  min: 0,
  max: 1e9,
  step: 0.0001,
};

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
      ctx.state.movements.some((row) => row.itemId === item.id) ||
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
            ? "The project calls for " +
              source.quantity.toLocaleString(undefined, {
                maximumFractionDigits: 4,
              }) +
              " " +
              source.unit +
              ". Enter only the quantity physically on hand."
            : "Linked to this Workshop product. Enter only the quantity physically on hand.",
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
    location = field("Location", current.location, { maxLength: 180 }),
    initial = adding && field("Opening quantity", 0, amount),
    min = field(
      current.made ? "Reorder point" : "Minimum stock",
      current.minStock ?? 0,
      amount,
    );
  let reorderQty, committed;
  if (current.made) {
    const count =
      unit.value.toLowerCase() === "pcs" ? { ...amount, step: 1 } : amount;
    reorderQty = field("Reorder quantity", current.reorderQty ?? 0, count);
    committed = field("Committed demand", current.committed ?? 0, count);
    content.append(
      node(
        "p",
        "Set reorder quantity to zero to turn off suggestions. Update committed demand as parts are reserved or issued.",
        "muted",
      ),
    );
  }
  const purchasingFields = ctx.features.purchasing
    ? vendorFields(ctx, current, content, field)
    : () => ({
        vendorId: current.vendorId ?? "",
        unitCents: current.unitCents ?? null,
      });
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
      ...(current.made && {
        reorderQty: reorderQty.valueAsNumber,
        committed: committed.valueAsNumber,
      }),
      ...purchasingFields(),
      notes: notes.value.trim(),
      productId: current.productId || "",
      ...(current.partId && { partId: current.partId }),
      projectId: current.projectId || "",
      itemId: current.itemId || "",
    };
    if (adding) entry.initialQuantity = initial.valueAsNumber;
    else entry.id = item.id;
    await ctx.save({ action: "saveItem", item: entry });
    ctx.notify(adding ? "Item added." : "Item saved.");
  });
}

function vendorFields(ctx, current, content, field) {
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
  return () => ({
    vendorId: vendor.value,
    unitCents:
      price.value === "" ? null : Math.round(price.valueAsNumber * 100),
  });
}

const precision = (number) => Math.round(number * 1e4) / 1e4;

export function adjustEditor(ctx, item) {
  const { field, content, open } = editor("Adjust stock", "Save adjustment");
  content.append(
    node("strong", item.name),
    node("p", item.onHand + " " + item.unit + " on hand", "muted"),
  );
  const action = field("Action", "", {}, "select");
  for (const label of ["Issue", "Receive", "Correction"])
    action.append(new Option(label, label));
  if (!item.onHand) action.value = "Receive";
  const quantity = field("Quantity", "", amount),
    reason = field("Reason", "", { maxLength: 480, required: true }),
    preview = node("p", "", "stock-preview"),
    hint = node("p", "", "muted");
  preview.setAttribute("role", "status");
  content.append(preview, hint);
  function balance() {
    const n = quantity.valueAsNumber;
    if (action.value === "Correction") return n;
    return precision(item.onHand + (action.value === "Issue" ? -n : n));
  }
  function update() {
    const correction = action.value === "Correction";
    quantity.previousElementSibling.textContent = correction
      ? "Counted quantity"
      : "Quantity";
    quantity.min = correction ? 0 : 0.0001;
    quantity.max = action.value === "Issue" ? item.onHand : 1e9;
    const next = balance();
    preview.textContent =
      Number.isFinite(next) && next >= 0
        ? "New balance · " + next + " " + item.unit
        : "";
    hint.textContent = correction
      ? "Use the total from your physical count."
      : action.value === "Receive" && ctx.features.purchasing
        ? "For purchase orders, record the receipt on the order so the outstanding quantity is updated."
        : action.value === "Receive" && item.onOrder
          ? "An existing delivery is pending. Turn on purchasing in Website Settings to receive it there."
          : "";
  }
  action.onchange = () => {
    quantity.value = "";
    update();
  };
  quantity.oninput = update;
  update();
  open(async () => {
    if (!reason.value.trim())
      throw Error("Enter the reason for this adjustment.");
    const delta = precision(balance() - item.onHand);
    if (!delta) throw Error("There is no change to record.");
    if (balance() < 0 || balance() > 1e9)
      throw Error("Check the quantity and try again.");
    await ctx.save({
      action: "adjust",
      itemId: item.id,
      delta,
      reason: action.value + " · " + reason.value.trim(),
    });
    ctx.notify("Stock updated. " + balance() + " " + item.unit + " on hand.");
  });
}

export async function archiveItem(ctx, item) {
  const restoring = item.archived;
  if (
    !restoring &&
    (item.onHand ||
      item.inProduction > 0 ||
      ctx.state.orders.some(
        (order) =>
          ["draft", "ordered", "partial"].includes(order.status) &&
          order.lines.some((line) => line.stockId === item.id),
      ))
  ) {
    await window.BSConfirmation.open({
      title: "Archive unavailable",
      message:
        item.inProduction > 0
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
