import { createReferenceTable } from "./reference-table.js";

const source = "https://www.metalsupermarkets.com/sheet-metal-gauge-chart/";
const headings = [
  "Gauge",
  "Mild steel",
  "Aluminum",
  "Stainless steel",
  "Galvanized steel",
  "Brass",
  "Copper",
];

// Nominal inch values from Metal Supermarkets, in the column order above.
// Null means the source does not list that gauge for this material.
const gauges = [
  [7, 0.1793, 0.1443, null, null, 0.1443, 0.18],
  [8, 0.1644, 0.1285, 0.17187, 0.1681, 0.1285, 0.165],
  [9, 0.1495, 0.1144, 0.15625, 0.1532, 0.1144, 0.148],
  [10, 0.1345, 0.1019, 0.14062, 0.1382, 0.1019, 0.134],
  [11, 0.1196, 0.09074, 0.125, 0.1233, 0.09074, 0.12],
  [12, 0.1046, 0.08081, 0.10937, 0.1084, 0.08081, 0.109],
  [14, 0.0747, 0.06408, 0.07812, 0.0785, 0.06408, 0.083],
  [16, 0.0598, 0.05082, 0.0625, 0.0635, 0.05082, 0.065],
  [18, 0.0478, 0.0403, 0.05, 0.0516, 0.0403, 0.049],
  [20, 0.0359, 0.03196, 0.0375, 0.0396, 0.03196, 0.035],
  [22, 0.0299, 0.02535, 0.03125, 0.0336, 0.02535, 0.028],
  [24, 0.0239, 0.0201, 0.025, 0.0276, 0.0201, 0.022],
  [26, 0.0179, 0.01594, 0.01875, 0.0217, 0.01594, 0.018],
  [28, 0.0149, 0.01264, 0.01562, 0.0187, 0.01264, 0.014],
  [30, null, 0.01003, 0.0125, 0.0157, 0.01003, 0.012],
];

export function renderSheetMetal(mount) {
  mount.classList.add("sheet-metal-reference");
  const controls = document.createElement("label");
  controls.className = "ui-toolbar-field";
  controls.textContent = "Thickness units";
  const units = document.createElement("select");
  units.className = "ui-control";
  units.add(new Option("Inches", "in"));
  units.add(new Option("Millimeters", "mm"));
  controls.append(units);

  const table = document.createElement("div");
  const note = document.createElement("p");
  note.className = "calculator-note";
  note.textContent =
    "Nominal thickness. Actual sheet thickness varies with mill tolerances. A dash marks a gauge the source does not list.";
  const link = document.createElement("a");
  link.href = source;
  link.textContent = "Metal Supermarkets gauge chart";
  const citation = document.createElement("p");
  citation.className = "calculator-note";
  citation.append(link);
  mount.append(controls, table, note, citation);

  const { chart } = createReferenceTable(mount);
  const render = () => {
    const metric = units.value === "mm";
    const rows = gauges.map(([gauge, ...thicknesses]) => [
      String(gauge),
      ...thicknesses.map((inches) => {
        if (inches === null) return null;
        return metric
          ? (inches * 25.4).toFixed(3)
          : inches.toFixed(5).replace(/0$/, "");
      }),
    ]);
    table.replaceChildren(
      chart(
        "Sheet metal gauge thickness (" + units.value + ")",
        headings,
        rows,
      ),
    );
  };
  units.addEventListener("change", render);
  render();
}
