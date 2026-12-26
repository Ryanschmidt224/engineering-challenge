import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";
import { action, field } from "./controls.js";
import { processReview } from "./process-review.js";

function previewDetails(change, order) {
  const box = node("details", "", "wo-material-history");
  box.append(node("summary", "Compare instructions"));
  for (const [label, op] of [
    ["Current part", change.before],
    ["Work order", change.after],
  ]) {
    if (!op) continue;
    const row = node("div");
    row.append(node("strong", label + " · " + op.title));
    for (const step of [op, ...(op.setups || [])]) {
      if (step !== op) row.append(node("strong", step.title));
      for (const entry of step.details) {
        const text =
          entry.kind === "instructions"
            ? order.templates?.find((t) => t.id === entry.value)?.text ||
              "Saved instruction template"
            : entry.kind === "photo"
              ? "Photo"
              : [entry.title, entry.checklistNote, entry.name, entry.value]
                  .filter(Boolean)
                  .join(" · ");
        row.append(node("span", text));
      }
    }
    box.append(row);
  }
  return box;
}

// This panel is mounted in the job page. Nothing is written while the
// operator compares steps, unchecks removals or chooses a different order.
export function reviewPanel({
  order,
  item,
  state,
  stale,
  complete,
  cancel,
  save,
}) {
  const review = processReview(order, item, {
    features: featureVisibility(),
    team: state.team,
    stale,
  });
  const panel = node("div", "", "mfg-sheet wo-materials");
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Review manufacturing instructions");
  panel.tabIndex = -1;
  panel.append(
    node("strong", "Review manufacturing instructions · " + order.partNumber),
    node(
      "div",
      "Only checked changes will apply to future work orders. Work order notes, quantities, progress and actuals stay on this job.",
      "mfg-secondary",
    ),
  );
  if (stale)
    panel.append(
      node(
        "strong",
        "The part may have changed since this order was issued. Choose which changes to keep.",
      ),
    );
  if (order.completedAt)
    panel.append(
      node(
        "div",
        "History contains no photos. Existing photos stay with matching steps.",
      ),
    );
  const sequence = node("div", "", "wo-material");
  const status = node("div", "", "wo-error");
  status.hidden = true;
  status.setAttribute("role", "alert");
  const controls = node("div", "", "wo-material-actions");
  const submit = action(
    complete
      ? "Complete and update part instructions"
      : "Save selected changes",
    () => {
      try {
        save(review.prepare());
      } catch (error) {
        showError(error.message);
      }
    },
  );
  submit.classList.add("mfg-complete");
  const choices = [];
  const refresh = () => {
    status.hidden = true;
    let count = 0;
    for (const [change, input] of choices) {
      input.disabled = !!change.requires && !change.requires.selected;
      if (!input.disabled && input.checked) count++;
    }
    const next = review
      .preview()
      .map((op) => op.title)
      .join(" → ");
    sequence.textContent = next
      ? "Future sequence · " + next
      : "Keep at least one operation on the part.";
    submit.disabled = !next || !count;
  };
  for (const change of review.changes) {
    if (change.unavailable) {
      panel.append(node("p", change.label));
      continue;
    }
    const cell = node("div", "", "wo-material");
    const label = node("label", "", "wo-material-actions");
    const input = node("input");
    input.type = "checkbox";
    input.checked = change.selected;
    choices.push([change, input]);
    input.onchange = () => {
      change.selected = input.checked;
      refresh();
    };
    label.append(input, change.label);
    cell.append(label);
    if (change.before || change.after)
      cell.append(previewDetails(change, order));
    panel.append(cell);
  }
  if (!choices.length)
    panel.append(
      node("p", "The reusable instructions already match this work order."),
    );
  controls.append(action("Cancel", cancel));
  if (complete)
    controls.append(action("Complete work order", () => save(null)));
  if (choices.length) controls.append(submit);
  panel.append(sequence, status, controls);
  refresh();
  function showError(message) {
    status.textContent = message;
    status.hidden = false;
    status.scrollIntoView({ block: "center" });
  }
  return { panel, showError };
}

export function repeatPanel(order, cancel, release) {
  const panel = node("form", "", "wo-release");
  const count = field("Order quantity", order.quantity, null, {
    kind: "number",
    required: true,
  });
  count.step = count.min = order.unit.toLowerCase() === "pcs" ? "1" : "0.0001";
  count.max = "1000000000";
  const label = node("label", "Order quantity");
  label.append(count, node("span", order.unit));
  panel.append(
    node("strong", "Repeat " + order.number),
    label,
    node("p", order.operations.map((op) => op.title).join(" → ")),
    node(
      "p",
      "Copy instructions and setups with current part assignments and estimates. Start with fresh progress and no work order notes or photos.",
    ),
  );
  const track = node("input");
  track.type = "checkbox";
  track.checked = featureVisibility().inventory && !!order.stockId;
  if (featureVisibility().inventory && !order.stockId) {
    const option = node("label");
    option.append(
      track,
      "Track finished parts in inventory if no stock record exists",
    );
    panel.append(option);
  }
  const status = node("p", "", "wo-error");
  status.hidden = true;
  status.setAttribute("role", "alert");
  const submit = action("Release work order");
  submit.type = "submit";
  submit.classList.add("mfg-advance");
  panel.append(status, action("Cancel", cancel), submit);
  panel.onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await release({
        quantity: count.valueAsNumber,
        trackStock: track.checked,
      });
    } catch (error) {
      status.hidden = false;
      status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  };
  panel.tabIndex = -1;
  return { panel };
}
