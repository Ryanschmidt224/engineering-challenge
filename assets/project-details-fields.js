import { websiteSettings } from "./website-settings-client.js";
import { field, node } from "./workshop-ui.js";
import { flagField } from "./project-attention.js";

export function detailsGroup(title, role) {
  const body = node("section", "", "project-stack project-details-group"),
    heading = node("div", "", "project-details-group-heading");
  heading.append(node("h3", title));
  body.dataset.section = role;
  body.append(heading);
  return { body, heading };
}

export function detailValues(data) {
  return {
    shortSummary: data.shortSummary,
    description: data.description,
    tags: data.tags,
    intentVersion: data.intent?.id ?? null,
    record: {
      goal: data.intent?.goal || "",
      success: data.intent?.success || "",
      plan: data.intent?.plan || "",
    },
  };
}

export function appendDetailFields(
  fields,
  saved,
  {
    flagContext,
    forTest = false,
    original = saved,
    draft = structuredClone(original),
    onChange,
  } = {},
) {
  const intentChanged = () =>
    Object.keys(original.record).some(
      (key) => draft.record[key].trim() !== original.record[key],
    );
  const summary = detailsGroup("Description", "edit-summary-description"),
    intent = detailsGroup("Intent", "edit-summary-intent");
  const reason = field(
    "Reason for this change",
    draft.reason,
    (value) => (draft.reason = value),
    { type: "textarea" },
  );
  reason.classList.add("project-intent-reason");
  const reasonInput = reason.querySelector("textarea");
  reasonInput.rows = 2;
  reasonInput.maxLength = 5000;

  const changed = () =>
    draft.shortSummary !== original.shortSummary ||
    draft.description !== original.description ||
    JSON.stringify(draft.tags) !== JSON.stringify(original.tags) ||
    intentChanged();
  const syncDraft = () => {
    reason.hidden = !saved.intentVersion || !intentChanged();
    reasonInput.required = !reason.hidden;
    onChange?.(changed(), draft);
  };
  function input(target, key, label, max, rows) {
    const control = field(
      label,
      target[key],
      (value) => {
        target[key] = value;
        syncDraft();
      },
      { type: rows ? "textarea" : "text" },
    );
    control.lastElementChild.maxLength = max;
    if (rows) control.lastElementChild.rows = rows;
    if (!flagContext) return control;
    const caption = control.querySelector("label");
    const heading = node("div", "", "project-field-with-flag");
    caption.before(heading);
    heading.append(caption);
    flagField(flagContext, "summary-details", key, label, control, heading);
    return control;
  }
  summary.body.append(
    input(draft, "shortSummary", "Short description (40 characters max)", 40),
    input(draft, "description", "Description", 12000, 3),
  );
  const tags = node("fieldset", "", "ui-editor-group"),
    choices = node("div", "", "ui-choice-list");
  const tagLabel = node("legend", "Tags", "project-field-with-flag");
  if (flagContext)
    flagField(flagContext, "summary-details", "tags", "Tags", tags, tagLabel);
  tags.append(tagLabel, choices);
  for (const value of new Set([
    ...websiteSettings().tags,
    ...saved.tags,
    ...draft.tags,
  ])) {
    const label = node("label"),
      checkbox = node("input");
    checkbox.type = "checkbox";
    checkbox.checked = draft.tags.includes(value);
    checkbox.onchange = () => {
      draft.tags = checkbox.checked
        ? [...draft.tags, value]
        : draft.tags.filter((tag) => tag !== value);
      syncDraft();
    };
    label.append(checkbox, document.createTextNode(value));
    choices.append(label);
  }
  summary.body.append(tags);
  intent.body.append(
    input(draft.record, "goal", "Goal", 12000, 2),
    input(draft.record, "success", "Success criteria", 12000, 2),
  );
  if (forTest || original.record.plan || draft.record.plan) {
    const plan = input(draft.record, "plan", "Plan", 12000, 2);
    if (forTest) plan.querySelector("textarea").placeholder = "Test procedure";
    intent.body.append(plan);
  }
  intent.body.append(reason);
  fields.append(summary.body, intent.body);
  syncDraft();

  return {
    changed,
    collect: () => ({
      shortSummary: draft.shortSummary,
      description: draft.description,
      tags: draft.tags,
      ...(intentChanged()
        ? { record: { ...draft.record, reason: draft.reason || "" } }
        : {}),
    }),
  };
}
