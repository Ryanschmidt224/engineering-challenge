import { featureVisibility } from "../feature-visibility.js";
import { jobDesign, designLink, holdSummary } from "./job-design.js";
import { node } from "../workshop-ui.js";
import { action, edit, field, labeled, select } from "./controls.js";
import { hasDestination } from "./template-model.js";
import { destination } from "./route-step.js";
import { hiddenAction, routeRequirement, stepLabel } from "./visibility.js";

const options = (entries) =>
  entries.filter((e) => !e.archived).map((e) => [e.id, e.name]);
export function primary(label, run) {
  const button = action(label, run);
  button.classList.add("mfg-advance");
  return button;
}
export function responsible(batch, step, team) {
  if (step.kind === "ready")
    return featureVisibility().purchasing ? batch.vendor : "—";
  return (
    team.people.find((person) => person.id === step.ownerId)?.name ||
    step.owner ||
    "Unassigned"
  );
}

function row(number, label, owner, place) {
  const root = node("div", "", "route-step");
  root.append(
    node("span", number, "route-number"),
    node("span", label),
    owner,
    place,
  );
  return root;
}

// Both launch and edit use a working copy. Completed handoffs, task kinds
// and instructions always remain part of the original snapshot.
export function routeList(batch, team, editing = false) {
  const list = node("div", "", "route-list");
  const header = row(
    "#",
    "Step",
    node("span", "Assigned to"),
    node("span", "Parts after step"),
  );
  header.classList.add("route-head");
  list.append(header);
  let location = batch.events[0]?.from || batch.location || "Starting location";
  const observers = [];
  function recalculate() {
    let previous = location;
    batch.steps.forEach((step, index) => {
      const current = index === batch.index && !batch.completedAt;
      if (current && batch.location) previous = batch.location;
      const projected = destination({ ...batch, index, location: previous });
      previous = projected || "Choose destination";
      if (observers[index]) observers[index].textContent = previous;
    });
  }
  batch.steps.forEach((step, i) => {
    const past = i < batch.index;
    const current = !past && i === batch.index && !batch.completedAt;
    const canChange = editing && !past && !hiddenAction(step.kind);
    const label = stepLabel(step);
    let person = node("span", responsible(batch, step, team));
    if (
      canChange &&
      !(current && (batch.transit || (batch.orderId && step.kind === "buy")))
    ) {
      const follow = step.kind === "ready";
      const choices = options(team.people);
      const assigned = select(
        (follow ? "Follow up on " : "Assign ") + label,
        [["", "Unassigned"], ...choices],
        step.ownerId,
        (id) => {
          step.ownerId = id;
          step.owner = choices.find(([key]) => id === key)?.[1] || "";
        },
      );
      if (!choices.some(([id]) => step.ownerId === id)) {
        // Archived assignments cannot be submitted for a pending step.
        assigned.value = step.ownerId = step.owner = "";
      }
      if (follow) {
        person = node("label", "", "route-follow");
        person.append(node("small", "Follow-up by"), assigned);
      } else person = assigned;
    }
    let place;
    if (canChange && hasDestination(step.kind)) {
      place = field("Destination for " + label, step.place, null, { max: 100 });
      place.placeholder = step.kind === "stock" ? "Stock bin" : "Shelf";
      place.oninput = () => {
        step.place = place.value.trim();
        recalculate();
      };
    } else {
      place = node("span");
      observers[i] = place;
    }
    const line = row(past ? "✓" : current ? "→" : i + 1, label, person, place);
    if (past) line.classList.add("route-past");
    if (current) line.setAttribute("aria-current", "step");
    list.append(line);
  });
  recalculate();
  return list;
}

const vendorNeeded = (steps) =>
  steps.some((s) => ["buy", "deliver", "ready", "pickup"].includes(s.kind));
const override = ({ id, ownerId, owner, place }) => ({
  id,
  ownerId,
  owner,
  place,
});
export function saveSteps(batch) {
  return {
    action: "editBatch",
    batchId: batch.id,
    steps: batch.steps.map(override),
  };
}
export function startForm(context, ui, cancel) {
  const { state, plan, startable, itemId, projectId, occurrence, change } =
    context;
  const root = edit(node("form", "", "route-start"));
  const active = state.templates.filter((t) => !t.draft && !t.archived);
  const { purchasing } = featureVisibility();
  const templates = active.filter(
    (t) => !routeRequirement(t.steps, t.vendorId || t.vendor),
  );
  const design = jobDesign(context.ctx, context.item, plan);
  const ops =
    design.managed || plan.workOrders ? [] : plan.operations.filter(startable);
  const pending = ui.start;
  const team = state.team;
  const dismiss = cancel ? action("Cancel", cancel) : null;
  if (design.releaseId || !design.managed) root.append(designLink(design));
  if (design.blocked || design.holds.length) {
    root.append(
      design.blocked
        ? node("p", design.blocked, "mfg-secondary")
        : holdSummary(design, true),
    );
    if (dismiss) root.append(dismiss);
    return root;
  }
  if (!templates.length) {
    root.append(
      node(
        "p",
        active.length
          ? "No templates match your Website Settings. Choose Manage templates to review them."
          : "No active templates yet. Open Manage templates to create one, then refresh.",
        "mfg-secondary",
      ),
    );
    if (dismiss) root.append(dismiss);
    return root;
  }
  const inputs = node("div", "", "route-setup");
  const preview = node("div"),
    buttons = node("div", "", "route-flex");
  const start = primary("Start batch");
  start.type = "submit";
  const op = ops.find((s) => s.id === pending.opId);
  const suggested = templates.find(
    (t) => op && t.name.toLowerCase() === op.title.toLowerCase(),
  );
  if (!pending.templateId)
    pending.templateId =
      suggested?.id || (templates.length === 1 ? templates[0].id : "");
  const pick = select(
    "Workflow template",
    [["", "Choose template…"], ...templates.map((t) => [t.id, t.name])],
    pending.templateId,
  );
  pick.required = true;
  const link = select(
    "Linked operation",
    [["", "Part only"], ...ops.map((o) => [o.id, o.title])],
    op?.id || "",
  );
  const vendors = purchasing ? options(team.vendors) : [];
  const vendor = select("Batch vendor", [["", "No vendor"], ...vendors], "");
  const unit = occurrence.unit || "pcs";
  const quantity = field(
    "Batch quantity",
    pending.quantity ?? occurrence.quantity ?? 1,
    null,
    { kind: "number", required: true },
  );
  quantity.min = quantity.step = unit.toLowerCase() === "pcs" ? "1" : "0.0001";
  quantity.max = "1000000000";
  quantity.oninput = () => (pending.quantity = quantity.value);
  const lot = field("Lot number", pending.lot, null, { max: 80 });
  lot.placeholder = "Auto-assign";
  lot.oninput = () => (pending.lot = lot.value);
  const location = field("Starting location", pending.location, null, {
    max: 100,
  });
  location.placeholder = "Optional";
  location.oninput = () => (pending.location = location.value);
  inputs.append(
    labeled("Template", pick),
    labeled("Operation", link),
    labeled("Quantity · " + unit, quantity),
    labeled("Lot number", lot),
    labeled("Start at", location),
  );
  if (purchasing) inputs.append(labeled("Vendor", vendor));
  function refresh() {
    const template = templates.find((t) => t.id === pick.value);
    const operation = ops.find((o) => o.id === link.value);
    preview.replaceChildren();
    start.disabled = !template;
    if (!template) return;
    if (
      pending.template !== template.id ||
      pending.updatedAt !== template.updatedAt
    ) {
      pending.template = template.id;
      pending.updatedAt = template.updatedAt;
      pending.steps = structuredClone(template.steps);
      delete pending.vendorId;
    }
    vendor.value =
      pending.vendorId ?? (operation?.vendorId || template.vendorId || "");
    if (vendor.selectedIndex === -1) vendor.value = "";
    vendor.required = vendorNeeded(pending.steps);
    vendor.options[0].textContent = vendor.required
      ? "Choose vendor…"
      : "No vendor";
    preview.append(
      routeList(
        {
          steps: pending.steps,
          vendor: vendors.find(([id]) => id === vendor.value)?.[1] || "Vendor",
          location: location.value.trim(),
          events: [],
          index: 0,
        },
        team,
        true,
      ),
    );
  }
  pick.onchange = () => {
    pending.templateId = pick.value;
    refresh();
  };
  link.onchange = () => {
    pending.opId = link.value;
    delete pending.vendorId;
    refresh();
  };
  vendor.onchange = () => {
    pending.vendorId = vendor.value;
    refresh();
  };
  root.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!pick.value || !pending.steps) return;
    await change({
      action: "startBatch",
      expectedReleaseId: design.releaseId,
      ...(context.ctx?.partId
        ? { partId: context.ctx.partId }
        : { projectId, itemId }),
      occurrenceId: occurrence.id,
      templateId: pick.value,
      opId: link.value,
      quantity: quantity.valueAsNumber,
      unit,
      lot: lot.value.trim(),
      location: location.value.trim(),
      ...(purchasing ? { vendorId: vendor.value } : {}),
      steps: pending.steps.map(override),
    }).catch(() => {});
  });
  refresh();
  if (dismiss) buttons.append(dismiss);
  buttons.append(start);
  root.append(inputs, preview, buttons);
  return root;
}
