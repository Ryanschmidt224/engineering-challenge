import { projectPhotoUrl } from "./project-photo-urls.js";
import {
  appendDetailFields,
  detailValues,
  detailsGroup,
} from "./project-details-fields.js";
import { node, field, actions } from "./workshop-ui.js";
import { normalizeOverview } from "./project-overview-model.js";
import { editable, confirmAction } from "./project-editors.js";
import { recordAttachments } from "./project-record-attachments.js";
import { fileLink } from "./project-information.js";
import {
  flagField,
  markFieldTarget,
  mountAttentionSummary,
} from "./project-attention.js";
const openDetails = new Set();
const detailDrafts = new WeakMap();
const button = (...args) => window.BSUI.button(...args);
const write = (ctx, data, token) =>
  ctx.client.write(ctx.projectId, "/overview", "PATCH", data, token);
const view = (title, rows) => {
  const p = window.BSUI.informationPanel(title);
  for (const [label, value] of rows)
    if (value) p.body.append(window.BSUI.fieldRow(label, value).root);
  return p.root;
};
function editor(ctx, title, label, data, fields) {
  const draft = structuredClone(data),
    e = editable(
      ctx,
      title,
      label,
      () => draft,
      (v, t) => write(ctx, v, t),
    );
  for (const [key, caption, max, type = "textarea"] of fields) {
    const row = field(
      caption,
      draft.record ? draft.record[key] : draft[key],
      (value) => {
        if (draft.record) draft.record[key] = value;
        else draft[key] = value;
      },
      { type },
    );
    row.querySelector("input,textarea").maxLength = max;
    e.fields.append(row);
  }
  return { draft, e };
}
function detailsEditor(ctx, data) {
  let drafts = detailDrafts.get(ctx.client);
  if (!drafts) {
    drafts = new Map();
    detailDrafts.set(ctx.client, drafts);
  }
  const saved = detailValues(data);
  const pending = drafts.get(ctx.projectId);
  const original = pending?.original || saved;
  const mount = node("div", "", "project-details-editor");
  mount.dataset.pageEdit = "";
  const editor = editable(
    ctx,
    "",
    "Save project details",
    () => ({ action: "details", ...details.collect() }),
    async (value, token) => {
      await write(ctx, value, token);
      drafts.delete(ctx.projectId);
    },
    {
      mount,
      initialRevision:
        pending && JSON.stringify(original) !== JSON.stringify(saved)
          ? pending.revision
          : ctx.client.state.project.revision,
      onCancel: () => {
        drafts.delete(ctx.projectId);
        return ctx.refresh();
      },
    },
  );
  const details = appendDetailFields(editor.fields, saved, {
    flagContext: ctx,
    forTest: !!data.developmentTest,
    original,
    draft: pending?.draft,
    onChange(changed, draft) {
      mount.toggleAttribute("data-unsaved-page-edit", changed);
      if (changed)
        drafts.set(ctx.projectId, {
          draft,
          original,
          revision: editor.revision,
        });
      else drafts.delete(ctx.projectId);
    },
  });
  return mount;
}

export function projectDetailsSection(ctx) {
  const data = normalizeOverview(ctx.client.state.project.overview || {}),
    details = window.BSUI.section({
      title: "Project details",
      role: "summary-details",
    }),
    summary = detailsGroup("Description", "summary-description"),
    intent = detailsGroup("Intent", "summary-intent"),
    notes = detailsGroup("Notes", "summary-notes");
  mountAttentionSummary(ctx, details);
  const mark = (key, element) => {
    markFieldTarget(ctx, "summary-details", key, element);
    return element;
  };
  details.root.dataset.openInPageEdit = "";
  details.root.open = openDetails.has(ctx.projectId);
  details.root.addEventListener("toggle", () => {
    if (!details.root.isConnected) return;
    if (details.root.open) openDetails.add(ctx.projectId);
    else openDetails.delete(ctx.projectId);
  });
  if (data.shortSummary)
    summary.body.append(
      node("strong", "Short description"),
      mark(
        "shortSummary",
        node("p", data.shortSummary, "project-summary-short"),
      ),
    );
  if (data.description)
    summary.body.append(
      mark(
        "description",
        node(
          "p",
          data.description,
          "project-instruction-text project-summary-description",
        ),
      ),
    );
  if (data.tags.length) {
    const tags = node("div", "", "ui-actions");
    for (const tag of data.tags) tags.append(node("span", tag, "ui-chip"));
    summary.body.append(mark("tags", tags));
  }
  if (!data.shortSummary && !data.description)
    summary.body.append(node("p", "No description recorded.", "muted"));
  if (data.intent) {
    const fields = node("div", "", "project-intent-fields");
    for (const [label, value, key] of [
      ["Goal", data.intent.goal, "goal"],
      ["Success criteria", data.intent.success, "success"],
      ["Plan", data.intent.plan, "plan"],
      ["Reason for change", data.intent.reason, "reason"],
    ]) {
      if (value)
        fields.append(mark(key, window.BSUI.fieldRow(label, value).root));
    }
    intent.body.append(
      fields,
      node(
        "small",
        "Recorded " + new Date(data.intent.createdAt).toLocaleString(),
        "muted",
      ),
    );
    if (data.intent.preExistingMilestones)
      intent.body.append(
        node(
          "small",
          "Recorded after " +
            data.intent.preExistingMilestones +
            " build and test log entries.",
          "muted",
        ),
      );
  } else intent.body.append(node("p", "No intent recorded.", "muted"));
  if (
    data.intentVersions.length > 1 ||
    data.intentVersions.some((version) => version.plan)
  ) {
    const versions = window.BSUI.section({
      title: "Intent versions",
      role: "intent-versions",
      count: data.intentVersions.length,
    });
    for (const [i, v] of data.intentVersions.entries())
      versions.body.append(
        view("Version " + (i + 1), [
          ["Goal", v.goal],
          ["Success", v.success],
          ["Plan", v.plan],
          ["Reason", v.reason || "Initial record"],
          ["Recorded", new Date(v.createdAt).toLocaleString()],
        ]),
      );
    intent.body.append(versions.root);
  }
  const editNote = (note = null) => {
    const { draft, e } = editor(
      ctx,
      note ? "Edit note" : "Add note",
      "Save note",
      {
        action: "note",
        ...(note ? { id: note.id } : {}),
        record: {
          title: note?.title || "",
          body: note?.body || "",
          fileIds: [...(note?.fileIds || [])],
        },
      },
      [
        ["title", "Title (optional)", 180, "text"],
        ["body", "Note", 12000],
      ],
    );
    const attachments = {
      type: "note",
      fields: { body: draft.record.body },
      fileIds: draft.record.fileIds,
    };
    e.fields.append(recordAttachments(ctx, attachments, e));
    const collect = e.form.onsubmit;
    e.form.onsubmit = (event) => {
      draft.record.fileIds = attachments.fileIds;
      return collect(event);
    };
  };
  const addNote = button("Add entry", () => editNote(), {
    variant: "quiet",
    small: true,
  });
  addNote.dataset.pageEdit = "";
  notes.heading.append(addNote);
  if (!data.notes.length)
    notes.body.append(node("p", "No notes yet.", "muted"));
  for (const n of data.notes) {
    const p = window.BSUI.informationPanel(n.title || "Note");
    p.heading.classList.add("project-field-with-flag");
    flagField(
      ctx,
      "summary-details",
      "note:" + n.id,
      n.title || "Note",
      p.root,
      p.heading,
    );
    p.body.append(
      node("p", n.body, "project-instruction-text"),
      node("small", new Date(n.createdAt).toLocaleString(), "muted"),
    );
    for (const id of n.fileIds) {
      const f = ctx.client.state.files.find((f) => f.id === id);
      if (f) {
        p.body.append(fileLink(ctx, f));
        if (/^image\/(png|jpeg|webp|gif|avif)$/.test(f.content_type)) {
          const image = node("img", "", "project-summary-photo");
          image.src = projectPhotoUrl(ctx.projectId, f.id, "preview");
          image.alt = f.name;
          image.loading = "lazy";
          p.body.append(image);
        }
      }
    }
    const noteActions = actions(
      button("Edit entry", () => editNote(n)),
      button(
        "Delete entry",
        () =>
          confirmAction(
            ctx,
            "Delete note",
            "Delete this note? Uploaded files remain available in the project backup.",
            "Delete note",
            (token) => write(ctx, { action: "remove-note", id: n.id }, token),
          ),
        { variant: "quiet" },
      ),
    );
    noteActions.dataset.pageEdit = "";
    p.body.append(noteActions);
    notes.body.append(p.root);
  }
  details.body.classList.add("project-stack");
  const reading = node("div", "", "project-stack project-details-reading");
  reading.append(summary.body, intent.body);
  details.body.append(reading, detailsEditor(ctx, data), notes.body);
  return details.root;
}
