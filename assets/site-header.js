import { initBackupReminder } from "./backup-reminder-banner.js";
import { initProjectSignin } from "./project-signin.js";
import {
  featureVisibility,
  previousFeatureVisibility,
  rememberMenu,
} from "./feature-visibility.js";
import { loadFeatureVisibility } from "./website-settings-client.js";
import { contextMenu } from "./context-menu.js";
import { itemIcon } from "./item-icon.js";
import { node } from "./workshop-ui.js";
import { pages, pageById, pageVisible, sections } from "./navigation-pages.js";
import { loadNavigationPreferences } from "./navigation-preferences.js";
import { siteSearch } from "./site-search.js";

const features = () => featureVisibility(previousFeatureVisibility() ?? {});
const current = (el, active) => {
  if (active) el.setAttribute("aria-current", "page");
  else el.removeAttribute("aria-current");
};

function pageLink(id, label) {
  const page = pageById.get(id);
  const link = node("a", label || page.label);
  link.href = page.href;
  link.dataset.destination = id;
  return link;
}

// The same inventory document hosts all three stages. Keep links and pins
// in sync when the router changes the queue without reloading the document.
let selectPage;
export function setPartsSection(section) {
  const query = new URLSearchParams(location.search);
  let id = section;
  if (id === "quotes") {
    if (query.has("rfq")) id = "vendor-quotes";
    else if (query.has("setup")) id = "configurations";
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
  selectPage?.(id);
}
export function markItemsActive() {
  selectPage?.("items");
}

function startingPage(page) {
  const params = new URLSearchParams(location.search);
  const view = params.get("view");
  if (page === "inventory") return location.hash.slice(1) || "stock";
  if (page === "home") return "items";
  if (page === "items") {
    if (view === "my-settings") return view;
    if (params.get("collections") === "manage") return "collections";
    if (["tools", "assemblies"].includes(params.get("category")))
      return params.get("category");
  }
  if (page === "knowledge" && (params.has("bit") || view === "lessons"))
    return "lessons";
  if (page === "calculators" && view === "reference") return "reference";
  if (page === "departments")
    return (
      params.get("directory") ||
      (params.has("department")
        ? "department-" + params.get("department")
        : page)
    );
  if (page === "tasks" && ["inbox", "responsibilities"].includes(view))
    return view;
  return page;
}

function secondaryNavigation(page) {
  const bars = [];
  function add(key, title, ids) {
    const bar = node("nav", "", "ui-section-nav");
    bar.dataset.sectionNav = key;
    bar.setAttribute("aria-label", title);
    const links = ids.map((id) => {
      const label = {
        items: "All parts",
        knowledge: "All knowledge",
        "order-overview": "Overview",
        "production-overview": "Overview",
        shipping: "Overview",
      }[id];
      return pageLink(id, label);
    });
    bar.addEventListener("click", rememberMenu);
    bars.push({ bar, links });
    return bar;
  }
  if (page === "inventory") {
    document
      .querySelector(".inventory-heading")
      .after(
        add("orders", "Orders", [
          "order-overview",
          "quotes",
          "customer-orders",
          "internal-orders",
          "vendor-quotes",
          "orders",
          "receiving",
        ]),
        add("manufacturing", sections.manufacturing, [
          "production-overview",
          "manufacturing",
          "department-machining",
          "department-assembly",
          "inspection",
          "stock",
          "planning",
          "instructions",
        ]),
        add("shipping", sections.shipping, [
          "shipping",
          "ready-to-ship",
          "shipments",
          "invoices",
          "payments",
        ]),
      );
  } else if (
    ["items", "commonparts"].includes(page) ||
    pageById.get(page)?.section === "knowledge"
  ) {
    const parts = ["items", "commonparts"].includes(page);
    const bar = parts
      ? add("items", "Parts", ["items", "commonparts"])
      : add(
          "knowledge",
          "Knowledge",
          pages.filter((p) => p.section === "knowledge").map((p) => p.id),
        );
    if (page === "items") document.querySelector(".items-panel").prepend(bar);
    else if (page === "calculators" || page === "software")
      document.querySelector("." + page + "-page h1").after(bar);
    else {
      const row = node("div", "", "ui-page");
      row.append(bar);
      document
        .querySelector(parts ? ".workshop-heading" : ".knowledge-heading")
        .after(row);
    }
  }
  return (active, group) => {
    const parent =
      {
        configurations: "quotes",
        trace: "manufacturing",
        plan: "manufacturing",
        done: "manufacturing",
        tools: "items",
        assemblies: "items",
        collections: "items",
        "my-settings": "items",
      }[active] || active;
    const flags = features();
    for (const { bar, links } of bars) {
      bar.hidden = page === "inventory" && bar.dataset.sectionNav !== group;
      // Keep paused tools out of the page entirely. Retain focus when a
      // routine route change only updates which link is current.
      const enabled = links.filter((link) =>
        pageVisible(pageById.get(link.dataset.destination), flags),
      );
      if (
        enabled.length !== bar.childElementCount ||
        enabled.some((link, i) => link !== bar.children[i])
      )
        bar.replaceChildren(...enabled);
      for (const link of enabled)
        current(link, link.dataset.destination === parent);
    }
  };
}

function defaultPins(user) {
  if (!features().production && !features().inventory && !features().purchasing)
    return ["items", "tasks", "knowledge"];
  const shortcuts = {
    sales: ["quotes", "customer-orders"],
    purchasing: ["vendor-quotes", "orders", "stock"],
    engineering: ["items", "collections", "responsibilities", "knowledge"],
    shipping: ["ready-to-ship", "shipments"],
    accounting: ["invoices", "payments"],
    assembly: ["department-assembly", "manufacturing"],
    machining: ["manufacturing", "tools"],
    manufacturing: ["manufacturing", "tools"],
  };
  const byRole =
    user?.departments?.flatMap((key) => shortcuts[key.toLowerCase()] || []) ||
    [];
  return [
    ...new Set([
      "tasks",
      ...byRole,
      "items",
      ...(!byRole.length ? ["manufacturing"] : []),
    ]),
  ];
}

export function initSiteHeader() {
  const header = document.querySelector("[data-site-header]");
  if (!header || header.dataset.headerReady) return;
  header.dataset.headerReady = "1";
  const page = header.dataset.siteHeader;
  const inner = node("div", "", "ui-site-header__inner ui-page");
  const brand = node("a", "BUILDING ", "ui-site-brand");
  brand.href = "/";
  brand.append(node("span", "SCHMIDT"));
  const nav = node("nav", "", "ui-site-nav");
  nav.setAttribute("aria-label", "Main navigation");
  header.addEventListener("click", rememberMenu);
  const stages = ["orders", "manufacturing", "shipping"].map((key) => {
    const link = node("a", sections[key], "ui-site-nav__item");
    link.dataset.page = key;
    link.prepend(itemIcon(key));
    nav.append(link);
    return link;
  });
  const resources = node("button", "Resources", "ui-site-nav__item");
  resources.type = "button";
  resources.prepend(itemIcon("resources"));
  resources.setAttribute("aria-haspopup", "dialog");
  nav.append(resources);
  const shortcuts = node("div", "", "ui-pin-bar ui-page");
  const pins = node("nav", "", "ui-pins");
  pins.setAttribute("aria-label", "Pinned pages");
  const edit = node(
    "button",
    "Edit pins",
    "ui-button ui-button--small ui-button--quiet",
  );
  edit.type = "button";
  edit.setAttribute("aria-haspopup", "dialog");
  shortcuts.append(itemIcon("pin"), pins, edit);
  let preferences,
    active = startingPage(page);
  const visible = () =>
    pages.filter((p) => pageVisible(p, features(), preferences?.user));
  const ordered = () => preferences?.pins ?? defaultPins(preferences?.user);
  const secondary = secondaryNavigation(page);
  const departments = node("a", "", "ui-button ui-departments-link");
  departments.href = "/departments.html";
  departments.setAttribute("aria-label", "Departments");
  departments.append(itemIcon("assembly"), node("span", "Departments"));
  selectPage = (id) => {
    active = id;
    let group = pageById.get(id)?.section;
    if (
      ["tasks", "inbox", "responsibilities"].includes(id) &&
      features().production
    )
      group = "manufacturing";
    if (group === "departments") {
      if (["department-sales", "department-purchasing"].includes(id))
        group = "orders";
      if (["department-shipping", "department-accounting"].includes(id))
        group = "shipping";
    }
    for (const link of stages) current(link, group === link.dataset.page);
    current(resources, !stages.some((s) => s.dataset.page === group));
    current(
      departments,
      page === "departments" &&
        !["people", "customers", "vendors"].includes(id),
    );
    for (const link of pins.children)
      current(link, link.dataset.destination === active);
    secondary(active, group);
  };
  function paint() {
    const enabled = new Set(visible().map((p) => p.id));
    for (const link of stages) {
      const first = pages.find(
        (p) => p.section === link.dataset.page && enabled.has(p.id),
      );
      link.hidden = !first;
      if (first) link.href = first.href;
    }
    pins.replaceChildren(
      ...ordered()
        .filter((id) => enabled.has(id))
        .map((id) => pageLink(id)),
    );
    selectPage(active);
  }
  function received(next) {
    preferences = next;
    edit.disabled = false;
    paint();
  }
  async function customize(mode) {
    try {
      const { navigationDialog } = await import("./navigation-dialog.js");
      await navigationDialog(mode, visible, ordered, preferences, received);
    } catch (problem) {
      const error = node("span", problem.message, "ui-pin-error");
      error.setAttribute("role", "alert");
      shortcuts.querySelector(".ui-pin-error")?.remove();
      shortcuts.append(error);
      setTimeout(() => error.remove(), 6000);
    }
  }
  resources.onclick = () => customize("resources");
  edit.onclick = () => customize("edit");
  window.addEventListener("navigation-preferences-changed", (event) =>
    received(event.detail),
  );
  window.addEventListener("navigation-department", (event) =>
    selectPage("department-" + event.detail),
  );
  window.addEventListener("feature-visibility-changed", paint);
  window.addEventListener("bs:owner-session-changed", () => {
    preferences = null;
    paint();
    void reload();
  });
  async function reload() {
    const before = preferences;
    try {
      const result = await loadNavigationPreferences();
      if (preferences === before) received(result);
    } catch {
      // Keep core navigation usable during a preference outage. Editing
      // retries the read before a user can overwrite a previous selection.
      edit.disabled = false;
    }
  }
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void reload();
  });
  if (
    [
      "home",
      "items",
      "knowledge",
      "calculators",
      "software",
      "commonparts",
    ].includes(page)
  )
    void loadFeatureVisibility();
  const account =
    header.querySelector(".ui-site-account") ||
    node("a", "Account", "ui-button ui-site-account");
  account.href = "/project.html";
  account.classList.remove("ui-site-account");
  account.classList.add("ui-site-account-action");
  account.hidden = true;
  const menuButton = node("button", "Account", "ui-button ui-site-account");
  menuButton.type = "button";
  menuButton.setAttribute("aria-haspopup", "menu");
  menuButton.setAttribute("aria-expanded", "false");
  let closeMenu = null;
  menuButton.onclick = () => {
    if (closeMenu) {
      closeMenu();
      return;
    }
    menuButton.setAttribute("aria-expanded", "true");
    closeMenu = contextMenu(
      menuButton,
      null,
      [
        { label: account.textContent || "Account", run: () => account.click() },
        { label: "My settings", href: "/items.html?view=my-settings" },
        ...(preferences?.user?.teamMember
          ? []
          : [{ label: "Website settings", href: "/website-settings.html" }]),
      ],
      {
        label: "Account menu",
        onClose: () => {
          closeMenu = null;
          menuButton.setAttribute("aria-expanded", "false");
        },
      },
    );
  };
  menuButton.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" && !closeMenu) {
      event.preventDefault();
      menuButton.click();
    }
  });
  const accountActions = node("div", "", "ui-site-account-actions");
  const signedOut = !!document.querySelector("[data-signin]");
  if (!signedOut) accountActions.append(siteSearch(visible));
  accountActions.append(departments, menuButton, account);
  inner.append(brand, nav, accountActions);
  header.append(inner);
  if (!signedOut) {
    header.append(shortcuts);
    edit.disabled = true;
    void reload();
  }
  paint();
  if (page === "inventory") setPartsSection(active);
  const sizeHeader = () =>
    document.documentElement.style.setProperty(
      "--site-header-height",
      Math.ceil(header.getBoundingClientRect().height) + "px",
    );
  sizeHeader();
  if (typeof ResizeObserver !== "undefined")
    new ResizeObserver(sizeHeader).observe(header);
  initProjectSignin();
  initBackupReminder(header);
}
