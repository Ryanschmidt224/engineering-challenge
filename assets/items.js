import { getInventory } from "./inventory-client.js";
import { itemPreferences } from "./item-preferences.js";
import { attachItemContext, saveManufacturingOwner } from "./item-owners.js";
import { itemTypeChoices } from "./system-labels.js";
import { beginActivity } from "./activity-feedback.js";
import { createProjectClient } from "./project-client.js";
import { projectLabel } from "./project-identity.js";
import { genericPartNameLimit } from "./project-item-model.js";
import { projectLibraryChoice } from "./project-library-choice.js";
import { placementEditor } from "./item-placement.js";
import { partLabel } from "./project-presentation.js";
import { initProjectSignin } from "./project-signin.js";
import { partSourceChoices } from "./project-sourcing.js";
import { requestResult } from "./request-result.js";
import { initSiteHeader } from "./site-header.js";
import { membershipForm } from "./item-membership.js";
import {
  catalogOnly,
  directoryRows,
  membershipTarget,
} from "./item-directory.js";
import { createItemTable } from "./item-table.js";
import { partHref, placementHref } from "./part-links.js";
import { node, field, checkbox } from "./workshop-ui.js";

initSiteHeader();
const { button } = window.BSUI,
  client = createProjectClient(),
  endpoint = "/api/project-engine/library",
  list = document.querySelector("#items-list"),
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

const prefs = itemPreferences(filter, () => {
  setupTable(new URLSearchParams(location.search));
  render();
});
let inventory,
  people = [],
  table,
  inventoryVisible,
  items = [],
  projects = new Map();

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
  return projectLabel(projects.get(use.projectId)) || use.projectName;
}

function setupTable(params) {
  table = createItemTable(document.querySelector("#items-head"), list, {
    columns: prefs.columns(),
    sizing: prefs.sizing,
    column: params.get("sort") || "number",
    descending: params.get("dir") === "desc",
    onSort(column, descending) {
      const url = new URL(location.href);
      url.searchParams.set("sort", column);
      url.searchParams.set("dir", descending ? "desc" : "asc");
      history.replaceState(null, "", url);
      render();
    },
  });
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
  const visible = directoryRows(items, {
    ...prefs.read(),
    projectId: projects.has(usage.value) ? usage.value : "",
    filter: usage.value,
    search: search.value,
    selected,
    projectName,
  });
  count.textContent =
    visible.length + (visible.length === 1 ? " item" : " items");
  if (selected)
    count.prepend(button("All items", prefs.clear, { small: true }), " ");
  table(visible, {
    projectName,
    expanded: !!selected,
    pageSize,
    href: workspace,
    workshop,
    add: projects.size ? addToProject : null,
    membership: editMembership,
    people,
    assign,
  });
  empty.hidden = visible.length > 0;
  empty.textContent = selected
    ? "This item is no longer available."
    : items.length
      ? "No items match this search."
      : "No items yet. Create an item here or add a part in Projects.";
  if (visible.length && !projects.size) {
    const link = node("a", "Create a project");
    link.href = "/project.html";
    empty.hidden = false;
    empty.replaceChildren(link, " to use these items in a build.");
  }
}
function filter() {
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
async function load() {
  const finish = beginActivity(list, "Loading items…");
  error.replaceChildren();
  // Keep the existing page of a long directory visible after a placement.
  const pageSize = Math.max(
    100,
    list.querySelectorAll("tr > td:first-child:not([colspan])").length,
  );
  const controls = [
    ...document.querySelectorAll(
      ".items-panel .ui-directory-toolbar :is(input,select,button)",
    ),
  ];
  for (const control of controls) control.disabled = true;
  try {
    const [result, state] = await Promise.all([
      requestResult(
        endpoint,
        { cache: "no-store" },
        {
          valid: (value) =>
            Array.isArray(value?.items) && Array.isArray(value.projects),
        },
      ),
      getInventory({ directory: true }).catch((problem) => ({ problem })),
    ]);
    inventory = state.problem ? null : state;
    if (state.problem) {
      error.textContent = "Inventory and manufacturing owners could not load. ";
      error.append(button("Retry", load));
    }
    items = result.items;
    people = attachItemContext(items, inventory);
    projects = new Map(
      result.projects.filter((p) => !p.deletion_state).map((p) => [p.id, p]),
    );
    const group = document.querySelector("#items-projects");
    group.replaceChildren();
    for (const project of projects.values())
      group.append(new Option(projectLabel(project), project.id));
    const params = new URLSearchParams(location.search);
    inventoryVisible = result.inventoryVisible !== false;
    search.value = params.get("q") || "";
    prefs.setup(items, people, inventoryVisible, params);
    setupTable(params);
    render(pageSize);
    for (const control of controls) control.disabled = false;
    openRequestedEditor(params);
    list.inert = false;
    if (params.has("partId") && params.get("assign") === "manufacturing")
      list.querySelector(".item-manufacturing-owner")?.focus();
    return true;
  } catch (problem) {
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
    else error.textContent = "This item is unavailable for Workshop.";
  } else newItem(true, family);
}

cancel.onclick = () => dialog.close();
dialog.oncancel = (event) => {
  if (submit.disabled) event.preventDefault();
};
function edit(
  title,
  label,
  controls,
  save,
  done = (url) => location.assign(url),
  review = null,
) {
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
      if (problem.status === 409 && (await load()) && review) {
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

function newItem(include = false, familyId = "") {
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
      options: partSourceChoices(source),
    }),
    manual = field("Part number", number, (value) => (number = value)),
    automatic = checkbox("Auto assign part number", true, (value) => {
      assignNumber = value;
      manual.hidden = value;
      manual.querySelector("input").required = !value;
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
  manual.querySelector("input").maxLength = 80;
  manual.hidden = true;
  // A lost response must replay the same operation even if the first save
  // has already allocated a number.
  const pending = new Map();
  edit(
    "New item",
    "Create item",
    [kind, specific, category, supply, automatic, manual, membership.root],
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
        const choice = await projectLibraryChoice(items, details.name);
        if (!choice) return null;
        if (typeof choice === "object") return workspace(choice);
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
        throw problem;
      }
    },
  );
}

function editMembership(item, checked = item.workshopListed) {
  const membership = membershipForm({ item, checked }),
    pending = new Map();
  edit(
    "Workshop listing",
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

function addToProject(item) {
  success.replaceChildren();
  placementEditor(item, {
    items,
    projects,
    projectFilter: usage.value,
    client,
    edit,
    onPlaced,
  });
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
  const open = node("a", "Open project");
  open.href = placementHref(result);
  confirmation(result.message, open);
  const scroll = list.closest(".items-scroll");
  const left = scroll.scrollLeft;
  list.inert = true;
  if (await load()) client.acknowledge(result.projectId);
  scroll.scrollLeft = left;
}

async function assign(select, item) {
  const panel = list.closest(".items-panel"),
    left = panel.querySelector(".items-scroll").scrollLeft;
  const pageSize = Math.max(100, list.rows.length);
  panel.inert = true;
  success.replaceChildren();
  const finish = beginActivity(list, "Saving manufacturing owner…");
  error.replaceChildren();
  try {
    inventory = await saveManufacturingOwner(
      inventory,
      item.partId,
      select.value,
    );
    people = attachItemContext(items, inventory);
    const jobs = inventory.workOrders?.filter(
      (order) =>
        order.partId === item.partId &&
        inventory.releasedWorkOrderIds?.includes(order.id),
    );
    const message = item.mfg
      ? "Manufacturing owner for " +
        item.part_number +
        " set to " +
        item.mfg.name +
        "."
      : "Manufacturing owner cleared for " + item.part_number + ".";
    confirmation(
      message +
        (jobs?.length
          ? " Released " + jobs.map((j) => j.number).join(", ") + "."
          : ""),
    );
    render(pageSize);
    panel.querySelector(".items-scroll").scrollLeft = left;
  } catch (problem) {
    select.value = item.mfg?.id || "";
    showError(error, problem);
    error.append(button("Refresh", load));
  } finally {
    panel.inert = false;
    finish();
    list
      .querySelector(
        '.item-manufacturing-owner[data-part="' +
          CSS.escape(item.partId) +
          '"]',
      )
      ?.focus({ preventScroll: true });
  }
}
create.onclick = () => newItem();
search.oninput = filter;
window.addEventListener("feature-visibility-changed", ({ detail }) => {
  if (table && detail.inventory !== inventoryVisible) void load();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) void load();
});
void load();
