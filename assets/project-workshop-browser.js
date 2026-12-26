import { button } from "./ui.js";
import { beginActivity } from "./activity-feedback.js";
import { workshopCatalog } from "./project-workshop-catalog.js";
import {
  node,
  field,
  actions,
  checkbox,
  valuesEditor,
  requestWorkshop,
} from "./workshop-ui.js";
import { editable, parentPicker } from "./project-editors.js";
import { present } from "./family-model.js";
import { libraryPlacement, reviewItemName } from "./project-library-choice.js";
import { revisionLetter } from "./project-presentation.js";
import { projectNumberFields } from "./project-number-fields.js";

export function addWorkshopPart(
  ctx,
  { parentId = null, initial = {}, onCancel = null } = {},
) {
  const numbering = projectNumberFields(ctx, {
    parentId,
    initial: initial.numbering,
  });
  const draft = {
    name: initial.name || "",
    purpose: initial.purpose || "",
    parentId,
    build: structuredClone(initial.build || {}),
    requirements: {},
    specifications: {},
    importDetails: true,
    selection: null,
  };
  let catalog = { categories: [], families: [], products: [] },
    category = "",
    family = "",
    source = null,
    reuseUnit = "",
    browseTurn = 0,
    sourceTurn = 0,
    timer,
    ready = false,
    nameEdited = !!draft.name,
    purposeEdited = !!draft.purpose,
    specificationRows = [],
    sourceValues = {},
    specsEdited = false;
  const expanded = new Set(),
    root = node("div", "", "workshop-import"),
    status = node("p", "Loading catalog…", "workshop-import-status"),
    selection = node("section", "", "workshop-import-selection"),
    requirements = node("div");
  status.setAttribute("role", "status");
  const editor = editable(
    ctx,
    "Add catalog part",
    "Add to assembly",
    () => {
      if (!ready || !source || !draft.selection)
        throw Error("Select a catalog part or family template first.");
      if (reusing()) {
        if (!source.product.original)
          throw Error(
            "The original item is unavailable. Refresh the page or choose a separate copy.",
          );
        return libraryPlacement(source.product.original, {
          parentId: draft.parentId,
          build: { ...draft.build, unit: reuseUnit },
        });
      }
      return {
        ...structuredClone(draft),
        ...numbering.draft(),
        ...(draft.parentId && { autoAssembly: true }),
      };
    },
    (data, token) =>
      ctx.client.write(
        ctx.projectId,
        data.sourcePartId || data.sourceProjectId
          ? "/library-items"
          : "/workshop-items",
        "POST",
        data,
        token,
      ),
    {
      onCancel,
      beforeSave: (data) =>
        data.sourcePartId || data.sourceProjectId
          ? data
          : reviewItemName(ctx, data),
    },
  );
  ctx.dialog.classList.add("workshop-import-dialog");
  const searchRow = field(
      "Search catalog",
      "",
      () => {
        clearTimeout(timer);
        browseTurn++;
        status.textContent = "Updating search results…";
        void load();
      },
      {
        type: "search",
        placeholder: "Part name, manufacturer, part number or specification",
      },
    ),
    search = searchRow.querySelector("input"),
    scope = node("strong", "Entire catalog"),
    reset = button(
      "Search entire catalog",
      () => {
        category = "";
        family = "";
        void load();
      },
      { variant: "quiet" },
    ),
    clear = button(
      "Clear search",
      () => {
        search.value = "";
        void load();
        search.focus();
      },
      { variant: "quiet" },
    ),
    searchArea = node("section", "", "workshop-import-search"),
    scopeLine = node("div", "", "workshop-import-scope");
  search.maxLength = 180;
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      clearTimeout(timer);
      void load();
    }
  });
  scopeLine.append(node("span", "Searching in:"), scope, reset, clear);
  searchArea.append(
    searchRow,
    node(
      "p",
      "Results update as you type. Categories and families below narrow the search.",
      "muted",
    ),
    scopeLine,
  );
  const grid = node("div", "", "workshop-import-grid"),
    browse = node("div", "", "workshop-import-browse"),
    categories = node("div"),
    families = node("div"),
    products = node("div"),
    count = node("span"),
    toggle = button(
      "Browse categories & families",
      () => {
        const open = grid.classList.toggle("is-browsing");
        toggle.setAttribute("aria-expanded", String(open));
      },
      { variant: "quiet" },
    );
  toggle.classList.add("workshop-import-toggle");
  toggle.setAttribute("aria-expanded", "false");
  function pane(title, body) {
    const area = node("section", "", "workshop-import-pane");
    area.setAttribute("aria-label", title);
    area.append(node("h3", title), body);
    return area;
  }
  browse.append(pane("Categories", categories), pane("Families", families));
  const resultPane = pane("Catalog parts", products);
  resultPane.querySelector("h3").append(count);
  grid.append(browse, resultPane);
  const name = field(
      "Part Name (Specific)",
      draft.name,
      (value) => {
        draft.name = value;
        nameEdited = true;
      },
      { required: true },
    ),
    purpose = field(
      "Purpose in this assembly",
      draft.purpose,
      (value) => {
        draft.purpose = value;
        purposeEdited = true;
      },
      { type: "textarea" },
    ),
    quantity = field(
      "Quantity",
      draft.build.quantity ?? 1,
      (value) => {
        draft.build.quantity = value;
      },
      { type: "number", required: true },
    );
  name.querySelector("input").maxLength = 160;
  quantity.querySelector("input").min = "0.000001";
  const specSection = node("fieldset", "", "ui-editor-group"),
    specHelp = node("p", "", "muted"),
    importChoice = checkbox(
      "Import details from catalog",
      true,
      async (value) => {
        if (
          specsEdited &&
          !(await window.BSDialogs.confirm(
            "Replace the specifications you edited with " +
              (value ? "catalog values?" : "blank fields?"),
            {
              title: "Replace specifications?",
              confirmLabel: "Replace details",
              cancelLabel: "Keep my details",
            },
          ))
        ) {
          importChoice.querySelector("input").checked = draft.importDetails;
          return;
        }
        draft.importDetails = value;
        draft.requirements = {};
        specsEdited = false;
        draft.specifications = value ? structuredClone(sourceValues) : {};
        renderSpecifications();
      },
    );
  specSection.append(
    node("legend", "Specifications"),
    importChoice,
    specHelp,
    requirements,
  );
  importChoice.title =
    "Copy catalog specifications into this assembly. You can edit these values independently. Switching modes asks before replacing your edits.";
  function renderSpecifications() {
    specHelp.textContent = draft.importDetails
      ? "Filled from the catalog. Edit any value for this assembly."
      : "Enter the details you want in this assembly.";
    requirements.replaceChildren(
      valuesEditor(specificationRows, draft.specifications, () => {
        specsEdited = true;
        for (const row of specificationRows) {
          const value = draft.specifications[row.id];
          if (JSON.stringify(value) !== JSON.stringify(sourceValues[row.id]))
            draft.requirements[row.id] = value ?? null;
          else delete draft.requirements[row.id];
        }
      }),
    );
  }
  const selectedFields = node("div"),
    independent = checkbox(
      "Create a separate part with a new number",
      false,
      () => showMode(),
    ),
    separate = independent.querySelector("input"),
    explanation = node("p", "", "muted"),
    unit = field("Unit", "", (value) => {
      reuseUnit = value;
    });
  unit.querySelector("input").maxLength = 32;
  function reusing() {
    return (
      !!source?.product?.library_project_id &&
      !!source.product.library_item_id &&
      !separate.checked
    );
  }
  function showMode() {
    const original = source.product?.original,
      reuse = reusing();
    independent.hidden =
      !source.product?.library_project_id || !source.product.library_item_id;
    name.hidden = name.querySelector("input").disabled = reuse;
    purpose.hidden = purpose.querySelector("textarea").disabled = reuse;
    numbering.root.hidden = reuse;
    unit.hidden = !reuse;
    specSection.disabled = reuse;
    specSection.hidden = reuse || !specificationRows.length;
    editor.saveButton.disabled = !ready || (reuse && !original);
    if (reuse && original) {
      const local = original.uses.find(
        (use) => use.projectId === ctx.projectId,
      );
      const rev = revisionLetter(
        local?.revision_level || original.revision_level || 1,
      );
      explanation.textContent =
        (local ? "Reuses this assembly’s " : "Uses ") +
        original.part_number +
        " · " +
        original.name +
        " · Rev " +
        rev +
        ". Catalog-only changes and uploads stay in the catalog.";
    } else if (reuse) {
      explanation.textContent =
        "The original is unavailable. Refresh the page or choose a separate copy.";
    } else {
      explanation.textContent = independent.hidden
        ? "Changes in this assembly leave the catalog original unchanged."
        : "Copies the selected catalog details and files. Later catalog edits leave this copy unchanged.";
    }
  }
  selectedFields.append(
    independent,
    explanation,
    name,
    numbering.root,
    purpose,
    quantity,
    unit,
    parentPicker(ctx, draft.parentId, (value) => {
      draft.parentId = value;
    }),
    specSection,
    actions(
      button(
        "Refresh catalog choices",
        () =>
          source &&
          void select(source.family.id, source.product?.id || null, true),
        { variant: "quiet" },
      ),
    ),
  );
  selectedFields.hidden = true;
  selection.append(
    node("h3", "Part to add"),
    node("p", "Select a part above to review it.", "workshop-import-hint"),
    selectedFields,
  );
  root.append(searchArea, toggle, grid, status, selection);
  editor.fields.append(root);
  editor.saveButton.disabled = true;
  let snapshotPromise = null;
  function snapshot(refresh = false) {
    if (refresh) snapshotPromise = null;
    if (!snapshotPromise)
      snapshotPromise = requestWorkshop().catch((error) => {
        snapshotPromise = null;
        throw error;
      });
    return snapshotPromise;
  }
  const rowButton = (label, selected, action) => {
    const b = button(label, action, { variant: "quiet" });
    b.setAttribute("aria-pressed", String(selected));
    return b;
  };
  const categoryName = (id) =>
    catalog.categories.find((c) => c.id === id)?.name || "Entire catalog";
  function render() {
    reset.hidden = !category && !family;
    clear.hidden = !search.value;
    scope.textContent = [
      categoryName(category),
      catalog.families.find((f) => f.id === family)?.name,
    ]
      .filter(Boolean)
      .join(" / ");
    categories.replaceChildren(
      rowButton("All categories", !category, () => {
        category = "";
        family = "";
        void load();
      }),
    );
    const visited = new Set();
    const tree = (parent, host) => {
      for (const c of catalog.categories.filter(
        (c) => c.parent_id === parent,
      )) {
        if (visited.has(c.id)) continue;
        visited.add(c.id);
        const children = catalog.categories.some(
            (child) => child.parent_id === c.id,
          ),
          group = node("div"),
          line = node("div", "", "workshop-import-category");
        if (children) {
          const expand = button(
            expanded.has(c.id) ? "⌄" : "›",
            () => {
              expanded.has(c.id) ? expanded.delete(c.id) : expanded.add(c.id);
              render();
            },
            { variant: "quiet" },
          );
          expand.setAttribute(
            "aria-label",
            (expanded.has(c.id) ? "Collapse " : "Expand ") + c.name,
          );
          expand.setAttribute("aria-expanded", String(expanded.has(c.id)));
          line.append(expand);
        }
        line.append(
          rowButton(c.name, category === c.id, () => {
            category = c.id;
            family = "";
            expanded.add(c.id);
            void load();
          }),
        );
        group.append(line);
        if (children && expanded.has(c.id)) {
          const sub = node("div", "", "workshop-import-children");
          tree(c.id, sub);
          group.append(sub);
        }
        host.append(group);
      }
    };
    tree(null, categories);
    families.replaceChildren(
      rowButton("All families", !family, () => {
        family = "";
        void load();
      }),
    );
    for (const f of catalog.families)
      families.append(
        rowButton(f.name, family === f.id, () => {
          family = f.id;
          void load();
        }),
      );
    if (!catalog.families.length)
      families.append(node("p", "No matching families.", "muted"));
    if (family)
      families.append(
        button(
          "Use family without a product",
          () => void select(family, null),
          { variant: "quiet" },
        ),
      );
    count.textContent =
      " " + catalog.products.length + (catalog.more ? "+" : "") + " parts";
    products.replaceChildren();
    for (const p of catalog.products) {
      const b = rowButton(
        "",
        source?.product?.id === p.id,
        () => void select(p.family_id, p.id),
      );
      b.classList.add("workshop-import-product");
      b.dataset.productId = p.id;
      const content = node("span"),
        f = catalog.families.find((f) => f.id === p.family_id);
      content.append(
        node(
          "strong",
          [p.original?.part_number, p.name].filter(Boolean).join(" · "),
        ),
        node("small", [p.manufacturer, p.mpn].filter(Boolean).join(" · ")),
        node("small", f?.name || ""),
      );
      const price = node(
        "span",
        p.unit_price == null
          ? "Price not recorded"
          : "$" + Number(p.unit_price).toFixed(2) + " USD each",
      );
      b.append(content, price);
      products.append(b);
    }
    if (!catalog.products.length)
      products.append(
        node(
          "p",
          "No matching parts. Clear the search or search the entire catalog.",
          "muted",
        ),
      );
  }
  async function load() {
    clearTimeout(timer);
    const turn = ++browseTurn;
    products.setAttribute("aria-busy", "true");
    const finishActivity = beginActivity(root, "Loading catalog…");
    try {
      const data = workshopCatalog(await snapshot(), {
        libraryItems: ctx.client.state.libraryItems,
        category,
        family,
        q: search.value,
      });
      if (turn !== browseTurn || !root.isConnected) return;
      catalog = data;
      render();
      status.textContent = data.more
        ? "More matches are available. Narrow the category, family or search."
        : data.products.length + " matching parts.";
    } catch (error) {
      if (turn === browseTurn) status.textContent = error.message;
    } finally {
      finishActivity();
      if (turn === browseTurn) products.removeAttribute("aria-busy");
    }
  }
  async function select(familyId, productId, refresh = false) {
    const turn = ++sourceTurn;
    ready = false;
    editor.saveButton.disabled = true;
    status.textContent = "";
    const finishActivity = beginActivity(
      root,
      "Loading source specifications…",
    );
    try {
      const data = workshopCatalog(await snapshot(refresh), {
        libraryItems: ctx.client.state.libraryItems,
        family: familyId,
        product: productId || "",
      });
      if (turn !== sourceTurn || !root.isConnected) return;
      const f = data.families.find((f) => f.id === familyId),
        p = productId ? data.products.find((p) => p.id === productId) : null;
      if (!f || (productId && !p))
        throw Error(
          "That catalog source is archived or unavailable. Choose another part.",
        );
      // A recorded Purpose specification is explicit intent. General descriptions/notes are not.
      const purposeField = data.fields.find((row) =>
          /^purpose$/i.test(row.label.trim()),
        ),
        nextName = p?.name || f.name,
        nextPurpose = purposeField ? p?.field_values?.[purposeField.id] : "";
      const sameFamily = source?.family.id === f.id;
      const keepMode = refresh && sameFamily && source?.product?.id === p?.id;
      const useLinked =
        p?.library_project_id &&
        p.library_item_id &&
        !(keepMode && separate.checked);
      if (
        !refresh &&
        source &&
        specsEdited &&
        !(await window.BSDialogs.confirm(
          "Replace the specifications you edited with details for the selected catalog part?",
          {
            title: "Replace specifications?",
            confirmLabel: "Replace details",
            cancelLabel: "Keep current part",
          },
        ))
      ) {
        ready = true;
        status.textContent = "Kept the current part and your specifications.";
        return;
      }
      const replacements = [];
      if (!refresh && nameEdited && draft.name && draft.name !== nextName)
        replacements.push("part name");
      if (
        !refresh &&
        purposeEdited &&
        draft.purpose &&
        present(nextPurpose) &&
        draft.purpose !== String(nextPurpose)
      )
        replacements.push("purpose");
      const replace = useLinked
        ? false
        : !replacements.length ||
          (await window.BSDialogs.confirm(
            "Replace the " +
              replacements.join(" and ") +
              " you entered with the catalog values?",
            {
              title: "Use catalog details?",
              confirmLabel: "Use catalog values",
              cancelLabel: "Keep my details",
            },
          ));
      if (turn !== sourceTurn || !root.isConnected) return;
      if (!refresh && (!nameEdited || !draft.name || replace)) {
        draft.name = nextName;
        nameEdited = false;
      }
      if (!refresh && (!purposeEdited || !draft.purpose || replace)) {
        draft.purpose = present(nextPurpose)
          ? String(nextPurpose)
          : purposeEdited
            ? draft.purpose
            : "";
        purposeEdited = !!draft.purpose && !present(nextPurpose);
      }
      if (turn !== sourceTurn || !root.isConnected) return;
      if (!refresh || !sameFamily) {
        draft.requirements = {};
        specsEdited = false;
      }
      specificationRows = data.fields.filter((row) => !row.hidden);
      sourceValues = Object.fromEntries(
        specificationRows
          .filter((row) => present(p?.field_values?.[row.id]))
          .map((row) => [row.id, p.field_values[row.id]]),
      );
      draft.specifications = draft.importDetails
        ? { ...structuredClone(sourceValues), ...draft.requirements }
        : { ...draft.requirements };
      if (!keepMode) {
        separate.checked = false;
        const original = p?.original;
        reuseUnit =
          initial.build?.unit && initial.build.unit !== "pcs"
            ? initial.build.unit
            : original?.uses.find((use) => use.projectId === ctx.projectId)
                ?.unit ||
              original?.uses.find(
                (use) => use.occurrenceId === original.occurrenceId,
              )?.unit ||
              "pcs";
        unit.querySelector("input").value = reuseUnit;
      }
      source = { family: f, product: p };
      draft.selection = {
        familyId: f.id,
        productId: p?.id || null,
        expectedFamilyRevision: f.revision,
        expectedProductRevision: p?.revision ?? null,
      };
      name.querySelector("input").value = draft.name;
      purpose.querySelector("textarea").value = draft.purpose;
      selection.querySelector(".workshop-import-hint").textContent =
        p?.name || f.name + " — family template";
      selectedFields.hidden = false;
      renderSpecifications();
      ready = true;
      showMode();
      render();
      status.textContent =
        "Part selected. Review the details, then add it to the assembly.";
    } catch (error) {
      if (turn === sourceTurn) status.textContent = error.message;
    } finally {
      finishActivity();
      if (turn === sourceTurn)
        editor.saveButton.disabled =
          !ready || (reusing() && !source.product.original);
    }
  }
  void load().then(() => {
    if (initial.catalogItem && root.isConnected && sourceTurn === 0) {
      const item = initial.catalogItem;
      void select(item.familyId, item.productId);
    }
  });
  return editor;
}
