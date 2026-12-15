import { assignmentCell, assignmentDirectory } from "./assignment.js";
import { operationStatus } from "./workflow.js";
import { node } from "../workshop-ui.js";
import { itemSupply } from "../project-sourcing.js";
import { readControl } from "../part-page-mode.js";
import { flagField, mountAttentionSummary } from "../project-attention.js";
import {
  action,
  cell,
  childCount,
  compactTime,
  edit,
  field,
  labeled,
  select,
} from "./controls.js";
import {
  estimateManufacturing,
  MAX_OPERATIONS,
  operationTypes,
} from "./model.js";
import { manufacturingSession } from "./session.js";
import { operationGrip } from "./drag.js";
import { operationDetails } from "./details.js";
import { operationSetups } from "./setups.js";
import { renderBuilds } from "./builds.js";

const measures = [
  ["setup", "Setup time", "min / batch"],
  ["machine", "Machine time", "min / part"],
  ["labor", "Labor time", "min / part"],
  ["partCost", "Cost / part", "USD"],
  ["batchCost", "Cost / batch", "USD"],
];
const vendorChoices = [
  ["in-house", "In house"],
  ["outside", "Outside vendor"],
];
const money = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
});
const customType = "Custom operation…";

export function manufacturingSection(ctx, item, occurrence, selection) {
  if (
    item.kind !== "part" ||
    item.is_assembly ||
    itemSupply(item, selection) !== "made"
  )
    return document.createDocumentFragment();
  const draft = manufacturingSession(ctx, item);
  const section = window.BSUI.section({
    title: "Manufacturing",
    role: "manufacturing",
    open: draft.dirty,
  });
  const directory = assignmentDirectory(section.root, ctx, draft, updateTasks);
  const tasksHref =
    "/tasks.html?" +
    new URLSearchParams({ project: ctx.projectId, item: item.id });
  const tabs = node("div", "", "mfg-tabs"),
    content = node("div", "", "mfg-content"),
    status = node("div", "", "mfg-save-status"),
    message = node("span");
  const retry = action("Retry", async () => {
    await draft.save(true);
    if (!draft.error) render();
  });
  status.setAttribute("role", "status");
  status.append(message, retry);
  const operations = action("Operations", () => switchView(false), {
    read: true,
  });
  const builds = action("Production records", () => switchView(true), {
    read: true,
  });
  tabs.append(operations, builds);
  section.body.append(tabs, status, content);
  const expanded = new Set(),
    custom = new Set(),
    entryDrafts = new Map(),
    openSetups = new Set();
  let showBuilds = false,
    updateTotals;
  const defaultQuantity = Math.max(
    1,
    Math.min(100000, Math.ceil(Number(occurrence.quantity) || 1)),
  );
  mountAttentionSummary(ctx, section, {
    prepare() {
      if (showBuilds) switchView(false);
    },
  });
  function switchView(buildMode) {
    showBuilds = buildMode;
    render();
  }
  draft.update = () => {
    const busy = draft.busy || draft.dirty;
    content.setAttribute("aria-busy", String(busy));
    status.hidden = !draft.error;
    message.textContent = draft.error?.message ?? "";
    retry.disabled = draft.busy;
  };
  function render() {
    operations.setAttribute("aria-pressed", String(!showBuilds));
    builds.setAttribute("aria-pressed", String(showBuilds));
    content.replaceChildren();
    if (showBuilds) renderBuilds(content, draft, render);
    else renderOperations();
    draft.update();
  }
  function addOperation() {
    const op = {
      id: crypto.randomUUID(),
      title: "",
      source: "in-house",
      details: [],
    };
    draft.plan.operations.push(op);
    draft.save();
    render();
    operationRoot(op).querySelector("select").focus();
  }
  function operationRoot(op) {
    return content.querySelector('[data-mfg-operation="' + op.id + '"]');
  }
  function focusOperation(op, label) {
    operationRoot(op)
      ?.querySelector('[aria-label="' + label + '"]')
      ?.focus();
  }
  function moveOperation(op, targetId, after) {
    const list = draft.plan.operations;
    const index = list.indexOf(op);
    const target = list.findIndex((row) => row.id === targetId);
    if (target < 0 || target === index) return;
    const to = target + Number(after) - Number(index < target);
    if (index === to) return;
    if (
      op.progress ||
      (op.title && to <= list.findLastIndex((row) => row.progress))
    ) {
      ctx.notify(
        "Undo progress in My tasks before moving work ahead of a started operation.",
      );
      return;
    }
    list.splice(index, 1);
    list.splice(to, 0, op);
    draft.save();
    render();
    operationRoot(op).querySelector(".mfg-grip").focus({ preventScroll: true });
  }
  function updateTasks() {
    if (showBuilds) return;
    for (const op of draft.plan.operations) {
      const row = operationRoot(op);
      const status = operationStatus(draft.plan.operations, op);
      const link = row.querySelector(".mfg-task");
      row.dataset.bucket = status.bucket;
      const missing = status.bucket === "ready" ? directory.blocker(op) : "";
      link.textContent = missing || status.label;
      link.setAttribute(
        "aria-label",
        op.title + " · " + link.textContent + " · My tasks",
      );
      link.title = "View " + op.title + " in My tasks";
    }
  }
  function renderOperations() {
    const list = node("div", "", "mfg-table"),
      head = node("div", "", "mfg-grid mfg-head");
    for (const name of ["", "Operation", "Vendor", "Assigned to", "My tasks"])
      head.append(node("div", name));
    for (const [key, label, unit] of measures) {
      const header = node(
        "div",
        label,
        key.endsWith("Cost") ? "mfg-cost-column" : "",
      );
      header.append(node("small", unit));
      head.append(header);
    }
    list.append(head);
    for (const op of draft.plan.operations) list.append(operationRow(op, list));
    content.append(list);
    updateTasks();
    if (!draft.plan.operations.length)
      content.append(
        node("p", "No manufacturing operations yet.", "mfg-secondary"),
      );
    if (draft.plan.operations.length < MAX_OPERATIONS)
      content.append(action("Add operation", addOperation));
    if (!draft.plan.operations.length) return;
    const estimate = node("div", "", "mfg-estimate"),
      total = node("p", "", "mfg-secondary"),
      time = node("p", "", "mfg-time-total"),
      inputs = node("div", "", "mfg-estimate-inputs");
    const qty = field(
      "Estimate quantity",
      draft.plan.quantity ?? defaultQuantity,
      (value) => {
        draft.plan.quantity = value;
        if (value === null) qty.value = defaultQuantity;
        updateTotals();
        draft.save();
      },
      { kind: "whole" },
    );
    const rate = field(
      "Labor rate",
      draft.plan.rate,
      (value) => {
        draft.plan.rate = value;
        updateTotals();
        draft.save();
      },
      { kind: "number" },
    );
    rate.placeholder = "Optional";
    inputs.append(
      edit(labeled("Estimate quantity", qty)),
      edit(labeled("Labor rate ($/hr)", rate)),
    );
    estimate.append(time, inputs, total);
    content.append(estimate);
    updateTotals = () => {
      const n = draft.plan.quantity ?? defaultQuantity;
      const summary = estimateManufacturing(draft.plan, n);
      time.textContent =
        "For " +
        n +
        (n === 1 ? " part" : " parts") +
        (summary.labor !== null
          ? " · " + compactTime(summary.labor) + " labor"
          : "") +
        (summary.machine !== null
          ? " · " + compactTime(summary.machine) + " machine time"
          : "");
      total.textContent =
        (summary.outside === null
          ? ""
          : "Outside cost " + money.format(summary.outside) + " · ") +
        (summary.incomplete ? "Known cost" : "Estimated cost") +
        " per part " +
        (summary.total !== null ? money.format(summary.total / n) : "—") +
        (draft.plan.rate === null && summary.total !== null
          ? " (outside cost only)"
          : "") +
        (summary.missingVendorCost ? " · Some vendor prices are missing" : "");
    };
    updateTotals();
  }
  function operationRow(op, list) {
    const root = node("div", "", "mfg-operation"),
      row = node("div", "", "mfg-grid mfg-operation-line"),
      handles = node("div", "", "mfg-handles"),
      outside = op.source === "outside";
    root.dataset.mfgOperation = op.id;
    const reorder = action("⠿");
    reorder.classList.add("mfg-grip");
    reorder.setAttribute(
      "aria-description",
      "Drag or use the up and down arrow keys to reorder.",
    );
    reorder.setAttribute("aria-label", "Reorder " + (op.title || "operation"));
    const locked = !!op.progress;
    const priorDraft =
      !op.title &&
      draft.plan.operations
        .slice(draft.plan.operations.indexOf(op) + 1)
        .some((row) => row.progress);
    reorder.disabled = locked || draft.plan.operations.length < 2;
    operationGrip(reorder, root, list, (id, after) =>
      moveOperation(op, id, after),
    );
    const reveal = action(
      "",
      () => {
        if (expanded.has(op.id)) expanded.delete(op.id);
        else expanded.add(op.id);
        render();
        operationRoot(op)
          .querySelector(".mfg-reveal")
          .focus({ preventScroll: true });
      },
      { read: true },
    );
    reveal.classList.add("mfg-reveal");
    const revealLabel = "Details for " + (op.title || "operation");
    reveal.setAttribute("aria-label", revealLabel);
    reveal.setAttribute("aria-expanded", String(expanded.has(op.id)));
    const count = childCount(reveal);
    const updateCount = () => count(op.details.length, op.setups?.length ?? 0);
    updateCount();
    handles.append(reorder, reveal);
    const allTypes = [
      ...new Set([
        ...operationTypes,
        ...draft.plan.operations.map((row) => row.title).filter(Boolean),
      ]),
    ];
    const type = select(
      "Operation",
      [
        ["", "Choose operation"],
        ...allTypes.map((title) => [title, title]),
        ["__custom", customType],
      ],
      custom.has(op.id) && !op.title ? "__custom" : op.title,
      (title) => {
        if (title === "__custom") {
          custom.add(op.id);
          expanded.add(op.id);
          render();
          focusOperation(op, "Operation name");
        } else {
          custom.delete(op.id);
          op.title = title;
          draft.save();
          render();
          focusOperation(op, "Operation");
        }
      },
    );
    type.disabled = locked || priorDraft;
    type.title = priorDraft
      ? "Move this draft after started work to name it."
      : operationTypes.includes(op.title)
        ? ""
        : op.title;
    const vendor = select("Vendor", vendorChoices, op.source, (source) => {
      op.source = source;
      draft.save();
      render();
      focusOperation(op, source === "outside" ? "Vendor name" : "Assigned to");
    });
    vendor.disabled = locked;
    function changeAssignment() {
      draft.save();
      updateTasks();
    }
    const assigneeCell = assignmentCell(
      directory,
      op,
      "people",
      changeAssignment,
    );
    assigneeCell.dataset.label = "Assigned to";
    if (outside) {
      assigneeCell.querySelector("input").placeholder = "Buyer name";
      assigneeCell
        .querySelector("input")
        .setAttribute(
          "aria-description",
          "The internal person responsible for ordering and receiving this part.",
        );
    }
    const typeCell = cell("Operation", type, op.title);
    typeCell.classList.add("project-field-with-flag");
    flagField(
      ctx,
      "manufacturing",
      "op:" + op.id,
      op.title || "Operation",
      root,
      typeCell,
    );
    typeCell.prepend(typeCell.lastElementChild);
    const vendorCell = cell(
      "Vendor",
      vendor,
      outside ? "Outside vendor" : "In house",
    );
    vendorCell.dataset.label = "Vendor";
    if (outside)
      vendorCell.append(
        assignmentCell(directory, op, "vendors", changeAssignment),
      );
    const task = node("a", "", "mfg-task");
    task.href = tasksHref;
    task.addEventListener("click", (event) => {
      if (draft.dirty || draft.busy || entryDrafts.size) {
        event.preventDefault();
        ctx.notify(
          "Finish saving or cancel open entries before viewing My tasks.",
        );
      }
    });
    row.append(handles, typeCell, vendorCell, assigneeCell, task);
    function syncName() {
      if (![...type.options].some((option) => option.value === op.title)) {
        const option = node("option", op.title);
        option.value = op.title;
        type.insertBefore(option, type.lastElementChild);
      }
      type.value = op.title;
      type.title = operationTypes.includes(op.title) ? "" : op.title;
      updateTasks();
      typeCell.lastElementChild.textContent = op.title;
      reveal.setAttribute(
        "aria-label",
        "Details for " + (op.title || "operation"),
      );
      reorder.setAttribute(
        "aria-label",
        "Reorder " + (op.title || "operation"),
      );
      updateTotals();
    }
    const numeric = new Map();
    for (const [key, label, unit] of measures) {
      const cost = key.endsWith("Cost");
      const counterpart = key === "partCost" ? "batchCost" : "partCost";
      const value = outside === cost ? op[key] : null;
      const unavailable = outside !== cost || (cost && op[counterpart] != null);
      const input = field(
        label,
        value,
        (next) => {
          op[key] = next;
          wrap.lastElementChild.textContent = next ?? "";
          if (cost) {
            const other = numeric.get(counterpart);
            other.firstElementChild.disabled = next !== null;
            other.lastElementChild.classList.toggle(
              "mfg-unavailable",
              next !== null,
            );
          }
          updateTotals();
          draft.save();
        },
        { kind: "number", disabled: unavailable },
      );
      input.title = label + " · " + unit;
      const wrap = cell(label, input, value, unavailable);
      wrap.classList.add("mfg-measure");
      wrap.dataset.measureLabel = label + " (" + unit + ")";
      if (cost) wrap.classList.add("mfg-cost-column");
      if (outside !== cost) wrap.classList.add("mfg-inapplicable");
      numeric.set(key, wrap);
      row.append(wrap);
    }
    root.append(row);
    if (expanded.has(op.id)) {
      const details = operationDetails(ctx, draft, op, {
        custom: !locked && !priorDraft && custom.has(op.id),
        onChange: syncName,
        onDetailsChange: updateCount,
        entryDrafts,
        refresh: render,
      });
      if (op.title.toLowerCase() === "mill" || op.setups?.length)
        details.append(
          operationSetups(ctx, draft, op, {
            entryDrafts,
            openSetups,
            onSetupsChange: updateCount,
            refresh: render,
          }),
        );
      const remove = action("Remove operation", async () => {
        const setupIds = (op.setups || []).map((setup) => setup.id);
        const ids = [op.id, ...setupIds];
        const uploading = ids.some((id) => entryDrafts.get(id)?.uploading);
        if (uploading) return;
        const confirmed = await window.BSConfirmation.open({
          title: "Remove operation",
          message:
            'Remove "' + (op.title || "this operation") + '" from this part?',
          confirmLabel: "Remove operation",
          danger: true,
        });
        if (!confirmed) return;
        for (const id of ids) entryDrafts.delete(id);
        for (const id of setupIds) openSetups.delete(id);
        draft.plan.operations = draft.plan.operations.filter(
          (row) => row.id !== op.id,
        );
        draft.save();
        render();
      });
      if (priorDraft)
        details.append(edit(node("p", type.title, "mfg-secondary")));
      if (locked)
        details.append(
          edit(
            node(
              "p",
              "Work has started. Undo progress in My tasks before changing the operation, vendor, assignee or sequence.",
              "mfg-secondary",
            ),
          ),
        );
      else details.append(remove);
      root.append(details);
    }
    return root;
  }
  render();
  return section.root;
}
