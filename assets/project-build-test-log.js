import { editable } from "./project-editors.js";
import { normalizeOverview } from "./project-overview-model.js";
import { field, node } from "./workshop-ui.js";

export function buildTestEntryDate(entry) {
  return new Date(
    entry.date ? entry.date + "T12:00:00" : entry.createdAt,
  ).toLocaleDateString();
}

function addEntry(ctx) {
  const today = new Date(),
    draft = {
      date: [
        today.getFullYear(),
        String(today.getMonth() + 1).padStart(2, "0"),
        String(today.getDate()).padStart(2, "0"),
      ].join("-"),
      title: "",
      significance: "",
    },
    editor = editable(
      ctx,
      "Add build or test entry",
      "Save entry",
      () => draft,
      (entry, token) =>
        ctx.itemId
          ? ctx.client.write(
              ctx.projectId,
              "/items/" + ctx.itemId + "/records",
              "POST",
              {
                occurrenceId: ctx.occurrenceId,
                record: {
                  type: "note",
                  title: entry.title,
                  event_date: entry.date,
                  fields: { category: "build-test", text: entry.significance },
                },
              },
              token,
            )
          : ctx.client.write(
              ctx.projectId,
              "/overview",
              "PATCH",
              { action: "milestone", record: entry },
              token,
            ),
    );
  for (const [key, label, type, max] of [
    ["date", "Date", "date"],
    ["title", "What happened?", "text", 180],
    ["significance", "Why it mattered (optional)", "textarea", 5000],
  ]) {
    const row = field(label, draft[key], (value) => (draft[key] = value), {
      type,
      required: key !== "significance",
    });
    if (max) row.lastChild.maxLength = max;
    editor.fields.append(row);
  }
}

export function buildTestLogSection(ctx) {
  const state = ctx.client.state,
    entries = ctx.itemId
      ? state.records
          .filter(
            (record) =>
              record.item_id === ctx.itemId &&
              !record.step_id &&
              record.fields.category === "build-test",
          )
          .map((record) => ({
            title: record.title,
            date: record.event_date,
            createdAt: record.created_at,
            significance: record.fields.text,
          }))
      : normalizeOverview(state.project.overview || {}).milestones,
    section = window.BSUI.section({
      title: "Build & test log",
      role: ctx.itemId ? "item-build-test-log" : "project-build-test-log",
    }),
    add = window.BSUI.button("Add log entry", () => addEntry(ctx), {
      small: true,
    });
  if (ctx.itemId) add.dataset.pageEdit = "";
  add.addEventListener("click", (event) => event.stopPropagation());
  section.aside.append(add);
  if (!entries.length)
    section.body.append(node("p", "No build or test entries yet.", "muted"));
  for (const entry of entries) {
    const panel = window.BSUI.informationPanel(entry.title);
    for (const [label, value] of [
      ["Date", buildTestEntryDate(entry)],
      ["Why it mattered", entry.significance],
      ["Result", entry.result],
    ])
      if (value) panel.body.append(window.BSUI.fieldRow(label, value).root);
    section.body.append(panel.root);
  }
  return section.root;
}
