import { node } from "../workshop-ui.js";
import { action } from "./controls.js";

// One revision-aware queue for edits that don't transfer work or move stock.
// A response must never overwrite text typed while the write was in flight.
export function orderAutosave({
  host,
  notes,
  noteWrap,
  readOrder,
  save,
  signIn,
}) {
  let timer, writing;
  const inputs = new Map();
  const error = node("div", "", "wo-error");
  error.hidden = true;
  error.setAttribute("role", "alert");
  noteWrap.after(error);
  const number = (input) => (input.value === "" ? null : input.valueAsNumber);
  const value = (input) =>
    input.type === "number" ? number(input) : input.value.trim();
  const saved = (job, key, id) => {
    const row = id ? job.operations.find((op) => op.id === id) : job;
    return row?.[key] ?? (key === "notes" || key === "note" ? "" : null);
  };
  function changes() {
    const job = readOrder();
    const patch = {};
    for (const [key, { input, id }] of inputs) {
      if (!input.validity.valid || value(input) !== saved(job, key, id)) {
        if (id) patch.opId = id;
        patch[key] = value(input);
      }
    }
    return Object.keys(patch).length ? patch : null;
  }
  function reflect() {
    const job = readOrder();
    for (const [key, { reading, id }] of inputs) {
      const raw = saved(job, key, id);
      const text =
        key === "actualCost" && raw != null
          ? "$" + raw.toFixed(2)
          : String(raw ?? "");
      reading.textContent = text || "—";
      reading.title = text;
    }
  }
  function mark() {
    clearTimeout(timer);
    const dirty = !!changes();
    noteWrap.toggleAttribute("data-unsaved-page-edit", dirty || !!writing);
    if (dirty && !writing) timer = setTimeout(flush, 550);
    else if (!dirty) error.hidden = true;
  }
  function bind(id, { input, reading }, key = "note") {
    inputs.set(key, { id, input, reading });
    input.oninput = mark;
    input.onchange = () => flush();
  }
  bind(null, notes, "notes");
  async function persist() {
    try {
      let patch;
      while ((patch = changes())) {
        for (const field of inputs.values())
          if (!field.input.reportValidity()) return false;
        const job = await save(patch);
        for (const key of Object.keys(patch)) {
          if (key === "opId") continue;
          if (saved(job, key, inputs.get(key).id) !== patch[key])
            throw Error("Refresh the order to check the saved changes.");
        }
        reflect();
      }
      error.hidden = true;
      return true;
    } catch (reason) {
      if (reason.status === 401) signIn();
      error.hidden = false;
      error.replaceChildren(
        reason.message + " ",
        action("Retry save", flush),
        action("Discard changes", () => {
          for (const [key, { input, id }] of inputs)
            input.value = saved(readOrder(), key, id) ?? "";
          mark();
        }),
      );
      return false;
    }
  }
  async function flush() {
    clearTimeout(timer);
    if (writing) return writing;
    if (!changes()) return true;
    if (!host.isConnected || notes.input.readOnly || host.inert) return false;
    error.hidden = true;
    noteWrap.toggleAttribute("data-unsaved-page-edit", true);
    writing = persist().finally(() => {
      writing = null;
      noteWrap.toggleAttribute("data-unsaved-page-edit", !!changes());
    });
    return writing;
  }
  return {
    bind,
    flush,
    get pending() {
      return !!writing || !!changes();
    },
    clearOperation() {
      for (const [key, entry] of inputs) if (entry.id) inputs.delete(key);
    },
    stop() {
      clearTimeout(timer);
    },
  };
}
