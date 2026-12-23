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
import { operationNotes } from "./part-notes.js";
import { renderRoutePO } from "./route-po.js";
import { linkedOrder } from "./route-po-model.js";
import { assemblyFields, assemblyLink, traceLabel } from "./assembly-fields.js";
import { workMaterials } from "./work-materials.js";
import { setupWindow } from "./traveler.js";
import { setupInstructions } from "./setup-instructions.js";
import { icon } from "./icons.js";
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
  shared,
  bindNote,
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
  table.append(operationNotes(op, { shared, editable, bindNote }));
  sheet.append(table);
  if (op.details.length || op.setups?.length)
    sheet.append(
      setupInstructions({
        inline: true,
        operations: [op],
        templates: order.templates,
        scope: "order:" + order.id,
        projectId: order.releaseProjectId || order.projectId,
      }),
    );
  specifications(sheet, ctx, op.specs, order);
  for (const event of op.progress?.events || []) {
    property(
      sheet,
      event.stage[0].toUpperCase() + event.stage.slice(1),
      event.by + " · " + stamp(event.at),
    );
  }
  if (
    !order.completedAt &&
    !order.cancelledAt &&
    !order.revisionHold?.blocked
  ) {
    const actions = node("div", "", "wo-inline");
    actions.append(action("Cancel work order", cancel));
    sheet.append(actions);
  }
}

export function openWorkOrder({
  ctx,
  sharedNotes,
  orderStatus,
  operationNotesFor,
  item,
  occurrence,
  host,
  state,
  order,
  operationId,
  materialStockId = null,
  change,
  refresh,
  selectOrder,
  onClose,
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
    select: (op) => choose(selected === op.id ? null : op.id, general),
    complete: (op) => toggle(op),
  });
  let toggle;
  const { dialog, sheet, pages, footer, notice } = book;
  dialog.setAttribute("role", "region");
  dialog.setAttribute("aria-label", "Work order " + order.number);
  const header = dialog.querySelector(".mfg-caption"),
    heading = header.querySelector("strong"),
    chain = dialog.querySelector(".mfg-chain"),
    summary = node("div", "", "wo-summary"),
    facts = node("dl", "", "wo-facts"),
    operations = node("div", "", "wo-operations");
  summary.setAttribute("role", "group");
  summary.setAttribute("aria-label", "Work order details");
  operations.setAttribute("role", "group");
  operations.setAttribute("aria-label", "Operations");
  summary.append(header, facts, sharedNotes);
  operations.append(node("h3", "Operations"), chain);
  dialog.append(summary, operations);
  const caption = [order.partNumber, order.partName]
    .filter(Boolean)
    .join(" · ");
  heading.title = order.number + " · " + caption;
  function showDetails(active) {
    facts.replaceChildren();
    function fact(label, value) {
      const group = node("div");
      const content = node("dd");
      content.append(value);
      group.append(node("dt", label), content);
      facts.append(group);
    }
    fact("Qty", order.quantity + " " + order.unit);
    fact("Status", orderStatus(state, order, active));
    fact("Revision", order.releaseId ? designLink(order) : designLabel(order));
    if (active && !order.cancelledAt && !order.scrappedAt) {
      fact(
        "Current operation",
        order.operations.indexOf(active) + 1 + ". " + active.title,
      );
      if (featureVisibility().team)
        fact("Assigned to", routedTo(active, member(state.team, active)));
    } else if (order.completedAt) {
      fact("Accepted", order.good + " " + order.unit);
    }
    fact("Released", new Date(order.createdAt).toLocaleDateString());
    facts.lastElementChild.title = stamp(order.createdAt);
  }
  const picker = node("select");
  picker.dataset.pageRead = "";
  picker.setAttribute("aria-label", "Work order");
  const picks = node("label", "Work order", "wo-picker");
  picks.append(picker);
  heading.before(picks);
  function options() {
    const jobs = state.workOrders.filter(
      (row) =>
        row.id === workOrderId ||
        (row.projectId === order.projectId &&
          row.itemId === order.itemId &&
          !row.completedAt &&
          !row.cancelledAt),
    );
    picks.hidden = jobs.length <= 1;
    heading.textContent = picks.hidden ? heading.title : caption;
    picker.replaceChildren(
      ...jobs.map((row) => new Option(row.number, row.id)),
    );
    picker.value = workOrderId;
  }
  picker.onchange = async () => {
    const target = state.workOrders.find((row) => row.id === picker.value);
    picker.value = workOrderId;
    if (target && (await flushNotes()) && canLeave()) selectOrder(target);
  };
  options();

  const notes = field("Work order notes", order.notes, null, {
    kind: "textarea",
    max: 2000,
  });
  notes.rows = 1;
  notes.id = "wo-notes-" + workOrderId;
  notes.placeholder = "Add a note for this order only";
  notes.readOnly = !!(order.completedAt || order.cancelledAt);
  const noteWrap = node("div", "", "mfg-scoped-note"),
    label = node("label", "Work order notes"),
    scope = node("small", order.number + " only"),
    noteCell = cell("Work order notes", notes, order.notes || "—"),
    savedText = noteCell.querySelector(".mfg-read-cell");
  label.htmlFor = notes.id;
  label.prepend(icon("note"));
  noteWrap.append(label, noteCell, scope);
  summary.append(noteWrap);
  // Save order and operation notes together if a user moves between them
  // before the first save finishes. Capture the operation ID, never its index.
  let operationNote;
  function bindNote(id, field) {
    operationNote = { id, ...field };
    field.input.oninput = markNote;
    field.input.onchange = () => flushNotes();
  }
  const savedOpNote = (job) =>
    job.operations.find((row) => row.id === operationNote?.id)?.note || "";
  function noteChanges() {
    const changes = {};
    if (notes.value.trim() !== (order.notes || ""))
      changes.notes = notes.value.trim();
    if (
      operationNote &&
      operationNote.input.value.trim() !== savedOpNote(order)
    ) {
      changes.opId = operationNote.id;
      changes.note = operationNote.input.value.trim();
    }
    return Object.keys(changes).length ? changes : null;
  }
  const noteProblem = node("div", "", "wo-error");
  noteProblem.setAttribute("role", "alert");
  noteProblem.hidden = true;
  noteWrap.after(noteProblem);
  let noteSaving, noteTimer;
  function markNote() {
    const changed = !!noteChanges();
    noteWrap.toggleAttribute("data-unsaved-page-edit", changed);
    clearTimeout(noteTimer);
    if (changed) noteTimer = setTimeout(flushNotes, 550);
    else noteProblem.hidden = true;
  }
  notes.oninput = markNote;
  notes.onchange = () => flushNotes();
  async function flushNotes() {
    clearTimeout(noteTimer);
    if (noteSaving) return noteSaving;
    if (!noteChanges()) return true;
    if (pending || notes.readOnly || !dialog.isConnected) return false;
    noteProblem.hidden = true;
    // Saving a note must not replace an unsaved assignment or material form.
    noteSaving = (async () => {
      try {
        let submitted;
        while ((submitted = noteChanges())) {
          const latest = await change(
            { action: "editWorkOrder", workOrderId, ...submitted },
            state,
          );
          const saved = latest.workOrders?.find(
            (row) => row.id === workOrderId,
          );
          if (
            !saved ||
            (submitted.notes !== undefined &&
              (saved.notes || "") !== submitted.notes) ||
            (submitted.opId && savedOpNote(saved) !== submitted.note)
          )
            throw Error("Refresh the order to verify the saved note.");
          state = latest;
          order = saved;
          savedText.textContent = order.notes || "—";
          savedText.title = order.notes || "";
          if (operationNote) {
            operationNote.reading.textContent = savedOpNote(order) || "—";
            operationNote.reading.title = savedOpNote(order);
          }
        }
        markNote();
        return true;
      } catch (error) {
        if (error.status === 401) ctx.signIn();
        noteProblem.hidden = false;
        noteProblem.replaceChildren(
          error.message + " ",
          read("Retry note", flushNotes),
          read("Discard note", () => {
            notes.value = order.notes || "";
            if (operationNote) operationNote.input.value = savedOpNote(order);
            markNote();
          }),
        );
        return false;
      } finally {
        noteSaving = null;
      }
    })();
    return noteSaving;
  }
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
    if (pending || noteSaving || noteChanges()) return false;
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
    clearTimeout(noteTimer);
    dialog.remove();
    onClose();
  }
  function close() {
    if (noteSaving || noteChanges()) {
      flushNotes().then((ok) => {
        if (ok && canLeave()) dismiss();
      });
      return false;
    }
    if (!canLeave()) return false;
    dismiss();
    return true;
  }
  async function choose(id, tab) {
    if (!(await flushNotes()) || !canLeave()) return;
    selected = id;
    page = tab;
    draw();
  }

  // Refresh both the list and this panel after each successful write. Keep
  // the order ID fixed even when another order for this part is now current.
  async function update(command) {
    if (!(await flushNotes()) || pending || !dialog.isConnected)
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
      notes.value = order.notes || "";
      savedText.textContent = order.notes || "—";
      savedText.title = order.notes || "";
      notes.readOnly = !!(order.completedAt || order.cancelledAt);
      options();
      if (command?.reopen) {
        selected = command.opId;
        page = general;
      }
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
    operationNote = null;
    dirty = false;
    confirming = false;
    delete dialog.dataset.unsavedPageEdit;
    const ops = order.operations;
    const active = current(order);
    showDetails(active);
    const op = ops.find((step) => step.id === selected) || active || ops[0];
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
    const vendor = source(state.team, op);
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
      (order.assembly || order.autoRelease) &&
      order.materials?.some((m) => m.consumed < m.required);
    function blockedBy(row) {
      const assignee = member(state.team, row);
      const osv = source(state.team, row);
      return (
        row.reviewHold ||
        (order.assembly &&
          !inventory &&
          "Enable Inventory to continue this assembly.") ||
        (awaitingParts && "Issue all components in Materials first.") ||
        (team && (!assignee || assignee.archived)
          ? "Assign a person in General."
          : purchasing &&
              row.source === "outside" &&
              (!row.vendor?.trim() ||
                (row.vendorId && !osv) ||
                osv?.archived) &&
              !row.progress
            ? "Select a vendor in General."
            : "")
      );
    }
    const blocked = blockedBy(op);
    const final = op === ops.at(-1);
    const completable =
      editable &&
      op === active &&
      !blocked &&
      phase.action === "complete" &&
      (!line || line.received >= line.quantity);
    function restriction(row, i) {
      if (closed) return "Closed work order";
      if (page === materials) return "Return to General to update completion.";
      if (row.progress?.stage === "completed") {
        if (order.revisionHold?.blocked || row.reviewHold)
          return "Resolve the revision hold first.";
        const later = ops.slice(i + 1);
        if (
          later.some(
            (step) =>
              step.progress ||
              linkedOrder(state.orders, { projectId, itemId, opId: step.id }),
          )
        )
          return "Later work has already started.";
        return "";
      }
      if (row !== active) return "Finish the current operation first.";
      const link = linkedOrder(state.orders, {
        projectId,
        itemId,
        opId: row.id,
      });
      const outstanding = link?.lines.some(
        (l) => l.opId === row.id && l.received < l.quantity,
      );
      const transition = operationStatus(ops, row).action;
      return (
        blockedBy(row) ||
        (outstanding
          ? "Receive the remaining items first."
          : transition === "order"
            ? orderAction()
            : transition === "receive"
              ? "Mark received in General."
              : transition !== "complete"
                ? "Review this operation first."
                : "")
      );
    }
    const entries = ops.map((row, i) => {
      const complete = row.progress?.stage === "completed";
      const reason = restriction(row, i);
      return {
        complete,
        owner: routedTo(row, member(state.team, row)),
        vendor:
          row.source === "outside"
            ? source(state.team, row)?.name || row.vendor || "Unassigned"
            : "In house",
        reason,
        disabled: !!reason,
        bucket: complete
          ? "completed"
          : !closed && row === active
            ? "ready"
            : "upcoming",
      };
    });
    toggle = async (row) => {
      if (
        !(await flushNotes()) ||
        !canLeave() ||
        confirming ||
        entries[ops.indexOf(row)]?.disabled
      )
        return;
      const expanded = row.id === selected;
      if (!expanded) {
        // Keep the clicked row's feedback and any validation errors visible.
        selected = row.id;
        page = general;
        draw();
      }
      if (row.progress?.stage === "completed")
        return submit({
          action: "editWorkOrder",
          workOrderId,
          opId: row.id,
          reopen: true,
        });
      if (!expanded) {
        // Always expose quantity, stock impact and inspection before the last handoff.
        if (row === ops.at(-1)) {
          good.focus();
          return;
        }
        return submit({
          action: "advanceWorkOrder",
          workOrderId,
          opId: row.id,
          transition: "complete",
        });
      }
      advance("complete");
    };
    book.sequence(ops, selected ? op : null)(entries);
    pages.replaceChildren();
    sheet.replaceChildren();
    sheet.scrollTop = 0;
    if (!selected) return;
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
    async function advance(transition) {
      if (
        !(await flushNotes()) ||
        !canLeave() ||
        !editable ||
        op !== active ||
        blocked
      )
        return;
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
      // The one-off vendor preview has already staged the typed name.
      // Keep its suggestions from collapsing and moving Save mid-click.
      save.addEventListener("mousedown", (event) => {
        if (sheet.querySelector(".mfg-vendor-row")) event.preventDefault();
      });
      save.classList.add("mfg-complete");
      footer.replaceChildren(
        node("span", "Unsaved changes", "mfg-hint"),
        action("Discard", async () => {
          if (await flushNotes()) draw();
        }),
        save,
      );
    }
    async function cancel() {
      if (!(await flushNotes()) || !canLeave() || confirming) return;
      confirming = true;
      const keep = action("Keep order", async () => {
        if (await flushNotes()) draw();
      });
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
        shared: operationNotesFor(order, op),
        bindNote,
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
  draw();
  return {
    id: workOrderId,
    close,
  };
}
