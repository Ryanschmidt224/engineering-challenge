import assert from "node:assert/strict";
import test from "node:test";
import {
  rows,
  headDimensions,
  tapProducts,
} from "../assets/bolts-threads-data.js";
import { blindDepths, pilotEstimate, roundDepth } from "../assets/tap-depth.js";

test("blind tap estimates retain shop allowance and distinguish the drill point and travel", () => {
  const inch = rows.find((row) => row.name === "1/4-20");
  const tap = tapProducts.sft[inch.name];
  const geometry = {
    fullThread: 0.5,
    majorDiameter: inch.diameter,
    pitch: inch.pitch,
    lead: 0.125,
    pointAngle: 135,
  };
  const cut = blindDepths({ ...geometry, forming: false, pilots: tap.pilot });
  assert.deepEqual(
    cut.tipDepths.map((value) => roundDepth(inch, value)),
    ["0.9156", "0.9179"],
  );
  assert.equal(cut.fullDiameter, 0.875);
  assert.equal(cut.tapTravel, 0.675);
  assert.equal(cut.excess, 0.375);
  assert.ok(cut.tapTravel > tap.threadLength);
  assert.ok(pilotEstimate(inch, false, "aluminum") > tap.pilot[1]);
  const stock = blindDepths({ ...geometry, forming: true, pilots: [0.209] });
  assert.deepEqual(
    stock.tipDepths.map((value) => roundDepth(inch, value)),
    ["0.9183"],
  );
  assert.equal(stock.tapTravel, 0.7);
  const metric = rows.find((row) => row.name === "M6 × 1");
  assert.equal(pilotEstimate(metric, true, "plastic"), null);
  const form = blindDepths({
    fullThread: 12,
    majorDiameter: 6,
    pitch: 1,
    lead: 2.5,
    forming: true,
    pointAngle: 180,
    pilots: [5.55],
  });
  assert.equal(form.tapTravel, 16);
  assert.deepEqual(form.tipDepths, [20.5]);
});

test("every screw has an external root reference at its own pitch", () => {
  for (const row of rows) {
    const depthFactor = row.unit === "in" ? 1.190785 : 1.226869;
    // Allow for tabular rounding at intermediate steps in the inch standard.
    const tolerance = row.unit === "in" ? 0.0001 : 0.000001;
    assert.ok(
      Math.abs(
        row.diameter - row.pitch * depthFactor - row.screwMinorDiameter,
      ) < tolerance,
      row.name,
    );
  }
  for (const [name, value] of [
    ["#0-80", "0.0451"],
    ["1/4-20", "0.1905"],
    ["1/4-28", "0.2074"],
    ["M6 × 1", "4.773"],
    ["M12 × 1.5", "10.160"],
  ]) {
    const row = rows.find((item) => item.name === name);
    assert.equal(
      row.screwMinorDiameter.toFixed(row.unit === "in" ? 4 : 3),
      value,
    );
  }
});

test("head geometry resolves by screw style and keeps published gaps", () => {
  const row = rows.find((item) => item.name === "1/4-20");
  assert.equal(headDimensions(row, "SHCS").heightMax, 0.25);
  assert.equal(headDimensions(row, "BHCS").diameterMin, 0.419);
  assert.equal(headDimensions(row, "FHCS").diameterMax, 0.531);
  assert.equal(
    headDimensions(
      rows.find((item) => item.name === "M12 × 1.5"),
      "SHCS",
    ),
    null,
  );
});

test("verified straight-thread OSG records match the supported series and pilot ranges", () => {
  const threadByName = new Map(rows.map((row) => [row.name, row]));
  const seen = new Set();
  for (const products of Object.values(tapProducts)) {
    for (const [name, spec] of Object.entries(products)) {
      const row = threadByName.get(name);
      assert.ok(row, name);
      assert.ok(
        spec.pilot[0] > 0 &&
          spec.pilot[0] <= spec.pilot[1] &&
          spec.pilot[1] < row.diameter,
        name,
      );
      assert.ok(
        spec.lead > 0 && spec.threadLength > spec.lead * row.pitch,
        name,
      );
      assert.match(spec.edp, /^\d{10}$/);
      assert.ok(!seen.has(spec.edp), spec.edp);
      seen.add(spec.edp);
    }
  }
  assert.equal(seen.size, 117);
});
