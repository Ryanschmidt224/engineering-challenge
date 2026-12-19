import { catalogOnly } from "./item-directory.js";
import { increasedQuantity } from "./placement-quantity.js";
import { projectLabel } from "./project-identity.js";
import {
  libraryPlacement,
  placementSummary,
  projectLibraryChoice,
} from "./project-library-choice.js";
import { partLabel } from "./project-presentation.js";
import { field, node } from "./workshop-ui.js";

// Occurrence IDs distinguish two copies of the same assembly. Label siblings
// in feature-tree order and carry that distinction down to their children.
export function assemblyOptions(project, item) {
  const rows = project?.assemblies || [];
  const self = new Set(
    item.is_assembly
      ? item.uses
          .filter((use) => use.projectId === project?.id)
          .map((use) => use.itemId)
      : [],
  );
  const paths = new Map(),
    siblings = new Map();
  for (const row of rows) {
    const key = row.parentId + "/" + row.itemId;
    if (!siblings.has(key)) siblings.set(key, []);
    siblings.get(key).push(row.id);
  }
  for (const row of rows) {
    if (self.has(row.itemId) || (row.parentId && !paths.has(row.parentId)))
      continue;
    const copies = siblings.get(row.parentId + "/" + row.itemId);
    const prefix =
      copies.length > 1
        ? copies.indexOf(row.id) + 1 + " of " + copies.length + " · "
        : "";
    const label = prefix + partLabel(row, row.name);
    const parent = paths.get(row.parentId);
    paths.set(row.id, parent ? parent + " / " + label : label);
  }
  return [...paths].map(([value, label]) => ({ value, label }));
}

export function matchingPlacements(item, projectId, parentId) {
  if (item.kind !== "part" || catalogOnly(item)) return [];
  return item.uses
    .filter(
      (use) =>
        use.projectId === projectId && (use.parentId ?? null) === parentId,
    )
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        a.occurrenceId.localeCompare(b.occurrenceId),
    );
}

function caption(item) {
  return catalogOnly(item)
    ? [item.name, item.manufacturer, item.mpn && "MPN " + item.mpn]
        .filter(Boolean)
        .join(" · ")
    : partLabel(item, item.name);
}
const quantityText = (use) => use.quantity + " " + use.unit;
function replaceOptions(row, options) {
  const select = row.querySelector("select");
  select.replaceChildren(
    ...options.map((option) => new Option(option.label, option.value)),
  );
  select.value = "";
}

// Keep the exact revision that supplied the options for this dialog, even
// if the directory refreshes while it is open.
export function placementEditor(
  item,
  { projects, items, projectFilter, client, edit, onPlaced },
) {
  const destinations = [...projects.values()];
  const projectOptions = () => [
    { value: "", label: "Choose a project" },
    ...[...projects.values()].map((p) => ({
      label: projectLabel(p),
      value: p.id,
    })),
  ];
  let projectId = projects.has(projectFilter)
      ? projectFilter
      : destinations.length === 1
        ? destinations[0].id
        : "",
    parentId = null,
    quantity = 1,
    desiredUnit = "",
    rows = [],
    mode = "",
    target = null;
  const identity = node("legend", caption(item)),
    project = field("Project", projectId, selectProject, {
      required: true,
      options: projectOptions(),
    }),
    parent = field(
      "Parent subassembly",
      "",
      (value) => selectParent(value || null),
      { options: [] },
    ),
    path = node("small", "", "item-parent-path muted"),
    note = node("p", "", "muted"),
    action = field("Action", "", selectAction, {
      options: [
        { value: "", label: "Choose an action" },
        { value: "increase", label: "Increase quantity" },
        { value: "place", label: "Add another placement" },
      ],
    }),
    existing = field(
      "Placement",
      "",
      (value) => selectTarget(rows.find((row) => row.occurrenceId === value)),
      { options: [] },
    ),
    amount = field(
      "Quantity",
      quantity,
      (value) => {
        quantity = value;
        preview();
      },
      { type: "number", required: true },
    ),
    unitField = field("Unit", "", (value) => {
      desiredUnit = value;
    }),
    total = node("p", "", "item-placement-total"),
    unitInput = unitField.querySelector("input");
  total.setAttribute("role", "status");
  note.setAttribute("aria-live", "polite");
  amount.querySelector("input").min = "0";
  unitInput.maxLength = 32;

  function selectProject(id) {
    projectId = id;
    const assemblies = assemblyOptions(projects.get(id), item);
    parent.hidden = !assemblies.length;
    replaceOptions(parent, [
      { value: "", label: "Project top level" },
      ...assemblies,
    ]);
    selectParent(null);
  }
  function selectParent(id) {
    parentId = id;
    const picker = parent.querySelector("select");
    const label = picker.selectedOptions[0].textContent;
    // Native selects clip long paths. Always make the full nested destination readable.
    picker.title = id ? label : "";
    path.textContent =
      id && (label.includes(" / ") || label.length > 30) ? label : "";
    rows = matchingPlacements(item, projectId, parentId);
    action.hidden = !rows.length;
    const choice = action.querySelector("select");
    choice.required = !!rows.length;
    choice.value = "";
    note.textContent = rows.length
      ? rows.length === 1
        ? "Already here · " +
          quantityText(rows[0]) +
          (id ? " per assembly" : "")
        : rows.length +
          " placements here. Choose which one to increase or add another."
      : catalogOnly(item)
        ? "Assigns a new item number and copies the current Workshop specifications."
        : projectId
          ? placementSummary(item, projectId)
          : "";
    replaceOptions(existing, [
      { value: "", label: "Choose a placement" },
      ...rows.map((row, i) => ({
        value: row.occurrenceId,
        label: "Placement " + (i + 1) + " · " + quantityText(row),
      })),
    ]);
    selectAction("");
  }
  function selectAction(value) {
    mode = value;
    const multiple = mode === "increase" && rows.length > 1;
    existing.hidden = !multiple;
    const choice = existing.querySelector("select");
    choice.required = multiple;
    choice.value = "";
    selectTarget(mode === "increase" && rows.length === 1 ? rows[0] : null);
  }
  function selectTarget(row) {
    target = row || null;
    const pending = rows.length && (!mode || (mode === "increase" && !target));
    const hide = item.kind === "code" || !!pending;
    amount.hidden = unitField.hidden = hide;
    amount.querySelector("input").disabled = unitInput.disabled = hide;
    amount.querySelector("label").textContent = target
      ? "Increase by"
      : "Quantity";
    unitInput.readOnly = !!target;
    unitInput.value =
      target?.unit ||
      desiredUnit ||
      rows[0]?.unit ||
      item.uses.find((use) => use.projectId === projectId)?.unit ||
      item.uses.find((use) => use.occurrenceId === item.occurrenceId)?.unit ||
      (item.stock?.length === 1 && item.stock[0].unit) ||
      "pcs";
    preview();
  }
  function preview() {
    total.textContent = "";
    if (!target || quantity === null) return;
    try {
      total.textContent =
        "New quantity · " +
        increasedQuantity(target.quantity, quantity) +
        " " +
        target.unit +
        (parentId ? " per assembly" : "");
    } catch (e) {
      total.textContent = e.message;
    }
  }

  async function save() {
    const destination = projects.get(projectId);
    if (!destination) throw Error("Choose an available project.");
    if (rows.length && !mode) throw Error("Choose an action.");
    let result;
    if (mode === "increase") {
      if (!target) throw Error("Choose the placement to increase.");
      increasedQuantity(target.quantity, quantity);
      result = await client.write(
        projectId,
        "/occurrences/" + target.occurrenceId,
        "PATCH",
        {
          itemId: target.itemId,
          parentId,
          unit: target.unit,
          increaseBy: quantity,
        },
        destination.revision,
      );
    } else {
      if (catalogOnly(item)) {
        const choice = await projectLibraryChoice(
          items.filter((row) => !catalogOnly(row)),
          item.name,
          { projectId },
        );
        if (!choice) return null;
        if (typeof choice === "object") {
          // The selected numbered item can have its own existing placements.
          // Review those settings before writing to a different identity.
          item = choice;
          identity.textContent = caption(item);
          const previous = parentId;
          selectProject(projectId);
          const picker = parent.querySelector("select");
          if (
            previous &&
            [...picker.options].some((option) => option.value === previous)
          ) {
            picker.value = previous;
            selectParent(previous);
          }
          return null;
        }
      }
      const placement = {
        parentId,
        build: { quantity, unit: unitInput.value },
      };
      result = await client.write(
        projectId,
        catalogOnly(item) ? "/workshop-items" : "/library-items",
        "POST",
        catalogOnly(item)
          ? {
              ...placement,
              selection: {
                familyId: item.familyId,
                productId: item.productId,
                expectedFamilyRevision: item.expectedFamilyRevision,
                expectedProductRevision: item.expectedProductRevision,
              },
            }
          : libraryPlacement(item, placement),
        destination.revision,
      );
    }
    const assembly = parentId
      ? parent.querySelector("select").selectedOptions[0].textContent
      : "";
    const location = [projectLabel(destination), assembly]
      .filter(Boolean)
      .join(" / ");
    const message = target
      ? item.name +
        " increased to " +
        result.quantity +
        " " +
        target.unit +
        (parentId ? " per assembly" : "") +
        " in " +
        location
      : item.name + " added to " + location;
    return { ...result, projectId, message };
  }
  // A stale write is never retried against a silently changed destination.
  function review(directory) {
    const fresh = directory.items.find(
      (row) => row.itemId === item.itemId && row.projectId === item.projectId,
    );
    if (
      !fresh ||
      fresh.kind !== item.kind ||
      (catalogOnly(fresh) && !fresh.workshopListed)
    ) {
      projects = new Map();
      return "This item changed. Cancel and choose it again from All items.";
    }
    ({ projects, items } = directory);
    item = fresh;
    identity.textContent = caption(item);
    replaceOptions(project, projectOptions());
    selectProject("");
    return "The item or project changed. Choose the project again to review the latest placements.";
  }
  selectProject(projectId);
  edit(
    "Add to project",
    "Add to project",
    [
      identity,
      project,
      parent,
      path,
      note,
      action,
      existing,
      ...(item.kind === "code" ? [] : [amount, unitField, total]),
    ],
    save,
    onPlaced,
    review,
  );
}
