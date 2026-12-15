import { initSiteHeader } from "./site-header.js";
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
let state,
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
  const orderId = url.searchParams.get("order");
  const stockId = url.searchParams.get("stock");
  return {
    tab: orderId || url.hash === "#orders" ? "orders" : "stock",
    orderId,
    stockId,
  };
}

function render(extra = {}) {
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

async function refresh() {
  if (saving || reading) return state;
  refreshButton.disabled = reading = true;
  error.replaceChildren();
  const finish = beginActivity(refreshButton, "Loading inventory…");
  try {
    state = await getInventory();
    const { source } = state;
    if (source) {
      const existing = matchStock(state.items, source, true);
      navigate("stock", existing?.id, existing ? {} : { source }, true);
    } else render();
    return state;
  } catch (reason) {
    showError(reason);
  } finally {
    refreshButton.disabled = reading = false;
    finish();
  }
}

async function save(snapshot, command) {
  if (saving || reading)
    throw Error("Please wait for the current update to finish.");
  if (snapshot.revision !== state?.revision)
    throw Error(
      "Inventory changed. Review the latest quantities and try again.",
    );
  refreshButton.disabled = saving = true;
  error.replaceChildren();
  const finish = beginActivity(
    document.querySelector("dialog[open]") || refreshButton,
    "Saving inventory…",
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
      error.textContent =
        "Refresh inventory to check the latest quantities and orders.";
    throw reason;
  } finally {
    refreshButton.disabled = saving = false;
    finish();
  }
}
refreshButton.onclick = refresh;
render();
void refresh();
