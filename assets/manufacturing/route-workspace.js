import { canInventory } from "../inventory-access.js";
import { featureVisibility } from "../feature-visibility.js";
import { node } from "../workshop-ui.js";
import { beginActivity } from "../activity-feedback.js";
import { getWorkflow, changeInventory } from "../inventory-client.js";
import { action } from "./controls.js";
import { operationStatus, resolveEntry } from "./workflow.js";
import { linkedOrder, lineKey } from "./route-po-model.js";
import { renderRoutePO } from "./route-po.js";
import { showBatches as enabledBatches } from "./display.js";
import { renderBatches } from "./route-batches.js";

// A PO can change the project's operation sequence. Reopen just the affected
// view after reloading the canonical project and its new concurrency token.
const resumeAfterSave = new WeakMap();
export function resumeWorkflow(ctx) {
  const pending = resumeAfterSave.get(ctx.client);
  if (pending?.projectId === ctx.projectId && pending.itemId === ctx.itemId) {
    resumeAfterSave.delete(ctx.client);
    return pending;
  }
  const query = new URL(location.href).searchParams;
  const uuid = (id) => /^[a-f0-9-]{36}$/i.test(id || "");
  const batch = query.get("batch"),
    operation = query.get("operation");
  if (query.has("partId")) {
    if (!ctx.partsView || ctx.partId !== query.get("partId")) return null;
  } else if (query.get("item") !== ctx.itemId) return null;
  // A released order owns its own operations. Never open the editable
  // setup behind it, even if both contain the same operation ID.
  const workOrder = query.get("workOrder");
  if (workOrder !== null)
    return uuid(workOrder)
      ? {
          workOrder,
          orderOperation: operation,
          materialStockId: query.get("materials"),
        }
      : null;
  if (uuid(query.get("reorder"))) {
    const shortage = Number(query.get("shortage"));
    return {
      reorder: query.get("reorder"),
      ...(Number.isFinite(shortage) &&
        shortage > 0 &&
        shortage <= 1e9 && { shortage }),
    };
  }
  if (uuid(batch)) return { batch };
  if (uuid(operation)) return { operation };
  if (query.get("show") === "manufacturing")
    return { instructions: query.get("instructions") === "1" };
  return null;
}

export function routeWorkspace({
  ctx,
  draft,
  item,
  occurrence,
  section,
  content,
  batchHost,
  entryDrafts,
  defaultQuantity,
  resume,
  updateTasks,
  showBatches,
}) {
  const { projectId, client } = ctx;
  const itemId = item.id;
  let state = resume?.state,
    requested,
    failed,
    saving = false,
    loadedRevision = state?.projectRevision;
  const ui = { batchId: resume?.batch, tab: "Handoffs" };
  const revision = () => client.state?.project.revision;
  const matches = (x) => x.projectId === projectId && x.itemId === itemId;
  const activeBatch = (op) =>
    state?.batches.find(
      (b) => matches(b) && b.opId === op.id && !b.completedAt,
    );
  function directOrder(op) {
    if (!state || op.source !== "outside") return;
    const src = { projectId, itemId, opId: op.id },
      order = linkedOrder(state.orders, src);
    if (!order) return;
    const line = order.lines.find((l) => lineKey(l) === lineKey(src));
    return { order, line };
  }
  function status(op) {
    const batch = activeBatch(op),
      direct = directOrder(op);
    if (batch)
      return {
        bucket: "ready",
        label: batch.steps[batch.index]?.label || batch.lot,
        number: batch.orderNumber,
        orderId: batch.orderId,
        place: batch.location,
      };
    if (direct) {
      const { order, line } = direct;
      const received = (line.received || 0) >= line.quantity;
      return {
        received,
        bucket: operationStatus(draft.plan.operations, op).bucket,
        number: order.number,
        orderId: order.id,
        label: received
          ? "Received"
          : order.status === "draft"
            ? "Draft"
            : line.received
              ? "Partially received"
              : "Ordered",
      };
    }
  }
  const locked = (op) => {
    const link = status(op);
    return !!link && !link.received;
  };
  function startable(op) {
    if (!canInventory(state?.access, "startBatch")) return false;
    if (!ctx.partId && client.state?.project.archived_at) return false;
    const phase = operationStatus(draft.plan.operations, op).bucket;
    return (
      !locked(op) &&
      (phase === "completed" || (phase === "ready" && !op.progress))
    );
  }
  function updateSlots() {
    if (!content.isConnected) return;
    for (const row of content.querySelectorAll(".mfg-operation-line"))
      row.syncLink?.();
    for (const slot of content.querySelectorAll(".route-host")) slot.redraw();
    updateTasks();
  }
  // The collapsed header also needs current handoffs. A project save invalidates
  // operation candidates, even if the inventory ledger did not change.
  function read() {
    // Reusable setups are independent of every issued order. Older
    // single builds still need the read-only snapshot for operation locks.
    if (!featureVisibility().production && draft.plan.workOrders) return;
    if (requested || saving) return requested;
    const version = revision();
    loadedRevision = version;
    failed = null;
    requested = getWorkflow(projectId)
      .then((data) => {
        if (
          ui.edit &&
          data.batches.find((b) => b.id === ui.edit.id)?.updatedAt !==
            ui.edit.updatedAt
        ) {
          ui.edit = null;
          ctx.notify(
            "This batch has changed. Review the current handoffs before editing.",
          );
        }
        state = data;
      })
      .catch((error) => {
        failed = error;
      })
      .finally(() => {
        requested = null;
        if (!section.root.isConnected) return;
        if (revision() !== version && !draft.busy && !draft.dirty)
          return read();
        updateSlots();
      });
    return requested;
  }
  function update() {
    if (
      section.root.open &&
      !draft.busy &&
      !draft.dirty &&
      !saving &&
      ((!state && !failed) || loadedRevision !== revision())
    )
      read();
  }
  requestAnimationFrame(() => {
    if (
      section.root.isConnected &&
      !section.root.open &&
      !state &&
      draft.plan.operations.length
    )
      read();
  });
  let resumed = !!resume?.state;
  section.root.addEventListener("toggle", () => {
    if (resumed) {
      resumed = false;
      return;
    }
    // An empty working setup can still have an approved release and jobs.
    if (section.root.open) read();
  });

  function problem(host, error) {
    if (error.status === 401) return ctx.signIn();
    const alert = node("div", error.message, "route-error");
    alert.setAttribute("role", "alert");
    alert.append(action("Refresh", read, { read: true }));
    host.querySelector(".route-error")?.remove();
    host.prepend(alert);
    if (host.isConnected) alert.scrollIntoView({ block: "nearest" });
  }
  async function save(host, op, snapshot, command) {
    if (!host.isConnected || state !== snapshot || requested || saving)
      throw Object.assign(
        Error("The workflow changed. Refresh before saving."),
        { status: 409 },
      );
    if (
      draft.busy ||
      draft.dirty ||
      draft.error ||
      entryDrafts.size ||
      client.hasPendingChanges
    )
      throw Error(
        "Finish saving project changes before recording this handoff.",
      );
    // Keep typing and navigation responsive while the note queue saves.
    // Other transactions still wait for the fresh inventory revision.
    saving =
      command.action === "editWorkOrder" &&
      (command.note !== undefined || command.notes !== undefined)
        ? "note"
        : "workflow";
    draft.update();
    section.root.setAttribute("aria-busy", "true");
    const finish = beginActivity(section.root, "Saving workflow…");
    try {
      const result = await changeInventory(snapshot, command);
      if (command.action === "startBatch") {
        ui.batchId = result.batchId;
        ui.start = null;
      }
      ui.tab = "Handoffs";
      ui.edit = null;
      if (!section.root.isConnected) return result;
      let latest;
      try {
        latest = await getWorkflow(projectId);
      } catch {
        // The write already committed. Do not offer a second transition if its
        // new panel could not be loaded.
        failed = Error("Saved. Refresh to load the updated workflow.");
        ctx.notify(failed.message);
        updateSlots();
        return result;
      }
      state = latest;
      loadedRevision = revision();
      if (!section.root.isConnected)
        return { ...result, ...latest, savedRevision: result.revision };
      if (state.projectRevision && state.projectRevision !== revision()) {
        const pending = {
          projectId,
          itemId,
          state,
          ...(op
            ? { operation: op.id, purchase: true }
            : { batch: ui.batchId }),
        };
        resumeAfterSave.set(client, pending);
        try {
          if ((await ctx.refresh()) === false)
            ctx.notify("Saved. Reload the part to view the latest workflow.");
        } finally {
          if (resumeAfterSave.get(client) === pending)
            resumeAfterSave.delete(client);
        }
      } else updateSlots();
      return { ...result, ...latest, savedRevision: result.revision };
    } finally {
      saving = false;
      section.root.removeAttribute("aria-busy");
      draft.update();
      if (section.root.isConnected) updateTasks();
      finish();
    }
  }
  function mount(host, op, draw) {
    host.classList.add("route-host");
    host.redraw = () => {
      host.replaceChildren();
      if (failed) {
        problem(host, failed);
        return;
      }
      if (!state) {
        host.append(node("span", "Loading workflow…", "mfg-secondary"));
        return;
      }
      const snapshot = state;
      const change = (command) =>
        save(host, op, snapshot, command).catch((error) => {
          if (host.isConnected) problem(host, error);
          else ctx.notify(error.message);
          throw error;
        });
      draw({
        state,
        ctx,
        item,
        itemId,
        projectId,
        occurrence,
        plan: draft.plan,
        defaultQuantity,
        change,
        refresh: read,
        redraw: host.redraw,
        startable,
        purchase(container, operation, batch) {
          renderRoutePO(container, {
            state,
            ctx,
            item,
            itemId,
            projectId,
            operation,
            batch,
            direct: !batch,
            plan: draft.plan,
            occurrence,
            defaultQuantity,
            change,
          });
        },
      });
    };
    host.redraw();
  }
  function mountOperation(details, op, handoff, purchasing = false) {
    const host = node("div"),
      legacy = node("div");
    if (handoff) legacy.append(handoff);
    details.append(host, legacy);
    mount(host, op, ({ purchase }) => {
      const linked = activeBatch(op);
      legacy.hidden = locked(op);
      if (linked) {
        const box = node("div", "", "route-launch");
        box.append(
          node(
            "span",
            [linked.templateName, linked.lot, linked.location]
              .filter(Boolean)
              .join(" · "),
          ),
          action(
            "Open batch",
            () => {
              Object.assign(ui, {
                batchId: linked.id,
                start: null,
                tab: "Handoffs",
                edit: null,
              });
              showBatches();
            },
            { read: true },
          ),
        );
        host.append(box);
        return;
      }
      if (purchasing) {
        const panel = node("div");
        host.append(panel);
        purchase(panel, op, undefined);
        if (!panel.childElementCount)
          panel.append(
            node(
              "p",
              op.progress
                ? "This operation has no linked purchase order. See General for its progress."
                : op.vendor &&
                    !op.vendorId &&
                    !resolveEntry(state.team.vendors, null, op.vendor)
                  ? "For a PO, save this vendor in Website settings. For a one-off vendor, mark the order manually in General."
                  : "Choose a vendor and buyer in General, then check that the operation has been saved.",
              "mfg-secondary",
            ),
          );
        return;
      }
      if (enabledBatches() && startable(op)) {
        host.append(
          action("Start batch from template", () => {
            ui.start = { opId: op.id };
            showBatches();
          }),
        );
      }
    });
  }
  function mountBatches() {
    const host = node("div", "", "route-batches");
    batchHost.append(host);
    mount(host, null, (context) => renderBatches(host, context, ui));
  }
  return {
    get state() {
      return state;
    },
    async refresh() {
      await read();
      if (failed) throw failed;
      return state;
    },
    async changeJob(host, command, snapshot = state) {
      if (
        !state ||
        snapshot?.revision !== state.revision ||
        snapshot?.projectRevision !== state.projectRevision
      )
        throw Object.assign(
          Error("Work orders changed. Refresh before saving."),
          { status: 409 },
        );
      return save(host, null, state, command);
    },
    batchFor(op) {
      return (
        activeBatch(op) ||
        (op.progress?.stage === "completed"
          ? state?.batches
              .filter((b) => matches(b) && b.opId === op.id && b.completedAt)
              .sort((a, b) =>
                String(b.completedAt).localeCompare(String(a.completedAt)),
              )[0]
          : undefined)
      );
    },
    get team() {
      return state?.team;
    },
    get unavailable() {
      return !!failed;
    },
    get ready() {
      return (
        !!state &&
        !failed &&
        !requested &&
        !saving &&
        loadedRevision === revision()
      );
    },
    activeBatch,
    locked,
    status,
    mountOperation,
    mountBatches,
    update,
    get busy() {
      return !!saving;
    },
    get savingNote() {
      return saving === "note";
    },
  };
}
