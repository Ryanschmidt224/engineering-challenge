import { dcWirePower } from "./dc-wire-power.js";

const gauges = [10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30];
const format = (value, decimals = 2) =>
  value.toLocaleString("en-US", { maximumFractionDigits: decimals });

export function renderDCWirePower(host) {
  host.classList.add("wire-calculator");
  // Static template only; all calculated values are written as text.
  host.innerHTML = `
<p>Compare copper wire gauges for a two-wire DC run.</p>
<div class="wire-modes" role="group" aria-label="Supply presets">
  <button type="button" class="ui-button ui-button--small" data-volts="5">5 V</button>
  <button type="button" class="ui-button ui-button--small" data-volts="12">12 V</button>
  <button type="button" class="ui-button ui-button--small" data-volts="24">24 V</button>
</div>
<div class="calculator-fields">
  <label class="calculator-label">Supply voltage (V)<input class="field" type="number" min="0.001" step="any" value="24" data-input="volts"></label>
  <label class="calculator-label">Load<input class="field" type="number" min="0" step="any" value="2" data-input="load"></label>
  <label class="calculator-label">Load units<select class="field" data-input="loadUnits"><option value="A">Amps (A)</option><option value="W">Watts at supply voltage (W)</option></select></label>
  <label class="calculator-label">One-way length<input class="field" type="number" min="0.001" step="any" value="3" data-input="length"></label>
  <label class="calculator-label">Length units<select class="field" data-input="lengthUnits"><option value="ft">Feet (ft)</option><option value="m">Meters (m)</option></select></label>
  <label class="calculator-label">Allowed voltage drop (%)<input class="field" type="number" min="0.01" max="50" step="any" value="3" data-input="drop"></label>
</div>
<p class="calculator-note">One-way length is the distance from the supply to the load. The calculation includes an equal-length return wire.</p>
<p role="status" data-result></p>
<div class="wire-table-scroll" tabindex="0" role="region" aria-label="DC wire gauge comparison">
  <table class="wire-table">
    <thead><tr>
      <th scope="col">AWG</th><th scope="col">Drop at load</th><th scope="col">Voltage at load</th><th scope="col">Wire loss</th>
      <th scope="col">Drop limit (A)</th><th scope="col">Load power at drop limit</th>
      <th scope="col">Verified limit (A)</th><th scope="col">Capacity with rating</th><th scope="col">Load check</th>
    </tr></thead>
    <tbody></tbody>
  </table>
</div>
<p class="calculator-note">Drop limits use nominal copper resistance at 20 °C. They do not account for heating, insulation, bundling, or connector resistance. Enter the lowest verified continuous current rating for the installed wire and circuit components to estimate capacity. For motors, compare at running and startup current separately. <a href="https://www.bluesea.com/resources/1437/Wire_Size_and_Ampacity" target="_blank" rel="noopener noreferrer">About voltage drop and ampacity</a></p>`;
  const inputs = Object.fromEntries(
      [...host.querySelectorAll("[data-input]")].map((input) => [
        input.dataset.input,
        input,
      ]),
    ),
    presets = [...host.querySelectorAll("[data-volts]")],
    result = host.querySelector("[data-result]"),
    tbody = host.querySelector("tbody");
  const rows = gauges.map((gauge) => {
    const row = tbody.insertRow(),
      heading = document.createElement("th");
    heading.scope = "row";
    heading.textContent = String(gauge);
    row.append(heading);
    const cells = Array.from({ length: 8 }, () => row.insertCell()),
      rating = document.createElement("input");
    rating.type = "number";
    rating.step = "any";
    rating.min = "0.001";
    rating.className = "field dc-wire-rating";
    rating.setAttribute(
      "aria-label",
      "Verified current limit for " + gauge + " AWG",
    );
    cells[5].append(rating);
    return {
      gauge,
      rating,
      measurements: cells.filter((_, index) => index !== 5),
    };
  });
  function update() {
    const volts = inputs.volts.valueAsNumber,
      amps =
        inputs.load.valueAsNumber /
        (inputs.loadUnits.value === "W" ? volts : 1),
      oneWayM =
        inputs.length.valueAsNumber *
        (inputs.lengthUnits.value === "ft" ? 0.3048 : 1),
      dropPercent = inputs.drop.valueAsNumber;
    for (const preset of presets)
      preset.setAttribute(
        "aria-pressed",
        String(Number(preset.dataset.volts) === volts),
      );
    let calculated;
    try {
      calculated = rows.map(({ gauge, rating }) =>
        dcWirePower({
          gauge,
          volts,
          amps,
          oneWayM,
          dropPercent,
          ratedAmps:
            rating.valueAsNumber > 0 && rating.validity.valid
              ? rating.valueAsNumber
              : null,
        }),
      );
      result.textContent =
        format(amps, 3) +
        " A load · " +
        format(volts * amps, 3) +
        " W at supply · " +
        format(2 * inputs.length.valueAsNumber, 3) +
        " " +
        inputs.lengthUnits.value +
        " round trip";
    } catch (error) {
      result.textContent = error.message;
      for (const { measurements } of rows)
        for (const cell of measurements) cell.textContent = "—";
      return;
    }
    rows.forEach(({ rating, measurements }, index) => {
      const {
        dropV,
        lossW,
        loadV,
        dropLimitA,
        dropLimitW,
        limitA,
        limitW,
        withinDrop,
        withinRating,
      } = calculated[index];
      const values = [
        format(dropV, 3) + " V (" + format((dropV / volts) * 100, 2) + "%)",
        loadV >= 0 ? format(loadV, 3) + " V" : "—",
        format(lossW, 3) + " W",
        format(dropLimitA, 2),
        format(dropLimitW, 2) + " W",
        limitW === null
          ? "—"
          : format(limitW, 2) + " W / " + format(limitA, 2) + " A",
        !rating.validity.valid
          ? "Check rating"
          : !withinDrop
            ? "Over drop target"
            : withinRating === false
              ? "Over current rating"
              : withinRating === null
                ? "Drop OK · rating needed"
                : "Within both limits",
      ];
      measurements.forEach((cell, column) => {
        cell.textContent = values[column];
      });
    });
  }
  host.addEventListener("input", update);
  for (const preset of presets)
    preset.addEventListener("click", () => {
      inputs.volts.value = preset.dataset.volts;
      update();
    });
  update();
}
