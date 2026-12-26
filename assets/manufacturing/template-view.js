import { smallButton } from "../ui.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";
import { hiddenAction, routeRequirement } from "./visibility.js";
import {
  routeActions,
  routeLimit,
  hasDestination,
  templateName,
  stepName,
  vendorName,
  assignee,
  isDraft,
  handoffs,
} from "./template-model.js";

const action = (text, key, variant = "quiet", disabled = false) => {
  const b = smallButton(text, null, variant);
  b.dataset.action = key;
  b.disabled = disabled;
  return b;
};
const group = (classes, ...children) => {
  const div = node("div", "", classes);
  div.append(...children);
  return div;
};
const labeled = (label, control) => {
  const wrap = node("label", label);
  wrap.append(control);
  return wrap;
};
function control(key, value, placeholder, max, list) {
  const input = node(key === "note" ? "textarea" : "input", "", "ui-control");
  if (key === "note") input.rows = 1;
  else input.type = "text";
  input.autocomplete = "off";
  input.value = value;
  input.placeholder = placeholder;
  input.maxLength = max;
  input.dataset.key = key;
  if (list) input.setAttribute("list", "tpl-" + list);
  return input;
}
function textStepCount(t) {
  return t.archived
    ? "Archived"
    : isDraft(t)
      ? "Draft"
      : "Steps · " + t.steps.length;
}

const showStarter = () =>
  featureVisibility().inventory && featureVisibility().purchasing;

function sidebar(templates, t) {
  const names = node("nav", "", "tpl-names");
  names.setAttribute("aria-label", "Templates");
  const choose = node("select", "", "ui-control");
  choose.dataset.key = "choose";
  choose.setAttribute("aria-label", "Choose template");
  const ordered = templates
    .slice()
    .sort((a, b) => Number(a.archived) - Number(b.archived));
  for (const item of ordered) {
    const btn = action("", "choose");
    btn.dataset.id = item.id;
    btn.setAttribute("aria-current", String(t === item));
    btn.append(
      node("strong", templateName(item)),
      node("small", textStepCount(item)),
    );
    names.append(btn);
    choose.append(
      new Option(
        templateName(item) + (item.archived ? " (archived)" : ""),
        item.id,
        false,
        item === t,
      ),
    );
  }
  const newButton = action("New template", "new", "");
  const nav = group("tpl-library", choose, newButton, names);
  if (
    showStarter() &&
    !templates.some(
      (item) => item.name.toLowerCase().trim() === "anodize" && !item.archived,
    )
  )
    nav.append(action("Use anodize starter", "starter"));
  return nav;
}

function meta(t) {
  return group(
    "tpl-meta",
    labeled("Template name", control("name", t.name, "e.g. Black oxide", 80)),
    ...(featureVisibility().purchasing
      ? [
          labeled(
            "Default vendor",
            control("vendor", t.vendor, "Optional", 180, "vendors"),
          ),
        ]
      : []),
    action("Copy template", "copy", ""),
  );
}

function toolbar(t, ed) {
  const steps = action("Steps · " + t.steps.length, "edit-steps");
  const preview = action(
    "Preview handoffs",
    "preview",
    "quiet",
    !t.steps.length,
  );
  steps.setAttribute("aria-pressed", String(!ed.preview));
  preview.setAttribute("aria-pressed", String(ed.preview));
  const commands = ed.preview
    ? node("small", "Sample batch · 10 pcs")
    : group(
        "tpl-row",
        action("Undo", "undo", "quiet", !ed.undo.length),
        action("Add step", "add", "primary", t.steps.length >= routeLimit),
      );
  return group(
    "tpl-row tpl-spread tpl-tools",
    group("tpl-row tpl-tabs", steps, preview),
    commands,
  );
}
function fixedLocation(t, s, place) {
  return s.kind === "deliver"
    ? vendorName(t)
    : place === "Starting location"
      ? "No move"
      : "Stays at " + place;
}

function details(t, s, i, place) {
  const type = node("select", "", "ui-control");
  type.dataset.key = "kind";
  for (const [key, label] of Object.entries(routeActions))
    if (!hiddenAction(key))
      type.append(new Option(label, key, false, s.kind === key));
  const destination = hasDestination(s.kind)
    ? control(
        "place",
        s.place,
        s.kind === "stock" ? "Choose bin on job" : "Choose shelf on job",
        100,
        "shelves",
      )
    : node("span", fixedLocation(t, s, place), "tpl-fixed");
  const fields = group(
    "tpl-fields",
    labeled(
      "Step name",
      control("label", s.label, "What needs to happen?", 100),
    ),
    labeled(
      s.kind === "ready" ? "Follow-up by" : "Assigned to",
      control("owner", s.owner, "Assign on job", 120, "people"),
    ),
    labeled("Action", type),
    labeled(
      s.kind === "stock"
        ? "Stock bin"
        : hasDestination(s.kind)
          ? "Destination"
          : "Parts after",
      destination,
    ),
    labeled(
      "Instructions",
      control("note", s.note, "Optional instructions for this step", 1000),
    ),
  );
  const up = action("↑", "up", "", i === 0),
    down = action("↓", "down", "", i === t.steps.length - 1);
  up.setAttribute("aria-label", "Move step up");
  down.setAttribute("aria-label", "Move step down");
  const full = t.steps.length >= routeLimit;
  const tools = group(
    "tpl-row tpl-spread tpl-local",
    group(
      "tpl-row",
      up,
      down,
      action("Insert below", "after", "quiet", full),
      action("Duplicate", "duplicate", "quiet", full),
      action("Remove", "remove"),
    ),
    action("Done", "done", "primary"),
  );
  const area = group("tpl-edit", fields, tools);
  area.id = "tpl-edit";
  return area;
}

function preview(t, i, flow) {
  const s = t.steps[i],
    f = flow[i],
    next = t.steps[i + 1];
  const read = (label, value) =>
    group("tpl-reading", node("small", label), node("strong", value));
  const rows = group(
    "tpl-readings",
    read("Parts now", f.from),
    read("After completion", f.location),
  );
  if (s.kind === "ready" || f.stock || featureVisibility().purchasing)
    rows.append(
      read(
        s.kind === "ready"
          ? "Follow-up by"
          : f.stock
            ? "Inventory"
            : "Paperwork",
        s.kind === "ready"
          ? s.owner || "Assign on job"
          : f.stock
            ? "10 pcs available"
            : f.papers,
      ),
    );
  return group(
    "tpl-preview",
    group(
      "tpl-row tpl-spread",
      node("strong", assignee(t, s) + " · " + stepName(s)),
      node("small", "Step " + (i + 1) + " of " + t.steps.length),
    ),
    node("div", s.note, "tpl-note"),
    rows,
    group(
      "tpl-row tpl-spread",
      node(
        "small",
        next
          ? "Next · " + assignee(t, next) + " · " + stepName(next)
          : "End of template",
      ),
      next
        ? action("Next step", "next", "primary")
        : action("Back to editor", "edit-steps", ""),
    ),
  );
}

function stepRow(t, s, i, flow, ed) {
  const open = ed.preview ? i === ed.sample : s.id === ed.opened;
  const row = node("button", "", "tpl-grid tpl-step");
  row.type = "button";
  row.dataset.action = "row";
  row.dataset.row = s.id;
  row.setAttribute(ed.preview ? "aria-pressed" : "aria-expanded", String(open));
  if (!ed.preview) {
    row.draggable = true;
    row.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    row.setAttribute(
      "aria-description",
      "Drag to reorder or use Alt and the up or down arrow key.",
    );
    if (open) row.setAttribute("aria-controls", "tpl-edit");
  }
  row.append(
    node("span", i + 1, "tpl-number"),
    node("strong", stepName(s)),
    node("span", assignee(t, s), "tpl-assigned"),
    node("span", flow[i].location, "tpl-dest"),
  );
  const line = group("tpl-line", row);
  line.dataset.index = i;
  if (open && !ed.preview) line.append(details(t, s, i, flow[i].location));
  return line;
}
function content(t, ed) {
  const flow = handoffs(t),
    body = group("tpl-content");
  if (ed.preview) body.append(preview(t, ed.sample, flow));
  if (!t.steps.length)
    body.append(
      group(
        "tpl-row tpl-empty",
        node("span", "No steps yet."),
        action("Add first step", "add", ""),
      ),
    );
  else
    body.append(
      group(
        "tpl-grid tpl-head",
        node("span", "#"),
        node("span", "Step"),
        node("span", "Assigned to"),
        node("span", "Parts after step"),
      ),
    );
  const list = group("tpl-list");
  t.steps.forEach((s, i) => list.append(stepRow(t, s, i, flow, ed)));
  if (ed.removed && !ed.preview)
    list.insertBefore(
      group(
        "tpl-row tpl-spread tpl-removed",
        node("span", "Removed “" + ed.removed.title + "”"),
        action("Undo removal", "undo"),
      ),
      list.children[ed.removed.index] || null,
    );
  body.append(list);
  return body;
}
export function suggestions(root, store) {
  const values = {
    people: store.team.people.filter((x) => !x.archived).map((x) => x.name),
    vendors: store.team.vendors.filter((x) => !x.archived).map((x) => x.name),
    shelves: store.templates.flatMap((t) =>
      t.steps.map((s) => s.place.trim()).filter(Boolean),
    ),
  };
  for (const [key, list] of Object.entries(values)) {
    let options = root.querySelector("#tpl-" + key);
    if (!options) {
      options = node("datalist");
      options.id = "tpl-" + key;
      root.append(options);
    }
    options.replaceChildren(
      ...[...new Set(list)].map((value) => new Option(value, value)),
    );
  }
}

export function drawTemplates(root, store, t, ed) {
  if (!t) {
    root.replaceChildren(
      group(
        "tpl-row tpl-empty",
        action("New template", "new", "primary"),
        ...(showStarter()
          ? [action("Use anodize starter", "starter", "")]
          : []),
      ),
    );
    return;
  }
  const requirement = routeRequirement(t.steps, t.vendorId || t.vendor);
  if (requirement) {
    root.replaceChildren(
      group(
        "tpl-layout",
        sidebar(store.templates, t),
        group("tpl-main", node("p", requirement)),
      ),
    );
    return;
  }
  const footer = group(
    "tpl-row tpl-spread tpl-footer",
    node("small", "Changes apply to new batches only"),
    action(t.archived ? "Restore template" : "Archive template", "archive"),
  );
  const pane = group("tpl-pane", meta(t), toolbar(t, ed), content(t, ed));
  if (t.archived) pane.inert = true;
  root.replaceChildren(
    group(
      "tpl-layout",
      sidebar(store.templates, t),
      group("tpl-main", pane, footer),
    ),
  );
  suggestions(root, store);
}

// Typing must not rebuild the input or move its caret.
export function syncTemplates(root, t, ed) {
  const selected = root.querySelector(".tpl-names [aria-current=true]");
  selected.querySelector("strong").textContent = templateName(t);
  selected.querySelector("small").textContent = textStepCount(t);
  root.querySelector("[data-key=choose] option:checked").textContent =
    templateName(t);
  const undo = root.querySelector("[data-action=undo]");
  if (undo) undo.disabled = !ed.undo.length;
  root.querySelector(".tpl-removed")?.remove();
  if (ed.preview) {
    root.querySelector(".tpl-content").replaceWith(content(t, ed));
    return;
  }
  const flow = handoffs(t);
  root.querySelectorAll(".tpl-step").forEach((row, i) => {
    const s = t.steps[i];
    row.querySelector("strong").textContent = stepName(s);
    row.querySelector(".tpl-assigned").textContent = assignee(t, s);
    row.querySelector(".tpl-dest").textContent = flow[i].location;
    const fixed = row.nextElementSibling?.querySelector(".tpl-fixed");
    if (fixed) fixed.textContent = fixedLocation(t, s, flow[i].location);
  });
}
