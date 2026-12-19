import { partLabel } from "./project-presentation.js";
import { listCard, node } from "./workshop-ui.js";

// All active rows follow tree order, including older placements marked hidden.
// They include the descendants of collapsed assemblies, each in its own place.
function searchEntries(tree, rows) {
  return Array.from(rows.keys(), (id) => {
    const occurrence = tree.placements.get(id),
      item = tree.definitions.get(occurrence.item_id),
      label = partLabel(item),
      specific =
        item.short_name && item.short_name !== item.name ? item.name : "";
    return {
      occurrence,
      label,
      specific,
      number: (item.part_number || "").toLowerCase(),
      text: [item.part_number, item.short_name, item.name]
        .join(" ")
        .toLowerCase(),
    };
  });
}

const pageSize = 32;

export function projectTreeSearch(tree, rows, reveal) {
  const element = node("div", "", "project-tree-search"),
    input = node("input", "", "ui-control"),
    results = node("div", "", "project-tree-results"),
    status = node("div");
  results.id = "part-results-" + crypto.randomUUID();
  results.hidden = true;
  results.setAttribute("role", "listbox");
  results.setAttribute("aria-label", "Matching parts");
  status.setAttribute("role", "status");
  input.type = "search";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "Find part number or name…";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-label", "Search feature tree");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", results.id);
  element.append(input, results, status);
  let entries,
    matches = [],
    active = -1;
  function activate(index) {
    results.children[active]?.setAttribute("aria-selected", "false");
    active = index;
    const option = results.children[active];
    if (!option) return input.removeAttribute("aria-activedescendant");
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  }
  function clear() {
    input.value = "";
    matches = [];
    activate(-1);
    results.replaceChildren();
    results.hidden = true;
    input.setAttribute("aria-expanded", "false");
    status.textContent = "";
  }
  function appendPage() {
    const items = document.createDocumentFragment();
    const first = results.childElementCount;
    const end = Math.min(matches.length, first + pageSize);
    for (let index = first; index < end; index++) {
      const { occurrence, label, specific } = matches[index];
      const path = tree
        .path(occurrence)
        .slice(0, -1)
        .map((parent) => partLabel(parent))
        .join(" / ");
      const option = listCard("", () => {
        clear();
        reveal(occurrence);
      });
      option.tabIndex = -1;
      option.id = results.id + "-" + index;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      option.setAttribute("aria-posinset", String(index + 1));
      option.setAttribute("aria-setsize", String(matches.length));
      option.append(node("strong", label));
      if (specific) option.append(node("span", specific));
      if (path) option.append(node("small", path));
      items.append(option);
    }
    results.append(items);
  }
  results.addEventListener("scroll", () => {
    if (
      results.childElementCount < matches.length &&
      results.scrollTop + 2 * results.clientHeight >= results.scrollHeight
    )
      appendPage();
  });
  function render() {
    const query = input.value.trim().toLowerCase();
    if (!query) return clear();
    entries ??= searchEntries(tree, rows);
    const rank = ({ number }) =>
      number === query ? 0 : number.startsWith(query) ? 1 : 2;
    const words = query.split(/\s+/);
    matches = entries
      .filter(({ text }) => words.every((word) => text.includes(word)))
      .sort((a, b) => rank(a) - rank(b));
    results.replaceChildren();
    appendPage();
    results.hidden = !matches.length;
    results.scrollTop = 0;
    input.setAttribute("aria-expanded", String(!results.hidden));
    status.textContent = !matches.length
      ? "No matching parts."
      : matches.length > pageSize
        ? matches.length + " matches"
        : "";
    activate(matches.length ? 0 : -1);
  }
  input.addEventListener("input", render);
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || !input.value) return;
    const count = results.childElementCount;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      clear();
    } else if (count && event.key === "Enter") {
      event.preventDefault();
      results.children[active].click();
    } else if (count && ["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = Math.max(0, Math.min(matches.length - 1, active + delta));
      if (next >= count) appendPage();
      activate(next);
    }
  });
  return { element, clear };
}
