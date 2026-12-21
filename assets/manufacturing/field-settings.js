import { batchesAvailable } from "./display.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";
import { beginActivity } from "../activity-feedback.js";
import {
  loadWebsiteSettings,
  saveWebsiteSetting,
} from "../website-settings-client.js";
import { operationTypes } from "./model.js";
import {
  defaultOperationFields,
  normalizeOperationFields,
} from "./spec-model.js";

const types = [
  ["text", "Text"],
  ["number", "Number"],
  ["dropdown", "Dropdown"],
  ["checkbox", "Checkbox"],
  ["document", "Document"],
];
const button = (label, run, variant = "quiet") =>
  window.BSUI.button(label, run, { variant, small: true });
const normalized = (text) => text.trim().replace(/\s+/g, " ").toLowerCase();
const find = (items, title) =>
  items.find((item) => normalized(item.title) === normalized(title));
function control(tag, label) {
  const el = node(tag, "", "ui-control");
  el.setAttribute("aria-label", label);
  return el;
}
function select(label, options, value, change) {
  const input = control("select", label);
  for (const [id, text] of options) input.add(new Option(text, id));
  input.value = value;
  input.onchange = () => change(input.value);
  return input;
}
function checkbox(label, checked, change) {
  const wrap = node("label", "", "of-check"),
    input = node("input");
  input.type = "checkbox";
  input.setAttribute("aria-label", label);
  input.checked = checked;
  input.onchange = () => change(input.checked);
  wrap.append(input, node("span", label));
  return wrap;
}
function labeled(label, input) {
  const wrap = node("label", "", "of-control");
  wrap.append(node("span", label), input);
  return wrap;
}

function fieldRow(field, index, list, edit) {
  const row = node("div", "", "of-row"),
    name = control("input", "Field name"),
    tools = node("div", "", "of-tools"),
    defaultSlot = node("div", "", "of-default");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Field " + (index + 1));
  name.maxLength = 80;
  name.placeholder = "Field name";
  name.value = field.label;
  name.oninput = () => edit.set(field, "label", name.value);
  const type = select("Field type", types, field.type, (value) => {
    if (field.type === value) return;
    field.type = value;
    field.defaultValue = "";
    field.options = [];
    edit.redraw(index, value === "dropdown" ? "textarea" : "select");
  });
  function drawDefault() {
    const set = (value) => edit.set(field, "defaultValue", value);
    let input;
    if (field.type === "document") {
      input = node("span", "Select a PDF on the part", "of-note");
    } else if (["dropdown", "checkbox"].includes(field.type)) {
      const choices =
        field.type === "dropdown"
          ? field.options.map((value) => [value, value])
          : [
              ["yes", "Yes"],
              ["no", "No"],
            ];
      input = select(
        "Default value",
        [["", "No default"], ...choices],
        field.defaultValue,
        set,
      );
    } else {
      input = control("input", "Default value");
      input.maxLength = 300;
      if (field.type === "number") {
        input.type = "number";
        input.step = "any";
      }
      input.placeholder = "No default";
      input.value = field.defaultValue;
      input.oninput = () => set(input.value);
    }
    defaultSlot.replaceChildren(labeled("Default", input));
  }
  drawDefault();
  const move = (direction) => {
    const to = index + direction;
    if (to < 0 || to >= list.length) return;
    list.splice(index, 1);
    list.splice(to, 0, field);
    edit.redraw(to);
  };
  for (const [direction, title] of [
    [-1, "Move up"],
    [1, "Move down"],
  ]) {
    const arrow = button(direction < 0 ? "↑" : "↓", () => move(direction));
    arrow.disabled = !list[index + direction];
    arrow.title = title;
    arrow.setAttribute("aria-label", title);
    tools.append(arrow);
  }
  tools.append(
    button("Remove", () => {
      list.splice(index, 1);
      edit.redraw(Math.min(index, list.length - 1));
    }),
  );
  row.onkeydown = (event) => {
    if (event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      move(event.key === "ArrowUp" ? -1 : 1);
    }
  };
  const flags = node("div", "", "of-flags");
  flags.append(
    checkbox("Required", field.required, (v) => edit.set(field, "required", v)),
  );
  if (featureVisibility().purchasing)
    flags.append(
      checkbox("Share on PO", field.share, (v) => edit.set(field, "share", v)),
    );
  row.append(
    labeled("Name", name),
    labeled("Type", type),
    defaultSlot,
    flags,
    tools,
  );
  if (field.type === "dropdown") {
    const options = control("textarea", "Dropdown choices");
    options.rows = 2;
    options.placeholder = "One choice per line.";
    options.value = field.options.join("\n");
    options.oninput = () => {
      const values = options.value
        .split("\n")
        .map((text) => text.trim())
        .filter(Boolean);
      if (!values.includes(field.defaultValue)) field.defaultValue = "";
      edit.set(field, "options", values);
      drawDefault();
    };
    const caption = node("label", "", "of-options");
    caption.append(node("span", "Choices · one per line"), options);
    row.append(caption);
  }
  return row;
}

// This editor owns an independent draft. Saving fields must not publish a
// half-written project owner, tag, or workflow template on the same page.
export function initOperationFields(parent, initial) {
  const panel = window.BSUI.section({
    title: "Operation fields",
    role: "operation-fields",
  });
  panel.root.id = "operation-fields";
  panel.aside.remove();
  // Field defaults also apply to manual operations, even without batch templates.
  function placeFields() {
    if (batchesAvailable()) {
      if (!parent.contains(panel.root))
        parent.querySelector(":scope > .ui-section__body").prepend(panel.root);
      if (panel.root.open) parent.open = true;
    } else if (!panel.root.isConnected || parent.contains(panel.root)) {
      parent.before(panel.root);
    }
  }
  window.addEventListener("feature-visibility-changed", placeFields);
  placeFields();
  const host = node("div", "", "of-host"),
    toolbar = node("div", "", "of-toolbar"),
    rows = node("div"),
    notice = node("span", "", "of-note"),
    footer = node("div", "", "of-toolbar");
  notice.setAttribute("role", "status");
  panel.body.append(host);
  const defaults = defaultOperationFields();
  let baseline = initial ?? defaults,
    draft = structuredClone(baseline),
    title = draft[0]?.title || operationTypes[0],
    dirty = false,
    conflict = false;
  const save = button("Save fields", () => commit(false), "primary");
  const discard = button("Discard changes", () => {
    draft = structuredClone(baseline);
    status(false);
    draw();
  });
  const refresh = button("Reload fields", () => commit(true));
  footer.append(save, discard, refresh, notice);
  const explanation = node("p", "", "of-note");
  host.append(toolbar, explanation, rows, footer);
  function status(changed, text = "") {
    dirty = changed;
    save.disabled = !dirty || conflict;
    discard.hidden = !dirty || conflict;
    refresh.hidden = !conflict;
    panel.count.textContent = dirty ? "Unsaved changes" : "";
    if (!conflict) notice.textContent = text;
  }
  function redraw(index, target = "input") {
    status(true);
    draw();
    rows.querySelectorAll(".of-row")[index]?.querySelector(target)?.focus();
  }
  const edit = {
    redraw,
    set(field, key, value) {
      field[key] = value;
      status(true);
    },
  };
  function custom() {
    const input = control("input", "New operation name");
    input.placeholder = "New operation name";
    input.maxLength = 80;
    const add = () => {
      const name = input.value.trim().replace(/\s+/g, " ");
      if (!name) return input.focus();
      const builtin = operationTypes.find(
        (item) => normalized(item) === normalized(name),
      );
      title = find(draft, name)?.title || builtin || name;
      if (!builtin && !find(draft, title)) {
        draft.push({ title, fields: [] });
        status(true);
      }
      draw();
    };
    input.onkeydown = (event) => {
      if (event.key === "Enter") add();
      else if (event.key === "Escape") draw();
    };
    toolbar.replaceChildren(
      input,
      button("Add operation name", add, ""),
      button("Cancel", draw),
    );
    input.focus();
  }
  function draw() {
    const { purchasing } = featureVisibility();
    host.classList.toggle("of-no-sharing", !purchasing);
    explanation.textContent = purchasing
      ? "Defaults apply when adding an operation. Shared fields appear on the PO and vendor portal. Leave Share on PO unchecked for internal details."
      : "Defaults apply when adding an operation.";
    const names = [...operationTypes];
    for (const item of draft)
      if (!names.some((name) => normalized(name) === normalized(item.title)))
        names.push(item.title);
    title =
      names.find((name) => normalized(name) === normalized(title)) || names[0];
    const group = find(draft, title),
      standard = find(defaults, title),
      list = group?.fields || [];
    const picker = select(
      "Operation",
      names.map((name) => [name, name]),
      title,
      (name) => {
        title = name;
        draw();
      },
    );
    const add = button(
      "Add field",
      () => {
        if (!group) draft.push({ title, fields: list });
        list.push({
          id: crypto.randomUUID(),
          label: "",
          type: "text",
          defaultValue: "",
          options: [],
          required: false,
          share: false,
        });
        redraw(list.length - 1);
      },
      "",
    );
    add.disabled = list.length >= 24 || (!group && draft.length >= 40);
    const customButton = button("Custom operation", custom);
    customButton.disabled = draft.length >= 40;
    toolbar.replaceChildren(labeled("Operation", picker), add, customButton);
    if (standard)
      toolbar.append(
        button("Restore defaults", () => {
          if (group) group.fields = structuredClone(standard.fields);
          else draft.push(structuredClone(standard));
          redraw();
        }),
      );
    if (group)
      toolbar.append(
        button("Remove fields", () => {
          draft.splice(draft.indexOf(group), 1);
          redraw();
        }),
      );
    rows.replaceChildren();
    if (!list.length) {
      rows.append(node("p", "No default fields for " + title + ".", "of-note"));
      return;
    }
    const headings = node("div", "", "of-head");
    for (const text of ["Name", "Type", "Default", "Required"])
      headings.append(node("span", text));
    if (purchasing) headings.append(node("span", "Share on PO"));
    rows.append(headings);
    list.forEach((field, index) =>
      rows.append(fieldRow(field, index, list, edit)),
    );
  }
  async function commit(reload) {
    if (
      reload &&
      !(await window.BSDialogs.confirm(
        "Discard field edits and load the latest operation fields?",
        { title: "Reload fields?", confirmLabel: "Reload fields" },
      ))
    )
      return;
    const finish = beginActivity(
      host,
      reload ? "Loading fields…" : "Saving fields…",
    );
    host.inert = true;
    try {
      if (!reload) {
        for (const group of draft) {
          try {
            normalizeOperationFields([group]);
          } catch (error) {
            title = group.title;
            draw();
            throw Error(title + " · " + error.message);
          }
        }
      }
      const latest = reload
        ? await loadWebsiteSettings()
        : await saveWebsiteSetting(
            "operationFields",
            normalizeOperationFields(draft),
            baseline,
          );
      baseline = latest.operationFields;
      draft = structuredClone(baseline);
      conflict = false;
      status(false, reload ? "Fields reloaded." : "Fields saved.");
      draw();
    } catch (error) {
      conflict = conflict || error.status === 409;
      notice.textContent = error.message;
      status(true, error.message);
    } finally {
      finish();
      host.inert = false;
    }
  }
  function locate() {
    if (location.hash !== "#operation-fields") return;
    if (batchesAvailable()) parent.open = true;
    panel.root.open = true;
    requestAnimationFrame(() => panel.root.scrollIntoView());
  }
  window.addEventListener("beforeunload", (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = "";
  });
  window.addEventListener("hashchange", locate);
  window.addEventListener("feature-visibility-changed", draw);
  status(false);
  draw();
  locate();
}
