import { initSiteHeader } from "./site-header.js";
import { featureVisibility } from "./feature-visibility.js";
import { loadFeatureVisibility } from "./website-settings-client.js";
import { initProjectSignin } from "./project-signin.js";
import { beginActivity } from "./activity-feedback.js";
import { getTeam } from "./team-client.js";
import {
  getInventory,
  changeInventory,
  matchStock,
} from "./inventory-client.js";
import { renderStock } from "./inventory-stock.js";
import { renderOrders } from "./purchase-orders.js";

initSiteHeader();

const byId = (id) => document.getElementById(id),
  tabs = [...document.querySelectorAll(".inventory-tabs [role=tab]")],
  stock = byId("stock"),
  orders = byId("orders"),
  refreshButton = byId("inventory-refresh"),
  error = byId("inventory-error"),
  notice = byId("inventory-notice");
let features,
  state,
  saving = false,
  reading = false,
  timer;

function notify(message) {
  clearTimeout(timer);
  notice.textContent = message;
  timer = setTimeout(() => (notice.textContent = ""), 6000);
}
function showError(reason) {
  error.textContent = reason.message;
  if ([401, 403].includes(reason.status)) {
    state = null;
    stock.replaceChildren();
    orders.replaceChildren();
    if (reason.status === 401)
      error.append(
        " ",
        window.BSUI.button("Sign in", initProjectSignin(), { small: true }),
      );
  }
}

function selection() {
  const url = new URL(location.href);
  const orderId = features.purchasing && url.searchParams.get("order");
  const stockId = features.inventory && url.searchParams.get("stock");
  return {
    tab:
      !features.inventory ||
      orderId ||
      (features.purchasing && url.hash === "#orders")
        ? "orders"
        : "stock",
    orderId,
    stockId,
  };
}

function render(extra = {}) {
  if (!features?.inventory && !features?.purchasing) return;
  const { tab, orderId, stockId } = selection();
  for (const button of tabs) {
    const selected = button.getAttribute("aria-controls") === tab;
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  orders.hidden = tab !== "orders";
  stock.hidden = tab !== "stock";
  if (!state) return;
  // Bind a write to the state used to open its editor, even after a refresh.
  const snapshot = state;
  const context = {
    state,
    features,
    notify,
    refresh,
    showError,
    save: (command) => save(snapshot, command),
    openOrder: (id) => navigate("orders", id),
    openStock: (id) => navigate("stock", id),
    reorder: (id) => navigate("orders", null, { stockId: id, newOrder: true }),
    async refreshTeam() {
      const team = await getTeam();
      if (state === snapshot) state.team = team;
      return team;
    },
  };
  if (tab === "orders") renderOrders(orders, context, { orderId, ...extra });
  else renderStock(stock, context, { stockId, ...extra });
}

function navigate(tab, id, extra = {}, replace = false) {
  notice.textContent = "";
  const url = new URL(location.pathname, location.origin);
  if (id) url.searchParams.set(tab === "stock" ? "stock" : "order", id);
  url.hash = tab;
  if (url.href !== location.href) {
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
  }
  render(extra);
  window.scrollTo(0, 0);
}
for (const tab of tabs) {
  tab.onclick = () => navigate(tab.getAttribute("aria-controls"));
  tab.onkeydown = (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? tabs[0]
        : event.key === "End"
          ? tabs.at(-1)
          : tabs.find((button) => button !== tab);
    next.click();
    next.focus();
  };
}
window.addEventListener("popstate", () => render());

function syncVisibility() {
  const next = featureVisibility();
  if (
    reading ||
    saving ||
    (features?.inventory === next.inventory &&
      features.purchasing === next.purchasing)
  )
    return;
  // Keep unsaved drafts intact if another tab changes Website Settings.
  const editor = document.querySelector("dialog[open]");
  if (editor) {
    editor.addEventListener("close", syncVisibility, { once: true });
    return;
  }
  if (document.querySelector("#order-vendor-panel:not([hidden])")) {
    notify("Website Settings changed. Finish editing and refresh this page.");
    return;
  }
  features = next;
  const { inventory, purchasing } = features;
  const enabled = inventory || purchasing;
  const heading = inventory
    ? "Inventory"
    : purchasing
      ? "Purchase orders"
      : "Inventory and purchasing are hidden";
  byId("inventory-title").textContent = heading;
  document.title = heading + " — Building Schmidt";
  document.querySelector(".inventory-tabs").hidden = !(inventory && purchasing);
  for (const panel of [stock, orders])
    panel.setAttribute("role", inventory && purchasing ? "tabpanel" : "region");
  refreshButton.hidden = !enabled;
  byId("inventory-hidden").hidden = enabled;
  if (!inventory) stock.replaceChildren();
  if (!purchasing) orders.replaceChildren();
  notice.textContent = "";
  error.replaceChildren();
  if (!enabled) {
    state = null;
    stock.hidden = orders.hidden = true;
    return;
  }
  render();
  if (!state) void refresh();
}

async function refresh() {
  if (saving || reading) return state;
  refreshButton.disabled = reading = true;
  error.replaceChildren();
  const finish = beginActivity(
    refreshButton,
    features.inventory ? "Loading inventory…" : "Loading orders…",
  );
  try {
    state = await getInventory({ includeSource: features.inventory });
    const { source } = state;
    if (features.inventory && source) {
      const existing = matchStock(state.items, source, true);
      navigate("stock", existing?.id, existing ? {} : { source }, true);
    } else render();
    return state;
  } catch (reason) {
    showError(reason);
  } finally {
    refreshButton.disabled = reading = false;
    finish();
    syncVisibility();
  }
}

async function save(snapshot, command) {
  if (saving || reading)
    throw Error("Please wait for the current update to finish.");
  if (snapshot.revision !== state?.revision)
    throw Error("Records changed. Review the latest quantities and try again.");
  refreshButton.disabled = saving = true;
  error.replaceChildren();
  const finish = beginActivity(
    document.querySelector("dialog[open]") || refreshButton,
    features.inventory ? "Saving inventory…" : "Saving order…",
  );
  try {
    const updated = await changeInventory(snapshot, command);
    state = updated;
    if (updated.orderId)
      navigate("orders", updated.orderId, {}, !!selection().orderId);
    else if (
      command.action === "saveItem" &&
      !command.item.id &&
      updated.itemId
    )
      navigate("stock", updated.itemId);
    else render();
    return updated;
  } catch (reason) {
    if (reason.status === 409 || reason.uncertain)
      error.textContent = "Refresh this page to check the latest quantities.";
    throw reason;
  } finally {
    refreshButton.disabled = saving = false;
    finish();
    syncVisibility();
  }
}
refreshButton.onclick = refresh;
void loadFeatureVisibility().then(() => {
  window.addEventListener("feature-visibility-changed", syncVisibility);
  syncVisibility();
});
