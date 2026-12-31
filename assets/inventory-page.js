import { pageById, pageVisible, sections } from "./navigation-pages.js";
import { inventoryDraft } from "./inventory-draft.js";
import { canInventory } from "./inventory-access.js";
import { assemblyQuoteHref } from "./part-links.js";
import { initSiteHeader, markPageActive } from "./site-header.js";
import {
  featureVisibility,
  previousFeatureVisibility,
} from "./feature-visibility.js";
import { loadWebsiteSettings } from "./website-settings-client.js";
import { initProjectSignin } from "./project-signin.js";
import { beginActivity } from "./activity-feedback.js";
import { getTeam } from "./team-client.js";
import {
  getInventory,
  getWorkflow,
  changeInventory,
  stockForLink,
} from "./inventory-client.js";
import { orderLayout } from "./order-directory.js";
import { renderOrders, renderReceiving } from "./purchase-orders.js";

// An open work order or a paused tool can override the queue in a bookmark.
// Once the shop resolves the view, use that result without rereading the URL.
function setInventoryPage(id) {
  const entry = pageById.get(id);
  if (entry)
    document.querySelector(".inventory-heading h1").textContent = entry.label;
  markPageActive(id);
}

function syncInventoryRoute(section) {
  const query = new URLSearchParams(location.search);
  let id = section;
  if (id === "quotes") {
    if (query.has("rfq")) id = "vendor-quotes";
    else if (query.has("setup")) id = "configurations";
    else if (query.get("queue") === "invoice-actions") id = "invoice-actions";
  } else if (
    id === "production-overview" &&
    query.get("queue") === "inspection"
  )
    id = "inspection";
  else if (id === "manufacturing") {
    const shop = query.get("shop");
    if (query.has("setup") || shop === "setup") id = "instructions";
    else if (["plan", "done", "trace"].includes(shop)) id = shop;
  }
  setInventoryPage(id);
}

initSiteHeader();
syncInventoryRoute(location.hash.slice(1) || "stock");

const byId = (id) => document.getElementById(id),
  stock = byId("stock"),
  orders = byId("orders"),
  refreshButton = byId("inventory-refresh"),
  error = byId("inventory-error"),
  notice = byId("inventory-notice");
let features,
  state,
  openingRead,
  queueOnly = false,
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
    // Signing back in reloads the page. Preserve the unsaved form under
    // its original account before clearing protected information from view.
    stock
      .querySelector(".sale-editor[data-unsaved-page-edit]")
      ?.rememberQuote();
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

const overview = new Set(["order-overview", "production-overview", "shipping"]);
const shippingView = (tab) => pageById.get(tab)?.section === "shipping";
const queueView = (tab) =>
  tab === "manufacturing" || tab === "production-overview";

function selection(visible = features) {
  const url = new URL(location.href);
  if (url.searchParams.get("example") === "DG100") return { tab: "example" };
  const orderId = visible.purchasing && url.searchParams.get("order");
  const stockId = visible.inventory && url.searchParams.get("stock");
  const tab = url.hash.slice(1);
  // Old vendor pins pointed at a second list inside Customer orders.
  if (
    visible.purchasing &&
    tab === "customer-orders" &&
    url.searchParams.get("queue") === "vendor-orders" &&
    !url.searchParams.has("customerOrder")
  )
    return { tab: "orders", orderId };
  if (
    queueView(tab) ||
    tab === "quotes" ||
    tab === "order-overview" ||
    shippingView(tab)
  )
    return { tab: pageVisible(pageById.get(tab), visible) ? tab : "paused" };
  if (visible.purchasing && url.hash === "#receiving")
    return { tab: "receiving" };
  if (
    ["customer-orders", "internal-orders"].includes(tab) &&
    visible.production &&
    visible.inventory
  )
    return { tab };
  if (!visible.inventory && !visible.purchasing) return { tab: "paused" };
  if (visible.inventory && url.hash === "#planning") return { tab: "planning" };
  return {
    tab:
      !visible.inventory ||
      (visible.purchasing &&
        (url.hash === "#orders" || (orderId && url.hash !== "#stock")))
        ? "orders"
        : "stock",
    orderId,
    stockId,
  };
}

function needsRead(tab) {
  // A walkthrough can never become the ledger used by a live editor.
  if (tab === "example") return !state?.example;
  if (state?.example) return true;
  return (
    !state ||
    (tab === "planning" && !state.planning) ||
    // The production snapshot has no quotes, invoices, RFQs or movements.
    (queueOnly && !queueView(tab))
  );
}

// The work queue and order lists do not need stock editing or supply planning.
// Fetch the requested view alongside its data. The browser reuses each module
// when returning to that tab, including when navigating with Back or Forward.
function stockView(tab) {
  // Quote and shipping lists do not need the shop's work order controls.
  if (tab === "manufacturing") return import("./manufacturing-page.js");
  if (tab === "example") return import("./example-order.js");
  if (overview.has(tab)) return import("./workflow-overview.js");
  // Both modules expose renderShipping. Loading the queue alone should
  // never download the pickers, order editor and printable invoices.
  if (shippingView(tab))
    return new URLSearchParams(location.search).has("customerOrder")
      ? import("./customer-orders.js")
      : import("./shipping-page.js");
  // Keep bin picking and progress trees out of the manufacturing queue,
  // where an operator only needs the work already released to the shop.
  if (tab === "customer-orders" || tab === "internal-orders")
    return import("./customer-orders.js");
  if (tab === "quotes") return import("./sales-page.js");
  if (tab === "stock") return import("./inventory-stock.js");
  if (tab === "planning") return import("./supply-planning.js");
}

function readTab(tab) {
  if (tab === "example") return Promise.resolve({ example: true });
  // A tab change can abandon this prefetch. Report failures only if the
  // user still needs this module when rendering the selected view.
  stockView(tab)?.catch(() => {});
  // Workflow includes current balances and jobs, without movement history.
  if (queueView(tab)) return getWorkflow();
  return getInventory({
    includeSource: tab === "stock",
    planning: tab === "planning",
  });
}

async function renderStockView(tab, context, options) {
  // A late module must never replace a newer tab, open an old item editor
  // or redisplay data after sign-out. Scope the loading message to this view.
  const loading = document.createElement("p");
  loading.setAttribute("role", "status");
  loading.textContent = "Loading inventory…";
  stock.replaceChildren(loading);
  const current = () =>
    loading.isConnected && !stock.hidden && context.state === state;
  let view;
  try {
    view = await stockView(tab);
  } catch (reason) {
    console.error("Inventory module failed", tab, reason);
    if (!current()) return;
    loading.remove();
    showError(
      Error("The inventory view could not load. Reload the page to retry."),
    );
    error.append(
      " ",
      window.BSUI.button("Reload page", () => location.reload()),
    );
    return;
  }
  if (!current()) return;
  if (tab === "manufacturing") return view.renderManufacturing(stock, context);
  if (tab === "example") return view.renderExample(stock, context.showError);
  if (overview.has(tab)) return view.renderOverview(stock, context, tab);
  if (shippingView(tab))
    return view.renderShipping(stock, context, tab, pageById.get(tab).label);
  if (tab === "customer-orders" || tab === "internal-orders")
    return view.renderCustomerOrders(
      stock,
      context,
      tab === "customer-orders" ? "customer" : "internal",
    );
  if (tab === "quotes") return view.renderQuotes(stock, context);
  if (tab === "planning") return view.renderPlanning(stock, context);
  // Keep a part or Workshop link intact until the editor is available. A
  // reload after a failed download should still open the intended item.
  if (options.fromSource) setLocation("stock", options.stockId, true);
  view.renderStock(stock, context, options);
}

function render(extra = {}) {
  document.querySelector(".order-stages")?.remove();
  document.querySelector(".inventory-heading .shop-person")?.remove();
  if (!features) return;
  const { tab, orderId, stockId } = selection();
  stock.classList.remove("trade-home");
  refreshButton.hidden = tab === "paused";
  byId("inventory-hidden").hidden = tab !== "paused";
  if (tab === "paused") {
    state = null;
    document.title = "Features — Building Schmidt";
    document.querySelector(".inventory-heading h1").textContent = "Features";
    setInventoryPage("inventory");
    stock.replaceChildren();
    orders.replaceChildren();
    stock.hidden = orders.hidden = true;
    return;
  }
  const orderTitle = {
    example: "Drill guide example",
    quotes: "Quotes",
    "customer-orders": "Customer orders",
    "internal-orders": "Internal orders",
    orders: "Purchase orders",
    receiving: "Receiving",
  }[tab];
  const section =
    overview.has(tab) || shippingView(tab)
      ? sections[pageById.get(tab).section]
      : orderTitle
        ? "Orders"
        : tab === "manufacturing"
          ? "Work Orders"
          : "Inventory";
  const subtitle =
    shippingView(tab) && !overview.has(tab)
      ? pageById.get(tab).label
      : orderTitle || (tab === "planning" && "Supply planning");
  syncInventoryRoute(tab === "example" ? "customer-orders" : tab);
  if (tab === "example")
    document.querySelector(".inventory-heading h1").textContent = orderTitle;
  document.title =
    (subtitle ? subtitle + " · " : "") + section + " — Building Schmidt";
  const buying = tab === "orders" || tab === "receiving";
  orders.hidden = !buying;
  stock.hidden = buying;
  orders.setAttribute(
    "aria-label",
    tab === "receiving" ? "Receiving" : "Purchase orders",
  );
  stock.setAttribute(
    "aria-label",
    tab === "customer-orders" || shippingView(tab)
      ? section
      : subtitle || (tab === "stock" ? "Stock" : section),
  );
  if (needsRead(tab)) {
    stock.replaceChildren();
    if (!reading && !saving) void refresh();
    return;
  }
  // Bind a write to the state used to open its editor, even after a refresh.
  const snapshot = state;
  const context = {
    state,
    can: (action, target) => canInventory(snapshot.access, action, target),
    fromQueue: extra.fromQueue,
    features,
    setSection: setInventoryPage,
    notify,
    refresh,
    showError,
    save: (command, nextView) => save(snapshot, command, nextView),
    openOrder: (id) => navigate("orders", id),
    openStock: (id) => navigate("stock", id),
    reorder: (id, quantity) =>
      navigate("orders", null, { stockId: id, newOrder: true, quantity }),
    async refreshTeam() {
      const team = await getTeam();
      if (state === snapshot) state.team = team;
      return team;
    },
  };
  if (tab === "orders") renderOrders(orders, context, { orderId, ...extra });
  else if (tab === "receiving") renderReceiving(orders, context);
  else
    void renderStockView(tab, context, { stockId, ...extra }).catch(showError);
}

function setLocation(tab, id, replace) {
  const url = new URL(location.pathname, location.origin);
  if (id) url.searchParams.set(tab === "stock" ? "stock" : "order", id);
  url.hash = tab;
  if (url.href !== location.href) {
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
  }
}

function navigate(tab, id, extra = {}, replace = false) {
  notice.textContent = "";
  setLocation(tab, id, replace);
  render(extra);
  window.scrollTo(0, 0);
}
// Keep each mounted list's searches, expanded rows and pending inputs on
// pin navigation and Back/Forward. An editor or another page gets a fresh view.
function switchRegister(href) {
  return (
    !stock.hidden &&
    stock.querySelector(".register-pages")?.showRegister?.(href)
  );
}

// Use the Orders links as ordinary links for new windows and as local
// navigation for a plain click. Clear any previous item, order or portal
// selection when returning to the list, including from a saved deep link.
document.addEventListener("click", (event) => {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey
  )
    return;
  const link = event.target.closest("a[href]");
  if (!link || link.target || link.hasAttribute("download")) return;
  if (switchRegister(link.href)) {
    event.preventDefault();
    return;
  }
  const draft = inventoryDraft();
  if (draft) {
    event.preventDefault();
    if (saving || reading)
      return notify("Wait for the current update to finish.");
    const href = link.href;
    void draft.leave().then((discard) => {
      if (discard) location.assign(href);
    });
    return;
  }
  if (link.closest(".shop-page") && !link.closest(".shop-workspace")) {
    const url = new URL(link.href);
    if (
      url.origin !== location.origin ||
      url.pathname !== "/inventory.html" ||
      url.hash !== "#manufacturing" ||
      url.searchParams.get("run") !== "1" ||
      !state?.workOrders.some((job) => job.id === url.searchParams.get("job"))
    )
      return;
    event.preventDefault();
    if (reading || saving)
      return notify("Wait for the current update to finish.");
    history.pushState({ fromQueue: true }, "", url);
    error.replaceChildren();
    render({ fromQueue: true });
    window.scrollTo(0, 0);
    return;
  }
  // Keep the register and its editors in one history so Back can use the
  // same three-way draft confirmation as the links on the page.
  if (
    link.closest(".sale-workspace") &&
    link.matches(
      'a[href^="/inventory.html?quote="],a[href="/inventory.html#quotes"]',
    ) &&
    !saving &&
    !reading
  ) {
    event.preventDefault();
    history.pushState(null, "", link.href);
    render();
    window.scrollTo(0, 0);
    return;
  }
  // Some secondary links open a different document or a specific record.
  // Let those links, and workspaces with their own leave guards, navigate normally.
  if (
    !link.matches("[data-section-nav] a[data-destination]") ||
    link.getAttribute("href") !==
      "/inventory.html#" + link.dataset.destination ||
    stock.querySelector(".shop-workspace")
  )
    return;
  event.preventDefault();
  navigate(link.dataset.destination);
});
window.addEventListener("popstate", async (event) => {
  if (!features || switchRegister(location.href)) return;
  const draft = inventoryDraft();
  if (draft && (saving || reading || !(await draft.leave()))) {
    history.pushState(
      null,
      "",
      stock.querySelector(".register-pages")?.activeHref || draft.href,
    );
    return;
  }
  const quote = stock.querySelector(".sale-editor[data-unsaved-page-edit]");
  if (quote) {
    if (!(await quote.leave())) {
      history.pushState(null, "", quote.dataset.href);
      return;
    }
  }
  const workspace = stock.querySelector(".shop-workspace");
  if (workspace) {
    if (workspace.leave && !(await workspace.leave())) {
      history.pushState({ fromQueue: true }, "", workspace.dataset.href);
      return;
    }
    // Edits in the order can change queue membership and stock balances.
    state = null;
    error.replaceChildren();
  }
  if (selection().tab === "planning" && state) delete state.planning;
  render({ fromQueue: event.state?.fromQueue });
});

function syncVisibility() {
  const next = featureVisibility();
  if (
    reading ||
    saving ||
    (features && Object.keys(next).every((key) => features[key] === next[key]))
  )
    return;
  if (inventoryDraft()) {
    notify("Website settings changed. Finish editing and refresh this page.");
    return;
  }
  if (stock.querySelector(".sale-editor[data-unsaved-page-edit]")) {
    notify("Save your quote, then refresh to apply settings.");
    return;
  }
  // Keep unsaved drafts intact if another tab changes Website Settings.
  if (
    document.querySelector(
      ".shop-workspace [data-unsaved-page-edit],.shop-workspace [aria-busy=true]",
    )
  ) {
    notify("Finish saving your work order, then refresh to apply settings.");
    return;
  }
  const editor = document.querySelector("dialog[open]");
  if (editor) {
    editor.addEventListener("close", syncVisibility, { once: true });
    return;
  }
  if (
    document.querySelector(
      "#orders:not([hidden]) #order-vendor-panel:not([hidden])",
    )
  ) {
    notify("Website Settings changed. Finish editing and refresh this page.");
    return;
  }
  features = next;
  stock.replaceChildren();
  orders.replaceChildren();
  notice.textContent = "";
  error.replaceChildren();
  render();
}

async function refresh() {
  if (saving || reading) return state;
  refreshButton.disabled = reading = true;
  error.replaceChildren();
  const tab = selection().tab;
  const finish = beginActivity(
    refreshButton,
    shippingView(tab) || pageById.get(tab)?.section === "orders"
      ? "Loading orders…"
      : queueView(tab)
        ? "Loading work orders…"
        : "Loading inventory…",
  );
  try {
    const requested = location.href;
    state = await (openingRead?.tab === tab && openingRead.url === requested
      ? openingRead.request
      : readTab(tab));
    queueOnly = queueView(tab);
    if (tab === "planning" && !Array.isArray(state.planning))
      throw Error("Supply planning could not load. Refresh and try again.");
    const { source } = state;
    // A slow stock lookup must not steal focus after the user switches pages.
    if (source && requested === location.href && selection().tab === "stock") {
      const params = new URL(requested).searchParams;
      const existing = stockForLink(state, source, params);
      render({
        fromSource: true,
        stockId: existing?.id,
        source: existing
          ? undefined
          : {
              ...source,
              assemblyQuote: params.get("assemblyQuote") === "1",
            },
      });
    } else render();
    return state;
  } catch (reason) {
    showError(reason);
  } finally {
    refreshButton.disabled = reading = false;
    finish();
    syncVisibility();
    const current = selection().tab;
    if (
      current !== tab &&
      current !== "paused" &&
      needsRead(current) &&
      !error.textContent
    )
      void refresh();
  }
}

async function save(snapshot, command, nextView) {
  if (saving || reading)
    throw Error("Please wait for the current update to finish.");
  if (snapshot.revision !== state?.revision)
    throw Error("Records changed. Review the latest quantities and try again.");
  // Saving a different record replaces the entire register, including any
  // new order the user still has open beside it.
  const draft = inventoryDraft();
  if (
    draft &&
    !["recordCustomerOrder", "rfq"].includes(command.action) &&
    !(await draft.leave())
  )
    throw Error("No changes saved. Finish editing the new order first.");
  refreshButton.disabled = saving = true;
  error.replaceChildren();
  const finish = beginActivity(
    document.querySelector("dialog[open]") || refreshButton,
    selection().tab === "manufacturing"
      ? "Saving work orders…"
      : features.inventory
        ? "Saving inventory…"
        : "Saving order…",
  );
  try {
    const updated = await changeInventory(snapshot, command);
    // The configuration and RFQ editors own their next screen. Keep their
    // snapshot current without destroying an unsaved form or a one-time link.
    if (
      (command.action === "saveConfiguration" && nextView === "preset") ||
      command.action === "rfq"
    ) {
      Object.assign(snapshot, updated);
      state = snapshot;
      return updated;
    }
    state = updated;
    queueOnly = false;
    // A new order may have been started from history or a linked record.
    if (command.action === "recordCustomerOrder") {
      const url = new URL(location.href);
      for (const key of ["stage", "customerOrder", "orderTab", "invoice"])
        url.searchParams.delete(key);
      history.replaceState(history.state, "", url);
    }
    if (command.action === "saveQuote" && nextView === "leave") return updated;
    // A single order may already have several paid shipments. Reveal the
    // draft for this delivery, even if the order is only partially filled.
    if (
      shippingView(selection().tab) &&
      command.action === "fulfillCustomerOrder" &&
      updated.invoiceId
    ) {
      const url = new URL(location.href);
      if (url.searchParams.get("customerOrder") === command.customerOrderId) {
        url.searchParams.set("orderTab", "invoices");
        url.searchParams.set("invoice", updated.invoiceId);
        history.replaceState(history.state, "", url);
      }
    }
    // Keep a confirmed order in the customer register. Its original quote
    // remains independently addressable even after the job has shipped.
    if (
      selection().tab === "quotes" &&
      updated.customerOrderId &&
      command.action === "convertQuote"
    ) {
      history.pushState(
        null,
        "",
        "?customerOrder=" +
          encodeURIComponent(updated.customerOrderId) +
          "#customer-orders",
      );
      render();
      window.scrollTo(0, 0);
    } else if (selection().tab === "quotes" && updated.quoteId) {
      const preview =
        ["sendQuote", "acceptQuote"].includes(command.action) ||
        (command.action === "saveQuote" && nextView === "preview");
      const url =
        "?quote=" +
        encodeURIComponent(updated.quoteId) +
        (preview ? "&preview=1" : "") +
        "#quotes";
      history.replaceState(null, "", url);
      render();
      window.scrollTo(0, 0);
    } else if (updated.orderId && selection().tab !== "receiving")
      navigate("orders", updated.orderId, {}, !!selection().orderId);
    else if (
      command.action === "saveItem" &&
      !command.item.id &&
      updated.itemId
    ) {
      // Only the first-time tracking dialog opened from a numbered part's
      // quote can request this return. Build the URL from the saved item.
      if (nextView === "assemblyQuote") {
        history.replaceState(null, "", assemblyQuoteHref(command.item));
        render();
        window.scrollTo(0, 0);
      } else navigate("stock", updated.itemId);
    } else render();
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
refreshButton.onclick = async () => {
  const draft = inventoryDraft();
  if (draft && !(await draft.leave())) return;
  if (!features || document.querySelector(".shop-workspace"))
    return location.reload();
  return refresh();
};
// A bookmark has no confirmed menu switches. The default flags can
// predict which code to fetch, but Simple Mode may pause the entire ledger.
const hint = previousFeatureVisibility();
const opening = selection(hint ?? featureVisibility());
const openingTab = opening.tab;
if (openingTab === "manufacturing") {
  if (new URLSearchParams(location.search).has("run"))
    void import("./manufacturing/queue-editor.js").catch(() => {});
  else void orderLayout("work-orders");
}
if (["customer-orders", "internal-orders"].includes(openingTab))
  void orderLayout("orders");
if (openingTab === "orders" && !opening.orderId)
  void orderLayout("purchase-orders");
if (openingTab === "receiving") void orderLayout("receiving");
// Production views can start the work queue without a menu hint. It omits
// movement history and its result is discarded if production is disabled.
// A full inventory read must wait for settings on a fresh bookmark.
if (queueView(openingTab) || (hint && openingTab !== "paused")) {
  const request = readTab(openingTab);
  // A disabled or changed tab will never consume this promise in refresh().
  request.catch(() => {});
  openingRead = { tab: openingTab, url: location.href, request };
} else {
  // Load only the view code. renderStockView handles failed downloads
  // once the requested page is confirmed to be available.
  stockView(openingTab)?.catch(() => {});
}
void loadWebsiteSettings().then(
  () => {
    window.addEventListener("feature-visibility-changed", syncVisibility);
    syncVisibility();
    openingRead = null;
  },
  (reason) => {
    openingRead = null;
    refreshButton.hidden = false;
    showError(
      reason.status
        ? reason
        : Error("Could not load website settings. Refresh to try again."),
    );
  },
);
