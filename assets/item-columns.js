import { catalogSizing } from "./catalog-columns.js";

// Keep widths attached to fields, even when the user changes visible columns.
// Pinned widths are independent of the space distributed to automatic columns.
const widths = {
  number: 152,
  name: 193,
  owner: 178,
  mfg: 198,
  type: 126,
  revision: 117,
  material: 165,
  qty: 70,
  available: 107,
  where: 155,
  collections: 198,
  committed: 140,
  producing: 165,
  openOrders: 170,
  bin: 140,
  manufacturer: 165,
  mpn: 160,
};

// At narrower widths give the part name enough space for its thumbnail.
// Lower the automatic defaults only. An explicitly sized column stays put.
const compact = {
  number: 154,
  name: 195,
  owner: 132,
  mfg: 132,
  type: 136,
  revision: 72,
  material: 142,
  qty: 68,
  available: 94,
  where: 146,
};

export function itemSizing(table, prefs, save) {
  return catalogSizing(table, prefs, save, {
    widths,
    fitViewport: true,
    compact: {
      ...compact,
      get revision() {
        return table.dataset.development ? 112 : compact.revision;
      },
      get where() {
        return table.dataset.development ? 164 : compact.where;
      },
    },
    numberKey: "number",
    minWidth(key, i, keys) {
      // Keep the type icon beside Component and the draft badge on one line.
      if (table.dataset.development) {
        if (key === "type") return 128;
        if (key === "revision") return 112;
        if (key === "where") return 164;
      }
      return key === "where" ||
        (!keys.includes("where") && i === keys.length - 1)
        ? 115
        : 68;
    },
    cellWidth(cell, key, pen) {
      const padding =
        key === "where"
          ? 98
          : ["type", "owner", "mfg", "number"].includes(key)
            ? 64
            : 32;
      const label =
        cell.querySelector("select")?.selectedOptions[0]?.textContent ??
        cell.querySelector("summary")?.textContent ??
        cell.textContent;
      return pen.measureText(label).width + padding;
    },
  });
}
