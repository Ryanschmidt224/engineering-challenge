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

const parts = [
  ["items", "All parts", "/items.html"],
  ["commonparts", "Catalog", "/workshop.html"],
];
const orders = [
  ["quotes", "Quotes", "/inventory.html#quotes", "inventory"],
  [
    "customer-orders",
    "Customer orders",
    "/inventory.html#customer-orders",
    "inventory",
  ],
  [
    "internal-orders",
    "Internal orders",
    "/inventory.html#internal-orders",
    "inventory",
  ],
  ["orders", "Purchase orders", "/inventory.html#orders", "purchasing"],
  ["receiving", "Receiving", "/inventory.html#receiving", "purchasing"],
];
const knowledge = [
  ["knowledge", "All knowledge", "/knowledge.html"],
  ["lessons", "Lessons learned", "/knowledge.html?view=lessons"],
  ["reference", "Reference", "/calculators.html?view=reference"],
  ["calculators", "Calculators", "/calculators.html"],
  ["software", "Software", "/software.html"],
];

function markCurrent(links, key, current) {
  for (const link of links) {
    if (link.dataset[key] === current)
      link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

// Stock and planning are part tools. Orders and Manufacture share their
// document but have distinct main links, including on deep links and history.
export function setPartsSection(section) {
  const nav = document.querySelector('[data-section-nav="orders"]');
  const inOrders = orders.some(([id]) => id === section);
  if (nav) {
    nav.hidden = !inOrders;
    markCurrent(nav.children, "section", section);
  }
  markCurrent(
    document.querySelectorAll("[data-site-header] .ui-site-nav__item"),
    "page",
    inOrders ? "orders" : section === "inventory" ? "items" : section,
  );
}

function sectionNavigation(page) {
  const group = [
    ["items", "Parts", parts],
    ["knowledge", "Knowledge", knowledge],
    ["orders", "Orders", orders],
  ].find(([id, , sections]) =>
    id === "orders"
      ? page === "inventory"
      : sections.some(([key]) => key === page),
  );
  if (!group) return page;
  const [parent, label, sections] = group;
  const nav = document.createElement("nav");
  nav.className = "ui-section-nav";
  nav.dataset.sectionNav = parent;
  nav.setAttribute("aria-label", label);
  const links = new Map();
  for (const [id, title, href] of sections) {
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
  else if (page === "calculators" || page === "software")
    document.querySelector("." + page + "-page h1").after(nav);
  else {
    const heading = document.querySelector(
      page === "commonparts" ? ".workshop-heading" : ".knowledge-heading",
    );
    const row = document.createElement("div");
    row.className = "ui-page";
    row.append(nav);
    heading.after(row);
  }

  if (parent === "orders") {
    nav.hidden = true;
    function showSections() {
      const features = featureVisibility({});
      for (const [id, , , feature] of orders)
        links.get(id).hidden =
          !features[feature] ||
          (feature === "inventory" && !features.production);
    }
    window.addEventListener("feature-visibility-changed", showSections);
    showSections();
    const target = location.hash.slice(1);
    if (target === "manufacturing") return "manufacturing";
    if (orders.some(([id]) => id === target)) return "orders";
    return "items";
  }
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
  return parent;
}

// Standalone items use the project editor and keep Parts active in the menu.
export function markItemsActive() {
  markCurrent(
    document.querySelectorAll("[data-site-header] .ui-site-nav__item"),
    "page",
    "items",
  );
}

// Shared top-level navigation.
export function initSiteHeader() {
  const header = document.querySelector("[data-site-header]");
  if (!header || header.dataset.headerReady) return;
  header.dataset.headerReady = "1";
  const projectHref = "/items.html";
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
  nav.addEventListener("click", rememberMenu);
  const inventoryLinks = [];
  for (const [id, label, href, icon] of [
    ["orders", "Orders", "/inventory.html#customer-orders", "orders"],
    ["items", "Parts", "/items.html", "part"],
    [
      "manufacturing",
      "Manufacture",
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
    if (id === "tasks" || href.startsWith("/inventory.html"))
      inventoryLinks.push(item);
  }
  function showInventory() {
    const { inventory, purchasing, team, production } = featureVisibility(
      previousFeatureVisibility() ?? {},
    );
    const demand = inventory && production;
    for (const link of inventoryLinks) {
      if (link.dataset.page === "orders") {
        link.hidden = !demand && !purchasing;
        link.href = demand
          ? "/inventory.html#customer-orders"
          : "/inventory.html#orders";
      } else
        link.hidden =
          link.dataset.page === "tasks" ? production || !team : !production;
    }
    if (header.dataset.siteHeader === "tasks") {
      markCurrent(nav.children, "page", production ? "manufacturing" : "tasks");
    }
  }
  window.addEventListener("feature-visibility-changed", showInventory);
  showInventory();
  // Project pages and the sign-in page share "home". Their concurrent
  // settings reads share a request. My Work uses its own visibility flags.
  if (
    ["home", "items", "knowledge", "calculators", "software"].includes(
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
        { label: "My settings", href: "/items.html?view=my-settings" },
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
  const departments = make("a", "ui-button ui-departments-link");
  departments.href = "/departments.html";
  departments.setAttribute("aria-label", "Departments");
  departments.append(itemIcon("assembly"), make("span", "", "Departments"));
  if (header.dataset.siteHeader === "departments")
    departments.setAttribute("aria-current", "page");
  accountActions.append(departments, menuButton, account);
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
  if (header.dataset.siteHeader !== "tasks")
    markCurrent(
      nav.children,
      "page",
      header.dataset.siteHeader === "home"
        ? "items"
        : sectionNavigation(header.dataset.siteHeader),
    );
  initProjectSignin();
  initBackupReminder(header);
}
