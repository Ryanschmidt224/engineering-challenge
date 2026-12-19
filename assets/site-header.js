import { initBackupReminder } from "./backup-reminder-banner.js";
import { initProjectSignin } from "./project-signin.js";
import { featureVisibility } from "./feature-visibility.js";
import { loadFeatureVisibility } from "./website-settings-client.js";
import { contextMenu } from "./context-menu.js";

// Standalone items use the project editor and keep Items active in the menu.
export function markItemsActive(active) {
  const current = active ? "items" : "home";
  for (const link of document.querySelectorAll(
    "[data-site-header] .ui-site-nav__item",
  )) {
    if (link.dataset.page === current)
      link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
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
  for (const [id, label, href] of [
    ["home", "Projects", projectHref],
    ["items", "Items", "/items.html"],
    ["tasks", "My tasks", "/tasks.html"],
    ["inventory", "Inventory", "/inventory.html"],
    ["knowledge", "Lessons Learned", "knowledge.html"],
    ["calculators", "Calc/Ref", "calculators.html"],
    ["commonparts", "The Workshop", "workshop.html"],
  ]) {
    const item = make("a", "ui-site-nav__item", label);
    item.dataset.page = id;
    item.href = href;
    nav.append(item);
  }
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
  for (const item of nav.children) {
    if (item.dataset.page === header.dataset.siteHeader)
      item.setAttribute("aria-current", "page");
  }
  const inventoryLink = nav.querySelector('[data-page="inventory"]'),
    afterTasks = nav.querySelector('[data-page="tasks"]');
  function updateNavigation() {
    const { inventory, purchasing } = featureVisibility();
    if (!inventory && !purchasing) {
      inventoryLink.remove();
      return;
    }
    inventoryLink.textContent = inventory ? "Inventory" : "Purchase orders";
    if (!nav.contains(inventoryLink)) afterTasks.after(inventoryLink);
  }
  window.addEventListener("feature-visibility-changed", updateNavigation);
  updateNavigation();
  // These pages already fetch settings or receive their flags with My tasks.
  if (
    !["home", "tasks", "inventory", "settings", "commonparts"].includes(
      header.dataset.siteHeader,
    )
  )
    void loadFeatureVisibility();
  initProjectSignin();
  initBackupReminder(header);
}
