import { canInventory } from "../inventory-access.js";
import { requestQuoteLink } from "../request-quote-link.js";
import { routedTo } from "./departments.js";
import { assignmentCell } from "./assignment.js";
import { revisionLetter } from "../project-presentation.js";
import { featureVisibility } from "../feature-visibility.js";
import { fileLink } from "../project-information.js";
import { node, checkbox } from "../workshop-ui.js";
import {
  asksForCerts,
  materialCerts,
  earlierMaterialField,
  specIssues,
  drawingVersion,
  releasedDrawings,
} from "./spec-model.js";
import { action, cell, edit, field, select, stamp } from "./controls.js";
import { operationLeadTime, priorityLabels } from "./lead-time.js";
import { operationEstimateText } from "./lead-editor.js";
import { operationNotes } from "./part-notes.js";
import { assemblyLink, traceLabel } from "./assembly-fields.js";
import { setupInstructions } from "./setup-instructions.js";
import { resolveEntry } from "./workflow.js";

export const member = (team, op) =>
  resolveEntry(team.people, op.assigneeId, op.assignee);
export const source = (team, op) =>
  resolveEntry(team.vendors, op.vendorId, op.vendor);

function property(parent, label, value) {
  const row = node("div", "", "mfg-property");
  row.append(
    node("span", label),
    value instanceof Node ? value : node("span", value || "—", "mfg-note-text"),
  );
  parent.append(row);
}

// A sign-off belongs to this operation on this job. Older setup approvals
// explain the source of the instructions but never tick the new checkbox.
function drawingApproval(parent, ctx, order, op, editable, verify) {
  const { specs, drawingCheck: check } = op;
  const label = "Verified against drawing";
  const who = check && check.by + " · " + stamp(check.at);
  if (!editable) {
    if (check) property(parent, label, who);
    return;
  }
  if (!specs.drawingId) {
    if (specs.fields.some((f) => f.type === "document" || f.seeDrawing))
      property(parent, label, "No drawing selected for this operation.");
    return;
  }
  const state = ctx.client.state;
  // Older drawing links remain viewable. Only the active PDF set or the
  // files frozen in this release may be used for a fresh sign-off.
  const files = order.releaseId
    ? releasedDrawings(order)
    : (state.activeDrawingIds || []).map((id) => ({ id }));
  const version = drawingVersion(files);
  const issue = !files.some((f) => f.id === specs.drawingId)
    ? "The selected drawing is unavailable for verification."
    : specIssues(specs, files)[0];
  const current = !!(
    check &&
    !issue &&
    check.drawingId === specs.drawingId &&
    check.version === version
  );
  const area = node("div", "", "wo-inline");
  const control = checkbox(label, current, async (checked) => {
    input.disabled = true;
    if (!(await verify(checked, version))) {
      input.checked = current;
      input.disabled = !!issue;
    }
  });
  const input = control.querySelector("input");
  input.disabled = !!issue;
  area.append(control);
  const detail =
    issue ||
    (current
      ? who
      : check
        ? "Drawing list changed. Check the print again."
        : "");
  if (detail) area.append(node("small", detail, "muted"));
  parent.append(area);
}

function specifications(parent, ctx, op, order, editable, verify) {
  const specs = op.specs;
  if (!specs?.fields.length) return;
  const fields = specs.fields.filter(
    (f) => f.seeDrawing || f.value || (f.required && !earlierMaterialField(f)),
  );
  if (!fields.length && !specs.drawingId) return;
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
    property(
      parent,
      asksForCerts(f) ? materialCerts : f.label,
      value || "Required",
    );
  }
  if (
    specs.drawingId &&
    !fields.some((f) => f.type === "document" && f.value === specs.drawingId)
  ) {
    const file = files.find((row) => row.id === specs.drawingId);
    property(
      parent,
      "Drawing",
      file
        ? fileLink(
            order.releaseId ? { projectId: order.releaseProjectId } : ctx,
            file,
          )
        : "Drawing unavailable",
    );
  }
  if (specs.verified)
    property(
      parent,
      "Verified at setup",
      specs.verified.by + " · " + stamp(specs.verified.at),
    );
  drawingApproval(parent, ctx, order, op, editable, verify);
}

// Purchasing changes stay staged until the buyer confirms the vendor.
export function operationPage({
  showCost,
  active,
  sheet,
  ctx,
  order,
  op,
  state,
  editable,
  performable,
  linked,
  phase,
  shared,
  bindNote,
  advance,
  blocked,
  onChange,
  verify,
  cancel,
}) {
  const outside = op.source === "outside";
  const locked = !editable || linked || op.progress;
  const historical = order.completedAt || order.cancelledAt;
  const person = !historical && member(state.team, op);
  const vendor = !historical && outside && source(state.team, op);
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
    if (op.priority !== draft.priority)
      changed.operationPriority = draft.priority || "";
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
    onChange(changed);
  }
  if (showCost) {
    // Legacy history has no priority snapshot. Avoid presenting today's
    // example lead times as something the buyer agreed to in the past.
    if (!historical || order.priority || op.priority || op.timing) {
      const label = "Operation priority";
      const job = order.priority || "standard";
      const estimate = node("span");
      const describe = () => {
        const lead = operationLeadTime(draft, order.quantity, job);
        estimate.textContent =
          operationEstimateText(lead) +
          (outside && !historical && lead.fee !== 0
            ? " · Verify fee separately on the purchase order"
            : "");
      };
      if (
        !editable ||
        historical ||
        op.progress ||
        (linked && linked.label !== "Draft") ||
        op.workStatus === "In progress"
      )
        property(table, label, priorityLabels[op.priority || job]);
      else {
        const options = [
          ["", "Use job priority · " + priorityLabels[job]],
          ...Object.entries(priorityLabels),
        ];
        const picker = select(label, options, op.priority || "", (next) => {
          if (next) draft.priority = next;
          else delete draft.priority;
          describe();
          track();
        });
        property(
          table,
          label,
          cell(label, picker, priorityLabels[op.priority || job]),
        );
      }
      describe();
      property(table, "Estimated lead", estimate);
    }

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
      if (!control) property(table, label, value || "—");
      else {
        const display = cell(label, control, value || "—");
        bindNote(
          op.id,
          { input: control, reading: display.querySelector(".mfg-read-cell") },
          key,
        );
        property(table, label, display);
      }
    }

    if (historical) {
      // The actual time is a batch value. Keep per-piece machine and labor
      // estimates distinct so a past run can be compared without guessing.
      if (outside) {
        if (op.partCost != null)
          property(table, "Estimated per part", "$" + op.partCost.toFixed(2));
        if (op.batchCost != null)
          property(table, "Estimated per batch", "$" + op.batchCost.toFixed(2));
      } else {
        for (const [key, label] of [
          ["setup", "Estimated setup"],
          ["machine", "Machine per part"],
          ["labor", "Labor per part"],
        ])
          if (op[key] != null) property(table, label, op[key] + " min");
      }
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
  if (team && (historical || op.id !== active?.id))
    assign("Assigned to", "people", routedTo(op, person));
  if (outside) {
    if (purchasing)
      assign("Vendor", "vendors", vendor?.name || op.vendor || "Unassigned");
    const status = node("div", "", "wo-inline");
    if (linked && !purchasing)
      status.append(
        node("span", linked.label === "Received" ? phase.label : "On hold"),
      );
    else if (linked)
      status.append(
        action(linked.number + " · " + linked.label, linked.open, {
          read: true,
        }),
      );
    else {
      status.append(
        node(
          "span",
          order.cancelledAt && !op.progress ? "Cancelled" : phase.label,
        ),
      );
      if (performable && ["order", "receive"].includes(phase.action)) {
        const manual = action(
          phase.action === "order" ? "Mark ordered" : "Mark received",
          () => advance(phase.action),
        );
        manual.disabled = !!blocked;
        status.append(manual);
      }
    }
    if (
      canInventory(state.access, "rfq") &&
      !historical &&
      !op.progress &&
      purchasing &&
      featureVisibility().inventory
    )
      status.append(
        requestQuoteLink({
          projectId: order.projectId,
          itemId: order.itemId,
          opId: op.id,
          workOrderId: order.id,
        }),
      );
    property(table, "Order", status);
  }
  table.append(operationNotes(op, { shared, editable, bindNote }));
  sheet.append(table);
  if (op.details.length || op.setups?.length)
    sheet.append(
      setupInstructions({
        historical: !!historical,
        inline: true,
        operations: [op],
        templates: order.templates,
        scope: "order:" + order.id,
        projectId: order.releaseProjectId || order.projectId,
      }),
    );
  specifications(sheet, ctx, op, order, editable, verify);
  for (const event of op.progress?.events || []) {
    property(
      sheet,
      event.stage[0].toUpperCase() + event.stage.slice(1),
      event.by + " · " + stamp(event.at),
    );
  }
  if (
    canInventory(state.access, "cancelWorkOrder", { job: order }) &&
    !order.completedAt &&
    !order.cancelledAt &&
    !order.revisionHold?.blocked
  ) {
    const actions = node("div", "", "wo-inline");
    actions.append(action("Cancel work order", cancel));
    sheet.append(actions);
  }
}
