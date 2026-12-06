import { dcWirePower } from "./dc-wire-power.js";

// Remington single-conductor copper table, 80 °C insulation and 30 °C ambient.
const referenceRatings = new Map([
  [30, 2],
  [28, 3],
  [26, 4],
  [24, 5],
  [22, 8],
  [20, 10],
  [18, 15],
  [16, 19],
  [14, 27],
  [12, 36],
  [10, 47],
]);
const format = (value, digits = 3) => value.toFixed(digits);
const feetToMeters = 0.3048;

export function renderDCWirePower(host) {
  host.classList.add("dc-wire-calculator");
  host.innerHTML = `
    <div class="wire-modes" role="group" aria-label="Wire calculator views">
      <button type="button" class="ui-button" data-wire-mode="quick" aria-pressed="true">Quick check</button>
      <button type="button" class="ui-button" data-wire-mode="compare" aria-pressed="false">Compare gauges</button>
    </div>
    <div class="dc-wire-fields">
      <label for="dc-supply">Supply voltage (V)</label><input class="ui-control" id="dc-supply" type="number" value="24" step="any" min="0.001">
      <label for="dc-current">Max continuous current (A)</label><input class="ui-control" id="dc-current" type="number" value="2" step="any" min="0.001">
      <label for="dc-length">One-way length (ft)</label><input class="ui-control" id="dc-length" type="number" value="3" step="any" min="0.001">
    </div>
    <section id="dc-quick" aria-label="Quick check">
      <div class="dc-wire-fields">
        <label for="dc-minimum">Minimum gauge for reference setup</label><input class="ui-control" id="dc-minimum" readonly>
        <label for="dc-check-gauge">Wire gauge to check</label><select class="ui-control" id="dc-check-gauge"></select>
        <button type="button" class="ui-button" id="dc-use-minimum">Use recommended</button>
      </div>
      <p class="calculator-note">Reference setup: two separately routed copper leads in free air, 80 °C insulation, 30 °C ambient and a 3% drop limit. Check actual wire and connector ratings, protection and startup current. <a href="https://www.remingtonindustries.com/resources/hook-up-wire-ampacity/">Reference current table</a></p>
      <dl class="wire-facts" id="dc-values"></dl>
      <p id="dc-quick-result" role="status"></p>
    </section>
    <section id="dc-compare" aria-label="Compare gauges" hidden>
      <div class="dc-wire-fields">
        <label for="dc-drop">Allowed voltage drop (%)</label><input class="ui-control" id="dc-drop" type="number" value="3" step="any" min="0.01" max="25">
        <label for="dc-temp">Copper wire temperature (°C)</label><input class="ui-control" id="dc-temp" type="number" value="80" step="any" min="-40" max="150">
      </div>
      <p id="dc-compare-result" role="status"></p>
      <div class="wire-table-scroll" tabindex="0" role="region" aria-label="DC wire gauge comparison">
        <table class="wire-table">
          <thead><tr><th scope="col">AWG</th><th scope="col">Power at load</th><th scope="col">Voltage drop</th><th scope="col">Wire loss</th><th scope="col">Drop result</th></tr></thead>
          <tbody id="dc-comparison-body"></tbody>
        </table>
      </div>
      <p class="calculator-note">Comparison checks voltage drop for both copper leads at the entered temperature. Use Quick check for the reference current limit.</p>
    </section>
    <dialog id="dc-result-dialog" aria-labelledby="dc-result-title">
      <form method="dialog">
        <h3 id="dc-result-title"></h3>
        <ul id="dc-result-reasons"></ul>
        <button class="ui-button" autofocus>Close</button>
      </form>
    </dialog>`;

  const field = (id) => host.querySelector("#dc-" + id);
  const common = [field("supply"), field("current"), field("length")];
  const gauge = field("check-gauge");
  const minimum = field("minimum");
  const useMinimum = field("use-minimum");
  const result = field("quick-result");
  const facts = field("values");
  const summary = field("compare-result");
  const body = field("comparison-body");
  const dialog = field("result-dialog");
  let chosenGauge = false;
  let mode = "quick";

  for (const ratingGauge of referenceRatings.keys())
    gauge.add(new Option(ratingGauge + " AWG", ratingGauge));

  const valid = (input) =>
    input.validity.valid && Number.isFinite(input.valueAsNumber);
  function calculate(value, options) {
    const [volts, amps, feet] = common.map((input) => input.valueAsNumber);
    return dcWirePower({
      gauge: value,
      volts,
      amps,
      oneWayM: feet * feetToMeters,
      ...options,
    });
  }
  function explainDrop(values, target) {
    const percent = (values.dropV / common[0].valueAsNumber) * 100;
    const display = format(percent, 2);
    if (values.loadV <= 0)
      return "Estimated voltage drop leaves no usable voltage at the load.";
    if (!values.withinDrop && Number(display) <= target)
      return "Voltage drop is just over the " + target + "% target.";
    return (
      display +
      "% voltage drop " +
      (values.withinDrop ? "meets" : "exceeds") +
      " the " +
      target +
      "% target."
    );
  }
  function resultButton(label, selectedGauge, reasons) {
    const button = document.createElement("button");
    button.className = "ui-button";
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-label", label + " for " + selectedGauge + " AWG");
    button.setAttribute("aria-haspopup", "dialog");
    button.onclick = () => {
      field("result-title").textContent = selectedGauge + " AWG · " + label;
      field("result-reasons").replaceChildren(
        ...reasons.map((reason) => {
          const item = document.createElement("li");
          item.textContent = reason;
          return item;
        }),
      );
      dialog.showModal();
    };
    return button;
  }

  function showQuick() {
    const results = new Map();
    for (const [size, ratedAmps] of referenceRatings) {
      results.set(
        size,
        calculate(size, { dropPercent: 3, ratedAmps, tempC: 80 }),
      );
    }
    const recommended = [...results].find(
      ([, values]) => values.withinDrop && values.withinRating,
    )?.[0];
    minimum.value =
      recommended === undefined
        ? "No listed gauge matches"
        : recommended + " AWG";
    if (!chosenGauge && recommended !== undefined)
      gauge.value = String(recommended);
    useMinimum.disabled = recommended === undefined || !chosenGauge;
    const size = Number(gauge.value),
      values = results.get(size);
    const amps = common[1].valueAsNumber,
      rating = referenceRatings.get(size);
    const entries = [
      ["Voltage at load", values.loadV > 0 ? format(values.loadV) + " V" : "—"],
      [
        "Voltage drop",
        format(values.dropV) +
          " V (" +
          format((values.dropV / common[0].valueAsNumber) * 100, 2) +
          "%)",
      ],
      ["Wire loss", values.loadV > 0 ? format(values.lossW) + " W" : "—"],
      ["Reference current limit", rating + " A"],
    ];
    facts.replaceChildren(
      ...entries.map(([label, value]) => {
        const entry = document.createElement("div"),
          term = document.createElement("dt"),
          description = document.createElement("dd");
        term.textContent = label;
        description.textContent = value;
        entry.append(term, description);
        return entry;
      }),
    );
    result.replaceChildren(
      resultButton(
        values.withinDrop && values.withinRating
          ? "Within reference limits"
          : "Outside reference limits",
        size,
        [
          explainDrop(values, 3),
          amps +
            " A " +
            (values.withinRating ? "meets" : "exceeds") +
            " the " +
            rating +
            " A free-air reference current limit.",
        ],
      ),
    );
  }

  function showComparison() {
    const drop = field("drop"),
      temp = field("temp");
    if (![drop, temp].every(valid)) {
      summary.textContent = "Enter a valid drop target and copper temperature.";
      body.replaceChildren();
      return;
    }
    const dropPercent = drop.valueAsNumber;
    let match;
    const rows = Array.from({ length: 21 }, (_, i) => {
      const size = 30 - i,
        values = calculate(size, { dropPercent, tempC: temp.valueAsNumber });
      if (match === undefined && values.withinDrop) match = size;
      const row = document.createElement("tr"),
        heading = document.createElement("th");
      heading.scope = "row";
      heading.textContent = size;
      row.append(heading);
      if (size === match) row.dataset.match = "";
      row.insertCell().textContent =
        values.loadV > 0
          ? format(values.loadV * common[1].valueAsNumber) + " W"
          : "—";
      row.insertCell().textContent =
        format(values.dropV) +
        " V (" +
        format((values.dropV / common[0].valueAsNumber) * 100, 2) +
        "%)";
      row.insertCell().textContent =
        values.loadV > 0 ? format(values.lossW) + " W" : "—";
      row
        .insertCell()
        .append(
          resultButton(values.withinDrop ? "Drop pass" : "Drop fail", size, [
            explainDrop(values, dropPercent),
          ]),
        );
      return row;
    });
    summary.textContent =
      match === undefined
        ? "No listed gauge meets the voltage-drop target."
        : "Thinnest by voltage drop: " + match + " AWG.";
    body.replaceChildren(...rows);
  }

  function render() {
    try {
      if (!common.every(valid))
        throw new RangeError("Enter valid voltage, current and length.");
      if (mode === "quick") showQuick();
      else showComparison();
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      minimum.value = "—";
      useMinimum.disabled = true;
      facts.replaceChildren();
      result.textContent = error.message;
      body.replaceChildren();
      summary.textContent = error.message;
    }
  }
  for (const input of [...common, field("drop"), field("temp")])
    input.addEventListener("input", render);
  gauge.onchange = () => {
    chosenGauge = true;
    render();
  };
  useMinimum.onclick = () => {
    chosenGauge = false;
    render();
  };
  for (const modeButton of host.querySelectorAll("[data-wire-mode]"))
    modeButton.onclick = () => {
      mode = modeButton.dataset.wireMode;
      for (const button of host.querySelectorAll("[data-wire-mode]"))
        button.setAttribute("aria-pressed", String(button === modeButton));
      field("quick").hidden = mode !== "quick";
      field("compare").hidden = mode !== "compare";
      render();
    };
  render();
}
