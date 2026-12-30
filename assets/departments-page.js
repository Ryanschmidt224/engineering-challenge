import { initSiteHeader } from "./site-header.js";
import { node } from "./workshop-ui.js";
import { button } from "./ui.js";
import { link, quoteURL } from "./sales-ui.js";
import { requestResult } from "./request-result.js";
import {
  loadNavigationPreferences,
  saveNavigationPreferences,
} from "./navigation-preferences.js";
import { canEdit } from "./department-access.js";
import { changeInventory, getWorkflow } from "./inventory-client.js";
import { advanceTask } from "./task-client.js";
import { loadWebsiteSettings } from "./website-settings-client.js";
import { featureVisibility } from "./feature-visibility.js";
import {
  departmentTabs,
  layouts,
  enabledDepartment,
  initialDepartment,
} from "./department-model.js";

const content = document.getElementById("department-content");
const heading = document.querySelector(".department-heading h1");
const home = document.getElementById("home"),
  selector = document.getElementById("department");
const identity = document.getElementById("identity");
const feedback = document.querySelector(".department-feedback"),
  error = document.querySelector(".department-problem");
const read = (url) =>
  requestResult(url, { credentials: "same-origin", cache: "no-store" });
const selected = () => new URL(location.href).searchParams.get("department");
const searches = new Map();
let user,
  department,
  tabs,
  ledger,
  preferences,
  epoch = 0,
  saving = false;
const departmentHome = () => "department-" + department;

function homeLabel() {
  const current = preferences?.home === departmentHome();
  home.textContent = current ? "Reset home" : "Make my home";
  home.setAttribute(
    "aria-label",
    current ? "Reset home" : "Make " + layouts[department].name + " my home",
  );
}

window.addEventListener("navigation-preferences-changed", ({ detail }) => {
  if (user?.id !== detail.account || !department) return;
  preferences = detail;
  homeLabel();
});

home.onclick = async () => {
  const reset = preferences?.home === departmentHome();
  const ownEpoch = epoch;
  home.disabled = true;
  error.replaceChildren();
  try {
    if (!preferences) throw Error("Could not load your navigation.");
    await saveNavigationPreferences(preferences, {
      home: reset ? null : departmentHome(),
    });
    if (epoch === ownEpoch)
      feedback.textContent = reset
        ? "Default home restored."
        : layouts[department].name + " is your home.";
  } catch (problem) {
    if (epoch === ownEpoch) report(problem);
  } finally {
    if (epoch === ownEpoch) home.disabled = false;
  }
};

function destination(id, tab) {
  const url = new URL("/departments.html", location.origin);
  url.searchParams.set("department", id);
  if (tab) url.hash = tab;
  return url.pathname + url.search + url.hash;
}
selector.onchange = () => {
  history.pushState(null, "", destination(selector.value));
  void load();
};

async function apply(row, control) {
  if (saving) return;
  const ownEpoch = epoch;
  saving = true;
  control.disabled = true;
  error.replaceChildren();
  try {
    if (row.invoice) {
      const issuing = row.invoice.action === "issueInvoice";
      const confirmed = await window.BSConfirmation.open({
        title: (issuing ? "Mark issued · " : "Mark paid · ") + row.ref,
        message:
          row.title +
          " · " +
          row.status +
          ". " +
          (issuing
            ? "Confirm the invoice has already been sent. This records issuance only."
            : "Confirm payment was received in full. This records payment only."),
        confirmLabel: issuing ? "Mark issued" : "Mark paid",
      });
      if (!confirmed || epoch !== ownEpoch) return;
      await changeInventory(ledger, row.invoice);
    } else await advanceTask(row.claim, "claim");
    if (epoch !== ownEpoch) return;
    if (row.claim)
      history.replaceState(null, "", destination(department, "mine"));
    await load(row.ref + (row.claim ? " assigned to you." : " updated."));
  } catch (problem) {
    if (epoch === ownEpoch) report(problem);
  } finally {
    control.disabled = false;
    saving = false;
  }
}

function renderRow(row) {
  const el = node("article", "", "department-row");
  const record = node("div"),
    summary = node("div"),
    actions = node("div", "", "department-actions");
  const ref = link(row.ref || row.title, row.href);
  record.append(ref, node("strong", row.title), node("small", row.detail));
  summary.append(node("strong", row.status));
  if (row.note) summary.append(node("small", row.note));
  if (row.claim || row.invoice) {
    const label = row.claim
      ? "Claim"
      : row.invoice.action === "issueInvoice"
        ? "Mark issued"
        : "Mark paid";
    const type = button(label, () => void apply(row, type), {
      variant: "primary",
    });
    actions.append(type);
  }
  actions.append(
    link(row.action || "Open", row.href, !row.claim && !row.invoice),
  );
  el.append(record, summary, actions);
  return el;
}

function showTab() {
  const visible =
    tabs.find((t) => t.id === location.hash.slice(1)) ||
    tabs.find((t) => t.rows.length) ||
    tabs[0];
  const nav = node("nav", "", "ui-section-nav ui-view-tabs"),
    toolbar = node("div", "", "department-toolbar");
  nav.setAttribute("aria-label", layouts[department].name + " views");
  for (const t of tabs) {
    const a = link(t.label, destination(department, t.id));
    a.append(node("span", t.rows.length));
    if (t === visible) a.setAttribute("aria-current", "page");
    a.onclick = (e) => {
      if (e.button || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (t === visible) return;
      history.pushState(null, "", a.href);
      showTab();
      content.querySelector('[aria-current="page"]').focus();
    };
    nav.append(a);
  }
  const filter = node("input", "", "ui-control");
  const searchKey = department + "/" + visible.id;
  filter.type = "search";
  filter.value = searches.get(searchKey) || "";
  filter.placeholder = "Filter " + visible.label.toLowerCase();
  filter.setAttribute("aria-label", "Filter records");
  toolbar.append(filter);
  const routes = layouts[department];
  if (
    department !== "management" ||
    (featureVisibility().inventory && featureVisibility().production)
  )
    toolbar.append(link(...routes.link));
  if (department === "engineering" && featureVisibility().team)
    toolbar.append(link("Engineering inbox", "/tasks.html?view=inbox"));
  if (department === "sales" && canEdit(user, "Sales"))
    toolbar.append(link("New customer quote", quoteURL("new"), true));
  if (department === "purchasing")
    toolbar.append(link("Receiving", "/inventory.html#receiving"));
  if (
    ["machining", "assembly"].includes(department) &&
    featureVisibility().team
  )
    toolbar.append(link("Operations", "/tasks.html?view=tasks"));
  toolbar.append(button("Refresh", () => void load()));
  const body = node("div", "", "department-body"),
    rows = node("div");
  body.append(nav, toolbar, rows);
  content.replaceChildren(body);
  function draw() {
    const query = filter.value.trim().toLocaleLowerCase();
    const data = query
      ? visible.rows.filter((r) =>
          [r.ref, r.title, r.status, r.detail, r.note]
            .join(" ")
            .toLocaleLowerCase()
            .includes(query),
        )
      : visible.rows;
    rows.replaceChildren();
    let count = 0;
    function more() {
      const next = data.slice(count, count + 50);
      rows.append(...next.map(renderRow));
      count += next.length;
      if (count < data.length) {
        const control = button("Show more", () => {
          control.remove();
          more();
        });
        rows.append(control);
      }
    }
    if (data.length) more();
    else
      rows.append(
        node(
          "p",
          query ? "No matching records." : visible.empty,
          "department-empty",
        ),
      );
  }
  filter.oninput = () => {
    searches.set(searchKey, filter.value);
    draw();
  };
  draw();
}

function report(problem) {
  error.textContent = problem.message + " ";
  error.append(
    button("Reload", () =>
      showingDirectory ? location.reload() : void load(),
    ),
  );
}

async function load(message = "") {
  const token = ++epoch;
  error.replaceChildren();
  content.replaceChildren();
  feedback.textContent = "Loading department…";
  tabs = null;
  ledger = null;
  home.disabled = true;
  try {
    const [{ user: account }, navigation] = await Promise.all([
      read("/api/accounts"),
      loadNavigationPreferences().catch(() => null),
      loadWebsiteSettings(),
    ]);
    if (token !== epoch) return;
    if (account?.id !== user?.id) searches.clear();
    if (!account?.id || !(account.role === "admin" || account.teamMember))
      throw Error("Sign in with your team account to open Departments.");
    user = account;
    preferences = navigation?.account === user.id ? navigation : null;
    const features = featureVisibility();
    const preferred = preferences?.home?.startsWith("department-")
      ? preferences.home.slice("department-".length)
      : null;
    const available = (key) =>
      enabledDepartment(key, features) &&
      (key !== "management" || features.production || features.purchasing);
    // Explicit department links still describe a paused feature. A default
    // landing should always open a department the person can actually browse.
    department = initialDepartment(user, selected() || preferred);
    if (!selected() && !available(department)) {
      const assigned = initialDepartment(user);
      department = available(assigned) ? assigned : "engineering";
    }
    const layout = layouts[department];
    window.dispatchEvent(
      new CustomEvent("navigation-department", { detail: department }),
    );
    selector.value = department;
    selector.disabled = false;
    heading.textContent = layout.title;
    document.title = layout.title + " — Building Schmidt";
    identity.textContent = [
      user.displayName || user.email,
      department !== "management" && !canEdit(user, layout.name) && "View only",
    ]
      .filter(Boolean)
      .join(" · ");
    home.disabled = false;
    homeLabel();
    if (!available(department)) {
      feedback.textContent =
        "This feature is turned off in Website settings. Choose another department.";
      return;
    }
    // Never fetch the entire catalog to display a shift or the shop's
    // operating history for Accounting. These lightweight reads are live.
    const state = await (department === "engineering"
      ? read("/api/project-engine/library")
      : ["machining", "assembly"].includes(department)
        ? getWorkflow()
        : read("/api/inventory?view=departments"));
    if (token !== epoch) return;
    ledger = state;
    tabs = departmentTabs(department, state, user, features);
    showTab();
    feedback.textContent = message;
  } catch (problem) {
    if (token !== epoch) return;
    feedback.textContent = "";
    report(problem);
  }
}
initSiteHeader();
const directory = new URLSearchParams(location.search).get("directory");
const showingDirectory = ["customers", "people", "vendors"].includes(directory);
if (showingDirectory) {
  void import("./resource-directory.js")
    .then(({ showDirectory }) => showDirectory(directory))
    .catch(report);
} else {
  for (const [id, { name }] of Object.entries(layouts))
    selector.add(new Option(name, id));
  window.addEventListener("popstate", () => void load());
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void load();
  });
  void load();
}
