import test from "node:test";
import assert from "node:assert/strict";
import { clampForce, dowelFit, hexKey, handTorque } from "../assets/fastener-force.js";

test("10-32 clamp force and nut factor sensitivity", () => {
  assert.equal(Math.round(clampForce(50, .19, .2)), 1316);
  assert.equal(Math.round(clampForce(50, .19, .15)), 1754);
  assert.throws(() => clampForce(50, .19, 0));
});
test("Dowel pressure, friction, yield and empirical galling comparison", () => {
  const fit = changes => dowelFit({ pin: .2502, bore: .25, od: 1, length: .5, mu: .15,
    ep: 29, eh: 29, vp: .3, vh: .3, yp: 150, yh: 60, ...changes });
  const f = fit();
  assert.ok(Math.abs(f.p - 10.875) < 1e-9);
  assert.ok(Math.abs(f.compression + f.expansion - .0002) < 1e-12);
  assert.equal(Math.round(f.pull), 641);
  assert.equal(fit({ length: 1 }).pull, 2 * f.pull);
  assert.equal(fit({ pin: .2499 }).pull, 0);
  assert.equal(fit({ pin: .251 }).pull, null);
  assert.equal(f.gallFit, null);
  assert.ok(Math.abs(fit({ gall: 10 }).gallFit - .000183908) < 1e-9);
  assert.equal(fit({ gall: 50 }).gallFit, null);
  assert.throws(() => fit({ od: .25 }));
});

test("Socket head drive, grip and perpendicular hand force", () => {
  assert.deepEqual(hexKey(.19), { tip: "5/32", length: 2.5, grip: 2 });
  assert.equal(hexKey(.25).tip, "3/16");
  assert.equal(hexKey(.5).grip, 3.4);
  assert.deepEqual([5, 12.5, 25].map(f => handTorque(2, f)), [10, 25, 50]);
  assert.equal(handTorque(1, 12.5), 12.5);
  for (const n of [0, -1, NaN, Infinity]) {
    assert.equal(handTorque(n, 5), null);
    assert.equal(handTorque(2, n), null);
  }
});
