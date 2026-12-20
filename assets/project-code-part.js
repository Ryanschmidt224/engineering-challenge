import { localAccess, localEditor } from "./cad-helper-ui.js";
import { revisionLetter } from "./project-presentation.js";
import { beginActivity } from "./activity-feedback.js";
import { detailsFor, editable } from "./project-editors.js";
import { fileLink } from "./project-information.js";
import {
  codeSetupFields,
  codeSourceRoles,
  maxCodeSources,
  normalizeCodeDetails,
} from "./project-code-model.js";
import { readControl } from "./part-page-mode.js";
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
    throw Error("This item is no longer a software item.");
  return detailsFor(current);
}

function setupEditor(ctx, item, mount) {
  const draft = {
    name: item.name,
    purpose: item.fields.purpose || "",
    code: { ...item.fields.code },
  };
  const editor = editable(
    ctx,
    "",
    "Save software details",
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
      return { details };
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
  editor.fields.append(name, purpose);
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
  return editor;
}

function sourceEditor(ctx, item, original, index = -1, attached = false) {
  const draft = {
      name: "",
      url: "",
      kind: "file",
      role: codeSourceRoles[0],
      ...original,
    },
    input = node("input"),
    fileLabel = node("label", "", "field-row"),
    caption = node("span", original ? "Replace file" : "File");
  input.type = "file";
  input.setAttribute("aria-label", caption.textContent);
  fileLabel.append(caption, input);
  let upload;
  const editor = editable(
    ctx,
    original ? "Edit file or link" : "Add file or link",
    original ? "Save changes" : "Add source",
    () => {
      const file = input.files[0];
      if (
        !original?.fileId &&
        (file
          ? draft.url.trim() || draft.localPath
          : !draft.url.trim() && !draft.localPath)
      )
        throw Error(
          "Choose an uploaded file or enter a link or Dropbox shortcut.",
        );
      if (file?.size > 20 * 1024 * 1024)
        throw Error("Choose a file of at most 20 MB.");
      const details = currentDetails(ctx, item);
      const sources = [...(details.fields.code?.sources || [])];
      // A reviewed newer project can contain unrelated edits. Never replace
      // another source if this row moved or changed during the edit.
      if (
        original &&
        (index >= 0
          ? ["name", "role", "fileId", "url", "localPath", "kind"].some(
              (key) => sources[index]?.[key] !== original[key],
            )
          : sources.some((source) => source.fileId === original.fileId))
      )
        throw Error(
          "This source has changed. Reload the part and edit it again.",
        );
      let name =
        draft.name.trim() ||
        file?.name ||
        draft.localPath?.replaceAll("\\", "/").split("/").at(-1);
      if (!name) {
        if (original?.fileId) throw Error("Enter a source name.");
        try {
          name = new URL(draft.url).hostname;
        } catch {
          throw Error("Enter an HTTP or HTTPS source link.");
        }
      }
      const source = {
        name,
        role: draft.role,
        ...(original?.fileId
          ? { fileId: original.fileId }
          : !file && {
              ...(draft.url.trim() && { url: draft.url }),
              ...(draft.localPath && {
                localPath: draft.localPath,
                kind: draft.kind,
              }),
            }),
      };
      if (index >= 0) sources[index] = source;
      else sources.push(source);
      const code = { ...details.fields.code, sources };
      if (code.sources.length > maxCodeSources)
        throw Error(
          "Use at most " + maxCodeSources + " software files and links.",
        );
      return { details, file, code, source };
    },
    async ({ details, file, code, source }, revision) => {
      if (file) {
        if (upload?.file !== file) {
          const result = await ctx.client.upload(ctx.projectId, file, {
            expectedRevision: revision,
          });
          upload = { file, from: revision, result };
        }
        if (revision === upload.from) revision = upload.result.revision;
        source.fileId = upload.result.fileId;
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
  const name = field("Name", draft.name, (value) => (draft.name = value));
  name.lastElementChild.maxLength = 240;
  editor.fields.append(name);
  if (original?.fileId) {
    const file = ctx.client.state.files.find(
      (row) => row.id === original.fileId,
    );
    editor.fields.append(
      node("p", "Current file · " + (file?.name || original.name), "muted"),
    );
    // Older engineering/media uploads also have their own active attachment.
    // Keep their file identity and store the editable name and role here.
    if (!attached) {
      input.addEventListener("change", () => {
        if (file && draft.name === file.name && input.files[0])
          name.lastElementChild.value = draft.name = input.files[0].name;
      });
      editor.fields.append(fileLabel);
    }
  } else {
    if (!original) editor.fields.append(fileLabel);
    const link = field("Link", draft.url, (value) => (draft.url = value), {
      type: "url",
      placeholder: "GitHub or Dropbox URL",
      required: false,
    });
    link.lastElementChild.maxLength = 2048;
    const local = localEditor(draft, () => local.sync(), { software: true });
    editor.fields.append(link, local.area);
  }
  editor.fields.append(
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
    title: "Software files",
    role: "code-files",
    count: sources.length,
    countLabel: ["source", "sources"],
    open: true,
  });
  const add = button("Add file or link", () => sourceEditor(ctx, item), {
    small: true,
  });
  add.dataset.pageEdit = "";
  add.addEventListener("click", (event) => event.stopPropagation());
  section.aside.append(add);
  if (!sources.length) {
    section.body.append(
      node("p", "No software files or shortcuts yet.", "muted"),
    );
    return section.root;
  }
  const table = node("table", "", "project-code-files"),
    heading = node("tr"),
    body = node("tbody");
  table.setAttribute("aria-label", "Software files and links");
  for (const label of ["Name", "Role", "Action"]) {
    const cell = node("th", label);
    cell.scope = "col";
    heading.append(cell);
  }
  const head = node("thead");
  head.append(heading);
  table.append(head, body);
  for (const [position, source] of sources.entries()) {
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
    }
    if (source.localPath)
      action.append(localAccess(source, { software: true }));
    else if (!source.url) {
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
    const index =
      position < (item.fields.code?.sources?.length || 0) ? position : -1;
    const attached = extras.some((row) => row.file_id === source.fileId);
    const edit = button(
      "Edit",
      () => sourceEditor(ctx, item, source, index, attached),
      { small: true },
    );
    edit.dataset.pageEdit = "";
    edit.setAttribute("aria-label", "Edit " + source.name);
    action.append(" ", edit);
    body.append(row);
  }
  section.body.append(table);
  return section.root;
}

export function codePartSections(ctx, item, buildControls) {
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
  body.append(
    node(
      "p",
      item.part_number +
        " · Software · Revision " +
        revisionLetter(item.revision_level || 1) +
        " (working draft)",
      "muted",
    ),
  );
  if (!ctx.partsView) {
    buildControls.classList.add("project-code-status");
    body.append(buildControls);
  }
  if (item.fields.purpose)
    body.append(node("p", item.fields.purpose, "project-code-purpose"));
  identity.append(title, body);
  for (const [key, label] of codeSetupFields) {
    const value = item.fields.code?.[key];
    if (value) read.append(window.BSUI.fieldRow(label, value).root);
  }
  if (!read.children.length)
    read.append(node("p", "No setup notes yet.", "muted"));
  mount.dataset.pageEdit = "";
  setup.body.append(read, mount);
  const editor = setupEditor(ctx, item, mount);
  if (!ctx.partsView)
    buildControls.addEventListener("placement-build-saved", ({ detail }) => {
      if (editor.revision === detail.previousRevision)
        editor.acceptOwnWrites(detail.revision);
    });
  return [identity, codeFiles(ctx, item), setup.root];
}
