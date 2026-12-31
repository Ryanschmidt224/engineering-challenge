import { scheduleText } from "./manufacturing/schedule-fields.js";
import { customerCoverage } from "./order-schedule.js";
import { buildStockTotals } from "./work-order-stock.js";
import { handoff } from "./manufacturing/order-handoff.js";
import { partHref, queueOrderHref } from "./part-links.js";
import { orderDirectory } from "./order-directory.js";
import { shopSelection } from "./shop-selection.js";
import { node } from "./workshop-ui.js";
import { designLabel } from "./manufacturing/job-design.js";

import { button } from "./ui.js";
const qty = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });

function entry(
  { job, op, assignee, status, group, closed },
  toggle,
  context,
  panel,
  render,
  coverage,
) {
  const card = node("div", "", "shop-job");
  // The order and its original part are independent keyboard targets.
  // Only clicks on the rest of the row should also toggle order details.
  card.addEventListener("click", (event) => {
    if (
      !event.target.closest(
        "a,button,input,select,option,label,.mfg-assignment",
      )
    )
      toggle.click();
  });
  function original(label) {
    if (!job.partId) return node("strong", label);
    const link = node("a", label);
    link.href = partHref(job, { details: true });
    return link;
  }
  const order = node("a", job.number);
  order.href = queueOrderHref(job.id);
  const number = node("span");
  number.append(order);
  if (job.buildReason || coverage.has(job.id))
    number.append(
      node("small", scheduleText(job, coverage.get(job.id)), "shop-note"),
    );
  const badge = node("span", status, "shop-status");
  if (group) badge.dataset.group = group;
  const operation = toggle;
  operation.textContent = op.title;
  if (op.note)
    operation.append(node("small", "WO notes · " + op.note, "shop-note"));
  const controls = closed
    ? null
    : handoff({
        job,
        op,
        state: context.state,
        panel,
        team: context.features.team,
        list: true,
        async save(command) {
          try {
            await context.save(command);
          } catch (error) {
            render();
            context.showError(error);
          }
        },
      });
  const stage = closed ? status : op.workStatus || "Assigned";
  if (controls) {
    badge.replaceChildren(controls.status);
    if (status !== stage && status !== "In progress")
      badge.append(node("small", status));
  }
  const values = {
    number: job.number,
    part: job.partNumber || job.partName,
    qty: job.quantity,
    operation: op.title,
    assigned: assignee,
    status: stage,
    description: job.partName,
    revision: designLabel(job),
    notes: job.notes,
  };
  return {
    id: job.id,
    card,
    link: toggle,
    number: order,
    partId: job.partId,
    partName: job.partName,
    values,
    cells: {
      ...values,
      number,
      part: original(values.part),
      description: original(values.description),
      status: badge,
      assigned: controls?.assigned ?? assignee,
      operation,
      qty:
        qty.format(job.quantity) + (job.unit === "pcs" ? "" : " " + job.unit),
    },
  };
}

import { prototypeQueue } from "./prototype-queue.js";
export async function drawOrders(
  host,
  context,
  view,
  assigned,
  jobs,
  change,
  { jobDetail, remember, selectInSetup },
) {
  const rows = () =>
    assigned.matches().filter((row) => !!row.closed === (view === "done"));
  const { team } = context.features;
  const selected = new URLSearchParams(location.search).get("job");
  let detail,
    active = selected,
    stage = "All";
  const toolbar = node("div", "", "shop-actions");
  const search = node("input", "", "ui-control");
  search.type = "search";
  search.setAttribute("aria-label", "Search work orders");
  search.placeholder = "WO, part, step…";
  toolbar.append(search);
  const list = node("div", "", "shop-list");
  const footer = node("div", "", "shop-footer");
  const count = node("span");
  count.setAttribute("role", "status");
  footer.append(count, node("span", "Select an order for details"));
  if (assigned.control) toolbar.append(assigned.control);
  const orders = node("div", "", "shop-sheet");
  orders.append(list, footer);
  const panel = node("div", "", "mfg-picker");
  host.append(toolbar, panel);
  const prototypes = prototypeQueue(host);
  host.append(orders);
  const buttons = new Map();
  if (view === "open")
    for (const label of ["All", "Ready", "Waiting"]) {
      const b = button(
        label,
        () => {
          stage = label;
          reset();
        },
        { small: true },
      );
      b.disabled = true;
      toolbar.append(b);
      buttons.set(label, b);
    }
  toolbar.inert = true;
  const draw = await orderDirectory({
    directory: "work-orders",
    title: "Work orders",
    team,
    toolbar,
    list,
    render,
    bulk: false,
    photos: jobs.some(({ job }) => job.partId),
  });
  if (!draw) return;
  toolbar.inert = false;
  if (assigned.control)
    assigned.control.onchange = () => {
      change();
      reset();
    };
  function reset() {
    active = null;
    remember(view);
    render();
  }
  search.oninput = reset;
  const bulk =
    team && view === "open" && jobs.some((row) => !row.closed && row.job.partId)
      ? shopSelection(toolbar, context, orders)
      : null;
  if (team && view === "open" && !bulk) toolbar.append(selectInSetup());
  if (selected && !rows().some(({ job }) => job.id === selected))
    toolbar.before(node("p", "This work order is unavailable."));
  const coverage = customerCoverage(
    context.state,
    buildStockTotals(context.state).allocations,
  );
  function render() {
    orders.hidden = false;
    panel.replaceChildren();
    detail?.remove();
    const assignedRows = rows();
    const query = search.value.trim().toLocaleLowerCase();
    prototypes({
      person: assigned.control?.value,
      assembly: context.assembly,
      closed: view === "done",
      query,
      count: (n) => {
        orders.hidden = !!n && !visible.length;
        const counter = host
          .closest(".shop-page")
          ?.querySelector('[data-view="' + view + '"] .shop-count');
        if (counter) counter.textContent = String(assignedRows.length + n);
      },
      hide:
        stage === "Waiting" ||
        new URLSearchParams(location.search).has("partId"),
    });
    const filtered = assignedRows.filter(
      ({ job, op, status, assignee }) =>
        !query ||
        [
          job.number,
          job.partNumber,
          job.partName,
          job.notes,
          scheduleText(job, coverage.get(job.id)),
          op.title,
          op.note,
          op.workStatus || "Assigned",
          status,
          team ? assignee : "",
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query),
    );
    const byStage = (label) =>
      label === "All"
        ? filtered
        : filtered.filter((row) => row.group === label);
    for (const [label, b] of buttons) {
      b.disabled = false;
      b.textContent = label + " " + byStage(label).length;
      b.setAttribute("aria-pressed", String(stage === label));
    }
    const visible = byStage(stage);
    bulk?.(
      visible.map(({ job }) => ({
        partId: job.partId,
        is_assembly: !!job.assembly,
        part_number: job.partNumber,
        name: job.partName,
      })),
    );
    footer.hidden = !visible.length;
    count.textContent =
      visible.length + (visible.length === 1 ? " work order" : " work orders");
    const empty = node(
      "div",
      assigned.control?.value && !assignedRows.length
        ? "No orders for this assignment. Choose Everyone to see all assignments."
        : assignedRows.length
          ? "No matching work orders."
          : view === "open"
            ? "No open work orders."
            : "No closed work orders.",
      "shop-empty",
    );
    let prev;
    function open(row, toggle) {
      if (!toggle.isConnected) return;
      prev = toggle;
      toggle.setAttribute("aria-expanded", "true");
      detail = jobDetail(row, context);
      if (matchMedia("(min-width: 1100px)").matches) orders.append(detail);
      else toggle.closest(".shop-job").after(detail);
    }
    const entries = visible.map((row) => {
      const toggle = node("button", "", "shop-grid");
      toggle.setAttribute(
        "aria-label",
        "Details for " + [row.job.number, row.op.title, row.status].join(" · "),
      );
      toggle.type = "button";
      toggle.setAttribute("aria-expanded", "false");
      toggle.addEventListener("click", () => {
        detail?.remove();
        prev?.setAttribute("aria-expanded", "false");
        active = active === row.job.id ? null : row.job.id;
        remember(view, "job", active);
        if (active) open(row, toggle);
      });
      return entry(row, toggle, context, panel, render, coverage);
    });
    draw(entries, empty);
    // Keep details keyboard-accessible when the Operation column is hidden.
    for (const { card, link, number } of entries) {
      if (card.isConnected && !link.isConnected) {
        link.textContent = "Details";
        number.after(link);
      }
    }
    const index = entries.findIndex((row) => row.id === active);
    if (index >= 0) open(visible[index], entries[index].link);
    prev?.scrollIntoView({ block: "nearest" });
  }
  render();
}
