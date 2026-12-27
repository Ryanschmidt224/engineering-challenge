import { editable, editItem, parentPicker } from "./project-editors.js";
import { numberedOptions } from "./assembly-choices.js";
import { itemNameKey } from "./project-identity.js";
import { partLabel } from "./project-presentation.js";
import {
  libraryItemSummary,
  libraryPlacement,
  placementSummary,
} from "./project-library-choice.js";
import { loadOrganization } from "./part-organization.js";
import { availableComponents, inComponentScope } from "./component-sources.js";
import { requestResult } from "./request-result.js";
import { workshopPartEditor } from "./project-workshop-editor.js";
import { button } from "./ui.js";
import { actions, field, node } from "./workshop-ui.js";

export function addComponent(ctx, { parentId = null } = {}) {
  return libraryPicker(ctx, { parentId, component: true });
}

export function libraryPicker(
  ctx,
  {
    parentId = null,
    initial = {},
    onCancel = null,
    assembly = false,
    component = false,
  } = {},
) {
  const draft = { parentId, build: { ...initial.build } };
  let selected = null,
    keepUnit = !!draft.build.unit && draft.build.unit !== "pcs";
  const editor = editable(
    ctx,
    component ? "Add component" : "Use existing item",
    component ? "Add to assembly" : "Add placement",
    () => {
      if (!selected) throw Error("Choose an item from the library.");
      return libraryPlacement(selected, draft);
    },
    (data, revision) =>
      ctx.client.write(ctx.projectId, "/library-items", "POST", data, revision),
    { onCancel },
  );
  const searchRow = field(
      component ? "Find a part" : "Search all items",
      "",
      () => render(),
      {
        type: "search",
        placeholder: "Number, name, type or assembly",
      },
    ),
    search = searchRow.querySelector("input"),
    pane = node("section", "", "workshop-import-pane"),
    count = node("h3"),
    results = node("div"),
    details = node("fieldset", "", "ui-editor-group"),
    title = node("legend"),
    note = node("p", "", "project-duplicate-note"),
    unit = field("Unit", draft.build.unit, (value) => {
      draft.build.unit = value;
      keepUnit = true;
    });
  count.setAttribute("role", "status");
  pane.append(count, results);
  const amount = field(
    "Quantity",
    draft.build.quantity ?? 1,
    (value) => (draft.build.quantity = value),
    { type: "number", required: true },
  );
  const destination = node("p", "", "muted");
  function showDestination(id) {
    const model = ctx.client.state;
    const placement = model.occurrences.find((row) => row.id === id);
    const owner =
      placement && model.items.find((item) => item.id === placement.item_id);
    destination.textContent = owner
      ? partLabel(owner, owner.name) +
        (owner.is_assembly
          ? " · Quantity per assembly."
          : " becomes an assembly with its first component. The part number and stock stay the same.")
      : "Top level · " + model.project.name;
  }
  details.append(
    title,
    note,
    parentPicker(ctx, parentId, (value) => {
      draft.parentId = value;
      showDestination(value);
    }),
  );
  if (component) {
    showDestination(parentId);
    editor.fields.append(destination);
  }
  let scope = "all",
    collectionId = "",
    organization,
    catalog = [],
    turn = 0,
    loading = false;
  const chooseCollection = field(
    "Collection",
    "",
    (value) => {
      collectionId = value;
      render();
    },
    { options: [] },
  );
  chooseCollection.hidden = true;
  const selectors = [
    ["all", "All parts"],
    ["stock", "Common stock"],
    ["collections", "Collections"],
  ].map(([id, title]) => {
    const control = node("button", title, "ui-chip");
    control.type = "button";
    control.onclick = () => void switchScope(id);
    control.dataset.scope = id;
    control.setAttribute("aria-pressed", String(id === scope));
    return control;
  });
  const sourceBar = actions(...selectors);
  sourceBar.classList.add("ui-actions");
  sourceBar.setAttribute("role", "group");
  sourceBar.setAttribute("aria-label", "Component source");
  function chooseCatalog(item) {
    workshopPartEditor(ctx, {
      parentId: draft.parentId,
      initial: { ...initial, build: { ...draft.build }, catalogItem: item },
      onCancel: () =>
        libraryPicker(ctx, {
          parentId: draft.parentId,
          initial,
          onCancel,
          assembly,
          component,
        }),
    });
  }
  if (!assembly)
    sourceBar.append(
      button("Catalog", () => chooseCatalog(null), { small: true }),
    );
  if (component)
    sourceBar.append(
      button(
        "Create new",
        () => editItem(ctx, null, null, { parentId: draft.parentId }),
        { small: true },
      ),
    );
  editor.fields.append(sourceBar, chooseCollection, searchRow, pane, details);
  // Keep the existing unfiltered picker usable if organizational data is
  // unavailable. Fetch the full directory only for unnumbered catalog keys.
  async function switchScope(next) {
    const request = ++turn;
    scope = next;
    chooseCollection.hidden = true;
    for (const control of selectors)
      control.setAttribute(
        "aria-pressed",
        String(control.dataset.scope === scope),
      );
    search.value = "";
    loading = scope !== "all" && !organization;
    if (loading) {
      select(null);
      count.textContent = "Loading parts…";
      results.replaceChildren();
      try {
        const response = await loadOrganization();
        if (turn !== request || !editor.form.isConnected) return;
        const keys = [
          ...response.commonStock,
          ...response.collections.flatMap((group) => group.partIds),
        ];
        if (!assembly && keys.some((key) => key.startsWith("catalog:"))) {
          const directory = await requestResult("/api/project-engine/library", {
            cache: "no-store",
          });
          if (turn !== request || !editor.form.isConnected) return;
          catalog = directory.items.filter(
            (item) =>
              item.projectId === null && item.productId && item.workshopListed,
          );
        }
        organization = response;
        const options = chooseCollection.querySelector("select");
        options.replaceChildren(
          ...response.collections.map(
            (group) => new Option(group.name, group.id),
          ),
        );
        collectionId = options.value;
      } catch (error) {
        if (turn !== request || !editor.form.isConnected) return;
        count.textContent = "Parts unavailable";
        results.replaceChildren(
          node("p", error.message, "error"),
          button("Retry", () => void switchScope(next)),
        );
        return;
      }
    }
    loading = false;
    chooseCollection.hidden =
      next !== "collections" || !organization.collections.length;
    render();
  }
  let choiceField;
  // Select the concrete part before placing it so the original copy,
  // inventory and revision rules still apply to each occurrence.
  function select(item, template = null) {
    if (!template) {
      choiceField?.remove();
      if (item?.assemblyConfig) {
        const choices = numberedOptions(ctx.client.state.libraryItems, item);
        const active =
          choices.find((c) => c.id === item.assemblyConfig.defaultId) ||
          choices[0];
        choiceField = field(
          "Configuration",
          active?.id || "",
          (id) => {
            select(choices.find((c) => c.id === id)?.target || item, item);
          },
          {
            options: [
              ...choices.map((c) => ({
                value: c.id,
                label: c.number + " · " + c.name,
              })),
              { value: "", label: "Template · choose later" },
            ],
          },
        );
        title.after(choiceField);
        return select(active?.target || item, item);
      }
    }
    selected = item;
    details.hidden = !item;
    details.disabled = !item;
    editor.saveButton.disabled = !item;
    editor.error.textContent = "";
    if (item) {
      title.textContent = partLabel(item, item.name);
      note.textContent = item.assemblyConfig
        ? "This template includes all alternatives. Choose a numbered configuration before manufacturing."
        : placementSummary(item, ctx.projectId);
      if (item.kind === "code") {
        amount.remove();
        unit.remove();
      } else details.append(amount, unit);
      if (!keepUnit && item.kind !== "code") {
        const uses = item.uses;
        draft.build.unit =
          uses.find((use) => use.projectId === ctx.projectId)?.unit ||
          uses.find((use) => use.occurrenceId === item.occurrenceId)?.unit ||
          "pcs";
        unit.querySelector("input").value = draft.build.unit;
      }
    }
    for (const row of results.querySelectorAll("[data-library-item]"))
      row.setAttribute(
        "aria-pressed",
        String(
          row.dataset.libraryItem === (template || item)?.itemId &&
            row.dataset.libraryProject === (template || item)?.projectId,
        ),
      );
  }
  function render() {
    if (loading) return;
    const terms = itemNameKey(search.value).split(" "),
      items = inComponentScope(
        [
          ...availableComponents(ctx.client.state, draft.parentId, {
            assembly,
            physical: component,
          }),
          ...(scope === "all" ? [] : catalog),
        ],
        scope,
        organization,
        collectionId,
      ),
      matches = items.filter((item) => {
        const text = itemNameKey(
          [
            partLabel(item, item.name),
            libraryItemSummary(item),
            item.manufacturer,
            item.mpn,
            ...item.uses.map((use) => use.projectName),
          ].join(" "),
        );
        return terms.every((term) => text.includes(term));
      });
    results.replaceChildren();
    count.textContent =
      matches.length + (matches.length === 1 ? " item" : " items");
    if (!matches.length)
      results.append(
        node(
          "p",
          items.length
            ? "No matches. Try another name or number."
            : scope === "stock"
              ? "No eligible common stock. Mark parts as Common stock in Parts."
              : scope === "collections"
                ? "No eligible parts in this collection. Manage collections in Parts."
                : assembly
                  ? "No subassemblies in the library yet."
                  : "No items in the library yet.",
          "muted",
        ),
      );
    let index = 0;
    function nextPage() {
      const page = matches.slice(index, index + 50);
      for (const item of page) {
        const row = window.BSUI.button(
            "",
            () =>
              item.projectId === null ? chooseCatalog(item) : select(item),
            {
              variant: "quiet",
              className: "workshop-import-product",
            },
          ),
          label = node("span");
        row.dataset.libraryItem = item.itemId;
        row.dataset.libraryProject = item.projectId;
        row.setAttribute("aria-pressed", String(item === selected));
        label.append(
          node("strong", partLabel(item, item.name)),
          node(
            "small",
            item.projectId === null
              ? "Review catalog specifications"
              : libraryItemSummary(item),
          ),
        );
        row.append(
          label,
          node("span", item.numberConflict ? "Number conflict" : ""),
        );
        results.append(row);
      }
      index += page.length;
      if (index < matches.length) {
        const more = window.BSUI.button("Show more items", () => {
          more.remove();
          nextPage();
        });
        results.append(more);
      }
    }
    nextPage();
    results.scrollTop = 0;
    select(null);
  }
  render();
}
