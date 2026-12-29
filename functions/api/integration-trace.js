import {
  unresolvedTests,
  passedTests,
  tracedIntegration,
} from "../../assets/integration-trace.js";
import { units, scale } from "../../assets/work-order-stock.js";
import { shipmentTrace } from "./shipment-trace.js";

function reject(message) {
  throw Object.assign(Error(message), { status: 409 });
}

export function integrationEvidence(state, order, quantity, command) {
  if (!tracedIntegration(state, order)) return {};
  // Test each physical set individually, even when several will ship
  // together. A batch total cannot say which camera went with which head.
  if (quantity !== 1) reject("Test one labelled assembly at a time.");
  const { tracePicks } = shipmentTrace(state, order, 1, command, "test");
  return { testId: crypto.randomUUID(), testedPicks: tracePicks };
}

const source = (pick) => JSON.stringify([pick.stockId, pick.sourceWorkOrderId]);
function combine(tests) {
  const merged = new Map();
  for (const event of tests)
    for (const pick of event.testedPicks) {
      const prior = merged.get(source(pick));
      if (!prior) merged.set(source(pick), structuredClone(pick));
      else {
        prior.serials.push(...pick.serials);
        prior.quantity = (units(prior.quantity) + units(pick.quantity)) / scale;
      }
    }
  return [...merged.values()];
}

function includes(picks, subset) {
  return subset.every((row) =>
    picks.some(
      (p) =>
        source(p) === source(row) &&
        units(p.quantity) >= units(row.quantity) &&
        row.serials.every((s) => p.serials.includes(s)),
    ),
  );
}

// The picker posts test IDs, not editable labels. Existing callers can
// still supply exact picks, but those picks must match complete tested
// sets, including which serials were paired in the same test.
export function integrationShipment(state, order, quantity, command) {
  if (!tracedIntegration(state, order))
    return shipmentTrace(state, order, quantity, command);
  const tests = passedTests(order);
  const ids = command.integrationIds;
  const picks =
    command.tracePicks === undefined
      ? null
      : shipmentTrace(state, order, quantity, command).tracePicks;
  const mismatch =
    "Ship only the exact sets that passed integration. Check the selected serials and lots.";
  let selected = tests;
  if (ids !== undefined) {
    if (!Array.isArray(ids) || ids.length !== quantity) reject(mismatch);
    selected = tests.filter((event) => ids.includes(event.testId));
  } else if (picks && selected.length > quantity) {
    selected = tests
      .filter((event) => includes(picks, event.testedPicks))
      .slice(0, quantity);
  }
  if (selected.length !== quantity) reject(mismatch);
  const expected = combine(selected);
  const trace = shipmentTrace(state, order, quantity, { tracePicks: expected });
  if (picks && (!includes(picks, expected) || !includes(expected, picks)))
    reject(mismatch);
  return { ...trace, integrationIds: selected.map((test) => test.testId) };
}

// Cancelling the order (or substituting a different unit) ends the
// integration workflow. Keep the affected serials on review until the
// shop records a component test, without asserting a component defect.
export function reviewUnresolved(state, order, by, now) {
  for (const pick of unresolvedTests(order)) {
    const job = state.workOrders.find((j) => j.id === pick.sourceWorkOrderId);
    if (!job) continue;
    (job.assemblyHistory ??= []).push({
      kind: "test",
      serial: pick.serials[0],
      disposition: "hold",
      result: "Review required",
      note:
        "System integration failed on " +
        order.integration.number +
        ". Test this component before reuse.",
      at: now,
      by,
    });
    job.updatedAt = now;
  }
}
