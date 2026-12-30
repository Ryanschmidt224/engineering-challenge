import { canInventory } from "../inventory-access.js";
import { serialComponents } from "../serial-pairing.js";
import { quoteControl } from "../quote-control.js";
import { reviewPanel, repeatPanel } from "./instruction-review.js";
import { orderSummary } from "./order-summary.js";
import { member, source, operationPage } from "./order-operation.js";
import {
  processEditor,
  modified,
  publishProcess,
  instructions,
} from "./order-process.js";
import { orderAutosave } from "./order-autosave.js";
import { materialReadiness, closed as isClosed } from "../work-order-stock.js";
import {
  revisionDecision,
  decisionForm,
  needsDecision,
} from "./revision-decision.js";
import { reviewLink } from "./job-design.js";
import { routedTo } from "./departments.js";
import { beginActivity } from "../activity-feedback.js";
import { featureVisibility } from "../feature-visibility.js";
import { orderAction, orderHelp } from "./visibility.js";
import { node } from "../workshop-ui.js";
import { action, edit, field, stamp } from "./controls.js";
import { operationDetails } from "./details.js";
import { renderRoutePO } from "./route-po.js";
import { linkedOrder } from "./route-po-model.js";
import { assemblyFields } from "./assembly-fields.js";
import { workMaterials } from "./work-materials.js";
import { setupWindow } from "./traveler.js";
import { operationStarted, operationStatus } from "./workflow.js";

const read = (label, handler) => action(label, handler, { read: true });
const current = (order) =>
  order.operations.find((op) => op.progress?.stage !== "completed");
const general = "General";
const timeCost = "Time & cost";
const purchase = "Purchase order";
const materials = "Materials";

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
  const summary = orderSummary({
    dialog,
    state,
    order,
    sharedNotes,
    photo: ctx.photo,
    orderStatus,
    async save(command) {
      if (
        !(await flushEdits()) ||
        !canLeave() ||
        confirming ||
        !(await submit(command))
      )
        summary.render(state, order, current(order));
    },
    async switchOrder(id) {
      const target = state.workOrders.find((row) => row.id === id);
      if (target && (await flushEdits()) && canLeave()) selectOrder(target);
    },
  });
  const operations = node("div", "", "wo-operations");
  operations.setAttribute("role", "group");
  operations.setAttribute("aria-label", "Operations");
  operations.append(
    node("h3", "Operations"),
    dialog.querySelector(".mfg-chain"),
  );
  dialog.append(summary.root, operations);
  if (!isClosed(order))
    summary.root.after(
      quoteControl({ job: order.id }, "What’s holding this up?"),
    );
  const autosave = orderAutosave({
    host: dialog,
    noteWrap: summary.panels,
    notes: summary.notes,
    readOrder: () => order,
    signIn: ctx.signIn,
    async save(patch) {
      const latest = await change(
        { action: "editWorkOrder", workOrderId, ...patch },
        state,
      );
      const saved = latest.workOrders?.find((row) => row.id === workOrderId);
      if (!saved) throw Error("Refresh to check the latest work order.");
      state = latest;
      order = saved;
      if (patch.minutes !== undefined)
        summary.render(state, order, current(order));
      return order;
    },
  });
  const { bind: bindNote, flush: flushEdits } = autosave;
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
    order.assembly &&
    !order.completedAt &&
    assemblyFields(results, () => serialComponents(order), order.quantity);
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
    if (pending || autosave.pending) return false;
    if (!dirty && !editingPO()) return true;
    if (!notice.childNodes.length) {
      notice.dataset.leaveGuard = "";
      notice.textContent = dirty
        ? "Save or discard your changes first."
        : "Finish or cancel the PO edit first.";
    }
    return false;
  }
  function dispose() {
    observer.disconnect();
    autosave.stop();
    dialog.remove();
  }
  function dismiss() {
    dispose();
    onClose();
  }
  function close() {
    if (autosave.pending) {
      flushEdits().then((ok) => {
        if (ok && canLeave()) dismiss();
      });
      return false;
    }
    if (!canLeave()) return false;
    dismiss();
    return true;
  }
  async function choose(id, tab) {
    if (!(await flushEdits()) || !canLeave()) return;
    // Only the Purchase order tab needs vendor and compatible line choices.
    if (tab === purchase && !state.projectRevision) {
      try {
        await update(null);
      } catch {
        return; // update reports the error without discarding the current tab.
      }
    }
    selected = id;
    page = tab;
    draw();
  }

  // Refresh both the list and this panel after each successful write. Keep
  // the order ID fixed even when another order for this part is now current.
  async function update(command, publish = null) {
    if (!(await flushEdits()) || pending || !dialog.isConnected)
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
      summary.refresh(state, order);
      if (command?.reopen) {
        selected = command.opId;
        page = general;
      }
      if (
        command?.transition === "complete" ||
        command?.action === "cancelWorkOrder" ||
        (command?.action === "decideWork" && order.scrappedAt)
      ) {
        if (isClosed(order)) {
          if (publish) {
            try {
              // Apply the selection made before closing. The saved history
              // has already omitted photos, even when the owner explicitly
              // chose to keep them in the part's reusable instructions.
              await publishProcess(ctx, item, order, publish);
            } catch (error) {
              draw();
              // The stock receipt is final. Retry only the part write with
              // the original selection, including its photo references.
              const retry = action("Retry instruction save", async () => {
                if (pending || !dialog.isConnected) return;
                pending = dialog.inert = true;
                dialog.setAttribute("aria-busy", "true");
                try {
                  await publishProcess(ctx, item, order, publish);
                  dismiss();
                } catch (reason) {
                  failed(reason);
                } finally {
                  pending = dialog.inert = false;
                  dialog.removeAttribute("aria-busy");
                }
              });
              function failed(reason) {
                notice.replaceChildren(
                  "Order completed. Part instruction update unconfirmed. ",
                  reason.message,
                  " ",
                );
                if (reason.status === 401) ctx.signIn();
                else if (reason.status === 409)
                  notice.append("Reopen this order to review the latest part.");
                else notice.append(retry);
                notice.scrollIntoView({ block: "center" });
              }
              failed(error);
              return;
            }
          }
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
  let panel;
  function present(next) {
    confirming = true;
    panel = next.panel;
    summary.root.inert = operations.inert = true;
    operations.before(panel);
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "nearest" });
  }
  function draw() {
    panel?.remove();
    summary.root.inert = operations.inert = false;
    clearNotice();
    autosave.clearOperation();
    dirty = false;
    confirming = false;
    delete dialog.dataset.unsavedPageEdit;
    const ops = order.operations;
    const active = current(order);
    summary.render(state, order, active);
    const op = ops.find((step) => step.id === selected) || active || ops[0];
    const closed = !!isClosed(order);
    const phase = operationStatus(ops, op);
    const { inventory, purchasing, team } = featureVisibility();
    const reserved = inventory && order.materials?.some((row) => row.reserved);
    if (
      (!purchasing && page === purchase) ||
      (!inventory && page === materials)
    )
      page = general;
    const manages = (row) =>
      canInventory(state.access, "editWorkOrder", { job: order, op: row });
    const performs = (row) =>
      canInventory(state.access, "advanceWorkOrder", { job: order, op: row }) &&
      (state.access.role === "admin" ||
        row.assigneeId === state.access.personId);
    const approvesPO = canInventory(state.access, "saveRouteOrder");
    const editable = !closed && phase.bucket !== "completed" && manages(op);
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
    const awaitingParts = materialReadiness(order).issue;
    function blockedBy(row) {
      const assignee = member(state.team, row);
      const osv = source(state.team, row);
      return (
        row.reviewHold ||
        ((order.stockId || order.materials?.length || order.assembly) &&
          !inventory &&
          "Enable Inventory to continue this work order.") ||
        (awaitingParts && "Issue all components in Materials first.") ||
        (team && (!assignee || assignee.archived)
          ? "Assign a person in the work order summary."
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
      !closed &&
      performs(op) &&
      op === active &&
      !blocked &&
      phase.action === "complete" &&
      (!line || line.received >= line.quantity);
    function restriction(row, i) {
      if (closed) return "Closed work order";
      if (row.progress?.stage === "completed" ? !manages(row) : !performs(row))
        return "View only for this operation.";
      if (page === materials) return "Return to General to update completion.";
      if (row.progress?.stage === "completed") {
        if (order.revisionHold?.blocked || row.reviewHold)
          return "Resolve the revision hold first.";
        const later = ops.slice(i + 1);
        if (
          later.some(
            (step) =>
              operationStarted(step) ||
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
        owner: routedTo(row, closed ? null : member(state.team, row)),
        vendor:
          row.source === "outside"
            ? (!closed && source(state.team, row)?.name) ||
              row.vendor ||
              "Unassigned"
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
        !(await flushEdits()) ||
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
    const canEdit =
      ops.every(manages) &&
      !order.releaseId &&
      !order.reviewHold &&
      !order.autoRelease &&
      !ops.some((step) => step.reviewHold || step.awaitingApproval);
    // A job can predate a part release. It must never become a shortcut
    // around review of a now-managed design, or edit a pinned copy.
    const reusable =
      canEdit &&
      !ctx.client.state.managedSetup &&
      !ctx.client.state.libraryLinks?.some(
        (link) => link.item_id === item.id,
      ) &&
      !order.revisionHold?.blocked &&
      !order.cancelledAt &&
      !order.scrappedAt;
    const changed = reusable && modified(order, item);
    const title = operations.querySelector("h3");
    title.replaceChildren("Operations");
    async function review(command) {
      if (!(await flushEdits()) || !canLeave() || confirming) return;
      const controls = reviewPanel({
        item,
        order,
        state,
        stale: order.sourceRevision !== ctx.client.state.project.revision,
        complete: !!command,
        cancel: draw,
        async save(selection) {
          if (pending || !dialog.isConnected) return;
          if (command) {
            try {
              await update(command, selection);
            } catch (error) {
              controls.showError(error.message);
            }
            return;
          }
          pending = dialog.inert = true;
          dialog.setAttribute("aria-busy", "true");
          try {
            await publishProcess(ctx, item, order, selection);
            draw();
            notice.textContent = "Part instructions updated for future orders.";
            notice.scrollIntoView({ block: "nearest" });
          } catch (error) {
            if (error.status === 401) ctx.signIn();
            controls.showError(error.message);
          } finally {
            pending = dialog.inert = false;
            dialog.removeAttribute("aria-busy");
          }
        },
      });
      present(controls);
    }
    if (reusable) {
      title.append(
        node("small", changed && !closed ? " · Modified " : " · "),
        action(
          closed
            ? "Restore manufacturing instructions"
            : "Save to manufacturing instructions",
          () => review(),
        ),
      );
      if (
        closed &&
        order.completedAt &&
        !item.is_assembly &&
        order.draftLevel === item.revision_level
      ) {
        title.append(
          " · ",
          action("Create work order from history", () =>
            present(
              repeatPanel(order, draw, async (options) => {
                if (pending || !dialog.isConnected) return;
                pending = dialog.inert = true;
                dialog.setAttribute("aria-busy", "true");
                try {
                  const latest = await change(
                    {
                      action: "releaseWorkOrder",
                      ...(order.fromParts
                        ? { partId: order.partId }
                        : { projectId: order.projectId, itemId: order.itemId }),
                      occurrenceId: order.occurrenceId,
                      projectRevision: ctx.client.state.project.revision,
                      expectedReleaseId: "",
                      sourceWorkOrderId: order.id,
                      ...options,
                    },
                    state,
                  );
                  const next = latest.workOrders.find(
                    (row) => row.id === latest.workOrderId,
                  );
                  if (!next)
                    throw Error(
                      "Order saved. Open Work Orders to see the new job.",
                    );
                  selectOrder(next);
                } catch (error) {
                  if (error.status === 401) ctx.signIn();
                  throw error;
                } finally {
                  pending = dialog.inert = false;
                  dialog.removeAttribute("aria-busy");
                }
              }),
            ),
          ),
        );
      }
    }
    if (canEdit && !closed) tab(instructions);
    else if (page === instructions) page = general;
    tab(timeCost);
    if (inventory) tab(materials);
    if (outside && purchasing) tab(purchase);
    for (const [i, setup] of (op.setups || []).entries())
      tab("Setup " + (i + 1), setup.id);
    async function advance(transition) {
      if (
        !(await flushEdits()) ||
        !canLeave() ||
        !performs(op) ||
        closed ||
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
          if (changed) return review(command);
        }
      }
      submit(command);
    }
    const hint = node("div", "", "mfg-hint");
    const done = read("Done", close);
    const enable = read("Edit to update", () =>
      dialog.closest(".project-part-page")?.bsEditPage(),
    );
    enable.classList.add("mfg-enable-edit");
    footer.replaceChildren(hint);
    if (!closed && (editable || performs(op))) footer.append(enable);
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
    } else if (!editable && !performs(op)) {
      hint.textContent = "View only for this operation.";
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
          if (await flushEdits()) draw();
        }),
        save,
      );
    }
    async function cancel() {
      if (!(await flushEdits()) || !canLeave() || confirming) return;
      confirming = true;
      const keep = action("Keep order", async () => {
        if (await flushEdits()) draw();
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
    if (page === instructions) {
      processEditor({
        ctx,
        order,
        op,
        state,
        sheet,
        reload: draw,
        guard(value) {
          dirty = value;
          dialog.toggleAttribute("data-unsaved-page-edit", value);
        },
        async save(process, index) {
          try {
            await update({ action: "editWorkOrder", workOrderId, process });
            selected = order.operations[index].id;
            draw();
            return true;
          } catch {
            return false;
          }
        },
      });
    } else if (page === materials) {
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
      if ((approvesPO && !closed && !op.reviewHold) || linked) {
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
        if (!approvesPO || closed)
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
        sheet.append(revisionDecision(order, !closed && manages() && decide));
      operationPage({
        showCost: page === timeCost,
        active,
        sheet,
        ctx,
        order,
        op,
        state,
        editable,
        performable: !closed && performs(op) && op === active,
        linked,
        phase,
        shared: operationNotesFor(order, op),
        bindNote,
        advance,
        blocked,
        onChange,
        async verify(verifyDrawing, drawingVersion) {
          if (!(await flushEdits()) || !canLeave() || confirming) return false;
          return !!(await submit({
            action: "editWorkOrder",
            workOrderId,
            opId: op.id,
            verifyDrawing,
            drawingId: op.specs.drawingId,
            drawingVersion,
          }));
        },
        cancel,
      });
      if (page === general && final && completable && readResults) {
        readResults.refresh();
        sheet.append(results);
      }
    } else {
      const setup = op.setups.find((setup) => setup.id === page);
      sheet.append(node("strong", setup.title));
      if (setup.details.length) details(sheet, ctx, order, setup);
      else sheet.append(node("p", "No setup instructions.", "mfg-secondary"));
    }
    if (operationId || materialStockId) book.focusSelected();
  }
  host.replaceChildren(dialog);
  draw();
  return {
    id: workOrderId,
    close,
    async leave() {
      if (!(await flushEdits()) || !canLeave()) return false;
      dispose();
      return true;
    },
  };
}
