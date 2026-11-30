import { linkedDeleteControl } from "./catalog-unused-delete.js";
import { systemLabel } from "./system-labels.js";
import { actionBar } from "./photo-editor.js";
import { workshopProductPhotos } from "./workshop-product-photos.js";
import {
  node,
  button,
  actions,
  panel,
  field,
  requestWorkshop,
} from "./workshop-ui.js";

// Read current controller state at action time; save/refresh ownership stays there.
export function workshopReferences({
  getData,
  getFamily,
  isDirty,
  run,
  status,
  refresh,
  renderDetail,
  editLabel,
  editOwner,
  dialog,
}) {
  function productPhotos(record) {
    return workshopProductPhotos({
      product: record,
      attachments: getData().attachments,
      canEdit: !!record.revision && !record.archived && !getFamily()?.archived,
      run,
      status,
      onChanged: async () => {
        await refresh();
        renderDetail();
        status(
          isDirty()
            ? "Photos saved. Your other edits are still unsaved."
            : "Photos saved.",
        );
      },
      onArchive: async (file) => {
        if (
          !(await window.BSDialogs.confirm(
            "Hide this photo from the Workshop product? Stored files and existing project copies are kept.",
            { title: "Archive photo?", confirmLabel: "Archive photo" },
          ))
        )
          return;
        await run(async () => {
          await requestWorkshop("/api/workshop", "PATCH", {
            entity: "attachment",
            id: file.id,
            expectedRevision: file.revision,
            archived: true,
          });
          await refresh();
          renderDetail();
          status("Photo archived.");
        });
      },
    });
  }
  function renderAttachments(host, ownerType, ownerId, canEdit) {
    const files = getData().attachments.filter(
      (file) =>
        !file.archived &&
        file[ownerType + "_id"] === ownerId &&
        !(ownerType === "product" && file.kind === "photo"),
    );
    if (!files.length && !canEdit) return;
    const section = panel("Files & links"),
      list = node("ul", "", "attachment-list");
    for (const file of files) {
      const row = node("li"),
        link = node("a", file.title);
      link.href = file.url || "/api/workshop/file?id=" + file.id;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      row.append(link);
      let image;
      if (file.kind === "photo") {
        image = node("img", "", "photo-thumb");
        image.src = link.href;
        image.alt = file.title;
        row.prepend(image);
      }
      if (canEdit) {
        const archiveButton = button(
          "Archive reference",
          () =>
            void run(async () => {
              await requestWorkshop("/api/workshop", "PATCH", {
                entity: "attachment",
                id: file.id,
                expectedRevision: file.revision,
                archived: true,
              });
              await refresh();
              renderDetail();
            }),
          "button--quiet",
        );
        row.append(linkedDeleteControl("Delete reference"));
        if (image) actionBar(image, { content: archiveButton });
        else row.append(archiveButton);
      } else if (image) {
        const owner = (
          ownerType === "family"
            ? getData().families
            : ownerType === "product"
              ? getData().products
              : getData().uses
        ).find((record) => record.id === ownerId);
        if (owner)
          actionBar(image, {
            content: button(editLabel(ownerType), () =>
              editOwner(ownerType, owner),
            ),
          });
      }
      list.append(row);
    }
    section.append(list);
    if (canEdit) {
      const fileInput = node("input");
      fileInput.type = "file";
      fileInput.multiple = true;
      fileInput.hidden = true;
      fileInput.accept =
        "image/*,.pdf,.dwg,.dxf,.sldprt,.sldasm,.step,.stp,.stl,.iges,.igs,.zip,.csv,.txt";
      fileInput.onchange = () =>
        void run(async () => {
          for (const file of fileInput.files) {
            status("Uploading " + file.name + "…");
            const response = await fetch(
              "/api/workshop/file?owner=" +
                ownerType +
                "&id=" +
                encodeURIComponent(ownerId),
              {
                method: "POST",
                credentials: "same-origin",
                headers: { "x-file-name": encodeURIComponent(file.name) },
                body: file,
              },
            );
            const value = await response.json();
            if (!response.ok) throw Error(value.error || "Upload failed");
          }
          await refresh();
          renderDetail();
          status("Files uploaded.");
        });
      section.append(
        actions(
          button("Upload files", () => fileInput.click()),
          button("Add link", () => attachmentDialog(ownerType, ownerId)),
        ),
        fileInput,
      );
    }
    host.append(section);
  }
  function attachmentDialog(ownerType, ownerId) {
    dialog.replaceChildren(node("h2", "Add reference link"));
    const record = {
      id: crypto.randomUUID(),
      owner_type: ownerType,
      owner_id: ownerId,
      title: "",
      url: "",
      kind: "document",
    };
    const form = node("form");
    form.append(
      field(
        "Title",
        "",
        (value) => {
          record.title = value;
        },
        { required: true },
      ),
      field(
        "Link",
        "",
        (value) => {
          record.url = value;
        },
        { type: "url", required: true },
      ),
      field(
        "Purpose",
        record.kind,
        (value) => {
          record.kind = value;
        },
        {
          options: [
            "document",
            "datasheet",
            "pinout",
            "photo",
            "cad",
            "manual",
            "other",
          ].map((value) => ({ value, label: systemLabel(value) })),
        },
      ),
    );
    const error = node("p", "", "error");
    error.setAttribute("role", "alert");
    form.append(
      error,
      actions(
        button("Save reference", () => form.requestSubmit(), "button--primary"),
        button("Cancel", () => dialog.close()),
      ),
    );
    form.onsubmit = async (event) => {
      event.preventDefault();
      try {
        await requestWorkshop("/api/workshop", "POST", {
          entity: "attachment",
          record,
          expectedRevision: null,
        });
        await refresh();
        dialog.close();
        renderDetail();
      } catch (problem) {
        error.textContent = problem.message;
      }
    };
    dialog.append(form);
    dialog.showModal();
  }

  return { productPhotos, renderAttachments };
}
