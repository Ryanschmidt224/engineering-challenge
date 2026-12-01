import { node } from "../workshop-ui.js";
import {
  action,
  compactTime,
  dateText,
  edit,
  field,
  labeled,
} from "./controls.js";
import { MAX_BUILDS } from "./model.js";

export function renderBuilds(root, draft, refresh) {
  for (const build of [...draft.plan.builds].reverse()) {
    const row = node("details", "", "mfg-build");
    const known = build.entries.filter((entry) => entry.minutes !== null);
    const labor = known.length
      ? compactTime(known.reduce((sum, entry) => sum + entry.minutes, 0))
      : "—";
    row.append(
      node(
        "summary",
        dateText(build.date) +
          " · " +
          build.good +
          " good · " +
          labor +
          " actual labor",
      ),
    );
    const details = node("div", "", "mfg-build-details");
    for (const entry of build.entries) {
      const line = node("div", "", "mfg-build-time");
      line.append(
        node("span", entry.title),
        node("span", compactTime(entry.minutes)),
      );
      details.append(line);
    }
    if (build.notes) details.append(node("div", build.notes, "mfg-note-text"));
    details.append(
      action("Edit production record", () =>
        details.replaceChildren(buildEditor(draft, refresh, build)),
      ),
    );
    row.append(details);
    root.append(row);
  }
  if (!draft.plan.builds.length)
    root.append(node("p", "No production records yet.", "mfg-secondary"));
  if (draft.plan.builds.length < MAX_BUILDS) {
    const add = action("Add production record", () =>
      add.replaceWith(buildEditor(draft, refresh)),
    );
    root.append(add);
  }
}
function buildEditor(draft, refresh, existing) {
  const editor = edit(node("form", "", "mfg-build-editor"));
  const localDate = new Date();
  localDate.setMinutes(localDate.getMinutes() - localDate.getTimezoneOffset());
  const date = field(
    "Build date",
    existing?.date ?? localDate.toISOString().slice(0, 10),
    null,
    { kind: "date", required: true },
  );
  const good = field("Good parts", existing?.good, null, {
    kind: "whole",
    required: true,
  });
  const notes = field("Build notes", existing?.notes, null, {
    kind: "textarea",
    max: 2000,
  });
  const entries =
    existing?.entries ??
    draft.plan.operations
      .filter((op) => op.title && op.source === "in-house")
      .map((op) => ({ id: op.id, title: op.title, minutes: null }));
  editor.append(labeled("Build date", date), labeled("Good parts", good));
  const times = entries.map((entry) => {
    const input = field(
      entry.title + " actual labor minutes",
      entry.minutes,
      null,
      { kind: "number" },
    );
    editor.append(labeled(entry.title + " · actual labor min", input));
    return input;
  });
  if (entries.length)
    editor.append(
      node(
        "p",
        "Enter total operator minutes for the batch, including setup.",
        "mfg-secondary",
      ),
    );
  editor.append(labeled("Build notes", notes));
  const save = action("Save production record");
  save.type = "submit";
  const buttons = node("div", "", "mfg-row-actions");
  buttons.append(save, action("Cancel", refresh));
  editor.append(buttons);
  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    const record = {
      id: existing?.id ?? crypto.randomUUID(),
      date: date.value,
      good: good.valueAsNumber,
      notes: notes.value.trim(),
      entries: entries.map((entry, index) => ({
        ...entry,
        minutes: times[index].value === "" ? null : times[index].valueAsNumber,
      })),
    };
    if (existing)
      draft.plan.builds[draft.plan.builds.indexOf(existing)] = record;
    else draft.plan.builds.push(record);
    draft.save();
    refresh();
  });
  return editor;
}
