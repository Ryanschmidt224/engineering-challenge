import {
  checkVendorFile,
  normalizeCadSend,
  vendorFileLimit,
} from "./cad-vendor-model.js";
import { requirePdfBytes } from "./cad-link-model.js";
import { dataTable } from "./data-table.js";
import { editable } from "./project-editors.js";
import { fileLink } from "./project-information.js";
import { partLabel, revisionLetter } from "./project-presentation.js";
import { field, node } from "./workshop-ui.js";
import { readControl } from "./part-page-mode.js";
import { featureVisibility } from "./feature-visibility.js";

function localToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}

export function recordEditor(ctx, choices, project, model = null) {
  let choice = project && choices.length > 1 ? null : choices[0];
  const draft = {
    sent: localToday(),
    revision:
      model?.payload.revision ||
      (choice ? revisionLetter(choice.item.revision_level || 1) : ""),
    check: "Not complete",
    sender: ctx.client.state.project.owner_name || "",
  };
  const files = field(
    model ? "Other files sent (optional)" : "Exact files sent",
    "",
    () => {},
    {
      type: "file",
      required: !model,
    },
  );
  const input = files.querySelector("input");
  input.multiple = true;
  const attachments = node("div", "", "muted");
  input.addEventListener("change", () => {
    attachments.replaceChildren(
      ...Array.from(input.files, (file) => node("div", file.name)),
    );
  });
  const editor = editable(
    ctx,
    model ? "Record model send" : "Record sent files",
    "Save record",
    () => {
      if (!choice) throw Error("Select the part the files were sent for.");
      const copies = Array.from(input.files);
      if (
        (!model && !copies.length) ||
        copies.length + Number(!!model) > vendorFileLimit
      )
        throw Error("Choose 1 to " + vendorFileLimit + " files.");
      for (const file of copies) checkVendorFile(file.name, file.size);
      return {
        itemId: choice.item.id,
        occurrenceId: choice.placement.id,
        packet: {
          ...normalizeCadSend(draft),
          ...(model
            ? {
                modelId: model.id,
                check: draft.check,
                checkNotes: draft.checkNotes,
              }
            : {}),
        },
        copies,
      };
    },
    async ({ itemId, occurrenceId, packet, copies }, token) => {
      // Keep the same File objects and revision chain for lost-reply retries.
      for (const file of copies)
        if (/\.pdf$/i.test(file.name))
          requirePdfBytes(
            await file.slice(0, 16).arrayBuffer(),
            await file.slice(-1024).arrayBuffer(),
          );
      const fileIds = model ? [model.payload.fileId] : [];
      for (const file of copies) {
        const result = await ctx.client.upload(ctx.projectId, file, {
          expectedRevision: token,
          vendorCopy: true,
        });
        token = result.revision;
        fileIds.push(result.fileId);
      }
      await ctx.client.write(
        ctx.projectId,
        "/items/" + itemId + "/cad-sends",
        "POST",
        { ...packet, occurrenceId, fileIds },
        token,
      );
    },
  );
  function entry(title, key, options = {}) {
    return field(
      title,
      draft[key] || "",
      (value) => {
        draft[key] = value;
      },
      { required: true, ...options },
    );
  }
  const revision = entry("Revision", "revision"),
    sent = entry("Date sent", "sent", { type: "date" });
  sent.querySelector("input").max = localToday();
  if (model) {
    revision.querySelector("input").readOnly = true;
    editor.fields.append(
      node("strong", model.payload.name),
      node(
        "p",
        "Saved " +
          new Date(model.created_at).toLocaleString() +
          " by " +
          model.payload.savedBy,
        "muted",
      ),
    );
  }
  if (project)
    editor.fields.append(
      field(
        "Item",
        choice?.item.id || "",
        (value) => {
          choice = choices.find((row) => row.item.id === value);
          draft.revision = choice
            ? revisionLetter(choice.item.revision_level || 1)
            : "";
          revision.querySelector("input").value = draft.revision;
        },
        {
          required: true,
          options: [
            { label: "Select item", value: "" },
            ...choices.map(({ item }) => ({
              label: partLabel(item),
              value: item.id,
            })),
          ],
        },
      ),
    );
  editor.fields.append(
    entry("Vendor", "vendor"),
    sent,
    revision,
    entry("Sent by", "sender"),
  );
  if (featureVisibility().purchasing)
    editor.fields.append(entry("PO number", "po", { required: false }));
  if (model)
    editor.fields.append(
      entry("PartCheck status", "check", {
        options: ["Not complete", "Complete"].map((label) => ({
          label,
          value: label,
        })),
      }),
      entry("PartCheck notes (internal)", "checkNotes", {
        required: false,
        type: "textarea",
      }),
    );
  editor.fields.append(
    entry("Notes", "notes", { required: false, type: "textarea" }),
    files,
    attachments,
    node(
      "p",
      "Attach CAD, PDF or ZIP files up to 20 MB each. This saves a fixed copy. Nothing is sent to the vendor.",
      "muted",
    ),
  );
}

export function vendorHistory(ctx, sources, sends, files, project) {
  const panel = window.BSUI.section({
    title: "Vendor history",
    open: true,
    quiet: true,
    count: sends.length,
  });
  const choices = sources.filter(
    ({ item }) =>
      item?.kind === "part" &&
      !ctx.client.state.libraryLinks?.some((link) => link.item_id === item.id),
  );
  if (choices.length) {
    const add = window.BSUI.button(
      "Record sent files",
      () => recordEditor(ctx, choices, project),
      { small: true },
    );
    add.dataset.pageEdit = "";
    panel.aside.append(add);
  }
  if (!sends.length) {
    panel.body.append(
      node(
        "p",
        choices.length
          ? "No sent files recorded."
          : "Record sent files on the original item.",
        "muted",
      ),
    );
    return panel.root;
  }
  const po = featureVisibility().purchasing;
  const table = dataTable(
    "Vendor history",
    [
      "Date sent",
      ...(project ? ["Item"] : []),
      "Vendor",
      ...(po ? ["PO number"] : []),
      "Rev",
      "Attachments",
      "Sent by",
      "Action",
    ],
    { striped: true },
  );
  for (const { payload } of sends) {
    const label =
      payload.fileIds.length === 1
        ? "1 file"
        : payload.fileIds.length + " files";
    const view = readControl(
      window.BSUI.button(
        "View record",
        () => {
          reveal.hidden = !reveal.hidden;
          view.textContent = reveal.hidden ? "View record" : "Close record";
          view.setAttribute("aria-expanded", String(!reveal.hidden));
        },
        { small: true },
      ),
    );
    view.setAttribute("aria-expanded", "false");
    const row = table.append([
      payload.sent,
      ...(project ? [partLabel(payload.source)] : []),
      payload.vendor,
      ...(po ? [payload.po || "—"] : []),
      payload.revision,
      label,
      payload.sender,
      view,
    ]);
    const reveal = table.body.insertRow(),
      cell = reveal.insertCell();
    reveal.hidden = true;
    cell.colSpan = row.cells.length;
    cell.append(node("strong", "Saved copies · Rev " + payload.revision));
    if (payload.check)
      cell.append(
        node(
          "p",
          "PartCheck · " +
            payload.check +
            (payload.checkNotes ? " · " + payload.checkNotes : ""),
        ),
      );
    if (payload.notes)
      cell.append(node("p", payload.notes, "project-instruction-text"));
    for (const id of payload.fileIds) {
      const file = files.get(id);
      if (!file) {
        cell.append(node("p", "Copy unavailable.", "muted"));
        continue;
      }
      const download = fileLink(ctx, file),
        line = node("div", "", "cad-copy");
      download.textContent = "Download copy";
      download.setAttribute("aria-label", "Download copy of " + file.name);
      line.append(node("span", file.name), download);
      cell.append(line);
    }
  }
  panel.body.append(table.root);
  return panel.root;
}
