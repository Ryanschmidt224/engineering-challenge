import { initBackupReminder } from "./backup-reminder-banner.js";
import { initProjectSignin } from "./project-signin.js";
import { featureVisibility } from "./feature-visibility.js";
import { loadFeatureVisibility } from "./website-settings-client.js";
import { contextMenu } from "./context-menu.js";
import { itemIcon } from "./item-icon.js";

const parts = [
  ["items", "All items", "/items.html"],
  ["inventory", "Inventory", "/inventory.html#stock"],
  ["commonparts", "Workshop", "/workshop.html"],
  ["orders", "Purchase orders", "/inventory.html#orders"],
];
const knowledge = [
  ["knowledge", "All knowledge", "/knowledge.html"],
  ["lessons", "Lessons learned", "/knowledge.html?view=lessons"],
  ["reference", "Reference", "/calculators.html?view=reference"],
  ["calculators", "Calculators", "/calculators.html"],
];

function markCurrent(links, key, current) {
  for (const link of links) {
    if (link.dataset[key] === current)
      link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

// Purchase orders stay under Parts. The other inventory workspaces have
// their own top-level links and can switch without reloading the page.
export function setPartsSection(section) {
  const nav = document.querySelector('[data-section-nav="items"]');
  const dedicated =
    section === "customer-orders" || section === "manufacturing";
  if (nav) {
    nav.hidden = dedicated;
    markCurrent(nav.children, "section", section);
  }
  markCurrent(
    document.querySelectorAll("[data-site-header] .ui-site-nav__item"),
    "page",
    dedicated || section === "inventory" ? section : "items",
  );
}

function sectionNavigation(page) {
  const isParts = parts.some(([id]) => id === page);
  if (!isParts && !knowledge.some(([id]) => id === page)) return page;
  const parent = isParts ? "items" : "knowledge";
  const nav = document.createElement("nav");
  nav.className = "ui-section-nav";
  nav.dataset.sectionNav = parent;
  nav.setAttribute("aria-label", isParts ? "Parts" : "Knowledge");
  const links = new Map();
  for (const [id, title, href] of isParts ? parts : knowledge) {
    const link = document.createElement("a");
    link.href = href;
    link.textContent = title;
    link.dataset.section = id;
    nav.append(link);
    links.set(id, link);
  }

  if (page === "items") document.querySelector(".items-panel").prepend(nav);
  else if (page === "inventory")
    document.querySelector(".inventory-heading").after(nav);
  else if (page === "calculators")
    document.querySelector(".calculators-page h1").after(nav);
  else {
    const heading = document.querySelector(
      page === "commonparts" ? ".workshop-heading" : ".knowledge-heading",
    );
    const row = document.createElement("div");
    row.className = "ui-page";
    row.append(nav);
    heading.after(row);
  }

  if (isParts) {
    function showSections() {
      const { inventory, purchasing } = featureVisibility();
      links.get("inventory").hidden = !inventory;
      links.get("orders").hidden = !purchasing;
    }
    window.addEventListener("feature-visibility-changed", showSections);
    showSections();
    markCurrent(nav.children, "section", page);
    if (page === "inventory") return "inventory";
  } else {
    const params = new URLSearchParams(location.search);
    let section = page;
    if (
      page === "knowledge" &&
      (params.has("bit") || params.get("view") === "lessons")
    )
      section = "lessons";
    if (page === "calculators" && params.get("view") === "reference")
      section = "reference";
    markCurrent(nav.children, "section", section);
  }
  return parent;
}

// Standalone items use the project editor and keep Parts active in the menu.
export function markItemsActive(active) {
  markCurrent(
    document.querySelectorAll("[data-site-header] .ui-site-nav__item"),
    "page",
    active ? "items" : "home",
  );
}

// Shared top-level navigation.
export function initSiteHeader() {
  const header = document.querySelector("[data-site-header]");
  if (!header || header.dataset.headerReady) return;
  header.dataset.headerReady = "1";
  const projectHref = "/project.html";
  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    el.className = className;
    if (text) el.textContent = text;
    return el;
  };
  const inner = make("div", "ui-site-header__inner ui-page");
  const brand = make("a", "ui-site-brand", "BUILDING ");
  brand.href = projectHref;
  brand.append(make("span", "", "SCHMIDT"));
  const nav = make("nav", "ui-site-nav");
  nav.setAttribute("aria-label", "Main navigation");
  const inventoryLinks = [];
  for (const [id, label, href, icon] of [
    ["items", "Parts", "/items.html", "part"],
    ["home", "Projects", projectHref, "folder"],
    ["customer-orders", "Orders", "/inventory.html#customer-orders", "orders"],
    ["inventory", "Inventory", "/inventory.html#stock", "inventory"],
    [
      "manufacturing",
      "Manufacturing",
      "/inventory.html#manufacturing",
      "manufacturing",
    ],
    ["tasks", "My Work", "/tasks.html", "tasks"],
    ["knowledge", "Knowledge", "/knowledge.html", "book"],
  ]) {
    const item = make("a", "ui-site-nav__item", label);
    item.dataset.page = id;
    item.href = href;
    item.prepend(itemIcon(icon));
    nav.append(item);
    if (href.startsWith("/inventory.html")) inventoryLinks.push(item);
  }
  function showInventory() {
    for (const link of inventoryLinks)
      link.hidden = !featureVisibility().inventory;
  }
  window.addEventListener("feature-visibility-changed", showInventory);
  showInventory();
  // Project pages and the sign-in page share "home". Their concurrent
  // settings reads share a request. My Work uses its own visibility flags.
  if (
    ["home", "items", "knowledge", "calculators"].includes(
      header.dataset.siteHeader,
    )
  )
    void loadFeatureVisibility();
  const account =
    header.querySelector(".ui-site-account") ||
    make("a", "ui-button ui-site-account", "Account");
  account.href = "/project.html";
  account.classList.remove("ui-site-account");
  account.classList.add("ui-site-account-action");
  account.hidden = true;
  const menuButton = make("button", "ui-button ui-site-account", "Account");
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
        { label: "Website settings", href: "/website-settings.html" },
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
  const accountActions = make("div", "ui-site-account-actions");
  accountActions.append(menuButton, account);
  inner.append(brand, nav, accountActions);
  header.append(inner);
  // Sticky page controls follow the actual responsive header height.
  const sizeHeader = () =>
    document.documentElement.style.setProperty(
      "--site-header-height",
      Math.ceil(header.getBoundingClientRect().height) + "px",
    );
  sizeHeader();
  if (typeof ResizeObserver !== "undefined")
    new ResizeObserver(sizeHeader).observe(header);
  markCurrent(
    nav.children,
    "page",
    sectionNavigation(header.dataset.siteHeader),
  );
  initProjectSignin();
  initBackupReminder(header);
}
