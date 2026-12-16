import { manufacturingProgress } from "./progress.js";
import { manufacturingDisplay, bindColumns } from "./display.js";
import {
  operationSpecs,
  setOperationSpecs,
  hasSpecEdits,
} from "./spec-editor.js";
import { assignmentCell, assignmentDirectory } from "./assignment.js";
import { operationStatus } from "./workflow.js";
import { node } from "../workshop-ui.js";
import { itemSupply } from "../project-sourcing.js";
import { flagField, mountAttentionSummary } from "../project-attention.js";
import { action, childCount, edit } from "./controls.js";
import { MAX_OPERATIONS } from "./model.js";
import { manufacturingSession } from "./session.js";
import { operationGrip } from "./drag.js";
import { operationDetails } from "./details.js";
import { operationSetups } from "./setups.js";
import { renderBuilds } from "./builds.js";
import { icon } from "./icons.js";
import { operationHandoff } from "./handoff.js";
import { routeWorkspace, resumeWorkflow } from "./route-workspace.js";
import { operationMeasures, renderEstimate } from "./estimate.js";
import {
  copyOperation,
  operationActions,
  operationChooser,
} from "./operations.js";

export function manufacturingSection(ctx, item, occurrence, selection) {
  if (
    item.kind !== "part" ||
    item.is_assembly ||
    itemSupply(item, selection) !== "made"
  )
    return document.createDocumentFragment();
  const draft = manufacturingSession(ctx, item);
  const resume = resumeWorkflow(ctx);
  const section = window.BSUI.section({
    title: "Manufacturing",
    role: "manufacturing",
    open: draft.dirty || !!resume,
  });
  const directory = assignmentDirectory(section.root, ctx, draft, updateTasks);
  const tasksHref =
    "/tasks.html?" +
    new URLSearchParams({ project: ctx.projectId, item: item.id });
  const tabs = node("span", "", "mfg-tabs"),
    content = node("div", "", "mfg-content"),
    status = node("div", "", "mfg-save-status"),
    message = node("span");
  const retry = action("Retry", async () => {
    await draft.save(true);
    if (!draft.error) render();
  });
  status.setAttribute("role", "status");
  status.append(message, retry);
  const operations = action("Operations", () => switchView("operations"), {
    read: true,
  });
  const batches = action("Batches", () => switchView("batches"), {
    read: true,
  });
  const builds = action("Production records", () => switchView("records"), {
    read: true,
  });
  const add = action("Add operation", () => openChoice(null));
  add.classList.add("mfg-add");
  add.prepend(icon("plus"));
  add.append(icon("down"));
  add.setAttribute("aria-expanded", "false");
  const nav = node("div", "", "mfg-toolbar");
  const display = manufacturingDisplay(section.root, content);
  tabs.append(operations, batches, builds);
  nav.append(tabs, display.button, add);
  const progress = manufacturingProgress(
    section,
    tabs,
    content,
    switchView,
    directory,
  );
  section.body.append(nav, display.panel, status, content);
  const expanded = new Set(resume?.operation ? [resume.operation] : []),
    entryDrafts = new Map(),
    openSetups = new Set(),
    estimateState = {};
  let view = resume?.batch ? "batches" : "operations",
    updateTotals,
    choosing,
    menu;
  const defaultQuantity = Math.max(
    1,
    Math.min(100000, Math.ceil(Number(occurrence.quantity) || 1)),
  );
  const routes = routeWorkspace({
    ctx,
    draft,
    item,
    occurrence,
    section,
    content,
    entryDrafts,
    defaultQuantity,
    resume,
    updateTasks,
    showBatches() {
      switchView("batches");
      section.root.scrollIntoView({ block: "start" });
    },
  });
  mountAttentionSummary(ctx, section, {
    prepare() {
      if (view !== "operations") switchView("operations");
      progress.reveal();
    },
  });
  function switchView(next) {
    if (view === next || routes.busy) return;
    view = next;
    render();
  }
  function refreshHandoffs() {
    for (const handoff of content.querySelectorAll(".mfg-handoff"))
      handoff.update();
  }
  draft.update = () => {
    section.root.inert = !!(draft.advancing || directory.saving || routes.busy);
    section.root.toggleAttribute("data-unsaved-page-edit", !!entryDrafts.size);
    content.setAttribute(
      "aria-busy",
      String(!!(draft.busy || draft.dirty || directory.saving)),
    );
    status.hidden = !draft.error;
    message.textContent = draft.error?.message ?? "";
    retry.disabled = draft.busy;
    for (const panel of content.querySelectorAll(".mfg-specs"))
      panel.update?.();
    refreshHandoffs();
    routes.update();
  };
  function render() {
    closeChoice();
    menu = undefined;
    display.show(view === "operations");
    const showBuilds = view === "records";
    operations.setAttribute("aria-pressed", String(view === "operations"));
    batches.setAttribute("aria-pressed", String(view === "batches"));
    builds.setAttribute("aria-pressed", String(showBuilds));
    add.hidden =
      view !== "operations" || draft.plan.operations.length >= MAX_OPERATIONS;
    content.replaceChildren();
    content.classList.toggle("mfg-records", showBuilds);
    if (showBuilds) renderBuilds(content, draft, render);
    else if (view === "batches") routes.mountBatches();
    else if (view === "operations") renderOperations();
    if (view !== "operations") updateTasks();
    draft.update();
  }
  function operationRoot(op) {
    return content.querySelector('[data-mfg-operation="' + op.id + '"]');
  }
  function focus(op, selector = ".mfg-type") {
    const control = op ? operationRoot(op)?.querySelector(selector) : add;
    control?.focus({ preventScroll: true });
    control?.scrollIntoView({ block: "nearest" });
  }
  function closeChoice() {
    if (!choosing) return;
    const { trigger, chooser } = choosing;
    choosing = undefined;
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-controls");
    chooser.remove();
  }
  section.root.addEventListener("toggle", () => {
    if (!section.root.open) closeChoice();
  });
  function openChoice(op) {
    if (choosing?.op === op) {
      closeChoice();
      focus(op);
      return;
    }
    closeChoice();
    if (menu) render();
    const trigger = op ? operationRoot(op).querySelector(".mfg-type") : add;
    const chooser = operationChooser(
      draft.plan.operations,
      op?.title || "",
      async (title) => {
        closeChoice();
        if (op) {
          if (
            hasSpecEdits(op, title) &&
            !(await window.BSConfirmation.open({
              title: "Replace specifications?",
              message:
                "Changing the operation replaces its specifications with the defaults for " +
                title +
                ".",
              confirmLabel: "Replace specifications",
            }))
          ) {
            focus(op);
            return;
          }
          const previous = op.title;
          op.title = title;
          setOperationSpecs(op, previous);
          draft.save();
          render();
          focus(op);
        } else
          insert({
            id: crypto.randomUUID(),
            title,
            source: "in-house",
            details: [],
          });
      },
      () => {
        closeChoice();
        focus(op);
      },
    );
    chooser.id = "mfg-chooser-" + crypto.randomUUID();
    choosing = { chooser, trigger, op };
    trigger.setAttribute("aria-expanded", "true");
    trigger.setAttribute("aria-controls", chooser.id);
    chooser.addEventListener("focusout", (event) => {
      if (
        choosing?.chooser === chooser &&
        event.relatedTarget !== trigger &&
        !chooser.contains(event.relatedTarget)
      )
        closeChoice();
    });
    if (op) operationRoot(op).firstElementChild.after(chooser);
    else nav.append(chooser);
    chooser.querySelector("input").focus({ preventScroll: true });
    chooser.querySelector("input").select();
    chooser.scrollIntoView({ block: "nearest" });
  }
  function insert(op, after) {
    const list = draft.plan.operations;
    if (list.length >= MAX_OPERATIONS) return;
    const position = after
      ? Math.max(
          list.indexOf(after),
          list.findLastIndex((step) => step.progress),
        ) + 1
      : list.length;
    setOperationSpecs(op, undefined, ctx, item);
    list.splice(position, 0, op);
    draft.save();
    render();
    focus(op, ".mfg-person input");
  }
  function moveOperation(op, targetId, after) {
    const list = draft.plan.operations,
      index = list.indexOf(op),
      target = list.findIndex((row) => row.id === targetId);
    if (target < 0 || target === index) return;
    const to = target + Number(after) - Number(index < target);
    if (index === to) return;
    if (
      routes.locked(op) ||
      list.some(
        (entry, i) =>
          routes.locked(entry) &&
          i >= Math.min(index, to) &&
          i <= Math.max(index, to),
      )
    ) {
      ctx.notify(
        "Finish the linked batch or purchase order before moving this operation.",
      );
      return;
    }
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
    focus(op);
  }
  function updateTasks() {
    if (view !== "operations")
      return progress(draft.plan.operations, routes, view, operationRoot);
    for (const op of draft.plan.operations) {
      const row = operationRoot(op);
      if (!row) continue;
      const state =
        routes.status(op) || operationStatus(draft.plan.operations, op);
      row.showReferences(state);
      const link = row.querySelector(".mfg-task");
      const missing =
        !routes.locked(op) && state.bucket === "ready"
          ? directory.blocker(op)
          : "";
      row.dataset.bucket = missing ? "blocked" : state.bucket;
      link.textContent = missing || state.label;
      link.setAttribute(
        "aria-label",
        op.title + " · " + link.textContent + " · My tasks",
      );
      link.title = "View " + op.title + " in My tasks";
    }
    progress(draft.plan.operations, routes, view, operationRoot);
    display.apply();
    refreshHandoffs();
  }
  function renderOperations() {
    const list = node("div", "", "mfg-table");
    if (draft.plan.operations.length) {
      const head = node("div", "", "mfg-grid mfg-head");
      list.append(head);
      for (const op of draft.plan.operations)
        list.append(operationRow(op, list));
    } else
      list.append(node("p", "No manufacturing operations yet.", "mfg-empty"));
    content.append(list);
    updateTasks();
    if (draft.plan.operations.length)
      updateTotals = renderEstimate({
        content,
        draft,
        defaultQuantity,
        state: estimateState,
      });
  }
  function operationRow(op, list) {
    const root = node("div", "", "mfg-operation"),
      row = node("div", "", "mfg-grid mfg-operation-line"),
      panel = edit(node("div", "", "mfg-picker")),
      outside = op.source === "outside",
      locked = !!op.progress,
      steps = draft.plan.operations,
      priorDraft =
        !op.title &&
        steps.slice(steps.indexOf(op) + 1).some((step) => step.progress);
    root.dataset.mfgOperation = op.id;
    const reveal = action(
      "",
      () => {
        if (expanded.has(op.id)) expanded.delete(op.id);
        else expanded.add(op.id);
        render();
        focus(op, ".mfg-reveal");
      },
      { read: true },
    );
    reveal.classList.add("mfg-reveal");
    reveal.setAttribute(
      "aria-label",
      "Details for " + (op.title || "operation"),
    );
    reveal.setAttribute("aria-expanded", String(expanded.has(op.id)));
    if (op.title.trim()) {
      const mark = node("span", "", "mfg-mark");
      mark.setAttribute("aria-hidden", "true");
      reveal.append(mark);
    }
    reveal.append(icon(expanded.has(op.id) ? "down" : "right"));
    const count = childCount(reveal);
    const updateCount = () => count(op.details.length, op.setups?.length ?? 0);
    updateCount();
    const name = op.title || "Choose operation";
    const typeCell = node("div", "", "mfg-title project-field-with-flag");
    const type = action("", () => openChoice(op));
    type.disabled = locked || priorDraft;
    type.classList.add("mfg-type");
    if (priorDraft)
      type.title = "Move this draft after started work to name it.";
    type.append(node("span", name));
    if (!type.disabled) type.append(icon("down"));
    typeCell.append(type, node("strong", name, "mfg-read-cell"));
    flagField(ctx, "manufacturing", "op:" + op.id, name, root, typeCell);
    const move = (id, after) => moveOperation(op, id, after);
    if (!locked && steps.length > 1) {
      operationGrip(reveal, root, list, move);
      if (!type.disabled) operationGrip(type, root, list, move);
    }
    const oldVendor = op.vendorId || op.vendor;
    function changeAssignment() {
      const switchedVendor =
        outside &&
        (oldVendor !== (op.vendorId || op.vendor) || op.source !== "outside");
      if (switchedVendor) {
        delete op.partCost;
        delete op.batchCost;
        estimateState.basis?.delete(op.id);
      }
      if (!outside && op.source === "outside") {
        delete op.setup;
        delete op.machine;
        delete op.labor;
      }
      draft.save();
      if (switchedVendor || (op.source === "outside") !== outside) {
        render();
        focus(op, ".mfg-person input");
      } else updateTasks();
    }
    const source = assignmentCell(directory, op, "vendors", changeAssignment, {
      panel,
    });
    source.dataset.label = "Source";
    source.classList.add("mfg-source");
    if (!locked) source.append(edit(icon("down")));
    const assignee = assignmentCell(directory, op, "people", changeAssignment, {
      panel,
    });
    assignee.dataset.label = outside ? "Buyer" : "Assigned to";
    assignee.classList.add("mfg-person");
    assignee.prepend(icon("person"));
    if (outside) {
      const input = assignee.querySelector("input");
      input.placeholder = "Buyer name";
      input.setAttribute(
        "aria-description",
        "The internal person responsible for ordering and receiving this part.",
      );
    }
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
    const measures = node("div", "", "mfg-measures");
    measures.append(
      operationMeasures({
        op,
        draft,
        state: estimateState,
        updateTotals: () => updateTotals(),
      }),
    );
    const options = action("", () => {
      if (menu === op) {
        render();
        focus(op, ".mfg-more");
        return;
      }
      render();
      menu = op;
      operationRoot(op)
        .querySelector(".mfg-more")
        .setAttribute("aria-expanded", "true");
      const toolbar = operationActions({
        op,
        operations: steps,
        move,
        duplicate: () => insert(copyOperation(op, directory), op),
        remove: () => {
          if (hasDraft()) return;
          for (const setup of op.setups || []) openSetups.delete(setup.id);
          expanded.delete(op.id);
          const index = steps.indexOf(op);
          steps.splice(index, 1);
          draft.save();
          render();
          focus(steps[index] || steps.at(-1));
        },
        close: () => {
          render();
          focus(op, ".mfg-more");
        },
        hasDraft: hasDraft(),
      });
      operationRoot(op).firstElementChild.after(toolbar);
      toolbar.querySelector("button")?.focus();
    });
    function hasDraft() {
      return (
        entryDrafts.has(op.id) ||
        op.setups?.some((setup) => entryDrafts.has(setup.id)) ||
        false
      );
    }
    options.setAttribute("aria-label", name + " options");
    options.setAttribute("aria-expanded", "false");
    options.classList.add("mfg-more");
    options.append(icon("more"));
    row.append(reveal, typeCell, source, assignee, task, measures, options);
    root.append(row, panel);
    bindColumns(root, {
      reveal,
      title: typeCell,
      source,
      assignee,
      task,
      measures,
      options,
    });
    routes.bindOperation(root, op);
    if (expanded.has(op.id)) {
      const details = operationDetails(ctx, draft, op, {
        onDetailsChange: updateCount,
        entryDrafts,
        refresh: render,
      });
      details.prepend(operationSpecs({ ctx, item, draft, op }));
      if (op.title.toLowerCase() === "mill" || op.setups?.length)
        details.append(
          operationSetups(ctx, draft, op, {
            entryDrafts,
            openSetups,
            onSetupsChange: updateCount,
            refresh: render,
            setupActions: details.querySelector(".mfg-setup-actions"),
          }),
        );
      if (locked)
        details.append(
          edit(
            node(
              "p",
              "Undo progress before changing this operation, its assignment or its position.",
              "mfg-secondary",
            ),
          ),
        );
      routes.mountOperation(
        details,
        op,
        operationHandoff({ ctx, draft, op, directory, entryDrafts, render }),
      );
      root.append(details);
    }
    return root;
  }
  render();
  if (resume)
    requestAnimationFrame(() => {
      section.root.open = true;
      (operationRoot({ id: resume.operation }) || section.root).scrollIntoView({
        block: "start",
      });
    });
  return section.root;
}
