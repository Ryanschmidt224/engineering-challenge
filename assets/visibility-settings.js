import { node } from "./workshop-ui.js";
import { simpleFeatures } from "./website-settings-model.js";
import {
  saveFeatureSettings,
  websiteSettings,
} from "./website-settings-client.js";

const fields = [
  [
    "showInventory",
    "Show inventory",
    "Track stock, locations and adjustments on the parts you choose.",
  ],
  [
    "showPurchasing",
    "Show purchasing",
    "Manage vendors, purchase orders and receipts. Valid vendor links resume when enabled.",
  ],
  ["showTeam", "Team management", "Add people, departments and owners."],
  [
    "showProduction",
    "Production management",
    "Manage operations and assignments in Work Orders. Add inventory to manage customer and internal orders.",
  ],
  [
    "automaticReplenishment",
    "Automatic replenishment",
    "Release eligible work or draft purchase orders as needed.",
  ],
];
const switches = (settings) =>
  Object.fromEntries(fields.map(([key]) => [key, settings[key]]));
const canAutomate = ({ showInventory, showProduction, showPurchasing }) =>
  (showInventory && (showProduction || showPurchasing)) ||
  (showProduction && showPurchasing);
const automationNotice =
  "Check stock levels, reorder points and pending work. Future changes can release work orders or create draft purchase orders.";

export function initVisibilitySettings(anchor, initial) {
  const { button, section } = window.BSUI;
  const panel = section({
    title: "Features",
    role: "features",
    open: true,
  });
  // Existing links from orders and My Work still open this section.
  panel.root.id = "inventory-purchasing";
  const host = node("div", "", "feature-settings"),
    notes = node("p", "", "of-note"),
    status = node("span", "", "of-note"),
    choices = node("div", "", "feature-options"),
    review = node("div", "", "feature-review"),
    prompt = node("p"),
    buttons = node("div", "", "of-toolbar"),
    actions = node("div", "", "of-toolbar"),
    simple = button("Use Simple Mode", pause, { small: true }),
    restore = button("Restore previous features", resume, { small: true });
  host.id = "features";
  status.setAttribute("role", "status");
  prompt.id = "feature-prompt";
  review.hidden = true;
  review.append(prompt, buttons);
  const controls = new Map();
  let baseline = initial,
    saving = false;
  for (const [key, title, description] of fields) {
    const row = node("label"),
      checkbox = node("input"),
      help = node("span", description, "of-note");
    checkbox.type = "checkbox";
    help.id = "feature-help-" + key;
    checkbox.setAttribute("aria-label", title);
    checkbox.setAttribute("aria-describedby", help.id);
    checkbox.onchange = () => {
      if (key === "automaticReplenishment" && checkbox.checked) {
        checkbox.checked = false;
        confirmChange(
          automationNotice,
          "Enable replenishment",
          { [key]: true },
          checkbox,
        );
      } else {
        void change({ [key]: checkbox.checked });
      }
    };
    row.append(checkbox, node("strong", title), help);
    controls.set(key, checkbox);
    choices.append(row);
  }
  actions.append(simple, restore, status);
  host.append(
    node(
      "p",
      "Parts and Knowledge are always available. Open assembly workspaces from Parts. Changes save for everyone.",
    ),
    choices,
    notes,
    actions,
    review,
  );
  panel.body.append(host);
  anchor.before(panel.root);

  function sync(updated) {
    baseline = updated;
    const count = fields.filter(([key]) => baseline[key]).length;
    panel.count.textContent = count
      ? count + " of " + fields.length + " enabled"
      : "Simple Mode";
    const available = canAutomate(baseline);
    for (const [key, checkbox] of controls) {
      checkbox.checked = baseline[key];
      checkbox.disabled =
        saving ||
        (key === "automaticReplenishment" && !available && !checkbox.checked);
    }
    simple.hidden = count === 0;
    restore.hidden = count > 0 || !baseline.previousFeatures;
    simple.disabled = restore.disabled = saving;
    notes.textContent = !available
      ? baseline.automaticReplenishment
        ? "Automatic replenishment is paused. It resumes when at least two of inventory, purchasing and production are on."
        : "For automatic replenishment, enable at least two of inventory, purchasing and production."
      : baseline.automaticReplenishment && count < fields.length
        ? "Automatic replenishment is on. Enabling a feature also resumes its automatic actions."
        : "";
  }
  function pause() {
    confirmChange(
      "Pause all optional features for everyone? Open orders, stock, assignments and history are kept. Vendor access and automatic actions pause until re-enabled.",
      "Switch to Simple Mode",
      { ...simpleFeatures, previousFeatures: switches(baseline) },
      simple,
    );
  }
  function resume() {
    const saved = baseline.previousFeatures;
    const names = fields
      .filter(([key]) => saved[key])
      .map(([, title]) => title.replace(/^Show /, "").toLowerCase());
    confirmChange(
      "Restore " +
        new Intl.ListFormat("en").format(names) +
        "?" +
        (saved.showPurchasing ? " Valid vendor links will work again." : "") +
        (saved.automaticReplenishment ? " " + automationNotice : ""),
      saved.automaticReplenishment
        ? "Restore and resume automation"
        : "Restore features",
      { ...saved, previousFeatures: null },
      restore,
    );
  }
  function closeReview() {
    choices.inert = false;
    actions.hidden = notes.hidden = false;
    review.hidden = true;
    buttons.replaceChildren();
  }
  function confirmChange(text, label, patch, trigger) {
    status.textContent = "";
    prompt.textContent = text;
    const accept = button(
      label,
      () => {
        closeReview();
        void change(patch, trigger);
      },
      { small: true, variant: "primary" },
    );
    const cancel = button(
      "Cancel",
      () => {
        closeReview();
        trigger.focus();
      },
      { small: true },
    );
    accept.setAttribute("aria-describedby", prompt.id);
    cancel.setAttribute("aria-describedby", prompt.id);
    buttons.replaceChildren(accept, cancel);
    choices.inert = true;
    actions.hidden = notes.hidden = true;
    review.hidden = false;
    cancel.focus();
  }
  async function change(patch, trigger) {
    if (saving) return;
    saving = true;
    simple.disabled = restore.disabled = true;
    for (const checkbox of controls.values()) checkbox.disabled = true;
    status.textContent = "Saving…";
    try {
      baseline = await saveFeatureSettings(patch, baseline);
      status.textContent = "Saved";
    } catch (error) {
      if (error.status === 409) baseline = websiteSettings();
      status.textContent = error.message;
    } finally {
      saving = false;
      sync(baseline);
      if (trigger)
        (trigger.hidden ? (simple.hidden ? restore : simple) : trigger).focus({
          preventScroll: true,
        });
    }
  }
  function locate() {
    if (!["#inventory-purchasing", "#features"].includes(location.hash)) return;
    panel.root.open = true;
    requestAnimationFrame(() => panel.root.scrollIntoView({ block: "start" }));
  }
  function refresh(updated) {
    if (saving) return;
    const reviewing = !review.hidden;
    closeReview();
    sync(updated);
    status.textContent = reviewing
      ? "Features changed elsewhere. Review the new settings."
      : "";
  }
  window.addEventListener("hashchange", locate);
  window.addEventListener("feature-visibility-changed", () =>
    refresh(websiteSettings()),
  );
  sync(initial);
  locate();
  return refresh;
}
