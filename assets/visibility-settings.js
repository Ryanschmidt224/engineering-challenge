import { node } from "./workshop-ui.js";
import {
  saveWebsiteSetting,
  websiteSettings,
} from "./website-settings-client.js";

export function initVisibilitySettings(anchor, initial) {
  const panel = window.BSUI.section({
    title: "Inventory and purchasing",
    role: "inventory-purchasing",
    open: true,
  });
  panel.root.id = "inventory-purchasing";
  panel.aside.remove();
  const host = node("div", "", "of-display"),
    status = node("span", "", "of-note");
  status.setAttribute("role", "status");
  const controls = new Map();
  let baseline = initial,
    saving = false;
  for (const [key, title] of [
    ["showInventory", "Show inventory"],
    ["showPurchasing", "Show purchasing"],
  ]) {
    const row = node("label"),
      checkbox = node("input");
    checkbox.type = "checkbox";
    checkbox.onchange = () => change(key, checkbox.checked);
    row.append(checkbox, node("span", title));
    controls.set(key, checkbox);
    host.append(row);
  }
  host.append(
    node(
      "p",
      "Changes save automatically for everyone. Linked orders still update stock. Turn purchasing back on to receive open orders.",
      "of-note",
    ),
    status,
  );
  panel.body.append(host);
  anchor.before(panel.root);

  function sync(updated) {
    baseline = updated;
    for (const [key, checkbox] of controls)
      checkbox.checked = baseline[key] !== false;
  }
  async function change(key, checked) {
    if (saving) return;
    saving = true;
    for (const checkbox of controls.values()) checkbox.disabled = true;
    status.textContent = "Saving…";
    try {
      baseline = await saveWebsiteSetting(key, checked, baseline[key]);
      status.textContent = "Saved";
    } catch (error) {
      if (error.status === 409) baseline = websiteSettings();
      status.textContent = error.message;
    } finally {
      sync(baseline);
      for (const checkbox of controls.values()) checkbox.disabled = false;
      saving = false;
    }
  }
  function locate() {
    if (location.hash !== "#inventory-purchasing") return;
    panel.root.open = true;
    requestAnimationFrame(() => panel.root.scrollIntoView({ block: "center" }));
  }
  window.addEventListener("hashchange", locate);
  window.addEventListener("feature-visibility-changed", () => {
    if (!saving) {
      sync(websiteSettings());
      status.textContent = "";
    }
  });
  sync(initial);
  locate();
  return (updated) => {
    if (saving) return;
    sync(updated);
    status.textContent = "";
  };
}
