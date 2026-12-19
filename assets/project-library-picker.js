import { editable, parentPicker } from "./project-editors.js";
import { itemNameKey } from "./project-identity.js";
import { partLabel } from "./project-presentation.js";
import {
  libraryItemSummary,
  libraryPlacement,
  placementSummary,
} from "./project-library-choice.js";
import { field, node } from "./workshop-ui.js";

export function libraryPicker(
  ctx,
  { parentId = null, initial = {}, onCancel = null, assembly = false } = {},
) {
  const draft = { parentId, build: { ...initial.build } };
  let selected = null,
    keepUnit = !!draft.build.unit && draft.build.unit !== "pcs";
  const editor = editable(
    ctx,
    "Use existing item",
    "Add placement",
    () => {
      if (!selected) throw Error("Choose an item from the library.");
      return libraryPlacement(selected, draft);
    },
    (data, revision) =>
      ctx.client.write(ctx.projectId, "/library-items", "POST", data, revision),
    { onCancel },
  );
  const searchRow = field("Search all items", "", () => render(), {
      type: "search",
      placeholder: "Part number, name, type or project",
    }),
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
  details.append(
    title,
    note,
    parentPicker(ctx, parentId, (value) => (draft.parentId = value)),
  );
  editor.fields.append(searchRow, pane, details);
  function select(item) {
    selected = item;
    details.hidden = !item;
    details.disabled = !item;
    editor.saveButton.disabled = !item;
    editor.error.textContent = "";
    if (item) {
      title.textContent = partLabel(item, item.name);
      note.textContent = placementSummary(item, ctx.projectId);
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
          row.dataset.libraryItem === item?.itemId &&
            row.dataset.libraryProject === item?.projectId,
        ),
      );
  }
  function render() {
    const terms = itemNameKey(search.value).split(" "),
      items = (ctx.client.state.libraryItems || []).filter(
        (item) => !assembly || item.is_assembly,
      ),
      matches = items.filter((item) => {
        const text = itemNameKey(
          [
            partLabel(item, item.name),
            libraryItemSummary(item),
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
        const row = window.BSUI.button("", () => select(item), {
            variant: "quiet",
            className: "workshop-import-product",
          }),
          label = node("span");
        row.dataset.libraryItem = item.itemId;
        row.dataset.libraryProject = item.projectId;
        row.setAttribute("aria-pressed", String(item === selected));
        label.append(
          node("strong", partLabel(item, item.name)),
          node("small", libraryItemSummary(item)),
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
