import {
  normalizeCustomItem,
  normalizeOccurrence,
} from "./project-item-model.js";
import {
  definitionFields,
  detailsFor,
  placementFields,
} from "./project-part-fields.js";
import { catalogOnly } from "./item-directory.js";
import { increasedQuantity } from "./placement-quantity.js";
import { itemNameKey, projectLabel } from "./project-identity.js";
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

// The project receives a linked placement. Only a standalone draft that
// has never been shared can be edited here before its first use.
async function prepareDefinition(item, client, host) {
  const state = await client.load(item.projectId, {
    placementItem: item.itemId,
  });
  const original = state.items.find((row) => row.id === item.itemId);
  if (!original || original.kind !== "part" || original.is_assembly)
    throw Error("This part changed. Reopen it from Parts.");
  const details = detailsFor(original);
  const editable =
    state.editable &&
    item.standalone &&
    !item.uses.length &&
    !item.release &&
    !item.importedRelease;
  const { container, part, purchase } = definitionFields(details, {
    selection: state.selections?.find((row) => row.id === item.itemId),
    lockType: true,
  });
  host.disabled = !editable;
  host.replaceChildren(
    node(
      "p",
      editable
        ? "Changes here save to the original part before it is added to the assembly."
        : "Original part details are shown for reference.",
      "muted",
    ),
    container,
    part,
    purchase,
  );
  let revision = state.project.revision;
  let before = normalizeCustomItem(details);
  return {
    name: before.name,
    initialRevision: revision,
    async save(items) {
      if (!editable) return revision;
      const next = normalizeCustomItem(details);
      if (JSON.stringify(before) === JSON.stringify(next)) return revision;
      if (itemNameKey(next.name) !== itemNameKey(before.name)) {
        const confirmed = await projectLibraryChoice(
          items.filter(
            (row) => row.partId !== item.partId && !catalogOnly(row),
          ),
          next.name,
          { renaming: true },
        );
        if (!confirmed) return null;
      }
      const saved = await client.write(
        item.projectId,
        "/items/" + item.itemId,
        "PATCH",
        { details: next, occurrenceId: item.occurrenceId },
        revision,
      );
      // A failed placement can be retried without replaying the part edit.
      before = next;
      this.name = next.name;
      this.changed = true;
      revision = saved.revision;
      client.acknowledge(item.projectId);
      return revision;
    },
  };
}

// Several standalone parts can share the same storage namespace. The picker
// must distinguish their parent occurrences even when project IDs match.
export function placementTargets(projects, items, source) {
  const options = new Map(projects);
  if (source.kind !== "part") return options;
  for (const part of items) {
    if (
      !part.destinationRevision ||
      part.archived ||
      !part.occurrenceId ||
      part.partId === source.partId
    )
      continue;
    options.set("part:" + part.partId, {
      id: part.projectId,
      name: partLabel(part, part.name),
      parentId: part.occurrenceId,
      parentItem: part.itemId,
      parentPartId: part.partId,
      revision: part.destinationRevision,
      leaf: !(part.effectiveAssembly ?? part.is_assembly),
    });
  }
  return options;
}

// Keep the exact revision that supplied the options for this dialog, even
// if the directory refreshes while it is open.
export function placementEditor(
  item,
  { projects, items, projectFilter, client, edit, onPlaced },
) {
  let destinations = placementTargets(projects, items, item);
  const projectOptions = () => [
    { value: "", label: "Choose an assembly" },
    ...[...destinations].map(([value, p]) => ({
      label: projectLabel(p) + (p.leaf ? " · Start assembly" : ""),
      value,
    })),
  ];
  let destinationKey = destinations.has(projectFilter)
      ? projectFilter
      : destinations.size === 1
        ? destinations.keys().next().value
        : "",
    projectId = "",
    parentId = null,
    definition,
    conflict = "",
    desiredUnit = "",
    rows = [],
    mode = "",
    target = null;
  const identity = node("legend", caption(item)),
    project = field("Assembly", destinationKey, selectProject, {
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
    form = node("div", "", "ui-editor-fields"),
    total = node("p", "", "item-placement-total"),
    build = normalizeOccurrence(),
    {
      display,
      quantity: amount,
      unit: unitField,
    } = placementFields(build, item),
    unitInput = unitField.querySelector("input");
  amount.addEventListener("input", preview);
  amount.querySelector("input").required = true;
  unitInput.addEventListener("input", () => {
    desiredUnit = unitInput.value;
  });
  function loadDefinition() {
    definition = null;
    if (item.kind !== "part" || item.is_assembly || catalogOnly(item)) return;
    const host = node("fieldset", "Loading part details…", "ui-editor-group");
    const ready = prepareDefinition(item, client, host).catch((problem) => {
      host.textContent = problem.message;
      return { problem };
    });
    definition = { host, ready };
  }
  total.setAttribute("role", "status");
  note.setAttribute("aria-live", "polite");
  amount.querySelector("input").min = "0";
  unitInput.maxLength = 32;

  function selectProject(id) {
    destinationKey = id;
    const destination = destinations.get(id);
    projectId = destination?.id || "";
    const assemblies = assemblyOptions(destination, item);
    parent.hidden = !assemblies.length;
    replaceOptions(parent, [
      { value: "", label: "Assembly top level" },
      ...assemblies,
    ]);
    selectParent(destination?.parentId || null);
  }
  function selectParent(id) {
    parentId = id;
    const picker = parent.querySelector("select");
    const label = destinations.get(destinationKey)?.parentId
      ? ""
      : picker.selectedOptions[0].textContent;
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
        ? "Assigns a new item number and copies the current catalog specifications."
        : destinations.get(destinationKey)?.leaf
          ? "Adding the first component makes this part an assembly. Its number and on-hand quantity stay the same."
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
    if (definition && !hide && !target) {
      display.querySelector("legend").after(amount, unitField);
      form.replaceChildren(definition.host, display);
    } else if (item.kind !== "code")
      form.replaceChildren(amount, unitField, total);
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
    const { quantity } = build;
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
    const destination = destinations.get(destinationKey);
    if (!destination) throw Error("Choose an available assembly.");
    if (rows.length && !mode) throw Error("Choose an action.");
    const { quantity } = build;
    let result, original;
    conflict = "";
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
          loadDefinition();
          identity.textContent = caption(item);
          const previous = parentId;
          destinations = placementTargets(projects, items, item);
          replaceOptions(project, projectOptions());
          project.querySelector("select").value = destinations.has(
            destinationKey,
          )
            ? destinationKey
            : "";
          selectProject(project.querySelector("select").value);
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
        ...(parentId && { autoAssembly: true }),
        build: definition
          ? normalizeOccurrence({ ...build, unit: unitInput.value })
          : { quantity, unit: unitInput.value },
      };
      try {
        let placementSourceRevision;
        if (definition) {
          original = await definition.ready;
          if (original.problem) throw original.problem;
          if (
            item.projectId === projectId &&
            original.initialRevision !== destination.revision
          ) {
            throw Object.assign(
              Error(
                "The assembly changed. Review the latest details before adding a component.",
              ),
              { status: 409 },
            );
          }
          placementSourceRevision = await original.save(items);
          if (!placementSourceRevision) return null;
          // Only advance the shared token for an edit this form just saved.
          if (item.projectId === projectId && original.changed) {
            original.initialRevision = placementSourceRevision;
            for (const row of destinations.values())
              if (row.id === projectId) row.revision = placementSourceRevision;
          }
        }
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
            : {
                ...libraryPlacement(item, placement),
                ...(definition && { placementSourceRevision }),
              },
          destination.revision,
        );
      } catch (problem) {
        if (original?.changed)
          problem.message =
            "The original part was saved. Component placement was not confirmed. " +
            problem.message;
        if (problem.status === 409) conflict = problem.message + " ";
        throw problem;
      }
    }
    const assembly =
      parentId && !destination.parentId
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
      : (original?.name || item.name) + " added to " + location;
    return {
      ...result,
      projectId,
      message,
      ...(destination.parentId && {
        parentPartId: destination.parentPartId,
        itemId: destination.parentItem,
        occurrenceId: destination.parentId,
      }),
    };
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
      destinations = new Map();
      return "This item changed. Cancel and choose it again from All items.";
    }
    ({ projects, items } = directory);
    item = fresh;
    destinations = placementTargets(projects, items, item);
    loadDefinition();
    identity.textContent = caption(item);
    replaceOptions(project, projectOptions());
    selectProject("");
    return (
      (conflict || "The item or assembly changed. ") +
      "Choose the assembly again to review the latest placements."
    );
  }
  loadDefinition();
  selectProject(destinationKey);
  edit(
    "Add to assembly",
    "Add to assembly",
    [identity, project, parent, path, note, action, existing, form],
    save,
    onPlaced,
    review,
  );
}
