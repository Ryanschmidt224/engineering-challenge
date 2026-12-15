import { referenceHash } from "./calculator-catalog.js";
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
import {
  blindDepths,
  pilotEstimate,
  roundDepth,
  tapLeadPitches,
} from "./tap-depth.js";
import {
  attachTapSetupHelp,
  blindDepthCells,
  catalogDiameter,
  depthCell,
  renderMaterialDiameters,
  tapDepthColumns,
  tapTravelColumn,
} from "./tap-reference-fields.js";
export { referenceHash };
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
  function feed() {
    const row = infoRow ?? chosen;
    if (!row) return;
    const sfm = byId("tap-sfm").valueAsNumber;
    const diameterInches =
      row.unit === "in" ? row.diameter : row.diameter / 25.4;
    const speed = Math.round((sfm * 12) / (Math.PI * diameterInches));
    const valid = Number.isFinite(speed) && speed > 0;
    byId("rpm").value = valid ? String(speed) : "—";
    const pitch = Number(row.pitch.toPrecision(7)) + " " + row.unit + "/rev";
    const result = valid
      ? format(speed * row.pitch, 2) + " " + row.unit + "/min"
      : "—";
    byId("feed-thread-pitch").textContent = pitch;
    byId("feed-equation").textContent = valid
      ? speed + " rev/min × " + pitch + " = " + result
      : "RPM × thread pitch";
    byId("calculated-feed").value = valid ? result : "—";
  }
  const {
    attachDimensionTooltip,
    hideDimensionTooltip,
    tapCellHelp,
    setFacts,
    chart,
  } = createReferenceTable(mount);
  const infoTap = () => infoRow && tapProducts[tapChart]?.[infoRow.name];
  attachTapSetupHelp(
    mount,
    attachDimensionTooltip,
    usesFormPilot,
    () => tapSources[tapChart].notes,
  );
  function showScrewChartDrawing() {
    renderScrewDrawing(byId("screw-drawing"), screwStyle);
    const style = styles[screwStyle],
      caption = byId("chart-photo-credit");
    byId("chart-photo-title").textContent = style.title;
    byId("chart-photo-note").textContent =
      style.inch + " (inch) \xB7 " + style.metric + " (metric)";
    const ref = text("a", "Metric dimensions source");
    ref.href = style.reference;
    caption.replaceChildren("Drawing not to scale. ", ref);
    if (screwStyle !== "SHCS") {
      const inchRef = text("a", "Inch dimensions source");
      inchRef.href =
        screwStyle === "BHCS"
          ? "https://www.fastenal.com/content/product_specifications/BHSCS.SS.02.pdf"
          : "https://www.jandesupply.com/reference-flat-button-socket-dimensions.php";
      caption.append(" \xB7 ", inchRef);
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
        : "ASME B18.3 theoretical sharp maximum. It is the diameter of an exact 82\xB0 countersink that seats the largest permitted head flush.",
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
        flat ? flatHeadDiameterLabel(metric) : "Head Dia (max)",
        flat && !metric ? "Head height (ref)" : "Head height (max)",
      ];
      results.push(
        chart(
          style.title +
            " \xB7 " +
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
                  format(head.diameterMax, places),
                  format(head.heightMax, places),
                ]
              : [...base, "\u2014", "\u2014"];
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
    if (drill === "\u2014") return drill;
    const [top, bottom] = drill.split("/");
    const decimal = bottom ? Number(top) / Number(bottom) : drillInches[drill];
    return decimal === void 0 ? drill : drill + " (" + format(decimal, 4) + ")";
  }
  const clearanceFits = ["Close", "Normal", "Loose"];
  function clearanceDrills(row) {
    return (row.clearance ?? ["\u2014", "\u2014", "\u2014"]).map((drill) =>
      drill === "\u2014"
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
      columns: ["Counterbore \xD8", counterboreDepthLabel],
      note: "Cbore depth includes the recess allowance for the screw head. Add washer thickness if used.",
    },
    countersink: {
      title: "Countersink for FHCS",
      style: "FHCS",
      columns: ["Countersink \xD8", "Included angle"],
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
      if (diameter === void 0) return [];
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
        ? [
            format(head.diameterMax, metric ? 2 : 3),
            metric ? "90\xB0" : "82\xB0",
          ]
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
      const groups = /* @__PURE__ */ new Map();
      for (const row of filtered) {
        if (row.unit !== unit) continue;
        const size = sizeLabel(row);
        if (!groups.has(size)) groups.set(size, []);
        groups.get(size).push(row);
      }
      if (!groups.size) continue;
      results.push(
        chart(
          config.title +
            " \xB7 " +
            (unit === "in" ? "Inch (in)" : "Metric (mm)"),
          headers,
          [...groups].map(([size, sizes]) => {
            const row = sizes[0],
              dimensions = holeDimensions(row, holeType);
            return [
              size,
              sizes.map((size2) => threadLink(size2, config.style)),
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
  function usesThroughHole() {
    return infoRow ? infoThrough : tapChart === "pot";
  }
  function tapDepthSettings() {
    const through = usesThroughHole();
    const requested = infoRow && !through;
    const auto =
      !through && !requested && byId("tap-depth-basis").value === "major";
    const depth = byId(
      through
        ? "through-thickness"
        : requested
          ? "requested-thread-depth"
          : "full-thread-depth",
    ).valueAsNumber;
    if (!auto && (!Number.isFinite(depth) || depth <= 0)) return null;
    return {
      auto,
      depth,
      point: Number(byId("tap-drill-angle").value),
      unit: requested ? infoRow.unit : byId("tap-depth-unit").value,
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
      return /* @__PURE__ */ new Map();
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
    const target = usesThroughHole() ? null : targetPilotDiameter(row);
    const key = pilotKey(row),
      saved = stockPilots.get(key),
      stock = saved < row.diameter ? saved : void 0;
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
    const value = stock === void 0 ? range : stockPilotLabel(stock, row);
    const button = text("button", value);
    button.className = "tap-cell-help";
    button.type = "button";
    button.dataset.pilotKey = key;
    button.setAttribute(
      "aria-label",
      "Edit pilot for " +
        row.name +
        " \xB7 " +
        (stock === void 0 ? "OSG range " : "Stock ") +
        value +
        " " +
        row.unit,
    );
    button.addEventListener("click", () => openPilotEditor(setup));
    if (stock === void 0) return [button];
    const mark = text(
      "span",
      outsidePilotRange(stock, setup)
        ? "Stock \xB7 outside OSG range"
        : "Stock",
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
          (outsidePilotRange(target, setup) ? " \xB7 outside OSG range." : "."),
      reference,
    ]
      .filter(Boolean)
      .join(" ");
    byId("pilot-editor-reset").hidden = stock === void 0;
    byId("pilot-editor-reset").textContent = "Use OSG range";
    updatePilotEditorWarning();
    pilotEditor.showModal();
    pilotEditorValue.select();
  }
  function finishPilotEdit(diameter) {
    const { key } = editedPilot;
    if (diameter === void 0) stockPilots.delete(key);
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
  function selectedLead(tap) {
    return tap?.lead ?? tapLeadPitches[tapChart];
  }
  function calculateBlindHole(row, settings, pilot, tap) {
    return blindDepths({
      fullThread: aboveDepth(row, settings),
      majorDiameter: row.diameter,
      pitch: row.pitch,
      lead: selectedLead(tap) * row.pitch,
      forming: usesFormPilot(),
      pointAngle: settings.point,
      pilots: !pilot
        ? []
        : pilot.stock === void 0
          ? [pilot.min, pilot.max]
          : [pilot.stock],
    });
  }
  function tapPilot(tap, row) {
    const [min, max] = tap.pilot || [];
    if (min === void 0) return "\u2014";
    const pilotDecimal = (value) => {
      const publishedPlaces = String(value).split(".")[1]?.length ?? 0;
      return format(
        value,
        Math.max(row.unit === "in" ? 4 : 2, publishedPlaces),
      );
    };
    return min === max || max === void 0
      ? pilotDecimal(min)
      : pilotDecimal(min) + "\u2013" + pilotDecimal(max);
  }
  function pipeTapChart(query) {
    if (unitFilter === "mm") return [];
    const sizes = nptProducts.filter(([name, edp]) =>
      normalized(name + " " + edp).includes(query),
    );
    if (!sizes.length) return [];
    return [
      chart(
        "OSG General Purpose NPT \xB7 List 108 (in)",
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
  function tapChartHeaders() {
    return [
      "Thread size",
      "OSG part no.",
      "Limit",
      "Lead (P)",
      "Axial lead",
      "Pilot diameter",
      ...(usesThroughHole() ? [tapTravelColumn] : tapDepthColumns),
    ];
  }
  function tapChartRow(row, tap, settings, size) {
    const lead = selectedLead(tap);
    const axialLead = lead * row.pitch;
    const pilot = pilotSetup(row, tap);
    const depths = usesThroughHole()
      ? [
          settings
            ? depthCell(
                tapCellHelp,
                row,
                aboveDepth(row, settings) + axialLead,
                tapTravelColumn.tip,
              )
            : "—",
        ]
      : blindDepthCells(row, {
          values: settings && calculateBlindHole(row, settings, pilot, tap),
          pilot,
          tap,
          forming: usesFormPilot(),
          tapCellHelp,
        });
    return [
      size,
      tap.edp,
      tap.limit,
      String(lead),
      catalogDiameter(axialLead, row),
      pilotCell(pilot, tap),
      ...depths,
    ];
  }
  function manufacturerTapCharts(filtered) {
    const results = [],
      settings = tapDepthSettings();
    const source = tapSources[tapChart],
      headers = tapChartHeaders();
    for (const unit of ["in", "mm"]) {
      const matches = filtered.filter(
        (row) => row.unit === unit && tapProducts[tapChart][row.name],
      );
      if (!matches.length) continue;
      results.push(
        chart(
          source.title + " · " + (unit === "in" ? "Inch (in)" : "Metric (mm)"),
          headers,
          matches.map((row) =>
            tapChartRow(
              row,
              tapProducts[tapChart][row.name],
              settings,
              threadLink(row),
            ),
          ),
        ),
      );
    }
    return results;
  }
  function renderTapInfoFacts(row) {
    const tap = infoTap();
    byId("tap-info-spec-title").textContent =
      "Tap specifications (" + row.unit + ")";
    const empty = byId("tap-info-no-match");
    empty.hidden = Boolean(tap);
    empty.textContent = tap
      ? ""
      : "No " +
        tapSources[tapChart].title +
        " catalog entry for " +
        row.name +
        ".";
    const values = tap
      ? tapChartRow(row, tap, tapDepthSettings(), row.name)
      : [];
    const labels = tapChartHeaders();
    setFacts(
      "tap-info-facts",
      values.flatMap((value, index) => {
        const label = labels[index];
        return label.chartOnly
          ? []
          : [[label.detailLabel ?? label.label ?? label, value]];
      }),
    );
  }
  let requestedDepthRow = null;
  function renderRequestedDepth() {
    const row = infoRow;
    if (requestedDepthRow !== row) {
      requestedDepthRow = row;
      byId("requested-thread-depth").value = String(2 * row.diameter);
      byId("requested-depth-label").textContent =
        "Requested thread depth (" + row.unit + ")";
    }
    const settings = tapDepthSettings();
    const tap = infoTap();
    const pilot = tap ? pilotSetup(row, tap) : null;
    const depths = settings && calculateBlindHole(row, settings, pilot, tap);
    const value = roundDepth(row, depths?.tapTravel);
    const display = value === "—" ? value : value + " " + row.unit;
    const output = byId("requested-tap-depth");
    if (output.value !== display) output.value = display;
  }
  function renderTapControls() {
    const showInfo = Boolean(infoRow);
    const selected = showInfo || view === "taps";
    const through = usesThroughHole(),
      pipe = tapChart === "npt";
    byId("tap-chart-switch").hidden = !selected || Boolean(infoRow);
    byId("tap-depth").hidden = !selected || pipe;
    const pilotNote = byId("pilot-storage-note");
    pilotNote.hidden = !selected || pipe || !pilotNote.textContent;
    for (const id of [
      "tap-material-field",
      "tap-depth-basis-field",
      "tap-angle-field",
    ]) {
      byId(id).hidden = through;
    }
    const requested = Boolean(infoRow) && !through;
    byId("requested-depth-field").hidden = !requested;
    byId("requested-depth-calc").hidden = !requested;
    byId("tap-depth-basis-field").hidden = requested || through;
    const custom =
      !requested && !through && byId("tap-depth-basis").value === "custom";
    byId("tap-custom-depth-field").hidden = !custom;
    byId("through-thickness-field").hidden = !through;
    byId("tap-depth-unit-field").hidden = !(custom || through);
    const forming = usesFormPilot();
    const material = byId("tap-material");
    const plastic = material.querySelector('option[value="plastic"]');
    plastic.hidden = plastic.disabled = forming;
    if (forming && material.value === "plastic") material.value = "aluminum";
    byId("info-tap-type-field").hidden = !showInfo;
    byId("tap-lead-field").hidden = !showInfo;
    if (showInfo) {
      byId("info-tap-type").value = tapChart;
      byId("tap-lead").value = selectedLead(infoTap()) + "P";
      byId("tap-info-model").textContent = tapSources[tapChart].title;
    }
    if (requested) renderRequestedDepth();
    byId("tap-depth-title").textContent = through
      ? "Through-hole tap travel"
      : requested
        ? "Blind-hole depth calculator"
        : "Blind-hole drill depth";
    const source = byId("tap-catalog-source");
    source.hidden = !selected;
    if (selected) source.textContent = tapSources[tapChart].source;
  }
  function renderList() {
    hideDimensionTooltip();
    const search = byId("search"),
      taps = Boolean(infoRow) || view === "taps";
    const showInfo = Boolean(infoRow);
    byId("tap-info-heading").hidden = !showInfo;
    byId("info-tap-feed").hidden = !showInfo;
    byId("thread-panel").classList.toggle("tap-info-layout", showInfo);
    byId("tap-info-reference").hidden = !showInfo;
    byId("thread-results").hidden = showInfo;
    if (showInfo) {
      const feedFields = byId("feed");
      if (feedFields.parentElement !== byId("info-feed-body"))
        byId("info-feed-body").append(feedFields);
      feed();
    }
    byId("tap-field-diagrams").hidden = !showInfo;
    if (showInfo) {
      const diagramMode = usesThroughHole() ? "through" : "blind";
      for (const diagram of byId("tap-field-diagrams").querySelectorAll(
        "[data-tap-diagram]",
      ))
        diagram.toggleAttribute(
          "hidden",
          diagram.dataset.tapDiagram !== diagramMode,
        );
    }
    for (const id of ["chart-heading", "chart-toolbar", "chart-units"])
      byId(id).hidden = showInfo;
    const query = normalized(search.value);
    byId("catalog-search-label").textContent = taps
      ? "Find a size or OSG part no."
      : "Find a size";
    search.placeholder = taps
      ? "e.g. 1/4-20, 1650501708"
      : "e.g. 1/2-13, #10, M6";
    const filtered = infoRow
      ? [infoRow]
      : rows.filter((row) => {
          const edp = taps
            ? (tapProducts[tapChart]?.[row.name]?.edp ?? "")
            : "";
          return (
            (unitFilter === "all" || unitFilter === row.unit) &&
            normalized(row.name + " " + row.series + " " + edp).includes(query)
          );
        });
    setPressed("[data-view]", "view", view);
    setPressed("[data-unit]", "unit", unitFilter);
    renderTapControls();
    byId("screw-style-switch").hidden = showInfo || view !== "screws";
    setPressed("[data-screw-style]", "screwStyle", screwStyle);
    const clearance = !showInfo && view === "clearance",
      bolts = !showInfo && view === "screws";
    byId("hole-type-switch").hidden = !clearance;
    byId("chart-figure").hidden = !bolts;
    byId("thread-references").hidden = !bolts;
    byId("hole-references").hidden = !clearance;
    setPressed("[data-hole-type]", "holeType", holeType);
    if (bolts) showScrewChartDrawing();
    if (showInfo) {
      byId("thread-results").replaceChildren();
      renderTapInfoFacts(infoRow);
    } else {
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
    }
    const tableNote = byId("table-note");
    tableNote.hidden = showInfo;
    tableNote.textContent = clearance
      ? holes[holeType].note
      : bolts
        ? "Click a thread size for its dimensions, clearance holes, and screw drawing."
        : tapSources[tapChart].notes;
  }
  const clearanceKinds = ["plain", "counterbore", "countersink"];
  function sketchLabel(id, symbol, value) {
    byId(id).textContent = value === void 0 ? symbol : symbol + " " + value;
  }
  function showClearanceDetail(row) {
    for (const kind of clearanceKinds) {
      byId("hole-detail-" + kind).hidden = kind !== holeType;
    }
    const length = (value) =>
      value === void 0 ? "\u2014" : value + " " + row.unit;
    const drills = clearanceDrills(row).map((drill) =>
      row.unit === "in" && drill !== "\u2014" ? length(drill) : drill,
    );
    const normalDrill = drills[1];
    const throughDiameter = normalDrill === "\u2014" ? void 0 : normalDrill;
    const throughFact = [
      "Through-hole drill \xB7 normal fit (\xD8D)",
      normalDrill,
    ];
    if (holeType === "plain") {
      setFacts(
        "clearance-fit-facts",
        clearanceFits.map((fit, index) => [fit, drills[index]]),
      );
      sketchLabel("through-dimension", "\xD8D", throughDiameter);
    } else if (holeType === "counterbore") {
      const [bore, depth] = holeDimensions(row, holeType);
      setFacts("counterbore-facts", [
        ["Counterbore \xD8 (D\u2081)", length(bore)],
        [{ ...counterboreDepthLabel, label: "Cbore depth (H)" }, length(depth)],
        throughFact,
      ]);
      sketchLabel(
        "counterbore-diameter",
        "\xD8D\u2081",
        bore === void 0 ? void 0 : length(bore),
      );
      sketchLabel(
        "counterbore-depth",
        "H",
        depth === void 0 ? void 0 : length(depth),
      );
      sketchLabel("counterbore-through", "\xD8D", throughDiameter);
    } else {
      const [sink, angle] = holeDimensions(row, holeType);
      setFacts("countersink-facts", [
        ["Countersink \xD8 (D\u2082)", length(sink)],
        ["Included angle (A)", angle ?? "\u2014"],
        throughFact,
      ]);
      sketchLabel(
        "countersink-diameter",
        "\xD8D\u2082",
        sink === void 0 ? void 0 : length(sink),
      );
      sketchLabel("countersink-angle", "A", angle);
      sketchLabel("countersink-through", "\xD8D", throughDiameter);
      drawCountersink(mount, angle, row.unit);
    }
  }
  let cutTapFamily = "sft";
  function syncTapInfoLink(remember = false) {
    const [path, query] = location.hash.split("?");
    const params = new URLSearchParams(query);
    params.set("tap", tapChart === "npt" ? "sft" : tapChart);
    params.set("head", screwStyle);
    params.set("hole", holeType);
    if (remember) history.replaceState(null, "", path + "?" + params);
    params.set("more-info", "1");
    byId("tap-info-link").href = path + "?" + params;
  }
  function showTapDetail(row) {
    const family = tapChart === "npt" ? "sft" : tapChart;
    const tap = tapProducts[family]?.[row.name];
    setFacts("facts", [
      row.unit === "in" ? ["TPI", String(row.tpi)] : ["Pitch", pitch(row)],
      ["Major diameter", majorDiameter(row)],
    ]);
    const roll = family === "nrt";
    renderMaterialDiameters(mount, row, roll);
    byId("detail-tap-type").value = roll ? "roll" : "cut";
    byId("detail-tap-model").textContent = tapSources[family].title;
    byId("detail-tap-note").hidden = Boolean(tap);
    byId("detail-tap-note").textContent =
      "No catalog entry for this thread size in the selected tap family.";
    const tapFacts = [];
    if (tap) {
      const axial = tap.axial ?? tap.lead * row.pitch;
      const pilot = pilotSetup(row, tap);
      tapFacts.push(
        ["OSG part no.", tap.edp],
        ["Thread limit", tap.limit],
        ["Lead (pitches)", String(tap.lead)],
        ["Axial lead", catalogDiameter(axial, row) + " " + row.unit],
        [
          "Thread length",
          catalogDiameter(tap.threadLength, row) + " " + row.unit,
        ],
      );
      if (pilot.stock != null)
        tapFacts.push([
          "Stock pilot",
          stockPilotLabel(pilot.stock, row) +
            " " +
            row.unit +
            (outsidePilotRange(pilot.stock, pilot)
              ? " \xB7 outside OSG range"
              : ""),
        ]);
    }
    setFacts("tap-product-facts", tapFacts);
    feed();
  }
  function showDetail(row, from) {
    chosen = row;
    byId("thread-feed-slot").append(byId("feed"));
    byId("thread-title").textContent = row.name + " \xB7 " + row.series;
    byId("detail-units").textContent =
      row.unit === "in" ? "Inch dimensions" : "Metric dimensions";
    byId("detail-screw-style").value = screwStyle;
    byId("detail-hole-type").value = holeType;
    byId("detail-taps").open = false;
    if (tapChart === "sft" || tapChart === "pot") cutTapFamily = tapChart;
    byId("detail-back").href =
      from === "clearance"
        ? baseHash + "clearance/" + returnHoleType
        : view === "taps" && Object.hasOwn(tapSources, from)
          ? baseHash + "taps/" + from
          : listHash();
    showClearanceDetail(row);
    byId("detail-hole-note").textContent =
      holeType === "plain" ? "" : holes[holeType].note;
    showTapDetail(row);
    syncTapInfoLink();
    showHead(row);
    renderScrewDrawing(byId("detail-screw-drawing"), screwStyle);
  }
  function showHead(row) {
    const metric = row.unit === "mm",
      flat = screwStyle === "FHCS",
      style = styles[screwStyle],
      head = headDimensions(row, screwStyle);
    byId("head-title").textContent =
      style.title + " \xB7 " + (metric ? style.metric : style.inch);
    const minor = [
      {
        label: "Screw minor diameter (ref.)",
        tip:
          "Diameter at the external thread roots. " +
          (metric
            ? "ISO 724 design profile."
            : "ASME B1.1 UNR design profile.") +
          " Actual limits depend on thread class and root form.",
      },
      catalogDiameter(row.screwMinorDiameter, row) + " " + row.unit,
    ];
    if (!head) {
      setFacts("head-facts", [
        minor,
        ["Head dimensions", "No matching row in the referenced chart."],
      ]);
      return;
    }
    const places = metric ? 2 : 3,
      unit = " " + row.unit,
      range = (low, high, d = places) =>
        format(low, d) + "/" + format(high, d) + unit;
    const facts = [
      minor,
      [
        flat ? flatHeadDiameterLabel(metric) : "A \xB7 Head diameter (max)",
        format(head.diameterMax, places) + unit,
      ],
      [
        flat && !metric
          ? "H \xB7 Head height (reference)"
          : "H \xB7 Head height (max)",
        format(head.heightMax, places) + unit,
      ],
      [
        "J \xB7 Hex socket",
        head.socketMin == null
          ? head.socket + unit
          : range(head.socketMin, head.socket, 3),
      ],
    ];
    if (screwStyle === "SHCS")
      facts.unshift([
        "D \xB7 Body diameter (min/max)",
        range(head.bodyMin, row.diameter, metric ? 2 : 4),
      ]);
    if (flat) facts.push(["Countersink angle", metric ? "90\xB0" : "82\xB0"]);
    setFacts("head-facts", facts);
  }
  let returnHoleType = "plain",
    infoRow = null,
    infoThrough = false;
  function syncTapInfoBack(path, params) {
    const back = new URLSearchParams(params);
    back.delete("more-info");
    byId("tap-info-back").href = path + "?" + back;
  }
  function route() {
    const [hash, query] = location.hash.split("?");
    const params = new URLSearchParams(query);
    const returningFromInfo = Boolean(infoRow);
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
      returnHoleType = holeType = kind;
    if (view === "taps") {
      const family = row ? from : which;
      if (Object.hasOwn(tapSources, family)) tapChart = family;
      if (row && (family === "sft" || family === "pot")) cutTapFamily = family;
      byId("tap-family").value = tapChart;
      if (tapChart === "npt" && unitFilter === "mm") unitFilter = "all";
    }
    const tap = params.get("tap"),
      head = params.get("head"),
      hole = params.get("hole");
    const hasDetail =
      Boolean(row) &&
      view !== "clearance" &&
      !(view === "taps" && tapChart === "npt");
    if (hasDetail) {
      if (Object.hasOwn(tapLeadPitches, tap)) tapChart = tap;
      if (Object.hasOwn(styles, head)) screwStyle = head;
      if (clearanceKinds.includes(hole)) holeType = hole;
    }
    byId("search").value = queries[view];
    infoRow = hasDetail && params.has("more-info") ? row : null;
    infoThrough =
      (params.get("tap-hole-mode") ??
        (tapChart === "pot" ? "through" : "blind")) === "through";
    const showRow = hasDetail && !infoRow;
    byId("thread-panel").hidden = showRow;
    byId("detail-panel").hidden = !showRow;
    if (showRow) {
      showDetail(row, from);
      if (returningFromInfo) byId("tap-info-link").focus();
      else if (document.activeElement?.closest("#thread-panel"))
        byId("thread-title").focus();
      return;
    }
    if (infoRow) {
      syncTapInfoBack(hash, params);
      byId("tap-info-title").textContent =
        infoRow.name + " · " + infoRow.series;
    }
    renderList();
    if (infoRow) {
      byId("tap-info-title").focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }
  function navigate(hash, replace = false) {
    if (replace) {
      history.replaceState(null, "", hash);
      route();
    } else if (location.hash !== hash) location.hash = hash;
  }
  byId("detail-screw-style").addEventListener("change", (event) => {
    screwStyle = event.target.value;
    showHead(chosen);
    renderScrewDrawing(byId("detail-screw-drawing"), screwStyle);
    syncTapInfoLink(true);
  });
  byId("detail-hole-type").addEventListener("change", (event) => {
    holeType = event.target.value;
    showClearanceDetail(chosen);
    byId("detail-hole-note").textContent =
      holeType === "plain" ? "" : holes[holeType].note;
    syncTapInfoLink(true);
  });
  byId("detail-tap-type").addEventListener("change", (event) => {
    tapChart = event.target.value === "roll" ? "nrt" : cutTapFamily;
    showTapDetail(chosen);
    syncTapInfoLink(true);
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
  byId("info-tap-type").addEventListener("change", (event) => {
    tapChart = event.target.value;
    const [path, query] = location.hash.split("?");
    const params = new URLSearchParams(query);
    params.set("tap", tapChart);
    params.set("tap-hole-mode", infoThrough ? "through" : "blind");
    history.replaceState(null, "", path + "?" + params);
    syncTapInfoBack(path, params);
    renderList();
  });
  for (const id of [
    "full-thread-depth",
    "requested-thread-depth",
    "through-thickness",
  ]) {
    byId(id).addEventListener("input", renderList);
  }
  for (const id of ["tap-depth-basis", "tap-material", "tap-drill-angle"]) {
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
  byId("tap-sfm").addEventListener("input", feed);
  window.addEventListener("hashchange", route);
  return route;
}
