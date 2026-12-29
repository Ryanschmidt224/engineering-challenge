import { rushWarning } from "./expedite-note.js";
import { shopDate } from "./order-schedule.js";
import { forecast, finishDate } from "./quote-model.js";
import { node } from "./workshop-ui.js";
import { smallButton } from "./ui.js";
import { readControl } from "./part-page-mode.js";
import { partHref, workOrderHref } from "./part-links.js";
import { requestResult } from "./request-result.js";
import { priorityLabels } from "./manufacturing/lead-time.js";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const fmt = (n) => number.format(n);
const duration = (n) => n + (n === 1 ? " workday" : " workdays");
const day = (n) =>
  n == null ? "Unconfirmed" : n === 0 ? "Ready now" : "Day " + n;
const identity = (item) =>
  [item.sku, item.name !== item.sku && item.name].filter(Boolean).join(" · ") ||
  "Component";
const person = (step) =>
  [step.vendor, step.assignee || step.department].filter(Boolean).join(" · ");
const link = (title, url) => {
  const a = node("a", title);
  a.href = url;
  return a;
};
const group = (title, open = false) => {
  const d = node("details");
  d.open = open;
  d.append(node("summary", title));
  return d;
};

function impactList(impact) {
  const root = group("What depends on this?");
  for (const job of impact.jobs) {
    const row = node("div");
    row.append(
      job.planned ? job.number : link(job.number, workOrderHref(job.id)),
      " · " +
        job.name +
        " needs " +
        fmt(job.quantity) +
        " " +
        job.from +
        (job.dueDate
          ? " · Due " + job.dueDate
          : job.targetDate
            ? " · Target " + job.targetDate
            : ""),
    );
    root.append(row);
  }
  for (const sale of impact.orders)
    root.append(
      node(
        "div",
        [
          sale.reference || "Open order",
          sale.sku + " × " + fmt(sale.quantity),
          sale.dueDate && "Due " + sale.dueDate,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
  if (impact.parents.length) {
    root.append(node("strong", "Used in these assemblies"));
    for (const part of impact.parents)
      root.append(link(identity(part), partHref(part)));
  }
  if (!impact.jobs.length && !impact.orders.length)
    root.append(node("div", "No open orders linked to this stock."));
  return root;
}

export function status(result) {
  const { row, receipt, step } = result.limit;
  if (result.days === 0)
    return result.top.used === result.top.need
      ? "Covered by stock"
      : "Ready today";
  if (receipt)
    return [
      receipt.number,
      receipt.reason || receipt.expected || day(receipt.day),
    ]
      .filter(Boolean)
      .join(" · ");
  if (row.problem) return row.problem;
  if (step)
    return [
      step.title,
      person(step),
      step.days === null ? step.reason : duration(step.days),
      step.purchase,
    ]
      .filter(Boolean)
      .join(" · ");
  return row.item.purchase
    ? "Order " + fmt(row.lot) + " · " + duration(row.item.leadDays)
    : "Check the remaining work";
}

export function branch(row, result, today, edge, critical = true) {
  const { item, need, lot, used, short, steps, arrivals, inputs } = row;
  const shared = row.uses.length > 1;
  const root = group(
    identity(item) +
      " × " +
      fmt(edge?.need ?? need) +
      " · " +
      day(edge ? edge.day : row.finish),
    critical,
  );
  if (critical) root.classList.add("quote-path");
  if (shared)
    root.append(
      node(
        "div",
        fmt(need) +
          " total needed across " +
          row.uses.length +
          " uses, counted once.",
      ),
    );
  const counts = [];
  if (!item.job && !item.configured) {
    if (item.held) counts.push(fmt(used) + " reserved for this job");
    else if (item.untracked) counts.push("Stock untracked");
    else
      counts.push(
        fmt(item.onHand ?? item.available) + " on hand",
        fmt(item.reserved || 0) + " reserved",
        fmt(used) + " from stock",
      );
    if (item.incompatible)
      counts.push(fmt(item.incompatible) + " excluded by revision");
    if (item.qualityHeld)
      counts.push(fmt(item.qualityHeld) + " on quality hold");
    if (item.soft) counts.push(fmt(item.soft) + " held for plans");
    if (row.otherLines)
      counts.push(fmt(row.otherLines) + " allocated to other quote lines");
    if (item.backlog) counts.push(fmt(item.backlog) + " earlier demand");
    if (short) counts.push(fmt(short) + " short");
  }
  if (lot)
    counts.push(
      (item.configuration?.kind === "Kit"
        ? "Pack "
        : item.purchase
          ? "Buy "
          : item.assembly
            ? "Assemble "
            : "Make ") +
        fmt(lot) +
        " " +
        item.unit,
    );
  if (counts.length) root.append(node("div", counts.join(" · ")));
  if (item.partId)
    root.append(link("Open " + (item.sku || "part"), partHref(item)));
  if (row.problem) root.append(node("strong", row.problem));
  for (const a of arrivals) {
    const line = node("div");
    line.append(
      a.id ? link(a.number, workOrderHref(a.id)) : a.number,
      " · " +
        fmt(a.used) +
        " incoming · " +
        (a.reason || a.expected || day(a.day)),
    );
    root.append(line);
  }
  if (item.purchase && lot && item.leadDays != null)
    root.append(node("div", "Supplier · " + duration(item.leadDays)));
  for (const input of inputs) {
    root.append(
      branch(
        input.row,
        result,
        today,
        input,
        critical && input === row.driver && result.path.includes(input.row),
      ),
    );
  }
  for (const step of steps) {
    const op = node("div", "", "quote-step");
    const interval =
      step.finish == null
        ? "Date unconfirmed"
        : "Day " +
          step.start +
          " → " +
          step.finish +
          " · " +
          finishDate(today, step.finish);
    const title = "Op " + step.index + " · " + step.title;
    const text = [
      person(step),
      step.priority && priorityLabels[step.priority],
      step.days != null && duration(step.days),
      step.minutes > 0 && fmt(step.minutes) + " min",
      step.purchase,
      step.reason,
      step.fee === null
        ? "Confirm fee"
        : step.fee && "$" + step.fee.toFixed(2) + " extra",
    ]
      .filter(Boolean)
      .join(" · ");
    op.append(
      item.job && !item.planned && step.id
        ? link(title, workOrderHref(item.job, step.id))
        : node("strong", title),
      node("span", interval),
      node("div", text),
    );
    if (critical && step === result.limit.step)
      op.append(node("strong", "Sets the finish date"));
    root.append(op);
  }
  return root;
}

function quote(frame, { tree, impact }, options) {
  const today = shopDate();
  const fixed = options.quantity || tree.qty;
  let priority = tree.priority || "standard";
  const heading = node("div", "", "quote-heading");
  heading.append(
    node("strong", [tree.number, identity(tree)].filter(Boolean).join(" · ")),
  );
  const qty = readControl(node("input", "", "ui-control"));
  qty.type = "number";
  qty.min = qty.step = tree.unit?.toLowerCase() === "pcs" ? "1" : "0.0001";
  qty.max = "1000000000";
  qty.value = String(fixed || 1);
  const label = node(
    "label",
    fixed ? "Qty " + fmt(fixed) + " " + tree.unit : "Quote quantity ",
  );
  if (!fixed) label.append(qty);
  heading.append(label);
  const output = node("div");
  const choices = node("div", "", "quote-choices");
  const buttons = new Map();
  for (const p of ["standard", "p2", "p1", "filler"]) {
    const select = readControl(
      smallButton(priorityLabels[p], () => {
        priority = p;
        update();
      }),
    );
    select.setAttribute("aria-label", priorityLabels[p]);
    choices.append(select);
    buttons.set(p, select);
  }
  function update() {
    output.replaceChildren();
    choices.hidden = !qty.value || !qty.validity.valid;
    if (choices.hidden) {
      output.textContent = "Enter a positive quantity in " + tree.unit + ".";
      return;
    }
    const quantity = qty.valueAsNumber;
    let result, standard;
    for (const [p, b] of buttons) {
      const prediction = forecast(tree, quantity, p, today);
      b.setAttribute("aria-pressed", String(priority === p));
      b.replaceChildren(
        node("strong", priorityLabels[p]),
        node("span", day(prediction.days)),
      );
      if (p === "standard") standard = prediction;
      if (priority === p) result = prediction;
    }
    const { days, path, top, fees, unpriced } = result;
    const summary = node("div", "", "quote-summary");
    summary.setAttribute("role", "status");
    const deadline = options.due || tree.dueDate;
    const timing =
      days === null
        ? "Confirm timing before promising a date"
        : days === 0
          ? "Ready today"
          : "Estimated ready " + result.date + " · " + duration(days);
    summary.append(node("strong", timing));
    const warning = rushWarning(standard, result);
    if (warning) summary.append(node("strong", warning));
    for (const [due, hard] of [
      [tree.targetDate, false],
      [deadline, true],
    ]) {
      if (!due) continue;
      summary.append(
        node(
          "span",
          (hard ? "Due " : "Target ") +
            due +
            (result.date && result.date > due
              ? hard
                ? " · Would miss due date"
                : " · After target"
              : ""),
        ),
      );
    }
    if (!tree.job)
      summary.append(
        node(
          "div",
          fmt(top.used) +
            " ready now · " +
            fmt(quantity - top.used) +
            " still needed" +
            (tree.soft ? " · Planned work may need reallocating" : ""),
        ),
      );
    const chain = path
      .slice(0, path.indexOf(result.limit.row) + 1)
      .map((r) => r.item.sku || r.item.name);
    if (days !== 0)
      summary.append(
        node("strong", chain.join(" → ") + " → " + status(result)),
      );
    if (fees || unpriced)
      summary.append(
        node(
          "span",
          (fees ? "$" + fees.toFixed(2) + " known expedite fees" : "") +
            (fees && unpriced ? " · " : "") +
            (unpriced
              ? "Confirm " +
                unpriced +
                " expedite fee" +
                (unpriced === 1 ? "" : "s")
              : ""),
        ),
      );
    output.append(summary, branch(top, result, today));
  }
  qty.addEventListener("input", update);
  frame.replaceChildren(
    heading,
    choices,
    output,
    impactList(impact),
    node(
      "div",
      "Estimate from saved data · " +
        today +
        ". Eight-hour weekdays, parallel inputs, no holidays or shipping allowance. Confirm capacity and vendor dates. No orders or reservations change.",
      "quote-note",
    ),
  );
  update();
}

export async function openQuote(frame, options) {
  const content = node("div");
  async function load(params) {
    // A slow response for a previous selection must not replace this one.
    const target = node("div", "Checking saved work and stock…");
    content.replaceChildren(target);
    try {
      const snapshot = await requestResult(
        "/api/inventory?" + new URLSearchParams({ view: "quote", ...params }),
        { cache: "no-store" },
      );
      quote(target, snapshot, options);
    } catch (error) {
      target.setAttribute("role", "alert");
      target.replaceChildren(
        node("div", error.message),
        readControl(smallButton("Retry", () => load(params))),
      );
    }
  }
  frame.replaceChildren();
  if (options.items) {
    const select = readControl(node("select", "", "ui-control"));
    select.setAttribute("aria-label", "Part to quote");
    select.add(new Option("Choose a stock item…", ""));
    for (const item of options.items
      .filter((i) => !i.archived)
      .sort((a, b) => identity(a).localeCompare(identity(b))))
      select.add(new Option(identity(item), item.id));
    select.onchange = () =>
      select.value ? load({ stock: select.value }) : content.replaceChildren();
    frame.append(select, content);
  } else {
    frame.append(content);
    const params = { ...options };
    delete params.quantity;
    delete params.due;
    await load(params);
  }
}
