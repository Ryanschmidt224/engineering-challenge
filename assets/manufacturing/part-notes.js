import { node } from "../workshop-ui.js";
import { action, cell, field } from "./controls.js";
import { icon } from "./icons.js";

// Originals use the normal manufacturing autosave queue. A placed release
// reads and writes its source's living notes, never the frozen setup.
export function partNotes(ctx, item, draft) {
  const { client } = ctx;
  const state = client.state;
  const link = state.libraryLinks?.find((pin) => pin.item_id === item.id);
  const source = link ? state.manufacturingNotes?.[item.id] : draft.plan;
  const wrap = node("div", "", "mfg-scoped-note");
  const label = node("label", "Part notes");
  label.prepend(icon("box"));
  const scope = node(
    "small",
    draft.plan.workOrders ? "All orders" : "All builds",
  );
  if (!source) {
    wrap.append(label, node("span", "Original part notes unavailable."), scope);
    return wrap;
  }
  const input = field("Part notes", source.partNotes || "", null, {
    kind: "textarea",
    max: 2000,
  });
  input.placeholder = "Add a note for every build of this part";
  input.rows = 1;
  input.id = "mfg-note-" + crypto.randomUUID();
  label.htmlFor = input.id;
  const display = cell("Part notes", input, input.value || "—");
  const alert = node("div", "", "mfg-note-error");
  alert.setAttribute("role", "alert");
  function reflect() {
    const reading = display.querySelector(".mfg-read-cell");
    reading.textContent = source.partNotes || "—";
    reading.title = reading.textContent;
  }
  async function save() {
    const notes = input.value.trim();
    if (input.disabled) return;
    input.value = notes;
    if (!link) {
      if (notes === (source.partNotes || "")) return;
      source.partNotes = notes;
      reflect();
      draft.save();
      return;
    }
    if (notes === (source.partNotes || "") && !alert.childNodes.length) return;
    wrap.setAttribute("aria-busy", "true");
    input.disabled = true;
    alert.replaceChildren();
    try {
      const result = await client.write(
        link.source_project_id,
        "/items/" + link.source_item_id + "/manufacturing-notes",
        "PATCH",
        { notes },
        source.notesRevision,
      );
      for (const pin of state.libraryLinks) {
        const metadata = state.manufacturingNotes[pin.item_id];
        if (
          pin.source_project_id === link.source_project_id &&
          metadata &&
          metadata.notesRevision === source.notesRevision &&
          metadata !== source
        )
          metadata.notesRevision = result.revision;
      }
      source.notesRevision = result.revision;
      source.partNotes = result.notes;
      client.acknowledge(link.source_project_id);
      input.value = result.notes;
      reflect();
      delete wrap.dataset.unsavedPageEdit;
    } catch (error) {
      wrap.dataset.unsavedPageEdit = "";
      if (error.status === 401) ctx.signIn();
      alert.append(error.message, " ", action("Retry", save));
    } finally {
      input.disabled = false;
      wrap.removeAttribute("aria-busy");
    }
  }
  input.addEventListener("change", save);
  wrap.append(label, display, scope, alert);
  return wrap;
}
