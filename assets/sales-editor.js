import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { shopDate } from "./order-schedule.js";
import { priorityLabels } from "./manufacturing/lead-time.js";
import { forecast } from "./quote-model.js";
import { branch, status } from "./quote-view.js";
import { priceQuote } from "./sales-model.js";
import {
  action,
  block,
  line,
  note,
  field,
  group,
  dollars,
  qty,
  dateLabel,
  duration,
  snapshot,
  link,
} from "./sales-ui.js";

const costFields = [
  ["margin", "Target gross margin (%)"],
  ["rate", "Shop rate ($/hr)"],
  ["material", "Material and parts ($/unit)"],
  ["setup", "Setup (min/batch)"],
  ["cycle", "Shop time (min/unit)"],
  ["service", "Outside work ($/unit)"],
  ["extra", "Other batch costs ($)"],
];
function delivery(tree, quote, choose, open) {
  const choices = ["standard", "p2", "p1", "filler"].map((priority) => {
    const result = forecast(tree, quote.quantity, priority, quote.date);
    const price = priceQuote(quote, result.fees);
    return { priority, result, price };
  });
  const { price, result } = choices.find((x) => x.priority === quote.priority);
  const metrics = block(
    "sale-metrics",
    line("Quote total", dollars(price.totalCents)),
    line("Unit price", dollars(price.unitCents)),
    line("Gross margin", price.actual.toFixed(1) + "%"),
    line("Estimated ready", dateLabel(result.date)),
  );
  metrics.setAttribute("aria-live", "polite");
  const target = quote.requested;
  const title = block("sale-line", node("h3", "Delivery options"));
  if (target) {
    // An expedite on a non-limiting step may cost more without changing the
    // ready date. Compare complete schedules and exclude unknown rush prices.
    const fit = choices
      .filter(({ result: r }) => r.date && r.date <= target && !r.unpriced)
      .sort((a, b) => a.price.totalCents - b.price.totalCents)[0];
    title.append(
      note(
        fit
          ? "Lowest on-time price · " +
              priorityLabels[fit.priority] +
              " at " +
              dollars(fit.price.totalCents)
          : "No confirmed option meets the request.",
        !fit,
      ),
    );
  }
  const rows = block("sale-options");
  rows.setAttribute("role", "radiogroup");
  rows.setAttribute("aria-label", "Delivery options");
  rows.append(
    block(
      "sale-choice sale-columns",
      ...["Priority", "Lead time", "Ready date", "Rush fee", "Quote total"].map(
        (t) => node("span", t),
      ),
    ),
  );
  for (const { priority, result: r, price: p } of choices) {
    const option = node("label", "", "sale-choice");
    const input = node("input");
    input.type = "radio";
    input.name = "priority";
    input.value = priority;
    input.setAttribute("aria-label", priorityLabels[priority]);
    input.checked = priority === quote.priority;
    input.onchange = () => choose(priority);
    const when = node("span", dateLabel(r.date));
    if (target && r.date) {
      const delta = Math.round(
        (Date.parse(r.date) - Date.parse(target)) / 86400000,
      );
      when.append(
        node(
          "small",
          delta
            ? Math.abs(delta) +
                (Math.abs(delta) === 1 ? " day" : " days") +
                (delta > 0 ? " late" : " early")
            : "On requested date",
          delta > 0 ? "sale-late" : "sale-early",
        ),
      );
    }
    option.append(
      block("sale-radio", input, node("strong", priorityLabels[priority])),
      node("span", duration(r.days)),
      when,
      node(
        "span",
        r.unpriced ? "Confirm fee" : dollars(Math.round(r.fees * 100)),
        "sale-fee",
      ),
      node("strong", r.unpriced ? "Pending" : dollars(p.totalCents)),
    );
    rows.append(option);
  }
  const top = result.top;
  const stock = block(
    "sale-stock",
    line("From stock", qty(top.used)),
    line("Still needed", qty(quote.quantity - top.used)),
    line(tree.purchase ? "To buy" : "To build", qty(top.lot)),
    note(
      qty(tree.onHand ?? 0) +
        " on hand · " +
        qty(tree.reserved || 0) +
        " reserved · " +
        qty(tree.available) +
        " free",
    ),
  );
  const explanation =
    result.days === 0
      ? "Covered by stock"
      : (result.days === null ? "Timing unconfirmed" : "Bottleneck") +
        " · " +
        result.path
          .slice(0, result.path.indexOf(result.limit.row) + 1)
          .map((r) => r.item.sku || r.item.name)
          .concat(status(result))
          .join(" → ");
  const plan = group(
    explanation,
    block(
      "quote-body",
      branch(result.top, result, quote.date),
      note(
        "Eight-hour weekdays. Allow separately for holidays, shop capacity and freight. The highlighted path determines the estimated ready date.",
      ),
    ),
  );
  plan.open = open;
  const view = block(
    "sale-result",
    stock,
    metrics,
    block("sale-panel", title, rows),
    plan,
  );
  if (result.unpriced)
    view.prepend(
      note(
        "Confirm rush fees in Manufacturing before sending. The estimate includes only known costs.",
        true,
      ),
    );
  if (top.lot > quote.quantity - top.used)
    view.append(
      note(
        "The proposed lot includes prior shortages or lot-size rules. Check the batch cost before sending.",
      ),
    );
  return { view, price };
}

export function editor(host, ctx, saved) {
  const date = shopDate();
  const expires = new Date(date + "T12:00:00");
  expires.setDate(expires.getDate() + 30);
  const params = new URLSearchParams(location.search);
  const items = ctx.state.items
    .filter((i) => !i.archived)
    .sort((a, b) =>
      (a.sku || a.name).localeCompare(b.sku || b.name, undefined, {
        numeric: true,
      }),
    );
  if (!items.length) {
    host.append(
      note("Track a part in Inventory before quoting it."),
      link("Open inventory", "/inventory.html#stock"),
    );
    return;
  }
  const q = saved
    ? { ...saved, date }
    : {
        date,
        priority: "standard",
        quantity: 1,
        margin: 30,
        valid: shopDate(expires),
        stockId: params.get("stock") || (items.length === 1 ? items[0].id : ""),
        notes: "Prices in USD. Freight and sales tax excluded.",
      };
  const form = node("form", "", "sale-editor");
  form.onsubmit = (e) => e.preventDefault();
  const fields = block("sale-grid");
  const customer = field(fields, "Customer", q.customer, {
    required: true,
    maxLength: 120,
    placeholder: "Company name",
  });
  const rfq = field(fields, "Customer RFQ", q.rfq, {
    maxLength: 80,
    placeholder: "Optional",
  });
  const requested = field(fields, "Requested ready date", q.requested, {
    type: "date",
  });
  const valid = field(fields, "Valid through", q.valid, {
    type: "date",
    required: true,
    min: date,
  });
  const part = node("select", "", "ui-control");
  part.required = true;
  part.add(new Option("Choose a stock item…", ""));
  for (const item of items)
    part.add(
      new Option(
        [item.sku, item.name, item.unit].filter(Boolean).join(" · "),
        item.id,
      ),
    );
  part.value = q.stockId;
  const wrap = node("label", "Part");
  wrap.append(part);
  const partRow = block("sale-part", wrap);
  const quantity = field(partRow, "Quantity", q.quantity, {
    type: "number",
    required: true,
    max: 1000000,
  });
  const revision = node("span", "", "sale-note");
  partRow.append(revision);
  const costs = block("sale-grid");
  const rates = {};
  for (const [key, name] of costFields)
    rates[key] = field(costs, name, q[key] ?? 0, {
      type: "number",
      min: 0,
      max: key === "margin" ? 90 : 999999,
      step: "0.01",
      required: true,
    });
  const calc = block("sale-calcs");
  const costTitle = node("span");
  const cost = group(
    "Cost & margin",
    costs,
    calc,
    note(
      "Check all costs before sending. Route defaults use the longer of labor or machine time at the shop rate. Include bought components and subassemblies under material and parts. Setup applies once and stock is priced at replacement cost. Rush fees pass through at cost. Unit prices round up to the next cent.",
    ),
  );
  cost.firstChild.append(costTitle);
  const terms = node("textarea", "", "ui-control");
  terms.maxLength = 2000;
  terms.value = q.notes || "";
  terms.rows = 4;
  const termsLabel = node("label", "Included on the customer copy");
  termsLabel.append(terms);
  const output = block("sale-result");
  const statusLine = note("A quote does not reserve stock.");
  const actions = block("sale-actions");
  form.append(
    block("sale-panel", fields, partRow),
    output,
    cost,
    group("Customer terms", termsLabel),
    block("sale-line sale-footer", statusLine, actions),
  );
  host.append(form);
  let tree,
    request = 0;
  function inputs() {
    return {
      ...(q.id && { id: q.id }),
      stockId: part.value,
      customer: customer.value.trim(),
      rfq: rfq.value.trim(),
      requested: requested.value,
      valid: valid.value,
      date,
      quantity: quantity.valueAsNumber,
      priority: q.priority,
      notes: terms.value,
      ...Object.fromEntries(
        Object.entries(rates).map(([key, el]) => [key, el.valueAsNumber]),
      ),
    };
  }
  function save() {
    if (!tree) return;
    if (!form.checkValidity()) {
      if (cost.querySelector(":invalid")) cost.open = true;
      form.reportValidity();
      return;
    }
    return { action: "saveQuote", date, quote: inputs() };
  }
  const draft = action(ctx, "Save draft", save, false);
  const preview = action(ctx, "Customer preview", save, true, "preview");
  actions.append(draft, preview);
  function update() {
    draft.disabled = preview.disabled = !tree;
    costTitle.textContent = "";
    calc.replaceChildren();
    if (!tree) return;
    const open = output.querySelector("details")?.open;
    output.replaceChildren();
    if (!quantity.validity.valid || cost.querySelector(":invalid")) {
      output.append(
        note(
          "Check quantity and pricing fields to refresh this estimate.",
          true,
        ),
      );
      return;
    }
    function select(p) {
      q.priority = p;
      statusLine.textContent = "Unsaved changes · Preview saves a draft.";
      update();
      output.querySelector("input:checked")?.focus({ preventScroll: true });
    }
    try {
      const { view, price } = delivery(tree, inputs(), select, open);
      output.append(view);
      costTitle.textContent =
        " · " +
        dollars(price.costCents) +
        " cost · " +
        dollars(price.profitCents) +
        " profit";
      calc.append(
        ...price.rows.map(([name, cents]) => line(name, dollars(cents))),
        line("Estimated cost", dollars(price.costCents)),
        line("Gross profit", dollars(price.profitCents)),
      );
      if (price.totalCents === 0)
        output.append(
          note("Enter costs under Cost & margin to set a selling price.", true),
        );
    } catch (e) {
      output.append(note(e.message, true));
      draft.disabled = preview.disabled = true;
    }
  }
  async function load(reset) {
    // Ignore an old response if the estimator chose another part meanwhile.
    const ticket = ++request;
    tree = null;
    draft.disabled = preview.disabled = true;
    revision.textContent = "";
    output.replaceChildren();
    const item = items.find((i) => i.id === part.value);
    if (!item) {
      if (saved && !part.value)
        output.append(note("Choose an active stock item to continue.", true));
      return;
    }
    quantity.min = quantity.step =
      item.unit.trim().toLowerCase() === "pcs" ? "1" : "0.0001";
    output.append(note("Checking stock, incoming work and lead times…"));
    try {
      const data = await snapshot(part.value);
      if (ticket !== request || !host.isConnected) return;
      if (data.revision !== ctx.state.revision)
        throw Error("Inventory changed. Refresh before quoting.");
      tree = data.tree;
      revision.textContent = tree.partRevision
        ? "Part rev " + tree.partRevision
        : "";
      if (reset) {
        q.priority = "standard";
        for (const [k, v] of Object.entries(tree.costDefaults || {}))
          if (rates[k]) rates[k].value = v;
        cost.open = true;
      }
      update();
    } catch (error) {
      if (ticket === request)
        output.replaceChildren(
          note(error.message, true),
          button("Retry", () => load(reset)),
        );
    }
  }
  form.oninput = (e) => {
    statusLine.textContent = "Unsaved changes · Preview saves a draft.";
    if (
      e.target === quantity ||
      e.target === requested ||
      cost.contains(e.target)
    )
      update();
  };
  part.onchange = () => load(true);
  void load(!saved);
}
