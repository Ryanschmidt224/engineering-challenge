import {
  jobDesign,
  designLink,
  designLabel,
  holdSummary,
} from "./job-design.js";
import { needsDecision } from "./revision-decision.js";
import { placementHref } from "../part-links.js";
import { queued, routedTo } from "./departments.js";
import { revisionLetter } from "../project-presentation.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";
import { orderHelp } from "./visibility.js";
import { action, edit, field } from "./controls.js";
import { matchStock } from "../inventory-client.js";
import { resolveEntry } from "./workflow.js";
import { productionSetup } from "./model.js";
import { linkedOrder } from "./route-po-model.js";
import { openWorkOrder } from "./work-order-dialog.js";

const read = (label, fn) => action(label, fn, { read: true });
const closed = (order) => order.completedAt || order.cancelledAt;
const day = (value) => new Date(value).toLocaleDateString();
const qty = (value, unit) => value + " " + unit;

function stepState(state, order, op) {
  if (op.reviewHold)
    return needsDecision(order, op) ? "Decision required" : "Review required";
  const person = resolveEntry(state.team.people, op.assigneeId, op.assignee);
  const po = linkedOrder(state.orders, {
    projectId: order.projectId,
    itemId: order.itemId,
    opId: op.id,
  });
  const line = po?.lines.find((row) => row.opId === op.id);
  if (line && line.received === line.quantity) return "Received";
  if (po && !featureVisibility().purchasing) return "On hold";
  if (po?.status === "draft") return "Draft PO";
  if (line?.received) return "Partially received";
  if (op.progress?.stage === "received") return "Received";
  if (op.progress?.stage === "ordered") return "Awaiting vendor";
  if (featureVisibility().team && queued(op)) return "In queue";
  if (featureVisibility().team && (!person || person.archived))
    return "Needs assignee";
  if (op.source === "outside" && featureVisibility().purchasing)
    return op.vendor ? "Ready to order" : "Needs vendor";
  return op.minutes > 0 ? "In progress" : "Ready";
}
function orderStatus(state, order, op) {
  if (order.scrappedAt) return "Scrapped";
  if (order.cancelledAt) return "Cancelled";
  if (order.completedAt || !op) return "Complete";
  if (order.revisionHold?.decision === "stop") return "Stopped";
  if (order.revisionHold?.decision === "rework") return "Rework";
  if (!op.reviewHold && order.revisionHold?.blocked) return "Decision pending";
  if (op.reviewHold) return stepState(state, order, op);
  if (
    !featureVisibility().inventory &&
    (order.stockId || order.materials?.length)
  )
    return "Paused";
  if (
    order.materials?.some(
      (m) => Math.round((m.required - m.reserved - m.consumed) * 10000) > 0,
    )
  )
    return "Needs material";
  if (
    (order.assembly || order.autoRelease) &&
    order.materials?.some((m) => m.consumed < m.required)
  )
    return "Issue material";
  const status = stepState(state, order, op);
  return status === "Ready" && op !== order.operations[0]
    ? "In progress"
    : status;
}
function orderList(rows, state, open, past) {
  const list = node("div", "", "wo-rows");
  const headings = past
    ? ["Work order", "Qty", "Closed", "Good qty", "Status"]
    : ["Work order", "Qty", "Current operation", "Assigned to", "Status"];
  const solo = !past && !featureVisibility().team;
  if (solo) list.classList.add("wo-solo");
  function fill(row, values, note) {
    for (const [i, value] of values.entries()) {
      if (solo && i === 3) continue;
      const span = node("span", value);
      if (i === 2 && note)
        span.append(node("small", "WO notes · " + note, "wo-note-preview"));
      span.dataset.label = headings[i];
      row.append(span);
    }
    list.append(row);
  }
  fill(node("div", "", "wo-head"), headings);
  for (const order of rows) {
    const row = read("", () => open(order));
    row.classList.add("wo-row");
    row.setAttribute("aria-label", "Open " + order.number);
    row.setAttribute("aria-expanded", "false");
    row.dataset.orderId = order.id;
    const values = [
      order.number + " · " + designLabel(order),
      qty(order.quantity, order.unit),
    ];
    let note;
    if (past)
      values.push(
        day(closed(order)),
        order.good ?? "—",
        orderStatus(state, order),
      );
    else {
      const op = order.operations.find(
        (o) => o.progress?.stage !== "completed",
      );
      if (!op) continue;
      note = op.note;
      const owner = resolveEntry(state.team.people, op.assigneeId, op.assignee);
      values.push(
        order.operations.indexOf(op) + 1 + ". " + op.title,
        solo ? "" : routedTo(op, owner),
        orderStatus(state, order, op),
      );
    }
    row.setAttribute(
      "aria-description",
      [...values, note && "WO notes · " + note].filter(Boolean).join(", "),
    );
    fill(row, values, note);
  }
  return list;
}

export function workOrderSection({
  ctx,
  sharedNotes,
  item,
  occurrence,
  selection,
  section,
  draft,
  routes,
  nav,
  content,
  defaultQuantity,
  showOperations,
  resume,
}) {
  const { projectId } = ctx;
  const archivedPlacement =
    !ctx.partId && !!ctx.client.state?.project.archived_at;
  const design = jobDesign(ctx, item, draft.plan);
  const jobs = featureVisibility().production;
  // A legacy single build must be explicitly converted before release.
  // New parts already have a reusable setup and need no extra controls.
  if (!jobs && (draft.plan.workOrders || design.pinned))
    return { design, update() {} };
  const production = design.managed || !!draft.plan.workOrders;
  const canOrder = () =>
    design.plan?.workOrders && design.plan.operations.some((op) => op.title);
  const top = node("div", "", "wo-top"),
    host = node("div", "", "wo-dialog-host"),
    archive = node("details", "", "wo-archive");
  // Browsers label an empty disclosure “Details” before history is loaded.
  archive.hidden = true;
  nav.before(top);
  content.prepend(host);
  content.append(archive);
  const error = node("div", "", "wo-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  top.after(error);
  const setupHelp = node("p", "", "mfg-secondary");
  setupHelp.hidden = true;
  top.after(setupHelp);
  let viewer,
    rendered,
    requested = resume,
    editing = false,
    beginOrder,
    releaseButton,
    heldButton,
    creating = false,
    converted = false;
  if (jobs && !archivedPlacement) {
    const create = node("button", "Create work order", "ui-button");
    create.type = "button";
    ctx.pageActions.append(create);
    create.onclick = async () => {
      if (!showOperations()) return;
      create.disabled = true;
      try {
        // Opening Manufacturing refreshes the workflow. Wait for that read
        // before starting the form so it can't discard the entered quantity.
        if (!section.root.open) {
          await new Promise((resolve) => {
            section.root.addEventListener("toggle", resolve, { once: true });
            section.root.open = true;
          });
        }
        if (!routes.ready) await routes.refresh();
        if (!section.root.isConnected || !section.root.open) return;
        if (!ready()) throw Error("Wait for changes to save and try again.");
        if (design.blocked) throw Error(design.blocked);
        error.hidden = true;
        if (!canOrder()) {
          const choose = section.root.closest(".is-editing")
            ? "Choose "
            : "Choose Edit page, then ";
          setupHelp.textContent = !production
            ? choose + "Use work orders to convert this single build first."
            : design.managed
              ? "Release a manufacturing setup with a named operation first."
              : choose +
                "Add operation to set up manufacturing before creating a work order.";
          setupHelp.hidden = false;
          return;
        }
        beginOrder(true);
      } catch (e) {
        problem(e);
      } finally {
        create.disabled = false;
        section.root.scrollIntoView({ block: "start" });
      }
    };
  }
  function ready() {
    return (
      routes.ready &&
      !draft.busy &&
      !draft.error &&
      !draft.dirty &&
      !creating &&
      !ctx.client.hasPendingChanges
    );
  }
  function problem(e) {
    error.hidden = false;
    error.textContent = e.message;
    if (e.status === 409 || e.uncertain)
      error.append(
        " ",
        read("Refresh", async () => {
          try {
            await routes.refresh();
            error.hidden = true;
          } catch (error) {
            problem(error);
          }
        }),
      );
  }
  async function convert() {
    if (!ready()) return;
    const { plan } = draft;
    try {
      const blocked = plan.operations.find((op) => routes.locked(op));
      if (blocked) {
        if (routes.activeBatch(blocked))
          throw Error("Finish the linked batch before switching.");
        throw Error(
          featureVisibility().purchasing
            ? "Resolve the open purchase order before switching."
            : orderHelp,
        );
      }
      const next = productionSetup(plan);
      if (
        !(await window.BSConfirmation.open({
          title: jobs ? "Use work orders?" : "Save reusable setup?",
          message: !jobs
            ? "Keep the operations and completed build history for future revisions. This permanently converts the single build to a reusable setup. No work will be started."
            : "Keep this setup and its history. New work will appear in My tasks only after you release a work order. This change is permanent for this part.",
          confirmLabel: jobs ? "Use work orders" : "Save reusable setup",
        }))
      )
        return;
      if (!ready()) throw Error("Wait for changes to save and try again.");
      converted = true;
      Object.assign(plan, next);
      await draft.save();
      if (!draft.error) await ctx.refresh();
    } catch (e) {
      problem(e);
    }
  }

  function open(order, operationId = null, materialStockId = null) {
    if (editing || viewer?.close() === false) return;
    if (
      section.root.hasAttribute("data-unsaved-page-edit") ||
      content.querySelector(".mfg-setup-host [data-unsaved-page-edit]")
    ) {
      problem(
        Error("Finish or cancel the open setup edit before opening work."),
      );
      return;
    }
    const state = routes.state;
    const live = state?.workOrders.find((o) => o.id === order.id);
    if (!live) return;
    if (operationId && !live.operations.some((op) => op.id === operationId)) {
      problem(Error("This operation is not part of this work order."));
      return;
    }
    viewer = openWorkOrder({
      ctx,
      sharedNotes,
      orderStatus,
      operationNotesFor(order, op) {
        // IDs survive reordering and renames. An older release can still
        // reference a deleted operation, so retain its issued note as fallback.
        const live =
          design.pinned && order.releaseId
            ? ctx.client.state.manufacturingNotes?.[item.id]?.operationNotes?.[
                op.sourceOpId
              ]
            : draft.plan.operations.find((step) => step.id === op.sourceOpId)
                ?.partNotes;
        return live ?? op.partNotes ?? "";
      },
      selectOrder: open,
      onClose() {
        section.body.prepend(sharedNotes);
        viewer = undefined;
        reflectOpen();
        section.root
          .querySelector('.wo-row[data-order-id="' + live.id + '"]')
          ?.focus({ preventScroll: true });
      },
      item,
      occurrence,
      host,
      state,
      order: live,
      operationId,
      materialStockId,
      refresh: routes.refresh,
      async change(command, snapshot) {
        // A blur on Part notes can be saving the setup while the user
        // starts typing into Work order notes. Wait for that write and its
        // workflow read. Never adopt a newer inventory token automatically.
        if (draft.busy) await draft.save(true);
        if (!routes.ready && !draft.error && !draft.dirty && !routes.busy)
          await routes.refresh();
        const latest = routes.state;
        if (
          latest?.revision === snapshot.revision &&
          latest.projectRevision === ctx.client.state?.project.revision
        )
          snapshot = latest;
        return routes.changeJob(host, command, snapshot);
      },
    });
    reflectOpen();
    section.root.scrollIntoView({ block: "start" });
  }

  function reflectOpen() {
    for (const row of section.root.querySelectorAll(".wo-row"))
      row.setAttribute(
        "aria-expanded",
        String(row.dataset.orderId === viewer?.id),
      );
    nav.hidden = !!viewer;
    content.classList.toggle("wo-view", !!viewer);
    top.classList.toggle("wo-view", !!viewer);
  }

  function releaseForm(state, stock, suggested, target, shortage = 0) {
    if (design.blocked || !canOrder()) {
      problem(
        Error(
          design.blocked ||
            "Release a setup with named operations before starting work.",
        ),
      );
      return;
    }
    if (item.is_assembly && !featureVisibility().inventory) {
      problem(
        Error(
          "Turn on Show inventory in Website settings to issue components and receive finished assemblies.",
        ),
      );
      return;
    }
    editing = true;
    const form = edit(node("form", "", "wo-release"));
    const pieces = item.is_assembly || occurrence.unit.toLowerCase() === "pcs";
    const planned = pieces ? Math.ceil(shortage) : shortage;
    if (planned)
      form.append(
        node(
          "span",
          "Supply shortage · " + qty(shortage, occurrence.unit),
          "mfg-secondary",
        ),
      );
    const count = field(
      "Order quantity",
      planned || stock?.reorderQty || design.plan.quantity || defaultQuantity,
      null,
      { kind: "number", required: true },
    );
    count.min = count.step = pieces ? "1" : "0.0001";
    count.max = "1000000000";
    const label = node("label", "Order quantity");
    label.append(count, node("span", occurrence.unit));
    const track = node("input");
    track.type = "checkbox";
    track.checked = featureVisibility().inventory;
    const option = node("label");
    option.append(track, "Track finished parts in inventory");
    const cancel = action("Cancel", () => {
      editing = false;
      target.replaceChildren();
      target.previousElementSibling?.querySelector("button")?.focus();
    });
    const submit = action("Release work order");
    submit.type = "submit";
    submit.classList.add("mfg-advance");
    form.append(label);
    const inputPart = design.original;
    if (inputPart) {
      const hint = node("span", "", "mfg-secondary");
      const describe = () => {
        hint.textContent =
          "Starting part · " +
          inputPart.part_number +
          " Rev " +
          revisionLetter(inputPart.revision_level) +
          " × " +
          (count.value || "—") +
          " " +
          occurrence.unit;
      };
      count.addEventListener("input", describe);
      describe();
      form.append(hint);
    }
    if (item.is_assembly) {
      form.append(
        node(
          "span",
          "Releasing reserves the components on this assembly’s BOM. Issue them in Materials before advancing. Completion adds accepted assemblies to stock.",
          "mfg-secondary",
        ),
      );
    } else if (!stock && featureVisibility().inventory) form.append(option);
    if (design.holds.length) {
      const review = node("label");
      const accept = node("input");
      accept.type = "checkbox";
      accept.required = true;
      review.append(accept, "Keep these operations on hold until approved");
      form.append(
        node(
          "p",
          "On hold · " + design.holds.map((hold) => hold.title).join(", "),
        ),
        review,
      );
      submit.textContent = "Release with holds";
    }
    form.append(cancel, submit);
    const incomplete = design.plan.operations.filter(
      (op) =>
        op.source === "outside" &&
        op.specs?.fields.some(
          (f) =>
            (f.required && !f.value && !f.seeDrawing) ||
            (f.seeDrawing && !op.specs.drawingId),
        ),
    );
    if (incomplete.length)
      form.append(
        node(
          "p",
          "Before starting, check required specifications and drawings for " +
            incomplete.map((op) => op.title).join(", ") +
            ". A released order keeps this setup.",
          "mfg-secondary",
        ),
      );
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (creating) return;
      if (!ready()) {
        problem(Error("Wait for the current changes to save."));
        return;
      }
      error.hidden = true;
      creating = true;
      submit.disabled = cancel.disabled = true;
      try {
        const latest = await routes.changeJob(
          host,
          {
            action: "releaseWorkOrder",
            ...(ctx.partId
              ? { partId: ctx.partId }
              : { projectId, itemId: item.id }),
            occurrenceId: occurrence.id,
            projectRevision: state.projectRevision,
            expectedReleaseId: design.releaseId,
            ...(design.holds.length && { allowReviewHolds: true }),
            quantity: count.valueAsNumber,
            suggested,
            ...(planned && {
              planShortage: shortage,
              excludePurchases: !featureVisibility().purchasing,
            }),
            trackStock: track.checked,
            ...(stock ? { stockId: stock.id } : {}),
          },
          state,
        );
        const order = latest.workOrders?.find(
          (o) => o.id === latest.workOrderId,
        );
        if (!order)
          throw Error("Work order saved. Reload the part to view it.");
        editing = false;
        open(order);
      } catch (e) {
        problem(e);
      } finally {
        creating = false;
        submit.disabled = cancel.disabled = false;
        update("operations");
      }
    };
    target.replaceChildren(form);
    count.focus({ preventScroll: true });
    count.select();
  }
  function paint(state) {
    editing = false;
    top.replaceChildren();
    if (!jobs) {
      releaseButton = action("Save reusable setup", convert);
      top.append(releaseButton);
      return;
    }
    const rows = (state.workOrders || []).filter(
      (o) => o.projectId === projectId && o.itemId === item.id,
    );
    // Jobs on other pinned revisions keep their exact setup, tasks and PO.
    // Show them from the company part and open the original build to act.
    if (ctx.partId) {
      const others = (state.workOrders || []).filter(
        (o) =>
          o.partId === ctx.partId &&
          (o.projectId !== projectId || o.itemId !== item.id),
      );
      if (others.length) {
        const panel = node("details", "", "wo-archive");
        panel.append(
          node("summary", "Other project work orders (" + others.length + ")"),
        );
        for (const order of others) {
          const current = order.operations.find(
            (o) => o.progress?.stage !== "completed",
          );
          const status = order.scrappedAt
            ? "Scrapped"
            : order.revisionHold?.blocked
              ? "Decision pending"
              : order.cancelledAt
                ? "Cancelled"
                : order.completedAt
                  ? "Complete"
                  : current?.title;
          const link = node(
            "a",
            [
              order.number,
              designLabel(order),
              order.projectName,
              qty(order.quantity, order.unit),
              status,
            ]
              .filter(Boolean)
              .join(" · "),
          );
          link.href =
            placementHref(order) +
            "&" +
            new URLSearchParams({ workOrder: order.id });
          const entry = node("div");
          entry.append(link);
          panel.append(entry);
        }
        top.append(panel);
      }
    }
    const active = rows.filter((o) => !closed(o)),
      past = rows
        .filter(closed)
        .sort((a, b) => closed(b).localeCompare(closed(a)));
    const stock =
      featureVisibility().inventory &&
      matchStock(
        state,
        {
          projectId,
          itemId: item.id,
          productId: selection?.product_id,
          unit: occurrence.unit,
        },
        true,
        requested?.reorder,
      );
    const needed = !!stock?.needsReorder;
    const bar = node("div", "", "wo-bar"),
      form = node("div");
    if (active.length) bar.append(node("strong", "Active work orders"));
    if (design.releaseId || !design.managed) bar.append(designLink(design));
    if (design.blocked) bar.append(node("span", design.blocked));
    else if (design.holds.length) bar.append(holdSummary(design));
    else if (design.managed && !canOrder())
      bar.append(node("span", "This release has no manufacturing setup."));
    if (archivedPlacement)
      bar.append(node("span", "Start new work from Parts.", "mfg-secondary"));
    if (needed)
      bar.append(
        node(
          "span",
          "Reorder " +
            qty(stock.reorderQty, stock.unit) +
            " · Projected " +
            stock.projected +
            " · Reorder point " +
            stock.minStock,
          "wo-suggestion",
        ),
      );
    if (design.managed && !draft.plan.workOrders && !design.pinned)
      bar.append(action("Use work orders", convert));
    if (!production) {
      releaseButton = action("Use work orders", convert);
      bar.append(node("span", "Single build", "mfg-secondary"), releaseButton);
      top.append(bar);
      return;
    }
    beginOrder = (fromPart = false) => {
      if (!ready() || viewer?.close() === false) return;
      if (editing) form.querySelector("input")?.focus();
      else releaseForm(state, stock, needed, form);
      if (fromPart) {
        // A job can be released without unlocking the part's design fields.
        for (const control of form.querySelectorAll("form, button, input")) {
          delete control.dataset.pageEdit;
          control.dataset.pageRead = "";
        }
        form.querySelector("input")?.focus({ preventScroll: true });
      }
    };
    releaseButton = action(
      needed ? "Review work order" : "New work order",
      () => beginOrder(),
    );
    if (design.allHeld && !design.blocked && !archivedPlacement && canOrder()) {
      heldButton = action("Create on hold", () => beginOrder());
      bar.append(heldButton);
    }
    releaseButton.classList.add("mfg-add");
    bar.append(releaseButton);
    top.append(bar, form);
    if (active.length) top.append(orderList(active, state, open, false));
    const prev = draft.plan.previousRun || [],
      builds = draft.plan.builds;
    archive.replaceChildren(node("summary", "Production history"));
    archive.hidden = !past.length && !builds.length && !prev.length;
    if (past.length) archive.append(orderList(past, state, open, true));
    if (prev.length) {
      archive.append(node("strong", "Previous build"));
      for (const op of prev) {
        const event = op.progress.events.at(-1);
        archive.append(
          node(
            "div",
            [
              op.title,
              featureVisibility().purchasing && op.vendor,
              featureVisibility().team && op.department,
              featureVisibility().team && op.assignee,
              day(event.at),
              event.by,
            ]
              .filter(Boolean)
              .join(" · "),
          ),
        );
      }
    }
    for (const build of [...builds].reverse()) {
      const old = node("details");
      old.append(node("summary", build.date + " · " + build.good + " good"));
      for (const line of build.entries)
        old.append(
          node("div", line.title + " · " + (line.minutes ?? "—") + " min"),
        );
      if (build.notes) old.append(node("div", build.notes));
      archive.append(old);
    }
    if (requested?.workOrder || (requested?.reorder && !archivedPlacement)) {
      const initial = requested;
      requested = null;
      requestAnimationFrame(() => {
        if (!host.isConnected) return;
        if (initial.workOrder) {
          const order = rows.find((o) => o.id === initial.workOrder);
          if (order)
            open(order, initial.orderOperation, initial.materialStockId);
          else
            problem(
              Error("This work order is not available for the selected part."),
            );
        } else if (!featureVisibility().inventory) {
          problem(
            Error(
              "Turn on Show inventory in Website Settings to review reorders.",
            ),
          );
        } else if (
          (needed || initial.shortage) &&
          stock?.id === initial.reorder &&
          !stock.archived
        ) {
          releaseForm(state, stock, !initial.shortage, form, initial.shortage);
          if (!section.root.closest(".is-editing"))
            problem(
              Error("Choose Edit page to review and release this work order."),
            );
        } else problem(Error("This item no longer needs a work order."));
      });
    }
  }
  function update(view) {
    if (view !== "operations" || canOrder()) setupHelp.hidden = true;
    top.hidden = view !== "operations";
    if (view !== "operations" || converted) return;
    const state = routes.state;
    if (routes.unavailable) {
      error.hidden = false;
      error.replaceChildren(
        "Work orders could not be loaded. ",
        read("Retry", async () => {
          try {
            await routes.refresh();
            error.hidden = true;
          } catch (e) {
            problem(e);
          }
        }),
      );
    }
    if (!state) return;
    if (rendered !== state) {
      rendered = state;
      paint(state);
      reflectOpen();
    }
    if (releaseButton) {
      if (!jobs) {
        releaseButton.hidden =
          archivedPlacement || !draft.plan.operations.length;
        releaseButton.disabled = !ready();
        return;
      }
      const named = canOrder();
      releaseButton.hidden = archivedPlacement || (production && !named);
      releaseButton.disabled = !!design.blocked || design.allHeld || !ready();
      if (heldButton) heldButton.disabled = !ready();
      if (production)
        top.hidden =
          !design.managed &&
          !named &&
          !top.querySelector(".wo-rows,.wo-suggestion,.wo-archive");
    }
  }
  return { update, design };
}
