import { node, field } from "../workshop-ui.js";
const button = (label, action, variant = "") =>
  window.BSUI.button(label, action, { variant });
export function editor(
  title,
  fields,
  onSave,
  { photos = [], saveLabel = "Save", help = "" } = {},
) {
  const dialog = node("dialog", "", "lab-editor"),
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
    form.append(row);
    controls[spec.key] = input;
  }
  const images = structuredClone(photos),
    photoList = node("div", "", "lab-editor-photos"),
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
      );
      photoList.append(tile);
    }
  }
  paint();
  choose.onchange = async () => {
    choose.disabled = true;
    try {
      for (const file of choose.files) {
        if (!file.type.startsWith("image/")) throw Error("Choose image files.");
        if (file.size > 12 * 1024 * 1024)
          throw Error("Choose images smaller than 12 MB.");
        const image = await createImageBitmap(file),
          canvas = document.createElement("canvas"),
          scale = Math.min(1, 1200 / Math.max(image.width, image.height));
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        canvas
          .getContext("2d")
          .drawImage(image, 0, 0, canvas.width, canvas.height);
        image.close();
        images.push({
          name: file.name,
          src: canvas.toDataURL("image/jpeg", 0.75),
        });
      }
      paint();
    } catch (e) {
      error.textContent = e.message;
    } finally {
      choose.disabled = false;
      choose.value = "";
    }
  };
  form.append(error);
  const actions = node("div", "", "actions");
  actions.append(
    button("Cancel", () => dialog.close()),
    button(saveLabel, () => form.requestSubmit(), "primary"),
  );
  form.append(actions);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (choose.disabled) {
      error.textContent = "Wait for the selected photos to finish.";
      return;
    }
    try {
      const values = Object.fromEntries(
        Object.entries(controls).map(([key, input]) => [
          key,
          input.value.trim(),
        ]),
      );
      await onSave(values, images);
      dialog.close();
    } catch (e) {
      error.textContent = e.message;
    }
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
  const row = node("div", "", "lab-photos");
  for (const [index, p] of photos.entries()) {
    const image = node("img");
    image.src = p.src;
    image.alt = p.name;
    image.tabIndex = 0;
    const open = () => {
      let current = index;
      const dialog = node("dialog", "", "lab-photo-viewer"),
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
