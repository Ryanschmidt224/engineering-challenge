import { node } from "./workshop-ui.js";
import { vendorClient } from "./vendor-client.js";
import { orderPreview, portalCard, leadTime } from "./vendor-order-view.js";

const host = document.querySelector("#vp-order"),
  notice = document.querySelector("#vp-notice"),
  error = document.querySelector("#vp-error"),
  refresh = document.querySelector("#vp-refresh"),
  guidance = document.querySelector(".vp-help");

function action(label, type = "button", primary = false) {
  const button = node(
    "button",
    label,
    primary ? "ui-button ui-button--primary" : "ui-button",
  );
  button.type = type;
  return button;
}

// Shipment notices are independent from the buyer's receiving records.
// Bound the form to one order line so different units can never be mixed.
function shipmentForm(order, portal, save) {
  const candidates = order.lines
    .map((line, i) => ({ line, i, remaining: portal.remaining[i] }))
    .filter((x) => x.remaining > 0);
  if (!candidates.length)
    return node("p", "All quantities have been shipped.", "vp-caption");
  const form = node("form", "", "vp-form"),
    fields = node("div", "", "vp-fields");
  const select = node("select", "", "ui-control");
  for (const { line, i } of candidates) {
    const option = node(
      "option",
      [i + 1 + ".", line.sku, line.description].filter(Boolean).join(" "),
    );
    option.value = i;
    select.append(option);
  }
  const quantity = node("input", "", "ui-control"),
    tracking = node("input", "", "ui-control");
  quantity.type = "number";
  quantity.required = true;
  tracking.maxLength = 180;
  tracking.placeholder = "Optional";
  const remaining = node("small");
  const update = () => {
    const current = candidates[select.selectedIndex];
    quantity.min = quantity.step =
      current.line.unit.normalize("NFKC").trim().toLowerCase() === "pcs"
        ? "1"
        : "0.0001";
    quantity.max = quantity.value = current.remaining;
    remaining.textContent =
      current.remaining + " " + current.line.unit + " remaining";
  };
  select.onchange = update;
  update();
  for (const [caption, control] of [
    ["Order line", select],
    ["Quantity to ship", quantity],
    ["Carrier or tracking", tracking],
  ]) {
    const label = node("label", caption);
    label.append(control);
    if (control === select) form.append(label);
    else fields.append(label);
  }
  const buttons = node("div", "", "vp-actions");
  buttons.append(action("Record shipment", "submit", true));
  form.append(fields, remaining, buttons);
  form.onsubmit = (event) => {
    event.preventDefault();
    save({
      action: "ship",
      line: Number(select.value),
      quantity: quantity.valueAsNumber,
      tracking: tracking.value.trim(),
    });
  };
  return form;
}

function responseForm({ order, portal }, draft, save, request) {
  const card = portalCard("Vendor response", order.vendor);
  card.classList.add("vp-interactive");
  const form = node("form", "", "vp-form"),
    fields = node("div", "", "vp-fields"),
    promised = node("label", "Promised ship date"),
    job = node("label", "Vendor job number"),
    day = node("input", "", "ui-control"),
    reference = node("input", "", "ui-control"),
    estimate = node("small"),
    buttons = node("div", "", "vp-actions");
  day.type = "date";
  day.required = true;
  day.min = order.orderedDate || order.orderedAt.slice(0, 10);
  day.value = draft.day ?? portal.shipDate ?? "";
  reference.maxLength = 100;
  reference.placeholder = "Optional";
  reference.value = draft.job ?? portal.jobNumber ?? "";
  day.oninput = () => {
    draft.day = day.value;
    estimate.textContent = leadTime(order, day.value);
  };
  reference.oninput = () => (draft.job = reference.value);
  estimate.textContent = leadTime(order, day.value);
  promised.append(day);
  job.append(reference);
  fields.append(promised, job);
  const confirm = action(
    portal.confirmedAt
      ? "Update ship date"
      : "Confirm PO & Rev " + portal.label,
    "submit",
    true,
  );
  buttons.append(confirm);
  if (!portal.request || portal.request.decision) {
    const split = action("Request split shipment");
    split.onclick = () => request("split");
    buttons.append(split);
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    save({
      action: "confirm",
      shipDate: day.value,
      jobNumber: reference.value.trim(),
    });
  };
  form.append(fields, estimate, buttons);
  card.append(form);
  if (portal.confirmedAt && portal.remaining)
    card.append(node("h3", "Shipment"), shipmentForm(order, portal, save));
  return card;
}

function composerForm({ order, portal }, draft, save) {
  const form = node("form", "", "vp-form vp-composer"),
    label = node("label"),
    caption = node("span"),
    input = node("textarea", "", "ui-control"),
    buttons = node("div", "", "vp-actions"),
    submit = action("Post note", "submit", true),
    toggle = action("Request approval");
  input.rows = 3;
  input.maxLength = 2000;
  input.required = true;
  label.append(caption, input);
  form.append(label, buttons);
  buttons.append(submit, toggle);
  const pending = portal.request && !portal.request.decision;
  toggle.hidden = !!pending;
  if (pending) draft.mode = "note";
  const splitLabel = "Split shipment requested. ";
  function mode(value, focus = true) {
    draft.mode = value;
    const asking = value !== "note";
    caption.textContent = asking
      ? "Approval request"
      : "Note to " + order.buyer;
    input.placeholder =
      value === "split"
        ? "Which items, quantities and ship dates do you propose? Include any price change."
        : asking
          ? "Describe the change and any cost or schedule impact."
          : "Ask a question or share an update";
    input.maxLength = value === "split" ? 2000 - splitLabel.length : 2000;
    input.value = draft[value] || "";
    input.setCustomValidity("");
    toggle.textContent = asking ? "Cancel request" : "Request approval";
    submit.textContent = asking ? "Send request" : "Post note";
    if (focus) input.focus();
  }
  mode(draft.mode || "note", false);
  toggle.onclick = () => mode(draft.mode === "note" ? "request" : "note");
  input.oninput = () => {
    draft[draft.mode] = input.value;
    input.setCustomValidity("");
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const body = input.value.trim();
    if (!body) {
      input.setCustomValidity("Enter a message.");
      input.reportValidity();
      return;
    }
    save({
      action: draft.mode === "note" ? "note" : "request",
      text: (draft.mode === "split" ? splitLabel : "") + body,
    });
  };
  return { form, mode };
}

function unavailable() {
  document.title = "Vendor portal — Building Schmidt";
  refresh.hidden = true;
  guidance.hidden = true;
  notice.textContent = error.textContent = "";
  host.replaceChildren(
    node("h1", "Order unavailable"),
    node(
      "p",
      "Reopen the original invitation link. If it has expired or the order is closed, contact your buyer.",
    ),
  );
}

function cancelled(number) {
  document.title = "Order cancelled — Building Schmidt";
  refresh.hidden = guidance.hidden = true;
  notice.textContent = error.textContent = "";
  host.replaceChildren(
    node("h1", (number ? number + " · " : "") + "Order cancelled"),
    node("strong", "Stop work. Do not ship."),
    node(
      "p",
      "The buyer requested a revised quote. Do not use the previous files. Contact the buyer before restarting work.",
    ),
  );
}

function openOrder(client) {
  let state,
    draft = {},
    busy = false;
  async function sync(command) {
    if (busy) return;
    busy = true;
    refresh.disabled = true;
    const inputs = [
      ...host.querySelectorAll("form :is(input, textarea, button, select)"),
    ];
    for (const input of inputs) input.disabled = true;
    error.textContent = "";
    notice.textContent = command ? "Saving…" : "Loading purchase order…";
    try {
      const next = await (command
        ? client.save(command, state.revision)
        : client.load());
      if (next?.cancelled) return cancelled(next.order.number);
      if (!next?.portal) return unavailable();
      let message = "";
      if (state && next.portal.label !== state.portal.label) {
        delete draft.day;
        delete draft.job;
        message =
          "Rev " +
          next.portal.label +
          " replaces Rev " +
          state.portal.label +
          ". Review the new files and any draft messages before responding.";
      } else if (command?.action === "ship") {
        message =
          "Shipment recorded. The buyer can now receive and inspect the parts.";
      } else if (command?.action === "confirm") {
        delete draft.day;
        delete draft.job;
        message = "Ship date saved for Rev " + next.portal.label + ".";
      } else if (command) {
        delete draft[draft.mode];
        draft.mode = "note";
        message =
          command.action === "request"
            ? "Request sent to the buyer."
            : "Note posted.";
      } else if (state) message = "Order refreshed.";
      state = next;
      const composer = composerForm(state, draft, sync);
      const response = responseForm(state, draft, sync, composer.mode);
      host.replaceChildren(
        orderPreview(state, client, { response, composer: composer.form }),
      );
      refresh.hidden = false;
      guidance.hidden = false;
      notice.textContent = message;
      document.title = state.order.number + " — Building Schmidt";
    } catch (reason) {
      if (reason.status === 410) return cancelled(state?.order.number);
      if ([401, 403, 404].includes(reason.status)) return unavailable();
      notice.textContent = "";
      error.textContent =
        reason.status === 409
          ? "The order changed. Refresh and review the latest revision before saving again."
          : reason.message;
      refresh.hidden = false;
    } finally {
      for (const input of inputs) input.disabled = false;
      refresh.disabled = false;
      busy = false;
    }
  }
  refresh.onclick = () => sync();
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void sync();
  });
  void sync();
}

// Read the capability once and immediately remove it from browser history.
// Never persist an invitation in cookies, storage, DOM attributes or links.
function start() {
  const token = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  if (token.startsWith("rfq=")) {
    void import("./rfq-vendor.js")
      .then(({ vendorRequest }) => vendorRequest(token.slice(4)))
      .catch(() => {
        error.textContent =
          "Could not load the request. Reopen your invitation.";
      });
    return;
  }
  if (!/^[a-f0-9]{64}$/.test(token)) return unavailable();
  openOrder(vendorClient({ token }));
}
window.addEventListener("hashchange", () => location.reload());
start();
