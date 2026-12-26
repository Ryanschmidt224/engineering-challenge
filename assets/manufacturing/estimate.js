import { renderLeadEditor } from "./lead-editor.js";
import { featureVisibility } from "../feature-visibility.js";
import { node } from "../workshop-ui.js";
import { action, compactTime, edit, field, labeled } from "./controls.js";
import { icon } from "./icons.js";
import { estimateManufacturing } from "./model.js";

const money = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
});
const times = [
  ["setup", "Setup", "batch"],
  ["machine", "Machine", "part"],
  ["labor", "Labor", "part"],
];

function numberEditor(name, value, update, kind = "number") {
  const input = field(name, value, update, { kind });
  input.placeholder = "—";
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      input.blur();
    }
  });
  return input;
}

export function operationMeasures({ op, draft, state, updateTotals }) {
  const fragment = document.createDocumentFragment();
  function commit() {
    updateTotals();
    draft.save();
  }
  if (op.source === "outside") {
    fragment.append(vendorCost(op, state, commit));
    return fragment;
  }
  for (const [key, name, unit] of times) {
    const wrap = node("div", "", "mfg-measure");
    wrap.dataset.measureLabel = name + " / " + unit;
    const value = node("strong", op[key] ?? "—", "mfg-value");
    const input = numberEditor(name + " time", op[key], (next) => {
      op[key] = next;
      value.textContent = next ?? "—";
      commit();
    });
    input.setAttribute("aria-description", "Minutes per " + unit);
    const amount = node("label", "", "mfg-amount");
    amount.title = name + " time in minutes per " + unit;
    amount.append(input, value, node("small", "min"));
    wrap.append(amount);
    fragment.append(wrap);
  }
  return fragment;
}

function vendorCost(op, state, commit) {
  const costLabel = featureVisibility().purchasing
    ? "Vendor cost"
    : "Outside cost";
  // A price is stored in one field only. Remember the selected unit locally
  // while the amount is blank, including across row and tab changes.
  state.basis ??= new Map();
  let batch =
    op.batchCost != null ||
    (op.partCost == null && state.basis.get(op.id) === true);
  const wrap = node("div", "", "mfg-vendor-cost"),
    amount = edit(node("label", "", "mfg-amount")),
    read = node("strong", "", "mfg-value"),
    switcher = edit(node("div", "", "mfg-cost-basis"));
  const price = () => (batch ? op.batchCost : op.partCost);
  const input = numberEditor(costLabel, price(), savePrice);
  input.setAttribute("aria-description", costLabel + " in US dollars");
  amount.append(node("span", "$"), input);
  const partButton = action("Per part", () => choose(false)),
    batchButton = action("Per batch", () => choose(true));
  switcher.setAttribute("role", "group");
  switcher.setAttribute("aria-label", costLabel + " basis");
  switcher.append(partButton, batchButton);
  wrap.append(node("span", costLabel), amount, switcher, read);

  function sync() {
    state.basis.set(op.id, batch);
    partButton.setAttribute("aria-pressed", String(!batch));
    batchButton.setAttribute("aria-pressed", String(batch));
    input.setAttribute("aria-label", batch ? "Cost / batch" : "Cost / part");
    read.textContent =
      price() == null
        ? "—"
        : money.format(price()) + (batch ? " / batch" : " / part");
  }
  function savePrice(next) {
    op.partCost = batch ? null : next;
    op.batchCost = batch ? next : null;
    sync();
    commit();
  }
  function choose(next) {
    if (batch === next) return;
    const current = price();
    batch = next;
    if (current == null) sync();
    else savePrice(current);
  }
  sync();
  return wrap;
}

export function renderEstimate({ content, op, draft, defaultQuantity, state }) {
  const { plan } = draft;
  const estimate = node("div", "", "mfg-estimate"),
    bar = node("div", "", "mfg-estimate-bar"),
    quantity = node("span"),
    totals = node("div", "", "mfg-time-total"),
    details = node("div", "", "mfg-estimate-details"),
    cost = node("span"),
    calculation = node("span");
  const quantityButton = action("", () => {
    expand(!state.open);
    if (state.open) {
      qty.focus();
      qty.select();
    }
  });
  quantityButton.setAttribute("aria-label", "Change estimate quantity");
  const count = node("strong", "", "mfg-value");
  quantityButton.append(quantity, icon("down"));
  const toggle = action("", () => expand(!state.open), { read: true });
  toggle.classList.add("mfg-estimate-toggle");
  toggle.setAttribute("aria-label", "Cost estimate");
  toggle.append(icon("sliders"), cost, icon("down"));
  details.id = "mfg-cost-" + crypto.randomUUID();
  toggle.setAttribute("aria-controls", details.id);
  quantityButton.setAttribute("aria-controls", details.id);
  const qty = numberEditor(
    "Estimate quantity",
    plan.quantity ?? defaultQuantity,
    (next) => {
      plan.quantity = next;
      if (next === null) qty.value = defaultQuantity;
      save();
    },
    "whole",
  );
  const rate = numberEditor("Labor rate", plan.rate, (next) => {
    plan.rate = next;
    save();
  });
  rate.placeholder = "Optional";
  details.append(
    edit(labeled("Estimate quantity", qty)),
    edit(labeled("Labor rate ($/hr)", rate)),
    calculation,
  );
  totals.setAttribute("aria-live", "polite");
  bar.append(icon("calc"), quantityButton, count, totals, toggle);
  estimate.append(bar, details);
  content.append(estimate);
  const updateLead = renderLeadEditor({ content, op, plan, save });

  function expand(open) {
    state.open = open;
    details.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    quantityButton.setAttribute("aria-expanded", String(open));
  }
  function save() {
    updateTotals();
    draft.save();
  }
  function updateTotals() {
    const n = plan.quantity ?? defaultQuantity;
    const summary = estimateManufacturing(plan, n);
    updateLead(n);
    count.textContent = quantity.textContent =
      n + (n === 1 ? " part" : " parts");
    totals.replaceChildren();
    function metric(value, unit) {
      const label = node("span");
      label.append(node("strong", value), " " + unit);
      totals.append(label);
    }
    if (summary.labor !== null) metric(compactTime(summary.labor), "labor");
    if (summary.machine !== null)
      metric(compactTime(summary.machine), "machine");
    if (summary.outside !== null)
      metric(money.format(summary.outside), "outside");
    if (summary.expedite) metric(money.format(summary.expedite), "expedite");
    const perPart =
      summary.total == null ? "—" : money.format(summary.total / n);
    const outsideOnly = plan.rate == null && summary.total !== null;
    cost.textContent =
      summary.incomplete || summary.total == null || outsideOnly
        ? "Cost estimate"
        : perPart + " / part";
    calculation.textContent =
      (summary.labor !== null && plan.rate != null
        ? compactTime(summary.labor) +
          " labor × " +
          money.format(plan.rate) +
          "/hr · "
        : "") +
      (summary.incomplete ? "Known cost" : "Estimated cost") +
      " per part " +
      perPart +
      (outsideOnly
        ? summary.expedite
          ? " (excludes labor)"
          : " (outside cost only)"
        : "") +
      (summary.missingExpedite ? " · Confirm expedite fees" : "") +
      (summary.missingVendorCost
        ? featureVisibility().purchasing
          ? " · Some vendor prices are missing"
          : " · Some outside costs are missing"
        : "");
  }
  expand(!!state.open);
  updateTotals();
  return updateTotals;
}
