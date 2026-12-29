import { rushWarning } from "./expedite-note.js";
import { guardQuote, quoteRecovery, sellingPrice } from "./sales-draft.js";
import { matchStock } from "./inventory-client.js";
import { configurationLine } from "./configuration-line.js";
import { coverLoader } from "./configuration-choice.js";
import { node } from "./workshop-ui.js";
import { button, smallButton } from "./ui.js";
import { shopDate } from "./order-schedule.js";
import { priorityLabels } from "./manufacturing/lead-time.js";
import { forecastLines } from "./sales-forecast.js";
import { branch, status } from "./quote-view.js";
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
function delivery(tree, quote, choose, open, radioName, choices) {
  const { price, result } = choices.find((x) => x.priority === quote.priority);
  const metrics = block(
    "sale-metrics",
    line("Line total", dollars(price.totalCents)),
    line("Unit price", dollars(price.unitCents)),
    tree.configured
      ? line(
          "Known component costs",
          dollars(price.costCents - Math.round((result.fees || 0) * 100)),
        )
      : line("Gross margin", price.actual.toFixed(1) + "%"),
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
      ...["Priority", "Lead time", "Ready date", "Rush fee", "Line total"].map(
        (t) => node("span", t),
      ),
    ),
  );
  for (const { priority, result: r, price: p } of choices) {
    const option = node("label", "", "sale-choice");
    const input = node("input");
    input.type = "radio";
    input.name = radioName;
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
    const warning = rushWarning(
      choices.find((x) => x.priority === "standard")?.result,
      r,
    );
    if (warning) when.append(node("small", warning, "sale-late"));
    rows.append(option);
  }
  const top = result.top;
  const stock = tree.configured
    ? block(
        "sale-stock",
        line(
          "To " + (tree.configuration.kind === "Kit" ? "pack" : "assemble"),
          qty(quote.quantity),
        ),
        note(
          "Components share inventory across lines. Expand the lead time tree for net quantities.",
        ),
      )
    : block(
        "sale-stock",
        line("From stock", qty(top.used)),
        line("Still needed", qty(quote.quantity - top.used)),
        line(tree.purchase ? "To buy" : "To build", qty(top.lot)),
        note(
          qty(tree.onHand ?? 0) +
            " on hand · " +
            qty(tree.reserved || 0) +
            " reserved · " +
            qty(top.item.available) +
            " available to this line",
        ),
      );
  const explanation =
    result.days === 0
      ? status(result)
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
  return view;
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
  // A numbered engineering configuration is already a complete assembly.
  // Quote its actual stock once. Recreating its alternatives in the sales
  // configurator would bypass finished stock and reserve components twice.
  let assembly;
  if (!saved && params.has("assembly")) {
    const [projectId, itemId] = params.get("assembly").split("/");
    if (!projectId || !itemId) {
      host.append(
        note("Reopen this configuration from Parts to start the quote.", true),
      );
      return;
    }
    const ref = { projectId, itemId, unit: "pcs" };
    assembly = matchStock(ctx.state, ref, true);
    if (!assembly || assembly.archived) {
      const query = new URLSearchParams({
        project: projectId,
        item: itemId,
        unit: ref.unit,
        assemblyQuote: "1",
      });
      host.append(
        block(
          "sale-panel",
          node(
            "h3",
            assembly?.archived
              ? "Restore this configuration first"
              : "Track this configuration first",
          ),
          note(
            assembly?.archived
              ? "Restore the archived item in Inventory, then reopen the quote from Parts."
              : "Save the numbered assembly in Inventory using pcs. Zero on hand is fine. The quote will open after you save.",
          ),
          link(
            "Open configuration inventory",
            "/inventory.html?" + query + "#stock",
          ),
        ),
      );
      return;
    }
  }
  const recovery = quoteRecovery(ctx.state, saved);
  const q = recovery.recovered ||
    saved || {
      valid: shopDate(expires),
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
  // Keep the existing 30-day offer default for direct previews. The first
  // save opens date editing, including customer requests on individual lines.
  const showDates = !!saved;
  const dates = block("sale-grid");
  const requested = field(dates, "Requested ready date", q.requested, {
    type: "date",
  });
  const valid = field(dates, "Valid through", q.valid, {
    type: "date",
    required: true,
    min: date,
  });
  const terms = node("textarea", "", "ui-control");
  terms.maxLength = 2000;
  terms.value = q.notes || "";
  terms.rows = 4;
  const termsLabel = node("label", "Included on the customer copy");
  termsLabel.append(terms);
  const list = block("sale-result");
  const totals = block("sale-result");
  const statusLine = note("A quote does not reserve stock.");
  const rows = [];
  function save() {
    if (!form.checkValidity()) {
      // A collapsed line can still contain a bad value. Make the first
      // invalid field reachable before the browser moves focus there.
      for (const details of form.querySelectorAll("details:has(:invalid)"))
        details.open = true;
      form.reportValidity();
      return;
    }
    return { action: "saveQuote", date, quote: inputs() };
  }
  function inputs() {
    return {
      ...(saved && { id: saved.id }),
      customer: customer.value.trim(),
      rfq: rfq.value.trim(),
      requested: requested.value,
      valid: valid.value,
      notes: terms.value,
      // Keep the request small and let the server resolve the validated
      // selection again. The draft UI needs a richer local forecast tree.
      lines: rows.map((row) => {
        const input = row.inputs();
        if (input.configuration) {
          const { id, revision, selection } = input.configuration;
          input.configuration = { id, revision, selection };
          delete input.material;
        }
        return input;
      }),
    };
  }
  function draftCommand() {
    // A worksheet is never a priced offer. It lets someone stop with an
    // empty quantity, an unfinished service line or an unavailable part.
    const quote = inputs();
    const worksheet =
      preview.disabled ||
      !form.checkValidity() ||
      !quote.customer ||
      quote.lines.some(
        (line) => line.kind === "service" && (!line.description || !line.unit),
      );
    return { action: "saveQuote", date, quote, worksheet };
  }
  const guard = guardQuote(form, recovery, inputs, () =>
    ctx.save(draftCommand(), "leave"),
  );
  const editing = {
    showError: ctx.showError,
    async save(command, next) {
      form.inert = true;
      try {
        await ctx.save(command, next);
        guard.finish();
      } finally {
        form.inert = false;
      }
    },
  };
  const draft = action(editing, "Save draft", draftCommand, false);
  const preview = action(editing, "Customer preview", save, true, "preview");
  const add = button("Add line", () => insert());
  const cover = coverLoader();
  const configured = button("Configure a build", () =>
    insert({ kind: "configured", quantity: 1 }),
  );
  const setups = ctx.state.configurations?.some((c) => !c.archived);
  const actions = block(
    "sale-actions",
    setups
      ? configured
      : link("Set up configurations", "/inventory.html?setup=all#quotes"),
    add,
  );

  form.append(
    block("sale-panel", fields),
    block("sale-line", node("h3", "Line items"), actions),
    note(
      "Stock is shared across lines. Finished goods are allocated first, then components in line order.",
    ),
    list,
    totals,
    ...(showDates
      ? [block("sale-panel", node("h3", "Quote dates"), dates)]
      : []),
    group("Customer terms", termsLabel),
    block(
      "sale-line sale-footer",
      statusLine,
      block("sale-actions", draft, preview),
    ),
  );
  host.append(form);

  // Share snapshots only inside this draft. Concurrent duplicate lines
  // need the same stock revision and must not trigger duplicate requests.
  const pending = new Map();
  const trees = new Map();
  function load(stockId) {
    if (!pending.has(stockId)) {
      pending.set(
        stockId,
        snapshot(stockId)
          .then((data) => {
            if (data.revision !== ctx.state.revision)
              throw Error("Inventory changed. Refresh before quoting.");
            trees.set(stockId, data.tree);
            return data.tree;
          })
          .catch((error) => {
            pending.delete(stockId);
            throw error;
          }),
      );
    }
    return pending.get(stockId);
  }
  let baseline;
  function dirty() {
    guard.dirty();
    draft.disabled = false;
    // Selects fire input before change, and new rows are inserted after
    // their click handler starts. Compare once those edits have settled.
    queueMicrotask(() => {
      if (baseline && JSON.stringify(inputs()) === baseline) {
        guard.finish();
        draft.disabled = !saved;
        statusLine.textContent = "A quote does not reserve stock.";
      }
    });
    statusLine.textContent = "Unsaved changes · Preview saves a draft.";
  }
  form.oninput = dirty;
  form.onchange = dirty;
  requested.oninput = update;
  function update() {
    for (const row of rows) row.syncRequirement?.();
    const active = rows.filter((row) => row.ready());
    const lines = active.map((row) => ({
      ...row.inputs(),
      lineNo: rows.indexOf(row) + 1,
    }));
    const incomplete = active.length !== rows.length;
    const full = rows.length >= 30;
    configured.disabled = add.disabled = full;
    preview.disabled = rows.some((row) => row.waiting());
    if (
      baseline &&
      !form.hasAttribute("data-unsaved-page-edit") &&
      !form.matches(":focus-within")
    )
      baseline = JSON.stringify(inputs());
    totals.replaceChildren();
    rows.forEach((row, i) => row.number(i + 1, full, rows.length));
    try {
      const estimates = forecastLines(lines, trees, date, true);
      let sum = 0,
        cost = 0,
        ready = date;
      active.forEach((row, i) => {
        const { price, result } = estimates[i];
        sum += price.totalCents;
        cost += price.costCents;
        ready =
          ready && result.date
            ? result.date > ready
              ? result.date
              : ready
            : "";
        row.render(estimates[i]);
      });
      if (![sum, cost].every(Number.isSafeInteger))
        throw Error("Split this quote into smaller totals.");
      if (incomplete) {
        totals.append(
          note("Complete each line to confirm the total and stock allocation."),
        );
      } else if (rows.length > 1) {
        totals.append(
          block(
            "sale-metrics",
            line("Quote total", dollars(sum)),
            line(
              lines.some((l) => l.kind === "configured")
                ? "After known costs"
                : "Gross profit",
              dollars(sum - cost),
            ),
            line(
              lines.some((l) => l.kind === "configured")
                ? "Before final labor"
                : "Gross margin",
              (sum ? ((sum - cost) * 100) / sum : 0).toFixed(1) + "%",
            ),
            line("All lines ready", dateLabel(ready)),
          ),
        );
      }
      if (full)
        totals.append(note("This quote has reached the 30-line limit."));
    } catch (error) {
      // Never leave a stale price visible if a new quantity cannot be priced.
      for (const row of active) row.clear();
      totals.append(note(error.message, true));
      preview.disabled = true;
    }
  }
  function remove(row) {
    const index = rows.indexOf(row);
    if (index < 0 || rows.length === 1) return;
    if (rows.some((r) => r.inputs().requiresLine === index + 1)) {
      statusLine.textContent =
        "This equipment is required by a service. Change the service start first.";
      return;
    }
    rows.splice(index, 1);
    dirty();
    row.card.remove();
    const focus = rows[Math.min(index, rows.length - 1)].card;
    focus.open = true;
    focus.firstChild.focus();
    statusLine.replaceChildren(
      "Removed line " + (index + 1) + ". ",
      smallButton("Undo", () => {
        // Restore the actual form controls, including any partly entered
        // value, and recompute the allocation in the original line order.
        rows.splice(index, 0, row);
        list.insertBefore(row.card, list.children[index] || null);
        row.card.open = true;
        row.card.firstChild.focus();
        dirty();
        update();
      }),
    );
    update();
  }
  function replace(previous, kind) {
    const index = rows.indexOf(previous);
    if (index === -1) return;
    const next = makeRow({ kind, quantity: 1 });
    rows.forEach((r) => r.relink?.(previous, next));
    rows[index] = next;
    previous.card.replaceWith(next.card);
    next.card.open = true;
    next.start(true);
    dirty();
    next.kind.focus({ preventScroll: true });
  }
  function makeRow(copy) {
    const make = copy.kind === "configured" ? configurationLine : lineEditor;
    return make({
      ctx,
      copy,
      date,
      items,
      requested,
      showDates,
      load,
      update,
      insert,
      remove,
      dirty,
      replace,
      delivery,
      rows,
      cover,
      setups,
    });
  }
  function insert(source, initial = false) {
    const copy = source ?? {
      kind:
        initial && assembly?.sellCents != null
          ? "stock"
          : items.length
            ? "custom"
            : "service",
      stockId:
        (initial && (assembly?.id || params.get("stock"))) ||
        (items.length === 1 ? items[0].id : ""),
      priority: "standard",
      quantity: 1,
      margin: 30,
    };
    const row = makeRow(copy);
    if (!initial) {
      for (const item of rows) item.card.open = false;
      dirty();
    }
    row.card.open = !initial || !rows.length;
    rows.push(row);
    list.append(row.card);
    row.start(!source);
    if (!initial) {
      row.card.scrollIntoView({ block: "start" });
      row.kind.focus({ preventScroll: true });
    }
  }
  // Old drafts stored the line alongside the customer fields. Upgrade the
  // shape on the next explicit save without rewriting historical revisions.
  if (!saved && !recovery.recovered && params.has("configure"))
    insert(
      {
        kind: "configured",
        quantity: 1,
        configuration: { id: params.get("configure") },
      },
      true,
    );
  else for (const item of q.worksheet ?? q.lines ?? [saved]) insert(item, true);
  if (recovery.recovered) {
    dirty();
    form.prepend(
      note(
        "Recovered unsaved changes in this tab. Save the draft to keep them.",
      ),
    );
  } else baseline = JSON.stringify(inputs());
  if (saved?.worksheet)
    form.prepend(
      note(
        "Finish the incomplete lines and preview to check prices and delivery.",
      ),
    );
  if (!saved && !recovery.recovered) draft.disabled = true;
}

function lineEditor({
  rows,
  replace,
  setups,
  copy,
  date,
  items,
  requested,
  showDates,
  load,
  update,
  insert,
  remove,
  dirty,
}) {
  const card = group("");
  card.classList.add("sale-entry");
  const summary = card.firstChild;
  const heading = node("strong");
  const detail = node("span");
  summary.append(heading, detail);
  const radioName = "priority-" + crypto.randomUUID();
  const kind = node("select", "", "ui-control");
  kind.setAttribute("aria-label", "Line type");
  kind.add(new Option("Custom part", "custom"));
  kind.add(new Option("Off the shelf", "stock"));
  kind.add(new Option("Custom work", "service"));
  if (setups) kind.add(new Option("Configured assembly or kit", "configured"));
  kind.value = copy.kind || "custom";
  const typeLabel = node("label", "Line type");
  typeLabel.append(kind);
  const part = node("select", "", "ui-control");
  part.setAttribute("aria-label", "Part");
  part.required = true;
  part.add(new Option("Choose a stock item…", ""));
  for (const item of items)
    part.add(
      new Option(
        [item.sku, item.name, item.unit].filter(Boolean).join(" · "),
        item.id,
      ),
    );
  part.value = copy.stockId || "";
  const partLabel = node("label", "Part");
  partLabel.append(part);
  const identity = block("sale-part");
  const quantity = field(identity, "Quantity", copy.quantity, {
    type: "number",
    required: true,
    max: 1000000,
  });
  const customWork = copy.kind === "service";
  const description = field(
    identity,
    "Description",
    customWork ? copy.description : "",
    {
      required: true,
      maxLength: 180,
      placeholder: "e.g. Fixture design",
    },
  );
  const unit = field(
    identity,
    "Unit",
    customWork ? (copy.unit ?? "job") : "job",
    {
      required: true,
      maxLength: 20,
    },
  );
  const options = block("sale-grid");
  const target = field(options, "Line ready by", copy.requested, {
    type: "date",
  });
  const approval = field(options, "Approval group", copy.group, {
    maxLength: 40,
    placeholder: "Optional",
  });
  function amount(name, value) {
    return field(options, name, value, {
      type: "number",
      min: 0.01,
      max: 9999999.99,
      step: "0.01",
      required: true,
    });
  }
  const savedPrice =
    copy.rawPrice ?? (copy.fixedCents == null ? "" : copy.fixedCents / 100);
  const servicePrice = amount("Unit price ($)", customWork ? savedPrice : "");
  const catalog = items.find((item) => item.id === copy.stockId)?.sellCents;
  const itemPrice = amount(
    "Unit price ($)",
    copy.kind === "stock" && copy.fixedCents !== undefined
      ? savedPrice
      : catalog == null
        ? ""
        : catalog / 100,
  );
  const leadDays = field(
    options,
    "Lead time (workdays)",
    customWork ? copy.leadDays : "",
    {
      type: "number",
      min: 0,
      max: 3650,
      required: true,
    },
  );
  const after = node("select", "", "ui-control");
  after.setAttribute("aria-label", "Start service");
  const afterLabel = node("label", "Start service");
  afterLabel.append(after);
  let requiredRow = copy.requiresLine ? rows[copy.requiresLine - 1] : undefined;
  after.oninput = () => {
    requiredRow = rows[Number(after.value) - 1];
  };
  after.onchange = () => {
    after.oninput();
    update();
  };
  function syncRequirement() {
    if (!service()) return;
    const before = rows.slice(0, rows.indexOf(row));
    const options = [new Option("Independent", "")];
    // Follow the actual row through remove and undo. Never transfer a
    // requirement to whatever equipment moved into the old line number.
    before.forEach((candidate, i) => {
      if (candidate.kind.value === "service") return;
      const input = candidate.inputs();
      const label =
        items.find((it) => it.id === input.stockId)?.sku ||
        input.configuration?.number ||
        "Equipment";
      options.push(
        new Option(
          "After line " + (i + 1) + " is ready · " + label,
          String(i + 1),
        ),
      );
    });
    const selected = requiredRow ? String(rows.indexOf(requiredRow) + 1) : "";
    const stale = requiredRow && !options.some((o) => o.value === selected);
    if (stale)
      options.push(new Option("Choose replacement equipment", selected));
    after.replaceChildren(...options);
    after.value = selected;
    afterLabel.hidden = options.length === 1;
    after.setCustomValidity(
      stale ? "Choose the required line or select Independent." : "",
    );
  }
  const serviceCost = field(
    options,
    "Cost for all units ($)",
    customWork && copy.extra !== undefined ? copy.extra : 0,
    {
      type: "number",
      min: 0,
      max: 999999,
      step: "0.01",
      required: true,
    },
  );
  const prices = block("sale-grid");
  const rates = {};
  for (const [key, name] of costFields)
    rates[key] = field(
      prices,
      name,
      key === "margin" && copy.kind !== "custom" && copy.kind
        ? 30
        : customWork
          ? 0
          : copy[key] === undefined
            ? 0
            : copy[key],
      {
        type: "number",
        min: 0,
        max: key === "margin" ? 90 : 999999,
        step: "0.01",
        required: true,
      },
    );
  const calc = block("sale-calcs");
  const costTitle = node("span");
  const costNote = note("");
  const cost = group("Cost & margin", prices, calc, costNote);
  cost.firstChild.append(costTitle);
  const output = block("sale-result");
  const pricing = block("sale-result");
  const explanation = note("");
  const revision = note("");
  const targetGroup = block(
    "sale-grid",
    target.parentNode,
    approval.parentNode,
    note(
      (showDates ? "Leave the date blank to use the customer request. " : "") +
        "Give lines the same approval group if their pricing requires buying them together.",
    ),
  );
  if (!showDates) target.parentNode.remove();
  const duplicate = smallButton("Duplicate", () => insert(inputs()));
  const drop = smallButton("Remove", () => remove(row));
  const controls = block(
    "sale-line",
    revision,
    block("sale-actions", duplicate, drop),
  );
  card.append(
    controls,
    identity,
    options,
    explanation,
    targetGroup,
    output,
    pricing,
  );
  let tree,
    needsCostDefaults = copy.needsCostDefaults === true,
    request = 0,
    priority = copy.priority || "standard";
  const service = () => kind.value === "service";
  const stock = () => kind.value === "stock";
  const selected = () => items.find((item) => item.id === part.value);
  function inputs() {
    const costs = Object.fromEntries(
      Object.entries(rates).map(([key, input]) => [
        key,
        service() ? 0 : input.valueAsNumber,
      ]),
    );
    if (service()) costs.extra = serviceCost.valueAsNumber;
    if (stock()) costs.margin = 0;
    return {
      kind: kind.value,
      quantity: quantity.valueAsNumber,
      priority: service() ? "standard" : priority,
      requested: target.value,
      group: approval.value.trim(),
      ...costs,
      ...(service()
        ? {
            description: description.value.trim(),
            unit: unit.value.trim(),
            leadDays: leadDays.valueAsNumber,
            ...(requiredRow && { requiresLine: rows.indexOf(requiredRow) + 1 }),
          }
        : {
            stockId: part.value,
            ...(needsCostDefaults && { needsCostDefaults }),
          }),
      ...(kind.value !== "custom" &&
        sellingPrice(service() ? servicePrice : itemPrice)),
    };
  }
  function quantityStep() {
    const measure = service() ? unit.value : selected()?.unit;
    quantity.min = quantity.step =
      measure?.normalize("NFKC").trim().toLowerCase() === "pcs"
        ? "1"
        : "0.0001";
  }
  unit.oninput = quantityStep;
  function showType() {
    identity.replaceChildren(
      typeLabel,
      service() ? description.parentNode : partLabel,
      quantity.parentNode,
      ...(service() ? [unit.parentNode] : []),
    );
    options.replaceChildren(
      ...(service()
        ? [servicePrice, leadDays, serviceCost, after]
        : stock()
          ? [itemPrice]
          : []
      ).map((el) => el.parentNode),
    );
    revision.textContent = service()
      ? "No stock movement"
      : tree?.partRevision
        ? "Part rev " + tree.partRevision
        : "";
    quantityStep();
    explanation.textContent = service()
      ? "Enter the workdays needed after the selected start. Put any required equipment on an earlier line."
      : stock()
        ? "Adjusting the selling price only affects this line. Rush fees reduce profit at a fixed price."
        : "Price a tracked part from its materials, work and target margin.";
    rates.margin.disabled = stock();
    prices.replaceChildren(
      ...Object.values(rates)
        .filter((input) => !input.disabled)
        .map((input) => input.parentNode),
    );
    costNote.textContent = stock()
      ? "Check replacement costs before sending. Changing costs here updates the margin and leaves the unit price fixed."
      : "Check costs before sending. Route defaults use the longer of labor or machine time at the shop rate. Include bought components and subassemblies under material and parts. Setup applies once. Rush fees pass through at cost. Unit prices round up to the next cent.";
    pricing.replaceChildren(...(service() || !tree ? [] : [cost]));
  }
  let loading = false,
    error;
  async function checkPart(reset) {
    const ticket = ++request;
    tree = null;
    error = null;
    const item = selected();
    loading = !!item;
    if (reset) {
      // A worksheet can be saved before the selected part loads. Don't carry
      // costs from the previous part or treat empty defaults as real prices.
      needsCostDefaults = !!item;
      for (const [key, input] of Object.entries(rates))
        if (key !== "margin") input.value = "";
      priority = "standard";
      itemPrice.value = item?.sellCents == null ? "" : item.sellCents / 100;
    }
    showType();
    update();
    if (!item) return;
    try {
      const next = await load(item.id);
      // A slow response for the previous selection must never overwrite
      // costs typed for a newer part or a copied line.
      if (ticket !== request) return;
      tree = next;
      if (needsCostDefaults) {
        for (const [key, value] of Object.entries(tree.costDefaults || {}))
          if (rates[key]) rates[key].value = value;
        needsCostDefaults = false;
        cost.open = !stock();
      }
    } catch (e) {
      if (ticket === request)
        error = { message: e.message, retry: () => checkPart(false) };
    } finally {
      if (ticket === request) {
        loading = false;
        if (!service()) {
          showType();
          if (card.isConnected) update();
        }
      }
    }
  }
  const waiting = () => !service() && !tree;
  function ready() {
    return (
      !waiting() &&
      quantity.validity.valid &&
      !options.querySelector(":invalid") &&
      !pricing.querySelector(":invalid")
    );
  }
  let deferred;
  card.ontoggle = () => {
    if (card.open && deferred) render(deferred);
  };
  function clear() {
    deferred = null;
    detail.textContent = "";
    output.replaceChildren();
    costTitle.textContent = "";
    calc.replaceChildren();
  }
  function number(index, full, size) {
    const name = service()
      ? description.value.trim()
      : selected()?.sku || selected()?.name;
    heading.textContent =
      "Line " + index + " · " + (name || kind.selectedOptions[0].text);
    duplicate.disabled = full || !ready();
    drop.disabled = size === 1;
    if (ready()) return;
    clear();
    if (waiting()) {
      if (error)
        output.append(note(error.message, true), button("Retry", error.retry));
      else if (loading)
        output.append(note("Checking stock, incoming work and lead times…"));
      else if (!items.length)
        output.append(
          note("Track a part in Inventory or choose Custom work."),
          link("Open inventory", "/inventory.html#stock"),
        );
      else output.append(note("Choose an active stock item to continue."));
    } else {
      output.append(
        note(
          "Complete the quantity, pricing and lead time to see the estimate.",
        ),
      );
    }
  }
  function render(estimate) {
    const { price, result, choices } = estimate;
    const open = output.querySelector("details")?.open;
    if (card.open) clear();
    const input = inputs();
    const due = target.value || requested.value;
    detail.textContent =
      " × " +
      qty(input.quantity) +
      " · " +
      dollars(price.totalCents) +
      " · " +
      duration(result.days) +
      " · " +
      dateLabel(result.date) +
      (input.group ? " · Group " + input.group : "");
    // Closed lines still contribute to the shared forecast, but rebuilding
    // every hidden component tree on each keystroke can stall large quotes.
    if (!card.open) {
      deferred = estimate;
      return;
    }
    if (service()) {
      output.append(
        block(
          "sale-metrics",
          line("Line total", dollars(price.totalCents)),
          line("Gross profit", dollars(price.profitCents)),
          line("Lead time", duration(result.days)),
          line("Estimated ready", dateLabel(result.date)),
        ),
      );
    } else {
      function choose(value) {
        priority = value;
        dirty();
        update();
        output.querySelector("input:checked")?.focus({ preventScroll: true });
      }
      output.append(
        delivery(
          tree,
          { ...input, date, requested: due },
          choose,
          open,
          radioName,
          choices,
        ),
      );
      if (tree.componentEstimate) {
        const { missing, perUnitCents } = tree.componentEstimate;
        const overridden = Math.round(100 * input.material) !== perUnitCents;
        calc.append(
          note(
            "Component stock costs · " +
              dollars(perUnitCents) +
              " per unit" +
              (overridden ? " · Manual amount used" : ""),
          ),
        );
        if (missing.length)
          output.append(
            note(
              "Missing component costs · " +
                missing.join(", ") +
                ". Check Material and parts before relying on the margin.",
              true,
            ),
          );
      }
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
    }
    if (due && result.date > due)
      output.append(
        note("Ready after the requested date of " + dateLabel(due) + ".", true),
      );
    if (!price.totalCents)
      output.append(
        note(
          kind.value === "custom"
            ? "Enter costs under Cost & margin to set a selling price."
            : "Enter a quantity and unit price worth at least one cent.",
          true,
        ),
      );
    if (price.profitCents < 0)
      output.append(note("The selling price is below estimated cost.", true));
  }
  kind.onchange = () => {
    if (kind.value === "configured") return replace(row, kind.value);
    if (!service() && !tree && !loading) return checkPart(true);
    showType();
    update();
  };
  part.onchange = () => checkPart(true);
  card.oninput = (event) => {
    if (
      event.target !== kind &&
      event.target !== part &&
      event.target.type !== "radio"
    )
      update();
  };
  const row = {
    syncRequirement,
    relink(old, next) {
      if (requiredRow === old) requiredRow = next;
    },
    card,
    kind,
    inputs,
    ready,
    waiting,
    number,
    render,
    clear,
    start(reset) {
      if (!service()) return checkPart(reset);
      showType();
      update();
    },
  };
  return row;
}
