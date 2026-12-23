import {
  revisionDecision,
  decisionForm,
  needsDecision,
} from "./revision-decision.js";
import { designLink, designLabel, reviewLink } from "./job-design.js";
import { routedTo } from "./departments.js";
import { assignmentCell } from "./assignment.js";
import { revisionLetter } from "../project-presentation.js";
import { beginActivity } from "../activity-feedback.js";
import { featureVisibility } from "../feature-visibility.js";
import { orderAction, orderHelp } from "./visibility.js";
import { fileLink } from "../project-information.js";
import { node } from "../workshop-ui.js";
import { action, cell, edit, field } from "./controls.js";
import { operationDetails } from "./details.js";
import { renderRoutePO } from "./route-po.js";
import { linkedOrder } from "./route-po-model.js";
import { assemblyFields, assemblyLink, traceLabel } from "./assembly-fields.js";
import { workMaterials } from "./work-materials.js";
import { setupWindow } from "./traveler.js";
import { operationStatus, resolveEntry } from "./workflow.js";

const read = (label, handler) => action(label, handler, { read: true });
const current = (order) =>
  order.operations.find((op) => op.progress?.stage !== "completed");
const stamp = (at) =>
  new Date(at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
const member = (team, op) =>
  resolveEntry(team.people, op.assigneeId, op.assignee);
const source = (team, op) => resolveEntry(team.vendors, op.vendorId, op.vendor);
const general = "General";
const timeCost = "Time & cost";
const purchase = "Purchase order";
const materials = "Materials";

function property(parent, label, value) {
  const row = node("div", "", "mfg-property");
  row.append(
    node("span", label),
    value instanceof Node ? value : node("span", value || "—", "mfg-note-text"),
  );
  parent.append(row);
}

// Render the same photos, linked documents, instructions and fixtures as
// setup. Never mount the editor's add/remove actions on a released snapshot.
function details(parent, ctx, order, op) {
  if (!op.details.length) return;
  const contents = operationDetails(
    order.releaseId ? { ...ctx, projectId: order.releaseProjectId } : ctx,
    { templates: order.templates || [] },
    op,
    { entryDrafts: new Map() },
  );
  for (const control of contents.querySelectorAll("[data-page-edit]"))
    control.remove();
  parent.append(contents);
}
function specifications(parent, ctx, specs, order) {
  if (!specs?.fields.length) return;
  const fields = specs.fields.filter(
    (f) => f.seeDrawing || f.value || f.required,
  );
  if (!fields.length) return;
  const files = order.releaseId
    ? order.releaseFiles
    : ctx.client.state.files || [];
  parent.append(node("strong", "Specifications", "wo-subheading"));
  for (const f of fields) {
    let value = f.value;
    if (f.seeDrawing) value = "See Drawing";
    else if (f.type === "document" && value) {
      const file = files.find((row) => row.id === value);
      value = file
        ? fileLink(
            order.releaseId ? { projectId: order.releaseProjectId } : ctx,
            file,
          )
        : "Drawing unavailable";
    } else if (f.type === "checkbox" && value)
      value = value === "yes" ? "Yes" : "No";
    property(parent, f.label, value || "Required");
  }
  if (specs.verified)
    property(
      parent,
      "Verified at setup",
      specs.verified.by + " · " + stamp(specs.verified.at),
    );
}

// Work order edits stay local until the revision-checked Save changes action.
function operationPage({
  page,
  sheet,
  ctx,
  order,
  op,
  state,
  editable,
  linked,
  phase,
  advance,
  blocked,
  onChange,
  cancel,
}) {
  const outside = op.source === "outside";
  const controls = [];
  const locked = !editable || linked || op.progress;
  const person = member(state.team, op);
  const vendor = outside && source(state.team, op);
  const table = node("div", "", "wo-values");
  property(table, "Design", designLink(order));
  if (order.assembly && featureVisibility().inventory) {
    const link = assemblyLink(order);
    link.target = "_blank";
    link.rel = "noopener";
    property(table, "Assembly", link);
    if (order.trace) property(table, "Finished", traceLabel(order.trace));
  }
  if (op.instructionLevel) {
    const versions = ["Instructions " + revisionLetter(op.instructionLevel)];
    if (op.toolingLevel)
      versions.push("Tooling " + revisionLetter(op.toolingLevel));
    property(table, "Approved setup", versions.join(" · "));
  }
  if (order.originalPart)
    property(
      table,
      "Starting part",
      order.originalPart.partNumber +
        " Rev " +
        revisionLetter(order.originalPart.revision) +
        " × " +
        order.quantity +
        " " +
        order.unit,
    );
  const draft = { ...op };
  let vendorText;
  function track() {
    const changed = {};
    if (
      draft.assigneeId !== op.assigneeId ||
      draft.assignee !== op.assignee ||
      draft.department !== op.department
    ) {
      changed.assigneeId = draft.assigneeId || "";
      changed.department = draft.department || "";
    }
    if (
      vendorText !== undefined ||
      draft.vendorId !== op.vendorId ||
      draft.vendor !== op.vendor
    ) {
      changed.vendorId = vendorText === undefined ? draft.vendorId || "" : "";
      if (!changed.vendorId) changed.vendor = vendorText ?? draft.vendor ?? "";
    }
    for (const { control: input, key, initial } of controls) {
      if (input.value === initial && !input.validity.badInput) continue;
      changed[key] =
        input.type === "number"
          ? input.value === ""
            ? null
            : input.valueAsNumber
          : input.value;
    }
    onChange(changed);
  }
  function add(label, key, control, value) {
    if (!control) return property(table, label, value);
    controls.push({ control, key, initial: control.value });
    control.addEventListener("input", track);
    control.addEventListener("change", track);
    property(table, label, cell(label, control, value || "—"));
  }
  if (page === timeCost) {
    for (const [key, label] of [
      ["minutes", "Actual minutes"],
      ["actualCost", "Actual cost"],
    ]) {
      const control =
        editable && field(label, op[key], null, { kind: "number" });
      if (control) {
        control.max = "1000000000";
        if (key === "actualCost") {
          control.placeholder = "$";
          control.step = "0.01";
        }
      }
      const value =
        op[key] == null
          ? ""
          : key === "minutes"
            ? String(op[key])
            : "$" + op[key].toFixed(2);
      add(label, key, control, value);
    }

    sheet.append(table);
    return;
  }
  const { team, purchasing } = featureVisibility();
  const directory = {
    choices: (kind) => state.team[kind].filter((entry) => !entry.archived),
    current: (kind, entry) =>
      kind === "people" ? member(state.team, entry) : source(state.team, entry),
  };
  function assign(label, kind, value) {
    if (locked) return property(table, label, value);
    const panel = edit(node("div", "", "mfg-picker"));
    const control = assignmentCell(directory, draft, kind, track, {
      panel,
      steps: order.operations,
      preview:
        kind === "vendors"
          ? (text) => {
              vendorText = text;
              track();
            }
          : undefined,
    });
    property(table, label, control);
    table.append(panel);
  }
  if (team) assign("Assigned to", "people", routedTo(op, person));
  if (outside) {
    if (purchasing)
      assign("Vendor", "vendors", vendor?.name || op.vendor || "Unassigned");
    const status = node("div", "", "wo-inline");
    if (linked && !purchasing)
      status.append(
        node("span", linked.label === "Received" ? phase.label : "On hold"),
      );
    else if (linked)
      status.append(read(linked.number + " · " + linked.label, linked.open));
    else {
      status.append(
        node(
          "span",
          order.cancelledAt && !op.progress ? "Cancelled" : phase.label,
        ),
      );
      if (editable && ["order", "receive"].includes(phase.action)) {
        const manual = action(
          phase.action === "order" ? "Mark ordered" : "Mark received",
          () => advance(phase.action),
        );
        manual.disabled = !!blocked;
        manual.title = blocked;
        status.append(manual);
      }
    }
    property(table, "Order", status);
  }
  const notes =
    editable && field("Notes", op.note, null, { kind: "textarea", max: 2000 });
  if (notes) notes.rows = 2;
  add("Notes", "note", notes, op.note);
  sheet.append(table);
  details(sheet, ctx, order, op);
  specifications(sheet, ctx, op.specs, order);
  for (const event of op.progress?.events || []) {
    property(
      sheet,
      event.stage[0].toUpperCase() + event.stage.slice(1),
      event.by + " · " + stamp(event.at),
    );
  }
  const actions = node("div", "", "wo-inline");
  actions.append(
    node("span", "Released " + stamp(order.createdAt), "mfg-secondary"),
  );
  if (!order.completedAt && !order.cancelledAt && !order.revisionHold?.blocked)
    actions.append(action("Cancel work order", cancel));
  sheet.append(actions);
}

export function openWorkOrder({
  ctx,
  item,
  occurrence,
  host,
  state,
  order,
  operationId,
  materialStockId = null,
  change,
  refresh,
}) {
  const workOrderId = order.id;
  let selected = operationId || (current(order) || order.operations[0]).id;
  let page = materialStockId !== null ? materials : general,
    pending = false,
    dirty = false,
    confirming = false;
  const book = setupWindow({
    item,
    close,
    select: (op) => choose(op.id, general),
  });
  const { dialog, sheet, pages, footer, notice } = book;
  dialog.setAttribute("aria-label", "Work order " + order.number);
  const heading = dialog.querySelector(".mfg-caption strong");
  heading.textContent = [
    order.number,
    designLabel(order),
    order.quantity + " " + order.unit,
    order.partNumber,
    order.partName,
  ]
    .filter(Boolean)
    .join(" · ");
  heading.title = heading.textContent;
  const good = field("Good quantity", order.quantity, null, {
    kind: "number",
    required: true,
  });
  good.max = String(order.quantity);
  good.step = order.unit.toLowerCase() === "pcs" ? "1" : "0.0001";
  // A technician can check a drawing or an earlier operation without losing
  // the inspection entry. Only submit it with the final stock receipt.
  const results = edit(node("div", "", "wo-inspection"));
  const readResults =
    order.assembly && !order.completedAt && assemblyFields(results);
  const editingPO = () =>
    !!sheet.querySelector(".route-po[data-unsaved-page-edit]");
  const observer = new MutationObserver(() => {
    if (!dirty && !editingPO() && notice.hasAttribute("data-leave-guard"))
      clearNotice();
  });
  observer.observe(sheet, {
    childList: true,
    subtree: true,
    attributeFilter: ["data-unsaved-page-edit"],
  });
  function clearNotice() {
    delete notice.dataset.leaveGuard;
    notice.replaceChildren();
  }
  function canLeave() {
    if (pending) return false;
    if (!dirty && !editingPO()) return true;
    if (!notice.childNodes.length) {
      notice.dataset.leaveGuard = "";
      notice.textContent = dirty
        ? "Save or discard your changes first."
        : "Finish or cancel the PO edit first.";
    }
    return false;
  }
  function dismiss() {
    observer.disconnect();
    dialog.close();
    dialog.remove();
  }
  function close() {
    if (canLeave()) dismiss();
  }
  function choose(id, tab) {
    if (!canLeave()) return;
    selected = id;
    page = tab;
    draw();
  }

  // Refresh both the list and this window after each successful write. Keep
  // the order ID fixed even when another order for this part is now current.
  async function update(command) {
    if (pending || !dialog.open)
      throw Error("Finish the current change first.");
    pending = true;
    clearNotice();
    dialog.inert = true;
    dialog.setAttribute("aria-busy", "true");
    const end = beginActivity(
      dialog,
      command ? "Saving work order…" : "Refreshing…",
    );
    try {
      const latest = command ? await change(command, state) : await refresh();
      const saved = latest?.workOrders?.find((row) => row.id === workOrderId);
      if (!saved)
        throw Object.assign(Error("Refresh to check the latest work order."), {
          status: 409,
        });
      state = latest;
      order = saved;
      if (
        command?.transition === "complete" ||
        command?.action === "cancelWorkOrder" ||
        (command?.action === "decideWork" && order.scrappedAt)
      ) {
        if (order.completedAt || order.cancelledAt) {
          dismiss();
          return latest;
        }
        selected = current(order).id;
        page = general;
      }
      return latest;
    } catch (error) {
      if (error.status === 401) ctx.signIn();
      notice.textContent = error.message;
      if (error.status === 409 || error.uncertain) {
        if (editingPO()) notice.append(" Close the PO edit before refreshing.");
        notice.append(
          " ",
          read(dirty ? "Discard changes and refresh" : "Refresh", () => {
            if (!pending && !editingPO()) submit(null);
          }),
        );
      }
      throw error;
    } finally {
      pending = false;
      end();
      dialog.inert = false;
      dialog.removeAttribute("aria-busy");
    }
  }
  async function submit(command) {
    let result;
    try {
      result = await update(command);
    } catch {
      // update kept the current editor mounted and reported the failure.
      return;
    }
    if (dialog.isConnected) draw();
    return result;
  }
  async function savePO(command) {
    const result = await update(command);
    // renderRoutePO needs the newly saved draft mounted before it places it.
    if (dialog.isConnected) draw();
    return result;
  }
  function draw() {
    clearNotice();
    dirty = false;
    confirming = false;
    delete dialog.dataset.unsavedPageEdit;
    const ops = order.operations;
    const op = ops.find((step) => step.id === selected);
    const active = current(order);
    const closed = !!(order.completedAt || order.cancelledAt);
    const phase = operationStatus(ops, op);
    const { inventory, purchasing, team } = featureVisibility();
    const reserved = inventory && order.materials?.some((row) => row.reserved);
    if (
      (!purchasing && page === purchase) ||
      (!inventory && page === materials)
    )
      page = general;
    const editable = !closed && phase.bucket !== "completed";
    const person = member(state.team, op),
      vendor = source(state.team, op);
    const outside = op.source === "outside";
    const projectId = order.projectId,
      itemId = order.itemId;
    const po =
      outside && linkedOrder(state.orders, { projectId, itemId, opId: op.id });
    const line = po && po.lines.find((l) => l.opId === op.id);
    const linked = po && {
      number: po.number,
      label:
        line.received >= line.quantity
          ? "Received"
          : po.status === "draft"
            ? "Draft"
            : line.received
              ? "Partially received"
              : "Ordered",
      open: () => choose(op.id, purchase),
    };
    const awaitingParts =
      order.assembly && order.materials?.some((m) => m.consumed < m.required);
    const blocked =
      op.reviewHold ||
      (order.assembly &&
        !inventory &&
        "Enable Inventory to continue this assembly.") ||
      (awaitingParts && "Issue all components in Materials first.") ||
      (team && (!person || person.archived)
        ? "Assign a person in General."
        : purchasing &&
            outside &&
            (!op.vendor?.trim() ||
              (op.vendorId && !vendor) ||
              vendor?.archived) &&
            !op.progress
          ? "Select a vendor in General."
          : "");
    const final = op === ops.at(-1);
    const completable =
      editable &&
      op === active &&
      !blocked &&
      phase.action === "complete" &&
      (!line || line.received >= line.quantity);
    const entries = ops.map((row, i) => {
      const complete = row.progress?.stage === "completed";
      return {
        complete,
        owner: routedTo(row, member(state.team, row)),
        vendor:
          row.source === "outside"
            ? source(state.team, row)?.name || row.vendor || "Unassigned"
            : "In house",
        label: complete
          ? "Complete"
          : closed
            ? order.scrappedAt
              ? "Scrapped"
              : "Cancelled"
            : row.reviewHold
              ? "On hold"
              : active === row
                ? "Current"
                : ops[i - 1] === active
                  ? "Next"
                  : "Not started",
        bucket: complete
          ? "completed"
          : !closed && row === active
            ? "ready"
            : "upcoming",
      };
    });
    book.sequence(ops, op)(entries);
    pages.replaceChildren();
    sheet.replaceChildren();
    sheet.scrollTop = 0;
    function tab(title, id = title) {
      const control = read(title, () => choose(op.id, id));
      control.setAttribute("aria-pressed", String(id === page));
      pages.append(control);
    }
    tab(general);
    tab(timeCost);
    if (inventory) tab(materials);
    if (outside && purchasing) tab(purchase);
    for (const [i, setup] of (op.setups || []).entries())
      tab("Setup " + (i + 1), setup.id);
    function advance(transition) {
      if (!canLeave() || !editable || op !== active || blocked) return;
      const command = {
        action: "advanceWorkOrder",
        workOrderId,
        opId: op.id,
        transition,
      };
      if (transition === "complete") {
        if (!completable) return;
        if (final) {
          if (!good.reportValidity()) return;
          if (readResults) {
            if (page !== general) {
              choose(op.id, general);
              results.scrollIntoView({ block: "nearest" });
              return;
            }
            const invalid = results.querySelector(":invalid");
            if (invalid) return invalid.reportValidity();
            command.trace = readResults();
          }
          command.good = good.valueAsNumber;
        }
      }
      submit(command);
    }
    const hint = node("div", "", "mfg-hint");
    const done = read("Close", close);
    const enable = read("Edit to update", () =>
      dialog.closest(".project-part-page")?.bsEditPage(),
    );
    enable.classList.add("mfg-enable-edit");
    footer.replaceChildren(hint);
    if (!closed) footer.append(enable);
    footer.append(done);
    if (closed) {
      hint.textContent = order.scrappedAt
        ? "Scrapped · " + stamp(order.scrappedAt)
        : order.cancelledAt
          ? "Cancelled · " + stamp(order.cancelledAt)
          : "Complete · " +
            order.good +
            " " +
            order.unit +
            (inventory && order.stockId ? " added to stock · " : " good · ") +
            stamp(order.completedAt);
    } else if (page === materials) {
      hint.textContent = order.assembly
        ? "Consume each component with its lot or serials, then return to General."
        : "Record use first. Finishing the order releases unused reservations.";
    } else if (op !== active) {
      hint.append(
        "Current operation ",
        read(ops.indexOf(active) + 1 + " · " + active.title, () =>
          choose(active.id, general),
        ),
      );
    } else {
      const next = ops[ops.indexOf(op) + 1];
      const complete = action("Complete", (event) => {
        if (event.detail <= 1) advance("complete");
      });
      complete.classList.add("mfg-complete");
      complete.disabled = !completable;
      if (!completable) {
        hint.textContent =
          blocked ||
          (linked && !purchasing
            ? orderHelp
            : linked
              ? linked.label === "Draft"
                ? "Place the draft order first."
                : "Receive the remaining items first."
              : phase.action === "order"
                ? purchasing && !vendor
                  ? "Mark ordered in General."
                  : orderAction()
                : "Mark received in General.");
        complete.title = hint.textContent;
        if (awaitingParts && inventory && !op.reviewHold)
          hint.replaceChildren(
            read("Issue components in Materials", () =>
              choose(op.id, materials),
            ),
          );
      } else if (final) {
        const label = edit(node("label", "", "wo-output"));
        label.append(
          node("span", "Good quantity"),
          good,
          node(
            "span",
            order.unit + (inventory && order.stockId ? " to stock" : ""),
          ),
        );
        footer.insertBefore(label, done);
        if (reserved) {
          hint.classList.add("wo-confirmation");
          hint.textContent =
            "Record use in Materials first. Completion releases unused reservations.";
        } else
          hint.textContent = readResults
            ? "Record final inspection in General."
            : "Last operation";
      } else {
        hint.textContent =
          "Next · " +
          next.title +
          (team ? " · " + entries[ops.indexOf(next)].owner : "");
      }
      footer.append(complete);
    }
    const normal = [...footer.children];
    let updates;
    function onChange(values) {
      updates = values;
      const changed = Object.keys(values).length > 0;
      if (dirty === changed) return;
      dirty = changed;
      confirming = false;
      dialog.toggleAttribute("data-unsaved-page-edit", dirty);
      clearNotice();
      if (!dirty) {
        footer.replaceChildren(...normal);
        return;
      }
      const save = action("Save changes", () => {
        const invalid = sheet.querySelector(".wo-values :invalid");
        if (invalid) return invalid.reportValidity();
        submit({
          action: "editWorkOrder",
          workOrderId,
          opId: op.id,
          ...updates,
        });
      });
      save.classList.add("mfg-complete");
      footer.replaceChildren(
        node("span", "Unsaved changes", "mfg-hint"),
        action("Discard", draw),
        save,
      );
    }
    function cancel() {
      if (!canLeave() || confirming) return;
      confirming = true;
      const keep = action("Keep order", draw);
      const confirm = action("Confirm cancellation", () =>
        submit({ action: "cancelWorkOrder", workOrderId }),
      );
      const explanation = node(
        "span",
        "Cancel " +
          order.number +
          "?" +
          (inventory && order.stockId
            ? " No finished parts will be added to stock."
            : "") +
          (reserved ? " Unused reservations will be released." : ""),
        "mfg-hint wo-confirmation",
      );
      footer.replaceChildren(explanation, keep, confirm);
      keep.focus();
    }
    function decide() {
      if (!canLeave()) return;
      dirty = true;
      clearNotice();
      dialog.dataset.unsavedPageEdit = "";
      const form = decisionForm(order, submit, draw);
      sheet.replaceChildren(revisionDecision(order), form);
      footer.replaceChildren(
        node(
          "span",
          "The decision applies to this entire work order.",
          "mfg-hint",
        ),
      );
      form.querySelector("select").focus();
    }
    if (page !== materials && op.reviewHold && !needsDecision(order, op)) {
      const notice = node("div", "", "wo-decision");
      const actions = node("div", "", "wo-inline");
      actions.append(
        reviewLink(order, op.sourceOpId),
        read("Refresh order", () => {
          if (canLeave()) submit(null);
        }),
      );
      notice.append(node("strong", op.reviewHold), actions);
      sheet.append(notice);
      if (op === active) hint.textContent = "On hold · Review required";
    }
    if (page === materials) {
      workMaterials(sheet, {
        state,
        order,
        active,
        stockId: materialStockId,
        start() {
          if (!canLeave()) return false;
          dirty = true;
          dialog.dataset.unsavedPageEdit = "";
          clearNotice();
          return true;
        },
        save(command) {
          materialStockId = command.stockId;
          return submit({ action: "workMaterial", workOrderId, ...command });
        },
        cancel: draw,
        refresh: () => submit(null),
      });
    } else if (page === purchase) {
      const container = node("div", "", "wo-purchase");
      sheet.append(container);
      if ((editable && !op.reviewHold) || linked) {
        renderRoutePO(container, {
          state,
          ctx,
          item,
          occurrence,
          itemId,
          projectId,
          operation: op,
          direct: true,
          plan: order,
          defaultQuantity: order.quantity,
          change: savePO,
        });
        if (!editable)
          for (const button of container.querySelectorAll("[data-page-edit]"))
            button.remove();
      }
      if (!container.childElementCount)
        container.append(
          node(
            "span",
            !editable || op.progress
              ? "No linked purchase order."
              : !vendor && op.vendor
                ? "For a PO, save this vendor in Website settings. For a one-off vendor, mark the order manually in General."
                : blocked || "This operation is not available for purchasing.",
            "mfg-secondary",
          ),
        );
    } else if (page === general || page === timeCost) {
      if (page === general)
        sheet.append(revisionDecision(order, !closed && decide));
      operationPage({
        page,
        sheet,
        ctx,
        order,
        op,
        state,
        editable,
        linked,
        phase,
        advance,
        blocked,
        onChange,
        cancel,
      });
      if (page === general && final && completable && readResults)
        sheet.append(results);
    } else {
      const setup = op.setups.find((setup) => setup.id === page);
      sheet.append(node("strong", setup.title));
      if (setup.details.length) details(sheet, ctx, order, setup);
      else sheet.append(node("p", "No setup instructions.", "mfg-secondary"));
    }
    book.focusSelected();
  }
  host.replaceChildren(dialog);
  dialog.showModal();
  draw();
}
