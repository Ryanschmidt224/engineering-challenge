import { canInventory } from "../inventory-access.js";
import { usesStock } from "../order-schedule.js";
import { scheduleFields } from "./schedule-fields.js";
import { orderPath } from "../work-tabs.js";
import {
  jobDesign,
  designLink,
  designLabel,
  holdSummary,
} from "./job-design.js";
import { historyStatsText } from "./history-stats.js";
import {
  buildQuantity,
  orderQuantity,
  reorderLot,
} from "../work-order-stock.js";
import { jobRow } from "./job-status.js";
import { partHref, placementHref, workOrderHref } from "../part-links.js";
import { routedTo } from "./departments.js";
import { revisionLetter } from "../project-presentation.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";
import { orderHelp } from "./visibility.js";
import { action, edit, field } from "./controls.js";
import { matchStock } from "../inventory-client.js";
import { closed } from "../work-order-stock.js";
import { canReleaseWorkOrder, productionSetup } from "./model.js";

const read = (label, fn) => action(label, fn, { read: true });
const day = (value) => new Date(value).toLocaleDateString();
const qty = (value, unit) => value + " " + unit;

function orderList(rows, state, open, past) {
  const list = node("div", "", "wo-rows");
  const headings = past
    ? ["Work order", "Qty", "Results", "Revision", "Status"]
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
    row.dataset.orderId = order.id;
    const values = [
      past ? order.number : order.number + " · " + designLabel(order),
      qty(order.quantity, order.unit),
    ];
    const { op, person, status } = jobRow(order, state);
    let note;
    if (past) values.push(historyStatsText(order), designLabel(order), status);
    else {
      note = op.note;
      values.push(
        order.operations.indexOf(op) + 1 + ". " + op.title,
        solo ? "" : routedTo(op, person),
        status,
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
  // Return to this exact definition or placement, without replaying a
  // previous work order, material, operation or reorder request.
  const returnTo =
    (ctx.partId
      ? partHref({ partId: ctx.partId })
      : placementHref({
          projectId,
          itemId: item.id,
          occurrenceId: occurrence.id,
        })) + "&show=manufacturing";
  const production = design.managed || !!draft.plan.workOrders;
  const allowBlank =
    production && !design.managed && !design.pinned && !item.is_assembly;
  const canOrder = () => canReleaseWorkOrder(design.plan);
  const top = node("div", "", "wo-top"),
    archive = node("details", "", "wo-archive");
  // Browsers label an empty disclosure “Details” before history is loaded.
  archive.hidden = true;
  nav.before(top);
  content.append(archive);
  const error = node("div", "", "wo-error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  top.after(error);
  const setupHelp = node("p", "", "mfg-secondary");
  setupHelp.hidden = true;
  top.after(setupHelp);
  let rendered,
    requested = resume,
    editing = false,
    beginOrder,
    releaseButton,
    heldButton,
    buildOne,
    creating = false,
    converted = false;
  const grants = ctx.client.state?.editing;
  const setupAllowed =
    !grants || (item.is_assembly ? grants.assembly : grants.machining);
  if (jobs && setupAllowed && !archivedPlacement && !design.template) {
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
          if (!production) {
            await convert();
            return;
          }
          setupHelp.textContent = design.managed
            ? "Release a manufacturing setup with named operations first."
            : draft.plan.operations.length
              ? "Name all operations before creating a work order."
              : choose +
                "Add operation to set up manufacturing, or start on the work order.";
          if (allowBlank)
            setupHelp.append(
              " ",
              read("Start blank work order", () => {
                setupHelp.hidden = true;
                beginOrder(true);
              }),
            );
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
            : "Keep this setup and its history. Replace the current tasks with a reusable setup. New work starts only when you release a work order.",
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

  async function open(
    order,
    operationId = null,
    materialStockId = null,
    redirect = false,
  ) {
    if (editing) return;
    // A click can blur Part notes. Let that save finish before navigating.
    if (draft.busy) await draft.save(true);
    if (!section.root.isConnected) return;
    if (
      draft.dirty ||
      draft.error ||
      ctx.client.hasPendingChanges ||
      section.root.hasAttribute("data-unsaved-page-edit") ||
      content.querySelector(".mfg-setup-host [data-unsaved-page-edit]")
    ) {
      problem(
        Error("Finish or cancel the open setup edit before opening work."),
      );
      return;
    }
    if (operationId && !order.operations.some((op) => op.id === operationId)) {
      problem(Error("This operation is not part of this work order."));
      return;
    }
    const href = workOrderHref(
      order.id,
      operationId,
      materialStockId,
      returnTo,
    );
    if (redirect) location.replace(href);
    else location.assign(href);
  }

  function releaseForm(
    state,
    stock,
    suggested,
    target,
    shortage = 0,
    salePlan,
  ) {
    if (design.blocked || (!canOrder() && !allowBlank)) {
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
    top.hidden = false;
    editing = true;
    if (buildOne) buildOne.hidden = true;
    const form = edit(node("form", "", "wo-release"));
    const pieces = item.is_assembly || occurrence.unit.toLowerCase() === "pcs";
    // Supply links carry the raw gap so release can still check for stale
    // demand. Target top-ups and customer plans already include their lot.
    const gap = pieces ? Math.ceil(shortage) : shortage;
    const planned =
      gap &&
      !salePlan &&
      stock?.reorderQty &&
      !stock.targetStock &&
      featureVisibility().automation
        ? buildQuantity(stock, gap)
        : orderQuantity(stock || {}, gap);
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
      planned ||
        reorderLot(stock, stock?.projected) ||
        design.plan.quantity ||
        defaultQuantity,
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
      if (buildOne) {
        buildOne.hidden = false;
        buildOne.disabled = !ready();
      }
      target.replaceChildren();
      target.previousElementSibling?.querySelector("button")?.focus();
    });
    const submit = action("Release work order");
    submit.type = "submit";
    submit.classList.add("mfg-advance");
    form.append(label);
    const first = field("First operation", "", null, { max: 80 });
    if (allowBlank) {
      const source = node("div", "", "mfg-source");
      source.setAttribute("role", "radiogroup");
      source.setAttribute("aria-label", "Work order instructions");
      const saved = node("input"),
        blank = node("input");
      saved.type = blank.type = "radio";
      saved.name = blank.name = "instructions";
      saved.checked = canOrder();
      saved.disabled = blank.checked = !canOrder();
      const reuse = node("label"),
        start = node("label");
      reuse.append(saved, "From part instructions");
      start.append(blank, "Start blank");
      source.append(reuse, start);
      const toggle = () => {
        first.hidden = first.disabled = !blank.checked;
        first.required = blank.checked;
      };
      first.placeholder = "First operation";
      source.onchange = toggle;
      toggle();
      form.append(source, first);
    } else first.disabled = true;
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
          "Releasing reserves the components on this assembly’s BOM. Issue them in Materials before advancing. Only stock and customer builds add accepted assemblies to stock.",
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
    const schedule = scheduleFields(state, {
      stockId: stock?.id,
      priority: salePlan?.order.priority || design.plan.priority,
      ...(salePlan && { targetDate: salePlan.needBy }),
      ...(salePlan &&
        usesStock(salePlan.order, stock?.id) && {
          buildReason: "customer",
          customerOrderId: salePlan.order.id,
        }),
    });
    const planButton = action("Plan work order");
    planButton.type = "submit";
    const hint = node(
      "p",
      "Plan now to check materials in To Make. Only release when ready to reserve stock.",
      "mfg-secondary",
    );
    function updatePlan() {
      const internal = schedule.reason.value === "internal";
      option.hidden = internal;
      planButton.hidden =
        planButton.disabled =
        hint.hidden =
          !first.disabled || !track.checked || !featureVisibility().inventory;
    }
    form.addEventListener("change", updatePlan);
    updatePlan();
    form.append(schedule.root, hint, cancel, submit, planButton);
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
      const planning = e.submitter === planButton;
      submit.disabled = cancel.disabled = planButton.disabled = true;
      await release(state, {
        schedule: schedule.read(),
        ...(planning && { planned: true }),
        quantity: count.valueAsNumber,
        ...(!first.disabled && { firstOperation: first.value.trim() }),
        suggested,
        ...(planned &&
          !salePlan && {
            planShortage: shortage,
            excludePurchases: !featureVisibility().purchasing,
          }),
        trackStock: track.checked,
        ...(stock ? { stockId: stock.id } : {}),
      });
      submit.disabled = cancel.disabled = false;
      updatePlan();
    };
    target.replaceChildren(form);
    count.focus({ preventScroll: true });
    count.select();
  }

  async function release(state, options) {
    if (creating) return;
    if (
      !ready() ||
      (!canOrder() && !(allowBlank && options.firstOperation)) ||
      design.blocked
    ) {
      problem(Error("Wait for the current changes to save."));
      return;
    }
    if (
      section.root.querySelector(".mfg-setup-host [data-unsaved-page-edit]")
    ) {
      problem(
        Error("Finish or cancel the open setup edit before opening work."),
      );
      return;
    }
    error.hidden = true;
    creating = true;
    try {
      // A previously finished build may be released again without first
      // editing the setup. Save its history before issuing the new order.
      if (draft.needsSetupSave) {
        await draft.save();
        if (draft.error) throw draft.error;
        const updated = await routes.refresh();
        if (
          updated.revision !== state.revision ||
          updated.projectRevision !== ctx.client.state.project.revision
        )
          throw Object.assign(
            Error("Work changed. Refresh before releasing."),
            { status: 409 },
          );
        state = updated;
      }
      const latest = await routes.changeJob(
        top,
        {
          action: "releaseWorkOrder",
          ...(ctx.partId
            ? { partId: ctx.partId }
            : { projectId, itemId: item.id }),
          occurrenceId: occurrence.id,
          projectRevision: state.projectRevision,
          expectedReleaseId: design.releaseId,
          ...(design.holds.length && { allowReviewHolds: true }),
          ...options,
        },
        state,
      );
      if (options.planned) {
        editing = false;
        location.assign(orderPath("plan"));
        return;
      }
      const order = latest.workOrders?.find((o) => o.id === latest.workOrderId);
      if (!order) throw Error("Work order saved. Reload the part to view it.");
      editing = false;
      open(order);
    } catch (e) {
      problem(e);
    } finally {
      creating = false;
      update("operations");
    }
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
          link.href = workOrderHref(order.id, null, null, returnTo);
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
    const mayRelease = canInventory(state.access, "releaseWorkOrder", {
      job: { assembly: item.is_assembly },
    });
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
            qty(reorderLot(stock, stock.projected), stock.unit) +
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
      if (!ready() || !mayRelease) return;
      if (editing) form.querySelector("input")?.focus();
      else releaseForm(state, stock, needed, form);
      if (fromPart) {
        // A job can be released without unlocking the part's design fields.
        for (const control of form.querySelectorAll(
          "form, button, input, select",
        )) {
          delete control.dataset.pageEdit;
          control.dataset.pageRead = "";
        }
        form.querySelector("input")?.focus({ preventScroll: true });
      }
    };
    releaseButton = action(
      needed ? "Review work order" : "Create work order from part",
      () => beginOrder(),
    );
    if (
      mayRelease &&
      design.allHeld &&
      !design.blocked &&
      !archivedPlacement &&
      canOrder()
    ) {
      heldButton = action("Create on hold", () => beginOrder());
      bar.append(heldButton);
    }
    // A prototype without stock or external processing needs no extra
    // choices. It still gets a numbered work order and the usual safeguards.
    buildOne = undefined;
    if (
      !archivedPlacement &&
      mayRelease &&
      !active.length &&
      !design.managed &&
      !design.pinned &&
      !design.original &&
      !item.is_assembly &&
      !featureVisibility().inventory &&
      occurrence.unit.toLowerCase() === "pcs" &&
      canOrder() &&
      design.plan.operations.every((op) => op.source === "in-house")
    ) {
      buildOne = read("Build 1", () =>
        release(state, { quantity: 1, trackStock: false }),
      );
      buildOne.title = "Release a work order for one prototype";
      bar.append(buildOne);
    }
    releaseButton.classList.add("mfg-add");
    if (mayRelease) bar.append(releaseButton);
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
        if (!top.isConnected) return;
        if (initial.workOrder) {
          const order = rows.find((o) => o.id === initial.workOrder);
          if (order)
            open(order, initial.orderOperation, initial.materialStockId, true);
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
          new URLSearchParams(location.search).has("sale") &&
          initial.reorder === stock?.id
        ) {
          // The URL proposes a quantity, never a write. Refreshing an older
          // link after another job was started must not propose it again.
          const params = new URLSearchParams(location.search);
          const order = state.customerOrders?.find(
            (o) =>
              o.source === "customer" &&
              o.id === params.get("sale") &&
              o.quantity > o.fulfilled + o.cancelled,
          );
          const gap = Number(params.get("orderGap")),
            needBy = params.get("needBy") || "";
          if (
            !order ||
            stock.archived ||
            String(state.revision) !== params.get("ledger") ||
            !(gap > 0 && gap <= 1e9)
          ) {
            problem(
              Error(
                "This plan changed. Reopen the customer order to check current demand.",
              ),
            );
            return;
          }
          releaseForm(state, stock, false, form, gap, { order, needBy });
          if (!section.root.closest(".is-editing"))
            problem(
              Error("Choose Edit page to review and plan this work order."),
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
    }
    if (releaseButton) {
      if (!jobs) {
        releaseButton.hidden =
          archivedPlacement || !draft.plan.operations.length;
        releaseButton.disabled = !ready();
        return;
      }
      const named = canOrder();
      releaseButton.hidden =
        design.template || archivedPlacement || (production && !named);
      releaseButton.disabled = !!design.blocked || design.allHeld || !ready();
      if (heldButton) heldButton.disabled = !ready();
      if (buildOne) buildOne.disabled = !ready() || !named || editing;
      if (production)
        top.hidden =
          !editing &&
          !design.managed &&
          !named &&
          !top.querySelector(".wo-rows,.wo-suggestion,.wo-archive");
    }
  }
  return { update, design };
}
