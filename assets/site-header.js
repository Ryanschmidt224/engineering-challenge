import { initBackupReminder } from "./backup-reminder-banner.js";
import { initProjectSignin } from "./project-signin.js";
import {
  featureVisibility,
  previousFeatureVisibility,
  rememberMenu,
} from "./feature-visibility.js";
import { loadFeatureVisibility } from "./website-settings-client.js";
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

export function pagePin(id) {
  const pin = node("button", "", "ui-button ui-button--quiet ui-pin-toggle");
  pin.type = "button";
  pin.append(itemIcon("pin"));
  pin.hidden = true;
  if (id) pin.dataset.pagePin = id;
  return pin;
}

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
export function markPageActive(id) {
  selectPage?.(id);
}
export function markItemsActive() {
  selectPage?.("items");
}

function startingPage(page) {
  const params = new URLSearchParams(location.search);
  const view = params.get("view");
  if (page === "home") return "items";
  if (page === "items") {
    if (view === "development") return view;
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

const tabs = {
  orders: [
    "quotes",
    "customer-orders",
    "internal-orders",
    "orders",
    "receiving",
  ],
  manufacturing: ["manufacturing", "assemble"],
  shipping: ["ready-to-ship", "invoices", "payments"],
  parts: ["items", "stock"],
  knowledge: [
    ...pages.filter((p) => p.section === "knowledge").map((p) => p.id),
    "customers",
  ],
};

// Remember a queue, never the specific job or customer a person opened.
// Validate even same-tab choices against the current account's enabled pages.
function stageTarget(key, active, flags, account) {
  const enabled = tabs[key].filter((id) =>
    pageVisible(pageById.get(id), flags),
  );
  if (account) {
    const name = "bs-stage." + account + "." + key;
    try {
      if (enabled.includes(active)) sessionStorage.setItem(name, active);
      const last = sessionStorage.getItem(name);
      if (enabled.includes(last)) return last;
    } catch {
      // Storage is optional on shared and private workstations.
    }
  }
  return enabled.includes(active) ? active : enabled[0];
}

function secondaryNavigation(page, flow) {
  const bars = [];
  function add(key, title, ids) {
    const bar = node("nav", "", "ui-section-nav");
    bar.dataset.sectionNav = key;
    bar.setAttribute("aria-label", title);
    const links = ids.map((id) => {
      const label = {
        items: key === "parts" ? "Parts" : "All parts",
        "ready-to-ship": "Shipping",
        stock: key === "stock" ? "Stock" : "Inventory",
        knowledge: "All knowledge",
        instructions: "Instructions",
      }[id];
      return pageLink(id, label);
    });
    bar.addEventListener("click", rememberMenu);
    bars.push({ bar, links });
    return bar;
  }
  for (const [key, ids] of Object.entries(tabs))
    flow.append(add(key, key === "orders" ? "Orders" : sections[key], ids));
  const sub = {
    items: ["items", "assemblies", "collections", "commonparts", "development"],
    stock: ["stock", "planning"],
  };
  for (const [key, ids] of Object.entries(sub)) {
    const bar = add(
      key,
      key === "items" ? "Part views" : "Inventory views",
      ids,
    );
    bar.classList.add("ui-view-tabs");
    flow.append(bar);
  }
  return (parent, group, active) => {
    const flags = features();
    for (const { bar, links } of bars) {
      bar.hidden =
        bar.parentNode === flow &&
        bar.dataset.sectionNav !== group &&
        bar.dataset.sectionNav !== parent;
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
        current(
          link,
          link.dataset.destination ===
            (sub[bar.dataset.sectionNav] ? active : parent),
        );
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

function headerButton(label, icon, css, popup, caption = label) {
  const button = node("button", "", "ui-button " + css);
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-haspopup", popup);
  button.append(itemIcon(icon), node("span", caption));
  return button;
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
  const flow = node("div", "", "ui-workflow");
  const nav = node("nav", "", "ui-site-nav");
  nav.setAttribute("aria-label", "Main navigation");
  header.addEventListener("click", rememberMenu);
  flow.append(nav);
  nav.addEventListener("click", rememberMenu);
  const stages = Object.keys(tabs).map((key) => {
    const link = node("a", sections[key], "ui-site-nav__item");
    link.dataset.page = key;
    link.prepend(itemIcon({ parts: "part", knowledge: "book" }[key] || key));
    nav.append(link);
    return link;
  });
  const resources = headerButton(
    "Resources",
    "resources",
    "ui-site-nav__item",
    "dialog",
  );
  const shortcuts = node("div", "", "ui-pin-bar");
  const pins = node("nav", "", "ui-pins");
  pins.setAttribute("aria-label", "Pinned pages");
  const edit = headerButton(
    "Edit pins",
    "pin",
    "ui-button--quiet",
    "dialog",
    "Pins",
  );
  shortcuts.append(pins);
  let showPins = false;
  const pin = pagePin();
  let pinWrite = Promise.resolve();
  let preferences,
    active = startingPage(page);
  const visible = () =>
    pages.filter((p) => pageVisible(p, features(), preferences?.user));
  const ordered = () => preferences?.pins ?? defaultPins(preferences?.user);
  const secondary = secondaryNavigation(page, flow);
  if (page !== "home") document.querySelector("h1")?.after(pin);
  const departments = node("a", "", "ui-button ui-departments-link");
  departments.href = "/departments.html";
  departments.setAttribute("aria-label", "Departments");
  departments.append(itemIcon("assembly"), node("span", "Departments"));
  selectPage = (id) => {
    active = id;
    const entry = pageById.get(id);
    let group = entry?.section;
    const flags = features();
    for (const control of [
      pin,
      ...document.querySelectorAll("[data-page-pin]"),
    ]) {
      const target = control.dataset.pagePin || id;
      const page = pageById.get(target);
      control.hidden =
        !showPins ||
        !preferences ||
        !page ||
        !pageVisible(page, flags, preferences.user);
      if (control.hidden) continue;
      const pinned = ordered().includes(target);
      control.title = (pinned ? "Unpin " : "Pin ") + page.label;
      control.setAttribute("aria-label", control.title);
      control.setAttribute("aria-pressed", String(pinned));
      control.onclick = async () => {
        control.disabled = true;
        const { account, session } = preferences;
        // Serialize separate tab buttons against the last confirmed revision.
        // Keep the clicked destination even if the active page changes.
        pinWrite = pinWrite.then(() => {
          if (
            preferences?.account === account &&
            preferences.session === session &&
            ordered().includes(target) === pinned
          )
            return customize("pin", target);
        });
        await pinWrite;
        control.disabled = false;
      };
    }
    if (
      [
        "items",
        "assemblies",
        "collections",
        "tools",
        "development",
        "commonparts",
        "stock",
        "planning",
      ].includes(id)
    )
      group = "parts";
    if (id === "customers") group = "knowledge";
    if (group === "departments") {
      if (["department-sales", "department-purchasing"].includes(id))
        group = "orders";
      if (["department-shipping", "department-accounting"].includes(id))
        group = "shipping";
    }
    const parent =
      id === "shipments"
        ? "ready-to-ship"
        : {
            // Saved vendor pins still open the focused list under Quotes.
            "vendor-quotes": "quotes",
            "invoice-actions": "quotes",
            "vendor-orders": "customer-orders",
            configurations: "quotes",
            trace: "manufacturing",
            plan: "manufacturing",
            done: "manufacturing",
            tools: "items",
            development: "items",
            commonparts: "items",
            planning: "stock",
            assemblies: "items",
            collections: "items",
            "my-settings": "items",
          }[id] || id;
    for (const link of stages) {
      const key = link.dataset.page;
      const target = stageTarget(key, parent, flags, preferences?.account);
      link.hidden = !target;
      if (target) link.href = pageById.get(target).href;
      current(link, group === key);
    }
    current(resources, !stages.some((s) => s.dataset.page === group));
    current(
      departments,
      page === "departments" &&
        !["people", "customers", "vendors"].includes(id),
    );
    for (const link of pins.children)
      current(link, link.dataset.destination === active);
    secondary(parent, group, active);
    for (const a of flow.querySelectorAll(
      ".ui-section-nav a[data-destination]",
    )) {
      if (!showPins) {
        a.querySelector(".ui-pin-toggle")?.remove();
        continue;
      }
      if (!a.querySelector(".ui-pin-toggle")) {
        const b = pagePin(a.dataset.destination);
        b.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        a.append(b);
      }
    }
  };
  function paint() {
    const enabled = new Set(visible().map((p) => p.id));
    pins.replaceChildren(
      ...(preferences ? ordered() : [])
        .filter((id) => enabled.has(id))
        .map((id) => pageLink(id)),
    );
    selectPage(active);
  }
  function received(next) {
    flow.querySelector(".ui-pin-error")?.remove();
    preferences = next;
    settings.hidden = !!preferences.user?.teamMember;
    edit.disabled = false;
    paint();
  }
  async function customize(mode, id) {
    try {
      if (mode === "account") {
        const { contextMenu } = await import("./context-menu.js");
        if (menuButton.getAttribute("aria-expanded") === "true" && !closeMenu)
          openMenu(contextMenu);
        return;
      }
      const previous = preferences;
      const { navigationDialog, togglePin } =
        await import("./navigation-dialog.js");
      if (mode === "pin")
        await togglePin(
          previous,
          previous.pins ?? defaultPins(previous.user),
          id,
        );
      else {
        await pinWrite;
        await navigationDialog(mode, visible, ordered, preferences, received);
      }
    } catch (problem) {
      if (mode === "account") menuButton.setAttribute("aria-expanded", "false");
      const error = node("span", problem.message, "ui-pin-error");
      error.setAttribute("role", "alert");
      flow.querySelector(".ui-pin-error")?.remove();
      flow.append(error);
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
    showPins = false;
    preferences = null;
    edit.disabled = true;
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
  const account = node("a", "Account", "ui-button ui-site-account-action");
  account.href = "/project.html";
  account.hidden = true;
  const menuButton = headerButton("User", "person", "ui-site-account", "menu");
  menuButton.setAttribute("aria-expanded", "false");
  let closeMenu = null;
  menuButton.onclick = () => {
    if (closeMenu) {
      closeMenu();
      return;
    }
    const open = menuButton.getAttribute("aria-expanded") !== "true";
    menuButton.setAttribute("aria-expanded", String(open));
    if (open) void customize("account");
  };
  function openMenu(contextMenu) {
    closeMenu = contextMenu(
      menuButton,
      null,
      [
        { label: account.textContent || "Account", run: () => account.click() },
        { label: "Tasks", href: "/tasks.html?view=tasks" },
        { label: "Edit pins", run: () => edit.click() },
        {
          label: showPins ? "Hide pin controls" : "Show pin controls",
          run: () => {
            showPins = !showPins;
            paint();
            paint();
          },
        },
        { label: "Resources", run: () => resources.click() },
        { label: "Departments", href: departments.href },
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
  }
  menuButton.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" && !closeMenu) {
      event.preventDefault();
      menuButton.click();
    }
  });
  const accountActions = node("div", "", "ui-site-account-actions");
  const signedOut = !!document.querySelector("[data-signin]");
  const settings = pageLink("settings", "Settings");
  settings.className = "ui-button";
  settings.prepend(itemIcon("settings"));
  if (!signedOut) accountActions.append(settings);
  if (!signedOut) accountActions.append(siteSearch(visible));
  accountActions.append(menuButton, account);
  inner.append(brand, shortcuts, accountActions);
  header.append(inner);
  // Only the utility row sticks, so the tall mobile tabs never cover a
  // work order or intercept a drag when the page scrolls.
  header.after(flow);
  if (signedOut) shortcuts.replaceChildren();
  else {
    edit.disabled = true;
    void reload();
  }
  paint();
  const sizeHeader = () =>
    document.documentElement.style.setProperty(
      "--site-header-height",
      Math.ceil(header.getBoundingClientRect().height) + "px",
    );
  sizeHeader();
  if (typeof ResizeObserver !== "undefined")
    new ResizeObserver(sizeHeader).observe(header);
  initProjectSignin();
  initBackupReminder(flow);
}
