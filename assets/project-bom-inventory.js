import { getInventory, stockForDisplay } from "./inventory-client.js";
import { node } from "./workshop-ui.js";

export const stockColumns = [
  "On hand",
  "Reserved",
  "Available",
  "On order",
  "In production",
  "Shortage",
];

export function inventoryLink(projectId, row) {
  const link = node("a", "Inventory"),
    params = new URLSearchParams({
      project: projectId,
      item: row.item.id,
      unit: row.unit,
    });
  if (row.productId) params.set("product", row.productId);
  link.href = "/inventory.html?" + params;
  link.title = "Inventory for " + row.item.part_number + " (" + row.unit + ")";
  return link;
}

// The same physical stock can appear on more than one BOM row. No display
// calculation reserves stock or deducts it from a later row.
export function stockQuantities(
  required,
  { onHand = 0, reserved = 0, inProduction = 0, onOrder = 0 } = {},
) {
  // Stock uses four decimal places. Preserve finer BOM quantities while
  // avoiding a false shortage from e.g. 0.1 + 0.2 units of demand.
  const scale = 10000,
    demand = required * scale,
    whole = Math.round(demand),
    free = Math.round(onHand * scale) - Math.round(reserved * scale),
    available =
      free + Math.round(onOrder * scale) + Math.round(inProduction * scale),
    shortage =
      Number.isSafeInteger(whole) &&
      Math.abs(demand - whole) <= Number.EPSILON * demand * 4
        ? (whole - available) / scale
        : required - available / scale;
  return {
    "On hand": onHand,
    Reserved: reserved,
    Available: free / scale,
    "In production": inProduction,
    "On order": onOrder,
    Shortage: Math.max(0, shortage),
  };
}

// Keep one snapshot per open BOM. Updating just the stock cells preserves
// scroll, column resizing, expanded locations and photo loading.
export function bomInventory(projectId, { purchasing, production }) {
  const note = node("div", "", "project-bom-stock"),
    status = node("span", "", "muted"),
    refresh = window.BSUI.button("Refresh", load, {
      small: true,
      variant: "quiet",
    }),
    visible = new Map();
  status.setAttribute("role", "status");
  const plan = node("a", "Plan supply across projects");
  plan.href = "/inventory.html#planning";
  note.append(status, plan, refresh);
  let columns = [],
    lookup = null,
    loading = false,
    failed = false;

  function fill(row, cells) {
    const item = lookup?.(row);
    const values =
      lookup &&
      stockQuantities(row.quantity, {
        ...item,
        ...(!purchasing && { onOrder: 0 }),
        ...(!production && { inProduction: 0 }),
      });
    for (const [label, cell] of Object.entries(cells)) {
      const value = values?.[label];
      const text = String(value ?? (failed ? "—" : "…"));
      cell.textContent = text;
      cell.toggleAttribute("data-short", label === "Shortage" && value > 0);
      if (cell.tagName === "A") {
        cell.title =
          "Inventory for " +
          row.item.part_number +
          " (" +
          row.unit +
          ")" +
          (lookup && !item ? " · No matching stock record" : "");
        cell.setAttribute("aria-label", label + " " + text + ", " + cell.title);
      }
    }
  }
  function update() {
    status.textContent = failed
      ? "Inventory unavailable. Try again."
      : !lookup
        ? "Loading inventory…"
        : (columns.includes("Shortage")
            ? "Row shortage subtracts available stock" +
              (purchasing && production
                ? ", orders and production"
                : purchasing
                  ? " and orders"
                  : production
                    ? " and production"
                    : "") +
              ". "
            : "Stock is shown per row and unit. ") +
          "Viewing this BOM does not reserve stock.";
    refresh.textContent = failed ? "Retry" : "Refresh";
    refresh.setAttribute("aria-label", refresh.textContent + " inventory");
    refresh.disabled = loading;
    for (const [row, cells] of visible) fill(row, cells);
  }
  async function load() {
    lookup = null;
    loading = true;
    failed = false;
    update();
    try {
      const state = await getInventory();
      const matches = new Map();
      lookup = (row) => {
        if (!matches.has(row))
          matches.set(
            row,
            stockForDisplay(state, {
              projectId,
              itemId: row.item.id,
              productId: row.productId,
              unit: row.unit,
            }),
          );
        return matches.get(row);
      };
    } catch {
      failed = true;
    }
    loading = false;
    update();
  }
  function configure(labels, rows) {
    columns = labels.filter((label) => stockColumns.includes(label));
    visible.clear();
    note.hidden = !columns.length || !rows.some((row) => row.material);
    if (note.hidden) return;
    if (!lookup && !failed && !loading) void load();
    else update();
  }
  function cells(row) {
    if (!columns.length || !row.material) return;
    const cells = Object.fromEntries(
      columns.map((label, index) => [
        label,
        index === 0 ? inventoryLink(projectId, row) : node("span"),
      ]),
    );
    visible.set(row, cells);
    fill(row, cells);
    return cells;
  }
  return { note, configure, cells };
}
