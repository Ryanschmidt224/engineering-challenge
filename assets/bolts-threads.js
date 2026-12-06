import {
  rows,
  tapProducts,
  tapSources,
  nptProducts,
  styles,
  inchCounterbore,
  metricCounterbore,
  drillInches,
  headDimensions,
} from "./bolts-threads-data.js";
import {
  renderScrewDrawing,
  drawCountersink,
} from "./bolt-reference-drawings.js";
import { referenceMarkup } from "./bolts-threads-template.js";
import { createReferenceTable } from "./reference-table.js";
import { blindDepths, pilotEstimate, roundDepth } from "./tap-depth.js";
export const referenceHash = "#bolts-threads";

export function renderBoltsThreads(mount) {
  mount.classList.add("bolt-reference");
  mount.innerHTML = referenceMarkup;
  const byId = (id) => mount.querySelector("#" + id);
  const format = (n, d = 3) => Number(n).toFixed(d);
  const normalized = (value) =>
    value
      .toLowerCase()
      .replace(/[\s#"]/g, "")
      .replace(/[×x–−]/g, "-");
  function text(tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  }
  function setPressed(selector, key, value) {
    for (const button of mount.querySelectorAll(selector))
      button.setAttribute(
        "aria-pressed",
        String(button.dataset[key] === value),
      );
  }
  const baseHash = referenceHash + "/";
  const detailHash = (mode, row, style = screwStyle) =>
    baseHash +
    [
      mode,
      encodeURIComponent(row.name),
      style,
      mode === "taps" ? tapChart : null,
    ]
      .filter((value) => value !== null)
      .join("/");
  const listHash = () =>
    baseHash +
    [
      view,
      view === "screws" ? screwStyle : view === "taps" ? tapChart : holeType,
    ].join("/");
  const queries = { screws: "", taps: "", clearance: "" };

  let view = "screws",
    unitFilter = "all",
    holeType = "plain",
    tapChart = "sft",
    screwStyle = "SHCS",
    chosen = null;
  function majorDiameter(row) {
    return row.unit === "in"
      ? format(row.diameter, 4) + " in"
      : row.diameter + " mm";
  }
  function pitch(row) {
    return format(row.unit === "in" ? row.pitch * 25.4 : row.pitch) + " mm";
  }
  function stress(row) {
    return (
      format(
        (Math.PI / 4) *
          (row.diameter - (row.unit === "mm" ? 0.9382 : 0.9743) * row.pitch) **
            2,
        row.unit === "mm" ? 2 : 4,
      ) +
      " " +
      row.unit +
      "²"
    );
  }
  function feed() {
    const speed = byId("rpm").valueAsNumber;
    byId("calculated-feed").textContent =
      Number.isFinite(speed) && speed > 0
        ? format(speed * chosen.pitch, 2) + " " + chosen.unit + "/min"
        : "Enter a positive RPM.";
  }
  const { hideDimensionTooltip, tapCellHelp, setFacts, chart } =
    createReferenceTable(mount);
  function showScrewChartDrawing() {
    renderScrewDrawing(byId("screw-drawing"), screwStyle);
    const style = styles[screwStyle],
      caption = byId("chart-photo-credit");
    byId("chart-photo-title").textContent = style.title;
    byId("chart-photo-note").textContent =
      style.inch + " (inch) · " + style.metric + " (metric)";
    const ref = text("a", "Metric dimensions source");
    ref.href = style.reference;
    caption.replaceChildren("Drawing not to scale. ", ref);
    if (screwStyle !== "SHCS") {
      const inchRef = text("a", "Inch dimensions source");
      inchRef.href =
        screwStyle === "BHCS"
          ? "https://www.fastenal.com/content/product_specifications/BHSCS.SS.02.pdf"
          : "https://www.jandesupply.com/reference-flat-button-socket-dimensions.php";
      caption.append(" · ", inchRef);
    }
  }
  function threadLink(row, style = screwStyle) {
    const link = text("a", row.name);
    link.href =
      view === "clearance"
        ? detailHash("screws", row, style) + "/clearance/" + holeType
        : detailHash(view, row, style);
    return link;
  }
  function sizeLabel(row) {
    return row.unit === "in" ? row.name.split("-")[0] : "M" + row.diameter;
  }
  function flatHeadDiameterLabel(metric) {
    return {
      label: "Head Dia",
      tip: metric
        ? "Maximum head diameter from the DIN 7991 chart."
        : "ASME B18.3 theoretical sharp maximum. It is the diameter of an exact 82° countersink that seats the largest permitted head flush.",
    };
  }
  function screwCharts(filtered) {
    const style = styles[screwStyle],
      flat = screwStyle === "FHCS",
      results = [];
    for (const unit of ["in", "mm"]) {
      const sizes = filtered.filter((row) => row.unit === unit);
      if (!sizes.length) continue;
      const metric = unit === "mm",
        places = metric ? 2 : 3;
      const headers = [
        "Thread size",
        "Series",
        "Major Dia",
        flat ? flatHeadDiameterLabel(metric) : "Head Dia (min/max)",
        flat
          ? metric
            ? "Head height (max)"
            : "Head height (ref)"
          : "Head height (min/max)",
      ];
      const display = (min, max) =>
        min === null
          ? format(max, places)
          : format(min, places) + "/" + format(max, places);
      results.push(
        chart(
          style.title +
            " · " +
            (metric ? style.metric : style.inch) +
            " (" +
            unit +
            ")",
          headers,
          sizes.map((row) => {
            const base = [
                threadLink(row),
                row.series,
                format(row.diameter, metric ? 2 : 4),
              ],
              head = headDimensions(row, screwStyle);
            return head
              ? [
                  ...base,
                  display(flat ? null : head.diameterMin, head.diameterMax),
                  display(head.heightMin, head.heightMax),
                ]
              : [...base, "—", "—"];
          }),
        ),
      );
    }
    return results;
  }
  const counterboreDepthLabel = {
    label: "Cbore depth",
    tip: "Maximum SHCS head height from the ASME B18.3 or ISO 4762 reference, plus the specified 0.020 in recess allowance (0.508 mm).",
  };
  function clearanceDrillLabel(drill) {
    if (drill === "—") return drill;
    const [top, bottom] = drill.split("/");
    const decimal = bottom ? Number(top) / Number(bottom) : drillInches[drill];
    return decimal === undefined
      ? drill
      : drill + " (" + format(decimal, 4) + ")";
  }
  const clearanceFits = ["Close", "Normal", "Loose"];
  function clearanceDrills(row) {
    return (row.clearance ?? ["—", "—", "—"]).map((drill) =>
      drill === "—"
        ? drill
        : row.unit === "in"
          ? clearanceDrillLabel(drill)
          : drill + " mm",
    );
  }
  const holes = {
    plain: {
      title: "Clearance holes",
      style: "SHCS",
      columns: [],
      note: "Through-hole drill sizes by fit. A dash marks an unpublished size in the references below.",
    },
    counterbore: {
      title: "Counterbore for SHCS",
      style: "SHCS",
      columns: ["Counterbore Ø", counterboreDepthLabel],
      note: "Cbore depth includes the recess allowance for the screw head. Add washer thickness if used.",
    },
    countersink: {
      title: "Countersink for FHCS",
      style: "FHCS",
      columns: ["Countersink Ø", "Included angle"],
      note: "The FHCS head dimensions give a starting countersink diameter. Check flush seating with the actual screw. A dash marks an unavailable dimension.",
    },
  };
  function holeDimensions(row, type) {
    const metric = row.unit === "mm",
      size = sizeLabel(row);
    if (type === "counterbore") {
      const diameter = metric
        ? metricCounterbore[row.diameter]
        : inchCounterbore[size];
      if (diameter === undefined) return [];
      const maxHeadHeight = metric
        ? row.diameter
        : size === "#12"
          ? 0.216
          : headDimensions(row, "SHCS").heightMax;
      const allowance = metric ? 0.508 : 0.02;
      return [diameter, format(maxHeadHeight + allowance)];
    }
    if (type === "countersink") {
      const head = headDimensions(
        { ...row, series: metric ? "Metric coarse" : row.series },
        "FHCS",
      );
      return head
        ? [format(head.diameterMax, metric ? 2 : 3), metric ? "90°" : "82°"]
        : [];
    }
    return [];
  }
  function holeCharts(filtered) {
    const config = holes[holeType],
      results = [];
    const headers = [
      "Size",
      "Thread sizes",
      ["Through-hole drill", ...clearanceFits],
      ...config.columns,
    ];
    for (const unit of ["in", "mm"]) {
      const groups = new Map();
      for (const row of filtered) {
        if (row.unit !== unit) continue;
        const size = sizeLabel(row);
        if (!groups.has(size)) groups.set(size, []);
        groups.get(size).push(row);
      }
      if (!groups.size) continue;
      results.push(
        chart(
          config.title + " · " + (unit === "in" ? "Inch (in)" : "Metric (mm)"),
          headers,
          [...groups].map(([size, sizes]) => {
            const row = sizes[0],
              dimensions = holeDimensions(row, holeType);
            return [
              size,
              sizes.map((size) => threadLink(size, config.style)),
              ...clearanceDrills(row),
              ...config.columns.map((_, index) => dimensions[index]),
            ];
          }),
        ),
      );
    }
    return results;
  }
  function usesFormPilot() {
    return tapChart === "nrt";
  }
  function tapDepthSettings() {
    const through = tapChart === "pot",
      auto = !through && byId("tap-depth-basis").value === "major";
    const depth = byId(
      through ? "through-thickness" : "full-thread-depth",
    ).valueAsNumber;
    if (!auto && (!Number.isFinite(depth) || depth <= 0)) return null;
    return {
      auto,
      depth,
      point: byId("tap-drill-angle").valueAsNumber,
      unit: byId("tap-depth-unit").value,
    };
  }
  function aboveDepth(row, settings) {
    if (settings.auto) return 2 * row.diameter;
    const conversion =
      settings.unit === row.unit ? 1 : row.unit === "in" ? 1 / 25.4 : 25.4;
    return settings.depth * conversion;
  }
  function targetPilotDiameter(row) {
    return pilotEstimate(row, usesFormPilot(), byId("tap-material").value);
  }
  const stockPilotStorageKey = "buildingschmidt.stockPilotDiameters.v1";
  function readStockPilots() {
    try {
      const saved = JSON.parse(
        localStorage.getItem(stockPilotStorageKey) ?? "{}",
      );
      return new Map(
        Object.entries(saved).filter(
          ([, diameter]) => Number.isFinite(diameter) && diameter > 0,
        ),
      );
    } catch {
      return new Map();
    }
  }
  const stockPilots = readStockPilots();
  const pilotEditor = byId("pilot-editor"),
    pilotEditorValue = byId("pilot-editor-value");
  let editedPilot = null;
  function pilotKey(row) {
    return (usesFormPilot() ? "form:" : "cut:") + row.name;
  }
  function pilotSetup(row, tap) {
    const target = tapChart === "pot" ? null : targetPilotDiameter(row);
    const key = pilotKey(row),
      saved = stockPilots.get(key),
      stock = saved < row.diameter ? saved : undefined;
    const [min, max] = tap.pilot;
    return {
      row,
      key,
      target,
      stock,
      min,
      max,
      reference: "OSG pilot range " + tapPilot(tap, row) + " " + row.unit + ".",
    };
  }
  function outsidePilotRange(value, { min, max }) {
    return value < min || value > max;
  }
  function stockPilotLabel(value, row) {
    const places = String(value).split(".")[1]?.length ?? 0;
    return catalogDiameter(
      value,
      row,
      Math.max(row.unit === "in" ? 4 : 3, places),
    );
  }
  function pilotCell(setup, tap) {
    const { row, key, stock } = setup,
      range = tapPilot(tap, row);
    const value = stock === undefined ? range : stockPilotLabel(stock, row);
    const button = text("button", value);
    button.className = "tap-cell-help";
    button.type = "button";
    button.dataset.pilotKey = key;
    button.setAttribute(
      "aria-label",
      "Edit pilot for " +
        row.name +
        " · " +
        (stock === undefined ? "OSG range " : "Stock ") +
        value +
        " " +
        row.unit,
    );
    button.addEventListener("click", () => openPilotEditor(setup));
    if (stock === undefined) return [button];
    const mark = text(
      "span",
      outsidePilotRange(stock, setup) ? "Stock · outside OSG range" : "Stock",
    );
    mark.className = "pilot-stock-mark";
    return [button, mark];
  }
  function updatePilotEditorWarning() {
    const diameter = pilotEditorValue.valueAsNumber,
      warning = byId("pilot-editor-warning");
    pilotEditorValue.setCustomValidity("");
    warning.hidden =
      !Number.isFinite(diameter) || !outsidePilotRange(diameter, editedPilot);
  }
  function openPilotEditor(setup) {
    hideDimensionTooltip();
    editedPilot = setup;
    const { row, stock, target, reference } = setup;
    byId("pilot-editor-title").textContent = "Stock pilot for " + row.name;
    byId("pilot-editor-label").textContent =
      "Drill diameter (" + row.unit + ")";
    pilotEditorValue.value = stock ?? "";
    pilotEditorValue.placeholder = row.unit === "in" ? "0.209" : "5.00";
    byId("pilot-editor-reference").textContent = [
      target === null
        ? ""
        : "Material estimate " +
          catalogDiameter(target, row) +
          " " +
          row.unit +
          (outsidePilotRange(target, setup) ? " · outside OSG range." : "."),
      reference,
    ]
      .filter(Boolean)
      .join(" ");
    byId("pilot-editor-reset").hidden = stock === undefined;
    byId("pilot-editor-reset").textContent = "Use OSG range";
    updatePilotEditorWarning();
    pilotEditor.showModal();
    pilotEditorValue.select();
  }
  function finishPilotEdit(diameter) {
    const { key } = editedPilot;
    if (diameter === undefined) stockPilots.delete(key);
    else stockPilots.set(key, diameter);
    const note = byId("pilot-storage-note");
    try {
      localStorage.setItem(
        stockPilotStorageKey,
        JSON.stringify(Object.fromEntries(stockPilots)),
      );
      note.textContent = "";
    } catch {
      note.textContent =
        "The browser could only keep this pilot setting for the current session.";
    }
    pilotEditor.close();
    renderList();
    [...mount.querySelectorAll("[data-pilot-key]")]
      .find((button) => button.dataset.pilotKey === key)
      ?.focus();
  }
  pilotEditorValue.addEventListener("input", updatePilotEditorWarning);
  byId("pilot-editor-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = pilotEditorValue.valueAsNumber;
    if (!(value > 0 && value < editedPilot.row.diameter)) {
      pilotEditorValue.setCustomValidity(
        "Enter a diameter greater than zero and less than " +
          majorDiameter(editedPilot.row) +
          ".",
      );
      pilotEditorValue.reportValidity();
      return;
    }
    finishPilotEdit(value);
  });
  byId("pilot-editor-reset").addEventListener("click", () => finishPilotEdit());
  byId("pilot-editor-cancel").addEventListener("click", () =>
    pilotEditor.close(),
  );
  pilotEditor.addEventListener("close", () => {
    if (!pilotEditor.open) editedPilot = null;
  });
  byId("pilot-editor-warning").textContent =
    "This diameter falls outside the catalog range for this tap.";
  function depthCell(row, depth, tip) {
    const value = roundDepth(row, depth);
    return value === "—" ? value : [tapCellHelp(value, tip)];
  }
  function blindHoleDepth(row, settings, pilot, tap, lead) {
    if (!settings) return ["—", "—", "—", "—", "—"];
    const values = blindDepths({
      fullThread: aboveDepth(row, settings),
      majorDiameter: row.diameter,
      pitch: row.pitch,
      lead,
      forming: usesFormPilot(),
      pointAngle: settings.point,
      pilots:
        pilot.stock === undefined ? [pilot.min, pilot.max] : [pilot.stock],
    });
    const depths = values.tipDepths.map((value) => roundDepth(row, value));
    const tip = depths.length
      ? [
          tapCellHelp(
            [...new Set(depths)].join("–"),
            pilot.stock === undefined
              ? "Drill-tip depth range for the OSG pilot range and the selected point angle."
              : "Drill-tip depth for the stock pilot and the selected point angle.",
          ),
        ]
      : "—";
    const needsReach = values.tapTravel > tap.threadLength;
    const travel = depthCell(
      row,
      values.tapTravel,
      "Full thread depth + axial lead + " +
        (usesFormPilot() ? "1.5 pitches" : "1 pitch") +
        ". Include any protruding center length. Catalog threaded length: " +
        tap.threadLength +
        " " +
        row.unit +
        ".",
    );
    if (needsReach && Array.isArray(travel)) {
      const reach = text("span", " †");
      reach.title = "Check usable reach for this tap";
      reach.setAttribute("aria-label", "Check usable reach for this tap");
      travel.push(reach);
    }
    return [
      depthCell(
        row,
        values.fullDiameter,
        "Full thread depth + axial lead + one major diameter of shop allowance, measured at full drill diameter.",
      ),
      tip,
      travel,
      depthCell(row, values.fullThread, "Requested full thread depth."),
      depthCell(
        row,
        values.excess,
        "Full-diameter drill depth minus full thread depth.",
      ),
    ];
  }
  function catalogDiameter(value, row, places) {
    if (value === null || value === undefined) return "—";
    return format(value, places ?? (row.unit === "in" ? 4 : 3));
  }
  function tapPilot(tap, row) {
    const [min, max] = tap.pilot || [];
    if (min === undefined) return "—";
    const pilotDecimal = (value) => {
      const publishedPlaces = String(value).split(".")[1]?.length ?? 0;
      return format(
        value,
        Math.max(row.unit === "in" ? 4 : 2, publishedPlaces),
      );
    };
    return min === max || max === undefined
      ? pilotDecimal(min)
      : pilotDecimal(min) + "–" + pilotDecimal(max);
  }
  const tapDepthColumns = [
    {
      label: "Drill depth",
      tip: "Full thread depth + 1 × major diameter + axial tap lead. This is the depth at full pilot diameter. The drill point is included in the next column.",
    },
    {
      label: "Drill to tip",
      tip: "Full-diameter drill depth plus the drill point. The range uses the listed OSG pilot diameters.",
    },
    {
      label: "Calc. tap travel",
      tip: "Full thread depth + axial lead + margin (one pitch for cutting, 1.5 for forming). † marks travel beyond the catalog threaded length. Check usable reach.",
    },
    {
      label: "Full thread depth",
      tip: "Defaults to two times the thread’s major diameter. A custom depth can be entered above.",
    },
    {
      label: "Drill excess",
      tip: "Drill depth minus full thread depth. This excludes the drill point.",
    },
  ];
  const tapTravelColumn = {
    label: "Tap tip travel",
    tip: "Part thickness + axial tap lead, measured from the entry face.",
  };
  function pipeTapChart(query) {
    if (unitFilter === "mm") return [];
    const sizes = nptProducts.filter(([name, edp]) =>
      normalized(name + " " + edp).includes(query),
    );
    if (!sizes.length) return [];
    return [
      chart(
        "OSG General Purpose NPT · List 108 (in)",
        [
          "Thread size",
          "OSG part no.",
          "Pilot (with reamer)",
          "Pilot (without reamer)",
          "L1 basic",
          "Tap Lc",
        ],
        sizes.map(([name, edp, reamed, straight, decimal, l1, lc]) => [
          name,
          edp,
          reamed,
          straight + " (" + format(decimal, 4) + ")",
          format(l1, 4),
          format(lc, 3),
        ]),
      ),
    ];
  }
  function manufacturerTapCharts(filtered) {
    const results = [],
      settings = tapDepthSettings();
    const through = tapChart === "pot",
      source = tapSources[tapChart];
    const headers = [
      "Thread size",
      "OSG part no.",
      "Limit",
      "Lead (P)",
      "Axial lead",
      "Pilot diameter",
      ...(through ? [tapTravelColumn] : tapDepthColumns),
    ];
    for (const unit of ["in", "mm"]) {
      const matches = filtered.filter(
        (row) => row.unit === unit && tapProducts[tapChart][row.name],
      );
      if (!matches.length) continue;
      results.push(
        chart(
          source.title + " · " + (unit === "in" ? "Inch (in)" : "Metric (mm)"),
          headers,
          matches.map((row) => {
            const tap = tapProducts[tapChart][row.name],
              axialLead = tap.axial ?? tap.lead * row.pitch;
            const shownLead = String(tap.lead);
            const pilot = pilotSetup(row, tap);
            const depths = through
              ? [
                  settings
                    ? depthCell(
                        row,
                        aboveDepth(row, settings) + axialLead,
                        tapTravelColumn.tip,
                      )
                    : "—",
                ]
              : blindHoleDepth(row, settings, pilot, tap, axialLead);
            return [
              threadLink(row),
              tap.edp,
              tap.limit,
              shownLead,
              catalogDiameter(axialLead, row),
              pilotCell(pilot, tap),
              ...depths,
            ];
          }),
        ),
      );
    }
    return results;
  }
  function renderTapControls() {
    const selected = view === "taps";
    const through = tapChart === "pot",
      pipe = tapChart === "npt";
    byId("tap-chart-switch").hidden = !selected;
    byId("tap-depth").hidden = !selected || pipe;
    const pilotNote = byId("pilot-storage-note");
    pilotNote.hidden = !selected || pipe || !pilotNote.textContent;
    for (const id of [
      "tap-material-field",
      "tap-depth-basis-field",
      "tap-angle-field",
      "tap-blind-formula",
      "tap-pilot-reference",
    ]) {
      byId(id).hidden = through;
    }
    const custom = !through && byId("tap-depth-basis").value === "custom";
    byId("tap-custom-depth-field").hidden = !custom;
    byId("through-thickness-field").hidden = !through;
    byId("tap-depth-unit-field").hidden = !(custom || through);
    byId("tap-form-margin").hidden = !usesFormPilot();
    byId("tap-plastic-form-note").hidden = !(
      usesFormPilot() && byId("tap-material").value === "plastic"
    );
    byId("tap-through-note").hidden = !through;
    byId("tap-depth-title").textContent = through
      ? "Through-hole tap travel"
      : "Blind-hole drill depth";
    const source = byId("tap-catalog-source");
    source.hidden = !selected;
    if (selected) source.textContent = tapSources[tapChart].source;
  }
  function renderList() {
    hideDimensionTooltip();
    const search = byId("search"),
      taps = view === "taps";
    const query = normalized(search.value);
    byId("catalog-search-label").textContent = taps
      ? "Find a size or OSG part no."
      : "Find a size";
    search.placeholder = taps
      ? "e.g. 1/4-20, 1650501708"
      : "e.g. 1/2-13, #10, M6";
    const filtered = rows.filter((row) => {
      const edp = taps ? (tapProducts[tapChart]?.[row.name]?.edp ?? "") : "";
      return (
        (unitFilter === "all" || unitFilter === row.unit) &&
        normalized(row.name + " " + row.series + " " + edp).includes(query)
      );
    });
    setPressed("[data-view]", "view", view);
    setPressed("[data-unit]", "unit", unitFilter);
    renderTapControls();
    byId("screw-style-switch").hidden = view !== "screws";
    setPressed("[data-screw-style]", "screwStyle", screwStyle);
    const clearance = view === "clearance",
      bolts = view === "screws";
    byId("hole-type-switch").hidden = !clearance;
    byId("chart-figure").hidden = !bolts;
    byId("thread-references").hidden = !bolts;
    byId("hole-references").hidden = !clearance;
    setPressed("[data-hole-type]", "holeType", holeType);
    if (bolts) showScrewChartDrawing();
    const charts = clearance
      ? holeCharts(filtered)
      : bolts
        ? screwCharts(filtered)
        : tapChart === "npt"
          ? pipeTapChart(query)
          : manufacturerTapCharts(filtered);
    byId("thread-results").replaceChildren(
      ...(charts.length
        ? charts
        : [text("p", "No matching sizes in this chart.")]),
    );
    byId("table-note").textContent = clearance
      ? holes[holeType].note
      : bolts
        ? "Click a thread size for the bolt drawing, pitch diameter and tensile stress area. Dashes indicate dimensions unavailable in the selected reference."
        : tapSources[tapChart].notes;
  }
  const clearanceKinds = ["plain", "counterbore", "countersink"];
  function sketchLabel(id, symbol, value) {
    byId(id).textContent = value === undefined ? symbol : symbol + " " + value;
  }
  function showClearanceDetail(row, selected) {
    byId("clearance-section").hidden = !selected;
    if (!selected) return;
    byId("clearance-title").textContent =
      holeType === "plain" ? "Clearance hole" : holes[holeType].title;
    for (const kind of clearanceKinds) {
      byId("hole-detail-" + kind).hidden = kind !== holeType;
    }
    const length = (value) =>
      value === undefined ? "—" : value + " " + row.unit;
    const drills = clearanceDrills(row).map((drill) =>
      row.unit === "in" && drill !== "—" ? length(drill) : drill,
    );
    const normalDrill = drills[1];
    const throughDiameter = normalDrill === "—" ? undefined : normalDrill;
    const throughFact = ["Through-hole drill · normal fit (ØD)", normalDrill];
    if (holeType === "plain") {
      setFacts(
        "clearance-fit-facts",
        clearanceFits.map((fit, index) => [fit, drills[index]]),
      );
      sketchLabel("through-dimension", "ØD", throughDiameter);
    } else if (holeType === "counterbore") {
      const [bore, depth] = holeDimensions(row, holeType);
      setFacts("counterbore-facts", [
        ["Counterbore Ø (D₁)", length(bore)],
        [{ ...counterboreDepthLabel, label: "Cbore depth (H)" }, length(depth)],
        throughFact,
      ]);
      sketchLabel(
        "counterbore-diameter",
        "ØD₁",
        bore === undefined ? undefined : length(bore),
      );
      sketchLabel(
        "counterbore-depth",
        "H",
        depth === undefined ? undefined : length(depth),
      );
      sketchLabel("counterbore-through", "ØD", throughDiameter);
    } else {
      const [sink, angle] = holeDimensions(row, holeType);
      setFacts("countersink-facts", [
        ["Countersink Ø (D₂)", length(sink)],
        ["Included angle (A)", angle ?? "—"],
        throughFact,
      ]);
      sketchLabel(
        "countersink-diameter",
        "ØD₂",
        sink === undefined ? undefined : length(sink),
      );
      sketchLabel("countersink-angle", "A", angle);
      sketchLabel("countersink-through", "ØD", throughDiameter);
      drawCountersink(mount, angle, row.unit);
    }
  }
  function showDetail(row, from) {
    chosen = row;
    const isClearance = view === "screws" && from === "clearance";
    const isBolt = view === "screws" && !isClearance;
    byId("thread-title").textContent = row.name + " · " + row.series;
    byId("detail-reference").value =
      view === "taps"
        ? "tap:" + tapChart
        : from === "clearance"
          ? "hole:" + holeType
          : "bolt:" + screwStyle;
    const tap = view === "taps" ? tapProducts[tapChart]?.[row.name] : null;
    byId("facts-title").textContent =
      view === "screws" ? "Thread dimensions" : "Thread size";
    byId("tap-product-section").hidden = !tap;
    if (tap) {
      const axial = tap.axial ?? tap.lead * row.pitch;
      byId("tap-product-title").textContent = tapSources[tapChart].title;
      const pilot = pilotSetup(row, tap),
        chosenDiameter = pilot.stock;
      const pilotFacts =
        chosenDiameter === undefined || chosenDiameter === null
          ? []
          : [
              [
                "Stock pilot",
                stockPilotLabel(chosenDiameter, row) +
                  " " +
                  row.unit +
                  (outsidePilotRange(chosenDiameter, pilot)
                    ? " · outside OSG range"
                    : ""),
              ],
            ];
      setFacts("tap-product-facts", [
        ["OSG part no.", tap.edp],
        [
          "Thread length",
          catalogDiameter(tap.threadLength, row) + " " + row.unit,
        ],
        ["Thread limit", tap.limit],
        ["Lead (pitches)", String(tap.lead)],
        ["Axial lead", catalogDiameter(axial, row) + " " + row.unit],
        ["Catalog pilot", tapPilot(tap, row) + " " + row.unit],
        ...pilotFacts,
      ]);
    }
    byId("detail-back").href =
      from === "clearance" ? baseHash + "clearance/" + holeType : listHash();
    const tpi = row.unit === "in" ? row.tpi + " TPI" : pitch(row);
    const facts =
      view === "screws"
        ? [
            ["Major diameter", majorDiameter(row)],
            ["Pitch / TPI", tpi],
            [
              "Basic pitch diameter",
              format(
                row.diameter - 0.649519 * row.pitch,
                row.unit === "in" ? 4 : 3,
              ) +
                " " +
                row.unit,
            ],
            ["Tensile stress area", stress(row)],
          ]
        : [
            ["Pitch / TPI", tpi],
            ["Major diameter", majorDiameter(row)],
          ];
    setFacts("facts", facts);
    showClearanceDetail(row, isClearance);
    byId("feed").hidden = view !== "taps";
    if (view === "taps") feed();
    byId("head-section").hidden = !isBolt;
    const boltDrawing = byId("detail-screw-drawing");
    if (isBolt) {
      showHead(row);
      renderScrewDrawing(boltDrawing, screwStyle);
    } else {
      boltDrawing.replaceChildren();
    }
    byId("detail-note").replaceChildren();
    if (tap) {
      byId("detail-note").append(tapSources[tapChart].notes);
    } else if (view === "taps") {
      byId("detail-note").append(
        "No " +
          tapSources[tapChart].title +
          " catalog entry is listed for this size.",
      );
    } else if (isClearance) {
      byId("detail-note").append(holes[holeType].note);
    } else if (screwStyle !== "SHCS") {
      byId("detail-note").append(
        "Head dimensions are specific to " +
          (row.unit === "mm"
            ? styles[screwStyle].metric
            : styles[screwStyle].inch) +
          ".",
      );
    } else if (row.unit === "mm") {
      const link = text("a", "Fastenal ISO 4762 product sheet");
      link.href =
        "https://www.fastenal.com/content/product_specifications/M.SHCS.4762.10.9.BO.04.pdf";
      byId("detail-note").append(
        "Socket-head dimensions shown for the listed ISO 4762 coarse-thread product series. Check your supplier for fine threads and other head styles. ",
        link,
      );
    } else {
      byId("detail-note").append(
        "Socket-head dimensions from the supplied 1960-series chart. Dimensions depend on the fastener style and series.",
      );
    }
    const other = view === "screws" ? "taps" : "screws",
      link = byId("related");
    link.href =
      other === "taps" && tapChart === "npt"
        ? baseHash +
          "taps/" +
          encodeURIComponent(row.name) +
          "/" +
          screwStyle +
          "/sft"
        : detailHash(other, row);
    link.textContent =
      "Open matching " + (view === "screws" ? "tap" : "screw") + " reference";
  }
  function showHead(row) {
    const metric = row.unit === "mm",
      flat = screwStyle === "FHCS",
      style = styles[screwStyle],
      head = headDimensions(row, screwStyle);
    byId("head-title").textContent =
      style.title + " · " + (metric ? style.metric : style.inch);
    if (!head) {
      setFacts("head-facts", [
        ["Dimensions", "No matching row in the referenced chart."],
      ]);
      return;
    }
    const places = metric ? 2 : 3,
      unit = " " + row.unit,
      range = (low, high, d = places) =>
        format(low, d) + "/" + format(high, d) + unit;
    const facts = [
      [
        flat ? flatHeadDiameterLabel(metric) : "A · Head diameter (min/max)",
        flat
          ? format(head.diameterMax, places) + unit
          : range(head.diameterMin, head.diameterMax),
      ],
      [
        flat
          ? "H · Head height (" + (metric ? "max" : "reference") + ")"
          : "H · Head height (min/max)",
        flat
          ? format(head.heightMax, places) + unit
          : range(head.heightMin, head.heightMax),
      ],
      [
        "J · Hex socket",
        head.socketMin == null
          ? head.socket + unit
          : range(head.socketMin, head.socket, 3),
      ],
    ];
    if (screwStyle === "SHCS")
      facts.unshift([
        "D · Body diameter (min/max)",
        range(head.bodyMin, row.diameter, metric ? 2 : 4),
      ]);
    if (flat) facts.push(["Countersink angle", metric ? "90°" : "82°"]);
    setFacts("head-facts", facts);
  }
  function route() {
    const hash = location.hash;
    if (hash !== referenceHash && !hash.startsWith(baseHash)) return;
    const [mode, which, style, from, kind] = (
      hash.startsWith(baseHash) ? hash.slice(baseHash.length) : "screws"
    ).split("/");
    const row = rows.find((item) => encodeURIComponent(item.name) === which);
    view = ["taps", "clearance", "screws"].includes(mode) ? mode : "screws";
    if (!row && view === "screws" && Object.hasOwn(styles, which))
      screwStyle = which;
    if (row && Object.hasOwn(styles, style)) screwStyle = style;
    if (view === "clearance" && clearanceKinds.includes(which))
      holeType = which;
    if (
      row &&
      view === "screws" &&
      from === "clearance" &&
      clearanceKinds.includes(kind)
    )
      holeType = kind;
    if (view === "taps") {
      const family = row ? from : which;
      if (Object.hasOwn(tapSources, family)) tapChart = family;
      byId("tap-family").value = tapChart;
      if (tapChart === "npt" && unitFilter === "mm") unitFilter = "all";
    }
    byId("search").value = queries[view];
    const showRow =
      Boolean(row) &&
      view !== "clearance" &&
      !(view === "taps" && tapChart === "npt");
    byId("thread-panel").hidden = showRow;
    byId("detail-panel").hidden = !showRow;
    if (showRow) {
      showDetail(row, from);
      byId(
        keepDetailReferenceFocus ? "detail-reference" : "thread-title",
      ).focus();
    } else {
      renderList();
    }
    keepDetailReferenceFocus = false;
  }
  let keepDetailReferenceFocus = false;
  function navigate(hash, replace = false) {
    if (replace) {
      history.replaceState(null, "", hash);
      route();
    } else if (location.hash !== hash) location.hash = hash;
  }
  for (const option of byId("tap-family").options) {
    const label =
      option.value === "npt"
        ? option.textContent + " (chart)"
        : option.textContent;
    byId("detail-tap-options").append(new Option(label, "tap:" + option.value));
  }
  byId("detail-reference").addEventListener("change", (event) => {
    const [kind, value] = event.target.value.split(":");
    if (kind === "tap" && value === "npt") {
      queries.taps = "";
      if (unitFilter === "mm") unitFilter = "all";
      navigate(baseHash + "taps/npt");
      return;
    }
    keepDetailReferenceFocus = true;
    if (kind === "bolt") location.hash = detailHash("screws", chosen, value);
    else if (kind === "hole")
      location.hash =
        detailHash("screws", chosen, holes[value].style) +
        "/clearance/" +
        value;
    else
      navigate(
        baseHash +
          "taps/" +
          encodeURIComponent(chosen.name) +
          "/" +
          screwStyle +
          "/" +
          value,
      );
  });
  for (const button of mount.querySelectorAll("[data-view]"))
    button.onclick = () => {
      view = button.dataset.view;
      navigate(listHash(), true);
    };
  for (const button of mount.querySelectorAll("[data-unit]"))
    button.onclick = () => {
      unitFilter = button.dataset.unit;
      renderList();
    };
  for (const button of mount.querySelectorAll("[data-hole-type]"))
    button.onclick = () => {
      holeType = button.dataset.holeType;
      navigate(listHash(), true);
    };
  for (const button of mount.querySelectorAll("[data-screw-style]"))
    button.onclick = () => {
      screwStyle = button.dataset.screwStyle;
      navigate(listHash(), true);
    };
  byId("tap-family").addEventListener("change", (event) => {
    tapChart = event.target.value;
    navigate(listHash(), true);
  });
  for (const id of [
    "full-thread-depth",
    "through-thickness",
    "tap-drill-angle",
  ]) {
    byId(id).addEventListener("input", renderList);
  }
  for (const id of ["tap-depth-basis", "tap-material"]) {
    byId(id).addEventListener("change", renderList);
  }
  byId("tap-depth-unit").addEventListener("change", (event) => {
    for (const id of ["full-thread-depth", "through-thickness"]) {
      const field = byId(id),
        depth = field.valueAsNumber;
      if (Number.isFinite(depth)) {
        const converted =
          event.target.value === "mm" ? depth * 25.4 : depth / 25.4;
        field.value = String(Number(converted.toPrecision(12)));
      }
    }
    renderList();
  });
  byId("print-chart").onclick = () => window.print();
  byId("search").addEventListener("input", (event) => {
    queries[view] = event.target.value;
    renderList();
  });
  byId("rpm").addEventListener("input", feed);

  window.addEventListener("hashchange", route);
  return route;
}
