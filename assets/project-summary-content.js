import { websiteSettings } from "./website-settings-client.js";
import { node, field, actions } from "./workshop-ui.js";
import { normalizeOverview } from "./project-overview-model.js";
import { editable, confirmAction } from "./project-editors.js";
import { recordAttachments } from "./project-record-attachments.js";
import { fileLink } from "./project-information.js";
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
function detailsGroup(title, role) {
  const body = node("section", "", "project-stack project-details-group"),
    heading = node("div", "", "project-details-group-heading");
  heading.append(node("h3", title));
  body.dataset.section = role;
  body.append(heading);
  return { body, heading };
}
export function projectDetailsSection(ctx) {
  const data = normalizeOverview(ctx.client.state.project.overview || {}),
    details = window.BSUI.section({
      title: "Project details",
      role: "summary-details",
    }),
    summary = detailsGroup("Description", "summary-description"),
    intent = detailsGroup("Intent & milestones", "summary-milestones"),
    notes = detailsGroup("Notes", "summary-notes");
  const editDescription = () => {
    const { draft, e } = editor(
      ctx,
      "Edit project description",
      "Save description",
      {
        action: "summary",
        shortSummary: data.shortSummary,
        description: data.description,
        tags: data.tags,
      },
      [
        ["shortSummary", "Short description (40 characters max)", 40, "text"],
        ["description", "Description", 12000],
      ],
    );
    const tags = node("fieldset"),
      legend = node("legend", "Tags"),
      choices = node("div", "", "ui-choice-list");
    tags.append(legend, choices);
    for (const value of new Set([...websiteSettings().tags, ...data.tags])) {
      const label = node("label"),
        input = node("input");
      input.type = "checkbox";
      input.checked = data.tags.includes(value);
      input.onchange = () => {
        draft.tags = input.checked
          ? [...draft.tags, value]
          : draft.tags.filter((tag) => tag !== value);
      };
      label.append(input, document.createTextNode(value));
      choices.append(label);
    }
    e.fields.append(
      tags,
      node("p", "Manage available choices in Website settings.", "muted"),
    );
  };
  summary.heading.append(
    button("Edit description", editDescription, {
      variant: "quiet",
      small: true,
    }),
  );
  if (data.shortSummary)
    summary.body.append(
      node("strong", "Short description (40 characters max)"),
      node("p", data.shortSummary, "project-summary-short"),
    );
  if (data.description)
    summary.body.append(
      node(
        "p",
        data.description,
        "project-instruction-text project-summary-description",
      ),
    );
  if (data.tags.length) {
    const tags = node("div", "", "ui-actions");
    for (const tag of data.tags) tags.append(node("span", tag, "ui-chip"));
    summary.body.append(tags);
  }
  if (!data.shortSummary && !data.description)
    summary.body.append(
      node(
        "p",
        "Describe the project in a short summary and a longer explanation.",
        "muted",
      ),
    );
  const addIntent = () => {
    const { draft, e } = editor(
      ctx,
      data.intent ? "Edit original intent" : "Record original intent",
      data.intent ? "Save intent changes" : "Record original intent",
      {
        action: "intent",
        record: {
          goal: data.intent?.goal || "",
          success: data.intent?.success || "",
          plan: data.intent?.plan || "",
          reason: "",
        },
      },
      [
        ["goal", "What am I trying to accomplish?", 12000],
        ["success", "What would success look like?", 12000],
      ],
    );
    e.fields.prepend(
      node("p", "Every saved version is kept. Editing requires a reason."),
    );
    if (data.intent) {
      const reason = field(
        "Reason for this change",
        "",
        (v) => (draft.record.reason = v),
        { type: "textarea", required: true },
      );
      reason.querySelector("textarea").maxLength = 5000;
      e.fields.append(reason);
    }
  };
  intent.heading.append(
    actions(
      ...(data.intent
        ? [
            button("Edit original intent", addIntent, {
              variant: "quiet",
              small: true,
            }),
          ]
        : []),
      button(
        "Add milestone",
        () =>
          editor(
            ctx,
            "Add milestone",
            "Save milestone",
            {
              action: "milestone",
              record: { title: "", significance: "", result: "" },
            },
            [
              ["title", "What happened?", 180, "text"],
              ["significance", "Why is this significant?", 12000],
              ["result", "What changed in your understanding or plan?", 12000],
            ],
          ),
        { small: true },
      ),
    ),
  );
  if (!data.intent)
    intent.body.append(actions(button("Record original intent", addIntent)));
  intent.body.append(
    node(
      "p",
      "What did you set out to achieve, and which discoveries or decisions were significant? Nothing is recorded automatically.",
      "muted",
    ),
  );
  if (data.intent)
    intent.body.append(
      view("Original intent", [
        ["What am I trying to accomplish?", data.intent.goal],
        ["What would success look like?", data.intent.success],
        ["Reason for change", data.intent.reason],
        ["Recorded", new Date(data.intent.createdAt).toLocaleString()],
        ...(data.intent.preExistingMilestones
          ? [
              [
                "Context",
                "Recorded after " +
                  data.intent.preExistingMilestones +
                  " milestones.",
              ],
            ]
          : []),
      ]),
    );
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
  intent.body.append(node("h4", "Milestones"));
  if (!data.milestones.length)
    intent.body.append(
      node(
        "p",
        "No milestones recorded yet. Add only significant results or decisions.",
        "muted",
      ),
    );
  for (const m of data.milestones)
    intent.body.append(
      view(m.title, [
        ["Why is this significant?", m.significance],
        ["Result", m.result],
        ["Recorded", new Date(m.createdAt).toLocaleString()],
      ]),
    );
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
  notes.heading.append(
    button("Add entry", () => editNote(), { variant: "quiet", small: true }),
  );
  for (const n of data.notes) {
    const p = window.BSUI.informationPanel(n.title || "Note");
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
          image.src =
            "/api/project-engine/projects/" +
            ctx.projectId +
            "/files/" +
            f.id +
            "?inline=1";
          image.alt = f.name;
          image.loading = "lazy";
          p.body.append(image);
        }
      }
    }
    p.body.append(
      actions(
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
      ),
    );
    notes.body.append(p.root);
  }
  details.body.classList.add("project-stack");
  details.body.append(summary.body, intent.body, notes.body);
  return details.root;
}
