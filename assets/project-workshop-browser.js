import {
  costRows,
  workshopCost,
} from "./cost-model.js?v=standard-cost-20261128";
import { workshopCatalog } from "./project-workshop-catalog.js?v=workshop-fast-photos-20261128";
import {
  node,
  field,
  actions,
  valuesEditor,
  requestWorkshop,
} from "./workshop-ui.js?v=workshop-values-20261128";
import {
  editable,
  parentPicker,
} from "./project-editors.js?v=standard-cost-20261128";
import { information } from "./project-information.js?v=standard-cost-20261128";
import { present } from "./family-model.js?v=workshop-values-20261128";
const button = (...args) => window.BSUI.button(...args);

export function addWorkshopPart(
  ctx,
  { parentId = null, initial = {}, onCancel = null } = {},
) {
  const draft = {
    name: initial.name || "",
    purpose: initial.purpose || "",
    parentId,
    build: structuredClone(initial.build || {}),
    requirements: {},
    selection: null,
  };
  let catalog = { categories: [], families: [], products: [] },
    category = "",
    family = "",
    source = null,
    browseTurn = 0,
    sourceTurn = 0,
    timer,
    ready = false,
    nameEdited = !!draft.name,
    purposeEdited = !!draft.purpose;
  const expanded = new Set(),
    root = node("div", "", "workshop-import"),
    status = node("p", "Loading Workshop…", "workshop-import-status"),
    selection = node("section", "", "workshop-import-selection"),
    review = node("div"),
    requirements = node("div");
  status.setAttribute("role", "status");
  const editor = editable(
    ctx,
    "Add Workshop part",
    "Add to project",
    () => {
      if (!ready || !source || !draft.selection)
        throw Error("Select a Workshop part or family template first.");
      return structuredClone(draft);
    },
    (data, token) =>
      ctx.client.write(ctx.projectId, "/workshop-items", "POST", data, token),
    { onCancel },
  );
  ctx.dialog.classList.add("workshop-import-dialog");
  const searchRow = field(
      "Search Workshop",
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
    scope = node("strong", "All Workshop"),
    reset = button(
      "Search all Workshop",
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
  const resultPane = pane("Workshop parts", products);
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
      "Purpose in this project",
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
  const preview = node("details"),
    previewTitle = node("summary", "Specifications to copy"),
    requiredFields = node("details"),
    requiredTitle = node("summary", "Project requirements (optional)");
  preview.append(previewTitle, review);
  requiredFields.append(requiredTitle, requirements);
  requiredFields.open = true;
  const selectedFields = node("div");
  selectedFields.append(
    name,
    purpose,
    quantity,
    parentPicker(ctx, draft.parentId, (value) => {
      draft.parentId = value;
    }),
    preview,
    requiredFields,
    actions(
      button(
        "Refresh Workshop choices",
        () =>
          source &&
          void select(source.family.id, source.product?.id || null, true),
        { variant: "quiet" },
      ),
    ),
    node(
      "p",
      "The part’s source, specifications, price and attachments are copied. Changes in this project leave the Workshop original unchanged.",
      "muted",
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
    catalog.categories.find((c) => c.id === id)?.name || "All Workshop";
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
        node("strong", p.name),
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
          "No matching parts. Clear the search or search all Workshop.",
          "muted",
        ),
      );
  }
  async function load() {
    clearTimeout(timer);
    const turn = ++browseTurn;
    products.setAttribute("aria-busy", "true");
    try {
      const data = workshopCatalog(await snapshot(), {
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
      if (turn === browseTurn) products.removeAttribute("aria-busy");
    }
  }
  async function select(familyId, productId, refresh = false) {
    const turn = ++sourceTurn;
    ready = false;
    editor.saveButton.disabled = true;
    status.textContent = "Loading source specifications…";
    try {
      const data = workshopCatalog(await snapshot(refresh), {
        family: familyId,
        product: productId || "",
      });
      if (turn !== sourceTurn || !root.isConnected) return;
      const f = data.families.find((f) => f.id === familyId),
        p = productId ? data.products.find((p) => p.id === productId) : null;
      if (!f || (productId && !p))
        throw Error(
          "That Workshop source is archived or unavailable. Choose another part.",
        );
      // A recorded Purpose specification is explicit intent. General descriptions/notes are not.
      const purposeField = data.fields.find((row) =>
          /^purpose$/i.test(row.label.trim()),
        ),
        nextName = p?.name || f.name,
        nextPurpose = purposeField ? p?.field_values?.[purposeField.id] : "";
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
      const replace =
        !replacements.length ||
        (await window.BSDialogs.confirm(
          "Replace the " +
            replacements.join(" and ") +
            " you entered with the Workshop values?",
          {
            title: "Use Workshop details?",
            confirmLabel: "Use Workshop values",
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
      if (source && source.family.id !== f.id) draft.requirements = {};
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
      const rows = data.fields.filter((row) => !row.hidden),
        values = p?.field_values || {};
      requirements.replaceChildren(
        valuesEditor(rows, draft.requirements, () => {}, {
          productValues: values,
        }),
      );
      requiredFields.hidden = !rows.length;
      review.replaceChildren(
        information("Selected Workshop source", [
          ["Family", f.name],
          ["Product", p?.name || "Generic family"],
          [
            "Part source",
            p?.part_source === "made"
              ? "Made in house"
              : "Purchased from outside vendor",
          ],
          ["Manufacturer", p?.manufacturer],
          ["Manufacturer part number", p?.mpn],
          ...costRows(workshopCost(p)),
          ...rows
            .filter((row) => present(values[row.id]))
            .map((row) => [
              row.label,
              String(values[row.id]) + (row.unit ? " " + row.unit : ""),
            ]),
        ]),
      );
      ready = true;
      render();
      status.textContent =
        "Part selected. Review the details, then add it to the project.";
    } catch (error) {
      if (turn === sourceTurn) status.textContent = error.message;
    } finally {
      if (turn === sourceTurn) editor.saveButton.disabled = !ready;
    }
  }
  void load();
  return editor;
}
