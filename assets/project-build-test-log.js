import { projectPhotoUrl } from "./project-photo-urls.js";
import {
  attentionEntryControl,
  mountAttentionSummary,
  revealProjectAttention,
} from "./project-attention.js";
import { beginActivity } from "./activity-feedback.js";
import { editable, editRecord } from "./project-editors.js";
import { fileLink, recordVersionView } from "./project-information.js";
import {
  isItemLogEntry,
  logExperimentPrompts,
  projectRecordPrompts,
  testLimitationsLabel,
} from "./project-record-model.js";
import { unusedProjectDeleteControl } from "./project-unused-delete.js";
import { recordAttachments } from "./project-record-attachments.js";
import { normalizeOverview } from "./project-overview-model.js";
import { field, node } from "./workshop-ui.js";
import { attentionCheckbox } from "./attention-ui.js";

export function buildTestEntryDate(entry) {
  return new Date(
    entry.date ? entry.date + "T12:00:00" : entry.createdAt,
  ).toLocaleDateString();
}

function logEntries(ctx) {
  const state = ctx.client.state;
  const entries = ctx.itemId
    ? state.records
        .filter((record) => record.item_id === ctx.itemId && !record.step_id)
        .map((record) => ({
          ...record.fields,
          id: record.id,
          title: record.title,
          date: record.event_date,
          createdAt: record.created_at,
          significance: record.fields.text,
          fileIds: state.file_links
            .filter((link) => link.active && link.record_id === record.id)
            .map((link) => link.file_id),
          original: record,
        }))
    : normalizeOverview(state.project.overview || {}).milestones;
  return entries.sort(
    (a, b) =>
      Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
      (a.original?.sort_order ?? 0) - (b.original?.sort_order ?? 0),
  );
}

function hasExperiment(entry) {
  return Boolean(
    entry?.prototype ||
    Object.keys(logExperimentPrompts).some((key) => entry?.[key]),
  );
}

function editEntry(ctx, entry = null) {
  const today = new Date(),
    date = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-"),
    draft = {
      type: entry?.original?.type || "note",
      title: entry?.title || "",
      event_date: entry ? entry.date || null : date,
      fields: {
        category: "build-test",
        ...structuredClone(entry?.original?.fields || {}),
        text: entry?.significance || "",
        limitations: entry?.limitations || "",
        attention: entry?.attention || "",
        ...(entry?.attachments
          ? { attachments: structuredClone(entry.attachments) }
          : {}),
      },
      fileIds: [...(entry?.fileIds || [])],
    };
  let savedId;
  const editor = editable(
    {
      ...ctx,
      async refresh() {
        const result = await ctx.refresh();
        if (result !== false && savedId)
          revealProjectAttention(document, "build-test:" + savedId);
        return result;
      },
    },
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
    async (record, token) => {
      const result = ctx.itemId
        ? await ctx.client.write(
            ctx.projectId,
            entry
              ? "/records/" + entry.id
              : "/items/" + ctx.itemId + "/records",
            entry ? "PATCH" : "POST",
            { occurrenceId: ctx.occurrenceId, record },
            token,
          )
        : await ctx.client.write(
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
                limitations: record.fields.limitations,
                attention: record.fields.attention,
                ...Object.fromEntries(
                  Object.keys(logExperimentPrompts).map((key) => [
                    key,
                    record.fields[key] || "",
                  ]),
                ),
                fileIds: record.fileIds,
                attachments: record.fields.attachments || {},
              },
            },
            token,
          );
      savedId = result.recordId || entry?.id;
    },
  );
  const title = field("Title", draft.title, (value) => (draft.title = value), {
    required: true,
  });
  title.lastChild.maxLength = 180;
  const dateField = field(
    "Date",
    draft.event_date,
    (value) => (draft.event_date = value || null),
    { type: "date" },
  );
  const notes = field(
    "Notes",
    draft.fields.text,
    (value) => (draft.fields.text = value),
    { type: "textarea" },
  );
  notes.lastChild.maxLength = ctx.itemId ? 5000 : 12000;
  const limitations = field(
    testLimitationsLabel,
    draft.fields.limitations,
    (value) => (draft.fields.limitations = value),
    { type: "textarea" },
  );
  limitations.lastChild.maxLength = 5000;
  limitations.lastChild.rows = 2;
  const description = node("input", "", "field"),
    marked = attentionCheckbox(Boolean(entry?.attention), (value) => {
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
  const experiment = window.BSUI.section({
    title: "Prototype experiment",
    open: hasExperiment(entry),
  });
  for (const [key, label] of [
    ...(entry?.prototype ? [["prototype", "Prototype / attempt"]] : []),
    ...Object.entries(logExperimentPrompts),
  ]) {
    const input = field(
      label,
      draft.fields[key] ?? entry?.[key] ?? "",
      (value) => (draft.fields[key] = value),
      { type: key === "prototype" ? "text" : "textarea" },
    );
    input.lastElementChild.maxLength = 5000;
    if (key !== "prototype") input.lastElementChild.rows = 2;
    experiment.body.append(input);
  }
  for (const [key] of Object.entries(logExperimentPrompts)) {
    if (entry?.[key]) draft.fields[key] = entry[key];
  }
  editor.fields.append(
    title,
    dateField,
    notes,
    limitations,
    attentionRow,
    recordAttachments(ctx, draft, editor),
    experiment.root,
  );
}

function copyEntryControl(ctx, entry) {
  const title = ("Copy of " + entry.title)
    .slice(0, 180)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd();
  let revision;
  const copy = window.BSUI.button(
    "Copy",
    async () => {
      revision ??= ctx.client.state.project.revision;
      copy.disabled = true;
      const finish = beginActivity(copy, "Copying log entry…");
      try {
        const result = ctx.itemId
          ? await ctx.client.write(
              ctx.projectId,
              "/items/" + ctx.itemId + "/records",
              "POST",
              {
                occurrenceId: ctx.occurrenceId,
                parentRecordId: entry.original.parent_record_id,
                record: {
                  title,
                  type: entry.original.type,
                  event_date: entry.original.event_date,
                  fields: entry.original.fields,
                  fileIds: entry.fileIds,
                },
              },
              revision,
            )
          : await ctx.client.write(
              ctx.projectId,
              "/overview",
              "PATCH",
              { action: "milestone", record: { ...entry, title } },
              revision,
            );
        if ((await ctx.refresh()) === false)
          throw Error(
            "Copied, but the page could not refresh. Retry Copy to reload it.",
          );
        ctx.client.acknowledge(ctx.projectId);
        revealProjectAttention(document, "build-test:" + result.recordId);
      } catch (error) {
        if (error.status === 409) await ctx.refresh();
        ctx.notify(error.message);
      } finally {
        finish();
        copy.disabled = false;
      }
    },
    { variant: "quiet", small: true },
  );
  copy.setAttribute("aria-label", "Copy " + entry.title);
  if (ctx.itemId) copy.dataset.pageEdit = "";
  return copy;
}

function appendAttachments(ctx, entry, body) {
  const files = node("div", "", "project-log-files"),
    names = new Map(
      Object.values(entry.attachments || {})
        .flat()
        .map(({ id, name }) => [id, name]),
    ),
    photos = [];
  for (const id of entry.fileIds || []) {
    const file = ctx.client.state.files.find((row) => row.id === id);
    if (!file) {
      files.append(node("span", "Unavailable attachment " + id));
      continue;
    }
    const link = fileLink(ctx, file),
      name = names.get(id) || file.name;
    link.textContent = name;
    if (file.content_type.startsWith("image/")) {
      const photo = node("img");
      const src = projectPhotoUrl(ctx.projectId, id);
      photo.alt = name;
      photo.loading = "lazy";
      photo.src = src + "&size=thumb";
      const attachment = node("div");
      photo.tabIndex = 0;
      photo.title = "Double-click for full size";
      photo.onkeydown = (event) => {
        if (event.key === "Enter") window.BSPhotoViewer.open(photo);
      };
      attachment.append(photo, link);
      files.append(attachment);
      photos.push({ id, src, name });
    } else files.append(link);
  }
  if (files.children.length) body.append(files);
  return photos;
}

export function buildTestLogSection(ctx, draftFromLog) {
  const entries = logEntries(ctx),
    section = window.BSUI.section({
      title: "Build & test log",
      role: ctx.itemId ? "item-build-test-log" : "project-build-test-log",
    }),
    add = window.BSUI.button("Add log entry", () => editEntry(ctx), {
      small: true,
    });
  add.dataset.pageEdit = "";
  mountAttentionSummary(ctx, section, { logsOnly: true });
  window.BSUI.sectionActions(section.body, { primary: add }).dataset.pageEdit =
    "";
  section.body.classList.add("ui-stack");
  if (!entries.length)
    section.body.append(node("p", "No build or test entries yet.", "muted"));
  for (const entry of entries) {
    const legacy = entry.original && !isItemLogEntry(entry.original),
      row = node("details", "", "project-log-entry"),
      header = node("summary", "", "project-log-entry-heading"),
      title = node("h3", entry.title),
      date = node("time", buildTestEntryDate(entry), "muted"),
      body = node("div", "", "ui-information-panel__body"),
      actions = node("div", "", "actions"),
      edit = window.BSUI.button(
        legacy ? "Edit original record" : "Edit",
        () =>
          legacy
            ? editRecord(ctx, { record: entry.original })
            : editEntry(ctx, entry),
        { variant: "quiet", small: true },
      );
    edit.setAttribute("aria-label", "Edit " + entry.title);
    if (ctx.itemId) edit.dataset.pageEdit = "";
    row.dataset.attentionTarget = "build-test:" + entry.id;
    if (ctx.itemId) row.dataset.recordId = entry.id;
    row.tabIndex = -1;
    const caption = node("div", "", "project-log-entry-caption");
    caption.append(title);
    if (!legacy)
      caption.append(
        attentionEntryControl(ctx, {
          title: entry.title,
          note: entry.attention || "",
          target: row.dataset.attentionTarget,
          save: (note, revision) =>
            ctx.itemId
              ? ctx.client.write(
                  ctx.projectId,
                  "/records/" + entry.id,
                  "PATCH",
                  {
                    record: {
                      title: entry.original.title,
                      type: entry.original.type,
                      event_date: entry.original.event_date,
                      fields: { ...entry.original.fields, attention: note },
                      fileIds: entry.fileIds,
                    },
                  },
                  revision,
                )
              : ctx.client.write(
                  ctx.projectId,
                  "/overview",
                  "PATCH",
                  {
                    action: "milestone",
                    id: entry.id,
                    record: { attention: note, fileIds: entry.fileIds },
                  },
                  revision,
                ),
        }),
      );
    date.dateTime = entry.date || entry.createdAt;
    header.append(caption, date);

    if (legacy) {
      const view = recordVersionView(
        ctx,
        { ...entry.original, fileIds: entry.fileIds },
        "Original record",
        ctx.client.state.files,
      );
      delete view.dataset.recordId;
      body.append(view);
    } else {
      const details = [
        ["Notes", entry.significance],
        [testLimitationsLabel, entry.limitations],
        ["Result", entry.result],
        ["Prototype / attempt", entry.prototype],
        ...Object.entries(logExperimentPrompts).map(([key, label]) => [
          label,
          entry[key],
        ]),
        ["Needs attention", entry.attention],
      ];
      if (entry.original) {
        for (const [key, label] of Object.entries(
          projectRecordPrompts(entry.original),
        )) {
          if (
            [
              "text",
              "limitations",
              "prototype",
              ...Object.keys(logExperimentPrompts),
            ].includes(key)
          )
            continue;
          details.push([label, entry.original.fields[key]]);
        }
      }
      for (const [label, value] of details)
        if (value) body.append(window.BSUI.fieldRow(label, value).root);
      const photos = appendAttachments(ctx, entry, body);
      if (draftFromLog && hasExperiment(entry)) {
        const draft = window.BSUI.button(
          "Draft assembly instruction",
          () => draftFromLog({ ...entry, photos }),
          { variant: "quiet", small: true },
        );
        draft.dataset.pageEdit = "";
        actions.append(draft);
      }
      if (entry.original?.fields.category === "development") {
        const remove = unusedProjectDeleteControl(ctx, {
          path: "/records/" + entry.id,
          title: entry.title,
          label: "Delete development entry",
          entry: true,
        });
        remove.dataset.pageEdit = "";
        actions.append(remove);
      }
    }
    actions.prepend(edit, copyEntryControl(ctx, entry));
    body.append(actions);
    row.append(header, body);
    section.body.append(row);
  }
  return section.root;
}
