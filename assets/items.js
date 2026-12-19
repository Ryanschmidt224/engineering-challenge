import { itemTypeChoices } from "./system-labels.js";
import { beginActivity } from "./activity-feedback.js";
import { createProjectClient } from "./project-client.js";
import { projectLabel } from "./project-identity.js";
import { genericPartNameLimit } from "./project-item-model.js";
import {
  libraryPlacement,
  placementSummary,
  projectLibraryChoice,
} from "./project-library-choice.js";
import { partLabel } from "./project-presentation.js";
import { initProjectSignin } from "./project-signin.js";
import { partSourceChoices } from "./project-sourcing.js";
import { requestResult } from "./request-result.js";
import { initSiteHeader } from "./site-header.js";
import { catalogOnly, directoryRows } from "./item-directory.js";
import { createItemTable } from "./item-table.js";
import { node, field, checkbox } from "./workshop-ui.js";

initSiteHeader();
const { button } = window.BSUI,
  client = createProjectClient(),
  endpoint = "/api/project-engine/library",
  list = document.querySelector("#items-list"),
  search = document.querySelector("#items-search"),
  usage = document.querySelector("#items-usage"),
  typeFilter = document.querySelector("#items-type"),
  count = document.querySelector("#items-count"),
  empty = document.querySelector("#items-empty"),
  error = document.querySelector("#items-error"),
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

let table,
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
  const { projectId, itemId, occurrenceId } = item;
  const params = new URLSearchParams({ project: projectId, item: itemId });
  if (occurrenceId) params.set("occurrence", occurrenceId);
  return "/project.html?" + params;
}
function projectName(use) {
  return projectLabel(projects.get(use.projectId)) || use.projectName;
}

function setupTable(params) {
  table = createItemTable(document.querySelector("#items-head"), list, {
    inventoryVisible,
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

function render() {
  const params = new URLSearchParams(location.search);
  const selected = params.get("item") && {
    itemId: params.get("item"),
    projectId: params.get("project"),
  };
  const visible = directoryRows(items, {
    projectId: projects.has(usage.value) ? usage.value : "",
    filter: usage.value,
    type: typeFilter.value,
    search: search.value,
    selected,
    projectName,
  });
  count.textContent =
    visible.length + (visible.length === 1 ? " item" : " items");
  if (selected)
    count.prepend(
      button(
        "All items",
        () => {
          search.value = usage.value = typeFilter.value = "";
          filter();
        },
        { small: true },
      ),
      " ",
    );
  table(visible, {
    projectName,
    expanded: !!selected,
    href: workspace,
    workshop,
    add: projects.size ? addToProject : null,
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
  for (const key of ["q", "usage", "type", "item", "project"])
    params.delete(key);
  if (search.value) params.set("q", search.value);
  if (typeFilter.value) params.set("type", typeFilter.value);
  if (usage.value) params.set("usage", usage.value);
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
  const controls = [search, usage, typeFilter, create];
  for (const control of controls) control.disabled = true;
  try {
    const result = await requestResult(
      endpoint,
      { cache: "no-store" },
      {
        valid: (value) =>
          Array.isArray(value?.items) && Array.isArray(value.projects),
      },
    );
    items = result.items;
    projects = new Map(
      result.projects.filter((p) => !p.deletion_state).map((p) => [p.id, p]),
    );
    const group = document.querySelector("#items-projects");
    group.replaceChildren();
    for (const project of projects.values())
      group.append(new Option(projectLabel(project), project.id));
    const params = new URLSearchParams(location.search);
    inventoryVisible = result.inventoryVisible !== false;
    document.querySelector("#items-qty-note").hidden = !inventoryVisible;
    setupTable(params);
    typeFilter.value = params.get("type") || "";
    if (typeFilter.selectedIndex < 0) typeFilter.value = "";
    usage.value = params.get("usage") || "";
    if (usage.selectedIndex < 0) usage.value = "";
    search.value = params.get("q") || "";
    render();
    for (const control of controls) control.disabled = false;
  } catch (problem) {
    showError(error, problem);
    error.append(button("Retry", load));
  } finally {
    finish();
  }
}

cancel.onclick = () => dialog.close();
dialog.oncancel = (event) => {
  if (submit.disabled) event.preventDefault();
};
function edit(title, label, controls, save) {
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
        location.assign(workspace(result));
      }
    } catch (problem) {
      showError(feedback, problem);
      // Keep the form open. A newer project token or duplicate-name warning
      // must be reviewed on a deliberate subsequent submission.
      if (problem.status === 409) await load();
    } finally {
      finish();
      fields.disabled = cancel.disabled = submit.disabled = false;
    }
  };
  dialog.showModal();
}

function newItem() {
  let type = "part",
    name = "",
    generic = "",
    number = "",
    source = "made",
    assignNumber = true;
  const kind = field(
      "Item type",
      type,
      (value) => {
        type = value;
        supply.hidden = type === "code" || type === "document";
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
    [kind, specific, category, supply, automatic, manual],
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
              : { supply: "purchased", purchase_type: source },
      };
      if (!details.name) throw Error("Part Name (Specific) is required.");
      const key = JSON.stringify(details);
      let body = pending.get(key);
      if (!body) {
        const choice = await projectLibraryChoice(items, details.name);
        if (!choice || typeof choice === "object") return choice;
        body = {
          operationId: crypto.randomUUID(),
          expectedRevision: null,
          details,
          assignNumber,
          ...(choice === "create" ? { confirmDuplicateName: true } : {}),
        };
        pending.set(key, body);
      }
      try {
        return await requestResult(
          endpoint,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
          {
            valid: (value) =>
              !!(value?.itemId && value.projectId && value.occurrenceId),
          },
        );
      } catch (problem) {
        if (!problem.uncertain) pending.delete(key);
        throw problem;
      }
    },
  );
}

function addToProject(item) {
  const destinations = [...projects.values()],
    fromWorkshop = catalogOnly(item);
  let projectId = projects.has(usage.value)
      ? usage.value
      : destinations.length === 1
        ? destinations[0].id
        : "",
    quantity = 1,
    unit = "",
    keepUnit = false;
  const note = node("p", "", "muted"),
    project = field("Project", projectId, select, {
      required: true,
      options: [
        { value: "", label: "Choose a project" },
        ...destinations.map((p) => ({ label: projectLabel(p), value: p.id })),
      ],
    });
  const amount = field("Quantity", quantity, (value) => (quantity = value), {
      type: "number",
      required: true,
    }),
    unitField = field("Unit", unit, (value) => {
      unit = value;
      keepUnit = true;
    });
  function select(value) {
    projectId = value;
    note.textContent = fromWorkshop
      ? "Assigns a new item number and copies the current Workshop specifications."
      : value
        ? placementSummary(item, value)
        : "";
    if (!keepUnit) {
      unit =
        item.uses.find((use) => use.projectId === value)?.unit ||
        item.uses.find((use) => use.occurrenceId === item.occurrenceId)?.unit ||
        (item.stock?.length === 1 && item.stock[0].unit) ||
        "pcs";
      unitField.querySelector("input").value = unit;
    }
  }
  note.setAttribute("aria-live", "polite");
  select(projectId);
  amount.querySelector("input").min = "0";
  unitField.querySelector("input").maxLength = 32;
  edit(
    "Add to project",
    "Add to project",
    [
      node(
        "legend",
        fromWorkshop
          ? [item.name, item.manufacturer, item.mpn && "MPN " + item.mpn]
              .filter(Boolean)
              .join(" · ")
          : partLabel(item, item.name),
      ),
      project,
      note,
      ...(item.kind === "code" ? [] : [amount, unitField]),
    ],
    async () => {
      const destination = projects.get(projectId);
      if (!destination) throw Error("Choose an available project.");
      // Reuse an existing numbered item even if it originated in Workshop.
      // Only the first placement of a catalog-only product needs a snapshot.
      let source = item;
      if (fromWorkshop) {
        const choice = await projectLibraryChoice(
          items.filter((row) => !catalogOnly(row)),
          item.name,
          { projectId },
        );
        if (!choice) return null;
        if (typeof choice === "object") source = choice;
      }
      const placement = { parentId: null, build: { quantity, unit } };
      const result = await client.write(
        projectId,
        catalogOnly(source) ? "/workshop-items" : "/library-items",
        "POST",
        catalogOnly(source)
          ? {
              ...placement,
              selection: {
                familyId: source.familyId,
                productId: source.productId,
                expectedFamilyRevision: source.expectedFamilyRevision,
                expectedProductRevision: source.expectedProductRevision,
              },
            }
          : libraryPlacement(source, placement),
        destination.revision,
      );
      return { ...result, projectId };
    },
  );
}

create.onclick = newItem;
search.oninput = usage.onchange = typeFilter.onchange = filter;
window.addEventListener("feature-visibility-changed", ({ detail }) => {
  if (table && detail.inventory !== inventoryVisible) void load();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) void load();
});
void load();
