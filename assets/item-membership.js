import { validateFamilyValues } from "./family-model.js";
import {
  button,
  checkbox,
  field,
  node,
  requestWorkshop,
  valuesEditor,
} from "./workshop-ui.js";

// Existing product records are only listed or unlisted here. Their full
// editor owns prices, suppliers, photos, lookup and subsequent spec changes.
export function membershipForm({
  item = null,
  checked = item?.workshopListed === true,
  familyId = "",
  onFamily = () => {},
} = {}) {
  const root = node("div"),
    toggle = checkbox("Include in Workshop", checked, update),
    checkboxInput = toggle.querySelector("input");
  root.append(toggle);
  let setup;
  if (item?.productId) {
    const product = node(
      "p",
      [item.familyName, item.productName].filter(Boolean).join(" · "),
      "muted",
    );
    const note = node(
      "p",
      item.workshopListed
        ? "Unchecking removes this product from Workshop for all uses. The item, inventory and project placements stay intact."
        : "Checking restores this product to Workshop with its saved specifications.",
      "muted",
    );
    root.append(product, note);
  }

  function update() {
    const show = checkboxInput.checked && !root.hidden;
    if (!item?.productId && show && !setup) {
      setup = familyFields(item, familyId, onFamily);
      root.append(setup.root);
    }
    // Hidden required controls must not block creating a non-Workshop item.
    if (setup) setup.root.hidden = setup.root.disabled = !show;
  }
  update();
  return {
    root,
    setEligible(eligible) {
      root.hidden = !eligible;
      update();
    },
    value() {
      if (root.hidden || !checkboxInput.checked) return false;
      return item?.productId ? true : setup.value();
    },
  };
}

function familyFields(item, familyId, onFamily) {
  const root = node("fieldset", "", "ui-editor-group"),
    family = field("Workshop family", "", select, {
      required: true,
      options: [],
    }),
    picker = family.querySelector("select"),
    status = node("p", "", "muted"),
    tools = node("div", "", "item-family-tools"),
    create = node("a", "New family"),
    refresh = button("Refresh families", load, "button--quiet"),
    maker = field("Manufacturer", item?.manufacturer, () => {}),
    number = field("Manufacturer part number", item?.mpn, () => {}),
    specifications = node("div"),
    drafts = new Map();
  let families = [],
    fields = [],
    selected,
    definitions,
    values,
    showAll = false;

  status.setAttribute("role", "status");
  const manufacturer = maker.querySelector("input"),
    mpn = number.querySelector("input");
  manufacturer.maxLength = mpn.maxLength = 180;
  create.href = "/workshop.html?new=family";
  create.target = "_blank";
  create.rel = "noopener";
  create.title = "Create a family in another tab, then refresh families here.";
  tools.append(create, refresh);
  root.append(family, tools, status, maker, number, specifications);

  function select(id) {
    familyId = id;
    selected = families.find((f) => f.id === id);
    specifications.replaceChildren();
    if (!selected) return;
    status.textContent = "";
    onFamily(selected);
    definitions = fields.filter((f) => f.family_id === id && !f.hidden);
    if (!drafts.has(id)) drafts.set(id, {});
    values = drafts.get(id);
    if (definitions.length) {
      specifications.append(
        node("h3", "Specifications", "ui-editor-group__title"),
      );
      if (definitions.some((f) => f.filled_on_use))
        specifications.append(
          checkbox(
            "Show fields usually filled in for a project",
            showAll,
            (value) => {
              showAll = value;
              select(id);
            },
          ),
        );
      specifications.append(
        valuesEditor(definitions, values, () => {}, {
          product: true,
          showUseFields: showAll,
        }),
      );
    }
  }
  async function load() {
    picker.disabled = refresh.disabled = true;
    status.textContent = "Loading Workshop families…";
    try {
      const data = await requestWorkshop();
      families = data.families
        .filter((f) => !f.archived)
        .sort((a, b) => a.name.localeCompare(b.name));
      fields = data.fields;
      picker.replaceChildren(new Option("Choose a family", ""));
      for (const record of families)
        picker.append(new Option(record.name, record.id));
      const missing = familyId && !families.some((f) => f.id === familyId);
      picker.value = missing ? "" : familyId;
      select(picker.value);
      status.textContent = !families.length
        ? "Create a family in the new tab, then refresh families here."
        : missing
          ? "That family is unavailable. Choose another family."
          : "";
      picker.disabled = false;
    } catch (error) {
      status.textContent = error.message + " Refresh families to retry.";
    } finally {
      refresh.disabled = false;
    }
  }
  void load();

  return {
    root,
    value() {
      if (picker.disabled)
        throw Error(
          "Wait for the Workshop families to load or refresh families.",
        );
      if (!selected) throw Error("Choose a Workshop family.");
      validateFamilyValues(definitions, values);
      return {
        familyId: selected.id,
        expectedFamilyRevision: selected.revision,
        manufacturer: manufacturer.value.trim(),
        mpn: mpn.value.trim(),
        fieldValues: { ...values },
      };
    },
  };
}
