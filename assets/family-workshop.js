import { beginActivity } from "./activity-feedback.js";
import { featureVisibility } from "./feature-visibility.js";
import { loadFeatureVisibility } from "./website-settings-client.js";
import { catalogUnusedDeleteControl } from "./catalog-unused-delete.js";
import { workshopReferences } from "./workshop-references.js";
import { renderFamilyEditor } from "./workshop-template-editor.js";
import { costRows, workshopCost } from "./cost-model.js";
import { systemLabel } from "./system-labels.js";
import { supplierLinksEditor } from "./workshop-suppliers.js";
import { fieldLookupEvidence } from "./workshop-lookup-provenance.js";
import { lookupEvidenceView } from "./workshop-lookup-evidence-view.js";
import {
  saveLookupDocument,
  prepareLookupDocument,
  identityRequired,
  requireLookupIdentity,
  clearLookupDocuments,
} from "./workshop-lookup-documents.js";
import { dataTable } from "./data-table.js";
import {
  node,
  button,
  listCard,
  actions,
  panel,
  field,
  checkbox,
  readValue,
  valuesEditor,
  help,
  requestWorkshop,
} from "./workshop-ui.js";
import {
  present,
  resolveFamilyValues,
  validateFamilyFields,
  validateFamilyValues,
  isWebUrl,
} from "./family-model.js";
import { initProjectProductCopy } from "./project-product-copy.js";
import {
  renderWorkshopProjectUses,
  projectReturnLink,
} from "./workshop-project-uses.js";
import { workshopProductLookup } from "./workshop-product-lookup.js";

const $ = (selector) => document.querySelector(selector),
  detail = $("#workshop-detail"),
  dialog = $("#workshop-dialog");
const params = new URLSearchParams(location.search);
// A product belongs to exactly one family. A launch from Items should not
// silently pick a template or save an empty product.
let choosingProductFamily =
  params.get("new") === "product" &&
  !params.get("product") &&
  !(params.get("copyEngineProject") && params.get("copyPart"));
const phone = window.matchMedia("(max-width: 640px)");
// Keep the phone tab order in sync with the visible search-first layout.
function placeSearch() {
  const container = phone.matches ? $(".workshop-layout") : $(".family-panel");
  container.prepend($(".search-label"), $("#catalog-search"));
}
phone.addEventListener("change", placeSearch);
placeSearch();
function disclosure(label, controls, expanded) {
  const toggle = button(
    label,
    () => {
      toggle.ariaExpanded = String(toggle.ariaExpanded !== "true");
    },
    "button--quiet workshop-disclosure",
  );
  toggle.setAttribute("aria-controls", controls);
  toggle.ariaExpanded = String(expanded);
  return toggle;
}
const categoriesToggle = disclosure("Categories", "category-tree", false);
const familiesToggle = disclosure("Families", "family-list", true);
$(".category-panel .section-header").prepend(categoriesToggle);
$("#family-list").before(familiesToggle);
function showResults() {
  categoriesToggle.ariaExpanded = "false";
  familiesToggle.ariaExpanded = "true";
}
function showSelection() {
  categoriesToggle.ariaExpanded = "false";
  familiesToggle.ariaExpanded = "false";
  if (phone.matches) {
    detail.tabIndex = -1;
    detail.focus({ preventScroll: true });
    detail.scrollIntoView({ block: "start" });
  }
}
let data = {
  categories: [],
  families: [],
  fields: [],
  products: [],
  uses: [],
  attachments: [],
};

let selectedCategory = "",
  selectedFamily = "",
  selectedProduct = "",
  draft = null,
  editing = false,
  dirty = false,
  busy = false,
  showUseFields = false;
const status = (message, error = false) => {
  $("#workshop-status").textContent = message;
  $("#workshop-status").classList.toggle("status--error", error);
};
const mark = () => {
  dirty = true;
};
const active = (record) => !record.archived || $("#show-archived").checked;
const family = () => data.families.find((f) => f.id === selectedFamily);
const familyFields = () =>
  data.fields
    .filter((f) => f.family_id === selectedFamily)
    .sort((a, b) => a.sort_order - b.sort_order);
const copy = (value) => structuredClone(value);
const editLabel = (entity) =>
  entity === "family" ? "Edit template" : "Edit " + entity;
async function mayLeave() {
  return (
    !dirty ||
    (await window.BSDialogs.confirm(
      "Discard the unsaved changes to this form?",
      { title: "Discard unsaved changes?", confirmLabel: "Discard changes" },
    ))
  );
}
async function run(operation) {
  if (busy) return;
  busy = true;
  const finishActivity = beginActivity(
    $("#workshop-status").parentElement,
    "Working…",
  );
  detail.inert = true;
  $("#family-list").inert = true;
  $("#category-tree").inert = true;
  try {
    await operation();
  } catch (error) {
    status(error.message, true);
  } finally {
    finishActivity();
    busy = false;
    detail.inert = false;
    $("#family-list").inert = false;
    $("#category-tree").inert = false;
  }
}
const productsByFamily = new Map();
async function loadCatalog() {
  data = await requestWorkshop();
  productsByFamily.clear();
  for (const product of data.products) {
    if (!productsByFamily.has(product.family_id))
      productsByFamily.set(product.family_id, []);
    productsByFamily.get(product.family_id).push(product);
  }
}
async function refresh() {
  await loadCatalog();
  renderNavigation();
}
function updateLocation() {
  const url = new URL(location.href);
  url.searchParams.delete("edit");
  if (!choosingProductFamily) url.searchParams.delete("new");
  for (const [key, value] of [
    ["family", selectedFamily],
    ["product", selectedProduct],
  ])
    value ? url.searchParams.set(key, value) : url.searchParams.delete(key);
  history.replaceState(null, "", url);
}
async function changeSelection({
  category = selectedCategory,
  familyId = "",
  productId = "",
} = {}) {
  if (!(await mayLeave())) return;
  if (draft?.entity === "product") clearLookupDocuments(draft.record.id);
  selectedCategory = category;
  selectedFamily = familyId;
  selectedProduct = productId;
  draft = null;
  editing = false;
  dirty = false;
  showUseFields = false;
  if (choosingProductFamily && familyId) {
    if (family() && !family().archived) return startProduct();
    choosingProductFamily = false;
  }
  updateLocation();
  renderNavigation();
  renderDetail();
  if (familyId) showSelection();
  else {
    showResults();
    if (phone.matches) familiesToggle.focus();
  }
}
function descendantCategories(id) {
  const found = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const category of data.categories)
      if (found.has(category.parent_id) && !found.has(category.id)) {
        found.add(category.id);
        changed = true;
      }
  }
  return found;
}
function renderNavigation() {
  const tree = $("#category-tree");
  tree.replaceChildren(
    button(
      "All families",
      () => changeSelection({ category: "" }),
      "button--quiet",
    ),
  );
  const build = (parent, host) => {
    for (const category of data.categories
      .filter((c) => c.parent_id === parent && active(c))
      .sort(
        (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name),
      )) {
      const children = data.categories.some(
        (c) => c.parent_id === category.id && active(c),
      );
      const entry = button(
        category.name + (category.archived ? " (archived)" : ""),
        () => changeSelection({ category: category.id }),
        "category-button" +
          (selectedCategory === category.id ? " is-selected" : ""),
      );
      entry.oncontextmenu = (event) => {
        event.preventDefault();
        selectedCategory = category.id;
        renderNavigation();
        showCategoryMenu(event.clientX, event.clientY);
      };
      entry.onkeydown = (event) => {
        if (event.key === "F10" && event.shiftKey) {
          event.preventDefault();
          selectedCategory = category.id;
          const box = entry.getBoundingClientRect();
          showCategoryMenu(box.left, box.bottom);
        }
      };
      if (children) {
        const group = node("details", "", "category-node"),
          summary = node("summary");
        summary.append(entry);
        group.append(summary);
        group.open = descendantCategories(category.id).has(selectedCategory);
        const sub = node("div", "", "category-children");
        build(category.id, sub);
        group.append(sub);
        host.append(group);
      } else host.append(entry);
    }
  };
  build(null, tree);
  renderFamilyList();
}
function renderFamilyList() {
  const query = $("#catalog-search").value.toLowerCase().trim(),
    categories = selectedCategory
      ? descendantCategories(selectedCategory)
      : null;
  const list = $("#family-list");
  list.replaceChildren();
  for (const item of data.families
    .filter((f) => active(f) && (!categories || categories.has(f.category_id)))
    .filter((f) => {
      if (!query) return true;
      const products = (productsByFamily.get(f.id) || []).filter(active);
      return [
        f.name,
        f.description,
        ...products.flatMap((p) => [
          p.name,
          p.manufacturer,
          p.mpn,
          ...Object.values(p.field_values),
        ]),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query);
    })
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const count = (productsByFamily.get(item.id) || []).filter(
      (p) => !p.archived,
    ).length;
    const entry = listCard(
      "",
      () => changeSelection({ familyId: item.id }),
      "family-card" + (item.id === selectedFamily ? " is-selected" : ""),
    );
    entry.append(
      node("strong", item.name + (item.archived ? " (archived)" : "")),
      node(
        "small",
        (item.kind === "tool"
          ? "Tool · "
          : item.kind === "material"
            ? "Material · "
            : "") +
          count +
          " " +
          (count === 1 ? "product" : "products"),
      ),
    );
    list.append(entry);
  }
  const category = data.categories.find((c) => c.id === selectedCategory);
  familiesToggle.textContent =
    "Families (" +
    list.children.length +
    ")" +
    (category ? " · " + category.name : "");
  if (!list.children.length)
    list.append(
      node("p", "No matching families. Add one or change the search.", "empty"),
    );
}
async function begin(entity, record) {
  if (!(await mayLeave())) return;
  if (draft?.entity === "product" && draft.record.id !== record.id)
    clearLookupDocuments(draft.record.id);
  editing = true;
  dirty = false;
  showUseFields = false;
  draft = {
    entity,
    record: copy(record),
    expectedRevision: record.revision ?? null,
    expectedFamilyRevision: family()?.revision,
  };
  renderDetail();
  showSelection();
}
async function newFamily() {
  if (!(await mayLeave())) return;
  dirty = false;
  selectedFamily = "";
  selectedProduct = "";
  begin("family", {
    id: crypto.randomUUID(),
    category_id: selectedCategory || null,
    name: "",
    kind: "part",
    description: "",
    notes: "",
    fields: [],
  });
}
function startProduct() {
  choosingProductFamily = false;
  selectedProduct = "";
  updateLocation();
  renderNavigation();
  status("");
  return newProduct();
}
function chooseProductFamily() {
  const section = panel("New Workshop product");
  const families = data.families
    .filter((record) => !record.archived)
    .sort((left, right) => left.name.localeCompare(right.name));
  let selected = "";
  const next = button(
    "Add product",
    () => changeSelection({ familyId: selected }),
    "button--primary",
  );
  next.disabled = true;
  if (families.length)
    section.append(
      field(
        "Workshop family",
        "",
        (value) => {
          selected = value;
          next.disabled = !selected;
        },
        {
          options: [
            { value: "", label: "Choose a family" },
            ...families.map((record) => ({
              value: record.id,
              label: record.name,
            })),
          ],
        },
      ),
    );
  else
    section.append(
      node(
        "p",
        "Create a family first. You can enter the product after saving the family.",
        "muted",
      ),
    );
  section.append(
    actions(
      ...(families.length ? [next] : []),
      button(
        "Create family",
        newFamily,
        families.length ? "" : "button--primary",
      ),
      button(
        "Cancel",
        () => {
          choosingProductFamily = false;
          void changeSelection();
        },
        "button--quiet",
      ),
    ),
  );
  detail.append(section);
}
function newProduct() {
  return begin("product", {
    id: crypto.randomUUID(),
    family_id: selectedFamily,
    name: "",
    manufacturer: "",
    mpn: "",
    supplier_links: [],
    field_values: {},
    notes: "",
  });
}
async function finishDraft(entity, result) {
  try {
    await loadCatalog();
  } catch (error) {
    throw Error(
      "Saved, but the page could not refresh. Your fields are retained. Press Save again to refresh without repeating the save. " +
        error.message,
    );
  }
  dirty = false;
  editing = false;
  draft = null;
  if (entity === "family") {
    selectedFamily = result.record.id;
    selectedProduct = "";
    if (choosingProductFamily && family() && !family().archived)
      return startProduct();
  } else selectedProduct = result.record.id;
  updateLocation();
  renderNavigation();
  renderDetail();
  status(
    result.record.lookup_provenance?.documentUpload?.status === "pending"
      ? "Product saved; document upload remains unconfirmed. Reselect the document in Edit product to finish."
      : "Saved.",
  );
}
async function saveDraft(form) {
  if (!form.reportValidity()) return;
  if (draft.refreshRetry?.stamp === JSON.stringify(draft.record))
    return finishDraft(draft.entity, draft.refreshRetry.result);
  if (draft.entity === "family") validateFamilyFields(draft.record.fields);
  if (draft.entity === "product")
    validateFamilyValues(familyFields(), draft.record.field_values);
  if (draft.entity === "product" && identityRequired(draft.record))
    requireLookupIdentity(draft.record);
  if (draft.entity === "product") await prepareLookupDocument(draft.record);
  const payload = {
    entity: draft.entity,
    record: copy(draft.record),
    expectedRevision: draft.expectedRevision,
    expectedFamilyRevision: draft.expectedFamilyRevision,
  };
  status("Saving…");
  let result;
  if (
    draft.documentRetry &&
    draft.savedDocumentStamp === JSON.stringify(draft.record)
  )
    result = { record: copy(draft.record) };
  else result = await requestWorkshop("/api/workshop", "POST", payload);
  if (payload.entity === "product") {
    draft.expectedRevision = result.record.revision;
    draft.record.revision = result.record.revision;
    selectedProduct = result.record.id;
    updateLocation();
    draft.savedDocumentStamp = JSON.stringify(draft.record);
    try {
      if (await saveLookupDocument(result.record.id)) {
        const final = copy(draft.record);
        final.lookup_provenance.documentUpload.status = "saved";
        try {
          result = await requestWorkshop("/api/workshop", "POST", {
            entity: "product",
            record: final,
            expectedRevision: draft.expectedRevision,
            expectedFamilyRevision: draft.expectedFamilyRevision,
          });
        } catch (error) {
          const current = (
              await requestWorkshop("/api/workshop")
            ).products.find((p) => p.id === final.id),
            upload = current?.lookup_provenance?.documentUpload;
          if (
            upload?.status !== "saved" ||
            upload.id !== final.lookup_provenance.documentUpload.id ||
            upload.sha256 !== final.lookup_provenance.documentUpload.sha256
          )
            throw error;
          result = { record: current };
        }
        Object.assign(draft.record, result.record);
        draft.expectedRevision = result.record.revision;
      }
      clearLookupDocuments(result.record.id);
    } catch (error) {
      draft.documentRetry = true;
      renderDetail();
      if (error.status === 409)
        throw Error(
          "The product or template changed while the document was uploading. Reopen the product, then select the uploaded document to confirm completion. Your other edits were not overwritten.",
        );
      throw Error(
        error.message.startsWith("Product saved")
          ? error.message
          : "Product saved and the document upload completed, but its final status could not be saved. Retry document upload to confirm completion. " +
              error.message,
      );
    }
  }
  draft.expectedRevision = result.record.revision;
  Object.assign(draft.record, result.record);
  draft.refreshRetry = { stamp: JSON.stringify(draft.record), result };
  await finishDraft(payload.entity, result);
}
function editor(entity, title, record) {
  const header = node("div", "", "panel-heading");
  header.append(node("h2", title));
  detail.append(header);
  const form = node("form");
  form.onsubmit = (event) => {
    event.preventDefault();
    void run(() => saveDraft(form));
  };
  const set = (key, value) => {
    record[key] = value;
    mark();
  };
  if (entity === "family")
    renderFamilyEditor(form, record, set, {
      categories: data.categories,
      categoryPath,
      mark,
      repaint: renderDetail,
    });
  if (entity === "product") renderProductEditor(form, record, set);
  const footer = actions(
    button(
      entity === "product" && draft.documentRetry
        ? "Retry document upload"
        : "Save " + entity,
      () => form.requestSubmit(),
      "button--primary",
    ),
    button("Cancel", async () => {
      if (!(await mayLeave())) return;
      if (draft?.entity === "product") clearLookupDocuments(draft.record.id);
      dirty = false;
      editing = false;
      draft = null;
      renderDetail();
    }),
  );
  footer.classList.add("form-actions", "workshop-editor-footer");
  detail.append(form);
  if (record.revision) renderAttachments(detail, entity, record.id, true);
  else header.append(help("Files & links", "saveBeforeFiles"));
  detail.append(footer);
}
function renderProductEditor(form, record, set) {
  form.classList.add("workshop-product-editor", "ui-editor-fields");
  const identity = panel("Product identity");
  identity.append(
    field("Product name", record.name, (value) => set("name", value), {
      required: true,
    }),
    field(
      "Part source",
      record.part_source || "purchased",
      (value) => set("part_source", value),
      {
        options: [
          { value: "purchased", label: "Purchased from outside vendor" },
          { value: "made", label: "Made in house" },
        ],
      },
    ),
    field("Manufacturer", record.manufacturer, (value) =>
      set("manufacturer", value),
    ),
    field("Manufacturer part number", record.mpn, (value) => set("mpn", value)),
  );
  form.append(identity);
  if (record.revision) form.append(productPhotos(record));
  form.append(
    workshopProductLookup({
      record,
      family: family(),
      fields: familyFields(),
      showUseFields,
      onDocumentChange(change) {
        mark();
        if (change?.forgotten) {
          draft.documentRetry = false;
          renderDetail();
          status(
            "Unconfirmed document forgotten in draft. Save product to keep this change.",
          );
        }
      },
      documents: data.attachments.filter(
        (f) =>
          !f.archived &&
          f.product_id === record.id &&
          !f.url &&
          /\.(pdf|txt|csv|png|jpe?g|webp)$/i.test(f.title),
      ),
      onApply() {
        mark();
        renderDetail();
        status(
          "Suggestions applied to your draft. Review the values, then Save product.",
        );
      },
    }),
  );
  const specs = panel("Specifications");
  specs.append(
    checkbox(
      "Show fields usually filled in for a project",
      showUseFields,
      (value) => {
        showUseFields = value;
        renderDetail();
      },
    ),
    valuesEditor(familyFields(), record.field_values, mark, {
      product: true,
      showUseFields,
    }),
  );
  form.append(specs);
  form.append(supplierLinksEditor(record, mark, renderDetail));
  const notes = panel("Notes");
  notes.append(
    field("Notes", record.notes, (value) => set("notes", value), {
      type: "textarea",
    }),
  );
  form.append(notes);
}
function categoryPath(id) {
  const parts = [],
    seen = new Set();
  let current = data.categories.find((c) => c.id === id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    parts.unshift(current.name);
    current = data.categories.find((c) => c.id === current.parent_id);
  }
  return parts.join(" / ");
}
function appendRead(host, label, value, options) {
  const row = readValue(label, value, options);
  if (row) host.append(row);
}
function renderDetail() {
  detail.replaceChildren();
  if (editing && draft) {
    const title =
      choosingProductFamily && draft.entity === "family"
        ? "New family for this product"
        : draft.entity === "product" &&
            draft.expectedRevision === null &&
            family()
          ? "New product · " + family().name
          : editLabel(draft.entity);
    editor(draft.entity, title, draft.record);
    return;
  }
  if (choosingProductFamily) {
    chooseProductFamily();
    return;
  }
  const selected = family();
  if (!selected) {
    familiesToggle.ariaExpanded = "true";
    return;
  }
  const product = data.products.find((p) => p.id === selectedProduct);
  const entity = product ? "product" : "family",
    record = product || selected;
  const heading = node("div", "", "detail-heading"),
    identity = node("div");
  identity.append(
    node("p", categoryPath(selected.category_id), "eyebrow"),
    node("h2", product ? product.name : selected.name),
  );
  const edit = () => editOwner(entity, record);
  heading.append(
    actions(
      button(editLabel(entity), edit),
      button(
        record.archived ? "Restore " + entity : "Archive " + entity,
        () => void archive(entity, record),
        "button--quiet",
      ),
    ),
  );
  const controls = heading.querySelector(".actions");
  if (
    featureVisibility().inventory &&
    product &&
    !product.archived &&
    !selected.archived
  ) {
    const inventory = node("a", "Inventory", "button");
    inventory.href =
      "/inventory.html?" + new URLSearchParams({ product: product.id });
    controls.prepend(inventory);
  }
  controls.append(
    catalogUnusedDeleteControl({
      api: "/api/workshop",
      kind: entity,
      name: record.name,
      id: record.id,
      revision: record.revision,
      onDeleted: async () => {
        if (entity === "product") selectedProduct = "";
        else {
          selectedFamily = "";
          selectedProduct = "";
        }
        await refresh();
        renderDetail();
        updateLocation();
        status("Permanently deleted.");
      },
      onError: (message) => status(message, true),
    }),
  );
  if (entity !== "family")
    identity.append(
      button(
        "Family: " + selected.name,
        () => changeSelection({ familyId: selectedFamily }),
        "button--quiet",
      ),
    );
  heading.prepend(identity);
  if (record.archived)
    heading.append(
      node(
        "p",
        "Archived. Existing project references and file bytes are retained.",
        "notice",
      ),
    );
  detail.append(heading);
  if (entity === "family") renderFamilyRead(selected);
  else renderInstanceRead(entity, record, selected, product);
}
function renderFamilyRead(record) {
  const familyDetails = window.BSUI.section({
    title: "Family and fields",
    role: "family-fields",
    count: familyFields().filter((f) => !f.hidden).length,
    countLabel: ["field", "fields"],
  });
  const intro = panel("About this family");
  appendRead(intro, "Kind", systemLabel(record.kind));
  appendRead(intro, "Description", record.description);
  appendRead(intro, "Notes", record.notes);
  familyDetails.body.append(intro);
  const fields = panel("Fields", "fieldValues");
  const table = dataTable("Family fields", ["Field", "Unit", "Type"]);
  for (const definition of familyFields().filter((f) => !f.hidden))
    table.append([
      definition.label +
        (definition.filled_on_use ? " · usually entered in project" : ""),
      definition.unit,
      definition.type === "number"
        ? definition.numeric_only
          ? "Number"
          : "Number or text"
        : systemLabel(definition.type),
    ]);
  fields.append(table.root);
  familyDetails.body.append(fields);
  detail.append(familyDetails.root);
  const related = panel("Products");
  const list = node("div", "", "product-list");
  for (const product of (productsByFamily.get(record.id) || []).filter(active))
    list.append(
      button(
        product.name +
          (product.mpn ? " · " + product.mpn : "") +
          (product.archived ? " (archived)" : ""),
        () => changeSelection({ familyId: record.id, productId: product.id }),
      ),
    );
  if (!list.children.length)
    list.append(node("p", "No products yet.", "empty"));
  related.append(
    list,
    actions(button("Add product", newProduct, "button--primary")),
  );
  detail.append(related);
  detail.append(
    actions(
      button(
        "Duplicate family",
        () => {
          const duplicate = {
            ...copy(record),
            id: crypto.randomUUID(),
            name: record.name + " copy",
            fields: familyFields().map((field) => ({
              ...copy(field),
              id: crypto.randomUUID(),
            })),
          };
          delete duplicate.revision;
          begin("family", duplicate);
        },
        "button--quiet",
      ),
    ),
  );
  renderAttachments(detail, "family", record.id, false);
  renderWorkshopProjectUses(
    detail,
    data,
    record.id,
    null,
    $("#show-archived").checked,
  );
}
function renderInstanceRead(entity, record, selected) {
  const product = record,
    identity = panel("Product identity");
  identity.classList.add("workshop-product-read");
  appendRead(identity, "Manufacturer", record.manufacturer);
  appendRead(identity, "Manufacturer part number", record.mpn);
  appendRead(
    identity,
    "Part source",
    record.part_source === "made"
      ? "Made in house"
      : "Purchased from outside vendor",
  );
  detail.append(identity);
  detail.append(productPhotos(record));
  if (product.lookup_provenance?.documentUpload?.status === "pending")
    detail.append(
      node(
        "p",
        "Product saved; document upload is unconfirmed. Edit product to finish or forget the unfinished upload.",
        "notice",
      ),
    );
  const specs = panel("Specifications");
  specs.classList.add("workshop-product-read");
  let count = 0;
  for (const resolved of resolveFamilyValues(
    familyFields(),
    product.field_values || {},
    {},
  )) {
    if (!present(resolved.value)) continue;
    count++;
    const row = readValue(
        resolved.label + (resolved.unit ? " (" + resolved.unit + ")" : ""),
        resolved.value,
      ),
      evidence = fieldLookupEvidence(product, resolved.id);
    if (evidence) {
      const value = row.lastChild;
      value.replaceChildren(
        node("span", value.textContent),
        lookupEvidenceView(evidence, { compact: true }),
      );
      value.classList.add("workshop-sourced-value");
    }
    specs.append(row);
  }
  if (count) detail.append(specs);
  if (
    record.supplier_links.length ||
    (record.unit_price !== null && record.unit_price !== undefined)
  ) {
    const suppliers = panel("Supplier links");
    if (record.unit_price !== null && record.unit_price !== undefined)
      for (const [label, value] of costRows(workshopCost(record)))
        appendRead(suppliers, label, value);
    for (const supplier of record.supplier_links) {
      appendRead(suppliers, "Supplier", supplier.supplier);
      appendRead(suppliers, "Supplier part number", supplier.part_number);
      appendRead(suppliers, "Order URL", supplier.url, { url: true });
    }
    detail.append(suppliers);
  }
  if (record.notes) {
    const notes = panel("Notes");
    notes.append(node("p", record.notes, "notes"));
    detail.append(notes);
  }
  renderAttachments(detail, "product", record.id, false);
  renderWorkshopProjectUses(
    detail,
    data,
    selected.id,
    record.id,
    $("#show-archived").checked,
  );
}

async function archive(entity, record) {
  const confirmed =
    entity === "family" && !record.archived
      ? await window.BSDialogs.confirm(
          "This hides the family and all products within it from the active Workshop. Their data, attached files, and existing project records are kept.\n\nTo bring them back, enable Show archived, select the family, and choose Restore family. Products archived separately will remain archived.\n\nNothing is permanently deleted.",
          {
            title: "Archive “" + record.name + "”?",
            confirmLabel: "Archive family",
          },
        )
      : await window.BSDialogs.confirm(
          record.archived
            ? "Restore this " +
                entity +
                " to the active Workshop? Products archived separately will remain archived."
            : entity === "category"
              ? "This hides the category from the active Workshop. Move or archive its active child categories and families first. Existing records and stored files are kept. Use Show archived to restore it."
              : "This hides this product from the active Workshop. Its specifications, attached files, and existing project records are kept.\n\nTo bring it back, enable Show archived, select the product, and choose Restore product.\n\nNothing is permanently deleted.",
          {
            title:
              (record.archived ? "Restore" : "Archive") +
              " “" +
              record.name +
              "”?",
            confirmLabel: (record.archived ? "Restore " : "Archive ") + entity,
          },
        );
  if (!confirmed) return;
  await run(async () => {
    await requestWorkshop("/api/workshop", "PATCH", {
      entity,
      id: record.id,
      expectedRevision: record.revision,
      archived: !record.archived,
    });
    await refresh();
    renderDetail();
    status(
      record.archived
        ? "Restored."
        : "Archived. You can restore it using Show archived.",
    );
  });
}
function showCategoryMenu(x, y) {
  const menu = $("#category-menu");
  menu.replaceChildren();
  for (const [label, action] of [
    ["Add family", newFamily],
    ["Add subcategory", () => categoryDialog(false)],
    ["Rename category", () => categoryDialog(true)],
  ]) {
    const entry = button(
      label,
      () => {
        menu.hidden = true;
        action();
      },
      "button--quiet",
    );
    entry.setAttribute("role", "menuitem");
    menu.append(entry);
  }
  menu.hidden = false;
  menu.style.left = Math.min(x, window.innerWidth - 220) + "px";
  menu.style.top = Math.min(y, window.innerHeight - 180) + "px";
  menu.querySelector("button").focus();
}
function categoryDialog(rename = false) {
  const old = rename
    ? data.categories.find((c) => c.id === selectedCategory)
    : null;
  if (rename && !old) {
    status("Select a category to rename.", true);
    return;
  }
  dialog.replaceChildren(node("h2", rename ? "Edit category" : "Add category"));
  const record = old
    ? copy(old)
    : {
        id: crypto.randomUUID(),
        name: "",
        parent_id: selectedCategory || null,
        sort_order: 0,
      };
  const form = node("form");
  form.append(
    field(
      "Category name",
      record.name,
      (value) => {
        record.name = value;
      },
      { required: true },
    ),
    field(
      "Parent category",
      record.parent_id || "",
      (value) => {
        record.parent_id = value || null;
      },
      {
        options: [
          { value: "", label: "Top level" },
          ...data.categories
            .filter((c) => !c.archived && c.id !== record.id)
            .map((c) => ({ value: c.id, label: categoryPath(c.id) })),
        ],
      },
    ),
  );
  const error = node("p", "", "error");
  error.setAttribute("role", "alert");
  form.append(
    error,
    actions(
      button("Save category", () => form.requestSubmit(), "button--primary"),
      button("Cancel", () => dialog.close()),
    ),
  );
  form.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await requestWorkshop("/api/workshop", "POST", {
        entity: "category",
        record,
        expectedRevision: old?.revision ?? null,
      });
      await refresh();
      dialog.close();
      status("Category saved.");
    } catch (problem) {
      error.textContent = problem.message;
    }
  };
  if (old)
    form.append(
      button(
        old.archived ? "Restore category" : "Archive category",
        () => {
          dialog.close();
          void archive("category", old);
        },
        "button--quiet",
      ),
    );
  if (old)
    form.append(
      catalogUnusedDeleteControl({
        api: "/api/workshop",
        kind: "category",
        name: old.name,
        id: old.id,
        revision: old.revision,
        onDeleted: async () => {
          dialog.close();
          selectedCategory = "";
          await refresh();
          renderDetail();
          status("Category permanently deleted.");
        },
        onError: (message) => {
          error.textContent = message;
        },
      }),
    );
  dialog.append(form);
  dialog.showModal();
}
function editOwner(entity, record) {
  const next = copy(record);
  if (entity === "family") next.fields = copy(familyFields());
  begin(entity, next);
}
const { productPhotos, renderAttachments } = workshopReferences({
  getData: () => data,
  getFamily: family,
  isDirty: () => dirty,
  run,
  status,
  refresh,
  renderDetail,
  editLabel,
  editOwner,
  dialog,
});
$("#add-family").onclick = newFamily;
$("#catalog-search").oninput = () => {
  showResults();
  renderFamilyList();
};
$("#show-archived").onchange = () => {
  showResults();
  renderNavigation();
  renderDetail();
};
$("#category-actions").onclick = (event) => {
  const box = event.currentTarget.getBoundingClientRect();
  showCategoryMenu(box.left, box.bottom);
};
document.addEventListener("click", (event) => {
  if (!event.target.closest("#category-menu,#category-actions"))
    $("#category-menu").hidden = true;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") $("#category-menu").hidden = true;
});
$("#export-workshop").after(help("Workshop export", "workshopExport"));
$("#export-workshop").onclick = () => {
  location.href = "/api/workshop/export";
};
projectReturnLink(params);
window.addEventListener("beforeunload", (event) => {
  if (dirty) {
    event.preventDefault();
    event.returnValue = "";
  }
});
try {
  await Promise.all([loadCatalog(), loadFeatureVisibility()]);
  selectedFamily = params.get("family") || "";
  selectedProduct = params.get("product") || "";
  const product = data.products.find(
    (product) => product.id === selectedProduct,
  );
  if (product) selectedFamily = product.family_id;
  if (family() && !$("#catalog-search").value)
    familiesToggle.ariaExpanded = "false";
  if (choosingProductFamily && family() && !family().archived)
    await startProduct();
  else {
    renderNavigation();
    renderDetail();
    if (choosingProductFamily) showSelection();
  }
  if (product && phone.matches) detail.scrollIntoView({ block: "start" });
  await initProjectProductCopy({
    params,
    data,
    detail,
    status,
    onDraft(familyId, record) {
      selectedFamily = familyId;
      selectedProduct = "";
      begin("product", record);
      dirty = true;
      status(
        "Review the copied product, then Save product. The project part is unchanged.",
      );
    },
  });
} catch (error) {
  const failure = panel("Workshop unavailable");
  failure.append(node("p", error.message, "error"));
  detail.replaceChildren(
    failure,
    button("Try again", () => location.reload()),
  );
  const signIn = node("a", "Open Projects to sign in");
  signIn.href = "/project.html";
  detail.append(signIn);
  status(error.message, true);
}
