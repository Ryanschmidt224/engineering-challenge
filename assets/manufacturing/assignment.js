import { node } from "../workshop-ui.js";
import { field, select } from "./controls.js";

const newName = "__new_assignment__";

export function assignmentControl(ctx, draft, op, changed) {
  const key = op.source === "outside" ? "vendor" : "assignee";
  const label = key === "vendor" ? "Choose vendor" : "Choose person";
  const storageKey =
    "bs-manufacturing-assignments:" + ctx.projectId + ":" + key;
  const names = new Map();
  const remember = (name) => {
    if (typeof name === "string" && name.trim() && name !== newName)
      names.set(name.trim().toLowerCase(), name.trim());
  };
  function loadNames() {
    try {
      const remembered = JSON.parse(localStorage.getItem(storageKey) || "[]");
      if (Array.isArray(remembered)) remembered.forEach(remember);
    } catch {}
    for (const item of ctx.client.state?.items || []) {
      for (const operation of item.fields?.manufacturing?.operations || [])
        remember(operation[key]);
    }
    for (const operation of draft.plan.operations) remember(operation[key]);
  }
  function sync() {
    loadNames();
    const options = [...names.values()].sort((a, b) => a.localeCompare(b));
    const current = op[key] || "";
    if (current && !options.includes(current)) options.push(current);
    picker.replaceChildren();
    for (const [value, text] of [
      ["", label],
      ...options.map((name) => [name, name]),
      [newName, "Enter new name…"],
    ]) {
      const option = node("option", text);
      option.value = value;
      picker.append(option);
    }
    picker.value = current;
  }
  const picker = select("Assigned to", [], "", (value) => {
    if (value !== newName) {
      changed(value);
      return;
    }
    const max = key === "vendor" ? 180 : 120;
    const input = field(
      label === "Choose vendor" ? "Vendor name" : "Person name",
      "",
      null,
      { max },
    );
    input.placeholder =
      key === "vendor" ? "Type vendor name" : "Type person’s name";
    let finished = false;
    function finish(save, focus) {
      if (finished) return;
      finished = true;
      const typed = input.value.trim();
      if (save && typed && typed !== newName) {
        const name = names.get(typed.toLowerCase()) || typed;
        remember(name);
        try {
          localStorage.setItem(
            storageKey,
            JSON.stringify([...names.values()].slice(-100)),
          );
        } catch {}
        changed(name);
      }
      sync();
      input.replaceWith(picker);
      if (focus) picker.focus();
    }
    input.addEventListener("blur", () => finish(true, false));
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== "Escape") return;
      event.preventDefault();
      finish(event.key === "Enter", true);
    });
    picker.replaceWith(input);
    input.focus();
  });
  picker.addEventListener("focus", sync);
  sync();
  return picker;
}
