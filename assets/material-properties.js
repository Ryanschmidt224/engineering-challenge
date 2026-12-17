import { materials as steels } from "./material-properties-data.js";
import { plastics } from "./plastic-properties-data.js";

const materials = [...steels, ...plastics];

const mechanicalFields = [
  ["plasticYield", "Tensile yield strength", "MPa", "ksi", 1 / 6.894757, 1],
  ["strength", "Tensile strength", "MPa", "ksi", 1 / 6.894757, 1],
  ["rockwell", "Rockwell hardness", ""],
  ["breakStrain", "Elongation at break", "%"],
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
  ["tensileModulus", "Tensile modulus", "GPa", "Msi", 0.145037738, 3],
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

function renderBonding(rows, bond, metric) {
  rows.replaceChildren();
  if (!bond) return;
  const product = make("a", bond.product);
  product.href = bond.sheet;
  const adhesive = make("span");
  adhesive.append(product, " · " + bond.type);
  const local = (detail) =>
    Array.isArray(detail) ? detail[metric ? 1 : 0] : detail;
  const add = (label, detail) =>
    rows.append(fieldRow("dt", label, local(detail)));
  add("Adhesive", adhesive);
  if (bond.caution) add("Check", bond.caution);
  add("Prep", bond.prep);
  add("Primer", bond.primer);
  if (bond.mix) {
    const length = local(bond.discard);
    add(
      "Mix",
      "Purge both outlets. Fit a new " +
        bond.mix +
        " mixer. Discard the first " +
        length +
        " of mixed adhesive.",
    );
  }
  add("Join", bond.apply);
  add("Hold", bond.hold);
  add("Cure", bond.time);
}

function renderPipe(rows, pipe) {
  rows.replaceChildren();
  if (!pipe) return;
  const primer = make("a", pipe.primer);
  primer.href = pipe.product;
  const guide = make("a", "Oatey pipe instructions");
  guide.href = pipe.guide;
  const steps = make("dl", undefined, "material-bonding");
  steps.append(
    fieldRow("dt", "Primer", primer),
    ...pipe.steps.map(([label, text]) => fieldRow("dt", label, text)),
  );
  rows.append(steps, make("p", pipe.exception, "muted"), guide);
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
  for (const [label, grades] of [
    ["Steels", steels],
    ["Plastics", plastics],
  ]) {
    const group = make("optgroup");
    group.label = label;
    for (const grade of grades)
      group.append(new Option(grade.name, String(materials.indexOf(grade))));
    material.append(group);
  }
  addOptions(units, ["US customary", "Metric"]);
  const settings = make("div");
  const conditionRow = fieldRow("label", "Condition", condition);
  settings.append(
    fieldRow("label", "Material", material),
    conditionRow,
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
  const bondRows = make("dl", undefined, "material-bonding");
  const bonding = make("div");
  bonding.append(
    bondRows,
    make(
      "p",
      "Ventilate. Keep sparks and flames away. Wear goggles and gloves per the safety data sheet.",
      "muted",
    ),
  );
  const bondPanel = section("Bonding", bonding);
  const pipeRows = make("div");
  const pipePanel = section("PVC pipe and fittings", pipeRows);
  mount.classList.add("material-properties");
  mount.append(
    section("Material setup", settings),
    bondPanel,
    pipePanel,
    section("Mechanical properties", mechanics),
    section("Physical properties", physicalRows),
    section("Mass from volume", weightRows),
    heatPanel,
    source,
  );
  let priorMetric = false;

  const physicalData = () => {
    const grade = materials[Number(material.value)];
    return grade.conditions[Number(condition.value)].physical ?? grade.physical;
  };
  const weight = () => {
    const metric = units.value === "1";
    const input = volume.valueAsNumber;
    const { density } = physicalData();
    mass.value =
      Number.isFinite(input) && input > 0
        ? format(metric ? input * density : input * density * 0.036127292, 4) +
          (metric ? " g" : " lb")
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
    basis.textContent = selected.basis ?? "Typical values at room temperature.";
    physicalBasis.textContent =
      selected.physicalBasis ?? grade.physicalBasis ?? "";
    physicalBasis.hidden = !physicalBasis.textContent;

    properties(mechanical, mechanicalFields, selected.mechanical, metric);
    properties(physical, physicalFields, physicalData(), metric);
    bondPanel.hidden = !grade.bond;
    if (grade.bond)
      bondPanel.querySelector("h3").textContent =
        grade.bond.title ?? "Bonding " + grade.designation + " to itself";
    renderBonding(bondRows, grade.bond, metric);
    pipePanel.hidden = !grade.pipe;
    renderPipe(pipeRows, grade.pipe);
    const steps = selected.treatment ?? grade.treatment ?? [];
    heatPanel.hidden = !steps.length;
    heat.replaceChildren(
      ...steps.map(([label, detail]) => fieldRow("dt", label, detail)),
    );
    const link = make("a", grade.sourceName);
    link.href = grade.source;
    source.replaceChildren("Source ", link);
    if (grade.bond) {
      const guide = make("a", "Bonding guide");
      guide.href = grade.bond.guide;
      source.append(" · ", guide);
    }
    const heatSource = selected.heatSource ?? grade.heatSource;
    if (heatSource && steps.length) {
      const heatLink = make("a", "Heat treatment guide");
      heatLink.href = heatSource;
      source.append(" · ", heatLink);
    }
    weight();
  };
  const chooseGrade = () => {
    const grade = materials[Number(material.value)];
    conditionRow.hidden = grade.conditions.length === 1 && !!grade.bond;
    conditionRow.querySelector("label").textContent = grade.bond
      ? "Grade"
      : "Condition";
    addOptions(
      condition,
      grade.conditions.map((entry) => entry.name),
    );
    render();
  };
  material.addEventListener("change", chooseGrade);
  condition.addEventListener("change", render);
  units.addEventListener("change", render);
  volume.addEventListener("input", weight);
  chooseGrade();
}
