import { canInventory } from "../inventory-access.js";
import {
  appendSpecifications,
  verificationWarning,
} from "../po-specifications.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";
import { lineAmount, orderAmount, usd } from "../purchase-cost.js";
import { action, edit, field, labeled, select } from "./controls.js";
import {
  lineChoices,
  lineKey,
  linkedOrder,
  newLine,
  orderDraft,
  partTitle,
  quantities,
  sameProjectDrafts,
  savePayload,
} from "./route-po-model.js";

const labels = {
  draft: "Draft",
  ordered: "Ordered",
  partial: "Partially received",
  received: "Received",
  cancelled: "Cancelled",
};
const group = (...nodes) => {
  const wrap = node("div", "", "rpo-group");
  wrap.append(...nodes);
  return wrap;
};
const spread = (...nodes) => {
  const wrap = group(...nodes);
  wrap.classList.add("rpo-spread");
  return wrap;
};
const muted = (text) => node("span", text, "mfg-secondary");
const primary = (label, run) => {
  const button = action(label, run);
  button.classList.add("mfg-advance");
  return button;
};
function link(order, portal = false) {
  const a = node("a", portal ? "Vendor portal" : order.number);
  const params = new URLSearchParams({ order: order.id });
  if (portal) params.set("portal", "1");
  a.href = "/inventory.html?" + params + "#orders";
  return a;
}
const outstanding = (line) =>
  Number((line.quantity - line.received).toFixed(4));
const check = (caption, checked, update) => {
  const label = node("label", "", "rpo-pick");
  const input = edit(node("input"));
  input.type = "checkbox";
  input.checked = checked;
  input.onchange = () => update(input.checked);
  label.append(input, caption);
  return label;
};
function numeric(
  label,
  value,
  { price = false, max = 1e9, required = false, whole = false } = {},
) {
  const input = field(label, value, null, {
    kind: whole ? "whole" : "number",
    required,
  });
  input.step = price ? "0.01" : whole ? "1" : "0.0001";
  input.max = String(max);
  if (!price && required) input.min = input.step;
  return input;
}
function lineName(candidate) {
  const wrap = node("span", "", "rpo-part");
  wrap.append(node("strong", partTitle(candidate)));
  if (candidate.opTitle)
    wrap.append(
      muted(candidate.opTitle + (candidate.upcoming ? " · Upcoming" : "")),
    );
  if (candidate.reviewHold)
    wrap.append(muted("On hold · " + candidate.reviewHold));
  return wrap;
}
function total(lines) {
  const root = spread(
    node(
      "strong",
      lines.length +
        (lines.length === 1 ? " line · " : " lines · ") +
        quantities(lines),
    ),
    node("strong", usd(orderAmount(lines))),
  );
  root.classList.add("rpo-total");
  root.setAttribute("aria-live", "polite");
  return root;
}

function metadata(draft, team) {
  const buyers = team.people.filter((person) => !person.archived);
  const person = select(
    "PO buyer",
    [["", "Choose buyer"], ...buyers.map((p) => [p.id, p.name])],
    draft.buyerId,
    (id) => (draft.buyerId = id),
  );
  person.required = true;
  const date = field("Requested delivery", draft.expectedDate, null, {
    kind: "date",
  });
  date.oninput = () => (draft.expectedDate = date.value);
  const ref = field("Vendor reference", draft.reference);
  ref.oninput = () => (draft.reference = ref.value);
  const root = group(
    ...(featureVisibility().team ? [labeled("Buyer", person)] : []),
    labeled("Requested delivery", date),
    labeled("Vendor reference", ref),
  );
  root.classList.add("rpo-meta");
  return root;
}
function choiceTable(draft, choices, focus, redraw, warn) {
  const table = node("div", "", "rpo-table");
  const heading = node("div", "", "rpo-row rpo-head");
  const chosen = new Map(draft.lines.map((line) => [lineKey(line), line]));
  const all = check(
    "Include on PO · " + draft.lines.length + " of " + choices.size,
    draft.lines.length === choices.size,
    (yes) => {
      if (yes && choices.size > 40) warn("Choose up to 40 lines per PO.");
      else if (yes) {
        for (const [key, item] of choices)
          if (!chosen.has(key)) draft.lines.push(newLine(item));
      } else draft.lines = draft.lines.filter((l) => lineKey(l) === focus);
      redraw();
    },
  );
  const bulk = all.querySelector("input");
  bulk.disabled = choices.size <= 1;
  bulk.indeterminate = !bulk.checked;
  bulk.setAttribute("aria-label", "Include all eligible parts");
  heading.append(
    all,
    node("span", "Purchase"),
    node("span", "Qty"),
    node("span", "USD / unit"),
    node("span", "Amount"),
  );
  table.append(heading);
  const summary = node("div");
  function tally() {
    summary.replaceChildren(
      total(
        draft.lines.map((l) => ({ ...l, unit: choices.get(lineKey(l)).unit })),
      ),
    );
  }
  for (const [key, c] of choices) {
    const line = chosen.get(key),
      entry = line || newLine(c);
    const row = node("div", "", "rpo-row");
    const title = partTitle(c);
    const pick = check(lineName(c), !!line, (on) => {
      if (on && draft.lines.length === 40)
        warn("Choose up to 40 lines per PO.");
      else if (on) draft.lines.push(entry);
      else draft.lines = draft.lines.filter((l) => l !== line);
      redraw();
    });
    const choice = pick.querySelector("input");
    choice.setAttribute("aria-label", "Include " + title);
    choice.disabled = key === focus;
    row.append(pick);
    function cell(label, control) {
      const wrap = node("div", "", "rpo-value");
      wrap.append(node("span", label, "rpo-caption"), control);
      row.append(wrap);
    }
    const price =
      entry.unitCents == null ? "" : (entry.unitCents / 100).toFixed(2);
    if (!line) {
      cell(
        "Purchase",
        entry.service ? "Service" : c.workOrderId ? "Material" : "Part",
      );
      cell("Qty", c.quantity + " " + c.unit);
      cell("USD / unit", price ? "$" + price : "—");
      cell("Amount", "—");
    } else {
      row.classList.add("rpo-selected");
      const mode = select(
        title + " purchase type",
        [
          ["part", line.workOrderId ? "Material" : "Part"],
          ["service", "Service"],
        ],
        line.service ? "service" : "part",
        (v) => (line.service = v === "service"),
      );
      const qty = numeric(title + " quantity", line.quantity, {
        required: true,
        whole: c.unit === "pcs",
      });
      const amount = node("strong");
      const cost = numeric(title + " unit price", price, {
        price: true,
        max: 1e10,
      });
      cost.placeholder = "Optional";
      const update = () => {
        line.quantity = qty.valueAsNumber;
        line.unitCents =
          cost.value === "" ? null : Math.round(cost.valueAsNumber * 100);
        amount.textContent = usd(lineAmount(line));
        tally();
      };
      if (line.batchId || line.workOrderId) {
        qty.readOnly = true;
        qty.title =
          "Full lot quantity. Record partial deliveries in Receiving.";
        if (line.batchId) mode.disabled = true;
      }
      qty.oninput = cost.oninput = update;
      cost.onchange = () => {
        if (cost.value !== "" && cost.validity.valid)
          cost.value = cost.valueAsNumber.toFixed(2);
      };
      amount.textContent = usd(lineAmount(line));
      cell("Purchase", mode);
      cell("Qty", qty);
      cell("USD / " + c.unit, cost);
      cell("Amount", amount);
    }
    table.append(row);
  }
  table.append(summary);
  tally();
  return table;
}

// These are proposed files for a later owner-approved vendor release.
// Issuing a link is deliberately a separate operation on the PO page.
function fileChoices(line, candidate, updateWarning) {
  const group = node("div", "", "rpo-files");
  for (const kind of ["drawings", "models"]) {
    const fileKey = (f) =>
      kind === "drawings" ? f.projectId + "/" + f.fileId : f.url;
    const selected = new Map((line[kind] || []).map((f) => [fileKey(f), f]));
    const available = new Map(
      (candidate[kind] || []).map((f) => [fileKey(f), f]),
    );
    for (const [id, f] of new Map([...selected, ...available])) {
      const label = (kind === "drawings" ? "PDF" : "Dropbox") + " · " + f.name;
      const pick = check(label, selected.has(id), (yes) => {
        if (yes) selected.set(id, f);
        else selected.delete(id);
        line[kind] = [...selected.values()];
        updateWarning();
      });
      if (kind === "models") pick.title = f.url;
      else if (candidate.specState?.drawingIds.includes(f.fileId)) {
        pick.querySelector("input").disabled = true;
        pick.append(muted("Referenced by specifications"));
      }
      if (!available.has(id))
        pick.append(muted("Unavailable · uncheck to remove"));
      group.append(pick);
    }
  }
  if (!group.childElementCount)
    group.append(muted("No saved PDFs or Dropbox file links."));
  return group;
}
function lineSummary(line, candidate = line) {
  const row = node("div", "", "rpo-summary");
  row.append(
    spread(
      lineName(candidate),
      group(
        muted(
          line.service ? "Service" : line.workOrderId ? "Material" : "Part",
        ),
        node(
          "span",
          line.quantity + " " + candidate.unit + " × " + usd(line.unitCents),
        ),
        node("strong", usd(lineAmount(line))),
      ),
    ),
  );
  appendSpecifications(row, candidate);
  return row;
}
function review(root, draft, choices) {
  root.append(
    muted(
      "Select files for the vendor portal. Placing this PO does not send or share anything.",
    ),
  );
  for (const line of draft.lines) {
    const source = choices.get(lineKey(line));
    const row = lineSummary(line, source);
    const notice = node("span");
    function updateWarning() {
      const missing = source.specState?.issues.length;
      notice.hidden =
        !missing && !(source.specState?.unverified ?? line.drawings?.length);
      notice.className = missing ? "rpo-problem" : "rpo-advisory";
      notice.textContent = notice.hidden
        ? ""
        : missing
          ? source.specState.issues.join(" ")
          : verificationWarning;
    }
    updateWarning();
    row.append(notice);
    if (source.specState?.manualDrawing)
      row.append(
        muted(
          "See Drawing references a PDF excluded by the field settings. Select it below to include it in the portal draft.",
        ),
      );
    row.append(fileChoices(line, source, updateWarning));
    root.append(row);
  }
  const notes = field("Order notes", draft.notes, null, {
    kind: "textarea",
    max: 2000,
  });
  notes.rows = 2;
  notes.oninput = () => (draft.notes = notes.value);
  root.append(
    labeled("Order notes · printed on PO", notes),
    total(
      draft.lines.map((l) => ({ ...l, unit: choices.get(lineKey(l)).unit })),
    ),
  );
}

// Keep the selected operation first, even when its PO has other parts.
// The header is the order total. Received quantities are always per line.
function orderSheet(root, source, order, receiving) {
  const line =
    order?.lines.find((l) => lineKey(l) === lineKey(source)) || source;
  const multiple = order?.lines.length > 1;
  const heading = group(
    order ? link(order) : node("strong", "Purchase order"),
    node("span", order ? labels[order.status] : "Not linked", "rpo-status"),
    node("strong", usd(order ? orderAmount(order.lines) : lineAmount(line))),
  );
  heading.classList.add("rpo-heading");
  if (order?.status === "received") heading.dataset.received = "";
  const box = node("div", "", "rpo-sheet");
  const table = node("table");
  table.setAttribute("aria-label", "Purchase order details");
  const body = node("tbody");
  function row(label, value) {
    const tr = node("tr");
    const th = node("th", label);
    th.scope = "row";
    const cell = node("td");
    cell.append(value);
    tr.append(th, cell);
    body.append(tr);
  }
  row("Vendor", order?.vendor || source.vendor);
  if (featureVisibility().team)
    row("Buyer", order?.buyer || source.buyer || "Unassigned");
  if (order?.expectedDate) row("Requested delivery", order.expectedDate);
  if (order?.reference) row("Vendor reference", order.reference);
  row(
    (line.service ?? newLine(source).service)
      ? "Service"
      : line.workOrderId
        ? "Material"
        : "Item",
    partTitle(line),
  );
  if (!receiving && line.specs?.length) {
    const specs = node("div");
    appendSpecifications(specs, line);
    row("Specifications", specs);
  }
  row("Quantity", line.quantity + " " + line.unit);
  if (!receiving) {
    row("Unit price", usd(line.unitCents));
    if (multiple) row("Line total", usd(lineAmount(line)));
  }
  if (order && order.status !== "draft")
    row("Received", line.received + " of " + line.quantity + " " + line.unit);
  if (!receiving && order?.notes) row("Order notes", order.notes);
  table.append(body);
  box.append(heading, table);
  root.append(box);
  return line;
}

function receiptHistory(order, line) {
  const history = node("div", "", "rpo-history");
  for (const receipt of order.receipts || []) {
    const entry = receipt.lines.find((r) => r.lineId === line.id);
    if (!entry) continue;
    const row = node(
      "div",
      [entry.quantity + " " + line.unit, receipt.by, receipt.note]
        .filter(Boolean)
        .join(" · "),
    );
    if (receipt.at) row.title = new Date(receipt.at).toLocaleString();
    history.append(row);
  }
  if (history.childElementCount)
    history.prepend(
      node(
        "strong",
        order.lines.length > 1 ? "Receipts for this operation" : "Receipts",
      ),
    );
  return history;
}

function orderView(
  root,
  order,
  receiving,
  toggle,
  post,
  warn,
  valid,
  direct,
  delivery,
) {
  const fields = [];
  const focus = direct && orderSheet(root, direct, order, receiving);
  if (!focus)
    root.append(
      spread(
        group(
          ...(featureVisibility().team ? [node("strong", order.buyer)] : []),
          muted(order.expectedDate ? "Requested · " + order.expectedDate : ""),
        ),
        link(order, true),
      ),
    );
  const rows = focus
    ? [focus, ...order.lines.filter((l) => l !== focus)]
    : order.lines;
  for (const line of rows) {
    const remaining = outstanding(line);
    if (line === focus && !(receiving && remaining > 0)) continue;
    const row =
      line === focus ? node("div", "", "rpo-summary") : lineSummary(line);
    const details = spread(
      muted(
        line === focus
          ? remaining + " " + line.unit + " outstanding"
          : line.received +
              " of " +
              line.quantity +
              " " +
              line.unit +
              " received",
      ),
    );
    if (line.reviewHold && remaining > 0)
      details.append(muted("On hold · " + line.reviewHold));
    else if (line.batchId)
      details.append(muted("Receipt follows the batch handoff."));
    else if (receiving && remaining > 0) {
      // A shared PO must never prefill quantities for another operation.
      const fallback = focus && rows.length === 1 ? remaining : "";
      const input = numeric(
        "Receive " + partTitle(line),
        delivery.quantities.get(line.id) ?? fallback,
        {
          max: remaining,
          whole: line.unit === "pcs" && Number.isInteger(remaining),
        },
      );
      input.placeholder = "0";
      input.oninput = () => delivery.quantities.set(line.id, input.value);
      details.append(labeled("Receive now", input));
      fields.push({ lineId: line.id, input });
    }
    row.append(details);
    root.append(row);
  }
  if (!focus) {
    if (order.notes) root.append(node("p", order.notes, "rpo-notes"));
    root.append(total(order.lines));
  }
  const actions = spread();
  if (receiving) {
    const note = field("Receipt note", delivery.note, null, {
      kind: "textarea",
      max: 2000,
    });
    note.rows = 2;
    note.oninput = () => (delivery.note = note.value);
    root.append(labeled("Receipt note", note));
    actions.append(
      action("Cancel", () => toggle("order")),
      group(
        action("Fill remaining", () => {
          for (const { input } of fields) {
            input.value = input.max;
            input.oninput();
          }
        }),
        primary("Record receipt", () => {
          if (!valid()) return;
          const lines = fields
            .filter((f) => f.input.valueAsNumber > 0)
            .map(({ lineId, input }) => ({
              lineId,
              quantity: input.valueAsNumber,
            }));
          if (!lines.length)
            return warn("Enter a received quantity for at least one part.");
          post(
            {
              action: "receive",
              orderId: order.id,
              lines,
              note: note.value.trim(),
            },
            "order",
          );
        }),
      ),
    );
  } else {
    if (focus) {
      actions.append(link(order, true));
      if (outstanding(focus) > 0)
        actions.append(
          muted(outstanding(focus) + " " + focus.unit + " outstanding"),
        );
    } else
      actions.append(
        action("Close order", () => toggle("closed"), { read: true }),
      );
    if (
      order.status !== "cancelled" &&
      order.lines.some((l) => !l.batchId && !l.reviewHold && outstanding(l) > 0)
    )
      actions.append(primary("Receive items", () => toggle("receive")));
  }
  root.append(actions);
  if (focus) {
    const history = receiptHistory(order, focus);
    if (history.childElementCount) root.append(history);
  }
}

// Store drafts per editor session so expanding another operation or
// switching parts doesn't erase unsaved entries or expose another account.
const sessions = new WeakMap();
export function renderRoutePO(container, context) {
  if (!featureVisibility().purchasing) return;
  const { state, ctx, projectId, itemId, operation, batch, change, direct } =
    context;
  const identity = {
    projectId,
    itemId,
    opId: operation?.id,
    batchId: batch?.id,
  };
  const key = lineKey(identity);
  const matches = (line) => lineKey(line) === key;
  const candidate = state.candidates?.find(matches);
  const order =
    candidate && !candidate.orderId
      ? null
      : linkedOrder(state.orders, identity);
  const source = candidate || order?.lines.find(matches);
  if (!source) return;
  // This panel also appears inside a manufacturing editor. Permission to
  // change operations does not grant permission to place a vendor order.
  if (!canInventory(state.access, "saveRouteOrder")) {
    if (!order) {
      container.append(
        muted("Purchasing can create a purchase order for this operation."),
      );
      return;
    }
    const panel = node("div", "", "route-po");
    const focus = orderSheet(panel, source, order);
    for (const line of order.lines)
      if (line !== focus) panel.append(lineSummary(line));
    panel.append(receiptHistory(order, focus));
    container.append(panel);
    return;
  }
  const client = ctx.client;
  if (!sessions.has(client)) sessions.set(client, new Map());
  const cache = sessions.get(client);
  if (!cache.has(key)) cache.set(key, { mode: "closed" });
  const local = cache.get(key);
  const root = node("div", "", "route-po");
  if (direct) root.classList.add("rpo-direct");
  const error = node("div", "", "rpo-error");
  error.setAttribute("role", "alert");
  const warn = (text) => {
    error.textContent = text;
    error.scrollIntoView({ block: "nearest" });
  };
  // An inventory save can replace this entire project view. Only keep a
  // reference to the latest mounted panel while the save is in flight.
  const mount = { root, order, revision: state.revision, change, draw };
  if (local.pending) local.pending = mount;
  function reset(mode) {
    local.mode = mode;
    local.draft = null;
    local.target = null;
    local.delivery = null;
    local.dirty = false;
  }
  function toggle(mode) {
    if (mode === "receive")
      local.delivery = {
        orderId: order.id,
        revision: state.revision,
        note: "",
        quantities: new Map(),
      };
    if (mode === "closed" || mode === "order") reset(mode);
    else local.mode = mode;
    error.textContent = "";
    draw();
  }
  function valid() {
    const invalid = root.querySelector(":invalid");
    if (invalid) {
      invalid.reportValidity();
      return false;
    }
    return true;
  }
  async function post(command, after, place = false) {
    if (local.pending || !root.isConnected) return;
    local.pending = mount;
    root.inert = true;
    error.textContent = "";
    root.setAttribute("aria-busy", "true");
    try {
      const result = await change(command);
      if (place) {
        const saved = result.orders.find((o) => o.id === result.orderId);
        const latest = local.pending;
        if (
          !saved ||
          saved.status !== "draft" ||
          result.savedRevision !== result.revision ||
          result.revision !== latest.revision ||
          !latest.root.isConnected ||
          latest.order?.id !== saved.id
        ) {
          reset("closed");
          ctx.notify("Draft saved. Reopen the PO to confirm placement.");
          return;
        }
        reset("order");
        await latest.change({ action: "place", orderId: saved.id });
      }
      reset(after);
    } catch {
      // The workspace presents the error and a refresh action. Keep any
      // receipt fields intact when the write failed on this same panel.
      const host = local.pending.root.closest(".route-host");
      host?.querySelector(".route-error")?.scrollIntoView({ block: "nearest" });
      if (local.pending === mount) local.pending = null;
    } finally {
      const latest = local.pending;
      local.pending = null;
      root.removeAttribute("aria-busy");
      root.inert = false;
      if (latest?.root.isConnected) latest.draw();
    }
  }
  function open(existing, mode = "edit") {
    local.draft = orderDraft(source, existing, state.team);
    local.target = existing;
    local.base = state.revision;
    local.dirty = !existing || !existing.lines.some(matches);
    toggle(mode);
  }
  function save(after, place = false) {
    if (!valid()) return;
    if (local.base !== state.revision)
      return warn(
        "The order list changed. Close this draft and review the latest lines before saving.",
      );
    if (place && local.draft.lines.some((l) => l.unitCents == null)) {
      toggle("edit");
      return warn("Enter every unit price before placing the order.");
    }
    if (place && local.draft.lines.some((l) => l.specState?.issues.length))
      return warn(
        "Complete the missing specifications or drawings in Manufacturing before placing this PO.",
      );
    post(savePayload(local.draft), after, place);
  }
  function start() {
    if (direct && order) {
      orderSheet(root, source, order);
      for (const line of order.lines)
        if (!matches(line)) root.append(lineSummary(line));
      root.append(
        spread(
          muted(
            source.upcoming
              ? "You can edit this draft before the operation becomes current."
              : "",
          ),
          group(
            action("Edit draft", () => open(order)),
            primary("Review PO", () => open(order, "review")),
          ),
        ),
      );
      return;
    }
    if (order) {
      const summary = spread(
        group(
          link(order),
          node("strong", labels[order.status]),
          muted(order.vendor),
        ),
        group(
          muted(quantities(order.lines)),
          node("strong", usd(orderAmount(order.lines))),
        ),
      );
      const panel =
        order.status === "draft"
          ? action("Edit draft", () => open(order))
          : action("View order", () => toggle("order"), { read: true });
      summary.lastElementChild.append(panel);
      root.append(summary);
      return;
    }
    const drafts = sameProjectDrafts(state.orders, source).filter(
      (po) => !po.lines.some((line) => line.reviewHold),
    );
    const create =
      drafts.length && !direct
        ? action("Create separate PO", () => open())
        : primary("Create PO", () => open());
    if (direct) {
      orderSheet(root, source);
      root.append(
        edit(spread(muted("Start a draft with these details."), create)),
      );
      if (drafts.length) root.append(edit(node("strong", "Matching drafts")));
    } else
      root.append(
        edit(
          spread(
            group(
              node("strong", source.vendor),
              muted(
                source.quantity +
                  " " +
                  source.unit +
                  " · " +
                  usd(lineAmount(source)),
              ),
            ),
            create,
          ),
        ),
      );
    for (const draft of drafts) {
      const summary = edit(
        spread(
          group(
            node("strong", draft.number + " · Draft"),
            ...(featureVisibility().team ? [muted(draft.buyer)] : []),
            muted(quantities(draft.lines)),
            node("strong", usd(orderAmount(draft.lines))),
          ),
          primary((direct ? "Link " : "Add to ") + draft.number, () => {
            open(draft);
            save("closed");
          }),
        ),
      );
      summary.classList.add("rpo-match");
      root.append(summary);
    }
  }
  function compose() {
    const { mode, draft, target } = local;
    const choices = lineChoices(state.candidates || [], draft, source);
    const title = target?.number || "New PO";
    root.append(
      spread(
        group(
          node(
            "strong",
            title + " · " + (mode === "review" ? "Review" : "Draft"),
          ),
          muted(target?.vendor || source.vendor),
        ),
        action("Close without saving", () => toggle("closed")),
      ),
    );
    if (mode === "cancel") {
      root.append(
        spread(
          node("strong", "Cancel " + title + " and release its parts?"),
          group(
            action("Keep draft", () => toggle("edit")),
            action("Cancel draft", () =>
              post({ action: "cancel", orderId: target.id }, "closed"),
            ),
          ),
        ),
      );
      return;
    }
    root.append(metadata(draft, state.team));
    if (mode === "review") review(root, draft, choices);
    else root.append(choiceTable(draft, choices, key, draw, warn));
    if (featureVisibility().inventory)
      root.append(
        muted(
          draft.lines.some((line) => line.workOrderId)
            ? "Material and service receipts leave finished stock unchanged. Tracked parts enter stock when their work order is complete."
            : "Part receipts add stock. Service receipts leave stock unchanged.",
        ),
      );
    const actions = spread();
    if (mode === "review")
      actions.append(action("Edit parts", () => toggle("edit")));
    else if (target)
      actions.append(action("Discard draft", () => toggle("cancel")));
    const next =
      mode === "review"
        ? primary("Place order", () => save("order", true))
        : primary("Review PO", () => {
            if (valid()) toggle("review");
          });
    if (draft.lines.some((l) => choices.get(lineKey(l))?.upcoming)) {
      root.append(
        muted(
          "Save the draft now. To place it, remove upcoming lines or wait until all operations are current.",
        ),
      );
      if (mode === "review") next.disabled = true;
    }
    const saveDraft = action("Save draft", () => save("closed"));
    if (draft.lines.some((line) => line.reviewHold)) {
      root.append(
        muted(
          "Resolve the revision hold or remove the held lines before saving this order.",
        ),
      );
      saveDraft.disabled = true;
      next.disabled = true;
    }
    actions.append(group(saveDraft, next));
    root.append(actions);
  }
  root.addEventListener("input", markEdited, true);
  root.addEventListener("change", markEdited, true);
  function markEdited() {
    if (!local.draft) return;
    local.dirty = true;
    root.dataset.unsavedPageEdit = "";
  }
  function draw() {
    root.replaceChildren();
    root.inert = !!local.pending;
    root.removeAttribute("data-page-edit");
    root.removeAttribute("data-unsaved-page-edit");
    if (local.draft && (!order || order.status === "draft")) {
      edit(root);
      if (local.dirty || !direct) root.dataset.unsavedPageEdit = "";
      compose();
    } else if (
      order &&
      order.status !== "draft" &&
      (direct || ["order", "receive"].includes(local.mode))
    ) {
      if (
        local.delivery &&
        (local.delivery.orderId !== order.id ||
          local.delivery.revision !== state.revision)
      ) {
        reset("order");
        if (!local.pending)
          error.textContent =
            "The order changed. Check the receipts and enter this delivery again.";
      }
      const receiving =
        local.mode === "receive" &&
        order.lines.some(
          (l) => !l.batchId && !l.reviewHold && outstanding(l) > 0,
        );
      if (receiving) {
        edit(root);
        root.dataset.unsavedPageEdit = "";
      }
      if (!direct)
        root.append(
          group(
            link(order),
            node("strong", labels[order.status]),
            muted(order.vendor),
          ),
        );
      orderView(
        root,
        order,
        receiving,
        toggle,
        post,
        warn,
        valid,
        direct && source,
        local.delivery,
      );
    } else start();
    root.append(error);
  }
  // Reopening an untouched saved draft must show its latest values, including
  // when the part page has switched back to read mode.
  if (direct && local.draft && !local.pending && !local.dirty) reset("closed");
  draw();
  container.append(root);
}
