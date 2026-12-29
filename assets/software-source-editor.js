import { localEditor } from "./cad-helper-ui.js";
import {
  cadDetails,
  sharedDropboxUrl,
  dropboxDownloadUrl,
} from "./cad-link-model.js";
import { field, node } from "./workshop-ui.js";

export function softwareLink(source) {
  let download;
  try {
    download = dropboxDownloadUrl(source.url);
  } catch {
    // Previous versions also accepted general web links.
  }
  const action = download ? "Download" : "Open link";
  const link = node("a", action, "ui-button ui-button--small");
  link.href = download || source.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute(
    "aria-label",
    (download ? "Download " : "Open ") + source.name,
  );
  return link;
}

export function destinationEditor(editor, draft, original, fileLabel) {
  const box = node("fieldset", "", "ui-editor-group");
  const choices = node("div", "", "project-duplicate-options");
  box.append(node("legend", "Source type"), choices);
  const local = localEditor(draft, () => local.sync(), { software: true });
  const link = field(
    "Dropbox link",
    draft.url,
    (value) => (draft.url = value),
    {
      type: "url",
      placeholder: "Paste a shared Dropbox link",
    },
  );
  link.lastElementChild.maxLength = 2048;
  const options = [
    ["download", "Dropbox download", link],
    ["shortcut", "Internal shortcut", local.area],
  ];
  if (!original) options.unshift(["upload", "Upload file", fileLabel]);
  let selected = original ? "" : "upload";
  if (original?.localPath && original.url) {
    box.append(
      node(
        "p",
        "This entry contains both destinations. Choose which one to keep when saving.",
        "muted",
      ),
    );
  } else if (original?.localPath) selected = "shortcut";
  else if (original?.url) {
    try {
      sharedDropboxUrl(original.url);
      selected = "download";
    } catch {
      // Keep the old URL only while editing this legacy source.
      selected = "legacy";
      options.push([
        "legacy",
        "Keep existing link",
        node("p", original.url, "muted"),
      ]);
      draft.url = link.lastElementChild.value = "";
    }
  }
  function choose(mode) {
    selected = mode;
    for (const [id, , control] of options) {
      control.hidden = mode !== id;
      for (const input of control.querySelectorAll("input,select"))
        input.disabled = control.hidden;
    }
    editor.error.textContent = "";
  }
  for (const [id, label, control] of options) {
    const option = node("label", "", "project-duplicate-option");
    const input = node("input");
    input.type = "radio";
    input.name = "source-type";
    input.value = id;
    input.checked = selected === id;
    input.onchange = () => choose(id);
    option.append(input, document.createTextNode(label));
    choices.append(option);
    box.append(control);
  }
  choose(selected);
  editor.fields.append(box);
  return () => {
    if (selected === "legacy") return { url: original.url };
    if (selected === "download") {
      const url = draft.url.trim();
      sharedDropboxUrl(url);
      return { url };
    }
    if (selected === "shortcut") {
      if (!draft.localPath?.trim())
        throw Error("Enter the local path inside Dropbox.");
      return { localPath: draft.localPath, kind: draft.kind };
    }
    if (selected === "upload") return {};
    throw Error("Choose a source type.");
  };
}

export function softwareSourceName(destination, file) {
  if (file) return file.name;
  if (destination.localPath)
    return destination.localPath.replaceAll("\\", "/").split("/").at(-1);
  if (destination.url)
    return (
      cadDetails(destination.url).dropboxName ||
      new URL(destination.url).hostname
    );
}

export function sourceDeleteButton(ctx, editor, item, source, index) {
  const remove = window.BSUI.button(
    "Delete",
    async () => {
      if (editor.form.getAttribute("aria-busy") === "true") return;
      const message = source.fileId
        ? "The upload stays in history."
        : "The file in Dropbox or on your computer stays where it is.";
      const confirmed = await window.BSConfirmation.open({
        title: "Delete software source?",
        message: "Remove “" + source.name + "” from Software files? " + message,
        confirmLabel: "Delete",
        danger: true,
      });
      if (!confirmed || !editor.form.isConnected) return;
      editor.uploadBusy(true);
      remove.disabled = true;
      remove.textContent = "Deleting…";
      try {
        await ctx.client.write(
          ctx.projectId,
          "/items/" + item.id + "/delete-source",
          "POST",
          {
            index,
            source,
            occurrenceId: ctx.occurrenceId,
          },
          editor.revision,
        );
        if ((await ctx.refresh()) === false)
          throw Error("Source removed. Reload the item to see the change.");
        ctx.client.acknowledge?.(ctx.projectId);
        ctx.dialog.close();
      } catch (error) {
        editor.handleError(error);
      } finally {
        remove.disabled = false;
        remove.textContent = "Delete";
        editor.uploadBusy(false);
      }
    },
    { variant: "danger" },
  );
  editor.saveButton.parentElement.append(remove);
}
