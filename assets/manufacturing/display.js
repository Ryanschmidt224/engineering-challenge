import {
  websiteSettings,
  saveWebsiteSetting,
} from "../website-settings-client.js";
import { node } from "../workshop-ui.js";
import { featureVisibility } from "../feature-visibility.js";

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

export const batchesAvailable = () =>
  featureVisibility().production && featureVisibility().team;
export const showBatches = () =>
  batchesAvailable() && websiteSettings().manufacturingBatches === true;

function available(key) {
  const flags = featureVisibility();
  if (["source", "cost"].includes(key)) return flags.purchasing;
  if (key === "po") return flags.purchasing && batchesAvailable();
  if (key === "assignee") return flags.team;
  if (["task", "location"].includes(key)) return batchesAvailable();
  return true;
}

// Keep existing per-width choices when moving from an inline editor to a dialog.
export function displayFields(width = window.innerWidth) {
  const layout = websiteSettings().manufacturingDisplay ?? defaults;
  if (profiles.includes(width)) return new Set(layout[width].filter(available));
  const rem =
    parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const profile =
    width <= 36 * rem ? "phone" : width <= 52 * rem ? "tablet" : "desktop";
  return new Set(layout[profile].filter(available));
}

export function initManufacturingDisplay(anchor, initial) {
  const panel = window.BSUI.section({
    title: "Manufacturing display",
    role: "manufacturing-display",
  });
  panel.root.id = "manufacturing-display";
  panel.aside.remove();
  anchor.before(panel.root);
  const host = node("div", "", "of-display"),
    show = node("label"),
    batches = node("input"),
    table = node("table"),
    footer = node("div", "", "of-toolbar"),
    status = node("span", "", "of-note"),
    reset = window.BSUI.button(
      "Restore field defaults",
      () => change("manufacturingDisplay", null),
      {
        variant: "quiet",
        small: true,
      },
    );
  batches.type = "checkbox";
  batches.onchange = () => change("manufacturingBatches", batches.checked);
  show.append(batches, node("span", "Show batches"));
  table.setAttribute("aria-label", "General fields by available width");
  const head = table.createTHead().insertRow();
  head.append(node("th", "General fields"));
  for (const size of profiles) head.append(node("th", captions[size]));
  const body = table.createTBody();
  const checks = [];
  const rows = new Map();
  let baseline = initial,
    saving = false;
  const layout = () => baseline.manufacturingDisplay ?? defaults;
  for (const [key, name] of Object.entries(columns)) {
    const row = body.insertRow();
    const label = node("th", name);
    label.scope = "row";
    row.append(label);
    rows.set(key, row);
    for (const size of profiles) {
      const input = node("input");
      input.type = "checkbox";
      input.setAttribute("aria-label", name + " on " + size);
      input.onchange = () => {
        const current = layout();
        const next = Object.keys(columns).filter((k) =>
          k === key ? input.checked : current[size].includes(k),
        );
        change("manufacturingDisplay", { ...current, [size]: next });
      };
      row.insertCell().append(input);
      checks.push({ input, size, key });
    }
  }
  status.setAttribute("role", "status");
  footer.append(reset, status);
  const batchGuide = node(
    "p",
    "Track separate quantities of a part through manufacturing. Hiding Batches keeps existing batch records.",
    "of-note",
  );
  function visibility() {
    show.hidden = batchGuide.hidden = !batchesAvailable();
    for (const [key, row] of rows) row.hidden = !available(key);
  }
  window.addEventListener("feature-visibility-changed", visibility);
  visibility();
  host.append(
    show,
    batchGuide,
    node(
      "p",
      "Choose which fields appear first on the General tab of each operation. The remaining fields stay available in the operation.",
      "of-note",
    ),
    table,
    footer,
  );
  panel.body.append(host);

  function sync() {
    batches.checked = baseline.manufacturingBatches === true;
    for (const { input, size, key } of checks)
      input.checked = layout()[size].includes(key);
  }

  // Save just the changed preference. Owner, template and field editors may
  // have unrelated, unsaved work on this page.
  async function change(key, value) {
    if (saving) return;
    saving = true;
    host.inert = true;
    host.setAttribute("aria-busy", "true");
    status.textContent = "Saving…";
    try {
      baseline = await saveWebsiteSetting(key, value, baseline[key]);
      status.textContent = "Saved";
    } catch (error) {
      if (error.status === 409) baseline = websiteSettings();
      status.textContent = error.message;
    } finally {
      sync();
      host.inert = false;
      host.removeAttribute("aria-busy");
      saving = false;
    }
  }
  function locate() {
    if (location.hash !== "#manufacturing-display") return;
    panel.root.open = true;
    requestAnimationFrame(() => panel.root.scrollIntoView());
  }
  window.addEventListener("hashchange", locate);
  sync();
  locate();
  return (updated) => {
    if (saving) return;
    baseline = updated;
    status.textContent = "";
    sync();
  };
}
