import { testedStock } from "../../assets/integration-trace.js";
import { releasedStock } from "../../assets/revision-stock.js";
import { capturePairings } from "./serial-pairing.js";
import { traceIssues as issues } from "../../assets/shipment-trace.js";
import { units } from "../../assets/work-order-stock.js";
import { qualityHeld } from "../../assets/trace-quality.js";
// Build evidence lives on the work order so its stock movements, completion,
// trace and command receipt are admitted together by the inventory ledger.
function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}

const key = (value) => value.normalize("NFKC").trim().toLowerCase();

function text(value, label, max = 120) {
  if (value == null) return "";
  const invalid =
    max === 2000 ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if (typeof value !== "string" || invalid.test(value) || value.length > max)
    fail("Use up to " + max + " characters for " + label + ".");
  return value.trim();
}

function serialList(input, quantity) {
  if (input == null) return [];
  if (!Array.isArray(input)) fail("Enter serial numbers as a list.");
  if (input.length && input.length !== quantity)
    fail("Enter one serial number per piece or use a lot number.");
  const serials = input.map((value) => text(value, "each serial number"));
  if (
    serials.some((value) => !value) ||
    new Set(serials.map(key)).size !== serials.length
  )
    fail("Enter a different, non-empty serial number for each piece.");
  return serials;
}

function conflict() {
  fail("This serial number was already used for this part.", 409);
}

function* outputs(state, stockId) {
  for (const job of state.workOrders)
    if (job.stockId === stockId && job.completedAt && job.trace && job.good > 0)
      yield job;
}

function overlaps(serials, keys) {
  return serials?.some((value) => keys.has(key(value)));
}

// Derive the production link exclusively from this workspace's completed
// jobs. An opening balance or purchased input can have an external label.
export function recordIssue(state, job, line, command) {
  const { stockId } = line;
  const component = job.assembly?.components.find(
    (row) => row.stockId === stockId,
  );
  if (!component) return {};
  let lot = text(command.lot, "the component lot");
  const serial = text(command.serial, "the component serial number");
  if (serial && command.serials?.length)
    fail("Enter the component serial numbers only once.");
  const serials = serialList(
    serial ? [serial] : command.serials,
    command.quantity,
  );
  if (!lot && !serials.length)
    fail("Record a lot or serial number for " + component.partNumber + ".");
  const keys = new Set(serials.map(key));
  const vendor = text(command.vendor, "the vendor");
  const certificate = text(command.certificate, "the certificate reference");
  let source,
    hasBuild = false;
  for (const candidate of outputs(state, stockId)) {
    hasBuild = true;
    if (
      !(lot && key(lot) === key(candidate.trace.lot)) &&
      !overlaps(candidate.trace.serials, keys)
    )
      continue;
    if (source) fail("Issue components from one work order at a time.", 409);
    source = candidate;
  }
  if (source) {
    const labels = new Set(source.trace.serials.map(key));
    if (
      (lot && key(lot) !== key(source.trace.lot)) ||
      (labels.size &&
        (!keys.size || serials.some((value) => !labels.has(key(value)))))
    )
      fail(
        "Use the lot and individual serial numbers recorded on the source work order.",
        409,
      );
    if (
      (component.releaseId || "") !== (source.releaseId || "") ||
      component.level !== (source.releaseLevel ?? source.draftLevel)
    )
      fail(
        "The selected build does not match the required component revision.",
        409,
      );
    // Match against the original spelling, even if a scanner normalized the serial.
    if (
      source.trace.serials.length
        ? source.trace.serials.some(
            (serial) => keys.has(key(serial)) && qualityHeld(source, serial),
          )
        : qualityHeld(source)
    )
      fail(
        "This component is on quality hold. Record a passing recheck before issue.",
        409,
      );
    lot = source.trace.lot;
  } else if (hasBuild && !vendor && !certificate)
    fail(
      "No build matches this subassembly label. Check its lot or serial numbers. For outside or opening stock, enter a vendor or certificate reference.",
      409,
    );
  let total = units(command.quantity);
  // A passed system physically contains its selected components. A
  // different job cannot consume them just because another unit is free.
  for (const row of testedStock(state, stockId)) {
    if (overlaps(row.serials, keys))
      fail("This serial is already in a tested assembly.", 409);
    if ((source?.id || "") === row.sourceWorkOrderId)
      total += units(row.quantity);
  }
  // A typed supplier label is not a receipt. The available outside
  // balance excludes every unspent in-house unit, including other revisions.
  if (!source && hasBuild && total > releasedStock(state).get(stockId).outside)
    fail(
      "There is not enough opening or outside stock for this component lot. Check the actual receipt.",
      409,
    );
  for (const row of issues(state, stockId)) {
    if (overlaps(row.serials, keys)) conflict();
    if (source && row.sourceWorkOrderId === source.id)
      total += units(row.quantity);
  }
  if (source && total > units(source.good))
    fail("This lot does not have enough unissued pieces.", 409);
  return {
    lot,
    serial: serials.length === 1 ? serials[0] : "",
    serials,
    certificate,
    vendor,
    ...(source && { sourceWorkOrderId: source.id }),
  };
}

// Check both the frozen BOM and the actual issues. An extra material or a
// smaller hand-entered requirement cannot stand in for a required component.
export function requireAssemblyInputs(job) {
  if (!job.assembly) return;
  const consumed = new Map();
  for (const row of job.materialHistory || [])
    if (row.kind === "consume" && (row.lot || row.serials?.length))
      consumed.set(
        row.stockId,
        (consumed.get(row.stockId) || 0) + units(row.quantity),
      );
  for (const component of job.assembly.components)
    if (consumed.get(component.stockId) !== units(component.required))
      fail("Record component use before advancing this assembly.", 409);
}

export function finishAssembly(state, job, input, good, team, now) {
  if (!job.assembly) return;
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail("Record the assembly inspection and lot or serial numbers first.");
  const lot = text(input.lot, "the finished lot");
  const serials = serialList(input.serials, good);
  if (good && !lot && !serials.length)
    fail("Enter a finished lot or one serial number per accepted piece.");
  const { inspection, test = "na" } = input;
  if (
    !["pass", "fail"].includes(inspection) ||
    !["pass", "fail", "na"].includes(test)
  )
    fail("Record the inspection and test results.");
  if (good && (inspection !== "pass" || test === "fail"))
    fail(
      "Resolve the failed inspection or test before receiving any accepted pieces.",
      409,
    );
  const keys = new Set(serials.map(key));
  for (const source of outputs(state, job.stockId)) {
    if (overlaps(source.trace.serials, keys)) conflict();
    if (lot && key(source.trace.lot) === key(lot))
      fail("Choose a different finished lot for this work order.", 409);
  }
  for (const row of issues(state, job.stockId)) {
    if (overlaps(row.serials, keys)) conflict();
    if (lot && row.lot && key(row.lot) === key(lot))
      fail(
        "This lot was already issued as a component. Choose a new finished lot.",
        409,
      );
  }
  job.trace = {
    ...capturePairings(job, serials, input.pairings),
    lot,
    serials,
    inspection,
    test,
    firmware: text(input.firmware, "the firmware version"),
    note: text(input.note, "the inspection note", 2000),
    at: now,
    by: team.actorName,
  };
}

// The owner may document a failed check or rework before acceptance, then
// append service evidence later without editing the as-built configuration.
export function recordAssemblyEvent(state, command, team, now) {
  const { workOrderId, kind } = command;
  const job = state.workOrders.find((row) => row.id === workOrderId);
  if (!job?.assembly || job.cancelledAt)
    fail("Choose an active or completed assembly work order.", 409);
  if (
    ![
      "repair",
      "rework",
      "warranty",
      "inspection",
      "test",
      "firmware",
    ].includes(kind)
  )
    fail("Choose a type of assembly history.");
  const note = text(command.note, "the history note", 2000);
  if (!note) fail("Enter a note for this history entry.");
  const serial = text(command.serial, "the serial number");
  const match =
    serial && job.trace?.serials.find((value) => key(value) === key(serial));
  if (serial && !match) fail("Choose a serial number from this assembly.", 409);
  const result = text(command.result, "the result", 300);
  const check = kind === "test" || kind === "inspection";
  const disposition = result.toLowerCase();
  if (check && !["pass", "fail"].includes(disposition))
    fail("Choose Pass or Fail for this check.");
  (job.assemblyHistory ??= []).push({
    kind,
    note,
    serial: match,
    firmware: text(command.firmware, "the firmware version"),
    result,
    ...(check && { disposition, beforeAcceptance: !job.completedAt }),
    at: now,
    by: team.actorName,
  });
  job.updatedAt = now;
  return { workOrderId };
}
