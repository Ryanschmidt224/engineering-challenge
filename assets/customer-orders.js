import { tracedIntegration, unresolvedTests } from "./integration-trace.js";
import { integrationPicker } from "./integration-picker.js";
import { shippable, shippingReadiness } from "./shipping-model.js";
import { serviceWait } from "./service-prerequisite.js";
import { shipmentPicker } from "./shipment-picker.js";
import { openLabel, purchaseOverview, withDetail } from "./trade-register.js";
import { registerFilter, registerTabs } from "./register-tabs.js";
import { protectDraft } from "./inventory-draft.js";
import { lineAmount, usd } from "./purchase-cost.js";
import { orderProgress } from "./order-progress.js";
import { appendSale } from "./sales-invoices.js";
import { customerCoverage, orderStockLines } from "./order-schedule.js";
import { orderTabs } from "./order-tabs.js";
import { quoteControl } from "./quote-control.js";
import { workOrderHref } from "./part-links.js";
import { orderDirectory } from "./order-directory.js";
import { node } from "./workshop-ui.js";
import {
  buildStockTotals,
  purchaseQuantity,
  replenishmentQuantity,
} from "./work-order-stock.js";
import { stockLocations, configurationPicks } from "./stock-locations.js";

const { button } = window.BSUI;
const fmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const number = (n) => fmt.format(n);
const round = (n) => Math.round(n * 10000) / 10000;
const due = (order) =>
  round(order.quantity - order.fulfilled - order.cancelled);
const unitStep = (unit) =>
  unit.normalize("NFKC").trim().toLowerCase() === "pcs" ? "1" : "0.0001";
const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const stamp = (value) => date.format(new Date(value));
const ref = (item) =>
  [item.sku, item.description || item.name].filter(Boolean).join(" · ");
const stockLink = (id) =>
  "/inventory.html?stock=" + encodeURIComponent(id) + "#stock";
const makeLink = (id) =>
  "/inventory.html?" + new URLSearchParams({ make: id }) + "#manufacturing";

function link(title, href) {
  const a = node("a", title);
  a.href = href;
  return a;
}
function input(host, label, choices, length) {
  const field = node("label", label),
    control = node(choices ? "select" : "input", "", "ui-control");
  if (choices) for (const [k, v] of choices) control.add(new Option(v, k));
  if (length) control.maxLength = length;
  control.required = true;
  field.append(control);
  host.append(field);
  return control;
}
function qtyInput(host, label, unit, max = 1e9) {
  const inputQty = input(host, label);
  inputQty.type = "number";
  inputQty.min = inputQty.step = unitStep(unit);
  inputQty.max = String(max);
  return inputQty;
}
function action(form, label, ctx, value, draft) {
  const b = button(label, null, { variant: "primary" });
  b.type = "submit";
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!form.reportValidity() || b.disabled) return;
    b.disabled = true;
    // Don't let the user edit an order after its values have been sent.
    // A rejected or unconfirmed write still needs the same leave protection.
    if (draft) form.inert = true;
    try {
      await ctx.save(value());
      draft?.clear();
    } catch (error) {
      if (draft) form.inert = false;
      ctx.showError(error);
      b.disabled = false;
    }
  };
  return b;
}

function purchasePreview(rules, { state, features }, item, projected, drafts) {
  const buyer = state.team.people.find(
    (person) => person.id === item.buyerId && !person.archived,
  );
  const vendor = state.team.vendors.find(
    (entry) => entry.id === item.vendorId && !entry.archived,
  );
  // A draft reduces the next proposal, never the projected stock balance.
  const pending = (drafts.get(item.id) || 0) / 10000;
  const toBuy = purchaseQuantity(item, projected, pending);
  rules.append(
    node(
      "span",
      "Reorder point " +
        number(item.minStock) +
        (item.targetStock
          ? " · Target stock " + number(item.targetStock)
          : " · Purchase quantity " + number(item.purchaseQty)),
    ),
  );
  if (pending)
    rules.append(
      link(
        number(pending) + " " + item.unit + " in draft POs",
        "/inventory.html#orders",
      ),
    );
  if (!toBuy) return;
  const qty = number(toBuy) + " " + item.unit;
  rules.append(
    node(
      "strong",
      !features.team
        ? vendor
          ? "Review a draft PO for " + qty + " from " + vendor.name + "."
          : "Choose an active vendor in Inventory to draft a PO for " +
            qty +
            "."
        : buyer && vendor
          ? "A draft PO for " +
            qty +
            " from " +
            vendor.name +
            " will go to " +
            buyer.name +
            " for review."
          : "Choose an active purchasing owner and vendor in Inventory to draft a PO for " +
            qty +
            ".",
    ),
  );
}

function orderForm(ctx, items, source, drafts, onClose) {
  const { state } = ctx;
  const form = node("form", "", "customer-card");
  const heading = node(
    "h2",
    source === "internal" ? "New internal order" : "New customer order",
    "customer-head",
  );
  const controls = node("div", "", "customer-fields");
  const draft = protectDraft(controls, "order");
  const name = input(
    controls,
    source === "internal" ? "Requested by" : "Customer",
    null,
    120,
  );
  const reference = input(controls, "Reference", null, 80);
  if (source === "customer") reference.placeholder = "Customer PO or reference";
  const deadline =
    source === "customer" && input(controls, "Customer due date");
  if (deadline) deadline.type = "date";
  const stock = input(controls, "Stock item", [
    ["", "Select a stock item…"],
    ...items.map((item) => [item.id, ref(item) + " · " + item.unit]),
  ]);
  if (items.length === 1) stock.value = items[0].id;
  const quantity = qtyInput(controls, "Qty", "pcs");
  quantity.value = "1";
  const unitPrice = source === "customer" && input(controls, "Unit price ($)");
  if (unitPrice) {
    unitPrice.type = "number";
    unitPrice.min = "0";
    unitPrice.step = "0.01";
    unitPrice.placeholder = "Optional";
    unitPrice.required = false;
  }
  const detail = node("div", "", "customer-impact");
  detail.setAttribute("aria-live", "polite");
  const actions = node("div", "", "customer-actions");
  const lines = new Set();
  const addLine = button("+ Add line", () => {
    const row = node("div", "", "customer-fields");
    const item = input(row, "Stock item", [
      ["", "Select a stock item…"],
      ...items.map((i) => [i.id, ref(i) + " · " + i.unit]),
    ]);
    const qty = qtyInput(row, "Qty", "pcs");
    qty.value = "1";
    item.onchange = () => {
      qty.min = qty.step = unitStep(
        items.find((i) => i.id === item.value)?.unit || "pcs",
      );
    };
    const price = unitPrice && unitPrice.cloneNode();
    if (price) {
      price.value = "";
      const label = node("label", "Unit price ($)");
      label.append(price);
      row.append(label);
    }
    const line = () => ({
      stockId: item.value,
      quantity: qty.valueAsNumber,
      ...(price &&
        price.value !== "" && {
          unitCents: Math.round(price.valueAsNumber * 100),
        }),
    });
    lines.add(line);
    row.append(
      button("Remove line", () => {
        lines.delete(line);
        row.remove();
      }),
    );
    controls.append(row);
    item.focus();
  });
  actions.append(addLine);
  const save = action(
    form,
    "Record order",
    ctx,
    () => ({
      action: "recordCustomerOrder",
      ...(lines.size && { extraLines: Array.from(lines, (line) => line()) }),
      source,
      name: name.value,
      reference: reference.value,
      ...(deadline && { dueDate: deadline.value }),
      ...(unitPrice &&
        unitPrice.value !== "" && {
          unitCents: Math.round(unitPrice.valueAsNumber * 100),
        }),
      stockId: stock.value,
      quantity: quantity.valueAsNumber,
    }),
    draft,
  );
  const explanation = node("span", "", "customer-prediction");
  actions.append(
    explanation,
    button(
      "Cancel",
      async () => {
        if (await draft.leave()) onClose();
      },
      { variant: "quiet" },
    ),
    save,
  );
  form.append(heading, controls, detail, actions);
  let priorImpact;
  function impact() {
    // Leaving Qty fires change just before the next click. Keep the quote
    // control mounted when input already drew the same stock and quantity.
    const currentImpact = JSON.stringify([
      stock.value,
      quantity.value,
      deadline?.value,
    ]);
    if (currentImpact === priorImpact) return;
    priorImpact = currentImpact;
    const item = items.find((row) => row.id === stock.value);
    detail.replaceChildren();
    detail.hidden = !item;
    if (item) quantity.min = quantity.step = unitStep(item.unit);
    const q = quantity.valueAsNumber;
    if (!item || !quantity.validity.valid) {
      explanation.textContent = item
        ? "Enter a valid quantity to see the stock impact."
        : ctx.features.automation
          ? "Choose a part to preview its stock and reorder point."
          : "Choose a part to preview its stock.";
      return;
    }
    const figures = node("div", "", "customer-figures");
    function fact(caption, before, after = before) {
      const group = node("div"),
        value = node("strong");
      if (after !== before)
        value.append(node("span", number(before) + " → ", "muted"));
      value.append(number(after));
      group.append(node("span", caption, "muted"), value);
      figures.append(group);
    }
    const reserve = Math.min(q, Math.max(0, item.available));
    const projected = round(item.projected - q);
    fact("On hand", item.onHand);
    fact("Available", item.available, round(item.available - reserve));
    if (item.softReserved)
      fact(
        "Held for plans",
        item.softReserved,
        Math.min(item.softReserved, round(item.available - reserve)),
      );
    if (item.planned) fact("Planned output", item.planned);
    const purchasing =
      ctx.features.automation &&
      ctx.features.purchasing &&
      !item.made &&
      (!item.projectId || item.purchased) &&
      item.purchaseQty > 0;
    if (purchasing) fact("On order", item.onOrder);
    else fact("In production", item.inProduction);
    fact("Projected", item.projected, projected);
    const rules = node("div", "", "customer-rules");
    if (item.location)
      rules.append(node("span", "Default bin · " + item.location, "muted"));
    rules.append(link("Open inventory", stockLink(item.id)));
    if (purchasing) purchasePreview(rules, ctx, item, projected, drafts);
    else if (ctx.features.automation && item.made && item.reorderQty) {
      const partId =
        item.partId || state.partAliases?.[item.projectId + "/" + item.itemId];
      const personId =
        partId &&
        state.manufacturingOwners?.find((row) => row.partId === partId)
          ?.personId;
      const person = state.team.people.find(
        (p) => p.id === personId && !p.archived,
      );
      rules.append(
        node(
          "span",
          "Reorder point " +
            number(item.minStock) +
            (item.targetStock
              ? " · Target stock " + number(item.targetStock)
              : " · Batch size " + number(item.reorderQty)),
        ),
      );
      if (ctx.features.team)
        rules.append(
          link(
            "Manufacturing owner · " + (person?.name || "Unassigned"),
            makeLink(item.id),
          ),
        );
      const toMake = replenishmentQuantity(item, projected);
      if (toMake) {
        const qty = number(toMake) + " " + item.unit;
        rules.append(
          node(
            "strong",
            !ctx.features.team
              ? "Release " + qty + " when material and revision checks pass."
              : person
                ? "Release " +
                  qty +
                  " to " +
                  person.name +
                  " when material and revision checks pass."
                : "Assign a manufacturing owner to release " + qty + ".",
          ),
        );
      }
    } else if (ctx.features.automation && item.made) {
      rules.append(
        node(
          "span",
          "Set a reorder quantity in Inventory to enable replenishment.",
          "muted",
        ),
      );
    }
    detail.append(figures, rules);
    if (source === "customer" && ctx.features.production)
      detail.append(
        quoteControl({ stock: item.id, quantity: q, due: deadline.value }),
      );
    explanation.textContent =
      "Reserve " +
      number(reserve) +
      (q > reserve ? " · Backorder " + number(round(q - reserve)) : "") +
      " " +
      item.unit +
      ". On hand changes when " +
      (source === "internal" ? "issued." : "shipped.");
  }
  form.addEventListener("input", impact);
  form.addEventListener("change", impact);
  impact();
  return form;
}

function releaseStatus({ state, features }, stockId) {
  const box = node("div", "", "customer-release");
  if (!features.automation) return box;
  const released = new Set(state.releasedWorkOrderIds || []);
  const jobs = (state.workOrders || []).filter(
    (job) => released.has(job.id) && job.stockId === stockId,
  );
  const routed = new Set();
  if (features.purchasing) {
    const drafts = new Set(state.draftOrderIds || []);
    for (const order of state.orders) {
      if (!drafts.has(order.id)) continue;
      // Outside services point to a work order instead of finished stock.
      const related = jobs.filter((job) =>
        order.lines.some((line) => line.workOrderId === job.id),
      );
      if (
        !related.length &&
        !order.lines.some((line) => line.stockId === stockId)
      )
        continue;
      for (const job of related) routed.add(job.id);
      box.append(
        link(
          order.number +
            (features.team
              ? " · Draft for " + order.buyer + " to review →"
              : " · Review draft →"),
          "/inventory.html?order=" + encodeURIComponent(order.id) + "#orders",
        ),
      );
    }
    const missing = state.purchaseNeeds?.find(
      (row) => row.stockId === stockId && row.quantity > 0,
    );
    if (missing)
      box.append(
        link("Purchase pending · " + missing.reason + " →", stockLink(stockId)),
      );
  }
  for (const job of jobs) {
    const op = job.operations[0];
    box.append(
      link(
        job.number +
          " · " +
          number(job.quantity) +
          " " +
          job.unit +
          " released" +
          (features.team && op?.assignee ? " to " + op.assignee : ""),
        workOrderHref(job.id),
      ),
    );
    if (routed.has(job.id)) continue;
    const params = new URLSearchParams({ workOrderId: job.id });
    if (features.team && op?.assigneeId) params.set("person", op.assigneeId);
    box.append(link("View operation →", "/tasks.html?" + params));
  }
  const held = state.replenishment?.find(
    (row) => row.stockId === stockId && row.quantity > 0,
  );
  if (held)
    box.append(
      link(
        number(held.quantity) + " awaiting release · " + held.reason + " →",
        makeLink(stockId),
      ),
    );
  return box;
}

// Engineering numbers on the signed offer and the SKU on a stock label
// can differ. Show both so picking never depends on recognizing the name.
function partLabel(part, items) {
  const sku = items.get(part.stockId)?.sku;
  return [
    ref(part),
    part.partRevision && "Rev " + part.partRevision,
    sku && sku !== part.sku && "Stock " + sku,
  ]
    .filter(Boolean)
    .join(" · ");
}

function configurationDetails(order, allocations, items) {
  const box = node("section", "", "sale-panel");
  const configuration = order.configuration;
  box.append(
    node(
      "strong",
      configuration.kind +
        " · " +
        configuration.number +
        " · Revision " +
        configuration.revision,
    ),
  );
  // The accepted selection is an order record. Renaming or retiring an
  // offering cannot change the pick list for an existing order.
  for (const part of orderStockLines(order)) {
    const held = allocations.get(part.allocationKey) || 0;
    const needed = due(part);
    const row = node("div", "", "customer-rules");
    row.append(
      link(partLabel(part, items), stockLink(part.stockId)),
      node("span", number(part.per) + " " + part.unit + " each"),
    );
    if (needed) {
      row.append(
        node("span", number(held) + " of " + number(needed) + " reserved"),
      );
      if (held < needed)
        row.append(
          node(
            "strong",
            number(round(needed - held)) + " short",
            "customer-waiting",
          ),
        );
    }
    box.append(row);
  }
  return box;
}

function integrationPanel(order, reserved, ctx) {
  const form = node("form", "", "customer-actions");
  const numberLabel = order.integration?.number || "WO-INT-" + order.sequence;
  const ready = shippable(ctx.state, order, reserved);
  const pending = reserved - ready;
  form.append(
    node("strong", numberLabel + " · Integration and test"),
    node(
      "span",
      ready + " passed and ready to ship · " + pending + " ready for testing",
    ),
  );
  if (pending > 0 && ctx.can("recordIntegration")) {
    const amount = qtyInput(form, "Test quantity", "pcs", pending);
    const traced = tracedIntegration(ctx.state, order);
    amount.value = String(traced ? 1 : pending);
    amount.readOnly = traced;
    const testPicks = traced
      ? shipmentPicker(form, ctx.state, order, 1, "test")
      : null;
    const result = input(form, "Test result", [
      ["", "Choose a result"],
      ["pass", "Pass"],
      ["fail", "Fail"],
    ]);
    const notes = input(form, "Test note", null, 500);
    notes.required = false;
    form.append(
      action(form, "Record result", ctx, () => ({
        action: "recordIntegration",
        customerOrderId: order.id,
        quantity: amount.valueAsNumber,
        result: result.value,
        ...testPicks?.(),
        note: notes.value.trim(),
      })),
    );
  }
  return form;
}

function shipConfiguration(form, order, reserved, ctx, items) {
  const amount = qtyInput(form, "Ship qty", "pcs", reserved);
  amount.value = String(reserved);
  let trace;
  const preview = node("div");
  preview.setAttribute("aria-live", "polite");
  const submit = action(form, "Ship order", ctx, () => ({
    action: "fulfillCustomerOrder",
    customerOrderId: order.id,
    quantity: amount.valueAsNumber,
    ...trace(),
  }));
  function draw() {
    preview.replaceChildren();
    submit.disabled = true;
    if (!amount.validity.valid) return;
    try {
      const picks = configurationPicks(
        order.configuration,
        items,
        amount.valueAsNumber,
      );
      preview.append(node("strong", "Pick for this shipment"));
      for (const { part, quantity, location } of picks)
        preview.append(
          node(
            "div",
            partLabel(part, items) +
              " · " +
              number(quantity) +
              " " +
              part.unit +
              " · " +
              (location || "Default bin"),
            "customer-rules",
          ),
        );
      preview.append(
        node(
          "div",
          order.configuration.kind === "Assembly"
            ? "Ship after integration and test. Shipping deducts all listed components."
            : "Ship after packing and inspection. Shipping deducts all listed components.",
          "muted",
        ),
      );
      trace = tracedIntegration(ctx.state, order)
        ? integrationPicker(preview, order, amount.valueAsNumber, items)
        : shipmentPicker(preview, ctx.state, order, amount.valueAsNumber);
      submit.disabled = false;
    } catch (error) {
      preview.append(node("span", error.message, "customer-waiting"));
    }
  }
  amount.oninput = draw;
  draw();
  form.append(preview, submit);
}

// A plan may still be useful for stock or another customer. Keep that
// decision explicit, and keep the link after cancellation removes coverage.
function reviewPlans(host, state, order) {
  for (const plan of state.plannedOrders || []) {
    if (
      plan.customerOrderId !== order.id ||
      plan.releasedAt ||
      plan.cancelledAt
    )
      continue;
    const review = node(
      "div",
      "This plan can still hold material. ",
      "customer-waiting",
    );
    review.append(
      link(
        "Cancel or repurpose " + plan.number,
        "/inventory.html?" +
          new URLSearchParams({ make: plan.stockId, reviewPlan: plan.id }) +
          "#manufacturing",
      ),
    );
    host.append(review);
  }
}

function fulfillment(order, item, reserved, ctx, items) {
  const internal = order.source === "internal";
  const form = node("form", "", "customer-actions");
  const cancel = button(
    order.fulfilled ? "Cancel remaining quantity" : "Cancel order",
    () => {
      const warning = node(
        "span",
        "Cancel " +
          number(due(order)) +
          " " +
          order.unit +
          (ctx.features.purchasing
            ? "? Review existing work orders and purchase orders separately."
            : "? Review existing work orders separately."),
      );
      if (order.integration && unresolvedTests(order).length)
        warning.append(
          " Serials from unresolved failed systems stay on hold until a passing component test is recorded.",
        );
      const keep = button("Keep order", () => {
        form.replaceChildren(...controls);
        cancel.focus();
      });
      const confirm = button(
        "Confirm cancellation",
        async () => {
          keep.disabled = confirm.disabled = true;
          try {
            await ctx.save({
              action: "cancelCustomerOrder",
              customerOrderId: order.id,
            });
          } catch (error) {
            ctx.showError(error);
            keep.disabled = confirm.disabled = false;
          }
        },
        { variant: "danger" },
      );
      form.replaceChildren(warning, keep, confirm);
      reviewPlans(form, ctx.state, order);
      keep.focus();
    },
    { variant: "quiet" },
  );
  const mayShip = ctx.can(
    "fulfillCustomerOrder",
    internal ? { internal } : undefined,
  );
  const hold = order.serviceOnly && serviceWait(ctx.state, order);
  if (hold)
    form.append(
      node("span", hold, "customer-waiting"),
      link(
        "Open equipment line " + order.requiresLine,
        "/inventory.html?customerOrder=" +
          encodeURIComponent(order.requiresOrderId) +
          "#customer-orders",
      ),
    );
  else if (!mayShip)
    form.append(
      node(
        "span",
        internal ? "Inventory issues stock." : "Shipping records fulfillment.",
        "muted",
      ),
    );
  else if (order.serviceOnly) {
    const amount = qtyInput(form, "Quantity delivered", order.unit, due(order));
    amount.value = String(due(order));
    form.append(
      action(form, "Record delivery", ctx, () => ({
        action: "fulfillCustomerOrder",
        customerOrderId: order.id,
        quantity: amount.valueAsNumber,
      })),
    );
  } else if (reserved && order.configuration) {
    const passed = shippable(ctx.state, order, reserved);
    if (passed) shipConfiguration(form, order, passed, ctx, items);
    else
      form.append(
        node("span", "Pass integration and test to ship.", "customer-waiting"),
      );
  } else if (reserved && item) {
    const bins = stockLocations(item).filter((b) => b.quantity > 0);
    // An unnamed default bin is valid. Bind options by their original index.
    const bin = input(
      form,
      "From location",
      bins.map((b, i) => [
        i,
        (b.location || "Default") +
          " · " +
          number(b.quantity) +
          " " +
          item.unit,
      ]),
    );
    const quantity = qtyInput(
      form,
      internal ? "Issue qty" : "Ship qty",
      order.unit,
    );
    const pick = node("div");
    let trace;
    function drawTrace() {
      pick.replaceChildren();
      pick.hidden = true;
      if (!quantity.validity.valid) return;
      trace = shipmentPicker(pick, ctx.state, order, quantity.valueAsNumber);
      pick.hidden = !pick.childElementCount;
    }
    quantity.oninput = drawTrace;
    function setMax() {
      const max = Math.min(reserved, bins[Number(bin.value)]?.quantity ?? 0);
      quantity.max = quantity.value = String(max);
      drawTrace();
    }
    bin.onchange = setMax;
    setMax();
    const submit = action(
      form,
      internal ? "Issue stock" : "Ship order",
      ctx,
      () => ({
        action: "fulfillCustomerOrder",
        customerOrderId: order.id,
        quantity: quantity.valueAsNumber,
        location: bins[Number(bin.value)].location,
        ...trace(),
      }),
    );
    form.append(pick, submit);
  } else
    form.append(
      node(
        "span",
        "Waiting for stock. Linked builds go to their order first, then shared stock goes to the oldest order.",
        "muted",
      ),
    );
  if (ctx.can("cancelCustomerOrder", internal ? { internal } : undefined))
    form.append(cancel);
  const controls = [...form.children];
  return form;
}

function orderEntry(ctx, order, allocations, items, coverage) {
  const allocated = allocations.get(order.id) ?? 0;
  const item = items.get(order.stockId);
  const root = node("details", "", "customer-entry");
  const remaining = due(order);
  const waiting = order.serviceOnly ? 0 : round(remaining - allocated);
  const status =
    remaining && allocated && shippable(ctx.state, order, allocated) < allocated
      ? "Testing required"
      : order.cancelled
        ? "Cancelled"
        : order.serviceOnly
          ? !remaining
            ? "Delivered"
            : order.fulfilled
              ? "Partial"
              : "Open"
          : !remaining
            ? order.source === "internal"
              ? "Issued"
              : "Shipped"
            : waiting
              ? "Backordered"
              : order.fulfilled
                ? "Partial"
                : "Reserved";
  const statusLabel = node("span", status);
  if (waiting) statusLabel.className = "customer-waiting";
  if (order.dueDate)
    statusLabel.append(node("small", " · Due " + order.dueDate));
  const summary = node("summary", "", "customer-line");
  const body = node("div", "", "customer-body");
  const info = node("div", "", "customer-rules");
  info.append(
    node(
      "span",
      stamp(order.createdAt) +
        " · " +
        order.by +
        " · " +
        number(remaining) +
        " " +
        order.unit +
        " open",
    ),
    order.serviceOnly
      ? node("span", "Custom work")
      : order.configuration
        ? node("span", "Configured " + order.configuration.kind.toLowerCase())
        : link("Open inventory", stockLink(order.stockId)),
  );
  const salesNumber =
    order.source === "customer"
      ? order.salesNumber || "SO-" + order.sequence
      : "";
  if (salesNumber) {
    info.prepend(
      node("strong", salesNumber),
      node("span", "Customer PO or reference · " + order.reference),
    );
    if (order.unitCents != null)
      info.append(
        node(
          "span",
          usd(order.unitCents) + " each · " + usd(lineAmount(order)) + " total",
        ),
      );
  }
  body.append(info);
  const sale = order.source === "customer";
  const progressHost = sale ? node("div", "", "record-pages") : body;
  const shipping = sale ? node("div") : body;
  const invoices = sale && order.quoteId ? node("div") : null;
  const log = sale ? node("div") : body;
  if (order.configuration)
    progressHost.append(configurationDetails(order, allocations, items));
  if (remaining && order.configuration?.kind === "Assembly")
    progressHost.append(integrationPanel(order, allocated, ctx));
  for (const { job, quantity } of coverage || []) {
    const planned = job.recordType === "plannedWorkOrder";
    info.append(
      link(
        job.number +
          " · " +
          number(quantity) +
          " " +
          job.unit +
          (planned ? " planned" : " in production"),
        planned ? makeLink(job.stockId) : workOrderHref(job.id),
      ),
    );
  }
  if (order.source === "customer") {
    if (order.serviceOnly) {
      const progress = node("details", "", "sale-panel");
      progress.append(
        node(
          "summary",
          "Order progress · " +
            number(order.fulfilled) +
            " of " +
            number(order.quantity) +
            " " +
            order.unit +
            " delivered",
        ),
        node(
          "p",
          order.description +
            " · " +
            order.leadDays +
            " workdays" +
            (order.requiresLine
              ? " after line " + order.requiresLine + " is ready"
              : " quoted") +
            ". Record delivery as the work is completed.",
        ),
      );
      progressHost.append(progress);
    } else progressHost.append(orderProgress(root, ctx, order, allocated));
    // Build printable invoices only for the customer the user actually
    // opens. Large order histories should not render every document at once.
    if (invoices) {
      root.addEventListener("toggle", () => {
        if (root.open && !invoices.childElementCount)
          appendSale(invoices, order, ctx);
      });
    }
  }
  if (sale && remaining && ctx.can("editCustomerOrder")) {
    const editor = node("form", "", "customer-actions");
    const deadline = input(editor, "Promised date");
    deadline.type = "date";
    deadline.value = order.dueDate || "";
    editor.append(
      action(editor, "Save due date", ctx, () => ({
        action: "editCustomerOrder",
        customerOrderId: order.id,
        dueDate: deadline.value,
      })),
    );
    progressHost.append(editor);
  }
  if (remaining)
    shipping.append(fulfillment(order, item, allocated, ctx, items));
  else if (order.cancelled) reviewPlans(progressHost, ctx.state, order);
  const past = {
    integration: "Tested",
    deliver: "Delivered",
    issue: "Issued",
    ship: "Shipped",
    cancel: "Cancelled",
  };
  for (const event of order.history) {
    log.append(
      node(
        "div",
        [
          stamp(event.at),
          event.kind === "reschedule"
            ? "Due date " +
              (event.previous ? event.previous + " → " : "") +
              event.dueDate
            : past[event.kind] +
              " " +
              number(event.quantity) +
              " " +
              order.unit,
          event.kind === "integration" &&
            [
              event.number,
              event.result === "pass" ? "Passed" : "Failed",
              event.note,
            ]
              .filter(Boolean)
              .join(" · "),
          ...(event.tracePicks || event.testedPicks || []).map((row) =>
            [
              items.get(row.stockId)?.sku,
              row.number || "Opening or outside stock",
              row.lot && "Lot " + row.lot,
              row.serials.length
                ? "S/N " + row.serials.join(", ")
                : "Qty " + number(row.quantity),
            ]
              .filter(Boolean)
              .join(" · "),
          ),
          event.location,
          event.by,
        ]
          .filter(Boolean)
          .join(" · "),
        "muted",
      ),
    );
  }
  if (sale)
    orderTabs(
      root,
      body,
      order,
      progressHost,
      remaining && shipping,
      invoices,
      log,
    );
  root.append(summary, body);
  root.open =
    (ctx.state.customerOrderId ||
      new URLSearchParams(location.search).get("customerOrder")) === order.id;
  const values = {
    number:
      order.reference +
      (order.quoteLineNo ? " · Line " + order.quoteLineNo : ""),
    salesNumber,
    name: order.name,
    item: ref(order),
    qty: order.quantity,
    reserved: allocated,
    waiting,
    fulfilled: order.fulfilled,
    status,
    unit: order.unit,
    created: order.createdAt,
  };
  return {
    id: order.id,
    card: root,
    line: summary,
    link: summary,
    partId: item?.partId,
    partName: item?.name,
    values,
    cells: {
      ...values,
      number: salesNumber
        ? withDetail(node("strong", salesNumber), values.number)
        : node("strong", values.number),
      name:
        salesNumber && order.unitCents != null
          ? withDetail(
              order.name,
              usd(lineAmount(order)) +
                (order.quoteLineNo ? " line total" : " total"),
            )
          : order.name,
      qty: number(order.quantity),
      reserved: order.serviceOnly ? "—" : number(allocated),
      waiting: order.serviceOnly ? "—" : number(waiting),
      fulfilled: number(order.fulfilled),
      status: statusLabel,
      created: stamp(order.createdAt),
    },
  };
}

// Reuse the actual order editor so shipping and accounting always apply
// the same trace, quantity, revision and department checks as Sales.
export function renderShipping(host, ctx, tab, label) {
  const query = new URLSearchParams(location.search);
  const id = query.get("customerOrder");
  const order = ctx.state.customerOrders.find(
    (o) => o.id === id && o.source === "customer",
  );
  const backUrl = new URL("/inventory.html#" + tab, location.origin);
  if (query.has("stage")) backUrl.searchParams.set("stage", query.get("stage"));
  const back = link("Back to " + label, backUrl.href);
  host.classList.add("trade-home");
  host.replaceChildren(back);
  if (!order) {
    host.append(
      node("p", "That customer order is unavailable.", "customer-waiting"),
    );
    return;
  }
  const { allocations } = buildStockTotals(ctx.state);
  const items = new Map(ctx.state.items.map((i) => [i.id, i]));
  const { card, line, values } = orderEntry(ctx, order, allocations, items);
  line.className = "trade-bar";
  line.append(
    node("strong", values.salesNumber),
    node("strong", values.name),
    node("span", values.item),
    node("span", values.status, "trade-badge"),
  );
  card.classList.add("trade-register");
  card.open = true;
  host.append(card);
}

export async function renderCustomerOrders(host, ctx, source) {
  const { state } = ctx;
  const orders = (state.customerOrders || [])
    .filter((o) => o.source === source)
    .sort((a, b) => b.sequence - a.sequence);
  const items = state.items
    .filter((i) => !i.archived)
    .sort((a, b) => ref(a).localeCompare(ref(b), undefined, { numeric: true }));
  const byId = new Map(items.map((i) => [i.id, i]));
  // Named builds stay with their sale. Shared stock follows FIFO across tabs.
  const { allocations, drafts } = buildStockTotals(state);
  const editor = node("div", "", "customer-order-editor");
  const add = button(
    "New order",
    () => {
      if (editor.childElementCount) return;
      open(true);
      editor.querySelector("input, a")?.focus();
    },
    { variant: "primary" },
  );
  const mayAdd = ctx.can(
    "recordCustomerOrder",
    source === "internal" ? { internal: true } : undefined,
  );
  function open(yes) {
    add.hidden = yes || !mayAdd;
    editor.replaceChildren();
    if (!yes || !mayAdd) return;
    if (!items.length) {
      editor.append(
        node("p", "Add an inventory item before recording an order."),
        link("Open inventory", "/inventory.html#stock"),
      );
      return;
    }
    editor.append(
      orderForm(ctx, items, source, drafts, () => {
        showStage(0);
        add.focus();
      }),
    );
  }
  const selling = source === "customer";
  open(
    !orders.length &&
      (!selling || !ctx.features.purchasing || !state.orders.length),
  );
  const title = node("div", "", "customer-toolbar");
  const filter = node("input", "", "ui-control");
  filter.type = "search";
  filter.placeholder = "Reference, name or item…";
  filter.setAttribute("aria-label", "Search orders");
  const status = node("select", "", "ui-control");
  status.setAttribute("aria-label", "Order status");
  status.add(new Option("All statuses", ""));
  const ledger = node("div", "", "customer-card");
  let mode = 2;
  let draw;
  const openOrders = orders.filter((o) => due(o) > 0);
  const ready = new Set(
    openOrders
      .filter((o) => shippingReadiness(state, o, allocations).ready)
      .map((o) => o.id),
  );
  const openIds = new Set(openOrders.map((o) => o.id));
  // Keep completed and cancelled rows visible after a save or a return
  // from another tab. Open and Ready are deliberate queue filters.
  const root = host;
  root.replaceChildren();
  root.classList.toggle("trade-home", selling);
  if (selling) {
    const panel = node("div");
    host = node("section", "", "trade-register trade-customers");
    host.setAttribute("aria-label", "Customer orders");
    const bar = node("div", "", "trade-bar");
    const view = registerFilter(
      "Order view",
      [
        openLabel(openOrders),
        "Ready to ship (" + ready.size + ")",
        "All orders",
      ],
      mode,
      (i) => {
        mode = i;
        status.value = "";
        if (draw) render();
      },
    );
    bar.append(
      filter,
      view,
      status,
      add,
      link("Example order", "/inventory.html?example=DG100"),
    );
    host.append(bar);
    panel.append(host);
    const views = [
      {
        key: "customer-orders",
        title: "Customer orders",
        icon: "person",
        count: openOrders.length,
        panel,
      },
    ];
    if (ctx.features.purchasing) views.push(purchaseOverview(ctx));
    const params = new URLSearchParams(location.search);
    const vendor =
      params.get("queue") === "vendor-orders" && !params.has("customerOrder");
    registerTabs(
      root,
      ctx,
      views,
      vendor && ctx.features.purchasing ? "vendor-orders" : "customer-orders",
    );
  } else title.append(filter, status);
  const stages = node("div", "", "trade-tabs");
  const working = button("◷ In Process", () => showStage(0));
  const complete = button("✓ Complete", () => showStage(3));
  // Keep the internal register on the same stage across reloads without adding history entries.
  function rememberStage(index) {
    if (selling) return;
    const url = new URL(location.href);
    if (index === 3) url.searchParams.set("stage", "complete");
    else url.searchParams.delete("stage");
    if (url.href !== location.href)
      history.replaceState(history.state, "", url);
  }
  async function showStage(index) {
    const pending = editor.querySelector(
      "[data-inventory-draft]",
    )?.inventoryDraft;
    if (pending && !(await pending.leave())) return;
    mode = index;
    rememberStage(index);
    open(false);
    editor.hidden = false;
    ledger.hidden = title.hidden = false;
    for (const el of [working, complete, add])
      el.setAttribute(
        "aria-pressed",
        String(el === (index === 0 ? working : complete)),
      );
    status.value = "";
    if (draw) render();
  }
  add.setAttribute("aria-label", "New order");
  add.textContent = "+ Create New";
  add.className = "";
  add.onclick = () => {
    rememberStage(0);
    add.hidden = false;
    ledger.hidden = title.hidden = true;
    for (const el of [working, complete, add])
      el.setAttribute("aria-pressed", String(el === add));
  };
  if (mayAdd) stages.append(add);
  stages.append(working, complete);
  host.prepend(stages);
  if (editor.childElementCount) {
    add.hidden = false;
    add.setAttribute("aria-pressed", "true");
    ledger.hidden = title.hidden = true;
  } else if (!selling)
    showStage(
      new URLSearchParams(location.search).get("stage") === "complete" ? 3 : 0,
    );
  else working.setAttribute("aria-pressed", String(mode === 0));

  host.append(editor);
  if (state.customerOrderId) {
    const row = orders.find((o) => o.id === state.customerOrderId);
    if (row && !row.serviceOnly) {
      for (const part of orderStockLines(row)) {
        const status = releaseStatus(ctx, part.stockId);
        if (status.childElementCount) {
          if (row.configuration) status.prepend(node("strong", ref(part)));
          host.append(status);
        }
      }
    }
  }
  host.append(title, ledger);
  draw = await orderDirectory({
    directory: "orders",
    title: "Orders",
    toolbar: title,
    list: ledger,
    render,
    internal: source === "internal",
    photos: orders.some((o) => byId.get(o.stockId)?.partId),
  });
  if (!draw) return;
  // Keep expanded forms, locations and entered quantities through a column change.
  // A backorder may already have a build. Show its source before suggesting
  // more work, and keep planned coverage separate from shippable pieces.
  const bySale = new Map();
  if (source === "customer") {
    const coverage = customerCoverage(state, allocations);
    for (const job of [
      ...(state.workOrders || []),
      ...(state.plannedOrders || []),
    ])
      for (const row of coverage.get(job.id) || []) {
        const rows = bySale.get(row.customerOrderId) || [];
        rows.push({ job, quantity: row.quantity });
        bySale.set(row.customerOrderId, rows);
      }
  }
  const records = orders.map((o) =>
    orderEntry(ctx, o, allocations, byId, bySale.get(o.id)),
  );
  for (const name of new Set(records.map((row) => row.values.status)))
    status.add(new Option(name, name));
  function render() {
    const query = filter.value.trim().toLocaleLowerCase();
    const matches = records.filter(
      ({ id, values: v }) =>
        (mode === 3
          ? !openIds.has(id)
          : mode === 2 || (mode === 0 ? openIds : ready).has(id)) &&
        (!status.value || status.value === v.status) &&
        [v.name, v.number, v.item, v.salesNumber]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query),
    );
    draw(
      matches,
      node(
        "div",
        orders.length
          ? "No matching orders."
          : "No orders yet. The oldest open order receives shared stock first.",
        "customer-body",
      ),
    );
  }
  filter.oninput = status.onchange = render;
  render();
  // A link from an accepted quote must reveal its row even in a long list.
  const destination = new URLSearchParams(location.search).get("customerOrder");
  if (destination && source === "customer" && !state.customerOrderId) {
    const record = records.find((r) => r.id === destination);
    if (record) record.card.scrollIntoView({ block: "nearest" });
    else
      host.prepend(
        node("p", "That customer order is unavailable.", "customer-waiting"),
      );
  }
}
