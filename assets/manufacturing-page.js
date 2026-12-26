import { drawTraceability } from "./assembly-history.js";
import { assemblyLink } from "./manufacturing/assembly-fields.js";
import { canAssignOwner } from "./item-owners.js";
import { shopSelection } from "./shop-selection.js";
import { node } from "./workshop-ui.js";
import { orderPath, orderViews, taskViews, workPath } from "./work-tabs.js";
import { manufacturingHref, partHref } from "./part-links.js";
import { setupInstructions } from "./manufacturing/setup-instructions.js";
import { designLabel, reviewLink } from "./manufacturing/job-design.js";
import {
  departmentKey,
  inDepartment,
  queued,
  routedTo,
} from "./manufacturing/departments.js";
import { operationStatus, resolveEntry } from "./manufacturing/workflow.js";
import { linkedOrder } from "./manufacturing/route-po-model.js";
import { requestResult } from "./request-result.js";
import { sameStockSource } from "./inventory-client.js";
import { createProjectClient } from "./project-client.js";

const { button, fieldRow } = window.BSUI;
const qty = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const amount = (count, unit = "pcs") => qty.format(count) + " " + unit;
const title = (...labels) => labels.filter(Boolean).join(" · ");
const stockLabel = (item) => title(item.sku, item.name, item.location);
const unreserved = (m) =>
  Math.round((m.required - m.consumed - m.reserved) * 10000) / 10000;

function link(label, href) {
  const a = node("a", label);
  a.href = href;
  return a;
}
function selector(label, empty) {
  const select = node("select", "", "ui-control");
  select.setAttribute("aria-label", label);
  if (empty) select.add(new Option(empty, ""));
  return select;
}
function fact(label, value) {
  return fieldRow(label, value).root;
}

// Retain the selected order, shortage or part across an inventory save or
// refresh. A link from Orders always takes precedence over a prior filter.
function remember(view, target, id) {
  const url = new URL(location.href);
  for (const key of ["job", "make", "setup", "shop", "build"])
    url.searchParams.delete(key);
  if (target && id) url.searchParams.set(target, id);
  else if (view !== "open") url.searchParams.set("shop", view);
  history.replaceState(history.state, "", url);
}
export function renderManufacturing(host, context) {
  const { state, features } = context;
  const query = new URLSearchParams(location.search);
  const selected = state.workOrders.find((job) => job.id === query.get("job"));
  const partId =
    selected && selected.partId !== query.get("partId")
      ? ""
      : query.get("partId");
  const jobs = state.workOrders
    .filter((job) => !partId || job.partId === partId)
    .map((job) => jobRow(job, state, features));
  const assigned = assignmentFilter(
    jobs,
    features.team && state.team,
    query,
    selected,
  );
  const pending = new Map(
    (features.automation ? state.replenishment : []).map((row) => [
      row.stockId,
      row,
    ]),
  );
  const plan = state.items.filter(
    (item) => !item.archived && (pending.has(item.id) || item.needsReorder),
  );
  const root = node("div", "", "shop-page");
  const toolbar = node("div", "", "shop-navigation");
  const tabs = node("nav", "", "ui-section-nav");
  tabs.setAttribute("aria-label", "Work Orders");
  const views = new Map();
  const body = node("div", "", "shop-body");
  toolbar.append(tabs);
  root.append(toolbar, body);
  host.replaceChildren(root);
  const taskLinks = new Map();
  let clearPart;
  function syncLinks() {
    const rows = assigned.matches();
    const closed = rows.filter((row) => row.closed).length;
    const counts = {
      open: rows.length - closed,
      done: closed,
      plan: plan.length,
    };
    for (const [key, tab] of views) {
      tab.href = orderPath(key, assigned.person, partId);
      if (tab.lastElementChild) tab.lastElementChild.textContent = counts[key];
    }
    const person = assigned.control?.value || "all";
    const all = person.startsWith("department:") || person.startsWith("name:");
    for (const [key, tab] of taskLinks) {
      const tasks = key === "tasks";
      const rest = tasks ? { view: "tasks", ...(partId && { partId }) } : {};
      tab.href = workPath(
        tasks ? "tasks" : "admin",
        all ? "all" : person,
        rest,
      );
    }
  }
  function show(view) {
    for (const [key, tab] of views) {
      if (key === view) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    }
    body.replaceChildren();
    if (view === "setup") void drawSetup(body, context);
    else if (view === "trace") drawTraceability(body, context);
    else if (view === "plan") drawPlan(body, context, plan, pending, show);
    else {
      if (partId) {
        const part = jobs[0]?.job;
        const scope = node("div", "", "shop-actions");
        clearPart = link("Show all parts", orderPath(view, assigned.person));
        scope.append(
          node(
            "strong",
            part ? title(part.partNumber, part.partName) : "Selected part",
          ),
          clearPart,
        );
        body.append(scope);
      }
      drawOrders(body, context, view, assigned, jobs, () => {
        syncLinks();
        if (clearPart) clearPart.href = orderPath(view, assigned.person);
        history.replaceState(history.state, "", views.get(view).href);
      });
    }
  }
  for (const [key, label] of [
    ...orderViews(features),
    ...(features.inventory ? [["trace", "Traceability"]] : []),
  ]) {
    const tab = node("a", label);
    tab.dataset.view = key;
    tab.onclick = (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      history.replaceState(history.state, "", tab.href);
      if (partId && !["open", "done"].includes(key))
        renderManufacturing(host, context);
      else show(key);
    };
    if (["open", "done", "plan"].includes(key))
      tab.append(node("span", "", "shop-count"));
    views.set(key, tab);
    if (key === "trace") toolbar.append(tab);
    else tabs.append(tab);
  }
  for (const [key, label] of taskViews()) {
    const tab = node("a", label);
    taskLinks.set(key, tab);
    tabs.append(tab);
  }
  syncLinks();
  const view = query.has("job")
    ? jobs.some((row) => row.job === selected && row.closed)
      ? "done"
      : "open"
    : query.has("make")
      ? "plan"
      : query.has("setup")
        ? "setup"
        : query.get("shop");
  show(views.has(view) ? view : "open");
}

function jobRow(job, state, features) {
  const op =
    job.operations.find((o) => o.progress?.stage !== "completed") ||
    job.operations.at(-1);
  const person = resolveEntry(state.team.people, op.assigneeId, op.assignee);
  const row = {
    job,
    op,
    person,
    assignee: person?.name || op.assignee || routedTo(op),
    stockPaused:
      !features.inventory && !!(job.stockId || job.materials?.length),
  };
  if (job.completedAt || job.cancelledAt || job.scrappedAt)
    return {
      ...row,
      closed: true,
      status: job.scrappedAt
        ? "Scrapped"
        : job.cancelledAt
          ? "Cancelled"
          : "Completed",
    };
  const waiting = (status, reason) => ({
    ...row,
    group: "Waiting",
    status,
    reason,
  });
  if (op.reviewHold || job.reviewHold)
    return waiting("Revision hold", op.reviewHold || job.reviewHold);
  if (row.stockPaused)
    return waiting(
      "Paused",
      "Enable Inventory to continue this stock-linked work order.",
    );
  if (job.materials?.some((m) => unreserved(m) > 0))
    return waiting(
      "Needs material",
      "Reserve or issue the remaining material on this order.",
    );
  if (op.source === "outside") {
    const po = linkedOrder(state.orders, { ...job, opId: op.id });
    const line = po?.lines.find((l) => l.opId === op.id);
    if (
      (line && line.received < line.quantity) ||
      (features.purchasing && op.progress?.stage === "ordered")
    )
      return !features.purchasing
        ? waiting("Paused", "Enable Purchasing to finish this linked order.")
        : waiting(
            po?.status === "draft"
              ? "Draft purchase order"
              : "Awaiting receipt",
            "Complete the outside order and record the receipt.",
          );
    const vendor = resolveEntry(state.team.vendors, op.vendorId, op.vendor);
    if (
      features.purchasing &&
      (!op.vendor?.trim() ||
        (op.vendorId && !vendor) ||
        (!op.progress && vendor?.archived))
    )
      return waiting(
        "Needs vendor",
        "Assign an active vendor to this operation.",
      );
  }
  if (features.team && (!person || person.archived) && !queued(op))
    return waiting(
      "Needs assignment",
      "Assign this operation to a person or department.",
    );
  return {
    ...row,
    group: "Ready",
    status:
      features.team && queued(op)
        ? "Ready to claim"
        : operationStatus(job.operations, op).label,
  };
}

function jobDetail(
  { job, op, person, closed, reason, stockPaused, status },
  context,
) {
  const { state, openStock, features } = context;
  const panel = node("div", "", "shop-detail");
  const work = manufacturingHref({ ...job, workOrderId: job.id, opId: op.id });
  const stock = (id) => state.items.find((s) => s.id === id);
  const summary = node("div", "", "shop-actions");
  const current = link("Open work order", work);
  current.className = "ui-button ui-button--primary";
  summary.append(
    node("strong", title(job.number, amount(job.quantity, job.unit), status)),
    current,
  );
  panel.append(summary);
  const route = job.operations
    .map((step) => {
      if (!features.team) return step.title;
      const person = resolveEntry(
        state.team.people,
        step.assigneeId,
        step.assignee,
      );
      return title(
        step.title,
        step.title === step.department && person
          ? person.name
          : routedTo(step, person),
      );
    })
    .join(" → ");
  panel.append(
    fact("Part", title(job.partNumber, job.partName, designLabel(job))),
    fact("Route", route),
  );
  if (job.notes) panel.append(fact("Work order notes", job.notes));
  if (!closed) {
    const step = job.operations.indexOf(op) + 1;
    panel.append(
      fact(
        "Current operation",
        title(step + " of " + job.operations.length, op.title),
      ),
    );
    if (op.note) panel.append(fact("WO notes", op.note));
  }
  if (reason) panel.append(fact("Waiting on", reason));
  else if (!closed && job.operations.some((step) => step.reviewHold))
    panel.append(fact("Revision hold", "A later operation needs review."));
  for (const m of features.inventory ? job.materials || [] : []) {
    const item = stock(m.stockId);
    const detail = title(
      item ? stockLabel(item) : "Material",
      amount(m.required, m.unit) + " required",
      qty.format(m.reserved) + " reserved",
      qty.format(m.consumed) + " issued",
    );
    const material = node("div", "", "shop-actions");
    material.append(
      closed
        ? detail
        : link(detail, work + "&materials=" + encodeURIComponent(m.stockId)),
    );
    const quantity = unreserved(m);
    if (!closed && !op.reviewHold && item && quantity > 0) {
      if (item.available >= quantity)
        material.append(
          button(
            "Reserve " + amount(quantity, m.unit),
            () =>
              save(
                context,
                {
                  action: "workMaterial",
                  workOrderId: job.id,
                  stockId: m.stockId,
                  quantity,
                  kind: "reserve",
                },
                "Reserved material for " + job.number + ".",
              ),
            { small: true },
          ),
        );
      else
        material.append(
          node(
            "span",
            amount(item.available, m.unit) + " available",
            "shop-warning",
          ),
        );
    }
    panel.append(fact("Material", material));
  }
  const destination = features.inventory && stock(job.stockId);
  if (job.completedAt)
    panel.append(
      fact(
        "Results",
        title(
          qty.format(job.good) + " accepted",
          qty.format(job.quantity - job.good) + " rejected",
        ),
      ),
    );
  if (destination) panel.append(fact("Destination", stockLabel(destination)));
  const actions = node("div", "", "shop-actions");
  // The buyer handles an outside operation until receipt.
  const purchase =
    !closed &&
    op.source === "outside" &&
    linkedOrder(state.orders, { ...job, opId: op.id });
  if (
    purchase?.lines?.some(
      (line) => line.opId === op.id && line.received < line.quantity,
    )
  ) {
    if (context.features.purchasing)
      actions.append(
        button("View purchase order", () => context.openOrder(purchase.id), {
          small: true,
        }),
      );
  } else if (
    !closed &&
    !stockPaused &&
    ((person && !person.archived) || queued(op))
  )
    actions.append(
      link(
        !features.team
          ? "View task"
          : person
            ? "View " + person.name + "’s task"
            : "View department task",
        workPath("tasks", features.team ? person?.id : null, {
          workOrder: job.id,
          operation: op.id,
        }),
      ),
    );
  if (features.inventory && job.assembly) actions.append(assemblyLink(job));
  if (!closed && op.reviewHold && !job.revisionHold?.blocked)
    actions.append(reviewLink(job, op.sourceOpId || op.id, "Review revision"));
  if (destination)
    actions.append(
      button("View inventory", () => openStock(destination.id), {
        small: true,
        variant: "quiet",
      }),
    );
  const setup = node("div");
  setup.hidden = true;
  const toggle = button(
    "View setup",
    () => {
      if (!setup.firstChild)
        setup.append(
          setupInstructions({
            operations: job.operations,
            templates: job.templates,
            scope: "order:" + job.id,
            projectId: job.releaseProjectId || job.projectId,
          }),
        );
      setup.hidden = !setup.hidden;
      toggle.textContent = setup.hidden ? "View setup" : "Hide setup";
      toggle.setAttribute("aria-expanded", String(!setup.hidden));
    },
    { small: true },
  );
  toggle.setAttribute("aria-expanded", "false");
  actions.append(toggle);
  panel.append(actions, setup);
  return panel;
}

function assignmentFilter(rows, team, query, selected) {
  if (!team) return { matches: () => rows };
  const control = selector("Assigned to", "Everyone");
  const owner = team.people.find(
    (p) => p.id === team.ownerPersonId && !p.archived,
  );
  const groups = new Map();
  function include(key, label, row) {
    if (!groups.has(key)) groups.set(key, { label, rows: [] });
    groups.get(key).rows.push(row);
  }
  for (const p of team.people)
    if (!p.archived) groups.set(p.id, { label: p.name, rows: [] });
  // An operator may have claimed a department task. Keep both ways to find it.
  for (const row of rows) {
    const { op, person } = row;
    const name = person?.name || op.assignee;
    if (name) include(person?.id || op.assigneeId || "name:" + name, name, row);
    if (queued(op))
      for (const p of team.people)
        if (inDepartment(p, op.department)) include(p.id, p.name, row);
    if (op.department)
      include(
        "department:" + departmentKey(op.department),
        op.department + " (department)",
        row,
      );
    if (!name && !op.department) include("unassigned", "Unassigned", row);
  }
  for (const [key, group] of [...groups].sort((a, b) =>
    a[1].label.localeCompare(b[1].label),
  ))
    control.add(new Option(group.label, key));
  // A saved job link must still reveal the job after a reassignment.
  const requested =
    query.get("person") || (query.has("partId") ? "all" : owner?.id);
  const match = groups.get(requested);
  if (match && (!selected || match.rows.some((row) => row.job === selected)))
    control.value = requested;
  return {
    control,
    get person() {
      if (!query.has("person") && control.value === owner?.id) return null;
      return control.value || "all";
    },
    matches: () => groups.get(control.value)?.rows ?? rows,
  };
}

function drawOrders(host, context, view, assigned, jobs, change) {
  const rows = () =>
    assigned.matches().filter((row) => !!row.closed === (view === "done"));
  const { team } = context.features;
  const selected = new URLSearchParams(location.search).get("job");
  let detail,
    active = selected,
    stage = "All";
  const toolbar = node("div", "", "shop-actions");
  const list = node("div", "", "shop-list");
  const footer = node("div", "", "shop-footer");
  const count = node("span");
  count.setAttribute("role", "status");
  footer.append(count, node("span", "Select an order for details"));
  if (assigned.control) {
    toolbar.append(assigned.control);
    assigned.control.onchange = () => {
      change();
      reset();
    };
  }
  const reset = () => {
    detail?.remove();
    active = null;
    remember(view);
    render();
  };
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
      toolbar.append(b);
      buttons.set(label, b);
    }
  const orders = node("div", "", "shop-sheet");
  orders.append(list, footer);
  host.append(toolbar, orders);
  const bulk =
    team && view === "open" && jobs.some((row) => !row.closed && row.job.partId)
      ? shopSelection(toolbar, context, orders)
      : null;
  if (team && view === "open" && !bulk) toolbar.append(selectInSetup());
  if (selected && !rows().some(({ job }) => job.id === selected))
    toolbar.before(node("p", "This work order is unavailable."));
  function render() {
    const filtered = rows();
    const byStage = (label) =>
      label === "All"
        ? filtered
        : filtered.filter((row) => row.group === label);
    for (const [label, b] of buttons) {
      b.textContent = label + " " + byStage(label).length;
      b.setAttribute("aria-pressed", String(stage === label));
    }
    const visible = byStage(stage);
    bulk?.(
      visible.map(({ job }) => ({
        partId: job.partId,
        part_number: job.partNumber,
        name: job.partName,
      })),
    );
    footer.hidden = !visible.length;
    count.textContent =
      visible.length + (visible.length === 1 ? " work order" : " work orders");
    const heading = node("div", "", "shop-grid");
    for (const field of [
      "Work order",
      "Part",
      "Qty",
      "Operation",
      ...(team ? ["Assigned to"] : []),
      "Status",
    ])
      heading.append(node("span", field));
    list.replaceChildren(heading);
    if (!visible.length)
      list.append(
        node(
          "div",
          assigned.control?.value && !filtered.length
            ? "No orders for this assignment. Choose Everyone to see all assignments."
            : filtered.length
              ? "No matching work orders."
              : view === "open"
                ? "No open work orders."
                : "No closed work orders.",
          "shop-empty",
        ),
      );
    let prev;
    for (const row of visible) {
      const { job, op, assignee, status, group } = row;
      const toggle = node("button", "", "shop-grid");
      toggle.type = "button";
      const part = node("strong", job.partNumber || job.partName);
      part.append(node("small", " " + designLabel(job)));
      const badge = node("span", status, "shop-status");
      if (group) badge.dataset.group = group;
      const operation = node("span", op.title);
      if (op.note)
        operation.append(node("small", "WO notes · " + op.note, "shop-note"));
      toggle.append(
        node("span", job.number),
        part,
        node(
          "span",
          job.unit === "pcs"
            ? qty.format(job.quantity)
            : amount(job.quantity, job.unit),
        ),
        operation,
        ...(team ? [node("span", assignee)] : []),
        badge,
      );
      const open = (value) => {
        toggle.setAttribute("aria-expanded", String(value));
        if (value) {
          prev = toggle;
          detail = jobDetail(row, context);
          // Keep long queues visible alongside the selected job on a wide screen.
          if (matchMedia("(min-width: 1100px)").matches) list.after(detail);
          else toggle.after(detail);
        }
      };
      toggle.onclick = () => {
        const next = active !== job.id;
        detail?.remove();
        prev?.setAttribute("aria-expanded", "false");
        active = next ? job.id : null;
        remember(view, "job", active);
        open(next);
      };
      list.append(toggle);
      open(active === job.id);
    }
    prev?.scrollIntoView({ block: "nearest" });
  }
  render();
}

async function save(context, command, success) {
  try {
    const updated = await context.save(command);
    const known = new Set(context.state.workOrders.map((job) => job.id));
    const created = updated.workOrders.filter((job) => !known.has(job.id));
    context.notify(
      success +
        (created.length
          ? " Released " + created.map((job) => job.number).join(", ") + "."
          : ""),
    );
  } catch (error) {
    // Project approvals can change the ledger while this view is open.
    // A recheck owns no edits. Refresh on conflict without replaying a write.
    if (command.action === "recheckReplenishment" && error.status === 409) {
      if (await context.refresh())
        context.notify("Inventory changed. Showing the latest release status.");
    } else context.showError(error);
  }
}

function selectInSetup() {
  return link(
    "Assign owners in Setup",
    "/inventory.html?shop=setup#manufacturing",
  );
}
function drawPlan(host, context, plan, pending, show) {
  const id = new URLSearchParams(location.search).get("make");
  if (id && !plan.some((item) => item.id === id))
    host.append(
      node("p", "This stock item has no outstanding production request."),
    );
  if (!plan.length) {
    if (!id)
      host.append(
        node("div", "No parts are due for replenishment.", "shop-empty"),
      );
    if (context.features.team) host.append(selectInSetup());
    return;
  }
  const toolbar = node("div", "", "shop-actions");
  const panels = node("div", "", "shop-sheet");
  if (context.features.team) host.append(toolbar);
  host.append(panels);
  if (context.features.team && plan.some((item) => item.partId)) {
    const bulk = shopSelection(toolbar, context, panels);
    bulk(
      plan.map((item) => ({
        partId: item.partId,
        part_number: item.sku,
        name: item.name,
      })),
    );
  } else toolbar.append(selectInSetup());
  for (const item of [...plan].sort(
    (a, b) => Number(b.id === id) - Number(a.id === id),
  )) {
    const request = pending.get(item.id);
    const panel = node("section", "", "shop-panel");
    panel.append(node("h2", stockLabel(item)));
    const figures = node("div", "", "shop-figures");
    for (const [label, value] of [
      ["Order demand", item.customerDemand],
      ["On hand", item.onHand],
      ["Available", item.available],
      ["In production", item.inProduction],
      ["Reorder point", item.minStock],
      ["To make", request?.quantity ?? item.reorderQty],
    ]) {
      const cell = node("div");
      cell.append(
        node("span", label),
        node("strong", amount(value, item.unit)),
      );
      figures.append(cell);
    }
    panel.append(figures);
    const actions = node("div", "", "shop-actions");
    if (request) {
      const note = node(
        "p",
        request.reason || "Waiting for automatic release.",
        "shop-warning",
      );
      panel.append(note);
      actions.append(
        button(
          "Recheck release",
          () =>
            save(
              context,
              { action: "recheckReplenishment", stockId: item.id },
              "Checked pending orders.",
            ),
          { small: true },
        ),
      );
    } else {
      const target = { ...item, occurrenceId: item.productionOccurrenceId };
      actions.append(
        link(
          "Review work order",
          partHref(target) + "&" + new URLSearchParams({ reorder: item.id }),
        ),
      );
    }
    if (item.partId)
      actions.append(
        button(
          "View setup",
          () => {
            remember("setup", "setup", item.partId);
            show("setup");
          },
          { small: true },
        ),
      );
    actions.append(
      button("View inventory", () => context.openStock(item.id), {
        small: true,
        variant: "quiet",
      }),
    );
    panel.append(actions);
    panels.append(panel);
  }
}

function field(label, control) {
  const root = node("label", "", "shop-field");
  root.append(node("span", label), control);
  return root;
}

function productionSettings(context, { partId, is_assembly: assembly }) {
  const { state, features } = context;
  const automate = features.inventory && features.automation;
  const owner =
    state.manufacturingOwners.find((row) => row.partId === partId)?.personId ||
    "";
  const people = selector(
    "Manufacturing owner",
    owner ? "Choose a replacement" : "Unassigned",
  );
  if (owner) {
    people.options[0].disabled = true;
    people.required = true;
  }
  for (const person of state.team.people)
    if (!person.archived) people.add(new Option(person.name, person.id));
  function selectExisting(select, value) {
    if (
      value &&
      ![...select.options].some((option) => option.value === value)
    ) {
      const removed = new Option("Unavailable", value);
      removed.disabled = true;
      select.add(removed);
    }
    select.value = value;
  }
  selectExisting(people, owner);
  const made = state.items.filter(
    (row) =>
      !assembly &&
      automate &&
      row.made &&
      !row.archived &&
      row.partId === partId,
  );
  if (!features.team && !made.length) return null;
  const stock = selector("Finished stock");
  for (const item of made)
    stock.add(new Option(title(stockLabel(item), item.unit), item.id));
  const material = selector("Required material", "None");
  const perPiece = node("input", "", "ui-control");
  perPiece.type = "number";
  perPiece.required = true;
  perPiece.min = perPiece.step = "0.0001";
  perPiece.max = "1000000000";
  const unit = field("Per piece", perPiece);
  const btn = button("Save settings", null, {
    small: true,
    variant: "primary",
  });
  btn.type = "submit";
  const box = node("details", "", "shop-settings");
  const name = people.selectedOptions[0].text;
  const summary = node(
    "summary",
    title(
      features.team && "Manufacturing owner",
      features.team && name,
      automate && "Release settings",
    ),
  );
  const form = node("form", "", "shop-actions");
  if (features.team) form.append(field("Manufacturing owner", people));
  if (made.length > 1) form.append(field("Finished stock", stock));
  if (made.length) form.append(field("Required material", material), unit);
  form.append(btn);
  const help = node(
    "p",
    !automate
      ? "Choose who is responsible for manufacturing this part."
      : assembly
        ? "Each assembly order reserves its components from the BOM. The manufacturing owner receives the first operation on automatic releases."
        : made.length
          ? features.team
            ? "Saving can release pending orders. The owner receives the first operation. Each release reserves the required material."
            : "Saving can release pending orders and reserve the required material."
          : "The owner receives the first operation of automatically released orders. Track the finished part in inventory to set required material.",
  );
  if (features.team && owner)
    help.append(
      " Choose a replacement for new work. Open jobs keep their assignments.",
    );
  box.append(summary, help, form);
  let rule;
  const materialChanged = () =>
    material.value !== (rule?.materialStockId || "") ||
    (!!material.value && perPiece.valueAsNumber !== rule?.perPiece);
  function update() {
    const item = state.items.find((row) => row.id === material.value);
    perPiece.disabled = !item;
    unit.firstChild.textContent = item
      ? "Per piece (" + item.unit + ")"
      : "Per piece";
    btn.disabled =
      (features.team &&
        !!owner &&
        (!people.value || people.selectedOptions[0]?.disabled)) ||
      (!materialChanged() && people.value === owner);
    stock.disabled = materialChanged();
  }
  function loadMaterial() {
    const product = made.find((row) => row.id === stock.value);
    rule = state.reorderMaterials.find((row) => row.stockId === stock.value);
    material.options.length = 1;
    if (product)
      for (const item of state.items) {
        if (
          item.archived ||
          item.partId === partId ||
          sameStockSource(item, product, state.stockAliases, state.partAliases)
        )
          continue;
        material.add(
          new Option(
            title(
              stockLabel(item),
              amount(item.available, item.unit) + " available",
            ),
            item.id,
          ),
        );
      }
    selectExisting(material, rule?.materialStockId || "");
    perPiece.value = rule?.perPiece || 1;
    update();
  }
  stock.onchange = loadMaterial;
  people.onchange = material.onchange = perPiece.oninput = update;
  loadMaterial();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (btn.disabled) return;
    const command = materialChanged()
      ? {
          action: "setReorderMaterial",
          stockId: stock.value,
          materialStockId: material.value,
          perPiece: material.value ? perPiece.valueAsNumber : 0,
          ...(people.value !== owner && { personId: people.value }),
        }
      : { action: "setManufacturingOwner", partId, personId: people.value };
    btn.disabled = true;
    await save(context, command, "Saved release settings.");
    update();
  };
  return box;
}

async function drawSetup(host, context) {
  const loading = node("p", "Loading parts…");
  host.append(loading);
  try {
    const { items } = await requestResult("/api/project-engine/library", {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!loading.isConnected) return;
    const selectable = items.filter(
      (row) => row.kind === "part" && canAssignOwner(row),
    );
    const parts = selectable.filter((row) => row.partId);
    if (!selectable.length || (!parts.length && !context.features.team)) {
      loading.textContent = "Create a part in Parts to set up manufacturing.";
      return;
    }
    const toolbar = node("div", "", "shop-actions"),
      sheet = node("div", "", "shop-sheet");
    host.replaceChildren(toolbar, sheet);
    if (!parts.length) {
      sheet.append(
        node(
          "p",
          "Select Workshop parts to assign manufacturing owners. A numbered part is needed for setup instructions.",
        ),
      );
      shopSelection(toolbar, context, sheet)(selectable);
      return;
    }
    const select = selector("Part", "Choose a part");
    for (const part of parts)
      select.add(new Option(title(part.part_number, part.name), part.partId));
    const firstStock = context.state.items.find(
      (row) => row.made && !row.archived && row.partId,
    );
    const requested = new URLSearchParams(location.search).get("setup");
    select.value =
      requested ||
      parts.find((p) => p.partId === firstStock?.partId)?.partId ||
      parts[0].partId;
    const picker = field("Part", select);
    toolbar.append(picker);
    if (context.features.team)
      shopSelection(toolbar, context, sheet, picker)(selectable);
    select.onchange = async () => {
      const part = parts.find((p) => p.partId === select.value);
      if (!part) {
        sheet.replaceChildren(node("p", "Select an available part."));
        return;
      }
      remember("setup", "setup", part.partId);
      const view = node("div", "", "shop-panel");
      view.append(node("p", "Loading setup…"));
      const settings = productionSettings(context, part);
      sheet.replaceChildren(...(settings ? [settings, view] : [view]));
      try {
        const state = await createProjectClient().load(part.projectId);
        if (!view.isConnected) return;
        const item = state.items.find((row) => row.id === part.itemId);
        if (!item)
          throw Error(
            "Part unavailable. Refresh to load the current directory.",
          );
        const draft = item.fields?.manufacturing;
        const release = state.libraryItems.find(
          (row) => row.partId === part.partId,
        )?.release;
        const overview =
          typeof state.project.overview === "string"
            ? JSON.parse(state.project.overview || "{}")
            : state.project.overview;
        const head = node("div", "", "shop-actions");
        const version = selector("Setup revision");
        if (release)
          version.add(
            new Option(designLabel({ releaseLevel: release.level }), "release"),
          );
        version.add(
          new Option(designLabel({ draftLevel: item.revision_level }), "draft"),
        );
        const href =
          partHref(part) +
          "&show=manufacturing" +
          (draft?.operations?.length ? "&instructions=1" : "");
        head.append(
          node("h2", title(item.part_number, item.name)),
          version,
          link("Edit setup", href),
        );
        const content = node("div");
        view.replaceChildren(head, content);
        version.onchange = () => {
          const released = version.value === "release";
          const plan = released ? release.manufacturing : draft;
          const scope = released
            ? "part:" + part.partId + ":" + release.releaseId
            : "draft:" + part.projectId + ":" + part.itemId;
          content.replaceChildren(
            setupInstructions({
              operations: plan?.operations || [],
              templates: released
                ? release.templates
                : overview?.manufacturingTemplates,
              scope,
              projectId: part.projectId,
            }),
          );
        };
        version.onchange();
      } catch (error) {
        if (view.isConnected)
          view.replaceChildren(node("p", error.message, "shop-warning"));
      }
    };
    await select.onchange();
  } catch (error) {
    if (loading.isConnected) loading.textContent = error.message;
  }
}
