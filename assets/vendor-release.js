import { node } from "./workshop-ui.js";
import { field } from "./purchase-dialog.js";
import { cadDetails, normalizeCadLinks } from "./cad-link-model.js";
import { invitationToken } from "./vendor-client.js";
import { orderPreview } from "./vendor-order-view.js";

const { button } = window.BSUI;
const quiet = { variant: "quiet", small: true };

export function recipientFields(parent, portal) {
  const fields = node("div", "", "purchase-fields");
  const name = field(fields, "Contact name", node("input"), portal?.contact);
  const email = field(fields, "Contact email", node("input"), portal?.email);
  name.required = email.required = true;
  name.maxLength = 100;
  email.maxLength = 200;
  email.type = "email";
  parent.append(fields);
  // Retain the same secret for an identical retry after a lost response.
  const token = invitationToken();
  return () => ({
    contact: name.value.trim(),
    email: email.value.trim(),
    token,
  });
}

function drawingPicker(form, client, previous) {
  const area = node("div", "", "vb-stack"),
    heading = node("div", "", "purchase-actions"),
    count = node("span", "", "muted"),
    list = node("div", "", "vb-files"),
    search = node("input", "", "ui-control"),
    message = node("span", "", "muted");
  const id = (d) => d.projectId + "/" + d.fileId;
  const selected = new Map(previous.map((d) => [id(d), d]));
  let catalog = null;
  search.type = "search";
  search.placeholder = "Search project, part or PDF name";
  search.setAttribute("aria-label", "Find PDF drawings");
  search.hidden = true;
  heading.append(node("strong", "PDF drawings"), count);
  area.append(heading, search, list, message);
  form.append(area);
  function recount() {
    count.textContent = selected.size + " selected";
  }
  function showList() {
    list.replaceChildren();
    const filter = search.value.trim().toLowerCase();
    const rows = new Map([...selected, ...catalog]);
    let shown = 0;
    for (const [key, file] of rows) {
      const exists = catalog.has(key);
      const info = exists
        ? [file.source, new Date(file.createdAt).toLocaleString()].join(" · ")
        : "No longer available. Uncheck this drawing to continue.";
      if (
        !selected.has(key) &&
        filter &&
        !(file.name + " " + info).toLowerCase().includes(filter)
      )
        continue;
      if (shown >= 100) break;
      const row = node("label", "", "vb-file"),
        input = node("input"),
        details = node("span");
      input.type = "checkbox";
      input.checked = selected.has(key);
      input.onchange = () => {
        if (input.checked) selected.set(key, file);
        else selected.delete(key);
        recount();
      };
      details.append(
        node("strong", file.name),
        node("span", info, exists ? "muted" : "vb-error"),
      );
      row.append(input, details);
      list.append(row);
      shown++;
    }
    message.textContent = !catalog.size
      ? "Save drawings under CAD files in a part, subassembly or project."
      : !shown
        ? "No drawings match this search."
        : shown === 100
          ? "Showing the first 100 drawings. Narrow your search to see others."
          : "";
  }
  async function load() {
    message.textContent = "Loading saved drawings…";
    try {
      const available = await client.catalog();
      catalog = new Map(available.map((file) => [id(file), file]));
      search.hidden = available.length < 6;
      showList();
    } catch (error) {
      message.replaceChildren(
        error.message + " ",
        button("Retry drawings", load, quiet),
      );
    }
  }
  search.oninput = showList;
  recount();
  void load();
  return () => {
    if (selected.size > 20) throw Error("Choose up to 20 PDF drawings.");
    if (selected.size && !catalog)
      throw Error("Wait for the drawing list to load before reissuing.");
    const files = [...selected.keys()].map((key) => catalog.get(key));
    if (files.some((file) => !file))
      throw Error("Remove unavailable drawings from this revision.");
    if (new Set(files.map((d) => d.fileId)).size !== files.length)
      throw Error("Choose one copy of each drawing.");
    return files;
  };
}

function modelFields(form, existing, invalidate) {
  const area = node("div", "", "vb-stack"),
    heading = node("div", "", "purchase-actions"),
    models = new Map(),
    add = button(
      "Add Dropbox model",
      () => {
        invalidate();
        addRow();
      },
      { small: true },
    );
  heading.append(node("strong", "Models"), add);
  area.append(heading);
  form.append(area);
  function addRow(model) {
    const row = node("div", "", "vb-model"),
      url = field(row, "Dropbox link", node("input"), model?.url),
      name = field(row, "Model name", node("input"), model?.name);
    url.type = "url";
    url.placeholder = "Paste a link to one Dropbox file";
    url.maxLength = 4096;
    name.maxLength = 200;
    url.required = name.required = true;
    let inferred = model?.url ? cadDetails(model.url).dropboxName : "";
    url.oninput = () => {
      const detected = cadDetails(url.value.trim()).dropboxName.slice(0, 200);
      if (!name.value || name.value === inferred) name.value = detected;
      inferred = detected;
    };
    row.append(
      button(
        "Remove model",
        () => {
          invalidate();
          models.delete(row);
          row.remove();
          add.disabled = false;
          add.focus();
        },
        quiet,
      ),
    );
    models.set(row, { id: crypto.randomUUID(), name, url });
    area.append(row);
    add.disabled = models.size >= 20;
    if (!model) url.focus();
  }
  for (const model of existing) addRow(model);
  area.append(
    node(
      "span",
      "Choose individual files. Dropbox permissions and file contents can change independently of this order.",
      "muted",
    ),
  );
  return () =>
    normalizeCadLinks(
      [...models.values()].map(({ id, name, url }) => ({
        id,
        kind: "file",
        name: name.value.trim(),
        url: url.value.trim(),
      })),
    ).map(({ name, url }) => {
      if (!/^\/(?:scl\/fi|s)\/[^/]+\//.test(new URL(url).pathname))
        throw Error("Choose one Dropbox file per model.");
      return { name, url };
    });
}

// A preview never changes the live order. Drawings chosen for a draft are
// still protected project downloads until this release has been published.
function previewFiles(drawings) {
  return {
    async download(fileId, name) {
      const file = drawings.find((d) => d.fileId === fileId);
      if (!file) throw Error("Choose the drawing again.");
      const a = node("a");
      a.href =
        "/api/project-engine/projects/" +
        encodeURIComponent(file.projectId) +
        "/files/" +
        encodeURIComponent(fileId);
      a.download = name;
      a.click();
    },
  };
}

export function releaseEditor(data, client, save, cancel, initialFiles = []) {
  const { portal, order } = data;
  const form = node("form", "", "vb-stack"),
    preview = node("div"),
    error = node("p", "", "vb-error");
  form.autocomplete = "off";
  form.onsubmit = (e) => e.preventDefault();
  error.setAttribute("role", "alert");
  form.append(
    node(
      "h3",
      portal
        ? "Issue new revision"
        : "Share " + order.number + " with " + order.vendor,
    ),
  );
  const contact = portal ? null : recipientFields(form);
  const label = field(form, "Revision", node("input"));
  label.required = true;
  label.maxLength = 50;
  label.placeholder = portal
    ? "Current revision · " + portal.label
    : "Drawing revision or issue date";
  const planned = (key, identity) => [
    ...new Map(
      initialFiles.flatMap((line) =>
        (line[key] || []).map((file) => [identity(file), file]),
      ),
    ).values(),
  ];
  const drawings = drawingPicker(
    form,
    client,
    portal?.drawings ??
      planned("drawings", (d) => d.projectId + "/" + d.fileId),
  );
  const models = modelFields(
    form,
    portal?.models ?? planned("models", (m) => m.url),
    clearPreview,
  );
  const instructions = field(
    form,
    "Instructions for vendor",
    node("textarea"),
    portal?.instructions,
  );
  instructions.rows = 2;
  instructions.maxLength = 2000;
  form.append(
    node(
      "p",
      "The vendor sees this PO with its prices, shared specifications and printed notes, the selected files and the shared conversation.",
      "muted",
    ),
  );
  if (order.notes) form.append(node("p", order.notes, "vb-text"));
  form.append(
    node(
      "p",
      portal
        ? "This changes the files on the existing portal. The vendor must confirm again. Previous approvals stay with the previous revision."
        : "Anyone with the link can view and respond to this order for up to 30 days. Only share it with the intended contact.",
    ),
  );
  function collect() {
    const revision = label.value.trim();
    if (!revision) throw Error("Enter the revision for this order.");
    if (
      portal &&
      [portal, ...portal.releases].some(
        (r) => r.label.toLowerCase() === revision.toLowerCase(),
      )
    )
      throw Error("Use a new revision for these files.");
    return {
      label: revision,
      drawings: drawings(),
      models: models(),
      instructions: instructions.value.trim(),
    };
  }
  const actions = node("div", "", "purchase-actions");
  const previewButton = button("Preview vendor view", () => {
    error.textContent = "";
    if (preview.childElementCount) {
      clearPreview();
      return;
    }
    try {
      const release = collect();
      preview.append(
        orderPreview(
          {
            order,
            portal: {
              ...release,
              issuedAt: new Date().toISOString(),
              shipDate: "",
              jobNumber: "",
              confirmedAt: "",
              request: null,
              events: portal?.events || [],
            },
          },
          previewFiles(release.drawings),
        ),
      );
      previewButton.textContent = "Hide preview";
      previewButton.setAttribute("aria-expanded", "true");
    } catch (cause) {
      error.textContent = cause.message;
    }
  });
  function clearPreview() {
    preview.replaceChildren();
    previewButton.textContent = "Preview vendor view";
    previewButton.setAttribute("aria-expanded", "false");
  }
  previewButton.setAttribute("aria-expanded", "false");
  form.addEventListener("input", clearPreview);
  const issue = button(
    portal ? "Publish revision" : "Create vendor link",
    () => {
      error.textContent = "";
      if (!form.reportValidity()) return;
      try {
        const release = collect();
        save({
          action: portal ? "reissue" : "issue",
          ...contact?.(),
          ...release,
          drawings: release.drawings.map(({ projectId, fileId }) => ({
            projectId,
            fileId,
          })),
        });
      } catch (cause) {
        error.textContent = cause.message;
      }
    },
    { variant: "primary" },
  );
  actions.append(previewButton, issue);
  if (portal) actions.append(button("Cancel", cancel, quiet));
  form.append(error, actions, preview);
  return form;
}
