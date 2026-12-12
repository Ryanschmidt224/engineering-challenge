import { pilotEstimate, roundDepth, threadPercent } from "./tap-depth.js";

function text(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}
export function depthCell(tapCellHelp, row, depth, tip) {
  const value = roundDepth(row, depth);
  return value === "\u2014" ? value : [tapCellHelp(value, tip)];
}
function drillTipRange(row, values) {
  return (
    [
      ...new Set(
        (values?.tipDepths ?? []).map((depth) => roundDepth(row, depth)),
      ),
    ].join("–") || "—"
  );
}
export function blindDepthCells(
  row,
  { values, pilot, tap, forming, tapCellHelp },
) {
  if (!values) return ["—", "—", "—", "—", "—"];
  const range = drillTipRange(row, values);
  const tip =
    range !== "—"
      ? [
          tapCellHelp(
            range,
            pilot.stock === void 0
              ? "Drill-tip depth range for the OSG pilot range and the selected point angle."
              : "Drill-tip depth for the stock pilot and the selected point angle.",
          ),
        ]
      : "\u2014";
  const needsReach = values.tapTravel > tap.threadLength;
  const travel = depthCell(
    tapCellHelp,
    row,
    values.tapTravel,
    "Full thread depth + axial lead + " +
      (forming ? "1.5 pitches" : "1 pitch") +
      ". Include any protruding center length. Catalog threaded length: " +
      tap.threadLength +
      " " +
      row.unit +
      ".",
  );
  if (needsReach && Array.isArray(travel)) {
    const reach = text("span", " \u2020");
    reach.title = "Check usable reach for this tap";
    reach.setAttribute("aria-label", "Check usable reach for this tap");
    travel.push(reach);
  }
  return [
    depthCell(
      tapCellHelp,
      row,
      values.fullDiameter,
      "Full thread depth + axial lead + one major diameter of shop allowance, measured at full drill diameter.",
    ),
    tip,
    travel,
    depthCell(
      tapCellHelp,
      row,
      values.fullThread,
      "Requested full thread depth.",
    ),
    depthCell(
      tapCellHelp,
      row,
      values.excess,
      "Full-diameter drill depth minus full thread depth.",
    ),
  ];
}
export function catalogDiameter(value, row, places) {
  if (value === null || value === void 0) return "\u2014";
  return Number(value).toFixed(places ?? (row.unit === "in" ? 4 : 3));
}
export const tapDepthColumns = [
  {
    label: "Drill depth",
    chartOnly: true,
    tip: "Full thread depth + 1 \xD7 major diameter + axial tap lead. This is the depth at full pilot diameter. The drill point is included in the next column.",
  },
  {
    label: "Drill to tip",
    chartOnly: true,
    tip: "Full-diameter drill depth plus the drill point. The range uses the listed OSG pilot diameters.",
  },
  {
    label: "Calc. tap travel",
    detailLabel: "Required Tap Depth",
    tip: "Full thread depth + axial lead + margin (one pitch for cutting, 1.5 for forming). \u2020 marks travel beyond the catalog threaded length. Check usable reach.",
  },
  {
    label: "Full thread depth",
    tip: "Defaults to two times the thread\u2019s major diameter. A custom depth can be entered above.",
  },
  {
    label: "Drill excess",
    chartOnly: true,
    tip: "Drill depth minus full thread depth. This excludes the drill point.",
  },
];
export const tapTravelColumn = {
  label: "Tap tip travel",
  tip: "Part thickness + axial tap lead, measured from the entry face.",
};

export function attachTapSetupHelp(
  mount,
  attachTooltip,
  selectedTap,
  forming,
  familyNote,
) {
  const byId = (id) => mount.querySelector("#" + id);
  function attach(id, sketchId, description) {
    attachTooltip(byId(id), () => {
      const content = document.createElement("div");
      const source = byId(sketchId);
      const sketch = (source.content?.firstElementChild ?? source).cloneNode(
        true,
      );
      sketch.removeAttribute("id");
      sketch.removeAttribute("hidden");
      content.className = "tap-tooltip-sketch";
      content.append(sketch, text("p", description()));
      return content;
    });
  }
  attach("tap-lead-help", "tap-lead-sketch", () => {
    const catalog = selectedTap();
    const chosen = Number(byId("tap-lead").value);
    const comparison =
      catalog && chosen !== catalog.lead
        ? " Catalog chamfer: " +
          catalog.lead +
          "P. This estimate uses " +
          chosen +
          "P."
        : "";
    return (
      "P is one thread pitch. These are calculator presets. Check the actual tap’s chamfer." +
      " " +
      familyNote() +
      comparison
    );
  });
  attach(
    "tap-angle-help",
    "tap-blind-drill-sketch",
    () =>
      "Use the preset that matches the included angle on your drill. The 118° point extends farther below the full-diameter bore than 135° for the same pilot diameter.",
  );
  attach(
    "tap-travel-help",
    "tap-blind-travel-sketch",
    () =>
      "Entry face to tap tip. Adds the axial lead and " +
      (forming() ? "1.5 pitches (OSG form-tap margin)" : "one pitch") +
      " to the requested full thread depth. Check usable tap reach and bottom clearance. Include any protruding center.",
  );
  attach(
    "tap-through-help",
    "tap-through-travel-sketch",
    () =>
      "Tap travel equals the part thickness plus the axial lead. Check clearance beyond the exit face.",
  );
}
export function renderMaterialDiameters(mount, row, roll) {
  const byId = (id) => mount.querySelector("#" + id);
  const [upperDrillEdge, lowerDrillEdge] = roll ? [42, 94] : [58, 78];
  byId("thread-drill-section").setAttribute(
    "d",
    `M19 20H130V${upperDrillEdge}H19ZM19 ${lowerDrillEdge}H130V112H19Z`,
  );
  byId("thread-drill-guides").setAttribute(
    "d",
    `M130 ${upperDrillEdge}H144M130 ${lowerDrillEdge}H144`,
  );
  byId("thread-drill-arrow").setAttribute(
    "d",
    `M142 ${upperDrillEdge}V${lowerDrillEdge}`,
  );
  const diameterRows = [
    ["plastic", "Plastic"],
    ["aluminum", "Aluminum"],
    ["stainless", "Stainless steel"],
  ].flatMap(([key, label]) => {
    const drill = pilotEstimate(row, roll, key);
    if (drill === null) return [];
    const tr = document.createElement("tr");
    const material = text("th", label);
    material.scope = "row";
    tr.append(material);
    const percent = text("span", threadPercent[key] + "% thread");
    percent.className = "material-percent";
    material.append(percent);
    // The cut pilot gives the minor diameter target for either tap type.
    const minor = pilotEstimate(row, false, key);
    tr.append(
      text("td", catalogDiameter(drill, row) + " " + row.unit),
      text("td", catalogDiameter(minor, row) + " " + row.unit),
    );
    return [tr];
  });
  byId("material-diameter-rows").replaceChildren(...diameterRows);
  byId("material-diameter-note").textContent = roll
    ? "Roll tap estimates apply to suitable ductile grades. Verify the finished minor diameter after forming."
    : "Calculated targets use the material presets. Check the catalog drill range and required thread class.";
}
