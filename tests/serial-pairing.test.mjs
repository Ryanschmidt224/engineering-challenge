import test from "node:test";
import assert from "node:assert/strict";
import { capturePairings } from "../functions/api/serial-pairing.js";
import { traceAssemblies } from "../assets/assembly-genealogy.js";
const assemble = (id, stockId, serials, sourceWorkOrderId) => ({
  id,
  quantity: serials.length,
  assembly: {
    components: [{ stockId, required: serials.length, perAssembly: 1 }],
  },
  materialHistory: [{ kind: "consume", stockId, serials, sourceWorkOrderId }],
});
const pairs = (...entries) =>
  entries.map(([serial, input]) => ({
    serial,
    inputs: [{ index: 0, serials: [input] }],
  }));
test("camera recall follows only the actual parent at every level, even if paired in reverse order", () => {
  const head = assemble("head", "camera", ["C1", "C2"]);
  const station = assemble("station", "head", ["H1", "H2"], "head");
  const crate = assemble("crate", "station", ["S2"], "station");
  const other = assemble("other", "station", ["S1"], "station");
  head.trace = {
    serials: ["H1", "H2"],
    ...capturePairings(head, ["H1", "H2"], pairs(["H2", "C1"], ["H1", "C2"])),
  };
  station.trace = {
    serials: ["S1", "S2"],
    ...capturePairings(
      station,
      ["S1", "S2"],
      pairs(["S1", "H1"], ["S2", "H2"]),
    ),
  };
  crate.trace = { serials: ["K1"], ...capturePairings(crate, ["K1"]) };
  const matched = new Map();
  assert.deepEqual(
    traceAssemblies([head, station, crate, other], " c1 ", matched),
    [head, station, crate],
  );
  assert.deepEqual([...matched.get("station")], ["S2"]);
  assert.deepEqual([...matched.get("crate")], ["K1"]);
});
test("paired labels must be issued and unique, including after scrap", () => {
  const head = assemble("head", "camera", ["C1", "C2"]);
  for (const input of [
    undefined,
    [],
    pairs(["H1", "C1"], ["H2", "c1"]),
    pairs(["H1", "C1"], ["H2", "C3"]),
    pairs(["H1", "C1"], ["H1", "C2"]),
  ]) {
    assert.throws(() => capturePairings(head, ["H1", "H2"], input), {
      status: 409,
    });
  }
  assert.equal(
    capturePairings(head, ["H1"], pairs(["H1", "C2"])).pairings[0].inputs[0]
      .serials[0],
    "C2",
  );
});
