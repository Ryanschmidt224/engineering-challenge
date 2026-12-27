import { requestQuoteLink } from "../request-quote-link.js";
import { quoteControl } from "../quote-control.js";
import { section as createSection } from "../ui.js";
import { setupInstructions } from "./setup-instructions.js";
import { focusStepEditor } from "./step-editor.js";
import { revisionLetter } from "../project-presentation.js";
import { workOrderSection } from "./work-orders.js";
import { featureVisibility } from "../feature-visibility.js";
import { setupWindow, handoffControls } from "./traveler.js";
import { operationInfo, completedSteps, showTimeline } from "./progress.js";
import { displayFields, showBatches } from "./display.js";
import {
  operationSpecs,
  setOperationSpecs,
  hasSpecEdits,
} from "./spec-editor.js";
import { assignmentCell, assignmentDirectory } from "./assignment.js";
import { node } from "../workshop-ui.js";
import { itemSupply } from "../project-sourcing.js";
import { flagField, mountAttentionSummary } from "../project-attention.js";
import { action, cell, edit } from "./controls.js";
import { MAX_OPERATIONS } from "./model.js";
import { manufacturingSession } from "./session.js";
import { operationNotes, partNotes } from "./part-notes.js";
import { operationDetails } from "./details.js";
import { setupPage, addSetupControl } from "./setups.js";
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
  if (item.kind !== "part" || itemSupply(item, selection) !== "made")
    return document.createDocumentFragment();
  // A placement's demand is not a default production quantity for the part.
  // Preserve saved estimates, reorder settings and work order quantities.
  if (ctx.partsView) occurrence = { ...occurrence, quantity: 1 };
  const resume = resumeWorkflow(ctx);
  const draft = manufacturingSession(ctx, item, resume);
  const features = featureVisibility();
  // Older single-build routes retain their progress. With production or
  // team controls off, edit the setup without exposing live handoffs.
  const run = features.production && features.team && !item.is_assembly;
  const setupOnly = !run || !!draft.plan.workOrders;
  const section = createSection({
    title: "Manufacturing",
    role: "manufacturing",
    open: draft.dirty || !!resume,
  });
  const directory = assignmentDirectory(section.root, ctx, draft, updateTasks);
  const tasksHref =
    "/tasks.html?" +
    new URLSearchParams(
      ctx.partId
        ? { partId: ctx.partId }
        : { project: ctx.projectId, item: item.id },
    );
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
  const operations = action(
    setupOnly ? "Manufacturing setup" : "Operations",
    () => switchView("operations"),
    {
      read: true,
    },
  );
  const instructions = action(
    "Setup instructions",
    () => switchView("instructions"),
    { read: true },
  );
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

  tabs.append(operations, instructions, batches);
  if (!setupOnly) tabs.append(builds);
  nav.append(tabs, add);
  const panel = node("div", "", "mfg-setup-host");
  const book = setupWindow({
    item,
    close: closeBook,
    select: chooseOperation,
    move: moveOperation,
    complete: toggleComplete,
    setupOnly,
  });
  const { dialog, notice, pages, sheet, footer } = book;
  const entryDrafts = new Map(),
    estimateState = {},
    collapsed = new Set();
  const steps = draft.plan.operations;
  let selected,
    tab,
    choosing,
    menu,
    syncChain,
    controls,
    syncGeneral,
    view =
      run && resume?.batch
        ? "batches"
        : steps.length && resume?.instructions
          ? "instructions"
          : "operations";
  const sharedNotes = partNotes(ctx, item, draft);
  section.body.append(sharedNotes, nav, status, content);
  if (features.production)
    status.after(
      quoteControl(
        ctx.partsView && ctx.partId
          ? { partId: ctx.partId }
          : {
              project: ctx.projectId,
              item: item.id,
              ...(occurrence?.id && { occurrence: occurrence.id }),
            },
      ),
    );
  content.append(panel);
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || !selected) return;
    if (
      choosing ||
      menu ||
      event.target.closest(".setup-step-editor,.mfg-picker,.route-po")
    )
      return;
    event.preventDefault();
    closeBook();
  });
  function reflectBatches() {
    batches.hidden = !run || (!showBatches() && view !== "batches");
  }
  section.root.addEventListener("toggle", reflectBatches);
  new MutationObserver(() => controls?.sync()).observe(sheet, {
    subtree: true,
    attributeFilter: ["data-unsaved-page-edit"],
    childList: true,
  });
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
    batchHost: panel,
    entryDrafts,
    defaultQuantity,
    resume,
    updateTasks,
    showBatches() {
      if (selected && !closeBook()) return;
      switchView("batches");
      section.root.scrollIntoView({ block: "start" });
    },
  });
  const production = workOrderSection({
    ctx,
    item,
    occurrence,
    selection,
    section,
    draft,
    routes,
    nav,
    content,
    showOperations() {
      switchView("operations");
      return view === "operations";
    },
    defaultQuantity,
    resume,
  });
  const pinned = production.design.managed && production.design.pinned;
  if (pinned)
    operations.textContent =
      steps.length || !features.production ? "Local setup" : "Work orders";
  else if (production.design.managed)
    operations.textContent =
      "Draft setup " + revisionLetter(item.revision_level);
  mountAttentionSummary(ctx, section, {
    prepare(key) {
      if (view !== "operations") switchView("operations");
      const op = steps.find((step) => "op:" + step.id === key);
      if (op && mayLeave()) present(op, "General");
    },
  });
  function switchView(next) {
    if (view === next || routes.busy) return;
    if (focusStepEditor(panel.querySelector(".setup-step-editor"))) return;
    if (selected && !closeBook()) return;
    view = next;
    render();
  }
  draft.update = () => {
    dialog.inert = section.root.inert = !!(
      draft.advancing ||
      directory.saving ||
      (routes.busy && !routes.savingNote)
    );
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
    routes.update();
    updateTasks();
  };

  function render() {
    closeChoice();
    menu = undefined;
    reflectBatches();
    for (const [button, key] of [
      [operations, "operations"],
      [instructions, "instructions"],
      [batches, "batches"],
      [builds, "records"],
    ])
      button.setAttribute("aria-pressed", String(view === key));
    instructions.hidden = !steps.length;
    // An existing direct build may still be finished, but new operations
    // belong to reusable setups only.
    add.hidden =
      pinned ||
      !draft.plan.workOrders ||
      view !== "operations" ||
      steps.length >= MAX_OPERATIONS;
    panel.replaceChildren();
    panel.classList.toggle("mfg-records", view === "records");
    if (view === "instructions") {
      panel.append(
        setupInstructions({
          operations: steps,
          templates: draft.templates,
          projectId: ctx.projectId,
          scope: "draft:" + ctx.projectId + ":" + item.id,
          onSave: setupOnly && !pinned ? () => draft.save() : undefined,
        }),
      );
    } else if (view === "records") {
      renderBuilds(panel, draft, render);
      completedSteps(panel, entries(), routes.team);
    } else if (view === "batches") routes.mountBatches();
    else {
      renderOperations();
      if (selected) present(selected, tab);
    }
    draft.update();
  }

  function operationRoot(op) {
    return panel.querySelector('[data-mfg-operation="' + op.id + '"]');
  }
  function focus(op, selector = ".mfg-type") {
    let control = op
      ? selected === op
        ? sheet.querySelector(selector)
        : operationRoot(op)?.querySelector(".mfg-reveal")
      : add;
    if (
      control &&
      !control.getClientRects().length &&
      control.closest("details.mfg-other")
    )
      control.closest("details.mfg-other").open = true;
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
    if (selected && !mayLeave()) return;
    if (choosing?.op === op) {
      closeChoice();
      focus(op);
      return;
    }
    closeChoice();
    menu?.close();
    const trigger = op ? sheet.querySelector(".mfg-type") : add;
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
            source:
              features.purchasing && title.toLowerCase() === "order material"
                ? "outside"
                : "in-house",
            details: [],
          });
      },
      () => {
        closeChoice();
        focus(op);
      },
      item.is_assembly,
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
    if (op) sheet.querySelector(".mfg-operation-line").after(chooser);
    else nav.append(chooser);
    chooser.querySelector("input").focus({ preventScroll: true });
    chooser.querySelector("input").select();
    chooser.scrollIntoView({ block: "nearest" });
  }
  function insert(op, after) {
    if (selected && !mayLeave()) return;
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
    selected = op;
    tab = "General";
    draft.save();
    render();
    focus(op, features.team ? ".mfg-person input" : ".mfg-type");
  }
  function moveOperation(op, targetId, after) {
    if (selected && !mayLeave()) return;
    const list = draft.plan.operations,
      index = list.indexOf(op),
      target = list.findIndex((row) => row.id === targetId);
    if (index < 0 || target < 0 || target === index) return;
    const to = target + Number(after) - Number(index < target);
    if (index === to) return;
    function blocked(message) {
      if (selected) notice.textContent = message;
      else ctx.notify(message);
    }
    if (
      routes.locked(op) ||
      list.some(
        (entry, i) =>
          routes.locked(entry) &&
          i >= Math.min(index, to) &&
          i <= Math.max(index, to),
      )
    ) {
      blocked("Finish the linked work before moving this operation.");
      return;
    }
    if (
      op.progress ||
      (op.title && to <= list.findLastIndex((row) => row.progress))
    ) {
      blocked(
        run
          ? "Undo progress in Work Orders → Operations before moving work ahead of a started operation."
          : "Keep started operations in their saved order.",
      );
      return;
    }
    list.splice(index, 1);
    list.splice(to, 0, op);
    draft.save();
    render();
    if (!selected || selected === op) focus(op);
  }

  function entries() {
    const next = steps.filter(
      (op) => op.title.trim() && op.progress?.stage !== "completed",
    )[1];
    return steps.map((op) => operationInfo(steps, op, routes, directory, next));
  }
  function updateTasks() {
    reflectBatches();
    production.update(view);
    if (view !== "operations") return;
    const data = entries();
    if (!setupOnly) {
      const last = steps.findLast((step) => step.progress);
      for (const entry of data) {
        const op = entry.op;
        entry.reason = routes.activeBatch(op)
          ? "Use the active batch to record progress."
          : entry.complete
            ? last !== op
              ? "Reopen later operations first."
              : ""
            : !entry.current
              ? op.title
                ? "Finish the current operation first."
                : "Name this operation first."
              : routes.locked(op)
                ? "Receive remaining items first."
                : directory.blocker(op) ||
                  (op.source === "outside" && op.progress?.stage !== "received"
                    ? entry.task
                    : "");
        entry.disabled = !!(
          entry.reason ||
          !routes.ready ||
          draft.busy ||
          draft.dirty ||
          draft.error ||
          directory.saving
        );
      }
    }
    syncChain?.(data);
    if (!selected) return;
    const entry = data.find((e) => e.op === selected);
    if (entry) syncGeneral?.(entry);
    controls?.sync();
    for (const handoff of sheet.querySelectorAll(".mfg-handoff"))
      handoff.update();
  }
  function renderOperations() {
    syncChain = undefined;
    if (!steps.length) {
      if (!pinned)
        panel.append(
          node("p", "No manufacturing operations yet.", "mfg-empty"),
        );
      return;
    }
    panel.append(dialog);
    if (!selected) syncChain = book.sequence(steps, null);
  }
  function toggleComplete(op) {
    if (setupOnly || !mayLeave() || !steps.includes(op)) return;
    if (selected !== op) present(op, "General");
    controls.record(op.progress?.stage === "completed" ? "undo" : "complete");
  }

  function mayLeave() {
    if (routes.busy || draft.advancing || directory.saving) return false;
    if (focusStepEditor(sheet.querySelector(".setup-step-editor")))
      return false;
    const po = sheet.querySelector(".route-po[data-unsaved-page-edit]");
    if (!entryDrafts.size && !po) return true;
    notice.dataset.leaveGuard = "";
    notice.textContent = po
      ? "Save or cancel the purchase order edit first."
      : "Finish or cancel the open detail first.";
    return false;
  }
  function closeBook() {
    if (!mayLeave()) return false;
    const previous = selected;
    closeChoice();

    selected = menu = controls = syncGeneral = syncChain = undefined;
    sheet.replaceChildren();
    pages.replaceChildren();
    footer.replaceChildren();
    if (steps.length) {
      syncChain = book.sequence(steps, null);
      updateTasks();
    }
    if (previous)
      operationRoot(previous)
        ?.querySelector(".mfg-reveal")
        ?.focus({ preventScroll: true });
    return true;
  }
  function chooseOperation(op) {
    if (selected === op) return closeBook();
    if (!mayLeave()) return;
    const purchase =
      !setupOnly &&
      featureVisibility().purchasing &&
      op.source === "outside" &&
      !routes.activeBatch(op) &&
      (routes.status(op) ||
        (!routes.ready && !!op.progress) ||
        (!op.progress &&
          directory.current("vendors", op) &&
          !directory.blocker(op)));
    present(op, purchase ? "Purchase order" : op.setups?.[0]?.id || "General");
  }
  function present(op, page) {
    closeChoice();
    selected = op;
    menu = syncGeneral = undefined;
    const setup = op.setups?.find((s) => s.id === page);
    const canPurchase =
      op.source === "outside" && !setupOnly && featureVisibility().purchasing;
    tab =
      setup ||
      page === "Time & cost" ||
      (page === "Purchase order" && canPurchase)
        ? page
        : "General";
    delete notice.dataset.leaveGuard;
    notice.textContent = "";

    syncChain = book.sequence(steps, op);
    pages.replaceChildren();
    sheet.replaceChildren();
    sheet.scrollTop = 0;
    function pageButton(name, key = name) {
      const button = action(
        name,
        () => {
          if (tab === key || !mayLeave()) return;
          present(op, key);
          pages
            .querySelector('[aria-pressed="true"]')
            ?.focus({ preventScroll: true });
        },
        { read: true },
      );
      button.setAttribute("aria-pressed", String(tab === key));
      pages.append(button);
      return button;
    }
    pageButton("General");
    if (canPurchase) pageButton("Purchase order");
    for (const [i, s] of (op.setups || []).entries())
      pageButton("Setup " + (i + 1), s.id).title = s.title;
    pageButton("Time & cost");
    if (op.title.toLowerCase() === "mill" || op.setups?.length) {
      const create = addSetupControl(draft, op, (id) => {
        present(op, id);
        sheet.querySelector(".mfg-setup input")?.focus();
      });
      if (create) {
        create.addEventListener(
          "click",
          (event) => {
            if (!mayLeave()) event.stopImmediatePropagation();
          },
          true,
        );
        pages.append(create);
      }
    }
    if (setupOnly) {
      const enable = action(
        "Edit to update",
        () => dialog.closest(".project-part-page")?.bsEditPage(),
        { read: true },
      );
      enable.classList.add("mfg-enable-edit");
      footer.replaceChildren(
        node(
          "span",
          features.production
            ? "Notes are shared. Setup changes apply to future orders."
            : "",
          "mfg-hint",
        ),
        enable,
        action("Done", closeBook, { read: true }),
      );
    } else
      controls = handoffControls({
        book,
        ctx,
        draft,
        op,
        routes,
        directory,
        entryDrafts,
        close: closeBook,
        select: chooseOperation,
        refresh: render,
      });
    if (setup)
      sheet.append(
        setupPage(ctx, draft, op, setup, {
          entryDrafts,
          refresh: render,
          onDetailsChange: updateTasks,
          remove: () => present(op, "General"),
        }),
      );
    else if (tab === "Purchase order")
      routes.mountOperation(sheet, op, null, true);
    else if (tab === "Time & cost") {
      const fields = node("div", "", "mfg-measures");
      sheet.append(fields);
      let total;
      fields.append(...prices(op, () => total()));
      total = renderEstimate({
        op,
        content: sheet,
        draft,
        defaultQuantity,
        state: estimateState,
      });
    } else general(op);
    updateTasks();
    function open() {
      if (!selected || !dialog.isConnected) return;

      book.focusSelected();
    }
    if (dialog.isConnected) open();
    else requestAnimationFrame(open);
  }
  function property(name, control) {
    const row = node("div", "", "mfg-property");
    row.append(node("span", name), control);
    return row;
  }
  function prices(op, updateTotals) {
    const fields = operationMeasures({
      op,
      draft,
      state: estimateState,
      updateTotals,
    });
    const labels =
      op.source === "outside"
        ? [features.purchasing ? "Vendor cost" : "Outside cost"]
        : ["Setup / batch", "Machine / part", "Labor / part"];
    return [...fields.children].map((el, i) => property(labels[i], el));
  }
  function general(op) {
    const row = node("div", "", "mfg-operation-line"),
      panel = edit(node("div", "", "mfg-picker")),
      outside = op.source === "outside",
      locked = !!op.progress,
      priorDraft =
        !op.title &&
        steps.slice(steps.indexOf(op) + 1).some((step) => step.progress);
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
    flagField(ctx, "manufacturing", "op:" + op.id, name, row, typeCell);
    const move = (id, after) => moveOperation(op, id, after);
    const { purchasing } = features;
    const source = edit(node("div", "", "mfg-source"));
    source.setAttribute("role", "radiogroup");
    source.setAttribute("aria-label", "Source");
    const group = "source-" + op.id;
    const clearPrice = () => {
      delete op.partCost;
      delete op.batchCost;
      delete op.timing;
      estimateState.basis?.delete(op.id);
    };
    for (const [value, label] of [
      ["in-house", "In house"],
      ["outside", "OSV"],
    ]) {
      const radio = node("input"),
        option = node("label");
      radio.type = "radio";
      radio.name = group;
      radio.value = value;
      radio.checked = op.source === value;
      radio.onchange = () => {
        if (!radio.checked || radio.disabled || op.source === value) return;
        op.source = value;
        // Vendor lead time and a shop queue are not interchangeable.
        delete op.timing;
        if (value === "outside") {
          delete op.setup;
          delete op.machine;
          delete op.labor;
        } else {
          delete op.vendor;
          delete op.vendorId;
          clearPrice();
        }
        draft.save();
        render();
        focus(op, ".mfg-source input:checked");
      };
      option.append(radio, label);
      source.append(option);
    }
    const vendor =
      outside &&
      purchasing &&
      assignmentCell(
        directory,
        op,
        "vendors",
        () => {
          clearPrice();
          draft.save();
        },
        { panel },
      );
    const assignee = assignmentCell(
      directory,
      op,
      "people",
      () => draft.save(),
      { panel, steps },
    );
    assignee.classList.add("mfg-person");
    assignee.prepend(icon("person"));
    if (outside && purchasing) {
      assignee
        .querySelector("input")
        .setAttribute(
          "aria-description",
          "The internal person or department responsible for ordering and receiving this part.",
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
    const options = action("", () => toggleTools(options));
    options.setAttribute("aria-label", name + " options");
    options.classList.add("mfg-more");
    options.append(icon("more"));
    const remove = action("Delete operation", () => toggleTools(remove));
    remove.classList.add("mfg-remove");
    remove.prepend(icon("remove"));
    for (const button of [options, remove])
      button.setAttribute("aria-expanded", "false");

    function deleteOperation() {
      const index = steps.indexOf(op);
      if (index < 0 || op.progress || routes.locked(op) || !closeBook()) return;
      steps.splice(index, 1);
      draft.save();
      render();
      focus(steps[index] || steps.at(-1));
    }
    function toggleTools(trigger) {
      if (menu) {
        const same = menu.trigger === trigger;
        menu.close();
        if (same) return;
      }
      if (trigger === remove && !mayLeave()) return;
      closeChoice();
      trigger.setAttribute("aria-expanded", "true");
      function close() {
        toolbar.remove();
        menu = undefined;
        trigger.setAttribute("aria-expanded", "false");
        trigger.focus();
      }
      menu = { trigger, close };
      const toolbar = operationActions({
        op,
        operations: steps,
        move,
        duplicate:
          draft.plan.workOrders &&
          (() => {
            if (mayLeave()) insert(copyOperation(op, directory), op);
          }),
        remove: trigger === remove ? deleteOperation : null,
        close,
      });
      row.after(toolbar);
      toolbar.querySelector("button")?.focus();
    }

    row.append(typeCell, remove, options);
    sheet.append(row);
    const fields = node("div", "", "mfg-fields");
    const more = node("details", "", "mfg-other");
    more.append(node("summary", "More fields"));
    const po = node("a"),
      location = node("span");
    const entries = [
      [
        "source",
        "Source",
        cell("Source", source, outside ? "OSV" : "In house"),
      ],
      ...(vendor ? [["source", "Vendor", vendor]] : []),
      ["assignee", "Assigned to", assignee],
      ["task", "Task status", task],
      ["po", "PO number", po],
      ["location", "Location", location],
    ]
      .filter(([key]) => {
        if (key === "source") return purchasing;
        if (key === "assignee") return features.team;
        if (key === "po") return purchasing && !setupOnly;
        return !setupOnly || !["task", "location"].includes(key);
      })
      .map(([key, name, element]) => [key, property(name, element)]);
    const shown = displayFields(
      section.root.clientWidth || window.innerWidth - 24,
    );
    for (const [key, el] of entries)
      (shown.has(key) ? fields : more).append(el);
    fields.append(
      operationNotes(op, { draft, production: features.production }),
    );
    if (
      outside &&
      purchasing &&
      features.inventory &&
      features.production &&
      !op.progress &&
      op.title
    ) {
      const request = requestQuoteLink({
        projectId: ctx.projectId,
        itemId: item.id,
        opId: op.id,
      });
      request.onclick = (event) => {
        if (draft.dirty || draft.busy || entryDrafts.size) {
          event.preventDefault();
          ctx.notify("Finish saving the operation before requesting prices.");
        }
      };
      fields.append(property("Vendor RFQ", request));
    }
    sheet.append(fields, panel, more);

    // Refresh locks in place when the inventory snapshot arrives.
    const initialDisabled = type.disabled;
    row.syncLink = () => {
      const locked = routes.locked(op);
      type.disabled = initialDisabled || locked;
      options.disabled = locked;
      remove.disabled = locked || !!op.progress;
      remove.title = locked
        ? "Finish the linked work before deleting this operation."
        : op.progress
          ? "Undo progress before deleting this operation."
          : "";
      if (menu?.trigger.disabled) menu.close();
      for (const input of sheet.querySelectorAll(
        ".mfg-source input, .mfg-name",
      ))
        input.disabled = locked || !!op.progress;
    };
    row.syncLink();
    const details = operationDetails(ctx, draft, op, {
      inlineSteps: setupOnly && !pinned,
      onDetailsChange() {
        instructions.refresh();
        updateTasks();
      },
      entryDrafts,
      refresh: render,
    });
    details.prepend(operationSpecs({ ctx, item, draft, op }));
    if (locked)
      details.append(
        edit(
          node(
            "p",
            run
              ? "Undo progress before changing this operation, its assignment or its position."
              : "This operation has recorded progress. Its type and position are locked.",
            "mfg-secondary",
          ),
        ),
      );
    const instructions = setupInstructions({
      inline: true,
      operations: [op],
      templates: draft.templates,
      projectId: ctx.projectId,
      scope: "draft:" + ctx.projectId + ":" + item.id,
      onSave: setupOnly && !pinned ? () => draft.save() : undefined,
    });
    if (setupOnly) {
      sheet.append(instructions, details);
      more.hidden = !more.querySelector(".mfg-property");
      return;
    }
    const timeline = node("div");
    sheet.append(instructions, details, timeline);
    routes.mountOperation(
      sheet,
      op,
      operationHandoff({
        draft,
        op,
        directory,
        entryDrafts,
        record: controls.record,
        routes,
      }),
    );
    syncGeneral = (entry) => {
      task.textContent = entry.task;
      task.setAttribute(
        "aria-label",
        op.title + " · " + entry.task + " · My tasks",
      );
      const link = entry.linked;
      po.textContent = purchasing ? link?.number || "" : "";
      if (purchasing && link?.orderId)
        po.href =
          "/inventory.html?order=" +
          encodeURIComponent(link.orderId) +
          "#orders";
      else po.removeAttribute("href");
      location.textContent = link?.place || "";
      if (po.parentNode) po.parentNode.hidden = !po.textContent;
      location.parentNode.hidden = !location.textContent;
      more.hidden = !more.querySelector(".mfg-property:not([hidden])");
      showTimeline(timeline, entry, routes.team, collapsed);
    };
  }
  render();
  if (resume) {
    const op = steps.find((step) => step.id === resume.operation);
    if (op) {
      if (resume.purchase) present(op, "Purchase order");
      else if (ctx.partsView) present(op, "General");
      else chooseOperation(op);
    }
    requestAnimationFrame(() => {
      if (!section.root.isConnected) return;
      section.root.open = true;
      if (resume.operation && !op)
        ctx.notify("This operation is no longer in the manufacturing setup.");
      if (!op) section.root.scrollIntoView({ block: "start" });
    });
  }
  return section.root;
}
