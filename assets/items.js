import { changeInventory, getInventory } from "./inventory-client.js";
import { createBulkOwners } from "./bulk-owners.js";
import {
  featureVisibility,
  previousFeatureVisibility,
} from "./feature-visibility.js";
import { trackingReview } from "./track-parts.js";
import { itemPreferences } from "./item-preferences.js";
import { loadDirectoryLayout } from "./directory-layout.js";
import "./team-client.js";
import {
  attachItemContext,
  saveEngineeringOwner,
  saveManufacturingOwner,
  ownerLabel,
  ownerPart,
  canAssignOwner,
} from "./item-owners.js";
import { beginActivity } from "./activity-feedback.js";
import { createProjectClient } from "./project-client.js";
import { projectLabel } from "./project-identity.js";

import { partLabel } from "./project-presentation.js";
import { initProjectSignin } from "./project-signin.js";
import { requestResult } from "./request-result.js";
import { initSiteHeader, markPageActive } from "./site-header.js";
import {
  catalogOnly,
  directoryRows,
  membershipTarget,
} from "./item-directory.js";
import { partsView } from "./item-view.js";
import { createPartsViews } from "./parts-views.js";
import { loadOrganization } from "./part-organization.js";
import { loadPersonalLists } from "./personal-lists.js";
import { createItemTable } from "./item-table.js";
import { partHref, placementHref } from "./part-links.js";
import { node } from "./workshop-ui.js";

initSiteHeader();
const { button } = window.BSUI,
  client = createProjectClient(),
  endpoint = "/api/project-engine/library",
  list = document.querySelector(".items-scroll"),
  panel = list.closest(".items-panel"),
  search = document.querySelector("#items-search"),
  usage = document.querySelector("#items-usage"),
  count = document.querySelector("#items-count"),
  empty = document.querySelector("#items-empty"),
  error = document.querySelector("#items-error"),
  success = document.querySelector("#items-success"),
  create = document.querySelector("#new-item"),
  dialog = document.querySelector("#item-editor"),
  form = dialog.querySelector("form"),
  fields = form.querySelector("fieldset"),
  feedback = form.querySelector("[role=alert]"),
  submit = form.querySelector("[type=submit]"),
  cancel = form.querySelector("[type=button]"),
  signIn = initProjectSignin({
    onSignIn: () => {
      if (developmentPage) return location.reload();
      feedback.textContent = "";
      void load();
    },
  });

const initialPage = new URLSearchParams(location.search).get("view");
const settingsPage = initialPage === "my-settings";
const developmentPage = initialPage === "development";
if (settingsPage) {
  document.title = "My settings — Building Schmidt";
  document.querySelector(".items-heading h1").textContent = "My settings";
  const directory = document.getElementById("parts-directory");
  directory.hidden = true;
  directory.before(error);
}
let layout,
  readOnly = false;
function rememberLayout() {
  layout?.remember(
    { ...view.layout(), columns: prefs.layout() },
    prefs.customColumns,
  );
}
const view = partsView(list, () => render(loadedCount()), rememberLayout);
const prefs = itemPreferences(
  filter,
  () => {
    setupTable(new URLSearchParams(location.search));
    render(loadedCount());
  },
  rememberLayout,
  developmentPage,
);
let design,
  inventory,
  people = [],
  table,
  features = featureVisibility(),
  items = [],
  projects = new Map();
const loadedCount = () =>
  Math.max(100, list.querySelectorAll("[data-catalog-id]").length);
const views = createPartsViews({
  repaint({ keepSelection = false } = {}) {
    if (!keepSelection) bulk.reset();
    render(loadedCount());
  },
  select(id, collectionList) {
    const params = new URLSearchParams(location.search);
    if (collectionList) {
      params.set("view", "collections");
      params.set("collectionList", collectionList);
    } else {
      params.delete("view");
      params.delete("collectionList");
    }
    if (id === "all") params.delete("category");
    else params.set("category", id);
    history.replaceState(
      null,
      "",
      location.pathname + (params.size ? "?" + params : ""),
    );
    markPageActive(["assemblies", "tools"].includes(id) ? id : "items");
    bulk.reset();
    if (!params.get("sort")) setupTable(params);
    prefs.clear();
  },
  href: workspace,
  reload: load,
  confirm: confirmation,
});
const bulk = createBulkOwners({
  onOrganize: views.organize,
  canOrganize: () => views.ready,
  engineering: true,
  trackingReview,
  async deleteParts(selected) {
    const { deleteParts } = await import("./item-delete.js");
    return deleteParts(selected, client);
  },
  onModeChange() {
    views.close();
    if (bulk.active) success.replaceChildren();
    render(loadedCount());
  },
  saveManufacturing: (command) => changeInventory(inventory, command),
  onSaving(busy) {
    document.getElementById("parts-directory").inert = busy;
    panel.inert = busy;
    if (!busy && view.shell.inert) bulk.selection.inert = true;
    if (!busy && refreshOwners) {
      refreshOwners = false;
      void load();
    }
  },
  async onSaved(message) {
    refreshOwners = false;
    await load();
    confirmation(message);
  },
});
const searchActions = document.querySelector(".items-search-actions");
if (developmentPage) searchActions.prepend(bulk.selection);
else searchActions.before(bulk.selection);
error.before(bulk.bar);

function workshop({ familyId, productId }) {
  return (
    "/workshop.html?" +
    new URLSearchParams({ family: familyId, product: productId })
  );
}
function workspace(item) {
  if (catalogOnly(item)) return workshop(item);
  return partHref(item, { directory: location.search });
}
function projectName(use) {
  if (use.development || use.parentPartId) return use.projectName;
  return [
    projectLabel(projects.get(use.projectId)) || use.projectName,
    use.parentName,
  ]
    .filter(Boolean)
    .join(" · ");
}

function setupTable(params) {
  table = createItemTable(
    document.querySelector("#items-head"),
    document.querySelector("#items-list"),
    {
      tiles: document.querySelector("#items-tiles"),
      columns: prefs.columns(),
      sizing: prefs.sizing,
      column: params.get("sort") || (views.personalOrder ? null : "number"),
      descending: params.get("dir") === "desc",
      onSort(column, descending) {
        const url = new URL(location.href);
        url.searchParams.set("sort", column);
        url.searchParams.set("dir", descending ? "desc" : "asc");
        history.replaceState(null, "", url);
        render();
      },
    },
  );
}

function render(pageSize = 100) {
  const params = new URLSearchParams(location.search);
  const selected =
    params.has("partId") && !params.has("membership")
      ? { partId: params.get("partId") }
      : params.get("item") && {
          itemId: params.get("item"),
          projectId: params.get("project"),
        };
  const filters = {
    ...prefs.read(),
    projectId:
      projects.has(usage.value) ||
      usage.value.startsWith("part:") ||
      usage.value.startsWith("development:")
        ? usage.value
        : "",
    filter: usage.value,
    search: search.value,
    selected: design ? null : selected,
    projectName,
  };
  const source = design
    ? design.items
    : views.visible(items, selected, filters);
  const visible = directoryRows(source, filters);
  if (design) {
    design.render(visible, {
      developmentPage,
      bulk,
      view,
      features,
      views,
      projectName,
      pageSize,
      showMore: render,
      table,
    });
    return;
  }
  const showMemberships = prefs
    .columns()
    .some(([key]) => key === "collections");
  if (showMemberships)
    for (const row of visible) row.collections = views.memberships(row.item);
  count.textContent =
    visible.length +
    (visible.length === 1 ? " part" : " parts") +
    (views.rootCount ? " · " + views.rootCount + " workspaces" : "");
  if (selected)
    count.prepend(button("All parts", prefs.clear, { small: true }), " ");
  // Include every matching original, even when Show more has not rendered it.
  // Existing collections should be editable even in Simple Mode, without
  // first asking the user to add a column or enable purchasing.
  const organize =
    views.ready &&
    (views.hasCollections ||
      showMemberships ||
      !document.getElementById("items-collection").hidden);
  const incomplete = !inventory && (features.inventory || features.team);
  const selectable =
    readOnly || incomplete
      ? []
      : visible.map((row) => row.item).filter(canAssignOwner);
  bulk.update(selectable, inventory, features, organize);
  bulk.selection.hidden = readOnly;
  bulk.selection.inert = incomplete;
  create.hidden = readOnly || views.inCollections || bulk.active;
  create.disabled = bulk.active || readOnly;
  document.querySelector("#items-fit").hidden = view.tiles;
  document.querySelector("#items-sizing-note").hidden = view.tiles;
  const destinations = items.filter(
    (other) =>
      other.destinationRevision && !other.archived && other.occurrenceId,
  );
  table(visible, {
    view,
    features,
    bulk,
    showMore: render,
    projectName,
    expanded: !!selected,
    pageSize,
    href: workspace,
    workshop,
    views,
    readOnly,
    canAdd: (item) =>
      projects.size ||
      (item.kind === "part" &&
        destinations.some((other) => other.partId !== item.partId)),
    add: addToProject,
    membership: editMembership,
    people,
    assign,
  });
  empty.hidden = visible.length > 0 || views.rootCount > 0;
  empty.textContent = selected
    ? "This part is no longer available."
    : views.emptyListMessage ||
      (items.length || source.length
        ? "No parts match this search."
        : "No parts yet. Create a part here to get started.");
}
function filter() {
  view.collapsed.clear();
  const params = new URLSearchParams(location.search);
  for (const key of [
    "q",
    "usage",
    "type",
    "item",
    "project",
    "partId",
    "assign",
  ])
    params.delete(key);
  if (search.value) params.set("q", search.value);
  prefs.write(params);
  history.replaceState(
    null,
    "",
    location.pathname + (params.size ? "?" + params : ""),
  );
  render();
}
function showError(region, problem) {
  region.textContent = problem.message + " ";
  if (problem.status === 401)
    region.append(button("Log in again", () => signIn()));
}

async function loadParts(hint) {
  const readStock = () =>
    getInventory({ directory: true }).catch((problem) => ({ problem }));
  // Only the fresh library response decides which fields can be displayed.
  // A hint lets the directory request overlap the library and layout reads.
  const needsDirectory = (flags) =>
    !settingsPage && (flags?.team || flags?.inventory || flags?.production);
  const pending = needsDirectory(hint) ? readStock() : null;
  const result = await requestResult(
    endpoint,
    { cache: "no-store" },
    {
      valid: (value) =>
        Array.isArray(value?.items) && Array.isArray(value.projects),
    },
  );
  const visible = result.visibility || {
    ...featureVisibility(),
    inventory: result.inventoryVisible !== false,
  };
  const state = needsDirectory(visible) ? await (pending ?? readStock()) : null;
  return { result, visible, state };
}
let loadId = 0;
async function load() {
  const id = ++loadId;
  bulk.reset();
  views.close();
  document.getElementById("parts-rail").inert = true;
  view.shell.inert = true;
  const finish = settingsPage
    ? beginActivity(document.querySelector(".items-page"), "Loading settings…")
    : beginActivity(list, "Loading parts…");
  error.replaceChildren();
  // Keep the existing page of a long directory visible after a placement.
  const pageSize = loadedCount();
  const controls = [
    ...document.querySelectorAll(
      ".items-panel .ui-directory-toolbar :is(input,select,button)",
    ),
  ];
  for (const control of controls) control.disabled = true;
  try {
    const [
      { result, visible, state },
      account,
      organization,
      custom,
      settings,
    ] = await Promise.all([
      loadParts(
        id === 1 ? previousFeatureVisibility() : featureVisibility(null),
      ),
      settingsPage ? null : layout || loadDirectoryLayout("parts"),
      loadOrganization()
        .then((data) => ({ data }))
        .catch((problem) => ({ problem })),
      loadPersonalLists()
        .then((personal) => ({ personal }))
        .catch((personalProblem) => ({ personalProblem })),
      settingsPage ? import("./my-settings.js") : null,
    ]);
    if (id !== loadId) return false;
    projects = new Map(
      result.projects.filter((p) => !p.deletion_state).map((p) => [p.id, p]),
    );
    if (
      custom.personal &&
      organization.data?.account &&
      custom.personal.account !== organization.data.account
    )
      throw Error("Sign-in changed. Reload Parts before continuing.");
    if (settings) {
      // Don't let a failed read look like an empty list that can be saved.
      if (organization.problem || custom.personalProblem)
        throw organization.problem || custom.personalProblem;
      settings.showMySettings({
        items: result.items,
        projects,
        data: organization.data,
        personal: custom.personal,
      });
      return true;
    }
    if (!layout) {
      layout = account;
      view.restore(layout.initial);
      prefs.restore(layout.initial);
      error.before(layout.notice);
    }
    readOnly = result.editing?.engineering === false;
    features = visible;
    inventory = state?.problem ? null : state;
    if (state?.problem) {
      error.textContent = "Some part details could not load. ";
      error.append(button("Retry", load));
    }
    const drafts = result.developmentCount
      ? await import("./development-rows.js")
          .then((m) => m.readDrafts(organization.data?.account))
          .catch(() => {
            if (id === loadId)
              error.append(
                "Development parts unavailable. ",
                button("Retry", load),
              );
            return [];
          })
      : [];
    if (id !== loadId) return false;
    document.querySelector("#items-table").dataset.development = drafts.length
      ? "1"
      : "";
    items = result.items;
    people = attachItemContext(items, inventory, features.team);
    const group = document.querySelector("#items-projects");
    group.replaceChildren();
    const standalone = document.getElementById("items-assemblies");
    standalone.replaceChildren();
    for (const item of items)
      if (item.destinationRevision && item.components?.length)
        standalone.append(
          new Option(partLabel(item, item.name), "part:" + item.partId),
        );

    const designs = new Map();
    for (const draft of drafts)
      if (draft.uses.length)
        designs.set(draft.projectId, draft.development.space);
    for (const [key, name] of designs)
      standalone.append(new Option(name + " · Dev", key));
    standalone.hidden = !standalone.childElementCount;
    for (const project of projects.values())
      group.append(new Option(projectLabel(project), project.id));
    group.hidden = !!result.partsOnly;
    const params = new URLSearchParams(location.search);
    search.value = params.get("q") || "";
    views.refresh({
      drafts,
      readOnly,
      partsOnly: !!result.partsOnly,
      developmentCount: result.developmentCount,
      items,
      projects,
      inventory: features.inventory,
      team: features.team,
      people: inventory ? people : null,
      ...organization,
      ...custom,
    });
    prefs.setup(items.concat(drafts), people, features, params);
    setupTable(params);
    for (const control of controls) control.disabled = false;
    render(pageSize);
    openRequestedEditor(params);
    document.getElementById("parts-rail").inert = false;
    view.shell.inert = false;
    const assign = params.get("assign");
    if (
      params.has("partId") &&
      ["engineering", "manufacturing"].includes(assign)
    )
      list
        .querySelector(
          assign === "engineering"
            ? '[data-field="owner"] .item-owner'
            : '[data-field="mfg"] .item-owner',
        )
        ?.focus();
    return true;
  } catch (problem) {
    if (id !== loadId) return false;
    if (bulk.saving) {
      view.start();
      list.querySelector("#items-list").replaceChildren();
      list.querySelector("#items-tiles").replaceChildren();
      view.finish();
    }
    showError(error, problem);
    error.append(button("Retry", load));
  } finally {
    finish();
  }
}

// Consume a one-time action only after the list loads. Reloading the filtered
// directory after Save or returning with Back must not reopen the dialog.
function openRequestedEditor(params) {
  const membership = params.get("membership"),
    partId = params.get("partId"),
    project = params.get("project"),
    launch = params.get("new") === "workshop",
    family = params.get("family") || "";
  // Opening the manager from a part is a one-time action. Never replay
  // the editor when the user reloads or returns to this list.
  const panel = params.get("collections");
  if (panel === "new" || panel === "manage") {
    params.delete("collections");
    history.replaceState(
      null,
      "",
      location.pathname + (params.size ? "?" + params : ""),
    );
    if (views.ready) void views.open(panel);
    return;
  }
  if (!membership && !launch) return;
  if (membership && !params.has("item")) {
    params.delete("project");
    params.delete("partId");
  }
  for (const key of ["membership", "new", "family"]) params.delete(key);
  history.replaceState(
    null,
    "",
    location.pathname + (params.size ? "?" + params : "") + location.hash,
  );
  if (membership) {
    const item =
      partId !== null
        ? items.find((row) => row.partId === partId)
        : membershipTarget(items, membership, project);
    if (item?.membershipRevision) editMembership(item);
    else error.textContent = "This part is unavailable for catalog listing.";
  } else newItem(true, family);
}

cancel.onclick = () => dialog.close();
dialog.oncancel = (event) => {
  if (submit.disabled) event.preventDefault();
};
let editorRequest = 0;
function edit(
  title,
  label,
  controls,
  save,
  done = (url) => location.assign(url),
  review = null,
) {
  editorRequest++;
  dialog.querySelector("h2").textContent = title;
  submit.textContent = label;
  fields.replaceChildren(...controls);
  feedback.replaceChildren();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    fields.disabled = cancel.disabled = submit.disabled = true;
    feedback.replaceChildren();
    const finish = beginActivity(dialog, "Saving…");
    try {
      const result = await save();
      if (result) {
        dialog.close();
        await done(result);
      }
    } catch (problem) {
      showError(feedback, problem);
      // Keep the form open. A newer project token or duplicate-name warning
      // must be reviewed on a deliberate subsequent submission.
      if (
        !developmentPage &&
        problem.status === 409 &&
        !document.querySelector(".items-page").hidden &&
        (await load()) &&
        review
      ) {
        const message = review({ items, projects });
        feedback.textContent = message;
      }
    } finally {
      finish();
      fields.disabled = cancel.disabled = submit.disabled = false;
    }
  };
  dialog.showModal();
  dialog.scrollTop = fields.scrollTop = 0;
}

// The catalog specifications and duplicate-name chooser are only needed
// while editing. A slow first import must not replace a newer dialog.
async function newItem(include = false, familyId = "", draft = null) {
  const request = ++editorRequest;
  try {
    const { newItemForm } = await import("./item-forms.js");
    if (request !== editorRequest || bulk.active) return;
    newItemForm(
      { edit, endpoint, features, library: () => items, workspace, workshop },
      include,
      familyId,
      draft,
    );
  } catch (problem) {
    if (request !== editorRequest) return;
    if (draft) throw problem;
    showError(error, problem);
  }
}

async function editMembership(item, checked = item.workshopListed) {
  const request = ++editorRequest;
  try {
    const { listingForm } = await import("./item-forms.js");
    if (request !== editorRequest || !items.includes(item) || bulk.active)
      return;
    listingForm({ edit, endpoint, load }, item, checked);
  } catch (problem) {
    if (request === editorRequest) showError(error, problem);
  }
}

async function addToProject(item) {
  const request = ++editorRequest;
  const finish = beginActivity(list, "Loading assembly form…");
  try {
    // Browsing Parts never needs the placement form. A slow first load
    // must not replace a newer editor or place a stale directory record.
    const { placementEditor } = await import("./item-placement.js");
    if (request !== editorRequest || !items.includes(item) || bulk.active)
      return;
    success.replaceChildren();
    placementEditor(item, {
      items,
      projects,
      projectFilter: usage.value,
      client,
      edit,
      onPlaced,
    });
  } catch (problem) {
    if (request === editorRequest) showError(error, problem);
  } finally {
    finish();
  }
}

function confirmation(message, ...links) {
  const dismiss = button("Dismiss", () => success.replaceChildren(), {
    small: true,
  });
  const summary = node("span", message);
  summary.title = message;
  success.replaceChildren(summary, ...links, dismiss);
}

async function onPlaced(result) {
  // Show a confirmed write independently of the refresh. If the refresh
  // fails, Retry only reads the directory and never adds the item twice.
  const open = node("a", "Open assembly");
  open.href = result.parentPartId
    ? partHref({ partId: result.parentPartId })
    : placementHref(result);
  confirmation(result.message, open);
  const left = list.scrollLeft;
  view.shell.inert = true;
  if (await load()) client.acknowledge(result.projectId);
  list.scrollLeft = left;
}

function handoff(message) {
  return new Promise((resolve) => {
    const accept = button("Transfer", () => done(true), {
      small: true,
      variant: "primary",
    });
    const cancel = button("Cancel", () => done(false), { small: true });
    function done(confirmed) {
      success.onkeydown = null;
      success.replaceChildren();
      resolve(confirmed);
    }
    success.onkeydown = (event) => {
      if (event.key === "Escape") done(false);
    };
    success.replaceChildren(node("span", message), accept, cancel);
    cancel.focus({ preventScroll: true });
  });
}

let assigning = false,
  refreshOwners = false;
async function assign(select, item, key) {
  const previous = item[key];
  const person = people.find((p) => p.id === select.value && !p.archived);
  if (!person || assigning || person.id === previous?.id) {
    select.value = previous?.id || "";
    return;
  }
  const left = list.scrollLeft;
  const pageSize = loadedCount();
  const label = ownerLabel(key);
  const part = ownerPart(item);
  assigning = true;
  panel.inert = true;
  success.replaceChildren();
  error.replaceChildren();
  let finish, refresh;
  try {
    if (
      previous &&
      !(await handoff(
        "Transfer " +
          label.toLowerCase() +
          " for " +
          part +
          " from " +
          previous.name +
          " to " +
          person.name +
          "?",
      ))
    ) {
      select.value = previous.id;
      return;
    }
    finish = beginActivity(list, "Saving " + label.toLowerCase() + "…");
    let jobs = [];
    if (key === "owner")
      item.partOwner = await saveEngineeringOwner(item, person.id);
    else {
      inventory = await saveManufacturingOwner(inventory, item, person.id);
      jobs = (inventory.workOrders || []).filter(
        (order) =>
          item.partId &&
          order.partId === item.partId &&
          inventory.releasedWorkOrderIds?.includes(order.id),
      );
    }
    people = attachItemContext(items, inventory);
    const message =
      label +
      " for " +
      part +
      (previous ? " transferred from " + previous.name + " to " : " set to ") +
      item[key].name +
      ".";
    confirmation(
      message +
        (jobs.length
          ? " Released " + jobs.map((j) => j.number).join(", ") + "."
          : ""),
    );
    render(pageSize);
    list.scrollLeft = left;
  } catch (problem) {
    select.value = previous?.id || "";
    showError(error, problem);
    refresh = button("Refresh", load);
    error.append(refresh);
  } finally {
    panel.inert = assigning = false;
    finish?.();
    if (refreshOwners) {
      refreshOwners = false;
      await load();
    }
    if (refresh?.isConnected) refresh.focus();
    else
      list
        .querySelector(
          '[data-field="' +
            key +
            '"] .item-owner[data-part="' +
            CSS.escape(select.dataset.part) +
            '"]',
        )
        ?.focus({ preventScroll: true });
  }
}
window.addEventListener("bs-team-changed", () => {
  if (settingsPage || developmentPage) return;
  if (assigning || bulk.saving) refreshOwners = true;
  else void load();
});
create.onclick = () => newItem();
search.oninput = filter;
window.addEventListener("feature-visibility-changed", ({ detail }) => {
  if (
    developmentPage ||
    !table ||
    Object.keys(detail).every((key) => detail[key] === features[key])
  )
    return;
  if (assigning || bulk.saving) refreshOwners = true;
  else void load();
});
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  // A restored settings form may be for an account that has signed out.
  if (settingsPage || developmentPage) location.reload();
  else void load();
});
if (developmentPage) {
  panel.hidden = true;
  const host = document.querySelector("#parts-context");
  window.addEventListener("bs:owner-session-changed", () => location.reload());
  void Promise.all([
    import("./development.js"),
    loadParts(previousFeatureVisibility()),
    loadDirectoryLayout("development"),
  ])
    .then(([m, { result, visible, state }, account]) => {
      features = visible;
      items = result.items;
      people = attachItemContext(
        items,
        state?.problem ? null : state,
        visible.team,
      );
      layout = account;
      view.restore(layout.initial);
      prefs.restore(layout.initial);
      error.before(layout.notice);
      if (state?.problem)
        error.textContent = "Some part details could not load.";
      return m.development(
        host,
        (draft) => newItem(false, "", draft),
        items,
        (next) => {
          bulk.reset();
          design = next;
          panel.hidden = !next;
          if (!next) return;
          const params = new URLSearchParams(location.search);
          search.value = params.get("q") || "";
          document.querySelector("#items-table").dataset.development = "1";
          prefs.setup(next.items, people, features, params);
          setupTable(params);
          render();
        },
      );
    })
    .catch((problem) => {
      showError(host, problem);
      host.append(button("Retry", () => location.reload()));
    });
} else void load();
