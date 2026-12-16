import {
  websiteSettings,
  saveWebsiteSetting,
} from "../website-settings-client.js";
import { readControl } from "../part-page-mode.js";
import { node } from "../workshop-ui.js";
import { action } from "./controls.js";
import { icon } from "./icons.js";

const profiles = ["desktop", "tablet", "phone"];
const captions = { desktop: "Desktop", tablet: "Tablet", phone: "Phone" };
const columns = {
  source: "Vendor",
  assignee: "Assigned to",
  task: "Task status",
  setup: "Setup time",
  machine: "Machine time",
  labor: "Labor time",
  cost: "Vendor cost",
  po: "PO number",
  location: "Location",
};
const defaults = {
  desktop: Object.keys(columns),
  tablet: ["source", "assignee", "task", "po", "location"],
  phone: ["assignee", "task", "location"],
};
const widths = {
  source: 1.4,
  assignee: 1.2,
  task: 1.2,
  po: 0.8,
  location: 1.2,
};
const headers = {
  source: "Source",
  assignee: "Assigned to",
  task: "Task",
  po: "PO",
  location: "Location",
  setup: "Setup / batch",
  machine: "Machine / part",
  labor: "Labor / part",
};
const times = ["setup", "machine", "labor"];

// Keep each editor mounted exactly once. Moving a cell preserves the saved
// value, input listeners, vendor lock and current read/edit mode.
function place(host, cells) {
  cells.forEach((cell, i) => {
    if (host.children[i] !== cell)
      host.insertBefore(cell, host.children[i] || null);
  });
}

export function bindColumns(
  row,
  { line, title, source, assignee, task, measures, options },
) {
  const gutter = node("span");
  const more = node("div", "", "mfg-remainder");
  const po = node("a", "", "mfg-reference"),
    location = node("span", "", "mfg-reference");
  const fields = { source, assignee, task, po, location };
  const entries = Array.from(measures.children);
  const keys = entries.length === 1 ? ["cost"] : times;
  keys.forEach((key, i) => {
    fields[key] = entries[i];
  });
  for (const [key, element] of Object.entries(fields)) {
    element.dataset.label ||= columns[key];
  }
  row.insertBefore(more, line.nextSibling);
  row.showReferences = ({ orderId, number, place }) => {
    po.textContent = number || "";
    if (orderId)
      po.href =
        "/inventory.html?order=" + encodeURIComponent(orderId) + "#orders";
    else po.removeAttribute("href");
    location.textContent = place || "";
  };
  row.hasReference = (key) => !!fields[key].textContent;
  row.showColumns = (names, selected) => {
    const extras = Object.keys(fields).filter(
      (key) =>
        !selected.has(key) &&
        (!["po", "location"].includes(key) || row.hasReference(key)),
    );
    const timing = keys.filter((key) => selected.has(key));
    place(
      measures,
      timing.map((key) => fields[key]),
    );
    measures.hidden = !timing.length;
    measures.style.setProperty("--mfg-count", timing.length || 1);
    place(line, [
      gutter,
      title,
      ...names.map((key) => fields[key]),
      measures,
      options,
    ]);
    place(
      more,
      extras.map((key) => fields[key]),
    );
    // A reference can disappear after cancelling the last linked draft.
    for (const key of ["po", "location"])
      if (!names.includes(key) && !extras.includes(key)) fields[key].remove();
  };
}

export function manufacturingDisplay(section, content) {
  let visible = false;
  const fields = action("Show fields", () => showFields(!visible), {
    read: true,
  });
  fields.classList.add("mfg-fields-toggle");
  fields.setAttribute("aria-pressed", "false");
  function showFields(value = true) {
    visible = value;
    fields.textContent = visible ? "Hide fields" : "Show fields";
    fields.setAttribute("aria-pressed", String(visible));
    apply();
  }
  const saved = () => websiteSettings().manufacturingDisplay ?? null;
  let baseline = saved(),
    layout = baseline ?? defaults;
  const panel = node("div", "", "mfg-display"),
    table = node("table"),
    button = action("Display settings", toggle, { read: true }),
    status = node("span"),
    reset = action("Restore defaults", () => change(defaults), { read: true }),
    done = action("Done", toggle, { read: true });
  button.classList.add("mfg-display-toggle");
  button.prepend(icon("sliders"));
  panel.hidden = true;
  panel.id = "mfg-display-" + crypto.randomUUID();
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", panel.id);
  table.setAttribute("aria-label", "Operation columns by available width");
  const head = table.createTHead().insertRow();
  head.append(node("th", "Operation fields"));
  for (const size of profiles) head.append(node("th", captions[size]));
  const body = table.createTBody();
  const checks = [];
  for (const [key, name] of Object.entries(columns)) {
    const row = body.insertRow();
    row.append(node("th", name));
    for (const size of profiles) {
      const input = readControl(node("input"));
      input.type = "checkbox";
      input.setAttribute(
        "aria-label",
        name + " on " + captions[size].toLowerCase(),
      );
      input.addEventListener("change", () => {
        const next = Object.keys(columns).filter((k) =>
          k === key ? input.checked : layout[size].includes(k),
        );
        change({ ...layout, [size]: next });
      });
      row.insertCell().append(input);
      checks.push({ input, size, key });
    }
  }
  const footer = node("div", "", "mfg-display-footer");
  status.setAttribute("role", "status");
  footer.append(reset, status, done);
  panel.append(
    node(
      "p",
      "Choose the fields shown at each width when Show fields is on. Expand an operation to see every field.",
    ),
    table,
    footer,
  );
  let saving = false;
  function sync() {
    for (const { input, size, key } of checks) {
      input.checked = layout[size].includes(key);
      input.disabled = saving;
    }
    reset.disabled = saving;
    apply();
  }
  async function change(next) {
    if (saving) return;
    saving = true;
    panel.setAttribute("aria-busy", "true");
    status.textContent = "Saving…";
    layout = next;
    sync();
    try {
      const result = await saveWebsiteSetting(
        "manufacturingDisplay",
        next,
        baseline,
      );
      baseline = result.manufacturingDisplay;
      status.textContent = "Saved";
    } catch (error) {
      baseline = saved();
      status.textContent = error.message;
    } finally {
      panel.removeAttribute("aria-busy");
      saving = false;
      layout = baseline ?? defaults;
      sync();
    }
  }
  function toggle() {
    panel.hidden = !panel.hidden;
    button.setAttribute("aria-expanded", String(!panel.hidden));
    if (panel.hidden) button.focus({ preventScroll: true });
    else if (!saving) {
      showFields();
      status.textContent = "";
      baseline = saved();
      layout = baseline ?? defaults;
      sync();
    }
  }
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      toggle();
    }
  });
  const profile = () =>
    getComputedStyle(content).getPropertyValue("--mfg-profile").trim() ||
    "desktop";
  let size;
  const observer = new ResizeObserver(() => {
    if (section.open && profile() !== size) apply();
  });
  observer.observe(section);
  section.addEventListener("toggle", () => {
    if (section.open && !saving) {
      baseline = saved();
      layout = baseline ?? defaults;
      sync();
    }
  });
  function apply() {
    const list = content.querySelector(".mfg-table");
    if (!list) return;
    size = profile();
    panel.dataset.size = size;
    const head = list.querySelector(".mfg-head");
    fields.hidden = !head;
    if (!head) return;
    list.toggleAttribute("data-fields", visible);
    if (!visible) {
      // A single expanded operation uses labeled fields in one column.
      for (const row of list.querySelectorAll("[data-mfg-operation]"))
        row.showColumns([], new Set());
      return;
    }
    const rows = Array.from(list.querySelectorAll("[data-mfg-operation]"));
    const selected = new Set(layout[size]);
    for (const key of ["po", "location"])
      if (!rows.some((row) => row.hasReference(key))) selected.delete(key);
    const names = Object.keys(widths).filter((key) => selected.has(key));
    const showTimes = times.filter((key) => selected.has(key));
    const cost =
      selected.has("cost") && !!list.querySelector(".mfg-vendor-cost");
    const trackCount = Math.max(showTimes.length, Number(cost));
    const tracks = [1.55, ...names.map((key) => widths[key])];
    list.style.setProperty(
      "--mfg-fields",
      tracks.map((n) => "minmax(0," + n + "fr)").join(" "),
    );
    if (trackCount) tracks.push(trackCount);
    list.style.setProperty(
      "--mfg-tracks",
      tracks.map((n) => "minmax(0," + n + "fr)").join(" "),
    );
    const labels = node("div", "", "mfg-measures");
    labels.style.setProperty("--mfg-count", trackCount || 1);
    for (const key of showTimes) labels.append(node("div", headers[key]));
    if (!showTimes.length && cost) labels.append(node("div", "Vendor cost"));
    head.replaceChildren(
      node("div"),
      node("div", "Operation"),
      ...names.map((key) => node("div", headers[key])),
      ...(trackCount ? [labels] : []),
      node("div"),
    );
    for (const row of rows) row.showColumns(names, selected);
  }
  return {
    button,
    fields,
    showFields,
    panel,
    apply,
    show(operations) {
      button.hidden = !operations;
      fields.hidden = !operations;
      if (!operations) {
        panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
      }
    },
  };
}
