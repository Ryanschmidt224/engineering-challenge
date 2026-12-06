import assert from "node:assert/strict";
import test from "node:test";
import { dcWirePower } from "../assets/dc-wire-power.js";

const bench = {
  gauge: 22,
  volts: 24,
  amps: 2,
  oneWayM: 0.9144,
  dropPercent: 3,
};

test("DC power uses both conductors and reports loss and drop-limited delivered power", () => {
  const result = dcWirePower(bench);
  assert.ok(Math.abs(result.dropV - 0.194) < 0.001);
  assert.equal(result.lossW, bench.amps * result.dropV);
  assert.equal(result.loadV, bench.volts - result.dropV);
  assert.equal(result.dropLimitW, 23.28 * result.dropLimitA);
  assert.equal(result.limitW, null);
  assert.equal(result.withinRating, null);
  assert.equal(result.withinDrop, true);
  assert.equal(dcWirePower({ ...bench, volts: 5 }).withinDrop, false);
});

test("verified limits constrain capacity independently of the drop calculation", () => {
  const limited = dcWirePower({ ...bench, ratedAmps: 1.5 });
  assert.equal(limited.limitA, 1.5);
  assert.equal(limited.withinRating, false);
  assert.ok(Math.abs(limited.limitW - 35.78) < 0.02);
  const dropLimited = dcWirePower({ ...bench, ratedAmps: 12 });
  assert.equal(dropLimited.limitA, dropLimited.dropLimitA);
  assert.equal(dropLimited.limitW, dropLimited.dropLimitW);
  assert.throws(() => dcWirePower({ ...bench, oneWayM: 0 }), RangeError);
  assert.throws(() => dcWirePower({ ...bench, dropPercent: 60 }), RangeError);
});
