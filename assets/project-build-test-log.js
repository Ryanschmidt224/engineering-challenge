import { editable } from "./project-editors.js";
import { fileLink } from "./project-information.js";
import { recordAttachments } from "./project-record-attachments.js";
import { normalizeOverview } from "./project-overview-model.js";
import { checkbox, field, node } from "./workshop-ui.js";

export function buildTestEntryDate(entry) {
  return new Date(
    entry.date ? entry.date + "T12:00:00" : entry.createdAt,
  ).toLocaleDateString();
}

export function itemBuildTestEntries(state) {
  return state.records.filter(
    (record) => !record.step_id && record.fields.category === "build-test",
  );
}

function logEntries(ctx) {
  const state = ctx.client.state;
  if (!ctx.itemId)
    return normalizeOverview(state.project.overview || {}).milestones;
  return itemBuildTestEntries(state)
    .filter((record) => record.item_id === ctx.itemId)
    .map((record) => ({
      id: record.id,
      title: record.title,
      date: record.event_date,
      createdAt: record.created_at,
      significance: record.fields.text,
      attention: record.fields.attention,
      attachments: record.fields.attachments,
      fileIds: state.file_links
        .filter((link) => link.active && link.record_id === record.id)
        .map((link) => link.file_id),
    }));
}

function editEntry(ctx, entry = null) {
  const today = new Date(),
    date = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-"),
    draft = {
      type: "note",
      title: entry?.title || "",
      event_date: entry ? entry.date || null : date,
      fields: {
        category: "build-test",
        text: entry?.significance || "",
        attention: entry?.attention || "",
        ...(entry?.attachments
          ? { attachments: structuredClone(entry.attachments) }
          : {}),
      },
      fileIds: [...(entry?.fileIds || [])],
    };
  const editor = editable(
    ctx,
    entry ? "Edit build or test entry" : "Add build or test entry",
    "Save entry",
    () => {
      if (
        marked.querySelector("input").checked &&
        !draft.fields.attention.trim()
      )
        throw Error("Describe what needs attention.");
      return {
        ...draft,
        fields: {
          ...draft.fields,
          attention: marked.querySelector("input").checked
            ? draft.fields.attention
            : "",
        },
      };
    },
    (record, token) =>
      ctx.itemId
        ? ctx.client.write(
            ctx.projectId,
            entry
              ? "/records/" + entry.id
              : "/items/" + ctx.itemId + "/records",
            entry ? "PATCH" : "POST",
            { occurrenceId: ctx.occurrenceId, record },
            token,
          )
        : ctx.client.write(
            ctx.projectId,
            "/overview",
            "PATCH",
            {
              action: "milestone",
              ...(entry ? { id: entry.id } : {}),
              record: {
                title: record.title,
                date: record.event_date,
                significance: record.fields.text,
                attention: record.fields.attention,
                fileIds: record.fileIds,
                attachments: record.fields.attachments || {},
              },
            },
            token,
          ),
  );
  const title = field("Title", draft.title, (value) => (draft.title = value), {
    required: true,
  });
  title.lastChild.maxLength = 180;
  const notes = field(
    "Notes",
    draft.fields.text,
    (value) => (draft.fields.text = value),
    { type: "textarea" },
  );
  notes.lastChild.maxLength = ctx.itemId ? 5000 : 12000;
  const description = node("input", "", "field"),
    marked = checkbox("Needs attention", Boolean(entry?.attention), (value) => {
      updateAttention(value);
      if (value) description.focus();
    }),
    attentionRow = node("div", "", "project-log-attention");
  function updateAttention(value) {
    description.disabled = !value;
    description.required = value;
  }
  description.value = draft.fields.attention;
  description.maxLength = 500;
  description.placeholder = "What needs attention?";
  description.id = "build-test-attention-description";
  description.setAttribute("aria-label", "Needs attention description");
  description.addEventListener(
    "input",
    () => (draft.fields.attention = description.value),
  );
  marked.querySelector("input").setAttribute("aria-controls", description.id);
  updateAttention(Boolean(entry?.attention));
  attentionRow.append(marked, description);
  editor.fields.append(
    title,
    notes,
    attentionRow,
    recordAttachments(ctx, draft, editor),
  );
}

function appendAttachments(ctx, entry, body) {
  const state = ctx.client.state,
    files = node("div", "", "project-log-files"),
    names = new Map(
      (entry.attachments?.support || []).map(({ id, name }) => [id, name]),
    );
  for (const id of entry.fileIds || []) {
    const file = state.files.find((row) => row.id === id);
    if (!file) continue;
    const link = fileLink(ctx, file),
      name = names.get(id) || file.name;
    link.textContent = name;
    if (/^image\/(jpeg|png|webp|gif|avif)$/.test(file.content_type)) {
      const photo = node("img");
      photo.src = link.href + "?inline=1";
      photo.alt = name;
      photo.loading = "lazy";
      link.prepend(photo);
    }
    files.append(link);
  }
  if (files.children.length) body.append(files);
}

export function buildTestLogSection(ctx) {
  const entries = logEntries(ctx),
    section = window.BSUI.section({
      title: "Build & test log",
      role: ctx.itemId ? "item-build-test-log" : "project-build-test-log",
    }),
    add = window.BSUI.button("Add log entry", () => editEntry(ctx), {
      small: true,
    });
  if (ctx.itemId) add.dataset.pageEdit = "";
  add.addEventListener("click", (event) => event.stopPropagation());
  section.aside.append(add);
  section.body.classList.add("ui-stack");
  if (!entries.length)
    section.body.append(node("p", "No build or test entries yet.", "muted"));
  for (const entry of entries) {
    const panel = window.BSUI.informationPanel(entry.title),
      edit = window.BSUI.button("Edit", () => editEntry(ctx, entry), {
        variant: "quiet",
        small: true,
      });
    edit.setAttribute("aria-label", "Edit " + entry.title);
    if (ctx.itemId) edit.dataset.pageEdit = "";
    const heading = node(
      "div",
      "",
      "ui-information-panel__title project-log-entry-heading",
    );
    panel.heading.replaceWith(heading);
    panel.heading.classList.remove("ui-information-panel__title");
    heading.append(panel.heading, edit);
    panel.root.dataset.attentionTarget = "build-test:" + entry.id;
    if (ctx.itemId) panel.root.dataset.recordId = entry.id;
    panel.root.tabIndex = -1;
    for (const [label, value] of [
      ["Date", buildTestEntryDate(entry)],
      ["Notes", entry.significance],
      ["Result", entry.result],
      ["Needs attention", entry.attention],
    ])
      if (value) panel.body.append(window.BSUI.fieldRow(label, value).root);
    appendAttachments(ctx, entry, panel.body);
    section.body.append(panel.root);
  }
  return section.root;
}
