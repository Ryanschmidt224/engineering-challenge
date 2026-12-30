import { createBulkOwners } from "./bulk-owners.js";
import {
  attachItemContext,
  canAssignOwner,
  ownerControl,
  ownerPart,
} from "./item-owners.js";
import { itemNameKey } from "./project-identity.js";
import { node } from "./workshop-ui.js";

// One selection represents a part definition. The same part can be running
// on several orders or fall below its reorder point in multiple stock units.
export function shopSelection(toolbar, context, ...normal) {
  const { state } = context;
  if (!context.can("setManufacturingOwners")) return () => {};
  const region = toolbar.closest(".shop-page");
  const filters = node("div", "", "shop-part-filters");
  const search = node("input", "", "ui-control");
  search.type = "search";
  search.placeholder = "Part number or name";
  search.setAttribute("aria-label", "Search parts");
  const owner = node("select", "", "ui-control");
  owner.setAttribute("aria-label", "Current manufacturing owner");
  owner.add(new Option("All owners", ""));
  owner.add(new Option("Unassigned", "unassigned"));
  for (const person of state.team.people)
    owner.add(
      new Option(
        person.name + (person.archived ? " (archived)" : ""),
        person.id,
      ),
    );
  filters.append(search, owner);
  const list = node("div", "", "shop-part-list");
  list.setAttribute("role", "group");
  list.setAttribute("aria-label", "Parts for manufacturing ownership");
  const bulk = createBulkOwners({
    onModeChange() {
      if (!bulk.active) {
        owner.value = "";
        search.value = "";
      }
      render();
    },
    saveManufacturing: (command) => context.save(command),
    onSaving(busy) {
      region.inert = busy;
    },
    onSaved: (message) => context.notify(message),
  });
  toolbar.append(filters, bulk.toggle);
  toolbar.after(bulk.bar, list);
  let parts = [];
  function render() {
    for (const element of normal) element.hidden = bulk.active;
    filters.hidden = list.hidden = !bulk.active;
    const words = itemNameKey(search.value).split(" ").filter(Boolean);
    const visible = parts.filter(
      (part) =>
        (!owner.value || owner.value === (part.mfg?.id || "unassigned")) &&
        words.every((word) => part.search.includes(word)),
    );
    bulk.update(visible, state);
    list.replaceChildren();
    if (!bulk.active) return;
    if (!visible.length) {
      list.append(node("p", "No matching parts.", "shop-empty"));
      return;
    }
    const head = node("div", "", "shop-part-heading");
    head.append(node("span", "Part"), node("span", "Manufacturing owner"));
    list.append(head);
    const owners = { people: state.team.people, bulk };
    for (const item of visible) {
      const row = node("div", "", "shop-part-choice");
      const label = node("label");
      const checkbox = bulk.checkbox(item, ownerPart(item));
      if (!checkbox) continue;
      const title = node("span");
      if (item.part_number && item.part_number !== "—")
        title.append(node("strong", item.part_number), " · ");
      title.append(item.name);
      label.append(checkbox, title);
      row.append(label, ownerControl(item, owners, "mfg"));
      list.append(row);
    }
  }
  search.oninput = owner.onchange = render;
  return (items) => {
    const unique = new Map();
    for (const item of items) {
      if (
        !canAssignOwner(item) ||
        (item.is_assembly != null &&
          !context.can("setManufacturingOwners", {
            job: { assembly: item.is_assembly },
          }))
      )
        continue;
      const key = item.partId || "product:" + item.productId;
      const part = unique.get(key);
      const text = itemNameKey(
        [
          item.part_number,
          item.name,
          item.short_name,
          item.manufacturer,
          item.mpn,
        ].join(" "),
      );
      if (part) part.search += " " + text;
      else unique.set(key, { ...item, search: text });
    }
    parts = [...unique.values()];
    attachItemContext(parts, state);
    render();
  };
}
