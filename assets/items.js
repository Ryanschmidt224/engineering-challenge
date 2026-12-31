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
import { itemTypeChoices } from "./system-labels.js";
import { beginActivity } from "./activity-feedback.js";
import { createProjectClient } from "./project-client.js";
import { projectLabel } from "./project-identity.js";
import { genericPartNameLimit } from "./project-item-model.js";

import { partLabel } from "./project-presentation.js";
import { initProjectSignin } from "./project-signin.js";
import { partSourceChoices } from "./project-sourcing.js";
import { requestResult } from "./request-result.js";
import { initSiteHeader, markPageActive } from "./site-header.js";
import { membershipForm } from "./item-membership.js";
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
import { node, field, checkbox } from "./workshop-ui.js";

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
);
let inventory,
  people = [],
  table,
  features = featureVisibility(),
  items = [],
  projects = new Map();
const loadedCount = () =>
  Math.max(100, list.querySelectorAll("[data-catalog-id]").length);
const views = createPartsViews({
  repaint() {
    bulk.reset();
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
  onModeChange() {
    views.close();
    if (bulk.active) success.replaceChildren();
    render(loadedCount());
  },
  saveManufacturing: (command) => changeInventory(inventory, command),
  onSaving(busy) {
    document.getElementById("parts-directory").inert = busy;
    panel.inert = busy;
    if (!busy && view.shell.inert) bulk.toggle.disabled = true;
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
bulk.toggle.hidden = true;
document.querySelector("#items-columns").after(bulk.toggle);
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
  if (use.parentPartId) return use.projectName;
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
      projects.has(usage.value) || usage.value.startsWith("part:")
        ? usage.value
        : "",
    filter: usage.value,
    search: search.value,
    selected,
    projectName,
  };
  const visible = directoryRows(
    views.visible(items, selected, filters),
    filters,
  );
  const showMemberships = prefs
    .columns()
    .some(([key]) => key === "collections");
  if (showMemberships)
    for (const row of visible) row.collections = views.memberships(row.item);
  count.textContent =
    visible.length +
    (visible.length === 1 ? " item" : " items") +
    (views.rootCount ? " · " + views.rootCount + " workspaces" : "");
  if (selected)
    count.prepend(button("All items", prefs.clear, { small: true }), " ");
  // Include every matching original, even when Show more has not rendered it.
  // Existing collections should be editable even in Simple Mode, without
  // first asking the user to add a column or enable purchasing.
  const organize =
    views.ready &&
    (views.hasCollections ||
      showMemberships ||
      !document.getElementById("items-collection").hidden);
  const selectable = visible
    .map((row) => row.item)
    .filter((item) =>
      features.team || organize
        ? canAssignOwner(item)
        : features.inventory &&
          item.tracking &&
          !item.archived &&
          !item.stockIds?.length,
    );
  bulk.update(selectable, inventory, features, organize);
  if (!inventory && (features.inventory || features.team))
    bulk.toggle.disabled = true;
  if (readOnly) bulk.toggle.hidden = true;
  create.hidden = readOnly;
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
    ? "This item is no longer available."
    : views.emptyListMessage ||
      (items.length
        ? "No items match this search."
        : "No items yet. Create a part here to get started.");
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
    : beginActivity(list, "Loading items…");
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
    standalone.hidden = !standalone.childElementCount;
    for (const project of projects.values())
      group.append(new Option(projectLabel(project), project.id));
    group.hidden = !!result.partsOnly;
    const params = new URLSearchParams(location.search);
    search.value = params.get("q") || "";
    views.refresh({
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
    prefs.setup(items, people, features, params);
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
    else error.textContent = "This item is unavailable for catalog listing.";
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

async function newItem(include = false, familyId = "", draft = null) {
  const [{ manualNumberHint }, { projectLibraryChoice }] = await Promise.all([
    import("./manual-number-hint.js"),
    import("./project-library-choice.js"),
  ]);
  let type = "part",
    chosenType = false,
    name = "",
    generic = "",
    number = "",
    source = include ? "purchased" : "made",
    assignNumber = true;
  const kind = field(
      "Item type",
      type,
      (value) => {
        type = value;
        chosenType = true;
        supply.hidden = type === "code" || type === "document";
        membership.setEligible(!supply.hidden);
      },
      { options: itemTypeChoices },
    ),
    specific = field("Part Name (Specific)", name, (value) => (name = value), {
      required: true,
    }),
    category = field(
      "Part Name (Generic)",
      generic,
      (value) => (generic = value),
    ),
    supply = field("Part source", source, (value) => (source = value), {
      options: partSourceChoices(source, features.purchasing),
    }),
    manual = field("Part number", number, (value) => (number = value)),
    hint = manualNumberHint(manual, endpoint),
    automatic = checkbox("Auto assign part number", true, (value) => {
      assignNumber = value;
      manual.hidden = value;
      manual.querySelector("input").required = !value;
      if (!value) hint.load();
    });
  const membership = membershipForm({
    checked: include,
    familyId,
    onFamily(family) {
      if (chosenType) return;
      type = family.kind === "tool" ? "tool" : "part";
      kind.querySelector("select").value = type;
    },
  });
  specific.querySelector("input").maxLength = 180;
  category.querySelector("input").maxLength = genericPartNameLimit;
  manual.querySelector("input").maxLength = draft ? 76 : 80;
  const extra = draft?.controls(manual, automatic) ?? [];
  manual.hidden = true;
  // A lost response must replay the same operation even if the first save
  // has already allocated a number.
  const pending = new Map();
  edit(
    draft?.title ?? "New item",
    "Create item",
    [
      kind,
      specific,
      category,
      supply,
      automatic,
      manual,
      ...extra,
      membership.root,
    ],
    async () => {
      const details = {
        name: name.trim(),
        short_name: generic.trim(),
        ...(assignNumber ? {} : { part_number: number.trim() }),
        kind: type === "tool" ? "part" : type,
        is_tool: type === "tool",
        source: "custom",
        fields:
          type === "code" || type === "document"
            ? {}
            : source === "made"
              ? { supply: "made" }
              : source === "purchased"
                ? { supply: "purchased" }
                : { supply: "purchased", purchase_type: source },
      };
      if (!details.name) throw Error("Part Name (Specific) is required.");
      const listing = membership.value();
      const key = JSON.stringify({ details, assignNumber, listing });
      let body = pending.get(key);
      if (!body) {
        const choice = await projectLibraryChoice(
          draft?.library ?? items,
          details.name,
        );
        if (!choice) return null;
        if (typeof choice === "object")
          return draft?.reuse ? draft.reuse(choice) : workspace(choice);
        body = {
          operationId: crypto.randomUUID(),
          expectedRevision: null,
          details,
          assignNumber,
          ...(listing ? { workshop: listing } : {}),
          ...(choice === "create" ? { confirmDuplicateName: true } : {}),
        };
        pending.set(key, body);
      }
      try {
        if (draft) return await draft.create(body);
        const result = await requestResult(
          endpoint,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
          {
            valid: (value) =>
              !!(
                value?.itemId &&
                value.projectId &&
                value.occurrenceId &&
                (!listing || (value.productId && value.familyId))
              ),
          },
        );
        return listing ? workshop(result) : workspace(result);
      } catch (problem) {
        if (!problem.uncertain) pending.delete(key);
        if (!assignNumber && problem.status === 409) hint.load(true);
        throw problem;
      }
    },
    draft
      ? (value) => {
          if (typeof value === "string") location.assign(value);
        }
      : undefined,
  );
}

function editMembership(item, checked = item.workshopListed) {
  const membership = membershipForm({ item, checked }),
    pending = new Map();
  edit(
    "Catalog listing",
    "Save",
    [
      node(
        "legend",
        catalogOnly(item) ? item.name : partLabel(item, item.name),
      ),
      membership.root,
    ],
    async () => {
      const listing = membership.value();
      if (listing === item.workshopListed) return true;
      const key = JSON.stringify(listing);
      if (!pending.has(key)) pending.set(key, crypto.randomUUID());
      const body = {
        operationId: pending.get(key),
        itemId: item.itemId,
        projectId: item.projectId,
        expectedRevision: item.membershipRevision,
        workshop: listing,
      };
      try {
        return await requestResult(
          endpoint,
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
          {
            valid: (value) =>
              value?.itemId === item.itemId &&
              value.projectId === item.projectId &&
              value.listed === !!listing,
          },
        );
      } catch (problem) {
        if (!problem.uncertain) pending.delete(key);
        throw problem;
      }
    },
    load,
  );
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
  const main = document.querySelector(".items-page");
  main.hidden = true;
  const workspace = document.createElement("main");
  workspace.className = "ui-page dev-page";
  const nav = node("nav", "", "ui-page");
  main.after(nav, workspace);
  window.addEventListener("bs:owner-session-changed", () => location.reload());
  void Promise.all([
    import("./development.js"),
    import("./parts-page-tabs.js"),
  ]).then(([m, { mountPageTabs }]) => {
    const pin = document.querySelector(".items-heading .ui-pin-toggle");
    const updateCount = mountPageTabs(nav, "development", pin);
    return m.development(
      workspace,
      (draft) => {
        features = draft.visibility ?? features;
        return newItem(false, "", draft);
      },
      updateCount,
    );
  });
} else void load();
