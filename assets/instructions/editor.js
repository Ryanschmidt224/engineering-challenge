import { beginActivity } from "../activity-feedback.js";
import { linkedDeleteControl } from "../catalog-unused-delete.js";
import { node, field } from "../workshop-ui.js";
const button = (label, action, variant = "") =>
  window.BSUI.button(label, action, { variant });
export function editor(
  ctx,
  title,
  fields,
  onSave,
  { photos = [], saveLabel = "Save", help = "", onSaved = null } = {},
) {
  const dialog = node("dialog", "", "wi-editor"),
    form = node("form"),
    error = node("p", "", "error"),
    controls = {};
  error.setAttribute("role", "alert");
  dialog.setAttribute("aria-label", title);
  form.append(node("h2", title));
  if (help) form.append(node("p", help, "muted"));
  for (const spec of fields) {
    const row = field(spec.label, spec.value || "", () => {}, {
      type: spec.multiline ? "textarea" : "text",
      required: !!spec.required,
      options: spec.options || null,
    });
    const input = row.lastElementChild;
    if (spec.rows) input.rows = spec.rows;
    if (spec.maxLength) input.maxLength = spec.maxLength;
    form.append(row);
    controls[spec.key] = input;
  }
  const images = structuredClone(photos),
    photoList = node("div", "", "wi-editor-photos"),
    choose = node("input"),
    caption = node("label", "Add photos");
  choose.type = "file";
  choose.accept = "image/*";
  choose.multiple = true;
  caption.append(choose);
  form.append(caption, photoList);
  function paint() {
    photoList.replaceChildren();
    for (const [i, p] of images.entries()) {
      const tile = node("div"),
        img = node("img");
      img.src = p.src;
      img.alt = p.name;
      tile.append(
        img,
        button(
          "Remove photo",
          () => {
            images.splice(i, 1);
            paint();
          },
          "quiet",
        ),
        linkedDeleteControl(
          "Delete photo",
          "Cannot permanently delete this stored photo because it has saved connections. Remove photo detaches it from this instruction.",
        ),
      );
      photoList.append(tile);
    }
  }
  let revision = ctx.client.state.project.revision,
    busy = false,
    pending = [];
  const retryPhotos = button("Retry photo uploads", () => sendPhotos());
  retryPhotos.hidden = true;
  const sendPhotos = async () => {
    if (busy) return;
    busy = true;
    choose.disabled = true;
    error.textContent = "";
    const finishActivity = beginActivity(dialog, "Uploading photos…");
    try {
      while (pending.length) {
        const file = pending[0];
        if (!file.type.startsWith("image/")) throw Error("Choose image files.");
        if (file.size > 12 * 1024 * 1024)
          throw Error("Choose images smaller than 12 MB.");
        if (images.length >= 20) throw Error("Choose at most 20 photos.");
        const saved = await ctx.client.upload(ctx.projectId, file, {
          expectedRevision: revision,
        });
        revision = saved.revision;
        images.push({
          id: saved.fileId,
          name: file.name,
          src:
            "/api/project-engine/projects/" +
            ctx.projectId +
            "/files/" +
            saved.fileId +
            "?inline=1",
        });
        pending.shift();
        paint();
      }
      error.textContent = "Photos uploaded. Save to attach them.";
      retryPhotos.hidden = true;
    } catch (problem) {
      error.textContent = problem.message;
      retryPhotos.hidden = false;
    } finally {
      busy = false;
      finishActivity();
      choose.disabled = false;
    }
  };
  paint();
  choose.onchange = async () => {
    if (pending.length) {
      error.textContent = "Retry the current photo uploads first.";
      choose.value = "";
      return;
    }
    pending = [...choose.files];
    choose.value = "";
    await sendPhotos();
  };
  form.append(retryPhotos, error);
  const actions = node("div", "", "actions");
  actions.append(
    button("Cancel", () => {
      if (!busy) dialog.close();
    }),
    button(saveLabel, () => form.requestSubmit(), "primary"),
  );
  form.append(actions);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (busy || pending.length) {
      error.textContent =
        "Finish or retry the selected photo uploads before saving.";
      return;
    }
    for (const spec of fields) {
      if (spec.maxLength && controls[spec.key].value.length > spec.maxLength) {
        error.textContent =
          spec.label + " must be " + spec.maxLength + " characters or fewer.";
        controls[spec.key].focus();
        return;
      }
    }
    busy = true;
    form.inert = true;
    dialog.setAttribute("aria-busy", "true");
    const finishActivity = beginActivity(dialog, "Saving instruction…");
    try {
      const values = Object.fromEntries(
        Object.entries(controls).map(([key, input]) => [
          key,
          input.value.trim(),
        ]),
      );
      await onSave(values, images, revision);
      dialog.close();
      queueMicrotask(() => onSaved?.());
    } catch (e) {
      error.textContent = e.message;
      if (e.status === 409) review.hidden = false;
    } finally {
      busy = false;
      form.inert = false;
      finishActivity();
      dialog.removeAttribute("aria-busy");
    }
  };
  const review = button("Review newer changes", async () => {
    const saved = await ctx.client.load(ctx.projectId);
    const current = node("div");
    current.append(node("h3", "Current saved instructions and records"));
    for (const step of saved.steps.filter((s) => s.item_id === ctx.itemId)) {
      current.append(
        node("h4", step.title),
        node("p", step.body || ""),
        node("p", step.detailed_note || ""),
      );
    }
    for (const record of saved.records.filter(
      (r) => r.item_id === ctx.itemId,
    )) {
      current.append(node("h4", record.title));
      for (const [key, value] of Object.entries(record.fields))
        if (key !== "category" && typeof value === "string")
          current.append(node("p", value));
    }
    const confirm = button("Use newer version after review", () => {
      revision = saved.project.revision;
      current.remove();
      confirm.remove();
      review.hidden = true;
      error.textContent =
        "Your draft is retained. Save when your review is complete.";
    });
    form.append(current, confirm);
  });
  review.hidden = true;
  form.append(review);
  dialog.oncancel = (event) => {
    if (busy) event.preventDefault();
  };
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.showModal();
  Object.values(controls)[0]?.focus();
  return dialog;
}
export function photoGallery(host, photos) {
  if (!photos?.length) return;
  const row = node("div", "", "wi-photos");
  for (const [index, p] of photos.entries()) {
    const image = node("img");
    image.src = p.src;
    image.alt = p.name;
    image.tabIndex = 0;
    const open = () => {
      let current = index;
      const dialog = node("dialog", "", "wi-photo-viewer"),
        large = node("img"),
        controls = node("div", "", "actions");
      function paint() {
        large.src = photos[current].src;
        large.alt = photos[current].name;
      }
      controls.append(
        button("Previous", () => {
          current = (current + photos.length - 1) % photos.length;
          paint();
        }),
        button("Next", () => {
          current = (current + 1) % photos.length;
          paint();
        }),
        button("Done", () => dialog.close(), "primary"),
      );
      dialog.append(large, controls);
      document.body.append(dialog);
      dialog.onclose = () => dialog.remove();
      paint();
      dialog.showModal();
    };
    image.ondblclick = open;
    image.onkeydown = (e) => {
      if (e.key === "Enter") open();
    };
    row.append(image);
  }
  host.append(row);
}
