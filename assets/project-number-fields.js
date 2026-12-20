import { checkbox, field, node } from "./workshop-ui.js";
import { fieldHelp } from "./project-item-fields.js";
import { allocatePartNumber } from "./project-item-model.js";

// The displayed numbers are previews. The server allocates from current
// reservations when saving, so a concurrent allocation cannot be duplicated.
export function projectNumberFields(
  ctx,
  { assembly = false, parentId = null, initial = {} } = {},
) {
  const root = node("div");
  let assignNumber = initial.assignNumber !== false,
    series = initial.numberSeries || "project",
    manual = initial.part_number || "";
  const seriesRow = field(
      "Number series",
      series,
      (value) => (series = value),
      {
        options: [],
      },
    ),
    select = seriesRow.querySelector("select"),
    manualRow = field("Part number", manual, (value) => (manual = value)),
    automatic = checkbox("Auto assign part number", assignNumber, (checked) => {
      assignNumber = checked;
      sync();
    });
  manualRow.querySelector("input").maxLength = 80;
  fieldHelp(
    automatic,
    "Auto assign part number",
    assembly
      ? "Choose Main assembly at the project root to use the reserved zero number. Uncheck to enter a number manually."
      : "Choose General numbering for an IT number independent of the project. Uncheck to enter a number manually.",
  );
  root.append(automatic, seriesRow, manualRow);

  function preview(value) {
    const state = ctx.client.state;
    return allocatePartNumber(
      state.project,
      (state.part_numbers || state.items).map((row) => row.part_number),
      assembly,
      value === "project" ? undefined : value,
    );
  }
  function sync() {
    manualRow.hidden = assignNumber;
    seriesRow.hidden = !assignNumber;
    if (parentId && series === "main") series = "project";
    select.replaceChildren();
    function option(value, label) {
      const entry = new Option(label, value);
      try {
        entry.textContent += " · " + preview(value);
      } catch {
        entry.textContent += " · Unavailable";
        entry.disabled = true;
      }
      select.append(entry);
    }
    option("project", "Project numbering");
    if (!assembly) option("general", "General numbering");
    else if (!parentId) option("main", "Main assembly");
    select.value = series;
    select.disabled = select.options.length === 1;
  }
  sync();
  function choice() {
    return {
      assignNumber,
      ...(assignNumber && series !== "project" && { numberSeries: series }),
    };
  }
  return {
    root,
    refresh(parent = parentId) {
      parentId = parent;
      sync();
    },
    choice,
    draft() {
      return {
        ...choice(),
        ...(!assignNumber && { part_number: manual.trim() }),
      };
    },
    number: () => (assignNumber ? preview(series) : manual.trim()),
  };
}
