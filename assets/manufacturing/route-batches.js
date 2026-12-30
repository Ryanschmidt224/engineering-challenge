import { canInventory } from "../inventory-access.js";
import { revisionDecision, decisionForm } from "./revision-decision.js";
import { designLink, reviewLink } from "./job-design.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";
import { hiddenAction, routeRequirement, stepLabel } from "./visibility.js";
import { action, edit, stamp } from "./controls.js";
import { readControl } from "../part-page-mode.js";
import { actionLabel, destination } from "./route-step.js";
import { hasDestination } from "./template-model.js";
import {
  primary,
  responsible,
  routeList,
  saveSteps,
  startForm,
} from "./route-forms.js";

const stepOf = (b) => b.steps[b.index];
const qty = (b) => b.quantity + " " + b.unit;
function pair(label, value) {
  const box = node("div");
  box.append(node("small", label), node("strong", value));
  return box;
}
function bar(...contents) {
  const root = node("div", "", "route-bar");
  root.append(...contents);
  return root;
}
function link(name, path, newTab = false) {
  const anchor = node("a", name);
  anchor.href = path;
  if (newTab) {
    anchor.rel = "noopener";
    anchor.target = "_blank";
  }
  return anchor;
}

function history(batch) {
  const root = node("div", "", "route-history");
  for (const event of [...batch.events].reverse()) {
    const row = node("div");
    const step = batch.steps.find((s) => s.id === event.stepId);
    row.append(
      bar(
        node("strong", hiddenAction(step?.kind) ? "Hidden step" : event.title),
        node("span", event.actor + " · " + stamp(event.at)),
      ),
      node(
        "small",
        event.from === event.to ? event.from : event.from + " → " + event.to,
      ),
    );
    if (featureVisibility().purchasing)
      row.append(node("small", "Paperwork · " + event.paperwork));
    root.append(row);
  }
  root.append(
    bar(
      node("strong", "Started " + batch.lot),
      node("span", stamp(batch.createdAt)),
    ),
  );
  return root;
}

export function relatedBatches(all, batch) {
  const step = stepOf(batch);
  if (!batch.orderId || !step || step.kind === "stock" || step.kind === "buy")
    return [];
  return all.filter((other) => {
    const next = stepOf(other);
    return (
      other.id !== batch.id &&
      other.orderId === batch.orderId &&
      !other.completedAt &&
      !other.reviewHold &&
      next?.kind === step.kind &&
      next.ownerId === step.ownerId &&
      batch.transit === other.transit &&
      other.location === batch.location &&
      destination(batch) === destination(other) &&
      (step.kind !== "work" || next.label === step.label)
    );
  });
}

function groupOptions(batch, peers, chosen, total) {
  const kind = stepOf(batch).kind;
  const label =
    kind === "ready"
      ? "Ready for pickup"
      : kind === "paper"
        ? "Batches on receipt"
        : "Confirm together";
  const root = edit(node("div", "", "route-group"));
  root.append(node("strong", label + " · " + batch.orderNumber));
  function sync() {
    const totals = new Map();
    for (const b of chosen)
      totals.set(
        b.unit,
        (totals.get(b.unit) || 0) + Math.round(b.quantity * 10000),
      );
    total.textContent =
      chosen.size +
      (chosen.size === 1 ? " batch · " : " batches · ") +
      [...totals].map(([unit, n]) => n / 10000 + " " + unit).join(" · ");
  }
  for (const b of [batch, ...peers]) {
    const label = node("label", "", "route-flex");
    const box = node("input");
    box.type = "checkbox";
    box.checked = true;
    box.disabled = batch === b;
    box.onchange = () => {
      if (box.checked) chosen.add(b);
      else chosen.delete(b);
      sync();
    };
    label.append(
      box,
      node(
        "span",
        [b.partNumber, b.partName, b.lot].filter(Boolean).join(" · "),
      ),
      node("span", qty(b)),
    );
    root.append(label);
  }
  sync();
  return root;
}

function assigned(state, batch) {
  return (
    state.access?.role === "admin" ||
    (canInventory(state.access, "advanceBatch") &&
      stepOf(batch)?.ownerId === state.access.personId)
  );
}

function handoff(batch, context, editRoute, requirement) {
  const { state, change } = context;
  const root = node("div", "", "route-now");
  const step = stepOf(batch);
  if (batch.scrappedAt) {
    root.append(node("strong", "Batch scrapped · " + batch.lot));
    return root;
  }
  if (batch.reviewHold) {
    root.append(node("strong", batch.reviewHold));
    if (!batch.revisionHold?.blocked) root.append(" ", reviewLink(batch));
    return root;
  }
  if (batch.completedAt) {
    root.append(node("strong", "Batch complete · " + batch.lot));
    if (featureVisibility().inventory && batch.stockId)
      root.append(
        " · ",
        link(
          "View stock",
          "/inventory.html?stock=" + encodeURIComponent(batch.stockId),
        ),
      );
    return root;
  }
  if (requirement) {
    root.append(node("span", requirement));
    return root;
  }
  const owner = responsible(batch, step, state.team);
  const heading = step.kind === "ready" ? "Waiting for vendor" : step.label;
  const label = node("strong", owner + " · " + heading);
  const text = node("div");
  text.append(label);
  if (step.note) text.append(node("p", step.note));
  const area = bar(text);
  root.append(area);
  const missing = hasDestination(step.kind) && !step.place;
  let detail = "";
  if (missing) detail = "Choose a destination for this batch.";
  else if (step.kind === "ready")
    detail =
      "Follow-up by " +
      (step.owner || "Unassigned") +
      " · Parts stay at " +
      batch.location +
      " until pickup.";
  else if (step.kind === "pickup" || step.kind === "deliver")
    detail = batch.transit
      ? "Confirm arrival at " + destination(batch) + "."
      : "Collect from " + batch.location + " for " + destination(batch) + ".";
  else if (step.kind === "move") detail = batch.location + " → " + step.place;
  else if (step.kind === "stock")
    detail =
      "Adds " + qty(batch) + " to available stock in " + step.place + ".";
  else if (step.kind === "paper")
    detail = "Parts stay at " + batch.location + ".";
  if (detail) text.append(node("p", detail));
  const peers = featureVisibility().purchasing
    ? relatedBatches(state.batches, batch)
    : [];
  const chosen = new Set([batch, ...peers]);
  const total = node("span");
  const submit = primary(actionLabel(batch), async (event) => {
    // A quick response can put the next handoff under a second click.
    if (event.detail > 1) return;
    const ids = [batch, ...peers].filter((b) => chosen.has(b)).map((b) => b.id);
    await change({ action: "advanceBatch", batchIds: ids }).catch(() => {});
  });
  if (!assigned(state, batch)) area.append(node("span", "View only"));
  else if (missing) area.append(primary("Set destination", editRoute));
  else if (step.kind !== "buy") {
    if (peers.length)
      root.append(
        groupOptions(batch, peers, chosen, total),
        edit(bar(total, submit)),
      );
    else area.append(submit);
  }
  const next = batch.steps[batch.index + 1],
    trip = !batch.transit && ["deliver", "pickup"].includes(step.kind);
  if (next || trip) {
    const who = trip ? owner : responsible(batch, next, state.team);
    const task = trip
      ? step.kind === "deliver"
        ? "Confirm delivery"
        : "Confirm return"
      : stepLabel(next);
    root.append(node("small", "Next · " + who + " · " + task));
  }
  return root;
}
function batchHeader(b) {
  const summary = node("div", "", "route-summary");
  summary.append(pair("Parts now", b.location));
  if (featureVisibility().purchasing)
    summary.append(pair("Paperwork", b.paperwork));
  summary.append(
    featureVisibility().inventory && b.steps.some((s) => s.kind === "stock")
      ? pair(
          "Put away from this lot",
          (b.stockId ? b.quantity : 0) + " of " + qty(b),
        )
      : pair("Steps complete", b.index + " of " + b.steps.length),
  );
  return summary;
}

function run(root, b, context, ui) {
  const { state, redraw, plan, purchase, change } = context;
  const operation = plan.operations.find((op) => op.id === b.opId);
  const { purchasing } = featureVisibility();
  const label = [b.templateName, purchasing && b.vendor]
    .filter(Boolean)
    .join(" · ");
  const info = [b.lot, qty(b), purchasing && b.orderNumber]
    .filter(Boolean)
    .join(" · ");
  root.append(
    bar(node("strong", label), designLink(b), node("span", info)),
    batchHeader(b),
  );
  if (ui.deciding && !b.revisionHold) ui.deciding = false;
  const decide = () => {
    ui.deciding = true;
    redraw();
  };
  root.append(
    revisionDecision(
      b,
      canInventory(state.access, "editBatch") &&
        !ui.edit &&
        !ui.deciding &&
        decide,
    ),
  );
  if (ui.deciding) {
    root.append(
      decisionForm(
        b,
        async (command) => {
          ui.deciding = false;
          try {
            await change(command);
          } catch {
            ui.deciding = true;
          }
        },
        () => {
          ui.deciding = false;
          redraw();
        },
      ),
    );
    return;
  }
  function editRoute() {
    ui.edit = structuredClone(b);
    ui.tab = "Handoffs";
    redraw();
  }
  const requirement = routeRequirement(b.steps, b.vendorId || b.vendor);
  if (!ui.edit) root.append(handoff(b, context, editRoute, requirement));
  const buy = stepOf(b)?.kind === "buy";
  if (
    !requirement &&
    purchasing &&
    ((buy && !b.reviewHold) || b.orderId) &&
    !ui.edit
  ) {
    const panel = node("div");
    root.append(panel);
    purchase(panel, operation, b);
  }
  const tabs = node("div", "", "route-tabs");
  for (const name of ["Handoffs", "History"]) {
    const open = action(
      name,
      () => {
        ui.tab = name;
        redraw();
      },
      { read: true },
    );
    open.setAttribute("aria-pressed", String(ui.tab === name));
    open.disabled = !!ui.edit;
    tabs.append(open);
  }
  const right = node("div", "", "route-flex");
  if (assigned(state, b) && !requirement && !b.completedAt && !ui.edit)
    right.append(action("Edit route", editRoute));
  if (ui.edit) right.append(node("span", "This batch only"));
  const row = bar(tabs, right);
  row.classList.add("route-nav");
  root.append(row);
  if (ui.tab === "History") root.append(history(b));
  else if (!ui.edit) root.append(routeList(b, state.team));
  else {
    const form = edit(node("form", "", "route-edit"));
    form.dataset.unsavedPageEdit = "";
    const save = primary("Save route");
    save.type = "submit";
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      await change(saveSteps(ui.edit)).catch(() => {});
    });
    form.append(
      routeList(ui.edit, state.team, true),
      bar(
        action("Cancel", () => {
          ui.edit = null;
          redraw();
        }),
        save,
      ),
    );
    root.append(form);
  }
}

export function renderBatches(host, context, ui) {
  const { state, itemId, projectId, redraw, refresh } = context;
  const archivedPlacement =
    !context.ctx?.partId && !!context.ctx?.client.state?.project.archived_at;
  const settings = link(
    "Manage templates",
    "/website-settings.html#manufacturing-templates",
    true,
  );
  const records = state.batches
    .filter((b) => b.projectId === projectId && b.itemId === itemId)
    .reverse();
  const batch =
    records.find((b) => b.id === ui.batchId) ||
    records.find((b) => !b.completedAt) ||
    records[0];
  if (batch) ui.batchId = batch.id;
  const summary = node("div", "", "route-flex");
  if (!batch && archivedPlacement) {
    host.append(node("p", "Start new batches from Parts.", "mfg-secondary"));
    return;
  }
  if (batch && records.length > 1) {
    const choice = readControl(node("select"));
    choice.setAttribute("aria-label", "Part batch");
    for (const b of records) {
      const option = node(
        "option",
        b.lot +
          " · " +
          b.templateName +
          (b.scrappedAt
            ? " · Scrapped"
            : b.completedAt
              ? " · Complete"
              : b.reviewHold
                ? " · On hold"
                : ""),
      );
      option.value = b.id;
      choice.append(option);
    }
    choice.value = batch.id;
    choice.disabled = !!(ui.edit || ui.deciding);
    choice.onchange = () => {
      Object.assign(ui, {
        batchId: choice.value,
        start: null,
        tab: "Handoffs",
      });
      redraw();
    };
    summary.append(choice);
  } else summary.append(node("strong", batch ? "Part batch" : "Start a batch"));
  const controls = node("div", "", "route-flex");
  const reload = action("Refresh", refresh, { read: true });
  reload.disabled = !!(ui.edit || ui.deciding);
  controls.append(settings, reload);
  if (!canInventory(state.access, "startBatch") && !batch) {
    host.append(node("p", "No batches recorded."));
    return;
  }
  if (
    canInventory(state.access, "startBatch") &&
    batch &&
    !ui.start &&
    !ui.edit &&
    !ui.deciding &&
    !archivedPlacement
  )
    controls.append(
      action("New batch", () => {
        ui.start = {};
        redraw();
      }),
    );
  const toolbar = bar(summary, controls);
  toolbar.classList.add("route-toolbar");
  host.append(toolbar);
  if (!batch || ui.start) {
    ui.start ??= {};
    host.append(
      node(
        "span",
        "Use Edit page to start a batch from a template.",
        "mfg-read-cell",
      ),
      startForm(
        context,
        ui,
        batch
          ? () => {
              ui.start = null;
              redraw();
            }
          : null,
      ),
    );
    return;
  }
  run(host, batch, context, ui);
}
