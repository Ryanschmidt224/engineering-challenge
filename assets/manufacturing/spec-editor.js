import { node } from "../workshop-ui.js";
import { websiteSettings } from "../website-settings-client.js";
import { cadDrawings } from "../project-cad-drawings.js";
import { fileLink } from "../project-information.js";
import { action, edit, field, select, stamp } from "./controls.js";
import {
  asksForCerts,
  earlierMaterialField,
  isVerified,
  materialCerts,
  specIssues,
  specsFor,
} from "./spec-model.js";

const defaults = (title) => specsFor(title, websiteSettings().operationFields);
const titleKey = (title) => title.trim().replace(/\s+/g, " ").toLowerCase();
const sameTitle = (a, b) => titleKey(a) === titleKey(b);

export function hasSpecEdits(op, title) {
  const spec = op.specs;
  if (!spec || sameTitle(op.title, title)) return false;
  return Boolean(
    spec.drawingId ||
    spec.fields.some((row) => row.seeDrawing || row.value !== row.defaultValue),
  );
}

function unverify(spec) {
  delete spec.verified;
  delete spec.verify;
}

export function setOperationSpecs(op, oldTitle, ctx, item) {
  if (oldTitle !== undefined && sameTitle(oldTitle, op.title)) return;
  // Copies keep their field snapshot, but each needs its own verification.
  if (oldTitle === undefined && op.specs) {
    unverify(op.specs);
    if (ctx && item) {
      // A saved PDF can have been removed after the source operation ran.
      const available = new Set(
        (cadDrawings(ctx.client.state).get(item.id) || []).map(
          ({ file }) => file.id,
        ),
      );
      if (!available.has(op.specs.drawingId)) op.specs.drawingId = "";
      for (const doc of op.specs.fields)
        if (doc.type === "document" && !available.has(doc.value))
          doc.value = "";
    }
    return;
  }
  const spec = defaults(op.title);
  if (spec) op.specs = spec;
  else delete op.specs;
}

function checkbox(name, change) {
  const input = field(name, "", null, { kind: "checkbox" });
  input.addEventListener("change", () => change(input.checked));
  const label = edit(node("label", "", "spec-check"));
  const text = node("span", name);
  label.append(input, text);
  return { input, label, text };
}

function drawingTitle({ file, row, latest }) {
  const time = new Date(row.created_at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  });
  return [file.name, latest ? "Latest" : "", time].filter(Boolean).join(" · ");
}

function valueField(row, drawings, change) {
  const { label, type, value } = row;
  if (type === "document") {
    const options = [
      ["", drawings.length ? "Select PDF…" : "No saved drawings"],
    ];
    if (value && !drawings.some(({ file }) => file.id === value))
      options.push([value, "Drawing removed"]);
    for (const drawing of drawings)
      options.push([drawing.file.id, drawingTitle(drawing)]);
    return select(label, options, value, change);
  }
  if (type === "dropdown")
    return select(
      label,
      [["", "Select…"], ...row.options.map((v) => [v, v])],
      value,
      change,
    );
  if (asksForCerts(row)) {
    const group = node("fieldset", "", "spec-answer");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", materialCerts);
    // Neither answer is selected on an unanswered setup. Explicit No is a
    // saved purchasing instruction, unlike leaving this optional field blank.
    for (const answer of ["yes", "no"]) {
      const button = action(yesNo(answer), () => {
        change(answer);
        for (const choice of group.children)
          choice.setAttribute("aria-pressed", String(choice === button));
      });
      button.setAttribute("aria-pressed", String(value === answer));
      group.append(button);
    }
    return group;
  }
  if (type === "checkbox") {
    const flag = checkbox(label, (checked) => change(checked ? "yes" : "no"));
    flag.input.checked = value === "yes";
    flag.input.indeterminate = !value;
    flag.text.textContent = yesNo(value);
    flag.input.addEventListener(
      "change",
      () => (flag.text.textContent = yesNo(row.value)),
    );
    return flag.label;
  }
  const numeric = type === "number";
  const input = field(label, value, null, {
    kind: numeric ? "number" : "text",
    max: numeric ? 64 : 500,
  });
  input.removeAttribute("min");
  input.removeAttribute("max");
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      input.blur();
    }
  });
  input.addEventListener("change", () => {
    if (numeric && input.value.length > 64)
      input.setCustomValidity("Use up to 64 characters.");
    if (!input.reportValidity()) {
      input.setCustomValidity("");
      input.value = row.value;
      return;
    }
    input.value = input.value.trim();
    change(input.value);
  });
  return input;
}

const yesNo = (value) =>
  value === "yes" ? "Yes" : value === "no" ? "No" : "Unset";

export function operationSpecs({ ctx, item, draft, op }) {
  // Legacy operations only adopt current defaults when deliberately edited.
  const spec = op.specs ?? defaults(op.title);
  if (!spec?.fields.length) return document.createDocumentFragment();
  const drawings = cadDrawings(ctx.client.state).get(item.id) || [];
  const files = drawings.map(({ file }) => ({
    fileId: file.id,
    name: file.name,
  }));
  const docs = new Map(drawings.map((record) => [record.file.id, record]));
  const panel = node("div", "", "mfg-specs");
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", op.title + " specifications");
  const top = node("div", "", "spec-actions");
  const grid = node("div", "", "spec-grid");
  const message = node("span", "", "spec-status");
  message.setAttribute("role", "status");
  const notice = node("span", "", "spec-problem");
  const manage = edit(node("a", "Edit defaults"));
  manage.href = "/website-settings.html#operation-fields";
  manage.target = "_blank";
  manage.rel = "noopener";
  const useDefaults = action("Apply defaults", () => save());
  useDefaults.title = "Use these defaults for this existing operation.";
  top.append(node("strong", "Specifications"), useDefaults);
  const visible = spec.fields.filter((row) => !earlierMaterialField(row));
  const eligible = visible.filter((row) => row.type !== "document");
  const all = checkbox("See Drawing for all", (checked) => {
    for (const row of eligible) row.seeDrawing = checked;
    save();
  });
  if (eligible.length) top.append(all.label);
  top.append(manage);
  panel.append(top, grid);
  // Retain legacy values on the original setup. Make any shared values
  // visible to purchasing without letting bulk drawing edits change them.
  const retained = spec.fields.filter(
    (row) => earlierMaterialField(row) && (row.value || row.seeDrawing),
  );
  for (const row of retained)
    panel.append(
      node(
        "div",
        (row.share ? "Saved for PO · " : "Internal · ") +
          row.label +
          " · " +
          (row.seeDrawing ? "See Drawing" : row.value),
        "spec-status",
      ),
    );
  panel.append(notice, message);

  const primary = spec.fields.find((row) => row.type === "document") || {
    label: "Drawing",
    type: "document",
    value: spec.drawingId,
  };
  const updates = [];
  function addRow(row) {
    const documentField = row.type === "document";
    const line = node("div", "", "spec-line");
    const certs = asksForCerts(row);
    const caption = certs ? materialCerts : row.label;
    const name = node(
      certs ? "span" : "label",
      caption + (row.required ? " *" : ""),
      "spec-label",
    );
    if (row.required) name.title = "Required";
    if (!row.share && row.id) name.append(node("small", "Internal"));
    const value = node("div", "", "spec-value");
    const input = valueField(row, drawings, (next) => {
      if (row.value === next) return;
      row.value = next;
      if (row === primary) spec.drawingId = next;
      save();
    });
    const control = input.querySelector("input") || input;
    if (!certs) {
      control.id = "spec-" + crypto.randomUUID();
      name.htmlFor = control.id;
      control.setAttribute("aria-required", String(!!row.required));
    }
    if (sameTitle(op.title, "Order material") && row.id === "quantity")
      control.classList.add("spec-quantity");
    const editor = edit(node("div"));
    editor.append(input);
    const read = node("span", "", "mfg-read-cell");
    const override = edit(node("span", "See Drawing", "spec-drawing"));
    value.append(editor, read, override);
    line.append(name, value);
    const toggle = checkbox("See Drawing", (checked) => {
      row.seeDrawing = checked;
      save();
    });
    toggle.input.setAttribute("aria-label", "See Drawing for " + caption);
    const download = node("span");
    line.append(documentField ? download : toggle.label);
    grid.append(line);

    function update() {
      const see = !documentField && !!row.seeDrawing;
      control.disabled = see;
      editor.hidden = see;
      override.hidden = !see;
      toggle.input.checked = see;
      const record = documentField ? docs.get(row.value) : null;
      const file = record?.file;
      const label = documentField
        ? file?.name || (row.value ? "Drawing removed" : "")
        : row.type === "checkbox"
          ? yesNo(row.value)
          : row.value;
      read.textContent = see ? "See Drawing" : label || "—";
      if (documentField && file?.id !== download.dataset.fileId) {
        download.replaceChildren();
        if (file) download.dataset.fileId = file.id;
        else {
          delete download.dataset.fileId;
          control.removeAttribute("title");
        }
        if (file) {
          const link = fileLink(ctx, file);
          link.textContent = "Download PDF";
          link.title = drawingTitle(record);
          link.setAttribute("aria-description", link.title);
          control.title = link.title;
          download.append(link);
        }
      }
    }
    updates.push(update);
    update();
  }
  for (const row of visible) addRow(row);
  if (!spec.fields.includes(primary)) addRow(primary);

  function save() {
    unverify(spec);
    op.specs = spec;
    for (const update of updates) update();
    draft.save();
  }

  // Text edits are saved on change. Never show the old check for a value
  // while it is being typed, even before the field loses focus.
  let typing = false;
  grid.addEventListener("input", (event) => {
    if (!event.target.matches('input[type="text"], input[type="number"]'))
      return;
    typing = true;
    panel.update();
  });
  grid.addEventListener("focusout", () => {
    if (typing) {
      typing = false;
      panel.update();
    }
  });
  panel.update = () => {
    panel.toggleAttribute("data-page-edit", !op.specs);
    useDefaults.hidden = !!op.specs;
    const count = eligible.filter((row) => row.seeDrawing).length;
    all.input.checked = count === eligible.length;
    all.input.indeterminate = count > 0 && !all.input.checked;
    const active = op.specs || spec;
    const issues = specIssues(active, files);
    notice.textContent = issues.join(" ");
    notice.hidden = issues.length === 0;
    // An earlier setup check remains part of its history. Changes invalidate
    // that check and the operator now verifies the drawing on the work order.
    message.hidden = !active.verified || typing;
    if (!message.hidden)
      message.textContent = isVerified(active, files)
        ? "Previously verified by " +
          active.verified.by +
          " · " +
          stamp(active.verified.at)
        : "Drawing changed since setup verification.";
  };
  panel.update();
  return panel;
}
