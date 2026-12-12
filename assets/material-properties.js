import { materials } from "./material-properties-data.js";

const mechanicalFields = [
  ["yield", "Tensile yield strength (0.2%)", "MPa", "ksi", 1 / 6.894757, 1],
  ["tensile", "Ultimate tensile strength", "MPa", "ksi", 1 / 6.894757, 1],
  ["hardnessC", "Rockwell C hardness", "HRC"],
  ["hardnessCRange", "Rockwell C hardness", ""],
  ["hardnessB", "Rockwell B hardness", "HRB"],
  ["hardnessHB", "Brinell hardness", "HB"],
  ["elongation", "Elongation", "%"],
  ["reduction", "Reduction of area", "%"],
  [
    "compressiveYield",
    "Compressive yield (0.2%)",
    "MPa",
    "ksi",
    1 / 6.894757,
    1,
  ],
];
const physicalFields = [
  ["density", "Density", "g/cm³", "lb/in³", 0.036127292, 4],
  ["modulus", "Elastic modulus", "GPa", "Msi", 0.145037738, 2],
  ["shearModulus", "Shear modulus", "GPa", "Msi", 0.145037738, 2],
  [
    "conductivity",
    "Thermal conductivity",
    "W/(m·K)",
    "BTU/(h·ft·°F)",
    0.5777893,
    2,
  ],
  ["expansion", "Mean thermal expansion", "µm/(m·°C)", "µin/(in·°F)", 5 / 9, 2],
  ["specificHeat", "Specific heat", "J/(kg·K)", "BTU/(lb·°F)", 1 / 4186.8, 4],
];
const format = (n, places = 2) =>
  n.toLocaleString("en-US", { maximumFractionDigits: places });

function make(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function fieldRow(tag, label, value) {
  const row = make("div", undefined, "material-property-row");
  const caption = make(tag === "dt" ? "dt" : "label", label);
  const body = make(tag === "dt" ? "dd" : "div");
  if (tag !== "dt") caption.htmlFor = value.id;
  body.append(value);
  row.append(caption, body);
  return row;
}

function section(title, contents) {
  const card = make("section", undefined, "material-property-panel");
  card.append(make("h3", title), contents);
  return card;
}

function addOptions(select, labels) {
  select.replaceChildren(
    ...labels.map((label, index) => new Option(label, String(index))),
  );
}

function properties(list, fields, values, metric) {
  list.replaceChildren(
    ...fields.flatMap(([key, label, si, us, factor = 1, places = 2]) => {
      const value = values[key];
      if (value === undefined) return [];
      const display =
        typeof value === "string"
          ? value
          : [
              format(metric ? value : value * factor, metric ? 2 : places),
              metric ? si : (us ?? si),
            ]
              .filter(Boolean)
              .join(" ");
      return [fieldRow("dt", label, display)];
    }),
  );
}

export function renderMaterialProperties(mount) {
  const material = make("select", undefined, "ui-control"),
    condition = make("select", undefined, "ui-control"),
    units = make("select", undefined, "ui-control"),
    volume = make("input", undefined, "ui-control"),
    mass = make("output"),
    mechanical = make("dl"),
    physical = make("dl"),
    heat = make("dl"),
    basis = make("p", undefined, "muted"),
    physicalBasis = make("p", undefined, "muted"),
    source = make("p", undefined, "muted");
  material.id = "material-grade";
  condition.id = "material-condition";
  units.id = "material-units";
  volume.id = "material-volume";
  volume.inputMode = "decimal";
  volume.type = "number";
  volume.min = "0";
  volume.step = "any";
  mass.setAttribute("aria-live", "polite");
  addOptions(
    material,
    materials.map((grade) => grade.name),
  );
  addOptions(units, ["US customary", "Metric"]);
  const settings = make("div");
  settings.append(
    fieldRow("label", "Material", material),
    fieldRow("label", "Condition", condition),
    fieldRow("label", "Units", units),
  );
  const designation = make("p", undefined, "muted");
  settings.append(designation);
  const mechanics = make("div"),
    physicalRows = make("div"),
    heatRows = make("div"),
    weightRows = make("div");
  mechanics.append(basis, mechanical);
  physicalRows.append(physicalBasis, physical);
  heatRows.append(heat);
  const volumeRow = fieldRow("label", "Part volume (in³)", volume);
  const weightResult = make("dl");
  weightResult.append(fieldRow("dt", "Estimated mass", mass));
  weightRows.append(volumeRow, weightResult);
  const heatPanel = section("Heat treatment", heatRows);
  mount.classList.add("material-properties");
  mount.append(
    section("Material setup", settings),
    section("Mechanical properties", mechanics),
    section("Physical properties", physicalRows),
    section("Mass from volume", weightRows),
    heatPanel,
    source,
  );
  let priorMetric = false;
  const weight = () => {
    const grade = materials[Number(material.value)];
    const metric = units.value === "1";
    const input = volume.valueAsNumber;
    mass.value =
      Number.isFinite(input) && input > 0
        ? format(
            metric
              ? input * grade.physical.density
              : input * grade.physical.density * 0.036127292,
            4,
          ) + (metric ? " g" : " lb")
        : "—";
  };
  const render = () => {
    const grade = materials[Number(material.value)];
    const selected = grade.conditions[Number(condition.value)];
    const metric = units.value === "1";
    if (metric !== priorMetric && Number.isFinite(volume.valueAsNumber)) {
      volume.value = String(
        Number(
          (
            volume.valueAsNumber * (metric ? 16.387064 : 1 / 16.387064)
          ).toPrecision(10),
        ),
      );
    }
    priorMetric = metric;
    volumeRow.querySelector("label").textContent = metric
      ? "Part volume (cm³)"
      : "Part volume (in³)";
    designation.textContent = grade.designation + " · " + grade.family;
    basis.textContent = selected.basis;
    physicalBasis.textContent = grade.physicalBasis;
    properties(mechanical, mechanicalFields, selected.mechanical, metric);
    properties(physical, physicalFields, grade.physical, metric);
    const steps = selected.treatment ?? grade.treatment ?? [];
    heatPanel.hidden = !steps.length;
    heat.replaceChildren(
      ...steps.map(([label, detail]) => fieldRow("dt", label, detail)),
    );
    const link = make("a", grade.sourceName);
    link.href = grade.source;
    source.replaceChildren("Source ", link);
    if (grade.heatSource && steps.length) {
      const heatLink = make("a", "Heat treatment guide");
      heatLink.href = grade.heatSource;
      source.append(" · ", heatLink);
    }
    weight();
  };
  const chooseGrade = () => {
    addOptions(
      condition,
      materials[Number(material.value)].conditions.map((entry) => entry.name),
    );
    render();
  };
  material.addEventListener("change", chooseGrade);
  condition.addEventListener("change", render);
  units.addEventListener("change", render);
  volume.addEventListener("input", weight);
  chooseGrade();
}
