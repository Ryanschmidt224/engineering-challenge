import test from "node:test";
import assert from "node:assert/strict";
import { clampForce, dowelFit } from "../assets/fastener-force.js";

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
