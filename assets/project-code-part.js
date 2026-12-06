import { beginActivity } from "./activity-feedback.js";
import { buildFor, detailsFor, editable } from "./project-editors.js";
import { fileLink } from "./project-information.js";
import {
  codeSetupFields,
  codeSourceRoles,
  maxCodeSources,
  normalizeCodeDetails,
} from "./project-code-model.js";
import { projectStatusChoices } from "./project-item-model.js";
import { readControl } from "./part-page-mode.js";
import { systemLabel } from "./system-labels.js";
import { field, node } from "./workshop-ui.js";

const button = (...args) => window.BSUI.button(...args);
const writeDetails = (ctx, item, data, revision) =>
  ctx.client.write(
    ctx.projectId,
    "/items/" + item.id,
    "PATCH",
    {
      ...data,
      occurrenceId: ctx.occurrenceId,
    },
    revision,
  );
function currentDetails(ctx, item) {
  const current = ctx.client.state.items.find((row) => row.id === item.id);
  if (current?.kind !== "code")
    throw Error("This item is no longer a Code part.");
  return detailsFor(current);
}

function setupEditor(ctx, item, occurrence, mount) {
  const draft = {
    name: item.name,
    purpose: item.fields.purpose || "",
    status: occurrence.build_status,
    code: { ...item.fields.code },
  };
  const editor = editable(
    ctx,
    "",
    "Save code details",
    () => {
      const details = currentDetails(ctx, item);
      details.name = draft.name;
      if (details.fields.name_linked) details.short_name = draft.name;
      details.fields.purpose = draft.purpose;
      details.fields.code = {
        ...details.fields.code,
        ...Object.fromEntries(
          codeSetupFields.map(([key]) => [key, draft.code[key] || ""]),
        ),
      };
      const current = ctx.client.state.occurrences.find(
        (row) => row.id === occurrence.id,
      );
      return {
        details,
        build: { ...buildFor(current), build_status: draft.status },
      };
    },
    (data, revision) => writeDetails(ctx, item, data, revision),
    {
      mount,
      onCancel: () => ctx.refresh(),
    },
  );
  const name = field("Name", draft.name, (value) => (draft.name = value), {
    required: true,
  });
  name.lastElementChild.maxLength = item.fields.name_linked ? 20 : 180;
  const purpose = field(
    "Purpose",
    draft.purpose,
    (value) => (draft.purpose = value),
    { type: "textarea" },
  );
  purpose.lastElementChild.maxLength = 5000;
  purpose.lastElementChild.rows = 2;
  editor.fields.append(
    name,
    purpose,
    field("Status", draft.status, (value) => (draft.status = value), {
      options: projectStatusChoices,
    }),
  );
  for (const [key, label, max] of codeSetupFields) {
    const row = field(
      label,
      draft.code[key],
      (value) => (draft.code[key] = value),
      { type: key === "run" ? "textarea" : "text" },
    );
    row.lastElementChild.maxLength = max;
    if (key === "run") row.lastElementChild.rows = 3;
    editor.fields.append(row);
  }
}

function addSource(ctx, item) {
  const draft = { name: "", url: "", role: codeSourceRoles[0] },
    input = node("input"),
    fileLabel = node("label", "", "field-row"),
    caption = node("span", "File");
  input.type = "file";
  input.setAttribute("aria-label", "File");
  fileLabel.append(caption, input);
  let upload;
  const editor = editable(
    ctx,
    "Add file or link",
    "Add source",
    () => {
      const file = input.files[0];
      if (Boolean(file) === Boolean(draft.url.trim()))
        throw Error("Choose one file or enter one link.");
      if (file?.size > 20 * 1024 * 1024)
        throw Error("Choose a file of at most 20 MB.");
      const details = currentDetails(ctx, item);
      let name = draft.name.trim() || file?.name;
      if (!name) {
        try {
          name = new URL(draft.url).hostname;
        } catch {
          throw Error("Enter an HTTP or HTTPS source link.");
        }
      }
      const source = {
        name,
        role: draft.role,
        ...(!file && { url: draft.url }),
      };
      const code = {
        ...details.fields.code,
        sources: [...(details.fields.code?.sources || []), source],
      };
      if (code.sources.length > maxCodeSources)
        throw Error("Use at most " + maxCodeSources + " code files and links.");
      return { details, file, code: file ? code : normalizeCodeDetails(code) };
    },
    async ({ details, file, code }, revision) => {
      if (file) {
        if (upload?.file !== file) {
          const result = await ctx.client.upload(ctx.projectId, file, {
            expectedRevision: revision,
          });
          upload = { file, from: revision, result };
        }
        if (revision === upload.from) revision = upload.result.revision;
        code.sources.at(-1).fileId = upload.result.fileId;
      }
      await writeDetails(
        ctx,
        item,
        {
          details: {
            ...details,
            fields: { ...details.fields, code: normalizeCodeDetails(code) },
          },
        },
        revision,
      );
    },
  );
  const name = field("Name", "", (value) => (draft.name = value));
  name.lastElementChild.maxLength = 240;
  const link = field("Link", "", (value) => (draft.url = value), {
    type: "url",
    placeholder: "GitHub or Dropbox URL",
  });
  link.lastElementChild.maxLength = 2048;
  editor.fields.append(
    name,
    fileLabel,
    link,
    field("Role", draft.role, (value) => (draft.role = value), {
      options: codeSourceRoles.map((role) => ({ value: role, label: role })),
    }),
  );
}

function previewSource(ctx, file, name) {
  const dialog = node(
      "dialog",
      "",
      "project-editor-dialog project-code-preview",
    ),
    content = node("pre"),
    status = node("p", "", "error"),
    download = fileLink(ctx, file);
  dialog.setAttribute("aria-label", name);
  download.textContent = "Download file";
  download.className = "ui-button";
  dialog.append(node("h2", name), content, status, node("div", "", "actions"));
  dialog.lastElementChild.append(
    download,
    button("Close", () => dialog.close()),
  );
  const abort = new AbortController();
  dialog.addEventListener(
    "close",
    () => {
      abort.abort();
      dialog.remove();
    },
    { once: true },
  );
  document.body.append(dialog);
  dialog.showModal();
  const finish = beginActivity(content.parentElement, "Loading file…");
  void fetch(download.href, {
    credentials: "same-origin",
    signal: abort.signal,
  })
    .then(async (response) => {
      if (!response.ok) throw Error("The file could not be opened.");
      content.textContent = await response.text();
    })
    .catch((error) => {
      if (!abort.signal.aborted) status.textContent = error.message;
    })
    .finally(finish);
}

function codeFiles(ctx, item) {
  const state = ctx.client.state;
  const extras = [
    ...state.file_links.filter(
      (link) =>
        link.item_id === item.id && link.active && link.role === "engineering",
    ),
    ...state.media.filter(
      (row) =>
        row.item_id === item.id &&
        row.active &&
        ["code", "part_file"].includes(row.role),
    ),
  ];
  const sources = [...(item.fields.code?.sources || [])];
  for (const { file_id } of extras) {
    const file = state.files.find((row) => row.id === file_id);
    if (file && !sources.some((source) => source.fileId === file_id))
      sources.push({ fileId: file_id, name: file.name, role: "Source" });
  }
  const section = window.BSUI.section({
    title: "Code files",
    role: "code-files",
    count: sources.length,
    countLabel: ["source", "sources"],
    open: true,
  });
  const add = button("Add file or link", () => addSource(ctx, item), {
    small: true,
  });
  add.dataset.pageEdit = "";
  add.addEventListener("click", (event) => event.stopPropagation());
  section.aside.append(add);
  if (!sources.length) {
    section.body.append(node("p", "No code files or links yet.", "muted"));
    return section.root;
  }
  const table = node("table", "", "project-code-files"),
    heading = node("tr"),
    body = node("tbody");
  table.setAttribute("aria-label", "Code files and links");
  for (const label of ["Name", "Role", "Action"]) {
    const cell = node("th", label);
    cell.scope = "col";
    heading.append(cell);
  }
  const head = node("thead");
  head.append(heading);
  table.append(head, body);
  for (const source of sources) {
    const row = node("tr"),
      action = node("td");
    row.append(node("td", source.name), node("td", source.role), action);
    if (source.url) {
      const link = node("a", "Open link", "ui-button ui-button--small");
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", "Open " + source.name);
      action.append(link);
    } else {
      const file = state.files.find((row) => row.id === source.fileId);
      const canPreview =
        file &&
        file.size <= 150000 &&
        (/^text\//.test(file.content_type) ||
          /\.(ino|c|cpp|h|hpp|py|js|ts|md|txt|json|yaml|yml|toml|rs|go|cs|java)$/i.test(
            file.name,
          ));
      if (canPreview) {
        const view = readControl(
          button("View file", () => previewSource(ctx, file, source.name), {
            small: true,
          }),
        );
        view.setAttribute("aria-label", "View " + source.name);
        action.append(view);
      } else if (file) {
        const download = fileLink(ctx, file);
        download.textContent = "Download";
        download.className = "ui-button ui-button--small";
        download.setAttribute("aria-label", "Download " + source.name);
        action.append(download);
      } else action.append(node("span", "File unavailable", "muted"));
    }
    body.append(row);
  }
  section.body.append(table);
  return section.root;
}

export function codePartSections(ctx, item, occurrence) {
  const identity = node(
      "section",
      "",
      "ui-information-panel project-code-identity",
    ),
    title = node("h2", item.name, "ui-information-panel__title"),
    body = node("div", "", "ui-information-panel__body"),
    setup = window.BSUI.section({
      title: "Setup & run",
      role: "code-setup",
      open: true,
    }),
    read = node("div", "", "project-code-setup-read"),
    mount = node("div");
  identity.dataset.attentionTarget = "placement:" + occurrence.id;
  identity.tabIndex = -1;
  const status = node("p", "", "project-code-status");
  status.append(
    node("span", "Status", "muted"),
    node("strong", systemLabel(occurrence.build_status)),
  );
  body.append(
    node(
      "p",
      item.part_number +
        " · Code · Revision " +
        (item.revision_level || 1) +
        " (working draft)",
      "muted",
    ),
    status,
  );
  if (item.fields.purpose)
    body.append(node("p", item.fields.purpose, "project-code-purpose"));
  if (occurrence.attention || occurrence.attention_note)
    body.append(
      window.BSUI.fieldRow(
        "Needs attention",
        occurrence.attention_note || "Yes",
      ).root,
    );
  identity.append(title, body);
  for (const [key, label] of codeSetupFields) {
    const value = item.fields.code?.[key];
    if (value) read.append(window.BSUI.fieldRow(label, value).root);
  }
  if (!read.children.length)
    read.append(node("p", "No setup notes yet.", "muted"));
  mount.dataset.pageEdit = "";
  setup.body.append(read, mount);
  setupEditor(ctx, item, occurrence, mount);
  return [identity, codeFiles(ctx, item), setup.root];
}
